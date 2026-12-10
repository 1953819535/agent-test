/**
 * 第 1 步：LLM API 封装（OpenAI 兼容协议）
 * 第 2 步新增：工具调用的类型 + 请求带上 tools + 返回完整 assistant 消息
 *
 * 智谱 Coding Plan 的 OpenAI Chat Completions 兼容端点：
 *   https://open.bigmodel.cn/api/coding/paas/v4
 * 实际请求路径 = BASE_URL + /chat/completions
 */

/** 描述一个工具的协议格式（由 tools.ts 的 toSchemas 生成） */
export interface ToolSchema {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON Schema
  };
}

/** 模型发起的一次工具调用请求。arguments 是 JSON 字符串而非对象（协议如此） */
export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/**
 * 回看轨迹事件：一次 agent 运行的过程记录（思考/工具调用/结果/批准请求），
 * 完整轨迹挂在触发本次运行的那条用户消息上。仅本地数据，发 API 前剥掉。
 *
 * 不含轮次事件（对齐 ZCode：过程按活动流展示，轮数只在 summary 统计里出现）。
 *
 * 归属字段（子 agent 引入）：多层级事件混在同一条轨迹里时，前端靠它们还原任务树——
 *   agentId      事件由哪个 agent 实例产生（根 = "root"）
 *   parentCallId 事件所属的 spawn_agent 调用 id；根层事件无此字段
 *   depth        事件所在嵌套深度（根 = 0）
 * 三个字段都是可选的：旧轨迹没有它们，前端按"根层"处理。
 */
export interface TraceItem {
  type: "tool_call" | "tool_result" | "confirm_request" | "thinking" | "text" | "summary";
  text: string;
  round?: number;
  callId?: string;
  tool?: string;
  ok?: boolean;
  latencyMs?: number;
  /**
   * 结构化结果分类：policy = 策略拒绝（只读禁用/用户未批准，非故障）；
   * cancelled = 取消导致的未执行（连接断开/停止，也不计为故障）。
   * 前端与日志统计读字段，不猜文案
   */
  code?: "policy" | "cancelled";
  argsText?: string;
  agentId?: string;
  parentCallId?: string;
  depth?: number;
  /** summary 事件专用：本次运行的结构化统计 */
  stats?: {
    rounds: number;
    toolRounds: number;
    spawned: number;
    durationMs: number;
  };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null; // 模型要调工具时 content 常为 null
  /** assistant 消息可能携带工具调用请求 */
  tool_calls?: ToolCall[];
  /** role=tool 时必填：对应被回应的那次 tool_call.id */
  tool_call_id?: string;
  /** 仅本地展示标记：标了 hidden 的消息在发 API 前被剥掉，也不进前端会话回看（协议纠偏等内部消息用） */
  hidden?: boolean;
  /** 一次运行的过程轨迹（见 TraceItem），挂在触发本次运行的用户消息上；仅本地回看数据，发 API 前剥掉 */
  trace?: TraceItem[];
}

// LLMConfig（key/baseUrl/model）的权威定义在 config.ts：
// "用什么配置调模型"是配置问题，协议类型（本文件的 ChatMessage 等）不拥有它。
import type { LLMConfig } from "./config.js";
import { logEvent } from "./logger.js";

/** 一次模型调用的完整结果：消息本体 + 思考文本 + 计费数据 + 耗时（日志分析用） */
export interface ChatResult {
  message: ChatMessage;
  /** 本轮思考文本（网关 reasoning 摘要）；模型/网关没返回时为 undefined */
  reasoning?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  latencyMs: number;
}

/**
 * 从响应 message 里提取思考文本。不同网关字段形状不一，做兼容：
 *   - OpenRouter 风格（本网关实测）：reasoning_details 数组，type="reasoning.summary" 的项带 summary 文本；
 *     "reasoning.encrypted" 项是密文，忽略
 *   - DeepSeek 官方风格：reasoning_content 字符串
 * 没有思考内容返回空串
 */
function reasoningTextOf(raw: {
  reasoning_content?: unknown;
  reasoning_details?: unknown;
}): string {
  if (typeof raw.reasoning_content === "string" && raw.reasoning_content.trim()) {
    return raw.reasoning_content.trim();
  }
  if (!Array.isArray(raw.reasoning_details)) return "";
  return raw.reasoning_details
    .map((d) => {
      // 网关可能混入 null/非对象元素：跳过而不是让整轮失败
      if (d === null || typeof d !== "object") return "";
      const item = d as { type?: string; summary?: unknown; text?: unknown };
      if (item.type && item.type !== "reasoning.summary") return "";
      return String(item.summary ?? item.text ?? "").trim();
    })
    .filter(Boolean)
    .join("\n");
}

/** 把超时中止翻译成可操作的报错：建连与读响应体两个阶段共用同一个截止时间 */
function timeoutErrorOf(config: LLMConfig): Error {
  return new Error(
    `LLM 请求超时（${config.timeoutMs / 1000}s 内未完成）——复杂任务生成慢可在 .env 调大 LLM_TIMEOUT_MS；反复出现请检查到网关的连通性`,
  );
}

/** 超时/中止判定：连接阶段抛 TimeoutError，读响应体阶段底层多为 AbortError，两者都按超时处理 */
function isAbortLike(e: unknown): boolean {
  const name = (e as Error)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** 可重试的 HTTP 状态：限流与服务端瞬时错误。4xx（除 429）是请求本身有问题，重试无意义 */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;

/** 重试等待：指数退避（约 0.8s / 1.6s）+ 抖动，避免多请求同一时刻重试 */
function retryDelayMs(attempt: number): number {
  return 800 * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * 发送一轮对话。
 * 返回完整 assistant 消息 + usage/耗时，供上层记账与日志分析。
 */
export async function chat(
  config: LLMConfig,
  messages: ChatMessage[],
  tools: ToolSchema[] = [],
  signal?: AbortSignal,
): Promise<ChatResult> {
  const startedAt = Date.now();
  // 请求体的三个核心字段：
  //   model    —— 用哪个模型
  //   messages —— 对话历史（模型无状态，"记忆"全靠每次重放这个数组）
  //   tools    —— 工具说明书，模型据此决定要不要调用
  const body: Record<string, unknown> = {
    model: config.model,
    // hidden/trace 是本地展示数据，不属于 API 协议，发送前剥掉
    messages: messages.map(({ hidden: _hidden, trace: _trace, ...rest }) => rest),
  };
  if (tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto"; // 显式声明：有的模型缺省时不倾向发起工具调用
  }
  // extraBody 最后合并：模型配置的附加字段（推理参数映射等）拥有最终话语权；
  // 错误的覆盖（如误填 messages）是用户配置问题，由请求报错自然暴露
  if (config.extraBody) Object.assign(body, config.extraBody);
  // 超时信号与调用方中止信号合并：任一触发都中止在途请求
  // （用户点停止不再等本轮生成完；轮边界协作取消仍保留，两者互补）
  const requestSignal = signal
    ? AbortSignal.any([AbortSignal.timeout(config.timeoutMs), signal])
    : AbortSignal.timeout(config.timeoutMs);

  // —— 请求 + 瞬时故障重试 ——
  // 日志实证：fetch failed / HTTP 524 这类瞬时失败之前会直接终结整轮任务（前面的 token 已付费）。
  // 重试只针对 429/5xx/网络错误；超时不重试（慢生成重试一次通常还是慢，用户等不起）。
  let res: Response | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const attemptStartedAt = Date.now();
    try {
      res = await fetch(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json", // 告诉服务端 body 是 JSON
          Authorization: `Bearer ${config.apiKey}`, // HTTP 通用鉴权惯例：Bearer + 令牌
        },
        body: JSON.stringify(body),
        // 超时兜底：网络断/端点挂了时，让错误快速浮出，而不是永远挂着
        signal: requestSignal,
      });
    } catch (e) {
      logEvent("llm_call", {
        model: config.model,
        ok: false,
        attempt,
        latencyMs: Date.now() - attemptStartedAt,
        error: (e as Error).message.slice(0, 300),
      });
      // 调用方主动中止（用户点停止）：原样上抛——不包装成超时、不重试
      if (signal?.aborted) throw e;
      if (isAbortLike(e)) throw timeoutErrorOf(config);
      if (attempt >= MAX_ATTEMPTS) throw e;
      await sleep(retryDelayMs(attempt));
      continue;
    }

    if (res.ok) break;

    const errBody = (await res.text().catch(() => "")).slice(0, 300);
    logEvent("llm_call", {
      model: config.model,
      ok: false,
      status: res.status,
      attempt,
      latencyMs: Date.now() - attemptStartedAt,
      error: errBody,
    });
    if (!RETRYABLE_STATUS.has(res.status) || attempt >= MAX_ATTEMPTS) {
      throw new Error(`LLM 请求失败 HTTP ${res.status}: ${errBody}`);
    }
    // 网关给的 Retry-After（秒）优先，但设上限防止被异常值拖住
    const retryAfterSec = Number(res.headers.get("retry-after"));
    await sleep(
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 5000)
        : retryDelayMs(attempt),
    );
  }
  if (!res || !res.ok) throw new Error("LLM 请求失败");

  // 响应体的读取受同一个超时信号约束：网关已接单但生成太慢时，abort 发生在读 body 阶段——
  // 不在这里接住的话，原始报错（"The operation was aborted due to timeout"）会直接漏给前端，
  // 且这次调用不会留下任何 llm_call 失败记录（日志表现为"某轮之后无声消失"）
  let data: any;
  try {
    data = await res.json();
  } catch (e) {
    logEvent("llm_call", {
      model: config.model,
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: `读响应体: ${(e as Error).message.slice(0, 300)}`,
    });
    if (signal?.aborted) throw e; // 调用方中止：原样上抛
    if (isAbortLike(e)) throw timeoutErrorOf(config);
    throw e;
  }
  // 响应结构：choices 是数组（一般只有 1 个元素），message 就是一条 ChatMessage
  const message = data.choices?.[0]?.message; // ?. 防止结构缺失时直接崩
  if (!message) {
    // 与其它失败路径一致：留一条 llm_call 失败日志，否则排障时这一轮"无声消失"
    logEvent("llm_call", {
      model: config.model,
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: `响应缺少 choices[0].message: ${JSON.stringify(data).slice(0, 200)}`,
    });
    throw new Error(`响应格式异常: ${JSON.stringify(data).slice(0, 200)}`);
  }
  const latencyMs = Date.now() - startedAt;
  // 记账：每次模型调用的耗时与 token 用量——成本/延迟分析的原始数据
  logEvent("llm_call", {
    model: config.model,
    ok: true,
    latencyMs,
    usage: data.usage ?? null,
  });
  // 只保留协议字段存入 history：网关会在 message 上附带 reasoning_details 等额外字段，
  // 原样留着会每轮回传给 API（非协议内容），在这里收口
  const clean: ChatMessage = {
    role: message.role,
    content: message.content,
    ...(Array.isArray(message.tool_calls) ? { tool_calls: message.tool_calls } : {}),
    ...(typeof message.tool_call_id === "string" ? { tool_call_id: message.tool_call_id } : {}),
  };
  return { message: clean, reasoning: reasoningTextOf(message), usage: data.usage, latencyMs };
}
