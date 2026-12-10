<script setup>
/**
 * 运行胶囊：对话里代表"这次运行的过程"的一行摘要。
 * 点击把对应的轨迹树送到右侧执行面板——对话列不再被过程卡片撑高。
 * 样式保持安静：状态图标 + 一行点分统计文字，不做徽章堆叠。
 */
import { computed } from "vue";
import { CheckIcon, ChevronRightIcon, Loader2Icon, TriangleAlertIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";

import { fmtMs, runStats } from "../trace-format.js";

const props = defineProps({
  trace: { type: Object, required: true },
  live: { type: Boolean, default: false }, // 执行中（显示转圈）
});
const emit = defineEmits(["open"]);

const stats = computed(() => runStats(props.trace));
const running = computed(() => props.live && !props.trace.summary);
// 一行统计文字：轮数/耗时只在工作收尾后出现；异常计数非零才出现
const meta = computed(() => {
  const parts = [];
  if (stats.value.rounds != null) parts.push(`${stats.value.rounds} 轮`);
  parts.push(`${stats.value.tools} 工具`);
  if (stats.value.spawned) parts.push(`${stats.value.spawned} 子 Agent`);
  if (stats.value.failed) parts.push(`${stats.value.failed} 失败`);
  if (stats.value.rejected) parts.push(`${stats.value.rejected} 拒绝`);
  if (!running.value && stats.value.ms != null) parts.push(fmtMs(stats.value.ms));
  return parts.join(" · ");
});
</script>

<template>
  <Button
    variant="ghost"
    size="sm"
    class="h-8 max-w-full gap-1.5 text-xs text-muted-foreground"
    :title="running ? '查看执行过程（进行中）' : '查看执行过程'"
    @click="emit('open')"
  >
    <Loader2Icon v-if="running" class="spin text-foreground" />
    <TriangleAlertIcon v-else-if="stats.failed" class="text-amber-500" />
    <CheckIcon v-else class="text-emerald-600 dark:text-emerald-500" />
    <span class="min-w-0 truncate">{{ meta }}</span>
    <ChevronRightIcon class="size-3.5" />
  </Button>
</template>
