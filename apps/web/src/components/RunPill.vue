<script setup>
/**
 * 运行胶囊：代表本次执行的简洁摘要入口。
 * 支持 active 状态，让对话流与右侧执行过程面板保持视觉锚定。
 */
import { computed } from "vue";
import {
  CheckIcon,
  ChevronRightIcon,
  Loader2Icon,
  TriangleAlertIcon,
} from "@lucide/vue";

import { fmtMs, runStats } from "../trace-format.js";

const props = defineProps({
  trace: { type: Object, required: true },
  live: { type: Boolean, default: false },
  active: { type: Boolean, default: false },
});
const emit = defineEmits(["open"]);

const stats = computed(() => runStats(props.trace));
const running = computed(() => props.live && !props.trace.summary);

const meta = computed(() => {
  const parts = [];
  if (stats.value.rounds != null) parts.push(`${stats.value.rounds} 轮`);
  parts.push(`${stats.value.tools} 工具`);
  if (stats.value.spawned) parts.push(`${stats.value.spawned} 子 Agent`);
  if (stats.value.failed) parts.push(`${stats.value.failed} 失败`);
  if (stats.value.rejected) parts.push(`${stats.value.rejected} 拒绝`);
  if (!running.value && stats.value.ms != null)
    parts.push(fmtMs(stats.value.ms));
  return parts.join(" · ");
});
</script>

<template>
  <button
    type="button"
    class="inline-flex h-8 max-w-full items-center gap-2 rounded-lg border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
    :class="
      active
        ? 'border-primary/40 bg-accent text-accent-foreground shadow-2xs'
        : 'border-border/70 bg-muted/35 text-muted-foreground hover:border-border hover:bg-muted/70 hover:text-foreground'
    "
    :aria-pressed="active"
    :title="running ? '查看执行过程（进行中）' : '查看执行过程'"
    @click="emit('open')"
  >
    <Loader2Icon
      v-if="running"
      class="size-3.5 flex-none animate-spin text-foreground"
    />
    <TriangleAlertIcon
      v-else-if="stats.failed"
      class="size-3.5 flex-none text-amber-500"
    />
    <CheckIcon
      v-else
      class="size-3.5 flex-none text-emerald-600 dark:text-emerald-500"
    />
    <span class="min-w-0 truncate tabular-nums">{{ meta }}</span>
    <ChevronRightIcon class="size-3.5 flex-none opacity-60" />
  </button>
</template>
