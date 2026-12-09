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
const callsMsg = (calls) => ({
  choices: [{ message: { role: "assistant", content: null, tool_calls: calls } }],
  usage: {},
});
// 合规模型：finish 必须走工具调用（纯文本结束会被真实循环按协议违规纠偏——上一版踩过这个坑，
// 链路虽然最终经 protocol_accepted 出口跑通，但没覆盖标准 finish 路径）
let finishSeq = 0;
const finishMsg = (answer) =>
  callsMsg([toolCall(`call_finish_${++finishSeq}`, "finish", { answer })]);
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
    const level = firstUser.startsWith("[孙任务]")
      ? "grand"
      : firstUser.startsWith("[子任务]")
        ? "sub"
        : "root";
    const n = ++counts[level];

    // 防线①断言：孙层的 tools 里不应再有 spawn_agent（结构性防线：连选项都不给）
    const offered = (parsed.tools ?? []).some((t) => t.function?.name === "spawn_agent");
    if (level === "grand" && n === 1) {
      checks.push(["防线①：孙层请求不下发 spawn_agent 工具", offered === false]);
    }

    if (level === "root") {
      if (n === 1) {
        return reply(
          res,
          callsMsg([
            toolCall("call_root_1", "spawn_agent", {
              task:
                "[子任务] 请把本任务再派生给下一层（新 task 以 [孙任务] 开头），拿到结果后用 finish 汇报",
            }),
          ]),
        );
      }
      // 根第 2 轮：spawn 工具结果应带回子链结论
      const subResult = toolTexts(msgs, "SUB_OK").slice(0, 60);
      return reply(res, finishMsg(`ROOT_OK ${subResult}`));
    }

    if (level === "sub") {
      if (n === 1) {
        return reply(
          res,
          callsMsg([toolCall("call_sub_1", "spawn_agent", { task: "[孙任务] 尝试继续派生下一层" })]),
        );
      }
      const grandResult = toolTexts(msgs, "GATE_OK").slice(0, 60);
      return reply(res, finishMsg(`SUB_OK ${grandResult}`));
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
    return reply(res, finishMsg("GATE_OK"));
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
// 子级内部轮次不进根 history：除 finish 的"已提交"回执外，真实的工具结果只有 spawn 一条
checks.push([
  "派生预算只记在根任务（history 无子级内部轮次）",
  history.filter((m) => m.role === "tool" && m.content !== "已提交").length === 1,
]);
checks.push([
  "三个层级都经标准 finish 协议收尾（非纠偏兜底）",
  answer.includes("ROOT_OK") && answer.includes("SUB_OK") && answer.includes("GATE_OK"),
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
          content: null,
          tool_calls: [toolCall("call_retry_finish", "finish", { answer: "RETRY_OK" })],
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
  retryAttempts === 3 && retryResult.message.tool_calls?.[0]?.function?.name === "finish",
]);
retryServer.close();

// —— 日志口径一致性：analyze_logs 必须读到 AGENT_LOG_DIR 指向的本测试日志 ——
// （此前 log-report 硬编码 workspaceRoot()/logs，测试目录下会读错目录）
const report = await buildLogReport(1);
checks.push([
  "日志口径一致：analyze_logs 读到的是 AGENT_LOG_DIR 指向的测试日志",
  report.includes("会话 1 个"),
]);

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failed += 1;
}
console.log(failed === 0 ? "\n全部通过" : `\n${failed} 项失败`);
server.close();
process.exit(failed === 0 ? 0 : 1);
