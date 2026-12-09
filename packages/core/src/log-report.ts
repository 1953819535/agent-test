/**
 * 日志统计报告：把 logs/*.jsonl 的事件流聚合成一份人/模型可读的摘要。
 *
 * 设计取舍：
 *   - 只输出聚合指标和少量样本，不 dump 原始事件（日志里可能有文件内容片段）
 *   - history_snapshot 的内容不参与统计（体积大且含完整对话）
 *   - 本模块只负责"事实层"（统计），"判断/建议"由调用它的模型给出
 */

import fs from "node:fs/promises";
import path from "node:path";
import { isLogFileName, logDir } from "./logger.js";

interface LogEvent {
  ts?: string;
  session?: string;
  type?: string;
  [key: string]: unknown;
}

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
    cached_read_tokens?: number;
  };
}

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const avg = (xs: number[]): number =>
  xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0;

async function loadEvents(
  days: number,
): Promise<{ files: string[]; events: LogEvent[] }> {
  // 写入口径的唯一来源（logger.logDir）：AGENT_LOG_DIR 覆盖时 analyze_logs 也读同一目录
  const dir = logDir();
  let all: string[] = [];
  try {
    all = await fs.readdir(dir);
  } catch {
    return { files: [], events: [] };
  }
  const files = all
    .filter((f) => isLogFileName(f))
    .sort()
    .slice(-days);
  const events: LogEvent[] = [];
  for (const f of files) {
    const text = await fs.readFile(path.join(dir, f), "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line) as LogEvent);
      } catch {
        // 坏行跳过
      }
    }
  }
  return { files, events };
}

/** 未标记会话 = 脚本/测试噪音（真实运行都有 session id），统计时排除 */
const SKIP_SESSIONS = new Set(["unknown"]);

export async function buildLogReport(days = 1): Promise<string> {
  const safeDays = Math.min(7, Math.max(1, Math.floor(days)));
  const { files, events: rawEvents } = await loadEvents(safeDays);
  if (!files.length) {
    return "还没有日志文件（logs/ 目录为空）。先和 agent 对话几次再来分析。";
  }
  const events = rawEvents.filter((e) => !SKIP_SESSIONS.has(str(e.session)));
  const skipped = rawEvents.length - events.length;

  const byType = (t: string) => events.filter((e) => e.type === t);
  const sessions = new Set(events.map((e) => str(e.session)).filter(Boolean));
  const userInputs = byType("user_input");
  const turns = byType("turn_end");
  const llmCalls = byType("llm_call");
  const llmOk = llmCalls.filter((e) => e.ok === true);
  const llmFail = llmCalls.length - llmOk.length;
  const toolResults = byType("tool_result");

  // —— token 汇总（成本分析）——
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  for (const e of llmOk) {
    const u = (e.usage ?? {}) as Usage;
    promptTokens += num(u.prompt_tokens);
    completionTokens += num(u.completion_tokens);
    cachedTokens += num(
      u.prompt_tokens_details?.cached_tokens ??
        u.prompt_tokens_details?.cached_read_tokens,
    );
  }

  // —— 轮次分布 / 出口分布（循环效率与健康度）——
  const rounds = turns.map((e) => num(e.rounds));
  const exitCount = new Map<string, number>();
  for (const t of turns) {
    const k = str(t.exit) || "?";
    exitCount.set(k, (exitCount.get(k) ?? 0) + 1);
  }
  const abnormal = turns.filter((t) => str(t.exit) && str(t.exit) !== "stop").length;
  // 目标校验（防"只表态不行动"）的运行情况：判定次数 / 未通过 / 续跑次数
  const continuations = byType("goal_continuation").length;
  const goalVerifyRuns = byType("goal_verify_result").length;
  const goalVerifyFails = events.filter(
    (e) => e.type === "goal_verify_result" && e.passed === false,
  ).length;

  // —— 工具统计（成功率 / 热点 / 错误样本）——
  const toolStats = new Map<
    string,
    { calls: number; errors: number; latencies: number[] }
  >();
  // 策略拒绝（只读模式禁用 / 用户未批准）不是故障：分开统计，避免污染成功率与错误样本。
  // 新事件带结构化 code:"policy"；正则只作旧日志（无 code 字段）的回退
  const isPolicyReject = (e: LogEvent): boolean =>
    e.code === "policy" || /^(错误：当前处于只读模式|用户未批准)/.test(str(e.resultPreview));
  for (const e of toolResults) {
    const name = str(e.tool) || "?";
    const s = toolStats.get(name) ?? { calls: 0, errors: 0, latencies: [] };
    s.calls += 1;
    if (e.ok === false && !isPolicyReject(e)) s.errors += 1;
    s.latencies.push(num(e.latencyMs));
    toolStats.set(name, s);
  }
  const totalCalls = toolResults.length;
  const totalErrors = toolResults.filter((e) => e.ok === false).length;
  const policyRejects = toolResults.filter((e) => e.ok === false && isPolicyReject(e)).length;
  const realErrors = totalErrors - policyRejects;
  const effectiveCalls = totalCalls - policyRejects;
  const successRate = effectiveCalls
    ? Math.round(((effectiveCalls - realErrors) / effectiveCalls) * 100)
    : 100;

  const llmLatencies = llmOk.map((e) => num(e.latencyMs));

  const lines: string[] = [];
  lines.push(`# Agent 日志统计（最近 ${safeDays} 天：${files.join(", ")}）`);
  lines.push(
    `会话 ${sessions.size} 个 | 用户消息 ${userInputs.length} 条 | 完成轮次 ${turns.length}` +
      (skipped ? `（已排除未标记测试会话的 ${skipped} 条事件）` : ""),
  );
  lines.push(
    `每轮次轮数：平均 ${avg(rounds)}，分布 [${rounds.join(", ")}] | 非正常结束 ${abnormal} 次`,
  );
  lines.push(
    `出口分布：${[...exitCount.entries()].map(([k, v]) => `${k} ${v}`).join(" | ") || "（无）"}` +
      `（stop=自然收尾，其余为非正常出口）`,
  );
  lines.push(
    `目标校验：判定 ${goalVerifyRuns} 次（未通过 ${goalVerifyFails}），续跑 ${continuations} 次` +
      (turns.length ? `（续跑/完成轮次 ${(continuations / turns.length).toFixed(2)}）` : ""),
  );
  lines.push(
    `LLM 调用 ${llmCalls.length} 次（失败 ${llmFail}），平均延迟 ${avg(llmLatencies)}ms，最大 ${Math.max(0, ...llmLatencies)}ms`,
  );
  lines.push(
    `Token：prompt ${promptTokens} / completion ${completionTokens} / 缓存命中 ${cachedTokens}` +
      (promptTokens
        ? `（缓存率 ${Math.round((cachedTokens / promptTokens) * 100)}%）`
        : ""),
  );
  lines.push(
    `工具调用 ${totalCalls} 次，成功率 ${successRate}%` +
      (policyRejects ? `（另：策略拒绝 ${policyRejects} 次——只读模式/用户未批准，非故障）` : ""),
  );

  const spawns = byType("agent_spawn");
  if (spawns.length) {
    const spawnDone = byType("agent_spawn_done");
    const spawnSaved = byType("agent_spawn_saved");
    lines.push(
      `子 agent：派生 ${spawns.length} 次（完成 ${spawnDone.length} / 失败 ${byType("agent_spawn_failed").length} / 未正常结束 ${byType("agent_spawn_abnormal").length}），` +
        `平均耗时 ${avg(spawnDone.map((e) => num(e.latencyMs)))}ms` +
        (spawnSaved.length ? `；超长结论落盘 ${spawnSaved.length} 次` : ""),
    );
  }

  lines.push("", "工具明细（按调用次数排序）：");
  const sorted = [...toolStats.entries()].sort((a, b) => b[1].calls - a[1].calls);
  for (const [name, s] of sorted) {
    lines.push(
      `- ${name}: ${s.calls} 次，错误 ${s.errors}，平均耗时 ${avg(s.latencies)}ms`,
    );
  }

  const errorSamples = toolResults.filter((e) => e.ok === false && !isPolicyReject(e)).slice(-5);
  if (errorSamples.length) {
    lines.push("", "最近工具错误样本：");
    for (const e of errorSamples) {
      lines.push(`- [${str(e.tool)}] ${str(e.resultPreview).slice(0, 120)}`);
    }
  }

  const inputs = userInputs.slice(-8);
  if (inputs.length) {
    lines.push("", "最近用户输入（节选，用于判断需求类型）：");
    for (const e of inputs) lines.push(`- ${str(e.text).slice(0, 80)}`);
  }

  return lines.join("\n");
}
