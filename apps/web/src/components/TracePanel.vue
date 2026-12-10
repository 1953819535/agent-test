<script setup>
/**
 * 右侧"执行过程"面板：固定的头部（摘要 + 状态 + 关闭）+ 可独立滚动的任务树。
 * 对话列只保留运行胶囊，过程详情都在这里——不再和回答抢同一列空间。
 */
import { computed } from "vue";
import { Loader2Icon, XIcon } from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import TraceNode from "./TraceNode.vue";
import { fmtMs, runStats } from "../trace-format.js";

const props = defineProps({
  trace: { type: Object, default: null }, // { rows, index, summary, live }
  status: { type: String, default: "" }, // 执行中状态文案（历史轨迹为空）
  error: { type: String, default: "" },
  title: { type: String, default: "执行过程" },
});
const emit = defineEmits(["approve", "close"]);

const stats = computed(() => (props.trace ? runStats(props.trace) : null));
// summary 事件到达 = 本次运行已收尾，不再显示"进行中"
const running = computed(() => !!props.trace?.live && !!props.status && !props.trace.summary);
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex flex-none flex-wrap items-center gap-1.5 border-b px-3 py-2.5">
      <span class="text-sm font-medium">{{ title }}</span>
      <template v-if="stats">
        <Badge v-if="stats.rounds != null" variant="secondary" class="font-mono text-[10px]">{{ stats.rounds }} 轮</Badge>
        <Badge variant="secondary" class="font-mono text-[10px]">{{ stats.tools }} 次工具</Badge>
        <Badge v-if="stats.spawned" variant="outline" class="font-mono text-[10px]">{{ stats.spawned }} 个子 Agent</Badge>
        <Badge v-if="stats.failed" variant="destructive" class="font-mono text-[10px]">{{ stats.failed }} 失败</Badge>
        <Badge v-if="stats.rejected" variant="outline" class="font-mono text-[10px]">{{ stats.rejected }} 拒绝</Badge>
        <span v-if="stats.ms != null" class="font-mono text-[11px] text-muted-foreground">{{ fmtMs(stats.ms) }}</span>
      </template>

      <div class="flex-1"></div>

      <span v-if="error" class="text-destructive text-xs font-medium">失败</span>
      <span v-else-if="running" class="flex items-center gap-1.5 text-muted-foreground text-xs">
        <Loader2Icon class="spin size-3.5" />{{ status }}
      </span>
      <Button variant="ghost" size="icon" class="size-7" title="收起执行过程" @click="emit('close')">
        <XIcon />
      </Button>
    </div>

    <div v-if="error" class="mx-3 mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive text-xs leading-relaxed">
      {{ error }}
    </div>
    <div v-if="!trace || !trace.rows.length" class="flex-1 px-4 py-10 text-center text-muted-foreground text-xs leading-relaxed">
      还没有执行过程。运行一次任务后，这里会按发生顺序显示思考与工具调用，以及子 Agent 的过程。
    </div>
    <div v-else class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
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
