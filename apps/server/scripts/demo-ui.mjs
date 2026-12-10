// 前端渲染验证：stub 网关（按剧本回答）+ 真实 server，供浏览器截图检查任务树 UI。
// 不消耗真实 LLM 配额。运行：cd apps/server && pnpm exec tsx scripts/demo-ui.mjs
// 然后浏览器打开 http://localhost:3100，发送以 DEMO 开头的消息。
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// 演示日志写临时目录：不污染正式 logs/
process.env.AGENT_LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agent-demo-logs-"));

const PORT = 8932;
// LLM 响应延时（ms）：调大可放慢节奏，方便人工/自动化观察运行中的界面状态
const LLM_DELAY = Number(process.env.LLM_DELAY_MS) || 250;
const counts = { root: 0, a: 0, b: 0 };
let seq = 0;

const call = (name, args) => ({
  id: `call_${++seq}`,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const msg = (calls, reasoning) => ({
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: calls,
        reasoning_details: reasoning ? [{ type: "reasoning.summary", summary: reasoning }] : undefined,
      },
    },
  ],
  usage: { prompt_tokens: 1200, completion_tokens: 180 },
});
// 自然终止：stub 以纯文本收尾（无 tool_calls 的 assistant 消息即任务出口）
const textReply = (answer, reasoning) => ({
  choices: [
    {
      message: {
        role: "assistant",
        content: answer,
        reasoning_details: reasoning ? [{ type: "reasoning.summary", summary: reasoning }] : undefined,
      },
    },
  ],
  usage: { prompt_tokens: 1200, completion_tokens: 180 },
});

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const parsed = JSON.parse(body);
    const msgs = parsed.messages ?? [];
    // 目标完成校验请求（无工具 + 末条是校验提示词）：demo 全部放行，不消耗剧本游标
    const lastContent = String(msgs[msgs.length - 1]?.content ?? "");
    if (!(parsed.tools?.length > 0) && lastContent.includes("校验当前会话目标")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: JSON.stringify({ passed: true, reason: "demo", nextAction: "" }),
              },
            },
          ],
          usage: {},
        }),
      );
    }
    const first = String(msgs.find((m) => m.role === "user")?.content ?? "");
    const level = first.startsWith("[A]") ? "a" : first.startsWith("[B]") ? "b" : "root";
    const n = ++counts[level];
    let out;

    if (level === "root") {
      if (n === 1) {
        // 一轮并发：派生两个子 agent + 自己读一个文件
        out = msg(
          [
            call("spawn_agent", {
              task: "[A] 统计 packages/core/src 下每个文件的行数，用 markdown 列表汇报",
            }),
            call("spawn_agent", { task: "[B] 查本机系统信息，用一句话汇报" }),
            call("read_file", { path: "package.json", limit: 20 }),
          ],
          "先并行侦察：两个独立子任务派给子 agent，自己读项目清单",
        );
      } else if (n === 2) {
        // 危险操作：confirm 模式下会弹批准框（写进 gitignore 的 logs/，不留垃圾）
        out = msg(
          [call("write_file", { path: "logs/demo-ui-report.md", content: "# 演示报告\n\n- 子 agent A：行数统计\n- 子 agent B：系统信息\n" })],
          "子任务都回来了，把结论落成一份报告",
        );
      } else {
        // 按 write_file 的实际结果回答：被拒绝时不能再声称"报告已生成"。
        // 路径分隔符用 [\\/]：Windows 下 path.relative 返回反斜杠
        const wrote = msgs.some(
          (m) =>
            m.role === "tool" &&
            /^(已新建|已覆盖) logs[\\/]demo-ui-report\.md/.test(String(m.content ?? "")),
        );
        out = textReply(
          wrote
            ? "## 报告已生成\n\n- **子 Agent A** 完成了行数统计\n- **子 Agent B** 汇报了系统信息\n- 报告写入 `logs/demo-ui-report.md`\n\n| 项目 | 值 |\n| --- | --- |\n| 工作区 | agent-test |\n| 模式 | confirm |"
            : "## 报告未写入\n\n写文件没有成功（被拒绝或出错），子任务结论不受影响。",
          "整理最终答复",
        );
      }
    } else if (level === "a") {
      if (n === 1) out = msg([call("list_files", { path: "packages/core/src" })], "先看目录里有什么");
      else if (n === 2) out = msg([call("search_in_files", { keyword: "export", ext: ".ts" })], "再确认导出面");
      else out = textReply("## 行数统计\n\n- `agent.ts` 约 560 行\n- `tools.ts` 约 400 行\n- `llm.ts` 约 220 行", "汇总成列表");
    } else {
      if (n === 1) out = msg([call("get_system_info", {})], "取系统信息");
      else out = textReply("本机为 Windows x64，Node 22，约 16 核。");
    }

    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out));
    }, LLM_DELAY);
  });
});

await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

// 真实 server：环境变量先于 import 设好（loadEnvFile 不覆盖已有值）
process.env.LLM_BASE_URL = `http://127.0.0.1:${PORT}/v4`;
process.env.LLM_API_KEY = "stub";
process.env.LLM_MODEL = "stub-model";
process.env.AGENT_MODE = process.env.AGENT_MODE || "confirm"; // 可用 AGENT_MODE=auto 跑无批准流程的回归
process.env.PORT = process.env.PORT || "3100"; // 避开可能已在 3000 运行的正式服务
await import("../src/server.ts");
console.log(`demo ready: 打开 http://localhost:${process.env.PORT}，发送以 DEMO 开头的消息`);
