/**
 * Web 服务入口：pnpm serve
 *
 * 多会话架构（Step A：内存版）：
 *   - 每个会话 = 一份独立 history；上下文的权威在服务端
 *   - 前端只保存"当前会话 id"（localStorage），展示消息按需拉取
 *   - 同会话并发请求返回 409；重启失忆（Step B 做文件持久化）
 *
 * API：
 *   POST   /api/chat/stream     SSE：逐事件推送执行过程（round/tool_call/tool_result/answer/done/error）
 *   GET    /api/sessions        会话列表（按最近更新排序，含各自工作区）
 *   POST   /api/sessions        { workspaceDir? } 显式创建会话（白名单校验失败返回 400）
 *   GET    /api/sessions/:id    某会话的展示消息（只含 user/assistant 文本）
 *   DELETE /api/sessions/:id    删除会话（删除前落盘快照）
 *   GET    /api/roots           工作区白名单（前端新建会话弹窗的提示数据源）
 *
 * 已知取舍：会话仅内存（重启失忆）；服务默认仅本机监听且无鉴权（练习项目）。
 */

import http from "node:http";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  allowedRoots,
  createSandbox,
  loadConfig,
  logEvent,
  newSessionId,
  PROJECT_ROOT,
  resolveWorkspaceDir,
  runAgent,
  runWithLogSession,
  setLogSession,
  tools,
  type AgentMode,
  type ChatMessage,
  type Sandbox,
  type TraceItem,
} from "@agent/core";

// 端口：默认 3000，可用环境变量 PORT 覆盖（多实例并行 / 演示脚本避开占用端口时用）
const PORT = Number(process.env.PORT) || 3000;
// 监听地址：默认仅本机。练习项目没有鉴权——绑 0.0.0.0 等于把"能执行命令的 agent"
// 暴露给整个局域网，确需局域网访问时显式设 HOST=0.0.0.0 并自行承担风险
const HOST = process.env.HOST || "127.0.0.1";

// 兜底：漏网的异步异常只记录，不让整个服务退出（一条坏请求不该打挂进程）
process.on("unhandledRejection", (e) => console.error("[未处理的异步异常]", e));
// 前端静态资源在 @agent/web 包里：优先用 vite 构建产物 dist（pnpm web:build），
// 没构建过则退回 public/。从本文件位置出发定位，不受启动时 cwd 影响
const WEB_ROOT = path.resolve(import.meta.dirname, "../../web");
const PUBLIC_DIR = existsSync(path.join(WEB_ROOT, "dist", "index.html"))
  ? path.join(WEB_ROOT, "dist")
  : path.join(WEB_ROOT, "public");

const config = loadConfig();

// —— 权限模式（全局）：readonly / confirm / auto。默认从 .env 的 AGENT_MODE 读，可用 API 切换 ——
const MODES: string[] = ["readonly", "confirm", "auto"];
const envMode = process.env.AGENT_MODE;
let agentMode: AgentMode = (MODES as string[]).includes(envMode ?? "")
  ? (envMode as AgentMode)
  : "confirm";

/** confirm 模式下等待批准的请求：callId -> { 会话归属, 工具名, 应答回调 }（会话归属供"本会话允许"定位） */
const pendingApprovals = new Map<
  string,
  { sessionId: string; tool: string; resolve: (approved: boolean) => void }
>();
const APPROVAL_TIMEOUT_MS = 120_000; // 超时自动拒绝，防止会话永久挂起

setLogSession("server"); // 启动期的日志标记为 server
logEvent("server_start", { port: PORT, mode: agentMode });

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
  };
  sessions.set(s.id, s);
  setLogSession(s.id); // 兜底：无 ALS 上下文时（启动期等）按会话归属
  runWithLogSession(s.id, () => logEvent("session_created", { workspaceDir: dir }));
  return s;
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

/** 读取并校验聊天请求体（/api/chat/stream 专用）；不合法时已直接回错并返回 null */
async function readChatBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<{ message: string; sessionId?: string; workspaceDir?: string } | null> {
  const body = await readBody(req, res);
  if (body === null) return null;
  try {
    const parsed = JSON.parse(body);
    const message = String(parsed.message ?? "").trim();
    if (!message) {
      sendJson(res, 400, { error: "message 不能为空" });
      return null;
    }
    return {
      message,
      // 仅在本次请求新建会话时生效；已有会话的工作区在创建时就定死了，不接受中途切换
      sessionId: parsed.sessionId ? String(parsed.sessionId) : undefined,
      workspaceDir: parsed.workspaceDir ? String(parsed.workspaceDir) : undefined,
    };
  } catch {
    sendJson(res, 400, { error: "请求体不是合法 JSON" });
    return null;
  }
}

/** 按 sessionId 定位会话（找不到时已回 404 并返回 null）；无 sessionId = 本次请求顺带新建会话 */
function locateSession(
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
  let approved = false;
  let always = "";
  try {
    const parsed = JSON.parse(body);
    callId = String(parsed.callId ?? "");
    approved = parsed.approved === true;
    // "本会话允许此工具"：前端把工具名带回来，批准通过时加入会话允许清单
    always = typeof parsed.always === "string" ? parsed.always : "";
  } catch {
    return void sendJson(res, 400, { error: "请求体不是合法 JSON" });
  }
  const entry = pendingApprovals.get(callId);
  if (!entry) {
    return void sendJson(res, 404, { error: "没有等待批准的操作（可能已超时或已处理）" });
  }
  pendingApprovals.delete(callId);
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
 * 要点：
 *   - 一旦发出 200 + text/event-stream，后续错误只能以 {"type":"error"} 事件表达
 *   - 心跳注释帧（": ping"）防空闲断连
 *   - 客户端断开：res "close"（未正常 end）→ 协作式取消，下一轮边界不再继续
 *   - 并行工具的结果按完成顺序推送，前端用 callId 配对
 */
async function handleChatStream(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const parsed = await readChatBody(req, res);
  if (!parsed) return;
  const { message, sessionId, workspaceDir } = parsed;

  const session = locateSession(sessionId, workspaceDir, res);
  if (!session) return;
  if (session.busy) {
    return void sendJson(res, 409, { error: "该会话上一轮还在处理中，请稍候" });
  }

  session.busy = true;
  setLogSession(session.id);

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no", // 将来挂反代时防止缓冲
  });

  const send = (event: unknown): void => {
    try {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      // 连接已断，忽略写入错误
    }
  };
  const heartbeat = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      // 忽略
    }
  }, 15_000);

  // 会话 id 在流开始时立即下发：若本轮在 done 之前被中断（用户点停止/断开），
  // done 不会到达前端——此前前端就永远拿不到新会话 id，下一条消息会被当成新会话，
  // "继续"因此丢失上下文。这里先发一条 session 事件，前端收到即持久化。
  send({ type: "session", sessionId: session.id });

  // 只认"响应被提前关闭"（writableEnded=false）；正常结束时 end() 后 close 也会触发
  let clientGone = false;
  res.on("close", () => {
    if (!res.writableEnded) {
      clientGone = true;
      // 断开的会话不应继续等待批准：立即按拒绝处理，让在途轮次尽快收尾，
      // 否则 session.busy 会卡到 120s 审批超时，用户"继续"会被 409 挡住
      for (const [callId, entry] of pendingApprovals) {
        if (entry.sessionId === session.id) {
          pendingApprovals.delete(callId);
          entry.resolve(false);
        }
      }
      runWithLogSession(session.id, () =>
        logEvent("client_disconnect", { sessionId: session.id }),
      );
    }
  });

  console.log(`\n[流式 ${session.id}] [用户] ${message}`);
  try {
    // 用 ALS 固定会话归属：并发会话的日志不会互相串台（setLogSession 只是兜底）
    await runWithLogSession(session.id, () =>
      runAgent(config, session.history, message, {
        onEvent: (e) => send(e),
        shouldStop: () => clientGone,
        mode: agentMode,
        sandbox: session.sandbox,
        allowedTools: session.allowedTools,
        // confirm 模式：把批准请求挂起，等前端 POST /api/approve 应答（超时自动拒绝）
        requestApproval: ({ callId, tool }) =>
          new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => {
              pendingApprovals.delete(callId);
              resolve(false);
            }, APPROVAL_TIMEOUT_MS);
            pendingApprovals.set(callId, {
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
    send({ type: "done", sessionId: session.id });
    res.end();
  } catch (err) {
    console.error("[流式出错]", err);
    send({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
      sessionId: session.id,
    });
    res.end();
  } finally {
    clearInterval(heartbeat);
    session.busy = false;
  }
}

/** 请求分发：所有 handler 都从这里走，统一接住异步异常（否则 unhandledRejection 会把进程带崩） */
async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const p = url.pathname;

  if (req.method === "GET" && p === "/api/meta") {
    // 前端 Header 展示用：当前模型名
    return void sendJson(res, 200, { model: config.model });
  }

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
      }));
    return void sendJson(res, 200, { sessions: list });
  }

  const sessionMatch = p.match(/^\/api\/sessions\/([a-zA-Z0-9_-]+)$/);
  if (sessionMatch && req.method === "GET") {
    const s = sessions.get(sessionMatch[1]);
    if (!s) return void sendJson(res, 404, { error: "会话不存在" });
    return void sendJson(res, 200, {
      id: s.id,
      title: s.title || "(未命名)",
      workspaceDir: s.workspaceDir,
      messages: displayMessages(s),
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
      for (const [callId, entry] of pendingApprovals) {
        if (entry.sessionId === s.id) {
          pendingApprovals.delete(callId);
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

// Ctrl+C 退出前把所有会话的完整轨迹落盘，避免内存会话随进程消失
process.on("SIGINT", () => {
  for (const s of sessions.values()) {
    setLogSession(s.id);
    logEvent("history_snapshot", { sessionId: s.id, title: s.title, history: s.history });
  }
  process.exit(0);
});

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
