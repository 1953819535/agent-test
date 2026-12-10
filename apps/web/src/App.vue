<script setup>
/**
 * 布局壳：左侧会话栏 + 中间对话 + 右侧执行过程面板。
 * Tailwind 布局 + shadcn-vue 默认组件；暗色模式挂 .dark（Header 切换，持久化）。
 */
import { computed, onMounted, ref } from "vue";
import { MoonIcon, SettingsIcon, SunIcon } from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Toaster } from "@/components/ui/sonner";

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
function onModelChange(v) {
  // 切模型重置等级（不同模型的等级表不同）
  setModelSpec(v || "");
}
function onLevelChange(v) {
  // reka-ui Select 不允许空串选项值：用哨兵表示"默认等级"
  setModelSpec(v === "__default" ? modelBase.value : `${modelBase.value}$${v}`);
}

// —— 暗色模式：shadcn 默认 .dark 类，选择持久化 ——
const THEME_KEY = "agent.themeDark";
const themeDark = ref(localStorage.getItem(THEME_KEY) === "1");
function applyTheme() {
  document.documentElement.classList.toggle("dark", themeDark.value);
}
function toggleTheme() {
  themeDark.value = !themeDark.value;
  localStorage.setItem(THEME_KEY, themeDark.value ? "1" : "0");
  applyTheme();
}
applyTheme();

onMounted(() => {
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
});
</script>

<template>
  <div class="flex h-dvh overflow-hidden bg-background text-foreground">
    <AppSideBar />

    <section class="flex min-w-0 flex-1 flex-col">
      <header class="flex flex-none items-center gap-2 border-b px-4 py-2.5">
        <h1 class="mr-1 text-[15px] font-semibold whitespace-nowrap">🤖 Agent 聊天</h1>
        <Badge v-if="wsName" variant="secondary" :title="wsFull" class="shrink-0">📁 {{ wsName }}</Badge>
        <span class="max-w-[220px] truncate text-xs text-muted-foreground">{{ sessionTitle }}</span>

        <div class="flex-1"></div>

        <Select
          v-if="hasSelection"
          :model-value="modelBase || undefined"
          @update:model-value="onModelChange"
        >
          <SelectTrigger class="h-8 w-[180px] text-xs" title="当前模型（BYOK）">
            <SelectValue placeholder="选择模型" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="m in enabledModels" :key="m.spec" :value="m.spec">{{ m.label }}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          v-if="hasSelection && modelLevels.length"
          :model-value="modelLevel || '__default'"
          @update:model-value="onLevelChange"
        >
          <SelectTrigger class="h-8 w-[118px] text-xs" title="推理等级（从低到高）">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__default">默认等级</SelectItem>
            <SelectItem v-for="l in modelLevels" :key="l" :value="l">{{ l }}</SelectItem>
          </SelectContent>
        </Select>
        <span v-if="!hasSelection" class="font-mono text-xs whitespace-nowrap text-muted-foreground">{{ store.model }}</span>

        <Button variant="ghost" size="icon" title="模型设置（BYOK）" @click="store.settingsOpen = true">
          <SettingsIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          :title="themeDark ? '切换亮色' : '切换暗色'"
          @click="toggleTheme"
        >
          <SunIcon v-if="themeDark" />
          <MoonIcon v-else />
        </Button>
        <Button variant="outline" size="sm" class="whitespace-nowrap" :disabled="!hasAnyTrace" @click="toggleRunPanel">
          <span v-if="pendingConfirm" class="size-2 rounded-full bg-amber-500"></span>
          执行过程
        </Button>
      </header>

      <ChatPanel />
    </section>

    <!-- 右侧执行过程面板：与对话列并列、独立滚动；窄屏时改为覆盖抽屉 -->
    <aside
      v-if="store.panelOpen"
      class="w-[420px] flex-none border-l bg-background max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:w-[min(480px,92vw)] max-lg:shadow-2xl"
    >
      <TracePanel
        :trace="store.panelTrace"
        :status="panelIsLive ? store.live.status : ''"
        :error="panelIsLive ? store.live.error : ''"
        @approve="(id, ok, always) => approve(id, ok, always)"
        @close="closeRunPanel"
      />
    </aside>

    <ModelSettings v-if="store.settingsOpen" @close="store.settingsOpen = false" />
    <Toaster position="top-right" />
  </div>
</template>
