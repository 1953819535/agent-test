<script setup>
/**
 * 单条消息气泡：user 纯文本 / assistant markdown（错误态显示重试）。
 * 用户消息下方的"运行胶囊"指向它的执行过程（执行中的由 ChatPanel 渲染）。
 */
import { ref } from "vue";
import { renderMarkdown } from "../markdown.js";
import { copyText, openRunPanel } from "../store.js";
import RunPill from "./RunPill.vue";

const props = defineProps({
  msg: { type: Object, required: true }, // { role, content, error?, trace? }
});
const emit = defineEmits(["retry"]);

const copied = ref(false);
async function copy() {
  // 复制渲染前的原始 markdown 文本
  const ok = await copyText(props.msg.content);
  copied.value = ok;
  setTimeout(() => (copied.value = false), 1200);
}
</script>

<template>
  <div class="bubble" :class="msg.role === 'user' ? 'user' : 'assistant'">
    <span v-if="msg.role === 'user'">{{ msg.content }}</span>
    <template v-else>
      <div :class="{ 'error-text': msg.error }" v-html="renderMarkdown(msg.content)"></div>
      <div class="bubble-actions">
        <button v-if="msg.error" type="button" class="bubble-btn" @click="emit('retry')">
          ↻ 重试
        </button>
        <button v-else type="button" class="bubble-btn" @click="copy">
          {{ copied ? "已复制" : "复制" }}
        </button>
      </div>
    </template>
  </div>
  <!-- 用户消息对应的执行过程：一行"运行胶囊"，点击在右侧面板查看（执行中的由 ChatPanel 渲染） -->
  <RunPill
    v-if="msg.role === 'user' && msg.trace?.rows?.length && !msg.trace.live"
    :trace="msg.trace"
    @open="openRunPanel(msg.trace)"
  />
</template>
