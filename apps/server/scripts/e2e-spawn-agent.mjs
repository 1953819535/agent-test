// 子 agent 端到端验证（不依赖真实 LLM）：本地 stub 网关按剧本回答，
// 跑通"根 → 子 → 孙"三层嵌套链路，并验证两道防线：
//   防线① 孙层（depth=MAX）的请求里不再下发 spawn_agent 工具
//   防线② 即便模型硬要调，executeTool 也找不到该工具 → "未知工具"错误 → 模型自纠
// 运行：cd apps/server && pnpm exec tsx scripts/e2e-spawn-agent.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// 测试日志写临时目录：不污染正式 logs/（此前 e2e 的断言噪音全落在 "unknown" 会话里）
process.env.AGENT_LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agent-e2e-logs-"));

const PORT = 8931;

// 每层会话的请求计数：stub 按剧本顺序回答（单线程顺序执行，计数即剧本游标）
const counts = { root: 0, sub: 0, grand: 0 };
// 目标完成校验调用单独记账（不计入剧本游标）；rootFirstPassed 记录根层第一次校验结论
const verifyCalls = { root: 0, sub: 0, grand: 0 };
let rootFirstPassed = null;
// BYOK 路由测试：记录网关实际收到的推理参数 / 模型名 / max_tokens（选择串透传验证）
const routeCapture = {};
const checks = [];

const toolCall = (id, name, args) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const reply = (res, payload) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
};
const callsMsg = (calls, content = null) => ({
  choices: [{ message: { role: "assistant", content, tool_calls: calls } }],
  usage: {},
});
// 自然终止协议：stub 以纯文本收尾（无 tool_calls 的 assistant 消息即任务出口）
const textMsg = (answer) => ({
  choices: [{ message: { role: "assistant", content: answer } }],
  usage: {},
});
const toolTexts = (msgs, needle) =>
  msgs
    .filter((m) => m.role === "tool" && String(m.content ?? "").includes(needle))
    .map((m) => String(m.content))
    .join(" ");

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const parsed = JSON.parse(body);
    const msgs = parsed.messages ?? [];
    // 按首条用户消息（即任务描述）的前缀分层：root 任务无标记，
    // spawn 的 task 分别以 [子任务]/[孙任务] 开头（用 startsWith，防止指令文本里
    // 提到标记字面量造成误判——上一版用 includes 就栽在这里）
    const firstUser = String(msgs.find((m) => m.role === "user")?.content ?? "");
    // BYOK 路由测试请求：记录透传参数后直接收尾（不进剧本游标）
    if (firstUser.startsWith("[路由测试]")) {
      routeCapture.effort = parsed.reasoning_effort;
      routeCapture.model = parsed.model;
      routeCapture.maxTokens = parsed.max_tokens;
      return reply(res, textMsg("ROUTE_OK"));
    }
    const level = firstUser.startsWith("[孙任务]")
      ? "grand"
      : firstUser.startsWith("[子任务]")
        ? "sub"
        : "root";

    // 目标完成校验调用（无工具 + 末条消息是校验提示词）：不计剧本游标，单独记账。
    // 根层第 1 次校验判"未完成"以驱动续跑链路，其余一律放行
    const lastContent = String(msgs[msgs.length - 1]?.content ?? "");
    if (!(parsed.tools?.length > 0) && lastContent.includes("校验当前会话目标")) {
      const k = (verifyCalls[level] = verifyCalls[level] + 1);
      const passed = !(level === "root" && k === 1);
      if (level === "root" && rootFirstPassed === null) rootFirstPassed = passed;
      return reply(res, {
        choices: [
          {
            message: {
              role: "assistant",
              content: JSON.stringify({
                passed,
                reason: passed ? "任务已完成" : "任务尚未开始执行",
                nextAction: passed ? "" : "直接调用工具开始执行",
              }),
            },
          },
        ],
        usage: {},
      });
    }

    const n = ++counts[level];

    // 防线①断言：孙层的 tools 里不应再有 spawn_agent（结构性防线：连选项都不给）
    const offered = (parsed.tools ?? []).some((t) => t.function?.name === "spawn_agent");
    if (level === "grand" && n === 1) {
      checks.push(["防线①：孙层请求不下发 spawn_agent 工具", offered === false]);
    }

    if (level === "root") {
      if (n === 1) {
        // 第 1 轮故意只表态不行动（"我先…"）：验证窄防线注入纠正后拉回执行
        return reply(res, textMsg("我先看一下项目结构。"));
      }
      if (n === 2) {
        return reply(
          res,
          callsMsg(
            [
              toolCall("call_root_1", "spawn_agent", {
                task:
                  "[子任务] 请把本任务再派生给下一层（新 task 以 [孙任务] 开头），拿到结果后汇报",
              }),
            ],
            "先派生子 agent 验证嵌套链路", // 带文本的工具轮：旁白事件（type:text）的上抛路径
          ),
        );
      }
      // 根第 3 轮：spawn 工具结果应带回子链结论
      const subResult = toolTexts(msgs, "SUB_OK").slice(0, 60);
      return reply(res, textMsg(`ROOT_OK ${subResult}`));
    }

    if (level === "sub") {
      if (n === 1) {
        return reply(
          res,
          callsMsg([toolCall("call_sub_1", "spawn_agent", { task: "[孙任务] 尝试继续派生下一层" })]),
        );
      }
      const grandResult = toolTexts(msgs, "GATE_OK").slice(0, 60);
      return reply(res, textMsg(`SUB_OK ${grandResult}`));
    }

    // grand 层：stub 故意继续派生 → 应收到"未知工具"错误 → 自纠后 finish
    if (n === 1) {
      return reply(res, callsMsg([toolCall("call_grand_1", "spawn_agent", { task: "继续套娃" })]));
    }
    const gateMsg = msgs
      .filter((m) => m.role === "tool")
      .map((m) => String(m.content))
      .find((c) => c.includes("未知工具"));
    checks.push(["防线②：孙层硬调 spawn_agent 被拒（未知工具错误文本）", gateMsg !== undefined]);
    return reply(res, textMsg("GATE_OK"));
  });
});

await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const { runAgent, chat, setLogSession, buildLogReport } = await import("@agent/core");
setLogSession("e2e"); // 临时日志目录内的会话标记，便于区分测试与真实运行
const config = {
  apiKey: "stub",
  baseUrl: `http://127.0.0.1:${PORT}/v4`,
  model: "stub-model",
  timeoutMs: 30_000,
};

const history = [];
const events = [];
const answer = await runAgent(config, history, "根任务：请派生子 agent 完成嵌套链路验证", {
  mode: "auto",
  onEvent: (e) => events.push(e),
});

// 调试：DEBUG_EVENTS=1 打印全部事件（排查归属标签时用）
if (process.env.DEBUG_EVENTS) {
  for (const e of events) console.log(JSON.stringify(e).slice(0, 220));
}

// —— 归属标签（任务树的前置条件）：子/孙层事件挂到各自的 spawn 调用下，根层事件无 parentCallId ——
const subCalls = events.filter((e) => e.type === "tool_call" && e.depth === 1);
const grandCalls = events.filter((e) => e.type === "tool_call" && e.depth === 2);
const summaries = events.filter((e) => e.type === "summary");
const answers = events.filter((e) => e.type === "answer");
checks.push([
  "子 agent 事件带归属标签（parentCallId=根的 spawn 调用 / agent-1 / depth=1）",
  subCalls.length === 1 && subCalls.every((e) => e.parentCallId === "call_root_1" && e.agentId === "agent-1"),
]);
checks.push([
  "孙 agent 事件挂到子级 spawn 调用下（call_sub_1 / agent-2 / depth=2）",
  grandCalls.length === 1 && grandCalls.every((e) => e.parentCallId === "call_sub_1" && e.agentId === "agent-2"),
]);
checks.push([
  "根层事件标 root 且无 parentCallId",
  events.filter((e) => e.agentId === "root" && e.type !== "summary").every((e) => e.parentCallId === undefined),
]);
checks.push([
  "子 agent 过程事件已上抛（任务树需要）：工具结果带归属标签",
  events.some((e) => e.type === "tool_result" && e.depth === 1 && e.parentCallId === "call_root_1"),
]);
checks.push([
  "带文本的工具轮产生旁白事件（type:text，活动流正文块）",
  events.some((e) => e.type === "text" && e.agentId === "root" && !e.parentCallId),
]);
checks.push([
  "子级 answer/summary 不上抛（全程只有 1 个 answer、1 个 summary）",
  summaries.length === 1 && answers.length === 1,
]);
checks.push([
  "summary 统计正确（spawned=2，轮数≥2）",
  summaries[0]?.stats?.spawned === 2 && summaries[0]?.stats?.rounds >= 2,
]);

checks.push([
  "根任务最终答案带回整条子链结论（ROOT/SUB/GATE）",
  answer.includes("ROOT_OK") && answer.includes("SUB_OK") && answer.includes("GATE_OK"),
]);
// 协议合法性：每条 tool 结果都必须紧跟携带对应 tool_calls 的 assistant 消息
checks.push([
  "history 协议合法（tool 结果紧跟 assistant tool_calls）",
  history.every((m, i) => m.role !== "tool" || history[i - 1]?.role === "assistant"),
]);
// 子级内部轮次不进根 history：真实的工具结果只有 spawn 一条（自然终止下没有 finish 的"已提交"回执）
checks.push([
  "派生预算只记在根任务（history 无子级内部轮次）",
  history.filter((m) => m.role === "tool").length === 1,
]);
// 自然终止：最终一条 assistant 消息是纯文本（无 tool_calls），即本轮出口
const lastMsg = history[history.length - 1];
checks.push([
  "三个层级都经自然终止收尾（最终消息为纯文本，无 finish 工具调用）",
  lastMsg?.role === "assistant" &&
    !lastMsg.tool_calls?.length &&
    String(lastMsg.content ?? "").includes("ROOT_OK"),
]);
// 目标校验续跑：根层第 1 轮表态文本应被判"未完成"并注入提醒拉回执行，收尾时第 2 次校验放行
checks.push([
  "目标校验续跑：表态文本判未完成→续跑→派生→收尾校验放行（根层主循环 3 轮、校验 2 次）",
  counts.root === 3 && verifyCalls.root === 2 && rootFirstPassed === false,
]);
// 其余层级自然收尾时各触发 1 次校验且全部放行（不误伤正常完成的任务）
checks.push([
  "目标校验不误伤：子/孙层收尾校验各 1 次且放行",
  verifyCalls.sub === 1 && verifyCalls.grand === 1,
]);

// —— 重试验证：LLM 层对 5xx 自动重试（前两次 500，第三次成功）——
let retryAttempts = 0;
const retryServer = http.createServer((req, res) => {
  retryAttempts += 1;
  if (retryAttempts < 3) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("boom");
    return;
  }
  reply(res, {
    choices: [
      {
        message: {
          role: "assistant",
          content: "RETRY_OK",
        },
      },
    ],
    usage: {},
  });
});
await new Promise((r) => retryServer.listen(0, "127.0.0.1", r));
const retryPort = retryServer.address().port;
const retryResult = await chat(
  {
    apiKey: "stub",
    baseUrl: `http://127.0.0.1:${retryPort}/v4`,
    model: "stub",
    timeoutMs: 20_000,
  },
  [{ role: "user", content: "hi" }],
);
checks.push([
  "LLM 层对 5xx 自动重试（第 3 次成功，共 3 次请求）",
  retryAttempts === 3 && String(retryResult.message.content) === "RETRY_OK",
]);
retryServer.close();

// —— 中止验证：用户点停止 → AbortSignal 中止在途 LLM 请求（不再等本轮生成完）——
const abortServer = http.createServer((req, res) => {
  res.on("error", () => {}); // 客户端中止后连接已断，写响应报错吞掉即可
  // 模拟慢生成：3 秒后才回答；中止应在远小于 3s 内返回
  setTimeout(() => reply(res, textMsg("TOO_LATE")), 3000);
});
await new Promise((r) => abortServer.listen(0, "127.0.0.1", r));
const abortController = new AbortController();
setTimeout(() => abortController.abort(), 500); // 500ms 后模拟用户点停止
const abortStartedAt = Date.now();
const abortAnswer = await runAgent(
  {
    apiKey: "stub",
    baseUrl: `http://127.0.0.1:${abortServer.address().port}/v4`,
    model: "stub",
    timeoutMs: 20_000,
  },
  [],
  "慢任务",
  { mode: "auto", signal: abortController.signal },
);
const abortElapsed = Date.now() - abortStartedAt;
checks.push([
  `中止在途请求：点停止后 ${abortElapsed}ms 返回取消答复（不等 3s 慢生成）`,
  abortAnswer === "（任务已取消）" && abortElapsed < 2000,
]);
abortServer.close();

// —— 日志口径一致性：analyze_logs 必须读到 AGENT_LOG_DIR 指向的本测试日志 ——
// （此前 log-report 硬编码 workspaceRoot()/logs，测试目录下会读错目录）
const report = await buildLogReport(1);
checks.push([
  "日志口径一致：analyze_logs 读到的是 AGENT_LOG_DIR 指向的测试日志",
  report.includes("会话 1 个"),
]);

// —— BYOK 模型路由：前端配置（PUT /api/models）→ chat 带选择串 → 推理参数映射透传到网关 ——
// 此后启动真实 server（此前只测 core 循环），LLM 网关仍指向上面的 stub
process.env.LLM_API_KEY = "env-fallback";
process.env.LLM_BASE_URL = `http://127.0.0.1:${PORT}/v4`;
process.env.LLM_MODEL = "env-model";
process.env.PORT = "8933"; // 应用服务端口（避开开发常用端口）
process.env.MODEL_CONFIG_FILE = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), "agent-e2e-models-")),
  "models.json",
);
await import("../src/server.ts");
const app = "http://127.0.0.1:8933";
for (let i = 0; i < 30; i++) {
  try {
    await fetch(`${app}/api/meta`);
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** 极简 SSE 消费（node 端版）：POST 并把事件帧解析成数组 */
async function readSse(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const events = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let m;
    while ((m = /\r?\n\r?\n/.exec(buf))) {
      const frame = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      const data = frame
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5))
        .join("\n");
      if (data) {
        try {
          events.push(JSON.parse(data));
        } catch {
          // 坏帧跳过
        }
      }
    }
  }
  return { status: res.status, events };
}

const putRes = await fetch(`${app}/api/models`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    providers: [
      {
        id: "prov1",
        name: "测试供应商",
        enabled: true,
        baseUrl: `http://127.0.0.1:${PORT}/v4`,
        apiKey: "k-test",
        models: [
          {
            id: "model-a",
            enabled: true,
            contextWindow: 1_000_000,
            maxTokens: 4000,
            reasoningLevels: ["low", "high"],
            reasoningMap: { low: { reasoning_effort: "low" }, high: { reasoning_effort: "high" } },
          },
        ],
      },
    ],
  }),
});
checks.push(["BYOK：PUT /api/models 保存供应商配置", putRes.ok]);

const chat1 = await readSse(`${app}/api/chat/stream`, {
  message: "[路由测试] 你好",
  model: "prov1/model-a$high",
});
const answer1 = chat1.events.find((e) => e.type === "answer")?.text ?? "";
checks.push([
  "BYOK：选择串 prov1/model-a$high 生效（网关收到 reasoning_effort=high + model/model-a + max_tokens=4000）",
  chat1.status === 200 &&
    routeCapture.effort === "high" &&
    routeCapture.model === "model-a" &&
    routeCapture.maxTokens === 4000 &&
    answer1.includes("ROUTE_OK"),
]);

const badLevel = await fetch(`${app}/api/chat/stream`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ message: "[路由测试] 你好", model: "prov1/model-a$mega" }),
});
checks.push([
  "BYOK：未配置的推理等级被 400 拒绝（不静默落默认模型）",
  badLevel.status === 400,
]);

const got = await fetch(`${app}/api/models`).then((r) => r.json());
checks.push([
  "BYOK：GET /api/models 回读注册表（供应商与模型行完整）",
  got.providers?.length === 1 && got.providers[0].models?.[0]?.id === "model-a",
]);

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failed += 1;
}
console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
server.close();
process.exit(failed === 0 ? 0 : 1);
