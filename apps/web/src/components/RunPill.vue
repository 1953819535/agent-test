<script setup>
/**
 * 运行胶囊：对话里代表"这次运行的过程"的一行摘要。
 * 点击把对应的轨迹树送到右侧执行面板——对话列不再被过程卡片撑高。
 */
import { computed } from "vue";
import Tag from "primevue/tag";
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
    <Tag
      v-if="stats.rounds != null"
      :value="`${stats.rounds} 轮 · ${stats.tools} 工具`"
      severity="secondary"
    />
    <Tag v-else :value="`${stats.tools} 工具`" severity="secondary" />
    <Tag v-if="stats.spawned" :value="`${stats.spawned} 子 Agent`" severity="info" />
    <Tag v-if="stats.failed" :value="`${stats.failed} 失败`" severity="danger" />
    <Tag v-if="stats.rejected" :value="`${stats.rejected} 拒绝`" severity="warn" />
    <Tag v-if="!running && stats.ms != null" :value="fmtMs(stats.ms)" severity="secondary" />
    <span class="run-arrow">查看 ▸</span>
  </button>
</template>
