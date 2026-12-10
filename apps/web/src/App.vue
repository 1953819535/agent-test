<script setup>
/**
 * 布局壳：左侧会话栏 + 中间对话 + 右侧执行过程面板（PrimeVue 默认主题）。
 * 功能与旧版 @agent/web 一一对应；样式全部走 PrimeVue 默认 token，本文件只管布局。
 */
import { computed, onMounted, ref } from "vue";
import { useToast } from "primevue/usetoast";
import Toast from "primevue/toast";
import ConfirmDialog from "primevue/confirmdialog";
import Select from "primevue/select";
import Button from "primevue/button";
import Tag from "primevue/tag";

import AppSideBar from "./components/AppSideBar.vue";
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
  notify,
  openSession,
  setModelSpec,
  setSession,
  store,
  toastBus,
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
// 有危险操作在等批准：在"执行过程"按钮上打点，避免用户错过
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
const modelBase = computed(() => (store.modelSpec ? store.modelSpec.split("$")[0] : ""));
const modelLevels = computed(() => selected.value?.model.reasoningLevels ?? []);
const modelLevel = computed(() => selected.value?.level ?? "");
const hasSelection = computed(() => enabledModels.value.length > 0);
function onModelChange(e) {
  // 切模型重置等级（不同模型的等级表不同）
  setModelSpec(e.value || "");
}
function onLevelChange(e) {
  setModelSpec(e.value ? `${modelBase.value}$${e.value}` : modelBase.value);
}

// —— 暗色模式：默认主题自带双主题，挂 .app-dark 即切换；选择持久化 ——
const THEME_KEY = "agent.themeDark";
const themeDark = ref(localStorage.getItem(THEME_KEY) === "1");
function applyTheme() {
  document.documentElement.classList.toggle("app-dark", themeDark.value);
}
function toggleTheme() {
  themeDark.value = !themeDark.value;
  localStorage.setItem(THEME_KEY, themeDark.value ? "1" : "0");
  applyTheme();
}
applyTheme();
const toast = useToast();

onMounted(() => {
  // store 的失败提示桥接到 PrimeVue Toast（store 是非组件环境，拿不到 useToast）
  toastBus.push = (t) => toast.add(t);
  void loadMode();
  void loadMeta(); // 零配置默认模型名：Header 兜底展示
  void loadModels(); // BYOK 注册表：模型选择器 + 设置弹窗数据源
  void loadRoots(); // 工作区白名单：新建会话弹窗用
  void loadSessions().then(() => {
    // 恢复上次会话；服务端已无此会话（重启/删除）则回到新会话
    if (store.currentSessionId) {
      openSession(store.currentSessionId).catch(() => false).then((ok) => {
        if (!ok) setSession(null);
      });
    }
  });
  // 会话在途（刷新后回到本页）由 openSession 内部自动 attach
  window.addEventListener("online", () => notify("success", "网络已恢复"));
  window.addEventListener("offline", () => notify("warn", "网络已断开", "运行仍在服务端进行"));
});
</script>

<template>
  <div class="app-shell" :class="{ 'trace-open': store.panelOpen }">
    <AppSideBar />

    <section class="chat-main">
      <header class="topbar">
        <h1 class="brand">🤖 Agent 聊天</h1>
        <Tag v-if="wsName" :value="`📁 ${wsName}`" severity="secondary" v-tooltip.top="wsFull" />
        <span v-if="sessionTitle" class="session-title" v-tooltip.top="sessionTitle">{{
          sessionTitle
        }}</span>

        <div class="topbar-spacer"></div>

        <Select
          v-if="hasSelection"
          :modelValue="modelBase"
          :options="enabledModels"
          optionLabel="label"
          optionValue="spec"
          placeholder="模型"
          class="model-select"
          @update:modelValue="onModelChange"
          v-tooltip.top="'当前模型（BYOK）'"
        />
        <Select
          v-if="hasSelection && modelLevels.length"
          :modelValue="modelLevel"
          :options="modelLevels"
          placeholder="默认等级"
          class="level-select"
          @update:modelValue="onLevelChange"
          v-tooltip.top="'推理等级（从低到高）'"
        />
        <span v-else-if="!hasSelection" class="meta-model">{{ store.model }}</span>

        <Button
          icon="pi pi-cog"
          severity="secondary"
          text
          rounded
          v-tooltip.top="'模型设置（BYOK）'"
          @click="store.settingsOpen = true"
        />
        <Button
          :icon="themeDark ? 'pi pi-sun' : 'pi pi-moon'"
          severity="secondary"
          text
          rounded
          v-tooltip.top="themeDark ? '切换亮色' : '切换暗色'"
          @click="toggleTheme"
        />
        <Button
          label="执行过程"
          severity="secondary"
          :outlined="!store.panelOpen"
          :disabled="!hasAnyTrace"
          @click="toggleRunPanel"
        >
          <template #icon>
            <span class="trace-dot" v-if="pendingConfirm"></span>
          </template>
        </Button>
      </header>

      <ChatPanel />
    </section>

    <!-- 右侧执行过程面板：与对话列并列、独立滚动；窄屏时改为覆盖抽屉 -->
    <aside v-if="store.panelOpen" class="trace-side">
      <TracePanel
        :trace="store.panelTrace"
        :status="panelIsLive ? store.live.status : ''"
        :error="panelIsLive ? store.live.error : ''"
        @approve="(id, ok, always) => approve(id, ok, always)"
        @close="closeRunPanel"
      />
    </aside>

    <ModelSettings v-if="store.settingsOpen" @close="store.settingsOpen = false" />
    <Toast position="top-right" />
    <ConfirmDialog />
  </div>
</template>
