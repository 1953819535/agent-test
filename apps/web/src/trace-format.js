/**
 * 轨迹展示的纯函数：怎么把一行工具调用"一句话说清"。
 * 组件只负责渲染，判断逻辑集中在这里，实时流与回看共用。
 */

import { escapeHtml } from "./escape.js";

/** `tool({"a":1})` → {a:1}；解析不了返回 null */
export function parseArgs(text) {
  const s = String(text ?? "");
  const i = s.indexOf("{");
  const j = s.lastIndexOf("}");
  if (i < 0 || j <= i) return null;
  try {
    return JSON.parse(s.slice(i, j + 1));
  } catch {
    return null;
  }
}

/** 各工具"最该让人一眼看到"的参数：路径 / 命令 / 关键词 / URL / 任务 */
const SUMMARY_KEYS = {
  read_file: "path",
  list_files: "path",
  search_in_files: "keyword",
  http_get: "url",
  write_file: "path",
  edit_file: "path",
  delete_file: "path",
  run_command: "command",
  spawn_agent: "task",
};

const oneLine = (v, n = 72) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

/** 工具行的一行摘要（参数列）；没有参数的工具返回空串 */
export function argSummary(tool, argsText) {
  const a = parseArgs(argsText);
  if (!a) return "";
  const key = SUMMARY_KEYS[tool];
  const main = key ? a[key] : Object.values(a).find((v) => typeof v === "string" && v);
  if (main == null || main === "") return "";
  let s = oneLine(main);
  if (tool === "read_file" && Number(a.offset) > 1) s += ` · 第 ${Number(a.offset)} 行起`;
  if (tool === "search_in_files" && a.ext) s += ` · ${a.ext}`;
  if (tool === "analyze_logs") s = `最近 ${Number(a.days) || 1} 天`;
  return s;
}

/** 耗时：ms / s / m+s 三档，避免"48231ms"这种读不动的数字 */
export function fmtMs(ms) {
  const n = Number(ms) || 0;
  if (n >= 59_950) {
    // 秒级四舍五入可能进位到 60s：先取整秒再拆分钟，避免 "1m60s" / "60.0s"
    const totalSec = Math.round(n / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return s === 0 ? `${m}m` : `${m}m${s}s`;
  }
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`;
}

/** 事件归属 → 人类可读标签：根层 = 主 Agent；agent-3 = 子 Agent #3 */
export function agentLabel(agentId) {
  const m = /^agent-(\d+)$/.exec(String(agentId ?? ""));
  return m ? `子 Agent #${m[1]}` : "主 Agent";
}

/** 一次运行的摘要统计：右侧面板头部与对话内的"运行胶囊"共用，保证两处数字一致。
 *  轮数只来自服务端 summary 事件（活动流里没有轮次行可数），收尾前为 null（不显示） */
export function runStats(tree) {
  const rows = tree ? Object.values(tree.index || {}) : [];
  const tools = rows.filter((r) => r.kind === "tool");
  return {
    rounds: tree?.summary?.rounds ?? null,
    tools: tools.length,
    spawned: tools.filter((r) => r.tool === "spawn_agent").length,
    failed: tools.filter((r) => r.state === "error" && !r.policy).length,
    rejected: tools.filter((r) => r.policy).length,
    ms: tree?.summary?.durationMs ?? null,
  };
}

/** 长文本截断并注明原始长度（缺失部分不脑补） */
export function cut(text, n) {
  const t = String(text ?? "");
  return t.length > n ? `${t.slice(0, n)}\n…(已截断，共 ${t.length} 字符)` : t;
}

/** 深度优先收集所有待批准的行（含子 agent 嵌套），按发生顺序返回——ApprovalDock 的队列 */
export function collectConfirmRows(rows, out = []) {
  for (const r of rows ?? []) {
    if (r.state === "confirm") out.push(r);
    if (r.children?.length) collectConfirmRows(r.children, out);
  }
  return out;
}

/** 当前正在执行的工具行：最后一个 state=pending 的工具调用（spawn 嵌套取最深，执行串行）。
 *  返回 null = 模型思考中 / 等待批准 / 轮间隙，调用方回退显示运行状态文本 */
export function activeToolRow(tree) {
  let found = null;
  const walk = (rows) => {
    for (const r of rows ?? []) {
      if (r.kind !== "tool") continue;
      if (r.state === "pending") found = r;
      if (r.children?.length) walk(r.children);
    }
  };
  walk(tree?.rows ?? []);
  return found;
}

/** 参数 JSON 的人类可读形式（展开详情里用） */
export function prettyArgs(argsText, max = 1200) {
  const a = parseArgs(argsText);
  return cut(a ? JSON.stringify(a, null, 2) : argsText, max);
}

/**
 * 批准前的参数预览：用户得知道自己批的是什么。
 * 返回已转义的 HTML 片段；解析不了返回 null，由调用方回退到原始文本。
 */
export function confirmPreviewHtml(tool, argsText) {
  const a = parseArgs(argsText);
  if (!a) return null;
  if (tool === "write_file") {
    return `<div class="pv-path">${escapeHtml(a.path)}</div><pre class="pv-code">${escapeHtml(cut(a.content, 600))}</pre>`;
  }
  if (tool === "edit_file") {
    return (
      `<div class="pv-path">${escapeHtml(a.path)}</div>` +
      `<pre class="pv-code"><span class="pv-del">- ${escapeHtml(cut(a.oldText, 400))}</span>` +
      `<span class="pv-add">+ ${escapeHtml(cut(a.newText, 400))}</span></pre>`
    );
  }
  if (tool === "run_command") {
    return `<pre class="pv-code pv-cmd">${escapeHtml(cut(a.command, 300))}</pre>`;
  }
  return null;
}
