<!-- src/components/trace/TraceNode.vue -->
<script setup>
import { computed, watch } from "vue";
import {
  CheckIcon,
  ChevronRightIcon,
  Loader2Icon,
  MinusIcon,
  TriangleAlertIcon,
  XIcon,
} from "@lucide/vue";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

import CopyButton from "@/components/common/CopyButton.vue";
import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import TraceConfirmCard from "./TraceConfirmCard.vue";
import {
  hasPendingConfirmInRow,
  useTraceUi,
} from "@/composables/useTraceUi.js";
import { argSummary, cut, fmtMs, prettyArgs } from "@/trace-format.js";

const props = defineProps({
  row: { type: Object, required: true },
  live: { type: Boolean, default: false },
  submittingIds: { type: Object, default: null },
});

const emit = defineEmits(["approve"]);

const { filter, isNodeOpen, setNodeOpen, toggleNode, filterRows } =
  useTraceUi();

const open = computed(() => isNodeOpen(props.row));
const isSpawn = computed(
  () => props.row.kind === "tool" && props.row.tool === "spawn_agent",
);
const totalSubTools = computed(
  () => (props.row.children ?? []).filter((c) => c.kind === "tool").length,
);
const visibleChildren = computed(() => filterRows(props.row.children ?? []));
const hasChildConfirm = computed(() =>
  (props.row.children ?? []).some((c) => hasPendingConfirmInRow(c)),
);

// 实时运行展开子 Agent，结束且无待批项后自动收起；绝不直接修改 props.row
watch(
  () => props.row.state,
  (state, prev) => {
    if (!props.live || !isSpawn.value) return;
    if (state === "pending") {
      setNodeOpen(props.row, true);
    } else if (prev === "pending" && !hasChildConfirm.value) {
      setNodeOpen(props.row, false);
    }
  },
  { immediate: true },
);

// 若折叠的子 Agent 内部出现等待批准操作，强制自动展开避免审批框被吞
watch(
  hasChildConfirm,
  (has) => {
    if (has && isSpawn.value) setNodeOpen(props.row, true);
  },
  { immediate: true },
);
</script>

<template>
  <!-- 思考节点 -->
  <Collapsible
    v-if="props.row.kind === 'think'"
    :open="open"
    class="my-1"
    @update:open="setNodeOpen(props.row, $event)"
  >
    <CollapsibleTrigger
      class="group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :aria-expanded="open"
    >
      <ChevronRightIcon
        class="size-3.5 flex-none text-muted-foreground/70 transition-transform duration-150"
        :class="open ? 'rotate-90' : ''"
      />
      <span
        class="flex-none rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
      >
        思考
      </span>
      <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {{ props.row.text }}
      </span>
    </CollapsibleTrigger>

    <CollapsibleContent>
      <pre
        class="mx-2 mt-1 mb-1.5 max-h-64 overflow-y-auto rounded-md border border-border/60 bg-muted/35 p-2.5 font-sans text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground"
        >{{ props.row.text }}</pre
      >
    </CollapsibleContent>
  </Collapsible>

  <!-- 旁白节点（复用 MarkdownRenderer，代码块复制按钮可用） -->
  <div
    v-else-if="props.row.kind === 'text'"
    class="my-1.5 border-l-2 border-primary/25 pl-3 text-foreground/90"
  >
    <MarkdownRenderer :content="props.row.text" />
  </div>

  <!-- 工具调用节点 -->
  <div v-else class="my-1">
    <button
      type="button"
      class="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :aria-expanded="open"
      @click="toggleNode(props.row)"
    >
      <span class="flex size-4 flex-none items-center justify-center">
        <Loader2Icon
          v-if="props.row.state === 'pending'"
          class="size-3.5 animate-spin text-muted-foreground"
        />
        <CheckIcon
          v-else-if="props.row.state === 'ok'"
          class="size-3.5 text-emerald-600 dark:text-emerald-500"
        />
        <TriangleAlertIcon
          v-else-if="props.row.state === 'confirm'"
          class="size-3.5 text-amber-500"
        />
        <MinusIcon
          v-else-if="props.row.state === 'rejected'"
          class="size-3.5 text-muted-foreground"
        />
        <XIcon v-else class="size-3.5 text-destructive" />
      </span>

      <span class="flex-none font-mono text-[11px] font-medium text-foreground">
        {{ props.row.tool }}
      </span>
      <span class="min-w-0 flex-1 truncate text-muted-foreground">
        {{ argSummary(props.row.tool, props.row.argsText) }}
      </span>
      <span
        v-if="props.row.latencyMs != null"
        class="flex-none font-mono text-[10px] text-muted-foreground tabular-nums"
      >
        {{ fmtMs(props.row.latencyMs) }}
      </span>
      <ChevronRightIcon
        v-if="!isSpawn"
        class="size-3.5 flex-none text-muted-foreground/60 transition-transform duration-150"
        :class="open ? 'rotate-90' : ''"
      />
    </button>

    <!-- 子 Agent 分支 -->
    <div v-if="isSpawn" class="mt-1 ml-3.5 border-l border-border/80 pl-3">
      <div
        v-if="props.row.resultText"
        class="my-1.5 rounded-lg border border-border/60 bg-muted/25 px-3 py-2"
      >
        <MarkdownRenderer :content="cut(props.row.resultText, 4000)" />
      </div>

      <Collapsible :open="open" @update:open="setNodeOpen(props.row, $event)">
        <CollapsibleTrigger
          class="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          :aria-expanded="open"
        >
          <ChevronRightIcon
            class="size-3 transition-transform duration-150"
            :class="open ? 'rotate-90' : ''"
          />
          <span>
            子 Agent 过程 ·
            <template v-if="filter === 'all'">
              {{ totalSubTools }} 次工具
            </template>
            <template v-else>
              显示 {{ visibleChildren.length }} 项（共
              {{ totalSubTools }} 次工具）
            </template>
          </span>
          <span
            v-if="hasChildConfirm && !open"
            class="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-medium text-amber-700 dark:text-amber-400"
          >
            待批准
          </span>
        </CollapsibleTrigger>

        <CollapsibleContent class="mt-1 pl-1">
          <TraceNode
            v-for="c in visibleChildren"
            :key="c.id"
            :row="c"
            :live="props.live"
            :submitting-ids="props.submittingIds"
            @approve="(id, ok, always) => emit('approve', id, ok, always)"
          />
        </CollapsibleContent>
      </Collapsible>
    </div>

    <!-- 普通工具参数与结果详情 -->
    <div v-else-if="open" class="mx-2 mt-1 mb-2 flex flex-col gap-2">
      <div class="rounded-lg border border-border/70 bg-muted/30">
        <div
          class="flex items-center justify-between border-b border-border/50 px-2.5 py-1"
        >
          <span
            class="text-[10px] font-medium tracking-wide text-muted-foreground"
          >
            参数
          </span>
          <CopyButton
            :text="prettyArgs(props.row.argsText)"
            class="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
          />
        </div>
        <pre
          class="max-h-56 overflow-y-auto p-2.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap"
          >{{ prettyArgs(props.row.argsText) }}</pre
        >
      </div>

      <div
        v-if="props.row.resultText"
        class="rounded-lg border border-border/70 bg-muted/30"
      >
        <div
          class="flex items-center justify-between border-b border-border/50 px-2.5 py-1"
        >
          <span
            class="text-[10px] font-medium tracking-wide text-muted-foreground"
          >
            结果
          </span>
          <CopyButton
            :text="props.row.resultText"
            class="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
          />
        </div>
        <pre
          class="max-h-64 overflow-y-auto p-2.5 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap"
          >{{ cut(props.row.resultText, 2000) }}</pre
        >
      </div>
    </div>

    <!-- 危险操作批准卡 -->
    <TraceConfirmCard
      v-if="props.row.state === 'confirm'"
      :row="props.row"
      :submitting="Boolean(props.submittingIds?.has?.(props.row.id))"
      @approve="(id, ok, always) => emit('approve', id, ok, always)"
    />
  </div>
</template>
