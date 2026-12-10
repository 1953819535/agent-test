<!-- src/components/chat/RunPill.vue -->
<script setup>
import { computed } from "vue";
import {
  CheckIcon,
  ChevronRightIcon,
  Loader2Icon,
  MinusIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
} from "@lucide/vue";
import { fmtMs, runStats } from "@/trace-format.js";

const props = defineProps({
  trace: { type: Object, required: true },
  live: { type: Boolean, default: false },
  active: { type: Boolean, default: false },
});

const emit = defineEmits(["open"]);

const stats = computed(() => runStats(props.trace));
const running = computed(() => props.live && !props.trace.summary);
const hasPendingConfirm = computed(() => {
  const index = props.trace?.index;
  if (!index) return false;
  return Object.values(index).some((r) => r.state === "confirm");
});

const meta = computed(() => {
  const parts = [];
  if (hasPendingConfirm.value) parts.push("等待批准");
  if (stats.value.rounds != null) parts.push(`${stats.value.rounds} 轮`);
  parts.push(`${stats.value.tools} 工具`);
  if (stats.value.spawned) parts.push(`${stats.value.spawned} 子 Agent`);
  if (stats.value.failed) parts.push(`${stats.value.failed} 失败`);
  if (stats.value.rejected) parts.push(`${stats.value.rejected} 拒绝`);
  if (!running.value && stats.value.ms != null) {
    parts.push(fmtMs(stats.value.ms));
  }
  return parts.join(" · ");
});
</script>

<template>
  <button
    type="button"
    class="inline-flex h-8 max-w-full items-center gap-2 rounded-lg border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
    :class="
      hasPendingConfirm
        ? 'border-warning/50 bg-warning/10 text-warning-foreground hover:bg-warning/15'
        : props.active
          ? 'border-accent bg-accent/60 text-accent-foreground shadow-2xs'
          : 'border-border/70 bg-muted/35 text-muted-foreground hover:border-border hover:bg-muted/70 hover:text-foreground'
    "
    :aria-pressed="props.active"
    :title="
      hasPendingConfirm
        ? '有危险操作等待批准'
        : running
          ? '查看执行过程（进行中）'
          : '查看执行过程'
    "
    @click="emit('open')"
  >
    <ShieldAlertIcon
      v-if="hasPendingConfirm"
      class="size-3.5 flex-none animate-pulse text-warning"
    />
    <Loader2Icon
      v-else-if="running"
      class="size-3.5 flex-none animate-spin text-foreground"
    />
    <TriangleAlertIcon
      v-else-if="stats.failed"
      class="size-3.5 flex-none text-warning"
    />
    <MinusIcon
      v-else-if="stats.rejected"
      class="size-3.5 flex-none text-muted-foreground"
    />
    <CheckIcon
      v-else
      class="size-3.5 flex-none text-success"
    />

    <span class="min-w-0 truncate tabular-nums">{{ meta }}</span>
    <ChevronRightIcon class="size-3.5 flex-none opacity-60" />
  </button>
</template>
