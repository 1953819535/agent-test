// src/composables/useAppBootstrap.js
import { computed } from "vue";
import {
  attachSession,
  loadMeta,
  loadMode,
  loadModels,
  loadRoots,
  loadSessions,
  openSession,
  setSession,
  store,
} from "@/store.js";

/** 应用启动期的派生状态与初始化；审批提交已提升到 store.js（submitApproval，dock 与面板共用） */
export function useAppBootstrap() {
  const pendingConfirmCount = computed(() => {
    const index = store.live?.tree?.index;
    if (!index) return 0;
    return Object.values(index).filter((r) => r.state === "confirm").length;
  });

  const hasPendingConfirm = computed(() => pendingConfirmCount.value > 0);

  const panelIsLive = computed(
    () => !!store.live && store.panelTrace === store.live.tree,
  );

  const hasAnyTrace = computed(
    () =>
      !!store.live || store.messages.some((m) => m.role === "user" && m.trace),
  );

  async function initApp() {
    void loadMode();
    void loadMeta();
    void loadModels();
    void loadRoots();

    try {
      await loadSessions();
      if (store.currentSessionId) {
        const r = await openSession(store.currentSessionId).catch(() => false);
        // 只有会话确实不存在（404）才清掉本地 id；网络失败保留，下次启动重试
        if (r === "gone") setSession(null);
      }
      // 刷新后恢复所有在跑会话的观看：后台 spinner 与待批提醒需要本地的 run 状态
      for (const s of store.sessions) {
        if (s.busy && s.id !== store.currentSessionId && !store.runs[s.id]) {
          void attachSession(s.id);
        }
      }
    } catch {
      // 由 store 内部或后续交互按需重试
    }
  }

  return {
    pendingConfirmCount,
    hasPendingConfirm,
    panelIsLive,
    hasAnyTrace,
    initApp,
  };
}
