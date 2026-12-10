<script setup>
/**
 * 轨迹活动流节点：思考块 / 旁白文本 / 工具调用（含子 Agent 递归）。
 * 重构要点：显性展开箭头、旁白走 Markdown 渲染、长结果限高滚动并支持快捷复制、精准控制子 Agent 自动收放。
 */
import { computed, ref, watch } from "vue";
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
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
import { Button } from "@/components/ui/button";

import { renderMarkdown } from "../markdown.js";
import { copyText } from "../store.js";
import {
  agentLabel,
  argSummary,
  confirmPreviewHtml,
  cut,
  fmtMs,
  prettyArgs,
} from "../trace-format.js";

const props = defineProps({
  row: { type: Object, required: true },
  live: { type: Boolean, default: false },
});
const emit = defineEmits(["approve"]);

const isSpawn = computed(
  () => props.row.kind === "tool" && props.row.tool === "spawn_agent",
);
const subMeta = computed(
  () => props.row.children.filter((c) => c.kind === "tool").length,
);
const preview = computed(() =>
  confirmPreviewHtml(props.row.tool, props.row.argsText),
);

// 实时运行中展开子 Agent 过程，结束后自动收起；不干涉用户后续手动操作
watch(
  () => props.row.state,
  (state, prev) => {
    if (!props.live || !isSpawn.value) return;
    if (state === "pending") props.row.open = true;
    else if (prev === "pending") props.row.open = false;
  },
  { immediate: true },
);

const copiedField = ref("");
async function copyField(field, text) {
  const ok = await copyText(text);
  if (!ok) return;
  copiedField.value = field;
  setTimeout(() => {
    if (copiedField.value === field) copiedField.value = "";
  }, 1200);
}
</script>

<template>
  <!-- 思考节点 -->
  <Collapsible
    v-if="row.kind === 'think'"
    :open="row.open"
    @update:open="row.open = $event"
    class="my-1"
  >
    <CollapsibleTrigger
      class="group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :aria-expanded="row.open"
    >
      <ChevronRightIcon
        class="size-3.5 flex-none text-muted-foreground/70 transition-transform duration-150"
        :class="row.open ? 'rotate-90' : ''"
      />
      <span
        class="flex-none rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
      >
        思考
      </span>
      <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{
        row.text
      }}</span>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <pre
        class="mx-2 mt-1 mb-1.5 max-h-64 overflow-y-auto rounded-md border border-border/60 bg-muted/35 p-2.5 font-sans text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground"
        >{{ row.text }}</pre
      >
    </CollapsibleContent>
  </Collapsible>

  <!-- 旁白节点（支持 Markdown 排版） -->
  <div
    v-else-if="row.kind === 'text'"
    class="my-1.5 border-l-2 border-primary/25 pl-3 prose prose-sm dark:prose-invert max-w-none text-foreground/90"
    v-html="renderMarkdown(row.text)"
  ></div>

  <!-- 工具调用节点 -->
  <div v-else class="my-1">
    <button
      type="button"
      class="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :aria-expanded="!!row.open"
      @click="row.open = !row.open"
    >
      <!-- 状态图标：直接用克制色标，去除生硬圆框 -->
      <span class="flex size-4 flex-none items-center justify-center">
        <Loader2Icon
          v-if="row.state === 'pending'"
          class="size-3.5 animate-spin text-muted-foreground"
        />
        <CheckIcon
          v-else-if="row.state === 'ok'"
          class="size-3.5 text-emerald-600 dark:text-emerald-500"
        />
        <TriangleAlertIcon
          v-else-if="row.state === 'confirm'"
          class="size-3.5 text-amber-500"
        />
        <MinusIcon
          v-else-if="row.state === 'rejected'"
          class="size-3.5 text-muted-foreground"
        />
        <XIcon v-else class="size-3.5 text-destructive" />
      </span>

      <span
        class="flex-none font-mono text-[11px] font-medium text-foreground"
        >{{ row.tool }}</span
      >
      <span class="min-w-0 flex-1 truncate text-muted-foreground">{{
        argSummary(row.tool, row.argsText)
      }}</span>
      <span
        v-if="row.latencyMs != null"
        class="flex-none font-mono text-[10px] text-muted-foreground tabular-nums"
      >
        {{ fmtMs(row.latencyMs) }}
      </span>
      <ChevronRightIcon
        v-if="!isSpawn"
        class="size-3.5 flex-none text-muted-foreground/60 transition-transform duration-150"
        :class="row.open ? 'rotate-90' : ''"
      />
    </button>

    <!-- 子 Agent 分支 -->
    <div v-if="isSpawn" class="mt-1 ml-3.5 border-l border-border/80 pl-3">
      <div
        v-if="row.resultText"
        class="my-1.5 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 prose prose-sm dark:prose-invert max-w-none"
        v-html="renderMarkdown(cut(row.resultText, 4000))"
      ></div>
      <Collapsible :open="row.open" @update:open="row.open = $event">
        <CollapsibleTrigger
          class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          :aria-expanded="row.open"
        >
          <ChevronRightIcon
            class="size-3 transition-transform duration-150"
            :class="row.open ? 'rotate-90' : ''"
          />
          <span>子 Agent 过程 · {{ subMeta }} 次工具</span>
        </CollapsibleTrigger>
        <CollapsibleContent class="mt-1 pl-1">
          <TraceNode
            v-for="c in row.children"
            :key="c.id"
            :row="c"
            :live="live"
            @approve="(id, ok, always) => emit('approve', id, ok, always)"
          />
        </CollapsibleContent>
      </Collapsible>
    </div>

    <!-- 普通工具参数与结果详情 -->
    <div v-else-if="row.open" class="mx-2 mt-1 mb-2 flex flex-col gap-2">
      <div class="rounded-lg border border-border/70 bg-muted/30">
        <div
          class="flex items-center justify-between border-b border-border/50 px-2.5 py-1"
        >
          <span
            class="text-[10px] font-medium tracking-wide text-muted-foreground"
            >参数</span
          >
          <button
            type="button"
            class="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
            @click="copyField('args', prettyArgs(row.argsText))"
          >
            <CheckIcon
              v-if="copiedField === 'args'"
              class="size-2.5 text-emerald-600"
            />
            <CopyIcon v-else class="size-2.5" />
            <span>{{ copiedField === "args" ? "已复制" : "复制" }}</span>
          </button>
        </div>
        <pre
          class="max-h-56 overflow-y-auto p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
          >{{ prettyArgs(row.argsText) }}</pre
        >
      </div>

      <div
        v-if="row.resultText"
        class="rounded-lg border border-border/70 bg-muted/30"
      >
        <div
          class="flex items-center justify-between border-b border-border/50 px-2.5 py-1"
        >
          <span
            class="text-[10px] font-medium tracking-wide text-muted-foreground"
            >结果</span
          >
          <button
            type="button"
            class="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
            @click="copyField('res', row.resultText)"
          >
            <CheckIcon
              v-if="copiedField === 'res'"
              class="size-2.5 text-emerald-600"
            />
            <CopyIcon v-else class="size-2.5" />
            <span>{{ copiedField === "res" ? "已复制" : "复制" }}</span>
          </button>
        </div>
        <pre
          class="max-h-64 overflow-y-auto p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
          >{{ cut(row.resultText, 2000) }}</pre
        >
      </div>
    </div>

    <!-- 危险操作批准框 -->
    <div
      v-if="row.state === 'confirm'"
      data-confirm
      role="group"
      aria-label="危险操作等待批准"
      class="mx-1 mt-1.5 rounded-xl border border-amber-500/45 bg-amber-500/8 p-3 shadow-2xs"
    >
      <div class="mb-2 flex items-center justify-between gap-2 text-xs">
        <span class="font-medium text-foreground">
          {{ agentLabel(row.agentId)
          }}<template v-if="row.depth"> · 第 {{ row.depth }} 层</template>
        </span>
        <span
          class="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
        >
          <TriangleAlertIcon class="size-3" />
          等待批准
        </span>
      </div>

      <div
        v-if="preview"
        class="mb-2.5 rounded-lg border border-border/60 bg-background/85 p-2 text-xs"
        v-html="preview"
      ></div>
      <pre
        v-else
        class="mb-2.5 max-h-40 overflow-y-auto rounded-lg border border-border/60 bg-background/85 p-2 font-mono text-[11px] whitespace-pre-wrap break-all"
        >{{ cut(row.argsText, 400) }}</pre
      >

      <div class="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          class="h-7 px-3 text-xs"
          @click="emit('approve', row.id, true)"
        >
          批准
        </Button>
        <Button
          size="sm"
          variant="outline"
          class="h-7 px-2.5 text-xs"
          @click="emit('approve', row.id, true, row.tool)"
        >
          本会话允许
        </Button>
        <div class="flex-1"></div>
        <Button
          size="sm"
          variant="destructive"
          class="h-7 px-2.5 text-xs"
          @click="emit('approve', row.id, false)"
        >
          拒绝
        </Button>
      </div>
    </div>
  </div>
</template>
