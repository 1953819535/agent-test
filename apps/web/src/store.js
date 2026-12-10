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
  messages: [], // 当前查看会话的展示消息 { role: "user"|"assistant", content, error? }
  mode: "confirm",
  model: "", // 零配置默认模型名（来自 /api/meta；BYOK 选择后由 modelSpec 驱动展示）
  // —— 模型供应商注册表（BYOK）——
  providers: [], // 设置弹窗的数据源；{ id, name, enabled, baseUrl, apiKey, models[] }
  modelSpec: localStorage.getItem(MODEL_KEY) || "", // 当前选择；空 = .env 默认
  settingsOpen: false, // 模型设置弹窗
  // —— 多任务并行：每个会话的运行状态按会话分键 ——
  // runs[sid] = { status, error?, answer, tree: { rows, index, summary, live } }；
  // 新会话在途（服务端 session 事件未到）时临时挂 "" 键，事件到达后挪正
  runs: {},
  // 当前查看会话的运行（只读兼容层）：右侧面板 / RunPill / ApprovalDock 继续读 store.live，
  // 语义 = "正在看的会话的运行"；后台会话的运行各自待在 runs 里，切换时互不影响
  get live() {
    const sid = this.currentSessionId;
    return (sid != null ? this.runs[sid] : this.runs[""]) ?? null;
  },
  panelOpen: false, // 右侧执行过程面板是否展开
  panelTrace: null, // 面板正在展示的轨迹树（当前查看会话的 live 或历史消息的 trace）
  allowedTools: [], // 当前会话已放行的危险工具（"本会话允许"，可撤销）
  roots: [], // 工作区白名单（新建会话弹窗的提示）
  defaultWorkspace: "", // 不指定工作区时服务端使用的默认目录
});

/** 某会话是否有运行在途（null/undefined 视作"新会话在途"的临时键） */
export function sessionRunning(sid) {
  return Boolean(store.runs[sid ?? ""]);
}

export function setSession(id) {
  store.currentSessionId = id;
  if (id) localStorage.setItem(SESSION_KEY, id);
  else localStorage.removeItem(SESSION_KEY);
}

/** 会话列表请求序号：并发刷新时只采纳最后一次响应，避免旧列表覆盖新列表 */
let sessionsSeq = 0;
export async function loadSessions() {
  const seq = ++sessionsSeq;
  try {
    const data = await api.sessions();
    if (seq === sessionsSeq) store.sessions = data.sessions;
  } catch {
    // 列表加载失败不阻塞聊天
  }
}

/** 视图切换意图序号：openSession/createSessionAt/newSession 共享，乱序响应不覆盖后点选的会话 */
let openSeq = 0;

/** 打开某会话并拉取展示消息；返回 true / "gone"（会话不存在）/ false（网络失败）。
 *  多任务并行下随时可切：其他会话在跑不影响本视图，也不打断它们的观看连接 */
export async function openSession(id) {
  const seq = ++openSeq;
  const res = await api.messages(id).catch(() => null);
  if (seq !== openSeq) return false; // 期间已切到别的会话：丢弃这次乱序响应
  if (!res) return false;
  if (res.status === 404) return "gone";
  if (!res.ok) return false;
  const data = await res.json();
  if (seq !== openSeq) return false; // 解析期间同样可能已切走
  setSession(id);
  // 服务端把过程轨迹（事件列表）挂在用户消息上带回；转成与实时流同构的行
  store.messages = data.messages.map((m) =>
    m.role === "user" && Array.isArray(m.trace) ? { ...m, trace: rowsFromTrace(m.trace) } : m,
  );
  // 上次运行以错误收尾：失败也要可见（否则刷新/切回后只剩一条没有回答的用户消息）
  if (data.lastRunError) {
    store.messages.push({
      role: "assistant",
      content: `出错了：${data.lastRunError}`,
      error: true,
    });
  }
  store.allowedTools = data.allowedTools ?? [];
  // 切会话时收起执行面板；历史轨迹由消息旁的"运行胶囊"按需打开
  store.panelOpen = false;
  store.panelTrace = null;
  // 会话有运行在途（刷新后回到本页 / 切到在途会话）：自动 attach 恢复观看。
  // 已在观看（runs 里有）则跳过——重复 attach 会开出第二条连接、互相覆盖
  if (data.busy && !store.runs[id] && seq === openSeq) await attachSession(id);
  return true;
}
export function newSession() {
  openSeq += 1; // 作废在途的会话打开请求
  setSession(null);
  store.messages = [];
  store.allowedTools = [];
  store.panelOpen = false;
  store.panelTrace = null;
}

/** 在指定工作区创建会话（服务端白名单校验，失败抛错）；成功后切换过去。
 *  运行收尾不再回拉 currentSessionId，其他会话在跑也可以随时新建 */
export async function createSessionAt(workspaceDir) {
  const seq = ++openSeq;
  const data = await api.createSession(workspaceDir);
  // 创建期间用户已切到别的视图：不强行把视图拉回新会话（它会出现在列表中）
  if (seq === openSeq) {
    setSession(data.id);
    store.messages = [];
    store.allowedTools = [];
    store.panelOpen = false;
    store.panelTrace = null;
  }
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
  openSeq += 1; // 作废在途的会话打开请求（可能正打开这个将被删除的会话）
  const res = await api.deleteSession(id).catch(() => null);
  if (!res?.ok) {
    // 删除被拒（会话执行中 409 / 网络异常）：会话还在服务端，视图不能清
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
  if (sessionRunning(store.currentSessionId)) return;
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

let modeSeq = 0;
export async function changeMode(mode) {
  const seq = ++modeSeq;
  const res = await api.setMode(mode).catch(() => null);
  // 只采纳最后一次切换的响应：快速连点后服务端按到达顺序生效，回写以最新意图为准
  if (seq === modeSeq && res?.mode) store.mode = res.mode;
}

/** callId → 当前查看会话的轨迹行。审批只针对"正在看的会话"——后台会话的待批项
 *  由提醒引导用户切过去处理，避免 callId 跨会话不唯一时串批 */
function findViewedRow(callId) {
  return store.live?.tree?.index?.[callId] ?? null;
}

export async function approve(callId, ok, always) {
  const run = store.live;
  const row = findViewedRow(callId);
  if (!run || !row || row.state !== "confirm") return null;
  // 点击立即反馈：批准 → 转回"执行中"，拒绝 → 标记拒绝，等 tool_result 覆盖最终状态
  row.state = ok ? "pending" : "rejected";
  try {
    const res = await api.approve(callId, ok, always, run.sessionId);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    // "本会话允许"成功：本地镜像放行清单（服务端为准，切会话时刷新）
    if (ok && always && !store.allowedTools.includes(always)) {
      store.allowedTools.push(always);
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

// —— 审批提交（store 级单例）：ApprovalDock 与右侧面板共用，两处同时点也只发一次请求 ——

export const submittingApprovalIds = reactive(new Set());

export async function submitApproval(id, ok, always) {
  if (submittingApprovalIds.has(id)) return;
  submittingApprovalIds.add(id);
  try {
    await approve(id, ok, always);
    // 提交失败会回滚成 confirm（成功时状态已被乐观更新/tool_result 改写）：提示重试
    if (findViewedRow(id)?.state === "confirm") {
      notify("warn", "批准请求失败", "已恢复待批准状态，请重试");
    }
  } finally {
    submittingApprovalIds.delete(id);
  }
}

/** 撤销会话级放行的工具（"本会话允许"的撤回入口） */
export async function revokeAllowedTool(tool) {
  const sid = store.currentSessionId;
  if (!sid) return;
  const res = await api.unallowTool(sid, tool).catch(() => null);
  if (!res?.ok) {
    notify("error", "撤销失败", "服务端拒绝或网络异常，可稍后重试");
    return;
  }
  store.allowedTools = store.allowedTools.filter((t) => t !== tool);
}

/** 手动停止当前查看会话的执行：调服务端 stop API（轮边界协作取消），断开连接不取消 */
export async function stopRun() {
  const sid = store.currentSessionId;
  const run = sid != null ? store.runs[sid] : null;
  if (!run) return;
  run.status = "停止中…（本轮完成后生效）";
  try {
    const res = await api.stopSession(sid);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // 服务端会在轮边界取消并以 answer 事件下发"（任务已取消）"，流正常收尾
  } catch {
    runControllers.get(sid)?.abort(); // stop API 失败（网络/会话失效）时兜底断开
    notify("warn", "停止请求失败", "已断开观看连接，服务端可能仍在运行；重新进入会话可继续查看");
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
 *
 * 层级规则：事件带 parentCallId → 挂到那次 spawn_agent 调用行的 children（子 agent 事件）；
 * 不带 → 根层。
 */
function newTree(live) {
  return { rows: [], index: {}, summary: null, live };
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
        // 策略拒绝（只读禁用/用户未批准/取消）不是故障：摘要栏单独计数，不混进"失败"。
        // 新事件读结构化 code；正则只作旧轨迹（无 code 字段）回退
        row.policy =
          ev.code === "policy" ||
          ev.code === "cancelled" ||
          /^(错误：当前处于只读模式|用户未批准|错误：任务已取消)/.test(ev.text || "");
      }
      break;
    }
    case "confirm_request": {
      const row = tree.index[ev.callId];
      if (row) {
        row.state = "confirm";
        row.argsText = ev.text || row.argsText;
        // 审批交互统一由输入框上方的 ApprovalDock 呈现（streamRun 负责后台会话的提醒）；
        // 右侧面板里的确认卡仅作详情视图，不再强制抢焦点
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
 * 事件写入该会话的 run（store.runs[sid]，响应式）；收尾时仅当用户仍停留在该会话
 * 才把最终答复写进消息视图——已切走的会话照常在后台收尾，只刷新侧栏列表。
 *
 * 多任务并行：切换会话不断开观看连接，各 run 在后台继续累积事件；
 * 刷新不中断的关键：运行归属服务端。发起连接断开不影响运行；
 * 刷新后 openSession 检测到 busy → attachSession 重连，服务端回放已产生的事件再续流。
 */
const runControllers = new Map(); // sid → AbortController（非响应式，放模块级避免 reactive 代理）

async function streamRun({ sessionId, message }) {
  const rawTree = newTree(true);
  // 新会话（sessionId 为 null）先挂 "" 临时键，服务端 session 事件到达后挪到正式 id
  let sid = sessionId ?? "";
  store.runs[sid] = { sessionId: sid, status: "进行中…", error: "", answer: "", tree: rawTree };
  if (message) {
    // 过程轨迹直接挂在用户消息上：运行中 RunPill/面板引用同一个树实时渲染，
    // 结束后轨迹自然留在消息里供回看
    store.messages.push({ role: "user", content: message, trace: rawTree });
  } else if (sessionId === store.currentSessionId) {
    // attach：树挂到在途的那条用户消息上（服务端 history 里它已存在），替换打开页面时的快照。
    // 后台会话（刷新后恢复观看的其它在跑会话）不碰当前视图的消息
    const attachTarget = [...store.messages].reverse().find((m) => m.role === "user") ?? null;
    if (attachTarget) attachTarget.trace = rawTree;
  }
  // 执行过程放右侧面板：宽屏开跑即自动展开；窄屏（覆盖抽屉）不自动遮住对话。
  // 后台恢复观看的 run 不抢面板
  if (sessionId === store.currentSessionId && !isNarrowScreen()) openRunPanel(rawTree);
  const controller = new AbortController();
  runControllers.set(sid, controller);
  // 关键：后续事件必须经响应式代理写入——从 store.runs[sid] 读出的才是代理，
  // 直接改原始对象不会触发界面更新（Vue 3 的 reactive 靠 Proxy 拦截）
  const tree = store.runs[sid].tree;
  let answer = "";

  try {
    const res = await api.chatStream(
      message
        ? { message, sessionId: sessionId ?? undefined, model: store.modelSpec || undefined }
        : { sessionId },
      controller.signal,
    );

    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 404 && sessionId) {
        // 服务端重启或会话被删：正在看才清空视图（旧历史不能带进新会话），
        // 并明确告知重发——否则用户消息孤立、用户以为任务还在跑
        if (store.currentSessionId === sessionId) {
          setSession(null);
          store.messages = [];
          store.panelTrace = null;
          store.panelOpen = false;
        }
        const err = new Error("会话已失效（服务重启或已删除），请重新发送或新建会话");
        err.code = "session-gone";
        throw err;
      }
      throw new Error(data.error || `HTTP ${res.status}`);
    }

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
          if (ev.type === "confirm_request" && sid !== store.currentSessionId) {
            // 后台会话来批准请求：提醒用户切过去处理；当前会话由 ApprovalDock 直接呈现
            const s = store.sessions.find((x) => x.id === sid);
            notify("warn", `「${s?.title || "会话"}」等待批准`, "切换到该会话处理");
          }
          break;
        case "session":
          // 服务端在建/定位会话后立即下发 id：把临时键下的 run 挪正并持久化。
          // 只在发起时仍在该会话上下文（新会话 = null）才切视图，用户已切走则不打扰
          if (ev.sessionId && ev.sessionId !== sid) {
            store.runs[ev.sessionId] = store.runs[sid];
            delete store.runs[sid];
            runControllers.delete(sid);
            sid = ev.sessionId;
            store.runs[sid].sessionId = sid;
            runControllers.set(sid, controller);
            if (store.currentSessionId === sessionId) setSession(ev.sessionId);
            // 隐式创建的会话立刻进侧栏：多任务下运行中就能切走再切回
            void loadSessions();
          }
          break;
        case "answer":
          answer = ev.text || "";
          store.runs[sid].answer = answer;
          break;
        case "error":
          store.runs[sid].status = "失败";
          store.runs[sid].error = ev.message || "未知错误";
          break;
        case "done":
          // 兜底：session 事件理论上先于一切到达；若临时键还没挪正，这里补挂（不切视图）
          if (ev.sessionId && sid === "" && store.runs[""] && !store.runs[ev.sessionId]) {
            store.runs[ev.sessionId] = store.runs[""];
            delete store.runs[""];
            runControllers.delete("");
            runControllers.set(ev.sessionId, controller);
            sid = ev.sessionId;
          }
          break;
      }
    }

    // 流结束收尾：只有用户仍停留在该会话才写消息视图（切走场景答案已在服务端 history）。
    // 新会话早期失败时 sid 还是 ""，与 currentSessionId=null 视为同一视图（归一化后再比）
    const viewing = (sid || null) === store.currentSessionId;
    const run = store.runs[sid];
    if (run?.error) {
      if (viewing)
        store.messages.push({ role: "assistant", content: `出错了：${run.error}`, error: true });
    } else if (answer) {
      if (viewing) store.messages.push({ role: "assistant", content: answer });
    } else if (message == null && sessionId) {
      // attach 落在运行收尾窗口：服务端 runEvents 已清空、busy 已 false，
      // 本连接只收到一条 done——答案其实已入库，正在看就重拉而不是伪造"连接提前结束"
      if (viewing) {
        const replay = await api.messages(sid).catch(() => null);
        // await 之后用户可能已切走：重新确认，别把别的会话视图覆盖掉
        if (store.currentSessionId === sid) {
          if (replay?.ok) {
            const data = await replay.json();
            store.messages = data.messages.map((m) =>
              m.role === "user" && Array.isArray(m.trace)
                ? { ...m, trace: rowsFromTrace(m.trace) }
                : m,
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
        }
      }
    } else if (viewing) {
      store.messages.push({
        role: "assistant",
        content: "连接提前结束，未收到最终回答",
        error: true,
      });
    }

    // 轨迹转正：挂回该会话最后一条用户消息（切走又切回时消息被重拉、trace 已丢的场景）。
    // 空树（attach 收尾窗口）不覆盖；已有服务端 trace（重拉带回）也不覆盖
    if ((sid || null) === store.currentSessionId && rawTree.rows.length > 0) {
      const lastUser = [...store.messages].reverse().find((m) => m.role === "user");
      if (lastUser && !lastUser.trace) lastUser.trace = rawTree;
    }
    tree.live = false; // 运行结束：胶囊按"历史轨迹"渲染（实时/回看形态一致）
    delete store.runs[sid];
    void loadSessions();
  } catch (e) {
    const viewing = (sid || null) === store.currentSessionId;
    if (e?.code === "session-gone") {
      // 会话失效已在上面清空视图并 throw：用通知明确告知（没有可写错误气泡的可靠会话视图）
      notify("error", "会话已失效", String(e.message || e));
    } else if (e?.name === "AbortError") {
      // 本地断开（停止 API 失败的兜底路径）：服务端可能仍在运行，不能复用"任务已取消"文案
      if (viewing)
        store.messages.push({ role: "assistant", content: "（已断开观看连接，服务端可能仍在运行）" });
    } else if (viewing) {
      store.messages.push({
        role: "assistant",
        content: `出错了：${String(e.message || e)}`,
        error: true,
      });
    }
    tree.live = false;
    delete store.runs[sid];
    void loadSessions();
  } finally {
    runControllers.delete(sid);
  }
}

/** 发送一条消息：服务端发起运行，本连接作为第一个观看者。同一会话同时只跑一个 */
export function sendMessage(text) {
  if (!text || sessionRunning(store.currentSessionId)) return;
  return streamRun({ sessionId: store.currentSessionId, message: text });
}

/** 恢复观看一个正在运行的会话（刷新后 / 切回在途会话）：服务端回放已产生的事件后续流。
 *  已在观看（后台保活的连接还在）则跳过，避免第二条连接重复回放 */
export function attachSession(sessionId) {
  if (!sessionId || sessionRunning(sessionId)) return;
  return streamRun({ sessionId, message: null });
}
