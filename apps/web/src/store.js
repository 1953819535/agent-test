/**
 * 全局状态（Vue reactive 单例，不引入 pinia）：
 * 上下文权威在服务端，前端只保存"当前会话 id"（localStorage）+ 展示数据。
 */

import { reactive } from "vue";
import { toast } from "vue-sonner";
import { api, sseEvents } from "./api.js";

const SESSION_KEY = "agent.sessionId";
const MODEL_KEY = "agent.modelSpec"; // "providerId/modelId" 或 "providerId/modelId$level"

/** Toast：vue-sonner 的 toast 是纯函数，组件外可直接调用 */
export function notify(type, title, description) {
  const fn = { success: toast.success, error: toast.error, warn: toast.warning, info: toast.info }[type];
  (fn ?? toast)(title, { description });
}

export const store = reactive({
  sessions: [], // { id, title, updatedAt, messageCount, workspaceDir }
  currentSessionId: localStorage.getItem(SESSION_KEY) || null,
  messages: [], // 展示消息 { role: "user"|"assistant", content, error? }
  mode: "confirm",
  model: "", // 零配置默认模型名（来自 /api/meta；BYOK 选择后由 modelSpec 驱动展示）
  // —— 模型供应商注册表（BYOK）——
  providers: [], // 设置弹窗的数据源；{ id, name, enabled, baseUrl, apiKey, models[] }
  modelSpec: localStorage.getItem(MODEL_KEY) || "", // 当前选择；空 = .env 默认
  settingsOpen: false, // 模型设置弹窗
  pending: false, // 有请求在飞：禁用发送与会话切换
  live: null, // 执行中的轨迹：{ status, error?, answer, tree: { rows, index, summary, live } }
  panelOpen: false, // 右侧执行过程面板是否展开
  panelTrace: null, // 面板正在展示的轨迹树（live 或历史消息的 trace）
  roots: [], // 工作区白名单（新建会话弹窗的提示）
  defaultWorkspace: "", // 不指定工作区时服务端使用的默认目录
});

export function setSession(id) {
  store.currentSessionId = id;
  if (id) localStorage.setItem(SESSION_KEY, id);
  else localStorage.removeItem(SESSION_KEY);
}

export async function loadSessions() {
  try {
    store.sessions = (await api.sessions()).sessions;
  } catch {
    // 列表加载失败不阻塞聊天
  }
}

/** 打开某会话并拉取展示消息；返回是否成功 */
export async function openSession(id) {
  if (store.pending) return false;
  const res = await api.messages(id).catch(() => null);
  if (!res || !res.ok) return false;
  const data = await res.json();
  setSession(id);
  // 服务端把过程轨迹（事件列表）挂在用户消息上带回；转成与实时流同构的行
  store.messages = data.messages.map((m) =>
    m.role === "user" && Array.isArray(m.trace) ? { ...m, trace: rowsFromTrace(m.trace) } : m,
  );
  // 切会话时收起执行面板；历史轨迹由消息旁的"运行胶囊"按需打开
  store.panelOpen = false;
  store.panelTrace = null;
  // 会话有运行在途（刷新后回到本页 / 切到在途会话）：自动 attach 恢复观看
  if (data.busy) await attachSession(id);
  return true;
}
export function newSession() {
  if (store.pending) return;
  setSession(null);
  store.messages = [];
  store.panelOpen = false;
  store.panelTrace = null;
}

/** 在指定工作区创建会话（服务端白名单校验，失败抛错）；成功后切换过去 */
export async function createSessionAt(workspaceDir) {
  // 有请求在飞时禁止切会话：流结束后 sendMessage 会把 currentSessionId 拉回旧会话，界面错乱
  if (store.pending) throw new Error("有请求正在执行，请稍候再新建会话");
  const data = await api.createSession(workspaceDir);
  setSession(data.id);
  store.messages = [];
  store.panelOpen = false;
  store.panelTrace = null;
  await loadSessions();
  return data;
}

export async function loadRoots() {
  try {
    const data = await api.roots();
    store.roots = data.roots;
    store.defaultWorkspace = data.defaultWorkspace;
  } catch {
    // 加载失败只是弹窗少了白名单提示，不阻塞
  }
}

export async function deleteSession(id) {
  if (store.pending) return; // 进行中的会话不能删：响应回来会把消息塞进错误的会话
  const res = await api.deleteSession(id).catch(() => null);
  if (!res?.ok) {
    // 删除被拒（另一端在执行 409 / 网络异常）：会话还在服务端，视图不能清
    const reason = res ? await res.json().catch(() => ({})) : {};
    notify("error", "删除会话失败", reason.error || "服务端拒绝或网络异常，可稍后重试");
    return;
  }
  if (store.currentSessionId === id) newSession();
  await loadSessions();
}

/** 窄屏时右侧面板是覆盖抽屉：自动打开会遮住对话，非必要不自动开 */
function isNarrowScreen() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 1080px)").matches;
}

/** 打开右侧执行面板，展示指定轨迹树（live 或历史消息的 trace） */
export function openRunPanel(trace) {
  if (!trace) return;
  store.panelTrace = trace;
  store.panelOpen = true;
}

export function closeRunPanel() {
  store.panelOpen = false;
}

/** 头部"执行过程"按钮：开/关面板；没有正在展示的树时回退到 live 或最近一次历史轨迹 */
export function toggleRunPanel() {
  if (store.panelOpen) {
    closeRunPanel();
    return;
  }
  const fallback =
    store.live?.tree ??
    [...store.messages].reverse().find((m) => m.role === "user" && m.trace)?.trace;
  if (fallback) openRunPanel(fallback);
}

/** 重发最后一条用户消息（错误气泡上的重试按钮） */
export function retryLast() {
  if (store.pending) return;
  const lastUser = [...store.messages].reverse().find((m) => m.role === "user");
  if (lastUser) void sendMessage(lastUser.content);
}

/** 复制文本到剪贴板。localhost 有 clipboard API；局域网 http 没有，退回 execCommand */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export async function loadMode() {
  try {
    store.mode = (await api.mode()).mode;
  } catch {
    // 忽略
  }
}

export async function loadMeta() {
  try {
    store.model = (await api.meta()).model;
  } catch {
    // 忽略
  }
}

// —— 模型选择（BYOK，对齐 ZCode 的 provider/model$level 约定）——

/** 从注册表解析选择串；失配（被删/禁用/写错）返回 null */
export function findModelBySpec(spec) {
  if (!spec) return null;
  const [pathPart, level] = spec.split("$");
  const [pid, mid] = pathPart.split("/");
  const provider = store.providers.find((p) => p.id === pid && p.enabled);
  const model = provider?.models.find((m) => m.id === mid && m.enabled);
  if (!provider || !model) return null;
  if (level && !(model.reasoningLevels ?? []).includes(level)) return null;
  return { provider, model, level: level || "" };
}

/** 切换模型/等级选择（选择串整体持久化；空 = 回退 .env 默认模型） */
export function setModelSpec(spec) {
  store.modelSpec = spec || "";
  if (store.modelSpec) localStorage.setItem(MODEL_KEY, store.modelSpec);
  else localStorage.removeItem(MODEL_KEY);
}

export async function loadModels() {
  try {
    store.providers = (await api.models()).providers ?? [];
    // 当前选择已失效（被删/禁用）时清掉，回退默认，避免每次发消息都 400
    if (store.modelSpec && !findModelBySpec(store.modelSpec)) setModelSpec("");
  } catch {
    // 设置弹窗少数据源不阻塞聊天
  }
}

export async function changeMode(mode) {
  store.mode = (await api.setMode(mode).catch(() => null))?.mode ?? store.mode;
}

export async function approve(callId, ok, always) {
  const row = store.live?.tree.index[callId];
  if (!row || row.state !== "confirm") return null;
  // 点击立即反馈：批准 → 转回"执行中"，拒绝 → 标记拒绝，等 tool_result 覆盖最终状态
  row.state = ok ? "pending" : "rejected";
  try {
    const res = await api.approve(callId, ok, always);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return res;
  } catch {
    // 提交失败：回滚为"待批准"，用户能重试；否则确认框消失、任务静默等 120s 超时被拒。
    // 但只在状态仍是本次乐观写入的值时回滚——若服务端超时拒绝的 tool_result 已先到
    // （state 已被置为 error/policy），把行复活成 confirm 会造成批准框死循环
    if (row.state === (ok ? "pending" : "rejected")) row.state = "confirm";
    return null;
  }
}

/** 手动停止当前执行：调服务端 stop API（轮边界协作取消），断开连接不取消 */
export async function stopRun() {
  if (!store.pending || !activeRun) return;
  if (store.live) store.live.status = "停止中…（本轮完成后生效）";
  try {
    await api.stopSession(activeSessionId ?? store.currentSessionId);
    // 服务端会在轮边界取消并以 answer 事件下发"（任务已取消）"，流正常收尾
  } catch {
    activeRun.abort(); // stop API 失败（网络/会话失效）时兜底断开
    notify("warn", "停止请求失败", "已改为直接断开连接兜底");
  }
}

/** 目录路径 → 末段短名（浏览器里没有 node 的 path 模块） */
export function shortDir(d) {
  return String(d || "").split(/[\\/]/).filter(Boolean).pop() || d;
}

/** 当前会话的工作区（未找到时回退到默认工作区），供 Header 展示 */
export function activeWorkspace() {
  const s = store.sessions.find((x) => x.id === store.currentSessionId);
  return s?.workspaceDir ?? store.defaultWorkspace;
}

/**
 * 轨迹树：把扁平事件流还原成 ZCode 式的"活动流"——不按轮次分组，
 * 思考块与工具卡片按发生顺序平铺；spawn_agent 调用行下挂子 agent 自己的活动流。
 * 轮数不逐轮展示，只在 summary 统计里出现（服务端收尾时发一次）。
 *
 *   rows     活动流行（思考 / 工具调用，按发生顺序）
 *   index    行 id → 行对象（tool_result / confirm_request 按 callId O(1) 配对）
 *   summary  运行级统计（服务端 summary 事件）
 *   version  每次事件 +1：供 watch 触发滚动等副作用（树是深层嵌套数组，length 不可靠）
 *
 * 层级规则：事件带 parentCallId → 挂到那次 spawn_agent 调用行的 children（子 agent 事件）；
 * 不带 → 根层。
 */
function newTree(live) {
  return { rows: [], index: {}, summary: null, version: 0, live };
}

/** 事件落到哪个列表：子 agent 事件 → spawn 调用行的 children；根层 → rows */
function baseList(tree, ev) {
  if (!ev.parentCallId) return tree.rows;
  return tree.index[ev.parentCallId]?.children ?? tree.rows;
}

/**
 * 单个过程事件 → 轨迹树的增量更新。
 * 实时流（sendMessage）与历史回看（rowsFromTrace）共用同一套逻辑，两条路径渲染结果一致。
 */
function applyTraceEvent(tree, ev) {
  tree.version += 1;
  const agentId = ev.agentId ?? "root";
  const depth = ev.depth ?? 0;
  const base = baseList(tree, ev);

  switch (ev.type) {
    case "thinking": {
      const row = {
        id: `think-${agentId}-${ev.round}`,
        kind: "think",
        text: ev.text || "",
        agentId,
        depth,
        open: false,
        children: [],
      };
      base.push(row);
      tree.index[row.id] = row;
      break;
    }
    case "text": {
      // 模型边干活边写的正文（旁白）：活动流里的普通文本块，不折叠
      const row = {
        id: `text-${agentId}-${ev.round}`,
        kind: "text",
        text: ev.text || "",
        agentId,
        depth,
        open: false,
        children: [],
      };
      base.push(row);
      tree.index[row.id] = row;
      break;
    }
    case "tool_call": {
      const row = {
        id: ev.callId,
        kind: "tool",
        tool: ev.tool || "",
        // 参数与结果分字段存：结果不再覆盖参数，回看时知道"当时调的是什么"
        argsText: ev.text || "",
        resultText: "",
        state: "pending",
        latencyMs: null,
        agentId,
        depth,
        open: false,
        children: [],
      };
      base.push(row);
      tree.index[row.id] = row;
      break;
    }
    case "tool_result": {
      const row = tree.index[ev.callId];
      if (row) {
        row.state = ev.ok ? "ok" : "error";
        row.latencyMs = ev.latencyMs;
        row.resultText = ev.text || "";
        // 策略拒绝（只读禁用/用户未批准）不是故障：摘要栏单独计数，不混进"失败"。
        // 新事件读结构化 code；正则只作旧轨迹（无 code 字段）回退
        row.policy = ev.code === "policy" || /^(错误：当前处于只读模式|用户未批准)/.test(ev.text || "");
      }
      break;
    }
    case "confirm_request": {
      const row = tree.index[ev.callId];
      if (row) {
        row.state = "confirm";
        row.argsText = ev.text || row.argsText;
        // 批准框在右侧面板里：强制切到 live 树并打开面板，别让用户错过审批
        if (store.live && tree === store.live.tree) {
          store.panelTrace = tree;
          store.panelOpen = true;
        }
      }
      break;
    }
    case "summary":
      tree.summary = ev.stats ?? null;
      break;
  }
}

/** 服务端存的过程轨迹是事件列表；按同一套 reducer 还原成树，供回看渲染 */
function rowsFromTrace(events) {
  const tree = newTree(false);
  for (const ev of events || []) applyTraceEvent(tree, ev);
  return tree;
}

/**
 * 一条 SSE 流的完整消费过程：发起（message）或观看（attach）共用。
 * 事件写入 tree（响应式，驱动实时面板），结束后把最终答复转成正式消息。
 *
 * 刷新不中断的关键：运行归属服务端。发起连接断开不影响运行；
 * 刷新后 openSession 检测到 busy → attachSession 重连，服务端回放已产生的事件再续流。
 */
let activeRun = null; // 当前观看流的 AbortController（兜底断开用，放模块级避免 reactive 代理）
let activeSessionId = null;

async function streamRun({ sessionId, message }) {
  store.pending = true;
  const rawTree = newTree(true);
  let attachTarget = null;
  if (message) {
    // 过程轨迹直接挂在用户消息上：执行中 store.live.tree 引用同一个树实时渲染，
    // 结束后 store.live 置空，轨迹自然留在消息里供回看
    const userMsg = { role: "user", content: message, trace: rawTree };
    store.messages.push(userMsg);
  } else {
    // attach：树挂到在途的那条用户消息上（服务端 history 里它已存在），替换打开页面时的快照
    attachTarget = [...store.messages].reverse().find((m) => m.role === "user") ?? null;
    if (attachTarget) attachTarget.trace = rawTree;
  }
  store.live = { status: "进行中…", error: "", answer: "", tree: rawTree };
  // 关键：后续事件必须经 store.live.tree 这个响应式代理写入——直接改原始对象不会触发界面更新
  // （Vue 3 的 reactive 靠 Proxy 拦截；绕过代理的写入对组件不可见）
  const tree = store.live.tree;
  // 执行过程放右侧面板：宽屏开跑即自动展开；窄屏（覆盖抽屉）不自动遮住对话
  if (!isNarrowScreen()) openRunPanel(tree);
  const controller = new AbortController();
  activeRun = controller;
  activeSessionId = sessionId;
  let answer = "";

  try {
    const res = await api.chatStream(
      message ? { message, sessionId, model: store.modelSpec || undefined } : { sessionId },
      controller.signal,
    );

    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 404 && sessionId) {
        setSession(null); // 服务端重启或会话被删：自动转新会话，提示重发
        throw new Error("会话已失效（服务重启或已删除），请重新发送或新建会话");
      }
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    let sid = sessionId;

    for await (const ev of sseEvents(res)) {
      switch (ev.type) {
        // 过程事件统一走 reducer（与回看还原同一套逻辑）
        case "thinking":
        case "text":
        case "tool_call":
        case "tool_result":
        case "confirm_request":
        case "summary":
          applyTraceEvent(tree, ev);
          break;
        case "session":
          // 服务端在建/定位会话后立即下发 id：即便本轮被中断（done 不会到达），
          // 下一条消息也能续上同一个会话（此前中断后"继续"会开新会话、上下文丢失）
          if (ev.sessionId) {
            sid = ev.sessionId;
            setSession(ev.sessionId);
          }
          break;
        case "answer":
          answer = ev.text || "";
          store.live.answer = answer;
          break;
        case "error":
          store.live.status = "失败";
          store.live.error = ev.message || "未知错误";
          break;
        case "done":
          if (ev.sessionId) sid = ev.sessionId;
          break;
      }
    }

    // 流结束：轨迹转正为一条助手消息
    if (store.live.error) {
      store.messages.push({
        role: "assistant",
        content: `出错了：${store.live.error}`,
        error: true,
      });
    } else if (answer) {
      store.messages.push({ role: "assistant", content: answer });
    } else if (message == null && sid) {
      // attach 落在运行收尾窗口：服务端 runEvents 已清空、busy 已 false，
      // 本连接只收到一条 done——答案其实已入库，重拉消息而不是伪造"连接提前结束"
      const res = await api.messages(sid).catch(() => null);
      if (res?.ok) {
        const data = await res.json();
        store.messages = data.messages.map((m) =>
          m.role === "user" && Array.isArray(m.trace) ? { ...m, trace: rowsFromTrace(m.trace) } : m,
        );
        // 仍在运行（服务端视角）：提示用户可重进会话继续观看，不假装出错
        if (data.busy) notify("warn", "连接中断", "运行仍在进行，重新进入会话可继续观看");
      } else {
        store.messages.push({
          role: "assistant",
          content: "连接提前结束，未收到最终回答",
          error: true,
        });
      }
    } else {
      store.messages.push({
        role: "assistant",
        content: "连接提前结束，未收到最终回答",
        error: true,
      });
    }
    tree.live = false; // 运行结束：调用方按"历史轨迹"渲染胶囊（实时/回看形态一致）
    store.live = null;
    setSession(sid);
    void loadSessions();
  } catch (e) {
    if (e?.name === "AbortError") {
      // 本地主动断开（停止 API 失败的兜底路径）：本地补一条说明（文案与服务端一致）
      store.messages.push({ role: "assistant", content: "（任务已取消）" });
    } else {
      store.messages.push({
        role: "assistant",
        content: `出错了：${String(e.message || e)}`,
        error: true,
      });
    }
    tree.live = false;
    store.live = null;
  } finally {
    store.pending = false;
    activeRun = null;
    activeSessionId = null;
  }
}

/** 发送一条消息：服务端发起运行，本连接作为第一个观看者 */
export function sendMessage(text) {
  if (store.pending || !text) return;
  return streamRun({ sessionId: store.currentSessionId, message: text });
}

/** 恢复观看一个正在运行的会话（刷新后 / 切回在途会话）：服务端回放已产生的事件后续流 */
export function attachSession(sessionId) {
  if (store.pending || !sessionId) return;
  return streamRun({ sessionId, message: null });
}
