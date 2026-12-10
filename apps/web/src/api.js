/**
 * 后端 API 封装 + SSE 事件解析（与框架无关，store 消费）
 */

const post = (url, body, signal) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal,
  });

const put = (url, body, signal) =>
  fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    signal,
  });

export const api = {
  /** 注意：sessions/:id 返回原始 res（调用方需要检查 404） */
  messages: (id) => fetch(`/api/sessions/${id}`),
  sessions: () => fetch("/api/sessions").then((r) => r.json()),
  deleteSession: (id) => fetch(`/api/sessions/${id}`, { method: "DELETE" }),
  roots: () => fetch("/api/roots").then((r) => r.json()),
  meta: () => fetch("/api/meta").then((r) => r.json()),
  /** 创建会话（可指定工作区）；非 2xx 抛出服务端的 error 文本，弹窗直接展示 */
  createSession: (workspaceDir) =>
    post("/api/sessions", { workspaceDir }).then(async (r) => {
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      return data;
    }),
  mode: () => fetch("/api/mode").then((r) => r.json()),
  setMode: (mode) => post("/api/mode", { mode }).then((r) => r.json()),
  /** always：批准时顺带"本会话允许此工具"的工具名；sessionId 定位审批归属（callId 跨会话可能重复） */
  approve: (callId, approved, always, sessionId) =>
    post("/api/approve", { callId, approved, always, sessionId }),
  chatStream: (body, signal) => post("/api/chat/stream", body, signal),
  /** 显式停止当前运行（断开连接不会取消，取消只走这里） */
  stopSession: (id) => post(`/api/sessions/${id}/stop`),
  /** 撤销会话级放行的工具（"本会话允许"的撤回入口） */
  unallowTool: (id, tool) => post(`/api/sessions/${id}/unallow`, { tool }),
  /** 模型供应商注册表（BYOK）：设置弹窗的数据源 */
  models: () => fetch("/api/models").then((r) => r.json()),
  /** 保存模型供应商配置（整表提交，服务端路由是 PUT）；非 2xx 抛出服务端 error 文本 */
  saveModels: (providers) =>
    put("/api/models", { providers }).then(async (r) => {
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      return data;
    }),
};

/**
 * 把 SSE 响应解析成异步事件迭代器：
 *   - 兼容 \r\n / \n 行尾（挂反代时常见 CRLF）
 *   - 支持多行 data:（规范允许，JSON 本身不会跨行，但不会因此丢事件）
 *   - 流结束时 flush 解码器并把残余缓冲当最后一帧解析（否则尾帧被丢）
 *   - 坏帧打印警告而不是静默丢弃（排障时有线索）
 */
export async function* sseEvents(res) {
  if (!res.body) throw new Error("当前浏览器不支持流式读取");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseFrame = (frame) => {
    const data = frame
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) return null; // 心跳注释帧（": ping"）
    try {
      return JSON.parse(data);
    } catch {
      console.warn("[sse] 无法解析的事件帧", data.slice(0, 200));
      return null;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let m;
    const sep = /\r?\n\r?\n/;
    while ((m = sep.exec(buffer))) {
      const frame = buffer.slice(0, m.index);
      buffer = buffer.slice(m.index + m[0].length);
      const ev = parseFrame(frame);
      if (ev) yield ev;
    }
  }
  buffer += decoder.decode(); // flush 多字节尾巴
  if (buffer.trim()) {
    const ev = parseFrame(buffer);
    if (ev) yield ev;
  }
}
