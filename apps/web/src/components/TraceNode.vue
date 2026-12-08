<script setup>
/**
 * 轨迹树的一个节点：轮次分组 / 思考 / 工具调用（spawn_agent 工具下再挂子 agent 的过程）。
 * 组件按文件名自引用实现递归——子 agent 的层级有多深都能渲染。
 *
 * 信息层级（由外到内）：轮次 → 工具（一行：状态/名称/参数摘要/耗时）→ 点开看参数与结果。
 * 默认只展开"当前"的东西：轮次默认折叠（实时流里当前轮展开），子 agent 只给结论、过程折叠。
 */
import { computed } from "vue";
import { renderMarkdown } from "../markdown.js";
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
  live: { type: Boolean, default: false }, // 实时流里当前轮/子 agent 过程默认展开
});
const emit = defineEmits(["approve"]);

const isSpawn = computed(() => props.row.kind === "tool" && props.row.tool === "spawn_agent");

/** 轮次行的摘要：几个工具、多久、有没有失败 */
const roundMeta = computed(() => {
  const tools = props.row.children.filter((c) => c.kind === "tool");
  return {
    tools: tools.length,
    failed: tools.filter((c) => c.state === "error").length,
    ms: tools.reduce((n, c) => n + (Number(c.latencyMs) || 0), 0),
  };
});

/** 子 agent 节点的摘要：它自己跑了几轮、调了几次工具 */
const subMeta = computed(() => {
  const rounds = props.row.children.filter((c) => c.kind === "round");
  const tools = props.row.children
    .flatMap((c) => (c.kind === "round" ? c.children : [c]))
    .filter((c) => c.kind === "tool");
  return { rounds: rounds.length, tools: tools.length };
});

const preview = computed(() => confirmPreviewHtml(props.row.tool, props.row.argsText));
const glyph = computed(
  () => ({ ok: "✓", error: "✕", confirm: "!", rejected: "–" })[props.row.state] ?? "",
);
// 批准请求等用户操作期间不能折叠掉：折叠了按钮就看不见了
const keepOpen = computed(() =>
  props.row.children.some((c) => c.kind === "tool" && c.state === "confirm"),
);

/**
 * 轮次折叠状态回写。批准等待期间禁止折叠：只靠 :open 表达式挡不住用户手动点折叠
 * （Vue 不会重写未变化的绑定），按钮被藏起来 = 任务静默等 120s 超时被拒。
 */
function onRoundToggle(e) {
  const open = e.target.open;
  if (!open && keepOpen.value) {
    e.target.open = true;
    return;
  }
  props.row.open = open;
}

/** 批准等待期间直接拦掉 summary 的折叠点击（仅靠 toggle 回写会有一帧原生折叠的闪烁） */
function onRoundSummaryClick(e) {
  if (keepOpen.value) e.preventDefault();
}
</script>

<template>
  <!-- 轮次：可折叠分组，摘要给"这一轮干了多少活" -->
  <details
    v-if="row.kind === 'round'"
    class="round"
    :open="row.open || keepOpen"
    @toggle="onRoundToggle"
  >
    <summary class="round-head" @click="onRoundSummaryClick">
      <span class="r-no">第 {{ row.round }} 轮</span>
      <span class="r-meta">
        <template v-if="roundMeta.tools">{{ roundMeta.tools }} 个工具</template>
        <template v-if="roundMeta.failed">
          · <b class="bad">{{ roundMeta.failed }} 失败</b>
        </template>
        <template v-if="roundMeta.ms"> · {{ fmtMs(roundMeta.ms) }}</template>
      </span>
    </summary>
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

  <!-- 思考：一行预览，点开看全文 -->
  <details
    v-else-if="row.kind === 'think'"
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
      <details
        v-if="row.children.length"
        class="sub-proc"
        :open="live && row.state === 'pending'"
      >
        <summary>过程 · {{ subMeta.rounds }} 轮 · {{ subMeta.tools }} 次工具</summary>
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
        <button class="btn-ok" type="button" @click="emit('approve', row.id, true)">批准</button>
        <button class="btn-no" type="button" @click="emit('approve', row.id, false)">拒绝</button>
        <button class="btn-allow" type="button" @click="emit('approve', row.id, true, row.tool)">
          本会话允许
        </button>
      </div>
    </div>
  </div>
</template>
