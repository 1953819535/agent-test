<script setup>
/**
 * 右侧"执行过程"面板：固定的头部（摘要 + 状态 + 关闭）+ 可独立滚动的活动流。
 * 对话列只保留运行胶囊，过程详情都在这里——不再和回答抢同一列空间。
 */
import { computed } from "vue";
import Button from "primevue/button";
import Tag from "primevue/tag";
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
  <div class="trace">
    <div class="trace-head">
      <span class="trace-title">{{ title }}</span>
      <span v-if="stats" class="chips">
        <Tag v-if="stats.rounds != null" :value="`${stats.rounds} 轮`" severity="secondary" />
        <Tag :value="`${stats.tools} 次工具`" severity="secondary" />
        <Tag v-if="stats.spawned" :value="`${stats.spawned} 个子 Agent`" severity="info" />
        <Tag v-if="stats.failed" :value="`${stats.failed} 失败`" severity="danger" />
        <Tag v-if="stats.rejected" :value="`${stats.rejected} 拒绝`" severity="warn" />
        <Tag v-if="stats.ms != null" :value="fmtMs(stats.ms)" severity="secondary" />
      </span>
      <span v-if="error" class="trace-status err">失败</span>
      <span v-else-if="running" class="trace-status">
        <span class="spinner"></span>{{ status }}
      </span>
      <Button
        icon="pi pi-times"
        severity="secondary"
        text
        rounded
        v-tooltip.left="'收起执行过程'"
        @click="emit('close')"
      />
    </div>
    <div v-if="error" class="trace-error">{{ error }}</div>
    <div v-if="!trace || !trace.rows.length" class="trace-empty">
      还没有执行过程。运行一次任务后，这里会按发生顺序显示思考与工具调用，以及子 Agent 的过程。
    </div>
    <div v-else class="trace-rows">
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
