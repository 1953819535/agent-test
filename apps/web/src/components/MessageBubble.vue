<script setup>
/**
 * 单条消息渲染：
 * - 用户消息：右侧克制主色气泡，紧随其下的 RunPill 作为进入助手回答的引导
 * - 助手消息：无外框高可读 Markdown 排版；错误消息保留轻红警示框与常驻重试入口
 */
import { ref } from "vue";
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  RefreshCwIcon,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";

import { copyText, openRunPanel, store } from "../store.js";
import { renderMarkdown } from "../markdown.js";
import RunPill from "./RunPill.vue";

const props = defineProps({
  msg: { type: Object, required: true },
});
const emit = defineEmits(["retry"]);

const copied = ref(false);
let copyTimer = null;

async function copy() {
  const ok = await copyText(props.msg.content);
  if (!ok) return;
  copied.value = true;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copied.value = false;
  }, 1400);
}
</script>

<template>
  <!-- 用户消息回合头：右侧气泡 + 左侧执行过程胶囊 -->
  <div v-if="msg.role === 'user'" class="flex flex-col gap-3">
    <div class="flex justify-end">
      <div
        class="max-w-[82%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-primary-foreground shadow-xs"
      >
        {{ msg.content }}
      </div>
    </div>
    <RunPill
      v-if="msg.trace?.rows?.length && !msg.trace.live"
      :trace="msg.trace"
      :active="store.panelOpen && store.panelTrace === msg.trace"
      class="self-start"
      @open="openRunPanel(msg.trace)"
    />
  </div>

  <!-- 助手消息：去框化自然排版（仅错误态带警示边框） -->
  <div v-else class="group flex flex-col items-start gap-1.5">
    <div
      v-if="msg.error"
      class="flex w-full max-w-[92%] items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/8 px-4 py-3 text-sm text-destructive"
    >
      <AlertCircleIcon class="mt-0.5 size-4 flex-none" />
      <div
        class="prose prose-sm dark:prose-invert max-w-none text-destructive"
        v-html="renderMarkdown(msg.content)"
      ></div>
    </div>

    <div
      v-else
      class="prose prose-sm dark:prose-invert w-full max-w-none leading-relaxed"
      v-html="renderMarkdown(msg.content)"
    ></div>

    <!-- 操作栏：错误重试常驻显形；复制在 hover / 焦点 / 触屏下显形 -->
    <div
      class="flex items-center gap-1 transition-opacity"
      :class="
        msg.error
          ? 'opacity-100'
          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-sm:opacity-100'
      "
    >
      <Button
        v-if="msg.error"
        variant="outline"
        size="sm"
        class="h-7 gap-1.5 text-xs"
        @click="emit('retry')"
      >
        <RefreshCwIcon class="size-3" />
        <span>重试</span>
      </Button>
      <Button
        v-else
        variant="ghost"
        size="sm"
        class="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
        :aria-label="copied ? '已复制' : '复制这条回答'"
        @click="copy"
      >
        <CheckIcon
          v-if="copied"
          class="size-3.5 text-emerald-600 dark:text-emerald-500"
        />
        <CopyIcon v-else class="size-3.5" />
        <span>{{ copied ? "已复制" : "复制" }}</span>
      </Button>
    </div>
  </div>
</template>
