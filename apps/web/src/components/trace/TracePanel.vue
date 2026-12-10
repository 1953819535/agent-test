<!-- src/components/trace/TracePanel.vue -->
<script setup>
import { computed, nextTick, ref, toRef, watch } from "vue";
import {
  AlertCircleIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  Loader2Icon,
  XIcon,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";

import TraceNode from "./TraceNode.vue";
import { provideTraceUi } from "@/composables/useTraceUi.js";
import { fmtMs, runStats } from "@/trace-format.js";

const props = defineProps({
  trace: { type: Object, default: null },
  status: { type: String, default: "" },
  error: { type: String, default: "" },
  title: { type: String, default: "执行过程" },
  submittingIds: { type: Object, default: null },
});

const emit = defineEmits(["approve", "close"]);

const { filter, expandAll, collapseAll, filterRows } = provideTraceUi(
  toRef(props, "trace"),
);

const FILTER_TABS = [
  { value: "all", label: "全部" },
  { value: "tools", label: "工具" },
  { value: "issues", label: "异常" },
];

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

const visibleRows = computed(() => filterRows(props.trace?.rows ?? []));

// 新的待批准操作自动滚入视野
const scrollEl = ref(null);
const confirmCount = computed(() =>
  props.trace
    ? Object.values(props.trace.index).filter((r) => r.state === "confirm")
        .length
    : 0,
);

function scrollToConfirm() {
  nextTick(() => {
    // 队列前进后新卡追加在末尾：滚到最后一张，而不是 DOM 里的第一张
    const nodes = scrollEl.value?.querySelectorAll("[data-confirm]");
    const target = nodes?.[nodes.length - 1];
    target?.scrollIntoView({
      block: "nearest",
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")
        .matches
        ? "auto"
        : "smooth",
    });
  });
}

watch(confirmCount, (n, o) => {
  if (n > (o ?? 0)) scrollToConfirm();
  // 审批完成后卡片卸载会让焦点掉到 body：交还给列表容器，键盘用户不用从头 Tab
  else if (n < (o ?? 0)) nextTick(() => scrollEl.value?.focus?.());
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
    <div class="flex h-13 flex-none items-center justify-between border-b px-4">
      <div class="flex items-center gap-2">
        <span class="text-sm font-semibold tracking-tight">{{
          props.title
        }}</span>
        <span
          v-if="props.error"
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
          <span>{{ props.status }}</span>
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

    <!-- 摘要 + 快捷过滤与折叠控制栏 -->
    <div
      v-if="props.trace?.rows?.length"
      class="flex flex-none flex-wrap items-center justify-between gap-2 border-b bg-muted/25 px-3 py-1.5"
    >
      <span
        v-if="statsText"
        class="px-1 font-mono text-[11px] text-muted-foreground tabular-nums"
      >
        {{ statsText }}
      </span>

      <div class="flex items-center gap-1.5">
        <!-- 分段控件与侧栏模式切换器同一套视觉：muted 轨道 + 浮起选中片，无边框盒 -->
        <div
          class="inline-flex items-center rounded-lg bg-muted/60 p-0.5"
          role="group"
          aria-label="轨迹筛选"
        >
          <button
            v-for="tab in FILTER_TABS"
            :key="tab.value"
            type="button"
            class="rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            :class="
              filter === tab.value
                ? 'bg-background shadow-sm font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            "
            :aria-pressed="filter === tab.value"
            @click="filter = tab.value"
          >
            {{ tab.label }}
          </button>
        </div>

        <Button
          variant="ghost"
          size="icon-xs"
          class="text-muted-foreground hover:text-foreground"
          title="全部展开"
          aria-label="全部展开"
          @click="expandAll"
        >
          <ChevronsUpDownIcon class="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          class="text-muted-foreground hover:text-foreground"
          title="全部收起"
          aria-label="全部收起"
          @click="collapseAll"
        >
          <ChevronsDownUpIcon class="size-3.5" />
        </Button>
      </div>
    </div>

    <div
      v-if="props.error"
      class="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2.5 text-xs leading-relaxed text-destructive"
    >
      <AlertCircleIcon class="mt-0.5 size-3.5 flex-none" />
      <span>{{ props.error }}</span>
    </div>

    <div
      v-if="!props.trace || !props.trace.rows.length"
      class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center text-xs leading-relaxed text-muted-foreground"
    >
      还没有执行过程。运行一次任务后，这里会按发生顺序显示思考、工具调用以及子
      Agent 的活动流。
    </div>

    <div
      v-else-if="!visibleRows.length"
      class="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center text-xs text-muted-foreground"
    >
      <span>当前筛选条件下没有可显示的记录</span>
      <Button
        variant="outline"
        size="sm"
        class="h-7 text-xs"
        @click="filter = 'all'"
      >
        查看全部
      </Button>
    </div>

    <div
      v-else
      ref="scrollEl"
      tabindex="-1"
      class="min-h-0 flex-1 overflow-y-auto px-3 py-3 outline-none"
    >
      <TraceNode
        v-for="row in visibleRows"
        :key="row.id"
        :row="row"
        :live="props.trace.live"
        :submitting-ids="props.submittingIds"
        @approve="(id, ok, always) => emit('approve', id, ok, always)"
      />
    </div>
  </div>
</template>
