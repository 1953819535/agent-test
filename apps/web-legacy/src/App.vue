<script setup>
import { computed, onMounted } from "vue";
import SideBar from "./components/SideBar.vue";
import ChatPanel from "./components/ChatPanel.vue";
import TracePanel from "./components/TracePanel.vue";
import ModelSettings from "./components/ModelSettings.vue";
import {
  approve,
  closeRunPanel,
  findModelBySpec,
  loadMode,
  loadMeta,
  loadModels,
  loadSessions,
  loadRoots,
  openSession,
  setModelSpec,
  setSession,
  store,
  toggleRunPanel,
  activeWorkspace,
  shortDir,
} from "./store.js";

// Header 常驻显示当前会话的工作区：用户时刻知道 agent 在哪个目录里干活
const wsFull = computed(() => activeWorkspace());
const wsName = computed(() => (wsFull.value ? shortDir(wsFull.value) : ""));
// 当前会话标题（未命名的新会话不显示）
const sessionTitle = computed(
  () => store.sessions.find((x) => x.id === store.currentSessionId)?.title ?? "",
);
// 有危险操作在等批准：在"执行过程"按钮上打标，避免用户错过
const pendingConfirm = computed(() => {
  const tree = store.live?.tree;
  if (!tree) return false;
  return Object.values(tree.index).some((r) => r.state === "confirm");
});
// 面板当前展示的是实时运行（而不是历史轨迹）时，把 live 状态/错误传给面板
const panelIsLive = computed(() => !!store.live && store.panelTrace === store.live.tree);
// 没有任何轨迹（新会话、还没跑过任务）时，开关置灰
const hasAnyTrace = computed(
  () => !!store.live || store.messages.some((m) => m.role === "user" && m.trace),
);

// —— Header 模型选择器（BYOK）：模型 + 推理等级两级下拉，选择串整体持久化 ——
const enabledModels = computed(() =>
  store.providers.flatMap((p) =>
    p.enabled
      ? p.models.filter((m) => m.enabled).map((m) => ({ spec: `${p.id}/${m.id}`, label: m.id }))
      : [],
  ),
);
const selected = computed(() => findModelBySpec(store.modelSpec));
const modelBase = computed(() =>
  store.modelSpec ? store.modelSpec.split("$")[0] : "",
);
const modelLevels = computed(() => selected.value?.model.reasoningLevels ?? []);
const modelLevel = computed(() => selected.value?.level ?? "");
const hasSelection = computed(() => enabledModels.value.length > 0);
function onModelChange(e) {
  // 切模型重置等级（不同模型的等级表不同）
  setModelSpec(e.target.value || "");
}
function onLevelChange(e) {
  const base = modelBase.value;
  setModelSpec(e.target.value ? `${base}$${e.target.value}` : base);
}

onMounted(async () => {
  void loadMode();
  void loadMeta(); // 零配置默认模型名：Header 兜底展示
  void loadModels(); // BYOK 注册表：模型选择器 + 设置弹窗数据源
  void loadRoots(); // 工作区白名单：新建会话弹窗用
  await loadSessions();
  // 恢复上次会话；服务端已无此会话（重启/删除）则回到新会话
  if (store.currentSessionId) {
    const ok = await openSession(store.currentSessionId).catch(() => false);
    if (!ok) setSession(null);
  }
});
</script>

<template>
  <div class="chat-app" :class="{ 'panel-open': store.panelOpen }">
    <SideBar />
    <section class="chat-main">
      <header>
        <h1>🤖 Agent 聊天</h1>
        <span v-if="wsName" class="ws-chip" :title="wsFull">📁 {{ wsName }}</span>
        <span v-if="sessionTitle" class="session-chip" :title="sessionTitle">{{ sessionTitle }}</span>
        <button
          class="trace-toggle"
          type="button"
          :class="{ on: store.panelOpen }"
          :disabled="!hasAnyTrace"
          @click="toggleRunPanel"
        >
          执行过程
          <span v-if="pendingConfirm" class="trace-alert">待批准</span>
        </button>
        <select v-if="hasSelection" class="model-select" :value="modelBase" @change="onModelChange">
          <option v-for="m in enabledModels" :key="m.spec" :value="m.spec">{{ m.label }}</option>
        </select>
        <select
          v-if="hasSelection && modelLevels.length"
          class="model-select level-select"
          :value="modelLevel"
          @change="onLevelChange"
        >
          <option value="">默认等级</option>
          <option v-for="l in modelLevels" :key="l" :value="l">{{ l }}</option>
        </select>
        <span v-else-if="!hasSelection" class="subtitle">{{ store.model }}</span>
        <button class="model-settings-btn" type="button" title="模型设置" @click="store.settingsOpen = true">
          ⚙
        </button>
      </header>
      <ChatPanel />
    </section>

    <!-- 模型设置弹窗（BYOK）：供应商 / 模型 / 推理等级与参数映射 -->
    <ModelSettings v-if="store.settingsOpen" @close="store.settingsOpen = false" />

    <!-- 右侧执行过程面板：与对话列并列、独立滚动；窄屏时改为覆盖抽屉 -->
    <aside v-if="store.panelOpen" class="trace-panel">
      <TracePanel
        :trace="store.panelTrace"
        :status="panelIsLive ? store.live.status : ''"
        :error="panelIsLive ? store.live.error : ''"
        @approve="(id, ok, always) => approve(id, ok, always)"
        @close="closeRunPanel"
      />
    </aside>
  </div>
</template>
