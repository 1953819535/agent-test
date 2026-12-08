/**
 * Agent 核心：循环逻辑（原 main.ts 里的 for 循环）抽到这里，
 * CLI（main.ts）和 Web 服务（server.ts）共用同一个 runAgent。
 *
 * 对话记忆 = 传入的 history 数组由调用方长期保存。
 * 网页端的多轮对话、CLI 的单轮会话，区别只在"历史存多久"。
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  chat,
  type ChatMessage,
  type ChatResult,
  type ToolCall,
  type ToolSchema,
  type TraceItem,
} from "./llm.js";
import type { LLMConfig } from "./config.js";
import { logEvent } from "./logger.js";
import { createSandbox, PROJECT_ROOT, type Sandbox } from "./paths.js";
import {
  executeTool,
  findTool,
  isToolError,
  toSchemas,
  tools,
  type Tool,
  type ToolContext,
} from "./tools.js";

/** 防死循环上限：一轮 = 一次真实的"模型决策 + 工具执行"，不存在空转轮次——
 *  finish 协议保证任务完成即停，确定性纠偏最多白费 3 轮。
 *  实测脚手架+安装+构建+运行验证要 24+ 轮，索性放宽到 100；
 *  特殊需求可在 .env 里用 AGENT_MAX_STEPS 覆盖 */
const DEFAULT_MAX_STEPS = 100;

// ---------- 子 agent：上下文隔离 + 结构性防嵌套 ----------
// 子 agent = spawn_agent 工具背后再跑一次 runAgent（全新 history、同一沙箱），
// 父级只拿到它的最终结论，探索过程留在子级自己的 history 里——这是它存在的意义。
// 防无限嵌套三道闸（"给模型自由，但每递归一层派活都要更不可能，最后物理上不可能"）：
//   ① depth 达上限的层级根本不下发 spawn_agent 工具（结构性最强，模型连试都不能试）
//   ② execute 时再拦一道（双保险）：返回错误文本，模型按"失败自纠"约定换路
//   ③ budget.spawned 全层级共享、单调递增：整棵任务树的硬保险丝
const SPAWN_NAME = "spawn_agent";
/** 嵌套深度上限：根任务 depth=0。2 = 根→子→孙；孙辈不再拿到 spawn 工具 */
const MAX_SPAWN_DEPTH = 2;
/** 一次根任务派生子 agent 的总数上限（所有层级共享，防扇出爆炸的总闸） */
const MAX_SPAWNED_PER_RUN = 50;
/** 子 agent 结论回传父级的头部保留长度：超长时头尾摘录 + 全文落盘 */
const SPAWN_RESULT_MAX_CHARS = 8000;
/** 超长结论回传的尾部保留长度（结论/建议通常在报告末尾，只截头会丢掉最重要的部分） */
const SPAWN_RESULT_TAIL_CHARS = 2000;

/** 非正常出口的对外文案：spawn 依赖这些值判断子 agent 是否正常结束——改文案只改这里 */
const CANCELLED_ANSWER = "（任务已取消）";
const MAX_STEPS_PREFIX = "已达到最大轮数";

const SYSTEM_PROMPT =
  "你是一个乐于助人的助手。需要实时信息或外部能力时，请调用提供的工具，不要凭空编造；拿到工具结果后再回答用户。" +
  "优先使用专用工具完成任务（例如分析运行日志用 analyze_logs），不要用多个通用工具拼凑专用工具已有的功能。" +
  "联网检索要有预算：同一任务最多抓取 3 个不同 URL；某域名失败或被熔断后不要重复重试，换数据源，或基于已有信息回答并明确说明局限。" +
  "终态协议：完成任务、需要用户做决定、或直接回答用户提问时，调用 finish 工具并在 answer 参数里给出最终答复；" +
  "纯文本回复不会结束任务，会被系统退回。" +
  "行动优先：需要用工具时直接发起调用，禁止单独发送计划、表态类纯文本消息。" +
  "并发批处理：互不依赖的调用必须在同一轮全部并发发起——开场侦察一轮内把要看的文件全读了；新建多个文件一轮内把所有 write_file 发完；禁止一个调用独占一轮。" +
  "侦察从简：开场环境侦察最多 1 轮；会话历史里已经知道的事实不要重复获取。" +
  "搭标准脚手架优先用官方生成器命令（如 npm create vite@latest my-app -- --template vue），不要手写模板配置文件；手写只用于业务代码。" +
  "工具结果标注被截断时，禁止猜测或补全缺失内容。" +
  "每次只做小步修改；改完后立即用 run_command 运行类型检查、构建或测试验证，根据报错继续修复，直到通过。" +
  "子任务委派：大范围检索、多步探索、可并行的子任务可以派生 spawn_agent 子 agent 处理，task 必须写清自包含的背景与产出要求；一两步能完成的事不要派生。" +
  "用中文回答。";

// ---------- 终态协议（机制 A）：finish 是任务唯一的合法出口 ----------
// 设计动机：模型"只表态不行动"的措辞千变万化（实测漏过 我先/我会先/我直接/现在做/我需要先/写/做完），
// 对文本做分类永远有漏网。把"任务是否结束"从分类问题改成结构问题：
//   每轮回复要么带 tool_calls（干活），要么调用 finish（交答案）；
//   纯文本回合 = 协议违规 → 确定性纠偏（不猜措辞、不做分类）。

const FINISH_NAME = "finish";

const FINISH_SCHEMA: ToolSchema = {
  type: "function",
  function: {
    name: FINISH_NAME,
    description:
      "提交任务的最终答复并结束任务。完成工作、需要用户做决定、或直接回答用户提问时调用；纯文本回复不会结束任务",
    parameters: {
      type: "object",
      properties: {
        answer: { type: "string", description: "给用户的最终答复（markdown）" },
      },
      required: ["answer"],
    },
  },
};

const PROTOCOL_REMINDER =
  "（协议提醒：纯文本回复不会结束任务。要继续工作就调用工具；要结束任务就调用 finish 工具，在 answer 参数里给出给用户的最终答复。）";

/** 从 finish 调用里解析 answer 参数；解析失败或为空返回 null，由调用方回退到 content */
function finishAnswerOf(call: ToolCall): string | null {
  try {
    const a = JSON.parse(call.function.arguments || "{}") as { answer?: string };
    const s = String(a.answer ?? "").trim();
    return s || null;
  } catch {
    return null;
  }
}

/** 项目记忆：工作区根的 AGENTS.md（若存在）并入系统提示词——agent 进新项目自动获得项目须知 */
function agentsMemo(root: string): string {
  try {
    const text = readFileSync(path.join(root, "AGENTS.md"), "utf8").trim();
    if (!text) return "";
    // 截断上限：防止超大文件撑爆上下文
    const body =
      text.length > 4000
        ? `${text.slice(0, 4000)}\n…(项目须知已截断：原始 ${text.length} 字符，缺失部分禁止猜测)`
        : text;
    return `\n\n# 项目须知（来自工作区根的 AGENTS.md）\n${body}`;
  } catch {
    return ""; // 文件不存在或读不了 = 没有项目须知
  }
}

/** 权限模式：readonly（禁危险工具）/ confirm（逐个批准）/ auto（直接放行） */
export type AgentMode = "readonly" | "confirm" | "auto";

export interface RunOptions {
  onEvent?: (e: AgentEvent) => void;
  shouldStop?: () => boolean;
  /** 权限模式，默认 confirm */
  mode?: AgentMode;
  /** 本次任务的工作区（沙箱）；不传 = 默认本项目根目录 */
  sandbox?: Sandbox;
  /** confirm 模式下等待用户批准；resolve(false) = 拒绝。不提供则危险工具一律按拒绝处理 */
  requestApproval?: (r: {
    callId: string;
    tool: string;
    argsText: string;
  }) => Promise<boolean>;
  /** 会话级"允许清单"：confirm 模式下，清单内的危险工具免批准直接执行（用户点"本会话允许"累积） */
  allowedTools?: Set<string>;
  /** 角色系统提示词：不传用默认。子 agent 场景可传专属人设（"你是检索专员…"） */
  systemPrompt?: string;
  /** 当前嵌套深度：根任务 0，子 agent = 父级 +1。达到 MAX_SPAWN_DEPTH 的层级不再拿到 spawn 工具 */
  depth?: number;
  /** 同一次根任务所有层级共享的预算（防扇出/嵌套失控的总闸）。不传 = 新建（即根任务） */
  budget?: RunBudget;
  /** 本运行的轮数上限。子 agent 由 spawn 工具传入更小的值（父级一半，下限 10）；不传读 AGENT_MAX_STEPS */
  maxSteps?: number;
  /** 本运行实例的标识：根任务 "root"；子 agent 由 spawn 工具传入 "agent-n"。事件按它打归属标签 */
  agentId?: string;
}

/** 一次根任务运行期所有层级共享的预算。字段只增不减，spawn 工具是唯一写入方 */
export interface RunBudget {
  /** 已派生的子 agent 总数 */
  spawned: number;
}

/**
 * 循环过程事件：日志、控制台、SSE 前端都消费它。
 * 结构化字段（callId/tool/ok/latencyMs）用于前端配对并行调用的"发起"与"完成"。
 * 回看轨迹（TraceItem）与 answer 组成联合：轨迹里不存 answer——
 * 它自己会变成 assistant 消息，存了就重复。
 */
export type AgentEvent = TraceItem | { type: "answer"; text: string };

/** 一个干活工具调用的执行结果：call/result/latencyMs 供回填 history 与日志使用 */
interface WorkCallOutcome {
  call: ToolCall;
  result: string;
  latencyMs: number;
}

/**
 * 执行一个"干活"工具调用：权限检查（readonly 禁用 / confirm 等批准）→ executeTool → 推送结果事件。
 * 从主循环的并行批次里抽出来，让循环体保持"分拣 → 协议检查 → 执行 → 回填 → 终态出口"的骨架可读。
 */
async function executeWorkCall(
  call: ToolCall,
  ctx: ToolContext,
  mode: AgentMode,
  requestApproval: RunOptions["requestApproval"],
  allowedTools: Set<string> | undefined,
  onEvent?: (e: AgentEvent) => void,
  agentId = "root",
  depth = 0,
  shouldStop?: () => boolean,
): Promise<WorkCallOutcome> {
  // 与 executeTool 的解析顺序保持一致（extraTools 优先）：否则未来注册的危险动态工具
  // 会绕过 readonly/confirm 的权限检查
  const toolDef = findTool(ctx, call.function.name);
  const isDangerous = toolDef?.dangerous === true;
  // 事件归属标签：agentId/depth 由调用方（runAgent）传入——子 agent 产生的事件要标成它自己的实例
  const tag = { agentId, depth };

  // —— 权限检查：只影响危险工具，普通工具直接放行 ——
  if (isDangerous && mode === "readonly") {
    const msg = `错误：当前处于只读模式，工具 ${call.function.name} 被禁用。请告知用户把权限模式切换为 confirm 或 auto 后再试`;
    onEvent?.({
      type: "tool_result",
      text: msg,
      callId: call.id,
      tool: call.function.name,
      ok: false,
      latencyMs: 0,
      ...tag,
    });
    return { call, result: msg, latencyMs: 0 };
  }
  // confirm 且不在会话允许清单里才需要批准（清单 = 用户点过"本会话允许"的危险工具）
  if (isDangerous && mode === "confirm" && !allowedTools?.has(call.function.name)) {
    // 客户端已断开/任务已取消：不要再弹批准——没人能应答，等 120s 超时会让会话 busy 卡死，
    // 用户换个措辞"继续"就会被 409 挡住。直接按拒绝处理，让在途轮次尽快走到取消出口。
    if (shouldStop?.()) {
      const msg = "错误：任务已取消（连接已断开），未执行";
      onEvent?.({
        type: "tool_result",
        text: msg,
        callId: call.id,
        tool: call.function.name,
        ok: false,
        latencyMs: 0,
        ...tag,
      });
      return { call, result: msg, latencyMs: 0 };
    }
    onEvent?.({
      type: "confirm_request",
      text: `${call.function.name}(${call.function.arguments})`,
      callId: call.id,
      tool: call.function.name,
      argsText: call.function.arguments,
      ...tag,
    });
    let approved = false;
    if (requestApproval) {
      try {
        approved = await requestApproval({
          callId: call.id,
          tool: call.function.name,
          argsText: call.function.arguments,
        });
      } catch {
        approved = false;
      }
    }
    if (!approved) {
      const msg =
        "用户未批准此操作（拒绝或超时）。不要重试同一操作；向用户说明你的计划，等待进一步指示";
      onEvent?.({
        type: "tool_result",
        text: msg,
        callId: call.id,
        tool: call.function.name,
        ok: false,
        latencyMs: 0,
        ...tag,
      });
      return { call, result: msg, latencyMs: 0 };
    }
  }

  const startedAt = Date.now();
  // callId 透传给工具：spawn_agent 靠它把子 agent 的事件挂到本次调用之下
  const result = await executeTool(ctx, call.function.name, call.function.arguments, call.id);
  const latencyMs = Date.now() - startedAt;
  // 完成即推送全文（截断交由前端折叠展示；并行时按完成顺序到达，前端用 callId 配对发起行）
  onEvent?.({
    type: "tool_result",
    text: result,
    callId: call.id,
    tool: call.function.name,
    ok: !isToolError(result),
    latencyMs,
    ...tag,
  });
  return { call, result, latencyMs };
}

/**
 * 跑一次"用户消息 → 循环 → 最终回答"。
 * history 会被原地追加（用户消息、assistant 回复、工具结果全部留下），
 * 调用方保存它 = agent 拥有多轮记忆。
 *
 * shouldStop：协作式取消——每轮开始前检查一次（工具批次执行完才回到轮边界，
 * 保证 history 始终处于协议合法的状态）。
 */
export async function runAgent(
  config: LLMConfig,
  history: ChatMessage[],
  userMessage: string,
  options: RunOptions = {},
): Promise<string> {
  const { onEvent, shouldStop, mode = "confirm", requestApproval, allowedTools } = options;
  // 嵌套深度与共享预算：子 agent 由 spawn 工具传入，根任务两者都取默认
  const depth = Math.max(0, Math.floor(Number(options.depth ?? 0)));
  // 本运行实例的标识：根任务 "root"；子 agent 由 spawn 工具传入 "agent-n"。
  // 自己发出的事件就带这个标签——外层包装器只补"挂靠点"（parentCallId），不重贴身份
  const agentId = options.agentId ?? "root";
  const budget: RunBudget = options.budget ?? { spawned: 0 };
  // 运行时读取（而非模块顶层）：.env 由 loadConfig 在服务启动时才加载进 process.env，
  // 顶层求值会拿不到覆盖值。|| 兜底同时防住非法值产生的 NaN（否则 for 条件恒假，一轮都不跑）
  const maxSteps = Math.max(
    1,
    Math.floor(options.maxSteps ?? (Number(process.env.AGENT_MAX_STEPS) || DEFAULT_MAX_STEPS)),
  );
  // 工具执行环境：整个任务共用一个沙箱（会话工作区），所有工具经它解析路径。
  // 子 agent 与父级共用同一工作区：协作产物走文件系统，消息里只传结论
  const sandbox = options.sandbox ?? createSandbox(PROJECT_ROOT);
  // 历史为空说明是新会话：先放入系统提示词（角色提示词可经 options 定制；工作区根的 AGENTS.md 若存在，一并并入）
  if (history.length === 0) {
    history.push({
      role: "system",
      content: (options.systemPrompt ?? SYSTEM_PROMPT) + agentsMemo(sandbox.root),
    });
  }
  // 本次运行由这条用户消息触发：整轮的过程轨迹挂在它身上（前端回看 + 服务端 displayMessages 带回）
  const userMsg: ChatMessage = { role: "user", content: userMessage };
  history.push(userMsg);
  logEvent("user_input", { text: userMessage });

  // 回看轨迹：统一收集出口。answer 事件不进轨迹（它自己会变成 assistant 消息，存了就重复），
  // 各 return 前把 trace 回填到 userMsg 上
  const trace: TraceItem[] = [];
  const emit = (e: AgentEvent): void => {
    if (e.type !== "answer") trace.push(e);
    // 事件消费方（SSE 连接/自定义回调）抛异常不能带崩循环：轨迹已经入了 trace，
    // 事件只是展示层——异常安全优先
    try {
      onEvent?.(e);
    } catch {
      /* 忽略事件消费异常 */
    }
  };

  // 终态协议遥测（机制 B）：纯文本违规回合数、真实干活轮数——只计数，不分类文本
  let corrections = 0;
  let toolRounds = 0;
  let roundsDone = 0; // 已进入的轮数（供 summary 统计）
  const runStartedAt = Date.now();
  // 运行摘要：每个出口发一次。实时流与历史回看共用同一份结构化统计（父级/子级各自统计；
  // 子级的 summary 不上抛，前端从挂靠在 spawn 节点下的事件里自算）
  const emitSummary = (): void => {
    emit({
      type: "summary",
      text: "",
      agentId,
      depth,
      stats: {
        rounds: roundsDone,
        toolRounds,
        spawned: budget.spawned,
        durationMs: Date.now() - runStartedAt,
      },
    });
  };

  // —— spawn_agent 工具：子 agent 的唯一入口（闭包捕获本次运行的 config/预算/权限）——
  // 它不是模块级静态工具：每个运行实例按自己的深度/预算构建，随运行结束一起被回收
  const spawnAgentTool: Tool = {
    name: SPAWN_NAME,
    dangerous: false, // 派生本身不危险：子 agent 的每个动作受同样的权限模式约束
    description:
      "派生一个子 agent（与本任务同一套工具和权限）独立完成一个子任务，返回它的最终结论；" +
      "子 agent 看不到当前对话历史，task 必须自包含它需要的全部背景信息和产出要求。" +
      "仅用于大范围检索、多步探索、可并行的子任务；一两步能完成的事请亲自做，不要派生",
    parameters: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description: "给子 agent 的完整自包含任务描述（含背景、目标、产出格式）",
        },
      },
      required: ["task"],
    },
    async execute(args, _ctx, callId) {
      const task = String(args.task ?? "").trim();
      if (!task) return "错误：task 不能为空（子 agent 看不到本对话，任务描述必须自包含）";
      // 防线②：execute 再拦一道（正常流程到不了这里——超深层级拿不到本工具）
      if (depth + 1 > MAX_SPAWN_DEPTH) {
        return `错误：已达子 agent 嵌套上限（${MAX_SPAWN_DEPTH} 层），请亲自完成本步骤`;
      }
      // 防线③：全层级共享的派生总数（扇出爆炸的总闸）
      if (budget.spawned >= MAX_SPAWNED_PER_RUN) {
        return `错误：本次任务派生的子 agent 总数已达上限（${MAX_SPAWNED_PER_RUN}），请亲自完成剩余工作`;
      }
      budget.spawned += 1;
      const subDepth = depth + 1;
      // 子 agent 实例号：与前端展示的"子 Agent #n"一致（根任务为 "root"）
      const subAgentId = `agent-${budget.spawned}`;
      logEvent("agent_spawn", { depth: subDepth, ordinal: budget.spawned, task: task.slice(0, 200) });
      const startedAt = Date.now();
      // 子 agent 事件打挂靠标签后上抛：parentCallId = 本次 spawn 调用 id——前端据此把子 agent
      // 的事件挂到 spawn 节点下还原任务树，并发派生也不会混。agentId/depth 由子 agent 自己
      // 发事件时带上（见 runAgent 的 agentId 选项），这里不重贴。
      // 两类不上抛：answer（会被前端当成整个任务的最终答案，SSE 语义冲突；结论经工具结果回传）
      // 与 summary（子级统计会覆盖父级统计）。round 要上抛：任务树里子 agent 的轮次自成一体。
      const subOnEvent = (e: AgentEvent): void => {
        if (e.type === "answer" || e.type === "summary") return;
        // 已带 parentCallId 的是更深层传上来的事件（孙辈…）：外层包装器不能再覆盖，
        // 否则孙辈事件会被外层重新贴成子辈的挂靠点（e2e 抓到的真实 bug）
        if (e.parentCallId) {
          emit(e);
          return;
        }
        emit({ ...e, parentCallId: callId });
      };
      try {
        const answer = await runAgent(config, [], task, {
          depth: subDepth,
          agentId: subAgentId,
          budget,
          mode,
          requestApproval,
          allowedTools,
          sandbox,
          shouldStop, // 父级取消 → 子级在下一轮边界停止，整棵任务树一起收
          onEvent: subOnEvent,
          // 越深预算越小：子 agent 轮数取父级一半，下限 1（保证永不大于父级）
          maxSteps: Math.max(1, Math.floor(maxSteps / 2)),
        });
        logEvent("agent_spawn_done", {
          depth: subDepth,
          latencyMs: Date.now() - startedAt,
          chars: answer.length,
        });
        // 非正常出口（取消/轮数耗尽）不能当成功结论回传：否则父级 ok=true、日志记成功，
        // 续聊时还会把"没做完"的文本当成子任务结论
        if (answer === CANCELLED_ANSWER || answer.startsWith(MAX_STEPS_PREFIX)) {
          logEvent("agent_spawn_abnormal", { depth: subDepth, reason: answer.slice(0, 80) });
          return `错误：子 agent 未正常结束，结论不完整——${answer.slice(0, 200)}`;
        }
        // —— 超长结论：全文落盘 + 头尾摘录 ——
        // 只截断不落盘会造成信息永久丢失（实测：三份 2.4-2.9 万字的子报告被截到 8 千字，
        // 汇总时中间大段结论不可恢复）。落盘后父级可用 read_file 取全文。
        if (answer.length <= SPAWN_RESULT_MAX_CHARS + SPAWN_RESULT_TAIL_CHARS) return answer;
        try {
          const dir = path.join(sandbox.root, "logs", "subagents");
          mkdirSync(dir, { recursive: true });
          const file = path.join(dir, `${subAgentId}-${Date.now()}.md`);
          writeFileSync(file, answer, "utf8");
          const rel = path.relative(sandbox.root, file).split(path.sep).join("/");
          logEvent("agent_spawn_saved", { depth: subDepth, chars: answer.length, path: rel });
          return (
            `${answer.slice(0, SPAWN_RESULT_MAX_CHARS)}\n` +
            `…(中间省略 ${answer.length - SPAWN_RESULT_MAX_CHARS - SPAWN_RESULT_TAIL_CHARS} 字符：` +
            `完整结论已存到 ${rel}，可用 read_file 查看)\n…\n` +
            `${answer.slice(-SPAWN_RESULT_TAIL_CHARS)}`
          );
        } catch (e) {
          // 落盘失败退回纯截断，但必须明示"内容不完整"（与 http_get 同一约定）
          return `${answer.slice(0, SPAWN_RESULT_MAX_CHARS)}\n...(子 agent 结论被截断：原始 ${answer.length} 字符，落盘失败：${(e as Error).message.slice(0, 100)})`;
        }
      } catch (e) {
        // 子 agent 失败（模型超时/网络）以错误文本返回，父级自行决定换路/缩小任务/放弃
        logEvent("agent_spawn_failed", {
          depth: subDepth,
          error: (e as Error).message.slice(0, 200),
        });
        return `错误：子 agent 执行失败：${(e as Error).message.slice(0, 200)}`;
      }
    },
  };

  const ctx: ToolContext = {
    sandbox,
    // 防线①：已达深度上限的层级不再拿到 spawn 工具（最深层连"继续派活"的选项都看不见）
    extraTools: depth < MAX_SPAWN_DEPTH ? [spawnAgentTool] : undefined,
  };

  // finish 挂在能力清单之外：它是循环控制工具，不进能力面板、不受权限模式约束；
  // spawn_agent 只在下发它的层级进 schema（防线①在上方 ctx 构建处生效）
  const schemas: ToolSchema[] = [
    ...toSchemas(tools),
    ...toSchemas(ctx.extraTools ?? []),
    FINISH_SCHEMA,
  ];

  for (let step = 1; step <= maxSteps; step++) {
    // 客户端断开后不再开始新一轮（本轮工具批次已保证完整回填）
    if (shouldStop?.()) {
      logEvent("turn_end", {
        exit: "cancelled",
        rounds: step - 1,
        stopped: true,
        reason: "cancelled",
        toolRounds,
      });
      // 非正常出口也要发 answer 事件：前端靠它显示结果（否则只能报"连接提前结束"）
      const cancelledMsg = CANCELLED_ANSWER;
      // 补进历史：会话回看/刷新后能看到这次是怎么结束的
      history.push({ role: "assistant", content: cancelledMsg });
      emitSummary();
      userMsg.trace = trace;
      emit({ type: "answer", text: cancelledMsg });
      return cancelledMsg;
    }

    roundsDone = step;
    emit({ type: "round", text: `第 ${step} 轮`, round: step, agentId, depth });
    logEvent("round", { round: step });

    // 模型调用失败（网络/超时/限流）也是一次"轮终"：轨迹回填 + turn_end 落日志后抛出。
    // 否则日志表现为"某轮之后无声消失"（黎曼任务第 5 轮的超时就是这个形态）
    let result: ChatResult;
    try {
      result = await chat(config, history, schemas);
    } catch (e) {
      emitSummary();
      userMsg.trace = trace;
      logEvent("turn_end", {
        exit: "error",
        rounds: step - 1,
        stopped: true,
        toolRounds,
        error: (e as Error).message.slice(0, 300),
      });
      throw e;
    }
    const { message: assistant, reasoning } = result;
    // —— 入 history 前规整（协议合法性优先级最高）——
    // 空补全（content 为 null 且无 tool_calls）不是合法的 assistant 消息，会让网关拒绝后续所有请求；
    // 畸形 tool_call（缺 id/function）稍后执行时会抛错，导致"assistant 带 tool_calls 但无 tool 结果"
    // 的永久非法历史，所以这里先把结构补齐，执行阶段就只剩"未知工具"这种可自纠的错误
    if (!Array.isArray(assistant.tool_calls) || assistant.tool_calls.length === 0) {
      assistant.tool_calls = undefined;
      if (typeof assistant.content !== "string") assistant.content = "";
    } else {
      assistant.tool_calls = assistant.tool_calls.map((c, i) => ({
        id: String(c?.id || `call_auto_${step}_${i}`),
        type: "function" as const,
        function: {
          name: String(c?.function?.name ?? ""),
          arguments: String(c?.function?.arguments ?? "{}"),
        },
      }));
    }
    // 思考过程：网关每轮返回 reasoning 摘要，作为轨迹事件展示（实时与回看都可见）
    if (reasoning) {
      emit({ type: "thinking", text: reasoning, round: step, agentId, depth });
    }
    // 模型的回复（含 tool_calls）也要进历史：工具结果必须紧跟其后（协议要求）
    history.push(assistant);

    const calls = assistant.tool_calls ?? [];
    const finishCalls = calls.filter((c) => c.function.name === FINISH_NAME);
    const workCalls = calls.filter((c) => c.function.name !== FINISH_NAME);

    // —— 纯文本回合 = 协议违规（终态只能经 finish 工具）→ 确定性纠偏，不做文本分类 ——
    if (calls.length === 0) {
      corrections += 1;
      logEvent("protocol_correction", {
        count: corrections,
        text: (assistant.content ?? "").slice(0, 120),
      });
      // 三次仍不守协议就接受内容为答案：防死循环的硬闸
      if (corrections > 3) {
        const answer =
          (typeof assistant.content === "string" && assistant.content.trim()) || "(无文本回复)";
        // 与 finish 出口一致：把答复回写进 history，回看时才看得到最终回复
        assistant.content = answer;
        emitSummary();
        userMsg.trace = trace;
        emit({ type: "answer", text: answer });
        logEvent("turn_end", {
          exit: "protocol_accepted",
          rounds: step,
          stopped: false,
          toolRounds,
          answer: answer.slice(0, 2000),
        });
        return answer;
      }
      // 以下两条是协议内部消息：标 hidden，不进前端会话回看（发 API 前由 chat() 剥掉标记本身）
      assistant.hidden = true;
      history.push({ role: "user", content: PROTOCOL_REMINDER, hidden: true });
      continue;
    }

    // 发起调用的回合把纠偏计数清零：只惩罚"连续"纯文本，避免长任务里偶发的纯文本
    // 在第 4 次时被提前终止（旧实现从不清零，任务越长越容易被误杀）
    corrections = 0;

    // —— 执行干活工具并回填 ——
    // 同一轮内的多个调用按协议互相独立 → 并发执行；串行依赖由下一轮模型读到结果后自己决定。
    // finish 混在批次里时先干完活再交答案（见下方终态出口）。
    if (workCalls.length > 0) toolRounds += 1;
    for (const call of workCalls) {
      emit({
        type: "tool_call",
        text: `${call.function.name}(${call.function.arguments})`,
        callId: call.id,
        tool: call.function.name,
        agentId,
        depth,
      });
      logEvent("tool_call", {
        round: step,
        tool: call.function.name,
        argsPreview: call.function.arguments.slice(0, 500),
      });
    }

    // 每个调用单独兜底：任何异常都要转成一条 tool 回填——协议要求批次内每个 tool_call
    // 都有结果，缺一条 history 就永久非法（该会话只能重置）
    const results: WorkCallOutcome[] = await Promise.all(
      workCalls.map(async (call) => {
        try {
          return await executeWorkCall(
            call,
            ctx,
            mode,
            requestApproval,
            allowedTools,
            emit,
            agentId,
            depth,
            shouldStop,
          );
        } catch (e) {
          const detail = e instanceof Error ? e.message : String(e);
          const msg = `错误：工具调用执行异常：${detail}`.slice(0, 500);
          emit({
            type: "tool_result",
            text: msg,
            callId: call.id,
            tool: call.function.name,
            ok: false,
            latencyMs: 0,
            agentId,
            depth,
          });
          return { call, result: msg, latencyMs: 0 };
        }
      }),
    );

    // 回填仍按原始调用顺序（tool_call_id 一一对应，协议要求）
    for (const { call, result, latencyMs } of results) {
      logEvent("tool_result", {
        round: step,
        tool: call.function.name,
        ok: !isToolError(result), // executeTool 约定：错误以"错误："开头返回
        latencyMs,
        resultPreview: result.slice(0, 300),
      });
      history.push({ role: "tool", tool_call_id: call.id, content: result });
    }

    // —— 唯一合法终态：finish 工具 ——
    // 协议要求批内每个 tool_call 都必须有回填（否则下次续发 history 会因 tool_calls
    // 未闭合被 API 拒绝），所以多个 finish 也各自补一条"已提交"。
    if (finishCalls.length > 0) {
      for (const fc of finishCalls) {
        history.push({ role: "tool", tool_call_id: fc.id, content: "已提交" });
      }
      const answer =
        finishCalls.map(finishAnswerOf).find((a): a is string => !!a) ??
        assistant.content ??
        "(无文本回复)";
      // 最终答复回写进历史里的 assistant 消息：协议上 finish 的答案在 tool_call 参数里，
      // content 为 null——不回写的话会话回看（displayMessages）里就丢了最终回复
      if (!assistant.content) assistant.content = answer;
      emitSummary();
      userMsg.trace = trace;
      emit({ type: "answer", text: answer });
      logEvent("turn_end", {
        exit: "finish",
        rounds: step,
        stopped: false,
        toolRounds,
        answer: answer.slice(0, 2000),
      });
      return answer;
    }
  }

  // —— 出口 2：步数耗尽 ——
  const msg =
    `${MAX_STEPS_PREFIX}（${maxSteps}），强制停止。已完成的部分保留在工作区，可继续对话让我接着做完。`;
  // 补进历史：回看/刷新后能看到这次是怎么结束的
  history.push({ role: "assistant", content: msg });
  emitSummary();
  userMsg.trace = trace;
  emit({ type: "answer", text: msg });
  logEvent("turn_end", { exit: "max_steps", rounds: maxSteps, stopped: true, toolRounds });
  return msg;
}
