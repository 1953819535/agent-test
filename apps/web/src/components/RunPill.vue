<script setup>
/**
 * 运行胶囊：对话里代表"这次运行的过程"的一行摘要。
 * 点击把对应的轨迹树送到右侧执行面板——对话列不再被过程卡片撑高。
 */
import { computed } from "vue";
import { ChevronRightIcon, Loader2Icon, TriangleAlertIcon } from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { fmtMs, runStats } from "../trace-format.js";

const props = defineProps({
  trace: { type: Object, required: true },
  live: { type: Boolean, default: false }, // 执行中（显示转圈与"进行中"）
});
const emit = defineEmits(["open"]);

const stats = computed(() => runStats(props.trace));
const running = computed(() => props.live && !props.trace.summary);
</script>

<template>
  <Button variant="outline" size="sm" class="h-8 gap-1.5 text-xs" @click="emit('open')">
    <Loader2Icon v-if="running" class="spin" />
    <TriangleAlertIcon v-else-if="stats.failed" class="text-amber-500" />
    <template v-else>✓</template>
    <span class="font-medium">执行过程</span>
    <Badge v-if="stats.rounds != null" variant="secondary" class="px-1.5 font-mono text-[10px]">{{ stats.rounds }} 轮</Badge>
    <Badge variant="secondary" class="px-1.5 font-mono text-[10px]">{{ stats.tools }} 工具</Badge>
    <Badge v-if="stats.spawned" variant="secondary" class="px-1.5 font-mono text-[10px]">{{ stats.spawned }} 子 Agent</Badge>
    <Badge v-if="stats.failed" variant="destructive" class="px-1.5 font-mono text-[10px]">{{ stats.failed }} 失败</Badge>
    <Badge v-if="stats.rejected" variant="outline" class="px-1.5 font-mono text-[10px]">{{ stats.rejected }} 拒绝</Badge>
    <span v-if="!running && stats.ms != null" class="font-mono text-muted-foreground">{{ fmtMs(stats.ms) }}</span>
    <ChevronRightIcon class="text-muted-foreground" />
  </Button>
</template>
