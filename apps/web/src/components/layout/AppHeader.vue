<!-- src/components/layout/AppHeader.vue -->
<script setup>
import { computed } from "vue";
import {
  FolderIcon,
  MenuIcon,
  MoonIcon,
  PanelRightIcon,
  SettingsIcon,
  SunIcon,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { useModels } from "@/composables/useModels.js";
import { useTheme } from "@/composables/useTheme.js";
import { activeWorkspace, shortDir, store } from "@/store.js";

const props = defineProps({
  mobileNavOpen: { type: Boolean, default: false },
  hasAnyTrace: { type: Boolean, default: false },
  hasPendingConfirm: { type: Boolean, default: false },
});

const emit = defineEmits([
  "toggle-mobile-nav",
  "open-settings",
  "toggle-panel",
]);

const { themeDark, toggleTheme } = useTheme();
const {
  enabledModels,
  hasSelection,
  modelBase,
  modelLevels,
  modelLevel,
  setModel,
  setLevel,
} = useModels();

const wsFull = computed(() => activeWorkspace());
const wsName = computed(() => (wsFull.value ? shortDir(wsFull.value) : ""));
</script>

<template>
  <header
    class="flex h-13 flex-none items-center gap-1.5 border-b bg-background/95 px-2.5 backdrop-blur-xs sm:gap-2 sm:px-4"
  >
    <Button
      variant="ghost"
      size="icon"
      class="size-8 flex-none sm:hidden"
      :aria-expanded="props.mobileNavOpen"
      aria-label="会话列表"
      title="会话列表"
      @click="emit('toggle-mobile-nav')"
    >
      <MenuIcon class="size-4" />
    </Button>

    <h1 class="sr-only">Agent 聊天</h1>

    <div
      v-if="wsName"
      class="hidden max-w-36 items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-xs text-muted-foreground sm:inline-flex lg:max-w-52"
      :title="`当前工作区：${wsFull}`"
    >
      <FolderIcon class="size-3.5 flex-none text-muted-foreground/80" />
      <span class="truncate font-mono text-[11px]">{{ wsName }}</span>
    </div>

    <div class="min-w-1 flex-1"></div>

    <!-- 模型与推理等级（移动端同步保留推理等级切换） -->
    <div class="flex items-center gap-1 sm:gap-1.5">
      <Select
        v-if="hasSelection"
        :model-value="modelBase || undefined"
        @update:model-value="setModel"
      >
        <SelectTrigger
          class="h-8 w-26 text-xs font-medium shadow-none sm:w-40 lg:w-48"
          title="当前模型（BYOK）"
          aria-label="当前模型"
        >
          <SelectValue placeholder="选择模型" />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem v-for="m in enabledModels" :key="m.spec" :value="m.spec">
            {{ m.label }}
          </SelectItem>
        </SelectContent>
      </Select>

      <Select
        v-if="hasSelection && modelLevels.length"
        :model-value="modelLevel || '__default'"
        @update:model-value="setLevel"
      >
        <SelectTrigger
          class="h-8 w-19 text-xs shadow-none sm:w-26"
          title="推理等级（从低到高）"
          aria-label="推理等级"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value="__default">默认</SelectItem>
          <SelectItem v-for="l in modelLevels" :key="l" :value="l">
            {{ l }}
          </SelectItem>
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

    <!-- 全局工具操作组 -->
    <div class="flex flex-none items-center gap-0.5 sm:gap-1">
      <Button
        variant="ghost"
        size="icon"
        class="size-8 text-muted-foreground hover:text-foreground"
        title="模型设置（BYOK）"
        aria-label="模型设置"
        @click="emit('open-settings')"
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
        :disabled="!props.hasAnyTrace"
        :title="props.hasAnyTrace ? '执行过程' : '还没有执行过程'"
        :aria-label="
          props.hasPendingConfirm ? '执行过程（有危险操作待批准）' : '执行过程'
        "
        @click="emit('toggle-panel')"
      >
        <PanelRightIcon class="size-4" />
        <span
          v-if="props.hasPendingConfirm"
          class="absolute top-1.5 right-1.5 size-2 animate-pulse rounded-full bg-warning ring-2 ring-background"
          aria-hidden="true"
        ></span>
      </Button>
    </div>
  </header>
</template>
