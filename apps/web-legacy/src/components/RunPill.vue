<script setup>
/**
 * 运行胶囊：对话里代表"这次运行的过程"的一行摘要。
 * 点击把对应的轨迹树送到右侧执行面板——对话列不再被过程卡片撑高。
 */
import { computed } from "vue";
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
  <button class="run-pill" type="button" @click="emit('open')">
    <span class="run-icon" :class="{ bad: stats.failed && !running }">
      <span v-if="running" class="spinner"></span>
      <template v-else>{{ stats.failed ? "!" : "✓" }}</template>
    </span>
    <span class="run-label">执行过程</span>
    <span v-if="stats.rounds != null" class="run-meta">{{ stats.rounds }} 轮 · {{ stats.tools }} 工具</span>
    <span v-else class="run-meta">{{ stats.tools }} 工具</span>
    <span v-if="stats.spawned" class="run-meta spawn">{{ stats.spawned }} 子 Agent</span>
    <span v-if="stats.failed" class="run-meta bad">{{ stats.failed }} 失败</span>
    <span v-if="stats.rejected" class="run-meta">{{ stats.rejected }} 拒绝</span>
    <span v-if="!running && stats.ms != null" class="run-meta">{{ fmtMs(stats.ms) }}</span>
    <span class="run-arrow">查看 ▸</span>
  </button>
</template>
