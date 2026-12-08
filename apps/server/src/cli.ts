/**
 * CLI 入口：pnpm dev "你的问题"
 * 网页版：pnpm serve（见 server.ts）。两者共用 agent.ts 的循环。
 * confirm 模式下，危险操作会在终端里以 y/n 询问。
 */

import readline from "node:readline/promises";
import type { ChatMessage } from "@agent/core";
import {
  loadConfig,
  logEvent,
  newSessionId,
  runAgent,
  setLogSession,
} from "@agent/core";

async function main() {
  const config = loadConfig();
  const question = process.argv[2];
  if (!question) throw new Error('用法：pnpm dev "你的问题"，或 pnpm serve 启动网页版');

  setLogSession(newSessionId()); // CLI 每次运行是一个独立会话
  logEvent("cli_start", { question });

  const history: ChatMessage[] = []; // CLI 每次运行都是全新会话，退出即失忆
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await runAgent(config, history, question, {
    onEvent: (e) => console.log(`[${e.type}] ${e.text.slice(0, 200)}`),
    mode: "confirm",
    requestApproval: async ({ tool, argsText }) => {
      const ans = await rl.question(
        `\n⚠ 批准执行 ${tool} ${argsText.slice(0, 120)}? (y/n) `,
      );
      return ans.trim().toLowerCase() === "y";
    },
  });
  rl.close();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
