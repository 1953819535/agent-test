<script setup>
/**
 * 布局壳：左侧会话栏 + 中间对话 + 右侧执行过程面板。
 * Tailwind 布局 + shadcn-vue 默认组件；暗色模式挂 .dark（Header 切换，持久化）。
 *
 * 响应式规则：
 * - <=1080px（与 store.isNarrowScreen 一致）：右侧面板是覆盖抽屉（遮罩 + 滑入 + Esc/点遮罩关闭）
 * - <640px：左侧会话栏也抽屉化，Header 出现菜单按钮；中列保持完整可读
 * - 宽屏两侧都是布局列，面板开合只做轻微淡入（transition 类按断点写在 index.css）
 */
import { computed, onMounted, onUnmounted, ref } from "vue";
import { MenuIcon, MoonIcon, SettingsIcon, SunIcon } from "@lucide/vue";
import { useMediaQuery } from "@vueuse/core";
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
  notify,
  openSession,
  setModelSpec,
  setSession,
  store,
  toggleRunPanel,
  activeWorkspace,
  shortDir,
} from "./store.js";

// 与 store 的窄屏判定共用同一个断点：面板抽屉形态只在"窄屏"出现
const isNarrow = useMediaQuery("(max-width: 1080px)");
// 会话栏抽屉断点（<640px）；与面板抽屉断点分开，AppSideBar 用它决定是否挂 inert
const isMobile = useMediaQuery("(max-width: 639px)");
// <640px 时左侧会话栏抽屉的开关（AppSideBar 选完会话会发 navigate 让它收起）
const mobileNavOpen = ref(false);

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

// —— 批准操作的组件层包装：store.approve 失败会静默回滚到"待批准"，
//    这里检测回滚并 toast 一次，用户不用猜刚才那下点没点成 ——
async function onApprove(id, ok, always) {
  const row = store.live?.tree.index[id];
  await approve(id, ok, always);
  if (row?.state === "confirm") notify("warn", "批准请求失败", "已恢复待批准状态，请重试");
}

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

// —— 暗色模式：shadcn 默认 .dark 类，选择持久化；切换瞬间挂过渡类让颜色平滑 ——
const THEME_KEY = "agent.themeDark";
const themeDark = ref(localStorage.getItem(THEME_KEY) === "1");
let themeAnimTimer = null;
function applyTheme() {
  document.documentElement.classList.toggle("dark", themeDark.value);
}
function toggleTheme() {
  // 过渡类只挂在切换瞬间：平时不干扰组件自身的 transition（见 index.css .theme-anim）
  document.documentElement.classList.add("theme-anim");
  clearTimeout(themeAnimTimer);
  themeAnimTimer = setTimeout(() => document.documentElement.classList.remove("theme-anim"), 300);
  themeDark.value = !themeDark.value;
  localStorage.setItem(THEME_KEY, themeDark.value ? "1" : "0");
  applyTheme();
}
applyTheme();

// —— Esc 键关闭抽屉（遮罩抽屉不是 Dialog，reka 不会替我们处理）：优先关会话栏，再关过程面板。
//    有弹窗（设置/新建/删除确认）在前时让给 reka 处理，不连带关抽屉 ——
function onKeydown(e) {
  if (e.key !== "Escape") return;
  if (document.querySelector('[role="dialog"]')) return;
  if (mobileNavOpen.value) {
    mobileNavOpen.value = false;
    return;
  }
  if (isNarrow.value && store.panelOpen) closeRunPanel();
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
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
onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown);
  clearTimeout(themeAnimTimer);
});
</script>

<template>
  <div class="flex h-dvh overflow-hidden bg-background text-foreground">
    <!-- 会话栏抽屉的遮罩：<640px 且打开时出现，点下去关抽屉 -->
    <Transition name="fade">
      <div
        v-if="isMobile && mobileNavOpen"
        class="fixed inset-0 z-30 bg-foreground/30 backdrop-blur-[2px] sm:hidden"
        aria-hidden="true"
        @click="mobileNavOpen = false"
      ></div>
    </Transition>

    <AppSideBar
      :drawer-open="mobileNavOpen"
      :narrow="isMobile"
      @navigate="mobileNavOpen = false"
      @close-drawer="mobileNavOpen = false"
    />

    <section class="flex min-w-0 flex-1 flex-col">
      <header class="flex flex-none items-center gap-1.5 border-b px-3 py-2.5 sm:gap-2 sm:px-4">
        <!-- <640px 会话栏抽屉的入口 -->
        <Button
          variant="ghost"
          size="icon"
          class="sm:hidden"
          :aria-expanded="mobileNavOpen"
          aria-label="会话列表"
          title="会话列表"
          @click="mobileNavOpen = !mobileNavOpen"
        >
          <MenuIcon />
        </Button>

        <h1 class="mr-1 hidden text-[15px] font-semibold whitespace-nowrap md:inline">🤖 Agent 聊天</h1>
        <Badge v-if="wsName" variant="secondary" :title="wsFull" class="hidden shrink-0 lg:inline-flex">📁 {{ wsName }}</Badge>
        <!-- 会话标题小屏省略：列表里已经看得到 -->
        <span class="hidden max-w-[180px] truncate text-xs text-muted-foreground xl:inline">{{ sessionTitle }}</span>

        <div class="min-w-2 flex-1"></div>

        <Select
          v-if="hasSelection"
          :model-value="modelBase || undefined"
          @update:model-value="onModelChange"
        >
          <SelectTrigger class="w-24 text-xs sm:w-36 lg:w-[180px]" title="当前模型（BYOK）" aria-label="当前模型">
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
          <SelectTrigger class="hidden w-[118px] text-xs lg:flex" title="推理等级（从低到高）" aria-label="推理等级">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__default">默认等级</SelectItem>
            <SelectItem v-for="l in modelLevels" :key="l" :value="l">{{ l }}</SelectItem>
          </SelectContent>
        </Select>
        <!-- 零配置兜底的模型名：<sm 隐藏，小屏优先保交互控件 -->
        <span v-if="!hasSelection" class="hidden max-w-40 truncate font-mono text-xs text-muted-foreground sm:inline">{{ store.model }}</span>

        <Button variant="ghost" size="icon" title="模型设置（BYOK）" aria-label="模型设置" @click="store.settingsOpen = true">
          <SettingsIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          :title="themeDark ? '切换亮色' : '切换暗色'"
          :aria-label="themeDark ? '切换亮色' : '切换暗色'"
          @click="toggleTheme"
        >
          <SunIcon v-if="themeDark" />
          <MoonIcon v-else />
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="whitespace-nowrap"
          :aria-pressed="store.panelOpen"
          :disabled="!hasAnyTrace"
          @click="toggleRunPanel"
        >
          <span v-if="pendingConfirm" class="size-2 animate-pulse rounded-full bg-amber-500"></span>
          执行过程
        </Button>
      </header>

      <ChatPanel />
    </section>

    <!-- 右侧执行过程面板：宽屏是布局列；<=1080px 覆盖抽屉（遮罩可点、滑入滑出、Esc 可关） -->
    <Transition name="fade">
      <div
        v-if="isNarrow && store.panelOpen"
        class="fixed inset-0 z-30 bg-foreground/30 backdrop-blur-[2px]"
        aria-hidden="true"
        @click="closeRunPanel"
      ></div>
    </Transition>
    <Transition name="drawer">
      <aside
        v-if="store.panelOpen"
        class="flex-none border-l bg-background max-[1080px]:fixed max-[1080px]:inset-y-0 max-[1080px]:right-0 max-[1080px]:z-40 max-[1080px]:w-[min(480px,92vw)] max-[1080px]:shadow-2xl"
        role="complementary"
        aria-label="执行过程"
      >
        <TracePanel
          :trace="store.panelTrace"
          :status="panelIsLive ? store.live.status : ''"
          :error="panelIsLive ? store.live.error : ''"
          @approve="onApprove"
          @close="closeRunPanel"
        />
      </aside>
    </Transition>

    <ModelSettings v-if="store.settingsOpen" @close="store.settingsOpen = false" />
    <!-- 右下角不挡 Header 的模型/主题控件；theme 跟随当前明暗，图标与底色保持一套 token -->
    <Toaster position="bottom-right" :theme="themeDark ? 'dark' : 'light'" />
  </div>
</template>
