// src/composables/useAppBootstrap.js
import { computed } from "vue";
import {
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
        const ok = await openSession(store.currentSessionId).catch(() => false);
        if (!ok) setSession(null);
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
