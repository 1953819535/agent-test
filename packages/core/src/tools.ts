/**
 * 第 2 步：工具抽象（最小版）
 * 第 2.5 步：三个只读操作系统工具（读文件 / 列目录 / 看系统信息）
 * 第 2.6 步：循环增强——内容搜索、HTTP 请求、read_file 分页（让串行链条变深）
 *
 * 一个工具 = 写给模型看的"说明书"（name / description / parameters）
 *          + 真正干活的 execute 函数
 * execute 必须返回字符串——工具结果以纯文本回填给模型（协议要求）
 *
 * 安全边界（最小沙箱）：
 *   1. 只做只读操作，故意不提供执行命令/写文件类工具（那需要权限确认，后面步骤加）
 *   2. 文件类工具只能访问"会话工作区"内部——工作区由调用方经 ToolContext 传入（Sandbox 校验）
 *   3. 大输出一律截断（read_file 500 行 / http_get 4KB / 搜索 50 条命中）
 */

import { readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { ToolSchema } from "./llm.js";
import { buildLogReport } from "./log-report.js";
import type { Sandbox } from "./paths.js";
import { opsTools } from "./ops-tools.js";

/**
 * 执行上下文：工具干活需要的环境，由 agent 循环统一传入。
 * 工具自己不找工作目录——目录由"会话"决定，这是多工作区的关键改造。
 */
export interface ToolContext {
  sandbox: Sandbox;
  /** 会话标识（可选）：共享缓存/检查点按它隔离，多会话并行时不互相污染 */
  sessionId?: string;
  /** 本运行动态注册的工具（如 spawn_agent）：由 agent 循环按运行状态构建，优先于全局清单匹配 */
  extraTools?: Tool[];
}

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema：描述参数长什么样，模型照着填 */
  parameters: Record<string, unknown>;
  /**
   * 危险工具标记（写文件/执行命令/回滚）。
   * 必填：显式声明"安全/危险"，避免新工具漏写字段被默认当作安全（readonly 下放行）。
   * 权限模式为 readonly 时直接禁用；confirm 时需要用户批准才执行；auto 时放行。
   */
  dangerous: boolean;
  /**
   * 第三个参数是本次调用的 callId（由循环透传）：工具需要知道"自己是被哪次调用触发的"
   * 才能给内部产生的异步事件打归属标签（如 spawn_agent 派生的子 agent 事件）。
   * 作为参数而非写进共享 ctx——同一轮的并发调用共享 ctx，写字段会互相覆盖。
   */
  execute(
    args: Record<string, unknown>,
    ctx: ToolContext,
    callId?: string,
  ): Promise<string>;
}

// ---------- 内容搜索的范围控制 ----------

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build"]);
const SKIP_FILES = new Set([".env", "pnpm-lock.yaml", "package-lock.json"]); // .env 含密钥，绝不搜索
/** read_file 同样拒绝的敏感文件（search 跳过但 read 不跳过是历史漏洞） */
const DENY_READ_RES = [/(^|[\\/])\.env(\..*)?$/, /(^|[\\/])data[\\/]models\.json$/i];
const MAX_READ_BYTES = 4 * 1024 * 1024; // 单文件读取上限：超过直接拒绝，防一次调用顶爆内存
const MAX_SEARCH_FILE_BYTES = 1 * 1024 * 1024; // 搜索时跳过超大文件
const MAX_LIST_ENTRIES = 300; // 列目录条数上限
const TEXT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".txt",
  ".html",
  ".css",
  ".yml",
  ".yaml",
]);
const MAX_HITS = 50; // 最多返回的命中条数，防止结果爆炸撑爆上下文

/**
 * 递归遍历项目目录，收集包含关键词的行。
 * 刻意只返回"坐标"（文件:行号:内容摘要），不返回上下文——
 * 模型想看上下文就必须再调 read_file，这个断裂正是驱动循环的齿轮。
 */
async function searchProject(
  keyword: string,
  extFilter: string | null,
  sandbox: Sandbox,
): Promise<string[]> {
  const hits: string[] = [];
  const lowerKeyword = keyword.toLowerCase();

  async function walk(dir: string): Promise<void> {
    if (hits.length >= MAX_HITS) return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (hits.length >= MAX_HITS) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full);
        continue;
      }
      if (SKIP_FILES.has(entry.name)) continue;
      const ext = path.extname(entry.name);
      const matchExt = extFilter ? ext === extFilter : TEXT_EXTS.has(ext);
      if (!matchExt) continue;
      // 读不了的文件（二进制等）直接跳过；大文件不读入内存
      const st = await stat(full).catch(() => null);
      if (!st || st.size > MAX_SEARCH_FILE_BYTES) continue;
      const text = await readFile(full, "utf8").catch(() => "");
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(lowerKeyword)) {
          hits.push(
            `${sandbox.rel(full)}:${i + 1}: ${lines[i].trim().slice(0, 120)}`,
          );
          if (hits.length >= MAX_HITS) return;
        }
      }
    }
  }

  await walk(sandbox.root);
  return hits;
}

/** 示例工具 1：无参数，验证最简单的调用路径 */
const getCurrentTime: Tool = {
  name: "get_current_time",
  dangerous: false,
  description: "获取当前本地时间",
  parameters: { type: "object", properties: {} }, // 空的 properties = 这个工具不需要参数
  async execute() {
    return new Date().toString();
  },
};

/** 示例工具 3：读项目内的文件——分页读取，驱动"迭代式阅读"循环 */
const readFileTool: Tool = {
  name: "read_file",
  dangerous: false,
  description:
    "读取工作区内一个文本文件的指定行范围。默认返回前 100 行，结果头部标注总行数，用 offset/limit 翻页读后续内容",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "相对工作区根目录的路径，如 src/main.ts",
      },
      offset: { type: "number", description: "起始行号（从 1 开始），默认 1" },
      limit: {
        type: "number",
        description: "本次读取的行数，默认 100，最大 500",
      },
    },
    required: ["path"],
  },
  async execute(args, ctx) {
    const filePath = ctx.sandbox.safePath(String(args.path ?? ""));
    const rel = ctx.sandbox.rel(filePath);
    // 敏感文件与超大文件在读取前拦下：readonly 会话不是"保密边界"，密钥不该进模型上下文
    if (DENY_READ_RES.some((re) => re.test(filePath))) {
      return `错误：${rel} 属于敏感配置（可能含密钥），read_file 拒绝读取。需要配置项请让用户直接告知`;
    }
    const st = await stat(filePath).catch(() => null);
    if (!st) return `错误：文件不存在：${rel}`;
    if (st.size > MAX_READ_BYTES) {
      return `错误：文件过大（${(st.size / 1024 / 1024).toFixed(1)}MB > 4MB），请用 search_in_files 定位后再分段读取`;
    }
    // 文件不存在时这里抛错，executeTool 会转成错误文本给模型
    const text = await readFile(filePath, "utf8");
    const lines = text.split("\n");
    // Number() 结果可能是 NaN（模型传了非数字），|| 兜底回退默认值
    const offset = Math.max(1, Math.floor(Number(args.offset)) || 1);
    const limit = Math.min(500, Math.max(1, Math.floor(Number(args.limit)) || 100));
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    // 头部标注范围和总行数：模型看到"还有后续"就知道该翻页——循环的钩子
    const header = `[${ctx.sandbox.rel(filePath)} 第 ${offset}-${offset - 1 + slice.length} 行 / 共 ${lines.length} 行]`;
    return `${header}\n${slice.join("\n")}`;
  },
};

/** 示例工具 4：列目录——只读，同样受沙箱限制 */
const listFilesTool: Tool = {
  name: "list_files",
  dangerous: false,
  description: "列出工作区内某个文件夹下有哪些文件和子文件夹",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "相对工作区根目录的路径，不传表示工作区根目录",
      },
    },
  },
  async execute(args, ctx) {
    const dirPath = ctx.sandbox.safePath(String(args.path ?? "."));
    const entries = await readdir(dirPath, { withFileTypes: true });
    const lines = entries
      .slice(0, MAX_LIST_ENTRIES)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    return (
      `${dirPath} 下共 ${entries.length} 项：\n${lines.join("\n")}` +
      (entries.length > MAX_LIST_ENTRIES
        ? `\n...(只列出前 ${MAX_LIST_ENTRIES} 项，请指定更具体的子目录)`
        : "")
    );
  },
};

/** 示例工具 5：看系统信息——纯只读，无参数，天然安全 */
const getSystemInfo: Tool = {
  name: "get_system_info",
  dangerous: false,
  description: "获取本机基本信息：操作系统、CPU、内存、Node 版本、当前工作区",
  parameters: { type: "object", properties: {} },
  async execute(_args, ctx) {
    return [
      `操作系统: ${os.type()} ${os.release()} (${os.platform()})`,
      `主机名: ${os.hostname()}`,
      `CPU: ${os.cpus().length} 核 ${os.cpus()[0]?.model ?? ""}`,
      `内存: ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB`,
      `Node: ${process.version}`,
      `当前工作区: ${ctx.sandbox.root}`,
    ].join("\n");
  },
};

/** 示例工具 6：内容搜索——"搜索 → 定位 → 深读 → 再搜索"链条的发动机 */
const searchInFiles: Tool = {
  name: "search_in_files",
  dangerous: false,
  description:
    "在工作区内全文搜索（不区分大小写），返回 `文件路径:行号: 内容摘要` 列表。node_modules 等目录和 .env 自动跳过",
  parameters: {
    type: "object",
    properties: {
      keyword: { type: "string", description: "要搜索的关键词" },
      ext: {
        type: "string",
        description: '可选，只搜索指定扩展名（如 ".ts"）',
      },
    },
    required: ["keyword"],
  },
  async execute(args, ctx) {
    const keyword = String(args.keyword ?? "");
    if (!keyword) throw new Error("keyword 不能为空");
    const extFilter = args.ext ? String(args.ext) : null;
    const hits = await searchProject(keyword, extFilter, ctx.sandbox);
    return hits.length > 0
      ? `共 ${hits.length} 处命中：\n${hits.join("\n")}`
      : `没有找到 "${keyword}"。可以换个关键词、去掉 ext 限制再试`;
  },
};

// ---------- http_get 的网络保护层（依据"历史上的今天"慢查询复盘）----------
// 三个真实问题：① 被阻断的域名反复重试，每次等满网络层失败时间
//              ② 同一 URL 重复抓取  ③ 笼统的 "fetch failed" 让模型无法区分失败类型

const HTTP_TIMEOUT_MS = 8_000; // 单次抓取总超时（含连接）
const HTTP_CACHE_TTL_MS = 30 * 60_000; // URL 结果缓存 30 分钟
const HTTP_BLOCK_MS = 60_000; // 熔断窗口：期间该 host 直接拒绝，不发请求
const HTTP_FAILS_TO_BLOCK = 2; // 连续失败次数达到即熔断
const HTTP_MAX_CACHE = 200; // 缓存条目上限（超出整体清空，简单但有界）

const httpCache = new Map<string, { expiresAt: number; status: number; text: string }>();
const hostFailures = new Map<string, { fails: number; blockedUntil: number }>();

/** 把 fetch 的底层错误翻译成可操作的分类（模型据此决定换路还是放弃） */
function classifyFetchError(e: unknown): string {
  const err = e as Error & { cause?: { code?: string } };
  if (err.name === "TimeoutError") return `超时（${HTTP_TIMEOUT_MS / 1000}s 未完成）`;
  const code = err.cause?.code ?? "";
  if (code === "ENOTFOUND") return "域名解析失败（ENOTFOUND），请换域名";
  if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
    return "连接超时，该站点可能被阻断，请换域名/数据源";
  }
  if (code === "ECONNREFUSED") return "连接被拒绝（ECONNREFUSED）";
  if (code === "ECONNRESET") return "连接被重置（ECONNRESET）";
  return `网络错误${code ? `（${code}）` : ""}：${err.message}`;
}

/** 示例工具 7：HTTP GET——接入第三方 API；带超时、熔断、缓存三层保护 */
const httpGet: Tool = {
  name: "http_get",
  dangerous: false,
  description:
    "对指定 URL 发 GET 请求（第三方 HTTP API 或网页），返回状态码和响应内容（超过 4KB 截断）。同一域名连续失败会被临时熔断，届时请换数据源",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "完整 URL，含 query 参数" },
    },
    required: ["url"],
  },
  async execute(args, ctx) {
    const url = String(args.url ?? "");
    if (!/^https?:\/\//.test(url)) throw new Error(`仅支持 http(s) URL：${url}`);
    const parsed = new URL(url);
    // 云元数据地址是 SSRF 的经典目标：无论哪个会话都直接拒绝
    if (
      parsed.hostname === "169.254.169.254" ||
      parsed.hostname === "metadata.google.internal"
    ) {
      return "错误：拒绝访问云元数据地址";
    }
    // 会话隔离：缓存与熔断按会话分键，并行会话互不串
    const scope = `${ctx.sessionId ?? ""}|`;
    const host = parsed.host;
    const hostKey = scope + host;

    // ① 熔断：该 host 近期连续失败 → 立即返回，不耗时不发请求
    const hf = hostFailures.get(hostKey);
    if (hf && hf.blockedUntil > Date.now()) {
      const left = Math.ceil((hf.blockedUntil - Date.now()) / 1000);
      // 前缀必须是"错误："——executeTool 体系和前端 UI 都靠这个约定识别失败
      return `错误：${host} 已被熔断（连续失败 ${hf.fails} 次，约 ${left}s 内禁用）。请更换域名或数据源，不要重试本域`;
    }

    // ② 缓存：同一 URL 在 TTL 内直接复用
    const cacheKey = scope + url;
    const cached = httpCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return `HTTP ${cached.status}（来自缓存）\n${cached.text}`;
    }

    let res: Response;
    try {
      res = await fetch(url, {
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        redirect: "follow",
      });
    } catch (e) {
      // ③ 失败分类 + 计数，连续失败触发熔断
      const detail = classifyFetchError(e);
      const fails = (hf?.fails ?? 0) + 1;
      const blockedUntil = fails >= HTTP_FAILS_TO_BLOCK ? Date.now() + HTTP_BLOCK_MS : 0;
      hostFailures.set(hostKey, { fails, blockedUntil });
      return (
        `错误：请求 ${host} 失败——${detail}` +
        (blockedUntil ? `\n该域名已触发熔断（${HTTP_BLOCK_MS / 1000}s 内禁用）。请更换数据源` : "")
      );
    }
    hostFailures.delete(hostKey); // 能通就重置该 host 的失败计数

    // 超大响应不读入内存（4KB 截断是展示口径，读取前先按声明大小拦）
    const len = Number(res.headers.get("content-length") ?? "");
    if (Number.isFinite(len) && len > 2 * 1024 * 1024) {
      return `错误：响应过大（${(len / 1024 / 1024).toFixed(1)}MB），已放弃读取；请换更精确的接口`;
    }
    const text = await res.text();
    // 截断必须对模型明示"数据不完整"，否则它会凭记忆补全——本次复盘才发现的事故根源
    const body =
      text.length > 4000
        ? `${text.slice(0, 4000)}\n...(内容被截断：原始 ${text.length} 字符，仅展示前 4000；缺失部分禁止猜测或补全，需要更多请改用更精确的接口)`
        : text;
    if (httpCache.size >= HTTP_MAX_CACHE) httpCache.clear();
    httpCache.set(cacheKey, { expiresAt: Date.now() + HTTP_CACHE_TTL_MS, status: res.status, text: body });
    return `HTTP ${res.status}\n${body}`;
  },
};

/**
 * 示例工具 8：日志分析——读取自己的运行日志产出统计报告（产品内自评估）。
 * 事实层（统计）由 log-report.ts 计算，"好不好/怎么改"由调用它的模型判断。
 */
const analyzeLogs: Tool = {
  name: "analyze_logs",
  dangerous: false,
  description:
    "首选工具：分析本机 agent 运行日志（logs/*.jsonl），直接生成聚合统计报告（会话数、轮数分布、工具成功率与耗时、token 消耗与缓存率、错误样本）。凡涉及'分析日志/自我评估/优化建议'的任务都优先用它，不要直接读原始 jsonl 文件",
  parameters: {
    type: "object",
    properties: {
      days: { type: "number", description: "分析最近几天的日志，默认 1，最大 7" },
    },
  },
  async execute(args) {
    return await buildLogReport(Math.floor(Number(args.days)) || 1);
  },
};

/** 工具清单：agent 有什么能力 = 这个数组里有什么 */
export const tools: Tool[] = [
  getCurrentTime,
  readFileTool,
  listFilesTool,
  searchInFiles,
  getSystemInfo,
  httpGet,
  analyzeLogs,
  ...opsTools, // 写文件 / 编辑 / 执行命令 / git（危险工具，受权限模式控制）
];

/** 把工具清单转成请求体里 tools 字段的协议格式 */
export function toSchemas(toolList: Tool[]): ToolSchema[] {
  return toolList.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

/** 工具错误统一前缀：executeTool 约定错误以它开头返回（跨包契约：agent/日志统计/前端策略识别都依赖它） */
export const TOOL_ERROR_PREFIX = "错误：";

export function isToolError(text: string): boolean {
  return text.startsWith(TOOL_ERROR_PREFIX);
}

/** 工具解析：运行动态工具（extraTools）优先——权限判定与 executeTool 必须用同一顺序 */
export function findTool(ctx: ToolContext, name: string): Tool | undefined {
  return ctx.extraTools?.find((t) => t.name === name) ?? tools.find((t) => t.name === name);
}

/**
 * 执行一次工具调用。关键设计：任何失败都不抛出，
 * 而是返回错误文本给模型，让它自己调整（换参数/换工具/放弃）。
 * ctx（沙箱）由 agent 循环传入：同一任务的所有工具调用共享一个工作区。
 */
export async function executeTool(
  ctx: ToolContext,
  name: string,
  rawArgs: string,
  callId?: string,
): Promise<string> {
  // 本运行动态注册的工具（如 spawn_agent）优先于全局清单匹配
  const tool = findTool(ctx, name);
  if (!tool) return `${TOOL_ERROR_PREFIX}未知工具 ${name}`;

  let args: Record<string, unknown>;
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {}; // 协议里 arguments 是 JSON 字符串
  } catch {
    return `错误：参数不是合法 JSON：${rawArgs.slice(0, 100)}`;
  }

  try {
    return await tool.execute(args, ctx, callId);
  } catch (e) {
    return `错误：工具执行失败：${(e as Error).message}`;
  }
}
