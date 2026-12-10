<script setup>
/**
 * 轨迹活动流的一个节点：思考块 / 旁白文本 / 工具调用（spawn_agent 工具下再挂子 agent 的活动流）。
 * 组件按文件名自引用实现递归——子 agent 的层级有多深都能渲染。
 *
 * 对齐 ZCode：过程不按轮次分组，全部按发生顺序平铺成活动流；
 * 每行"一句话说清"（状态/名称/参数摘要/耗时），点开看参数与结果，
 * 默认只折叠正文（行头常驻可见），没有"当前轮自动收起"的逻辑。
 */
import { computed, watchEffect } from "vue";
import { CheckIcon, Loader2Icon, MinusIcon, TriangleAlertIcon, XIcon } from "@lucide/vue";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";

import { renderMarkdown } from "../markdown.js";
import { agentLabel, argSummary, confirmPreviewHtml, cut, fmtMs, prettyArgs } from "../trace-format.js";

const props = defineProps({
  row: { type: Object, required: true },
  live: { type: Boolean, default: false }, // 实时流里子 agent 过程默认展开
});
const emit = defineEmits(["approve"]);

const isSpawn = computed(() => props.row.kind === "tool" && props.row.tool === "spawn_agent");

/** 子 agent 节点的摘要：它自己调了几次工具 */
const subMeta = computed(() => props.row.children.filter((c) => c.kind === "tool").length);

const preview = computed(() => confirmPreviewHtml(props.row.tool, props.row.argsText));

// 子 agent 过程默认展开（实时且未出结果）；结果到达后收起。
// row.open 是用户手动开关的记录——watchEffect 只在 live/state 变化时执行，
// 用户手动折叠不会被它立即顶回去。
watchEffect(() => {
  if (props.live && props.row.state === "pending" && isSpawn.value) props.row.open = true;
});
</script>

<template>
  <!-- 思考：一行预览，点开看全文 -->
  <Collapsible v-if="row.kind === 'think'" :open="row.open" @update:open="row.open = $event" class="my-1">
    <CollapsibleTrigger
      class="group flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :aria-expanded="row.open"
    >
      <span class="flex-none rounded-sm bg-muted px-1.5 py-0.5 text-muted-foreground text-[10px] font-medium">思考</span>
      <span class="min-w-0 flex-1 truncate text-muted-foreground text-xs">{{ row.text }}</span>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <pre class="mx-1.5 mt-1 border-l-2 border-border pl-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">{{ row.text }}</pre>
    </CollapsibleContent>
  </Collapsible>

  <!-- 旁白：模型边干活边写的正文，直接平铺展示（ZCode 活动流里的文本块） -->
  <div v-else-if="row.kind === 'text'" class="my-1 border-l-2 border-primary/30 pl-3 text-sm leading-relaxed">{{ row.text }}</div>

  <!-- 工具调用：一行说清"什么工具、对什么、结果如何、多久"。无边框盒——hover 才上底色，靠留白分层 -->
  <div v-else class="my-1">
    <button
      type="button"
      class="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :aria-expanded="!!row.open"
      @click="row.open = !row.open"
    >
      <span class="grid size-4 flex-none place-content-center rounded-full border">
        <Loader2Icon v-if="row.state === 'pending'" class="spin size-3 text-muted-foreground" />
        <CheckIcon v-else-if="row.state === 'ok'" class="size-3 text-emerald-600 dark:text-emerald-500" />
        <TriangleAlertIcon v-else-if="row.state === 'confirm'" class="size-3 text-amber-500" />
        <MinusIcon v-else-if="row.state === 'rejected'" class="size-3 text-muted-foreground" />
        <XIcon v-else class="size-3 text-red-500" />
      </span>
      <span class="flex-none font-mono text-[11px] font-medium">{{ row.tool }}</span>
      <span class="min-w-0 flex-1 truncate text-muted-foreground">{{ argSummary(row.tool, row.argsText) }}</span>
      <span class="flex-none font-mono text-[10px] text-muted-foreground">{{ row.latencyMs != null ? fmtMs(row.latencyMs) : "" }}</span>
    </button>

    <!-- 子 agent：结论是它的产出，常驻展示；过程默认折叠（执行中展开） -->
    <div v-if="isSpawn" class="mt-1 ml-6 border-l-2 border-border pl-3">
      <div
        v-if="row.resultText"
        class="my-1 prose prose-sm dark:prose-invert max-w-none"
        v-html="renderMarkdown(cut(row.resultText, 4000))"
      ></div>
      <Collapsible :open="row.open" @update:open="row.open = $event">
        <CollapsibleTrigger
          class="rounded-md px-1.5 py-0.5 text-muted-foreground text-[11px] hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          :aria-expanded="row.open"
        >
          过程 · {{ subMeta }} 次工具
        </CollapsibleTrigger>
        <CollapsibleContent class="mt-1 ml-2 pl-2">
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

    <!-- 普通工具：点开看参数与结果（参数不再被结果覆盖） -->
    <div v-else-if="row.open" class="mx-2 mt-1 mb-1 flex flex-col gap-1.5">
      <div>
        <div class="text-muted-foreground text-[10px] font-medium">参数</div>
        <pre class="mt-0.5 rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">{{ prettyArgs(row.argsText) }}</pre>
      </div>
      <div v-if="row.resultText">
        <div class="text-muted-foreground text-[10px] font-medium">结果</div>
        <pre class="mt-0.5 rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">{{ cut(row.resultText, 2000) }}</pre>
      </div>
    </div>

    <!-- 批准框：先说清是谁发起的、批的是什么。
         data-confirm 是面板自动滚动的定位锚点（新的批准请求要把框滚进视野） -->
    <div
      v-if="row.state === 'confirm'"
      data-confirm
      role="group"
      aria-label="危险操作等待批准"
      class="mx-1 mt-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5"
    >
      <div class="mb-1.5 flex items-center gap-2 text-xs">
        <span class="font-medium" :class="row.depth ? 'text-muted-foreground' : ''">
          {{ agentLabel(row.agentId) }}<template v-if="row.depth"> · 第 {{ row.depth }} 层</template>
        </span>
        <span class="text-amber-600 dark:text-amber-400 font-medium">需要你的批准</span>
      </div>
      <div v-if="preview" class="mb-2" v-html="preview"></div>
      <pre v-else class="mb-2 rounded-md bg-background/80 p-2 font-mono text-[11px] whitespace-pre-wrap break-all">{{ cut(row.argsText, 400) }}</pre>
      <div class="flex flex-wrap gap-2">
        <Button size="sm" @click="emit('approve', row.id, true)">批准</Button>
        <Button size="sm" variant="destructive" @click="emit('approve', row.id, false)">拒绝</Button>
        <Button size="sm" variant="outline" @click="emit('approve', row.id, true, row.tool)">本会话允许</Button>
      </div>
    </div>
  </div>
</template>
