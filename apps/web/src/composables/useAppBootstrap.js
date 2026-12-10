// src/composables/useAppBootstrap.js
import { computed, reactive } from "vue";
import {
  approve,
  loadMeta,
  loadMode,
  loadModels,
  loadRoots,
  loadSessions,
  notify,
  openSession,
  setSession,
  store,
} from "@/store.js";

export function useAppBootstrap() {
  const submittingApprovalIds = reactive(new Set());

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

  async function handleApprove(id, ok, always) {
    if (submittingApprovalIds.has(id)) return;
    submittingApprovalIds.add(id);
    try {
      const row = store.live?.tree?.index?.[id];
      await approve(id, ok, always);
      if (row?.state === "confirm") {
        notify("warn", "批准请求失败", "已恢复待批准状态，请重试");
      }
    } finally {
      submittingApprovalIds.delete(id);
    }
  }

  return {
    submittingApprovalIds,
    pendingConfirmCount,
    hasPendingConfirm,
    panelIsLive,
    hasAnyTrace,
    initApp,
    handleApprove,
  };
}
