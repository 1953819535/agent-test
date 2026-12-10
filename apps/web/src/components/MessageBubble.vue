<script setup>
/**
 * 单条消息气泡：用户右对齐主色气泡；助手左对齐浅底气泡（markdown 渲染）。
 * 助手错误气泡带"重试"，正常气泡带"复制"；用户消息的过程轨迹交给 RunPill。
 */
import { ref } from "vue";
import { CopyIcon, RefreshCwIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";

import { copyText, openRunPanel } from "../store.js";
import { renderMarkdown } from "../markdown.js";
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
  <div class="flex flex-col gap-1" :class="msg.role === 'user' ? 'items-end' : 'items-start'">
    <div
      v-if="msg.role === 'user'"
      class="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm leading-relaxed text-primary-foreground"
    >{{ msg.content }}</div>
    <div
      v-else
      class="w-fit max-w-[92%] rounded-2xl rounded-bl-md border bg-muted/40 px-4 py-3 prose prose-sm dark:prose-invert max-w-none"
      :class="{ 'border-destructive/40 bg-destructive/10 text-destructive': msg.error }"
      v-html="renderMarkdown(msg.content)"
    ></div>
    <div v-if="msg.role !== 'user'" class="flex gap-1 opacity-0 transition-opacity hover:opacity-100 focus-within:opacity-100">
      <Button v-if="msg.error" variant="ghost" size="sm" class="h-7 text-xs" @click="emit('retry')">
        <RefreshCwIcon /> 重试
      </Button>
      <Button v-else variant="ghost" size="sm" class="h-7 text-xs" @click="copy">
        <CopyIcon /> {{ copied ? "已复制" : "复制" }}
      </Button>
    </div>
  </div>
  <!-- 用户消息对应的执行过程：一行"运行胶囊"，点击在右侧面板查看（执行中的由 ChatPanel 渲染） -->
  <RunPill
    v-if="msg.role === 'user' && msg.trace?.rows?.length && !msg.trace.live"
    :trace="msg.trace"
    class="self-start"
    @open="openRunPanel(msg.trace)"
  />
</template>
