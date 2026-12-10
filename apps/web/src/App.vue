<script setup>
/**
 * 布局壳：左侧会话栏 + 中间对话 + 右侧执行过程面板。
 * 响应式规则：
 * - <=1080px：右侧面板转为覆盖抽屉（遮罩 + 滑入 + Esc/点遮罩关闭）
 * - <640px：左侧会话栏抽屉化，Header 出现菜单入口
 */
import { computed, onMounted, onUnmounted, ref } from "vue";
import {
  FolderIcon,
  MenuIcon,
  MoonIcon,
  PanelRightIcon,
  SettingsIcon,
  SunIcon,
} from "@lucide/vue";
import { useMediaQuery } from "@vueuse/core";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Toaster } from "@/components/ui/sonner";

import AppSideBar from "./components/AppSideBar.vue";
import ChatPanel from "./components/ChatPanel.vue";
import TracePanel from "./components/TracePanel.vue";
import ModelSettings from "./components/ModelSettings.vue";
import {
  activeWorkspace,
  approve,
  closeRunPanel,
  findModelBySpec,
  loadMeta,
  loadMode,
  loadModels,
  loadRoots,
  loadSessions,
  notify,
  openSession,
  setModelSpec,
  setSession,
  shortDir,
  store,
  toggleRunPanel,
} from "./store.js";

const isNarrow = useMediaQuery("(max-width: 1080px)");
const isMobile = useMediaQuery("(max-width: 639px)");
const mobileNavOpen = ref(false);

const wsFull = computed(() => activeWorkspace());
const wsName = computed(() => (wsFull.value ? shortDir(wsFull.value) : ""));

const pendingConfirm = computed(() => {
  const tree = store.live?.tree;
  if (!tree) return false;
  return Object.values(tree.index).some((r) => r.state === "confirm");
});

const panelIsLive = computed(
  () => !!store.live && store.panelTrace === store.live.tree,
);
const hasAnyTrace = computed(
  () =>
    !!store.live || store.messages.some((m) => m.role === "user" && m.trace),
);

async function onApprove(id, ok, always) {
  const row = store.live?.tree.index[id];
  await approve(id, ok, always);
  if (row?.state === "confirm")
    notify("warn", "批准请求失败", "已恢复待批准状态，请重试");
}

// —— 模型与推理等级选择器 ——
const enabledModels = computed(() =>
  store.providers.flatMap((p) =>
    p.enabled
      ? p.models
          .filter((m) => m.enabled)
          .map((m) => ({ spec: `${p.id}/${m.id}`, label: m.id }))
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

function onModelChange(v) {
  setModelSpec(v || "");
}
function onLevelChange(v) {
  setModelSpec(v === "__default" ? modelBase.value : `${modelBase.value}$${v}`);
}

// —— 暗色模式 ——
const THEME_KEY = "agent.themeDark";
const themeDark = ref(localStorage.getItem(THEME_KEY) === "1");
let themeAnimTimer = null;

function applyTheme() {
  document.documentElement.classList.toggle("dark", themeDark.value);
}
function toggleTheme() {
  document.documentElement.classList.add("theme-anim");
  clearTimeout(themeAnimTimer);
  themeAnimTimer = setTimeout(
    () => document.documentElement.classList.remove("theme-anim"),
    300,
  );
  themeDark.value = !themeDark.value;
  localStorage.setItem(THEME_KEY, themeDark.value ? "1" : "0");
  applyTheme();
}
applyTheme();

// —— Esc 键关闭抽屉（有 Dialog / AlertDialog 时交由 reka-ui 处理） ——
function onKeydown(e) {
  if (e.key !== "Escape") return;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
  if (mobileNavOpen.value) {
    mobileNavOpen.value = false;
    return;
  }
  if (isNarrow.value && store.panelOpen) closeRunPanel();
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
  void loadMode();
  void loadMeta();
  void loadModels();
  void loadRoots();
  void loadSessions().then(() => {
    if (store.currentSessionId) {
      openSession(store.currentSessionId)
        .catch(() => false)
        .then((ok) => {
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
    <!-- 移动端会话栏遮罩 -->
    <Transition name="fade">
      <div
        v-if="isMobile && mobileNavOpen"
        class="fixed inset-0 z-30 bg-foreground/25 backdrop-blur-[2px] sm:hidden"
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

    <section class="flex min-w-0 flex-1 flex-col bg-background">
      <header
        class="flex h-13 flex-none items-center gap-2 border-b bg-background/95 px-3 backdrop-blur-xs sm:px-4"
      >
        <Button
          variant="ghost"
          size="icon"
          class="size-8 sm:hidden"
          :aria-expanded="mobileNavOpen"
          aria-label="会话列表"
          title="会话列表"
          @click="mobileNavOpen = !mobileNavOpen"
        >
          <MenuIcon class="size-4" />
        </Button>

        <h1 class="sr-only">Agent 聊天</h1>

        <!-- 当前工作区指示：温和胶囊，清晰不抢主视觉 -->
        <div
          v-if="wsName"
          class="hidden max-w-36 items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-xs text-muted-foreground sm:inline-flex lg:max-w-52"
          :title="`当前工作区：${wsFull}`"
        >
          <FolderIcon class="size-3.5 flex-none text-muted-foreground/80" />
          <span class="truncate font-mono text-[11px]">{{ wsName }}</span>
        </div>

        <div class="min-w-2 flex-1"></div>

        <!-- 模型与推理参数组 -->
        <div class="flex items-center gap-1.5">
          <Select
            v-if="hasSelection"
            :model-value="modelBase || undefined"
            @update:model-value="onModelChange"
          >
            <SelectTrigger
              class="h-8 w-28 text-xs font-medium shadow-none sm:w-40 lg:w-48"
              title="当前模型（BYOK）"
              aria-label="当前模型"
            >
              <SelectValue placeholder="选择模型" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                v-for="m in enabledModels"
                :key="m.spec"
                :value="m.spec"
                >{{ m.label }}</SelectItem
              >
            </SelectContent>
          </Select>

          <Select
            v-if="hasSelection && modelLevels.length"
            :model-value="modelLevel || '__default'"
            @update:model-value="onLevelChange"
          >
            <SelectTrigger
              class="hidden h-8 w-26 text-xs shadow-none sm:flex"
              title="推理等级（从低到高）"
              aria-label="推理等级"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default">默认等级</SelectItem>
              <SelectItem v-for="l in modelLevels" :key="l" :value="l">{{
                l
              }}</SelectItem>
            </SelectContent>
          </Select>

          <span
            v-if="!hasSelection && store.model"
            class="hidden max-w-44 truncate rounded-md bg-muted/50 px-2 py-1 font-mono text-[11px] text-muted-foreground sm:inline-block"
            :title="store.model"
          >
            {{ store.model }}
          </span>
        </div>

        <div
          class="mx-0.5 hidden h-4 w-px bg-border sm:block"
          aria-hidden="true"
        ></div>

        <!-- 工具操作组 -->
        <div class="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            class="size-8 text-muted-foreground hover:text-foreground"
            title="模型设置（BYOK）"
            aria-label="模型设置"
            @click="store.settingsOpen = true"
          >
            <SettingsIcon class="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-8 text-muted-foreground hover:text-foreground"
            :title="themeDark ? '切换亮色' : '切换暗色'"
            :aria-label="themeDark ? '切换亮色' : '切换暗色'"
            @click="toggleTheme"
          >
            <SunIcon v-if="themeDark" class="size-4" />
            <MoonIcon v-else class="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="relative size-8 transition-colors"
            :class="
              store.panelOpen
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:text-foreground'
            "
            :aria-pressed="store.panelOpen"
            :disabled="!hasAnyTrace"
            title="执行过程"
            aria-label="执行过程"
            @click="toggleRunPanel"
          >
            <PanelRightIcon class="size-4" />
            <span
              v-if="pendingConfirm"
              class="absolute top-1.5 right-1.5 size-2 animate-pulse rounded-full bg-amber-500 ring-2 ring-background"
              aria-hidden="true"
            ></span>
          </Button>
        </div>
      </header>

      <ChatPanel />
    </section>

    <!-- 右侧执行过程抽屉遮罩（<=1080px） -->
    <Transition name="fade">
      <div
        v-if="isNarrow && store.panelOpen"
        class="fixed inset-0 z-30 bg-foreground/25 backdrop-blur-[2px]"
        aria-hidden="true"
        @click="closeRunPanel"
      ></div>
    </Transition>

    <Transition name="drawer">
      <aside
        v-if="store.panelOpen"
        class="w-[420px] flex-none overflow-hidden border-l bg-background xl:w-[440px] max-[1080px]:fixed max-[1080px]:inset-y-0 max-[1080px]:right-0 max-[1080px]:z-40 max-[1080px]:w-[min(480px,92vw)] max-[1080px]:shadow-2xl"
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

    <ModelSettings
      v-if="store.settingsOpen"
      @close="store.settingsOpen = false"
    />
    <Toaster position="bottom-right" :theme="themeDark ? 'dark' : 'light'" />
  </div>
</template>
