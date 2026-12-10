/**
 * Web 服务入口：pnpm serve
 *
 * 多会话架构（Step A：内存版）：
 *   - 每个会话 = 一份独立 history；上下文的权威在服务端
 *   - 前端只保存"当前会话 id"（localStorage），展示消息按需拉取
 *   - 同会话并发请求返回 409；重启失忆（Step B 做文件持久化）
 *
 * API：
 *   POST   /api/chat/stream     SSE：逐事件推送执行过程（round/tool_call/tool_result/answer/done/error）；
 *                               只带 sessionId 不带 message = attach 观看模式（回放后续流）
 *   POST   /api/sessions/:id/stop  显式停止当前运行（轮边界协作取消；断开连接不取消）
 *   GET    /api/sessions        会话列表（按最近更新排序，含各自工作区）
 *   POST   /api/sessions        { workspaceDir? } 显式创建会话（白名单校验失败返回 400）
 *   GET    /api/sessions/:id    某会话的展示消息（只含 user/assistant 文本，含 busy）
 *   DELETE /api/sessions/:id    删除会话（删除前落盘快照）
 *   GET    /api/roots           工作区白名单（前端新建会话弹窗的提示数据源）
 *
 * 已知取舍：会话仅内存（重启失忆）；服务默认仅本机监听且无鉴权（练习项目）。
 */

import http from "node:http";
import fs from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  allowedRoots,
  createSandbox,
  loadConfig,
  loadEnvFile,
  logEvent,
  newSessionId,
  PROJECT_ROOT,
  resolveWorkspaceDir,
  runAgent,
  runWithLogSession,
  setLogSession,
  tools,
  type AgentEvent,
  type AgentMode,
  type ChatMessage,
  type LLMConfig,
  type Sandbox,
  type TraceItem,
} from "@agent/core";

// .env 必须先于 PORT/HOST 等读取：此前 loadConfig() 才加载 .env，
// 这里读到的永远是默认值（.env 里配的 PORT/HOST/AGENT_LOG_DIR 静默不生效）
loadEnvFile();

// 端口：默认 3000，可用环境变量 PORT 覆盖（多实例并行 / 演示脚本避开占用端口时用）
const PORT = Number(process.env.PORT) || 3000;
// 监听地址：默认仅本机。练习项目没有鉴权——绑 0.0.0.0 等于把"能执行命令的 agent"
// 暴露给整个局域网，确需局域网访问时显式设 HOST=0.0.0.0 并自行承担风险
const HOST = process.env.HOST || "127.0.0.1";

// 兜底：漏网的异步异常只记录，不让整个服务退出（一条坏请求不该打挂进程）
process.on("unhandledRejection", (e) => console.error("[未处理的异步异常]", e));
// 前端静态资源在 @agent/web 包里：优先用 vite 构建产物 dist（pnpm web:build），
// 没构建过则退回旧版备份包 @agent/web-legacy 的 dist / public。从本文件位置出发定位，
// 不受启动时 cwd 影响（旧版仅作备份参考：apps/web-legacy）
const WEB_ROOT = path.resolve(import.meta.dirname, "../../web");
const LEGACY_WEB_ROOT = path.resolve(import.meta.dirname, "../../web-legacy");
const PUBLIC_DIR = existsSync(path.join(WEB_ROOT, "dist", "index.html"))
  ? path.join(WEB_ROOT, "dist")
  : existsSync(path.join(LEGACY_WEB_ROOT, "dist", "index.html"))
    ? path.join(LEGACY_WEB_ROOT, "dist")
    : path.join(LEGACY_WEB_ROOT, "public");

const config = loadConfig();

// —— 模型供应商注册表（BYOK，对齐 ZCode 的模型设置）：前端配置管理，后端按选择只做转发 ——
// 持久化到 data/models.json（gitignore，含 API Key）。.env 的 LLM_* 仍是零配置兜底默认值。
// 选择串约定（抄 ZCode）："providerId/modelId"，附加推理等级用 "$level" 后缀；
// 等级与各家请求参数的关系不硬编码在引擎里——用每模型的"推理参数映射"（level → 请求体附加字段）注入
interface ModelEntry {
  id: string;
  enabled: boolean;
  contextWindow?: number; // 仅展示参考：项目暂无上下文管理
  maxTokens?: number; // 映射为请求体 max_tokens
  reasoningLevels?: string[]; // 推理等级（从低到高）
  reasoningMap?: Record<string, Record<string, unknown>>; // 等级 → 请求体附加字段（模型方言）
}
interface ProviderEntry {
  id: string;
  name: string;
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  models: ModelEntry[];
}
const MODELS_FILE = process.env.MODEL_CONFIG_FILE || path.join(PROJECT_ROOT, "data", "models.json");
let providers: ProviderEntry[] = [];
try {
  if (existsSync(MODELS_FILE)) {
    providers = JSON.parse(readFileSync(MODELS_FILE, "utf8")).providers ?? [];
  }
} catch {
  providers = []; // 坏文件按空配置处理，下次保存时重写
}

function saveModelConfigs(): void {
  mkdirSync(path.dirname(MODELS_FILE), { recursive: true });
  writeFileSync(MODELS_FILE, JSON.stringify({ providers }, null, 2), "utf8");
}

/** 把前端提交的原始 JSON 规整成 ProviderEntry（缺省值兜底，未知字段丢弃） */
function normalizeProvider(raw: unknown): ProviderEntry {
  const r = (raw ?? {}) as Record<string, unknown>;
  const models = Array.isArray(r.models) ? r.models : [];
  return {
    id: String(r.id ?? "").trim(),
    name: String(r.name ?? "").trim() || String(r.id ?? ""),
    enabled: r.enabled !== false,
    baseUrl: String(r.baseUrl ?? "").trim(),
    apiKey: String(r.apiKey ?? ""),
    models: models.map((m) => {
      const e = (m ?? {}) as Record<string, unknown>;
      return {
        id: String(e.id ?? "").trim(),
        enabled: e.enabled !== false,
        contextWindow: Number(e.contextWindow) || undefined,
        maxTokens: Number(e.maxTokens) || undefined,
        reasoningLevels: Array.isArray(e.reasoningLevels)
          ? e.reasoningLevels.map(String).filter(Boolean)
          : [],
        reasoningMap: (e.reasoningMap ?? undefined) as ModelEntry["reasoningMap"],
      };
    }),
  };
}

/** 解析模型选择串为运行配置；不合法时返回错误文案（调用方转 400）。空 = .env 零配置默认 */
function resolveModelConfig(spec: string | undefined): { config: LLMConfig; label: string } | string {
  if (!spec) return { config, label: config.model };
  const [pathPart, level] = spec.split("$");
  const [pid, mid] = pathPart.split("/");
  const provider = providers.find((p) => p.id === pid);
  if (!provider) return `供应商 ${pid} 不存在`;
  if (!provider.enabled) return `供应商 ${pid} 已禁用`;
  const entry = provider.models.find((m) => m.id === mid);
  if (!entry) return `模型 ${pid}/${mid} 不存在`;
  if (!entry.enabled) return `模型 ${pid}/${mid} 已禁用`;
  if (level && !entry.reasoningLevels?.includes(level)) {
    return `模型 ${mid} 没有推理等级 "${level}"`;
  }
  const extraBody: Record<string, unknown> = {};
  if (entry.maxTokens) extraBody.max_tokens = entry.maxTokens;
  // 只注入用户显式映射的参数：不做方言猜测（reasoning_effort/thinking.budget_tokens 等由映射定义）
  if (level && entry.reasoningMap?.[level]) Object.assign(extraBody, entry.reasoningMap[level]);
  return {
    config: {
      apiKey: provider.apiKey,
      baseUrl: provider.baseUrl,
      model: mid,
      timeoutMs: config.timeoutMs,
      ...(Object.keys(extraBody).length ? { extraBody } : {}),
    },
    label: `${mid}${level ? `·${level}` : ""}`,
  };
}

// —— 权限模式（全局）：readonly / confirm / auto。默认从 .env 的 AGENT_MODE 读，可用 API 切换 ——
const MODES: string[] = ["readonly", "confirm", "auto"];
const envMode = process.env.AGENT_MODE;
let agentMode: AgentMode = (MODES as string[]).includes(envMode ?? "")
  ? (envMode as AgentMode)
  : "confirm";

/** confirm 模式下等待批准的请求：`sessionId:callId` -> { 会话归属, 工具名, 应答回调 }。
 *  复合键：callId 由模型提供，跨会话不保证唯一（并发会话曾因此串批） */
const pendingApprovals = new Map<
  string,
  { sessionId: string; tool: string; resolve: (approved: boolean) => void }
>();
const APPROVAL_TIMEOUT_MS = 120_000; // 超时自动拒绝，防止会话永久挂起

setLogSession("server"); // 启动期的日志标记为 server
logEvent("server_start", { port: PORT, mode: agentMode });

/** 一个 SSE 观看连接：send 推事件，finish 结束连接并解除注册 */
interface SessionWatcher {
  send: (e: unknown) => void;
  finish: () => void;
}

/** 一个会话 = 一份模型上下文 + 元信息 + 自己的工作区（沙箱） */
interface Session {
  id: string;
  title: string;
  history: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  busy: boolean; // 同会话并发保护：防止两个请求同时改写同一份 history
  workspaceDir: string; // 该会话所有文件/命令操作的根目录（已过白名单校验）
  sandbox: Sandbox;
  allowedTools: Set<string>; // 会话级免批准工具清单（用户点过"本会话允许"的危险工具）
  // —— 运行期状态（刷新不中断：运行归属服务端，浏览器只是观看者）——
  cancelRequested: boolean; // 显式停止标志（stop API 置位，轮边界生效）；断开连接不置位
  runAbort: AbortController | null; // 当前运行的在途中止控制器：stop 时 abort 正在生成的 LLM 请求
  runEvents: AgentEvent[]; // 当前运行的完整事件缓冲（含 answer）：attach 重放的数据源
  watchers: Set<SessionWatcher>; // 正在观看本次运行的所有 SSE 连接（发起连接也是观看者）
  runDone: Promise<void> | null; // 运行结束信号：attach 连接等它收尾
  resolveRunDone: (() => void) | null;
  lastRunError: string; // 最近一次运行抛出的错误（运行成功即清空）：刷新/切回后失败也可见
}

const sessions = new Map<string, Session>();

/**
 * 创建会话。workspaceDir 不传 = 默认本项目根目录；
 * 传了则必须通过白名单校验（存在 + 是目录 + 在允许范围内），失败抛错由调用方转 400。
 */
function createSession(workspaceDir?: string): Session {
  const dir = workspaceDir ? resolveWorkspaceDir(workspaceDir) : PROJECT_ROOT;
  const s: Session = {
    id: newSessionId(),
    title: "",
    history: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    busy: false,
    workspaceDir: dir,
    sandbox: createSandbox(dir),
    allowedTools: new Set(),
    cancelRequested: false,
    runAbort: null,
    runEvents: [],
    watchers: new Set(),
    runDone: null,
    resolveRunDone: null,
    lastRunError: "",
  };
  sessions.set(s.id, s);
  setLogSession(s.id); // 兜底：无 ALS 上下文时（启动期等）按会话归属
  runWithLogSession(s.id, () => logEvent("session_created", { workspaceDir: dir }));
  return s;
}

/** 给所有观看连接广播一个事件（不结束连接；结束用 finishWatchers） */
function broadcast(session: Session, event: unknown): void {
  for (const w of [...session.watchers]) w.send(event);
}

/** 运行结束：给所有观看连接补发结束事件并关闭连接 */
function finishWatchers(session: Session, endEvent: unknown): void {
  for (const w of [...session.watchers]) {
    w.send(endEvent);
    w.finish();
  }
}

/**
 * 会话快照瘦身：trace 里的工具结果与 history 中的 tool 消息大量重复，
 * 原样落盘会让单次快照达到 MB 级（实测单会话 2MB、其中 1.99MB 是 trace）。
 * 只保留结构 + 截断文本：回看/分析够用，日志体积降一个数量级。
 */
function snapshotHistory(history: ChatMessage[]): unknown[] {
  return history.map((m) => {
    // 内容按角色封顶：assistant 保留完整最终答复（分析回看最关心它），其余适度截断
    const cap = m.role === "assistant" ? 20000 : 4000;
    return {
      ...m,
      content: typeof m.content === "string" ? m.content.slice(0, cap) : m.content,
      ...(m.trace
        ? { trace: m.trace.map((t) => ({ ...t, text: String(t.text ?? "").slice(0, 300) })) }
        : {}),
    };
  });
}

/**
 * 展示视图：只保留有文本的 user/assistant 消息（工具过程不展示，协议内部消息 hidden 不展示）。
 * 用户消息上的 trace（本次运行的过程轨迹，runAgent 回填）一并带回，前端据此回看每轮执行过程
 */
function displayMessages(
  s: Session,
): { role: "user" | "assistant"; content: string; trace?: TraceItem[] }[] {
  return s.history
    .filter(
      (m): m is ChatMessage & { role: "user" | "assistant"; content: string } =>
        !m.hidden &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.length > 0,
    )
    .map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.trace?.length ? { trace: m.trace } : {}),
    }));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res: http.ServerResponse, status: number, obj: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

/** 托管静态文件。路径校验和 tools.ts 的 safePath 是同一个思路：解析后必须在目录内 */
async function serveStatic(urlPath: string, res: http.ServerResponse): Promise<void> {
  const clean = urlPath.split("?")[0];
  let rel: string;
  try {
    rel = clean === "/" ? "index.html" : decodeURIComponent(clean.slice(1));
  } catch {
    // 非法 % 编码（如 /%zz）：回 400，而不是抛 URIError 把进程带崩
    return void sendJson(res, 400, { error: "非法路径编码" });
  }
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return void sendJson(res, 403, { error: "Forbidden" });
  }
  try {
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] ?? "application/octet-stream",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  }
}

/** 读取请求体（带大小上限）：所有 JSON 端点共用，防止单个请求打满内存 */
async function readBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  limit = 1_000_000,
): Promise<string | null> {
  // 按 UTF-8 解码读取：逐 chunk `body += chunk` 会把跨 chunk 的多字节字符拆坏
  req.setEncoding("utf8");
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) {
      sendJson(res, 413, { error: "请求体过大" });
      return null;
    }
  }
  return body;
}

/** 读取并校验聊天请求体（/api/chat/stream 专用）；不合法时已直接回错并返回 null。
 *  message 为空但带 sessionId = attach 观看模式（刷新后恢复观看，不发起新运行） */
async function readChatBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<{
  message: string | null;
  sessionId?: string;
  workspaceDir?: string;
  model?: string;
} | null> {
  const body = await readBody(req, res);
  if (body === null) return null;
  try {
    const parsed = JSON.parse(body);
    const message = typeof parsed.message === "string" ? parsed.message.trim() : "";
    const sessionId = parsed.sessionId ? String(parsed.sessionId) : undefined;
    if (!message && !sessionId) {
      sendJson(res, 400, { error: "message 不能为空（或提供 sessionId 进入观看模式）" });
      return null;
    }
    return {
      message: message || null,
      // 仅在本次请求新建会话时生效；已有会话的工作区在创建时就定死了，不接受中途切换
      sessionId,
      workspaceDir: parsed.workspaceDir ? String(parsed.workspaceDir) : undefined,
      // 模型选择串（"providerId/modelId" 或 "providerId/modelId$level"）；不传用 .env 默认
      model: parsed.model ? String(parsed.model) : undefined,
    };
  } catch {
    sendJson(res, 400, { error: "请求体不是合法 JSON" });
    return null;
  }
}

/** 保存模型供应商配置（前端设置弹窗整表提交）。轻校验：id/baseUrl/模型 id 缺失整表拒收 */
async function handleSaveModels(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readBody(req, res);
  if (body === null) return;
  try {
    const list = JSON.parse(body)?.providers;
    if (!Array.isArray(list)) throw new Error("providers 必须是数组");
    const next = list.map(normalizeProvider);
    for (const p of next) {
      if (!p.id || !p.baseUrl) throw new Error(`供应商 "${p.name || p.id}" 缺少 id 或 Base URL`);
      for (const m of p.models) if (!m.id) throw new Error(`供应商 ${p.id} 有模型缺少模型 ID`);
    }
    // 校验通过后才替换全局配置：坏提交不能破坏正在使用的配置
    const prev = providers;
    providers = next;
    try {
      saveModelConfigs();
    } catch (e) {
      providers = prev; // 落盘失败回滚内存，保持内存与磁盘一致
      throw e;
    }
    sendJson(res, 200, { ok: true });
  } catch (e) {
    sendJson(res, 400, { error: e instanceof Error ? e.message : String(e) });
  }
}

/** 按 sessionId 定位会话（找不到时已回 404 并返回 null）；无 sessionId = 本次请求顺带新建会话 */function locateSession(
  sessionId: string | undefined,
  workspaceDir: string | undefined,
  res: http.ServerResponse,
): Session | null {
  if (!sessionId) {
    try {
      return createSession(workspaceDir);
    } catch (err) {
      // 非法工作区目录是用户输入错误：回 400，而不是让异常冒到进程级
      sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }
  const found = sessions.get(sessionId);
  if (!found) {
    sendJson(res, 404, { error: "会话不存在（可能已被删除，或服务重启过）" });
    return null;
  }
  return found;
}

/** confirm 模式：等待用户批准（SSE 里发 confirm_request，前端调 /api/approve 应答） */
async function handleApprove(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const body = await readBody(req, res);
  if (body === null) return;
  let callId = "";
  let sessionId = "";
  let approved = false;
  let always = "";
  try {
    const parsed = JSON.parse(body);
    callId = String(parsed.callId ?? "");
    sessionId = String(parsed.sessionId ?? "");
    approved = parsed.approved === true;
    // "本会话允许此工具"：前端把工具名带回来，批准通过时加入会话允许清单
    always = typeof parsed.always === "string" ? parsed.always : "";
  } catch {
    return void sendJson(res, 400, { error: "请求体不是合法 JSON" });
  }
  if (!callId || !sessionId) {
    return void sendJson(res, 400, { error: "缺少 callId 或 sessionId" });
  }
  // 复合键定位：callId 由模型提供，跨会话不保证唯一
  const key = `${sessionId}:${callId}`;
  const entry = pendingApprovals.get(key);
  if (!entry) {
    return void sendJson(res, 404, { error: "没有等待批准的操作（可能已超时或已处理）" });
  }
  pendingApprovals.delete(key);
  entry.resolve(approved);
  // 日志归属走批准条目自己的会话，避免并发请求下按全局 currentSession 串台
  runWithLogSession(entry.sessionId, () => {
    // always 必须是"本次批准的那个工具"：不能借批准 write_file 顺手把 run_command 加进白名单
    if (
      approved &&
      always &&
      always === entry.tool &&
      tools.some((t) => t.name === always && t.dangerous === true)
    ) {
      sessions.get(entry.sessionId)?.allowedTools.add(always);
      logEvent("tool_allowed", { sessionId: entry.sessionId, tool: always });
    }
    logEvent("approval", { callId, approved });
  });
  return void sendJson(res, 200, { ok: true });
}

/** 切换权限模式 */
async function handleMode(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const body = await readBody(req, res);
  if (body === null) return;
  try {
    const mode = String(JSON.parse(body).mode ?? "");
    if (!(MODES as string[]).includes(mode)) {
      return void sendJson(res, 400, { error: `mode 必须是 ${MODES.join("/")}` });
    }
    agentMode = mode as AgentMode;
    logEvent("mode_change", { mode: agentMode });
    return void sendJson(res, 200, { mode: agentMode });
  } catch {
    return void sendJson(res, 400, { error: "请求体不是合法 JSON" });
  }
}

/** 显式创建会话：可指定工作区（白名单校验失败 → 400 + 原因，前端弹窗直接展示） */
async function handleCreateSession(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const body = await readBody(req, res);
  if (body === null) return;
  try {
    const parsed = body ? JSON.parse(body) : {};
    const s = createSession(parsed.workspaceDir ? String(parsed.workspaceDir) : undefined);
    return void sendJson(res, 200, { id: s.id, workspaceDir: s.workspaceDir });
  } catch (err) {
    return void sendJson(res, 400, {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * SSE 流式聊天：执行过程（轮次/工具调用/结果）实时推送给前端。
 *
 * 运行归属服务端（刷新不中断）：
 *   - 浏览器断开（刷新/关标签页）只解除观看，运行继续；取消走显式 stop API
 *   - attach 模式（只带 sessionId）：先回放 runEvents 已积累的事件，再续上实时流——
 *     回放与注册 watcher 之间无 await，单线程下不会漏事件
 *   - 一旦发出 200 + text/event-stream，错误只能以 {"type":"error"} 事件表达
 *   - 心跳注释帧（": ping"）防空闲断连；并行工具的结果按完成顺序推送，前端用 callId 配对
 */
async function handleChatStream(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const parsed = await readChatBody(req, res);
  if (!parsed) return;
  const { message, sessionId, workspaceDir, model: modelSpec } = parsed;

  // 模型选择（BYOK）：发起运行时解析为运行配置；观看模式不需要（运行方已持有自己的配置）。
  // 解析失败（供应商/模型不存在、等级不合法）直接 400，不让坏选择静默落到 .env 默认。
  // 必须在建会话之前：否则每次失败都会留下一个空会话
  let runConfig = config;
  if (message !== null) {
    const resolved = resolveModelConfig(modelSpec);
    if (typeof resolved === "string") return void sendJson(res, 400, { error: resolved });
    runConfig = resolved.config;
  }

  const session = locateSession(sessionId, workspaceDir, res);
  if (!session) return;

  const isRun = message !== null;
  if (isRun && session.busy) {
    return void sendJson(res, 409, { error: "该会话上一轮还在处理中，请稍候" });
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no", // 将来挂反代时防止缓冲
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      // 忽略
    }
  }, 15_000);
  const self: SessionWatcher = {
    send: (e) => {
      try {
        res.write(`data: ${JSON.stringify(e)}\n\n`);
      } catch {
        // 连接已断，忽略写入错误
      }
    },
    finish: () => {
      clearInterval(heartbeat);
      session.watchers.delete(self);
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // 忽略
        }
      }
    },
  };
  // 断开（刷新/关标签页/网络抖动）只解除观看：运行归属服务端，继续跑完。
  // finish 同时关闭服务端侧 res——旧连接彻底释放，新 attach 连接不被代理层排队阻塞
  res.on("close", () => self.finish());
  res.on("error", () => self.finish()); // 异步写错误（客户端已销毁连接）不能变成 uncaughtException

  if (!isRun) {
    // —— attach 观看模式 ——
    session.watchers.add(self);
    // 回放当前（或刚刚结束的）运行的全部事件：回放与注册 watcher 之间无 await，
    // 单线程下不会漏事件，也不会与 live 推送重复
    for (const e of session.runEvents) self.send(e);
    if (session.busy) {
      // 运行仍在进行：等结束广播统一收尾（done + finish 本连接）
      await session.runDone;
      return;
    }
    // 运行已结束（竞态窗口：openSession 读到 busy=true 后运行恰好完成）
    self.send({ type: "done", sessionId: session.id });
    self.finish();
    return;
  }

  // —— 发起新运行 ——
  session.busy = true;
  session.cancelRequested = false;
  session.lastRunError = "";
  session.runEvents = [];
  // 上一运行的观看者正常情况下已全部收尾；真有残留（异常路径漏 finish）时
  // 直接调 finish() 收尾其连接与心跳定时器——clear() 只丢引用，会泄漏
  for (const w of [...session.watchers]) w.finish();
  session.watchers.clear();
  session.runDone = new Promise((r) => {
    session.resolveRunDone = r;
  });
  const abort = new AbortController(); // 在途中止：stop API 时 abort 正在生成的 LLM 请求
  session.runAbort = abort;
  session.watchers.add(self);
  // 会话 id 在流开始时立即下发：若本轮中断（断开/刷新），done 不会到达前端——
  // 此前前端就永远拿不到新会话 id，"继续"因此丢失上下文。先发一条 session 事件，前端收到即持久化。
  self.send({ type: "session", sessionId: session.id });

  console.log(`\n[流式 ${session.id}] [用户] ${message}`);
  try {
    // 用 ALS 固定会话归属：并发会话的日志不会互相串台（setLogSession 只是兜底）
    await runWithLogSession(session.id, () =>
      runAgent(runConfig, session.history, message, {
        // 事件同时进缓冲（attach 回放源）与观看连接（fan-out）；answer 也在其中
        onEvent: (e) => {
          session.runEvents.push(e);
          for (const w of session.watchers) w.send(e);
        },
        // 取消只由显式 stop API 触发；浏览器断开不影响运行
        shouldStop: () => session.cancelRequested,
        // 在途中止信号：stop API abort 后，正在生成的 LLM 请求立即中断（不再等本轮生成完）
        signal: abort.signal,
        mode: agentMode,
        sandbox: session.sandbox,
        allowedTools: session.allowedTools,
        sessionId: session.id, // 工具侧隔离共享缓存/检查点的键
        // confirm 模式：把批准请求挂起，等前端 POST /api/approve 应答（超时自动拒绝）
        requestApproval: ({ callId, tool }) =>
          new Promise<boolean>((resolve) => {
            const key = `${session.id}:${callId}`;
            const timer = setTimeout(() => {
              pendingApprovals.delete(key);
              resolve(false);
            }, APPROVAL_TIMEOUT_MS);
            pendingApprovals.set(key, {
              sessionId: session.id,
              tool,
              resolve: (ok) => {
                clearTimeout(timer);
                resolve(ok);
              },
            });
          }),
      }),
    );
    session.updatedAt = Date.now();
    if (!session.title) session.title = message.replace(/\s+/g, " ").slice(0, 30);
    // done 统一由 finally 的 finishWatchers 广播（成功与出错路径都以 done 收尾）
  } catch (err) {
    console.error("[流式出错]", err);
    const message = err instanceof Error ? err.message : String(err);
    // 失败落库（单独字段，不写 history——错误发生时 history 可能停在
    // "assistant 带 tool_calls 但缺 tool 结果"的中间态，塞消息会让协议永久非法）
    session.lastRunError = message;
    broadcast(session, {
      type: "error",
      message,
      sessionId: session.id,
    });
  } finally {
    session.busy = false;
    session.cancelRequested = false;
    session.runAbort = null;
    // 事件缓冲只服务于"运行中"的 attach 回放；运行结束轨迹已挂在 userMsg.trace 上，
    // 留着 runEvents 是纯内存常驻（整轮 stdout 都在里面），释放
    session.runEvents = [];
    finishWatchers(session, { type: "done", sessionId: session.id });
    session.resolveRunDone?.();
  }
}

/** 显式停止会话当前运行：置取消标志（轮边界生效）并立即拒绝挂起审批 */
function handleStopSession(res: http.ServerResponse, sessionId: string): void {
  const s = sessions.get(sessionId);
  if (s?.busy) {
    s.cancelRequested = true;
    // 中止在途的 LLM 请求：点停止不再等本轮生成完（历史最长的 300s 超时）
    s.runAbort?.abort();
    // 挂起的批准不再等：立即按拒绝处理，让在途轮次尽快走到取消出口
    for (const [key, entry] of pendingApprovals) {
      if (entry.sessionId === s.id) {
        pendingApprovals.delete(key);
        entry.resolve(false);
      }
    }
    runWithLogSession(s.id, () => logEvent("stop_requested", { sessionId: s.id }));
  }
  return void sendJson(res, 200, { ok: true });
}

// —— 本机服务的跨站防护 ——
// 没有鉴权的本地 agent：拒绝其他网页用 simple request（text/plain 等）驱动它，
// 也挡住 DNS rebinding（Host 头不是环回名就拒绝）。
// 显式 HOST=0.0.0.0 的局域网模式维持"无鉴权、自担风险"的既有取舍，不做环回限制。
const LOCAL_ONLY = ["127.0.0.1", "localhost", "::1"].includes(HOST);
const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** 从 Host 头（缺协议）或 Origin（绝对 URL）里取主机名；解析失败返回空串 */
function urlHostName(value: string): string {
  try {
    return new URL(value).hostname;
  } catch {
    return "";
  }
}

/** /api 请求的跨站校验：命中返回 true（已回 403/415） */
function rejectCrossSite(req: http.IncomingMessage, res: http.ServerResponse, p: string): boolean {
  if (!p.startsWith("/api")) return false;
  // 写操作强制 application/json：simple request 不触发预检，是跨站网页驱动本机 agent 的主要入口
  if (req.method === "POST" || req.method === "PUT") {
    const type = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!type.startsWith("application/json")) {
      sendJson(res, 415, { error: "Content-Type 必须是 application/json" });
      return true;
    }
  }
  if (LOCAL_ONLY) {
    if (!LOOPBACK_NAMES.has(urlHostName(`http://${req.headers.host ?? ""}`))) {
      sendJson(res, 403, { error: "Host 不被允许" });
      return true;
    }
    const origin = req.headers.origin;
    if (origin && !LOOPBACK_NAMES.has(urlHostName(origin))) {
      sendJson(res, 403, { error: "Origin 不被允许" });
      return true;
    }
  }
  return false;
}

/** 撤销会话级放行的工具（"本会话允许"的撤回入口） */
async function handleUnallow(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  sessionId: string,
): Promise<void> {
  const s = sessions.get(sessionId);
  if (!s) return void sendJson(res, 404, { error: "会话不存在" });
  const body = await readBody(req, res);
  if (body === null) return;
  try {
    const tool = String(JSON.parse(body).tool ?? "");
    if (tool) s.allowedTools.delete(tool);
    return void sendJson(res, 200, { ok: true, allowedTools: [...s.allowedTools] });
  } catch {
    return void sendJson(res, 400, { error: "请求体不是合法 JSON" });
  }
}

/** 请求分发：所有 handler 都从这里走，统一接住异步异常（否则 unhandledRejection 会把进程带崩） */
async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const p = url.pathname;

  if (rejectCrossSite(req, res, p)) return;

  if (req.method === "GET" && p === "/api/meta") {
    // 前端 Header 展示用：当前模型名（零配置默认；BYOK 选择在 Header 下拉里，不回传这里）
    return void sendJson(res, 200, { model: config.model });
  }

  if (req.method === "GET" && p === "/api/models") {
    // 模型供应商注册表（BYOK）：前端设置弹窗的数据源
    return void sendJson(res, 200, { providers });
  }
  if (req.method === "PUT" && p === "/api/models") return void handleSaveModels(req, res);

  if (req.method === "GET" && p === "/api/roots") {
    // 前端新建会话弹窗的提示数据源：允许作为工作区的根目录清单
    return void sendJson(res, 200, { roots: allowedRoots(), defaultWorkspace: PROJECT_ROOT });
  }

  if (req.method === "POST" && p === "/api/sessions") {
    return void handleCreateSession(req, res);
  }

  if (req.method === "GET" && p === "/api/sessions") {
    const list = [...sessions.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((s) => ({
        id: s.id,
        title: s.title || "(未命名)",
        updatedAt: s.updatedAt,
        messageCount: displayMessages(s).length,
        workspaceDir: s.workspaceDir,
        busy: s.busy, // 刷新后前端据此恢复后台会话的观看（spinner/待批提醒）
      }));
    return void sendJson(res, 200, { sessions: list });
  }

  const sessionMatch = p.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)$/);
  const stopMatch = p.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)\/stop$/);
  const unallowMatch = p.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)\/unallow$/);
  if (stopMatch && req.method === "POST") {
    return void handleStopSession(res, stopMatch[1]);
  }
  if (unallowMatch && req.method === "POST") {
    return void handleUnallow(req, res, unallowMatch[1]);
  }
  if (sessionMatch && req.method === "GET") {
    const s = sessions.get(sessionMatch[1]);
    if (!s) return void sendJson(res, 404, { error: "会话不存在" });
    return void sendJson(res, 200, {
      id: s.id,
      title: s.title || "(未命名)",
      workspaceDir: s.workspaceDir,
      busy: s.busy, // 前端据此在刷新后自动 attach 恢复观看
      messages: displayMessages(s),
      lastRunError: s.lastRunError, // 有值：上次运行以错误收尾（前端渲染错误气泡）
      allowedTools: [...s.allowedTools], // "本会话允许"的放行清单（可撤销）
    });
  }
  if (sessionMatch && req.method === "DELETE") {
    const s = sessions.get(sessionMatch[1]);
    if (s) {
      // 执行中禁止删除：闭包还在往 history 写，删掉后结果无处汇、busy 也永远不复位
      if (s.busy) {
        return void sendJson(res, 409, { error: "会话正在执行中，请先停止再删除" });
      }
      // 清理该会话的挂起审批：前端已无弹窗，留着只能等 120s 超时
      for (const [key, entry] of pendingApprovals) {
        if (entry.sessionId === s.id) {
          pendingApprovals.delete(key);
          entry.resolve(false);
        }
      }
      // 删除前把完整轨迹落盘（ALS 固定会话归属，并发时不串台）
      runWithLogSession(s.id, () => {
        logEvent("history_snapshot", {
          sessionId: s.id,
          title: s.title,
          history: snapshotHistory(s.history),
        });
        logEvent("session_deleted", { sessionId: s.id });
      });
      sessions.delete(s.id);
    }
    return void sendJson(res, 200, { ok: true });
  }

  if (req.method === "GET" && p === "/api/mode") {
    return void sendJson(res, 200, { mode: agentMode });
  }
  if (req.method === "POST" && p === "/api/mode") return void handleMode(req, res);
  if (req.method === "POST" && p === "/api/approve") return void handleApprove(req, res);
  if (req.method === "POST" && p === "/api/chat/stream") {
    return void handleChatStream(req, res);
  }
  if (req.method === "GET") return void serveStatic(p, res);
  sendJson(res, 405, { error: "Method Not Allowed" });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((e) => {
    console.error("[请求处理异常]", e);
    // 响应可能已开始（SSE），只能结束；否则回 500
    if (!res.headersSent) sendJson(res, 500, { error: "服务器内部错误" });
    else res.end();
  });
});

server.on("error", (e) => {
  console.error(`服务启动失败：${e.message}（端口 ${PORT} 被占用？）`);
  process.exit(1);
});

/** 列出本机所有可供局域网访问的 IPv4 地址（排除回环） */
function lanUrls(): string[] {
  const urls: string[] = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === "IPv4" && !info.internal) {
        urls.push(`http://${info.address}:${PORT}`);
      }
    }
  }
  return urls;
}

// Ctrl+C / 容器停止前把所有会话的完整轨迹落盘，避免内存会话随进程消失。
// 与 DELETE 路径同一瘦身（snapshotHistory 剥掉 trace/hidden）：裸写 s.history 会让
// snapshot 占据日志的大头（此前实测 475KB/771KB）
function snapshotAllAndExit(): void {
  for (const s of sessions.values()) {
    setLogSession(s.id);
    logEvent("history_snapshot", { sessionId: s.id, title: s.title, history: snapshotHistory(s.history) });
  }
  process.exit(0);
}
process.on("SIGINT", snapshotAllAndExit);
process.on("SIGTERM", snapshotAllAndExit);

// 默认只监听本机。练习项目没有鉴权：绑 0.0.0.0 等于把"能执行命令的 agent"暴露给整个
// 局域网，确需局域网访问时显式设 HOST=0.0.0.0 并自行承担风险
server.listen(PORT, HOST, () => {
  console.log(`本机访问：  http://localhost:${PORT}`);
  if (HOST === "0.0.0.0") {
    for (const url of lanUrls()) {
      console.log(`局域网访问：${url}（注意：服务无鉴权）`);
    }
  } else {
    console.log("仅本机可访问（局域网访问请设 HOST=0.0.0.0，服务无鉴权，自担风险）");
  }
  console.log("按 Ctrl+C 停止");
});
