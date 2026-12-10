/**
 * 结构化日志（JSONL）：每行一个事件，落在工作区根目录 logs/YYYY-MM-DD.jsonl
 *
 * 用途：给"开发侧的 AI"（编码助手/分析脚本）复盘 agent 行为、找优化点。
 * 原则：
 *   - 只记分析需要的字段；API Key、请求头等秘密永不写入
 *   - 本地同步追加写（日志量小，简单优先），写失败不影响主流程
 *   - logs/ 已在 .gitignore 里，日志不随代码提交
 *
 * 事件类型约定（用 grep 就能筛）：
 *   server_start / user_input / round / llm_call / tool_call / tool_result
 *   / turn_end / history_snapshot / session_reset
 */

import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { workspaceRoot } from "./paths.js";

/** 写入口径的唯一来源：log-report（analyze_logs）也调它，保证"写哪读哪"。
 *  运行时读取 AGENT_LOG_DIR（而非模块顶层）：.env 由 loadConfig 在启动时才注入，
 *  顶层求值会拿不到覆盖值（测试/演示脚本的临时目录就失效了） */
export function logDir(): string {
  const dir = process.env.AGENT_LOG_DIR;
  return dir ? path.resolve(dir) : path.join(workspaceRoot(), "logs");
}

/** 日志文件名：按本地日期切分（UTC+8 下凌晨 0-8 点不会写进"昨天"） */
export function logFileName(now = new Date()): string {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  return `${date}.jsonl`;
}

/** 是否是合法的日志文件名：log-report 选文件时用它，避免正则规则被复制两份 */
export function isLogFileName(name: string): boolean {
  return /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name);
}

/** 当前会话号：一次服务进程（或其间的 reset）内的所有事件同属一个会话 */
let currentSession = "unknown";

// 并发请求下 setLogSession 会被互相覆盖：用 ALS 给每个请求/运行一个会话上下文，
// logEvent 优先取上下文（server 的每次运行都经 runWithLogSession 包裹）
const sessionAls = new AsyncLocalStorage<string>();

/** 在指定会话上下文里执行 fn：期间所有 logEvent 归属该会话（并发会话不串台） */
export function runWithLogSession<T>(sessionId: string, fn: () => T): T {
  return sessionAls.run(sessionId, fn);
}

export function newSessionId(): string {
  return Math.random().toString(36).slice(2, 8);
}

export function setLogSession(id: string): void {
  currentSession = id;
}

/** 记录一个事件。type 是事件类型，data 是该类型的负载（尽量只放可分析的字段） */
export function logEvent(
  type: string,
  data: Record<string, unknown> = {},
): void {
  const now = new Date();
  // 会话归属：ALS 上下文优先（同一进程并发请求互不覆盖），否则退回进程级 setLogSession
  const session = sessionAls.getStore() ?? currentSession;
  const line = JSON.stringify({
    ts: now.toISOString(),
    session,
    type,
    ...data,
  });
  try {
    const dir = logDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, logFileName(now)), line + "\n");
  } catch (e) {
    console.error("[logger] 写日志失败:", (e as Error).message);
  }
}
