<script setup>
/**
 * 右侧"执行过程"面板：两层清晰头部（标题与关闭 + 统计与状态条）+ 独立滚动的任务树。
 */
import { computed, nextTick, ref, watch } from "vue";
import { AlertCircleIcon, Loader2Icon, XIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";

import TraceNode from "./TraceNode.vue";
import { fmtMs, runStats } from "../trace-format.js";

const props = defineProps({
  trace: { type: Object, default: null },
  status: { type: String, default: "" },
  error: { type: String, default: "" },
  title: { type: String, default: "执行过程" },
});
const emit = defineEmits(["approve", "close"]);

const stats = computed(() => (props.trace ? runStats(props.trace) : null));
const statsText = computed(() => {
  if (!stats.value) return "";
  const parts = [];
  if (stats.value.rounds != null) parts.push(`${stats.value.rounds} 轮`);
  parts.push(`${stats.value.tools} 次工具`);
  if (stats.value.spawned) parts.push(`${stats.value.spawned} 个子 Agent`);
  if (stats.value.failed) parts.push(`${stats.value.failed} 失败`);
  if (stats.value.rejected) parts.push(`${stats.value.rejected} 拒绝`);
  if (stats.value.ms != null) parts.push(fmtMs(stats.value.ms));
  return parts.join(" · ");
});

const running = computed(
  () => !!props.trace?.live && !!props.status && !props.trace.summary,
);

// —— 新的待批准操作自动滚入视野 ——
const scrollEl = ref(null);
const confirmCount = computed(() =>
  props.trace
    ? Object.values(props.trace.index).filter((r) => r.state === "confirm")
        .length
    : 0,
);
function scrollToConfirm() {
  nextTick(() => {
    scrollEl.value
      ?.querySelector("[data-confirm]")
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}
watch(confirmCount, (n, o) => {
  if (n > (o ?? 0)) scrollToConfirm();
});
watch(
  () => props.trace,
  () => {
    if (confirmCount.value) scrollToConfirm();
  },
);
</script>

<template>
  <div class="flex h-full flex-col bg-background">
    <!-- 主标题栏 -->
    <div class="flex h-13 flex-none items-center justify-between border-b px-4">
      <div class="flex items-center gap-2">
        <span class="text-sm font-semibold tracking-tight">{{ title }}</span>
        <span
          v-if="error"
          class="rounded-full bg-destructive/12 px-2 py-0.5 text-[11px] font-medium text-destructive"
          aria-live="polite"
        >
          执行失败
        </span>
        <span
          v-else-if="running"
          class="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
          aria-live="polite"
        >
          <Loader2Icon class="size-3 animate-spin text-foreground" />
          <span>{{ status }}</span>
        </span>
      </div>

      <Button
        variant="ghost"
        size="icon"
        class="size-7 text-muted-foreground hover:text-foreground"
        title="收起执行过程"
        aria-label="收起执行过程"
        @click="emit('close')"
      >
        <XIcon class="size-4" />
      </Button>
    </div>

    <!-- 统计摘要副栏 -->
    <div
      v-if="statsText"
      class="flex-none border-b bg-muted/25 px-4 py-1.5 font-mono text-[11px] text-muted-foreground tabular-nums"
    >
      {{ statsText }}
    </div>

    <!-- 全局错误横幅 -->
    <div
      v-if="error"
      class="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2.5 text-xs leading-relaxed text-destructive"
    >
      <AlertCircleIcon class="mt-0.5 size-3.5 flex-none" />
      <span>{{ error }}</span>
    </div>

    <!-- 空状态 -->
    <div
      v-if="!trace || !trace.rows.length"
      class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center text-xs leading-relaxed text-muted-foreground"
    >
      还没有执行过程。运行一次任务后，这里会按发生顺序显示思考、工具调用以及子
      Agent 的活动流。
    </div>

    <!-- 轨迹活动流 -->
    <div v-else ref="scrollEl" class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
      <TraceNode
        v-for="row in trace.rows"
        :key="row.id"
        :row="row"
        :live="trace.live"
        @approve="(id, ok, always) => emit('approve', id, ok, always)"
      />
    </div>
  </div>
</template>
