<script setup>
/**
 * 轨迹活动流的一个节点：思考块 / 旁白正文 / 工具调用（spawn_agent 下再挂子 agent 的活动流）。
 * 组件按文件名自引用实现递归——子 agent 的层级有多深都能渲染。
 *
 * 对齐 ZCode：过程不按轮次分组，全部按发生顺序平铺成活动流；
 * 每行"一句话说清"（状态/名称/参数摘要/耗时），点开看参数与结果。
 */
import { computed } from "vue";
import Button from "primevue/button";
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
const glyph = computed(
  () => ({ ok: "✓", error: "✕", confirm: "!", rejected: "–" })[props.row.state] ?? "",
);
</script>

<template>
  <!-- 思考：一行预览，点开看全文 -->
  <details
    v-if="row.kind === 'think'"
    class="think"
    :open="row.open"
    @toggle="row.open = $event.target.open"
  >
    <summary>
      <span class="th-label">思考</span>
      <span class="th-preview">{{ row.text }}</span>
    </summary>
    <pre class="think-text">{{ row.text }}</pre>
  </details>

  <!-- 旁白：模型边干活边写的正文，直接平铺展示（ZCode 活动流里的文本块） -->
  <div v-else-if="row.kind === 'text'" class="narrate">{{ row.text }}</div>

  <!-- 工具调用：一行说清"什么工具、对什么、结果如何、多久" -->
  <div v-else class="tool" :class="row.state">
    <button type="button" class="tool-head" @click="row.open = !row.open">
      <span class="t-state" :class="row.state">
        <span v-if="row.state === 'pending'" class="spinner"></span>
        <template v-else>{{ glyph }}</template>
      </span>
      <span class="t-name">{{ row.tool }}</span>
      <span class="t-arg">{{ argSummary(row.tool, row.argsText) }}</span>
      <span class="t-ms">{{ row.latencyMs != null ? fmtMs(row.latencyMs) : "" }}</span>
    </button>

    <!-- 子 agent：结论是它的产出，常驻展示；过程默认折叠（执行中展开） -->
    <div v-if="isSpawn" class="sub">
      <div
        v-if="row.resultText"
        class="conclusion"
        v-html="renderMarkdown(cut(row.resultText, 4000))"
      ></div>
      <details v-if="row.children.length" class="sub-proc" :open="live && row.state === 'pending'">
        <summary>过程 · {{ subMeta }} 次工具</summary>
        <div class="rows">
          <TraceNode
            v-for="c in row.children"
            :key="c.id"
            :row="c"
            :live="live"
            @approve="(id, ok, always) => emit('approve', id, ok, always)"
          />
        </div>
      </details>
    </div>

    <!-- 普通工具：点开看参数与结果（参数不再被结果覆盖） -->
    <div v-else-if="row.open" class="tool-body">
      <div class="kv">
        <span class="kv-label">参数</span>
        <pre>{{ prettyArgs(row.argsText) }}</pre>
      </div>
      <div v-if="row.resultText" class="kv">
        <span class="kv-label">结果</span>
        <pre>{{ cut(row.resultText, 2000) }}</pre>
      </div>
    </div>

    <!-- 批准框：先说清是谁发起的、批的是什么 -->
    <div v-if="row.state === 'confirm'" class="confirm">
      <div class="confirm-head">
        <span class="who" :class="{ root: !row.depth }">
          {{ agentLabel(row.agentId)
          }}<template v-if="row.depth"> · 第 {{ row.depth }} 层</template>
        </span>
        <span class="confirm-tip">需要你的批准</span>
      </div>
      <div v-if="preview" class="pv" v-html="preview"></div>
      <pre v-else class="pv-raw">{{ cut(row.argsText, 400) }}</pre>
      <div class="confirm-btns">
        <Button
          label="批准"
          icon="pi pi-check"
          severity="success"
          size="small"
          @click="emit('approve', row.id, true)"
        />
        <Button
          label="拒绝"
          icon="pi pi-times"
          severity="danger"
          size="small"
          @click="emit('approve', row.id, false)"
        />
        <Button
          :label="`本会话允许（${row.tool}）`"
          size="small"
          outlined
          @click="emit('approve', row.id, true, row.tool)"
        />
      </div>
    </div>
  </div>
</template>
