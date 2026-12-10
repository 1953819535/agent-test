<script setup>
/**
 * 对话主列：空状态引导 + 消息流 + 实时运行胶囊与流式回答 + 自适应多行输入区。
 */
import { computed, nextTick, ref, watch } from "vue";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Loader2Icon,
  SparklesIcon,
  SquareIcon,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import {
  copyText,
  openRunPanel,
  retryLast,
  sendMessage,
  stopRun,
  store,
} from "../store.js";
import { renderMarkdown } from "../markdown.js";
import MessageBubble from "./MessageBubble.vue";
import RunPill from "./RunPill.vue";

const input = ref("");
const listEl = ref(null);
const inputEl = ref(null);

const SUGGESTIONS = [
  "创建 hello.txt",
  "分析今天的运行日志",
  "搜索 safePath 的用例",
  "抓取 GitHub API",
];

const HINTS = {
  readonly: "只读模式 · 写文件与执行命令已禁用",
  confirm: "Enter 发送 · Shift+Enter 换行",
  auto: "自动模式 · 危险操作将直接执行",
};

const hint = computed(() =>
  store.pending
    ? "执行中… 点击停止按钮将在本轮边界取消"
    : (HINTS[store.mode] ?? HINTS.confirm),
);

function getTextareaEl() {
  const target = inputEl.value;
  if (!target) return null;
  return target instanceof HTMLTextAreaElement ? target : (target.$el ?? null);
}

function focusInput() {
  nextTick(() => getTextareaEl()?.focus());
}

// —— 输入框自适应高度（最高 176px） ——
function syncTextareaHeight() {
  nextTick(() => {
    const el = getTextareaEl();
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  });
}
watch(input, syncTextareaHeight);

// —— 智能滚动跟随 ——
const FOLLOW_THRESHOLD = 80;
const atBottom = ref(true);

function onScroll() {
  const el = listEl.value;
  if (!el) return;
  atBottom.value =
    el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD;
}

function scrollToBottom(smooth = false) {
  nextTick(() => {
    const el = listEl.value;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    atBottom.value = true;
  });
}

watch(
  () => [store.messages.length, store.live?.answer],
  () => {
    if (atBottom.value) scrollToBottom();
  },
);
watch(
  () => store.currentSessionId,
  () => scrollToBottom(),
);

function pick(s) {
  input.value = s;
  focusInput();
}

function send() {
  const text = input.value.trim();
  if (!text || store.pending) return;
  input.value = "";
  void sendMessage(text);
  scrollToBottom(true);
  focusInput();
}

function onKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
}

const stopping = ref(false);
watch(
  () => store.pending,
  (p) => {
    if (!p) stopping.value = false;
  },
);
async function onStop() {
  if (stopping.value) return;
  stopping.value = true;
  await stopRun();
}

async function onCopyClick(e) {
  const btn = e.target.closest(".pre-copy");
  if (!btn) return;
  const code =
    btn.closest(".pre-block")?.querySelector("code")?.textContent ?? "";
  const ok = await copyText(code);
  btn.textContent = ok ? "已复制" : "复制失败";
  setTimeout(() => {
    btn.textContent = "复制";
  }, 1200);
}
</script>

<template>
  <main
    ref="listEl"
    class="relative min-h-0 flex-1 overflow-y-auto"
    @scroll.passive="onScroll"
    @click="onCopyClick"
  >
    <!-- 空状态欢迎页 -->
    <div
      v-if="!store.messages.length && !store.live"
      class="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-6 px-4 pb-16"
    >
      <div class="flex flex-col items-center gap-2 text-center">
        <div
          class="flex size-10 items-center justify-center rounded-xl border bg-muted/40 text-foreground shadow-2xs"
        >
          <SparklesIcon class="size-4.5" />
        </div>
        <h2 class="text-lg font-medium tracking-tight">有什么可以帮你？</h2>
        <p class="text-xs text-muted-foreground">
          输入指令或从下方示例开始任务
        </p>
      </div>

      <div class="flex max-w-lg flex-wrap justify-center gap-2">
        <button
          v-for="s in SUGGESTIONS"
          :key="s"
          type="button"
          class="rounded-full border border-border/80 bg-card px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          @click="pick(s)"
        >
          {{ s }}
        </button>
      </div>
    </div>

    <!-- 消息列表：回合之间增加 mt-4 呼吸感 -->
    <div
      v-else
      class="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-6 pb-8 sm:px-6"
    >
      <MessageBubble
        v-for="(m, i) in store.messages"
        :key="i"
        :msg="m"
        :class="i > 0 && m.role === 'user' ? 'mt-4' : ''"
        @retry="retryLast"
      />

      <!-- 实时运行过程胶囊 -->
      <RunPill
        v-if="store.live"
        :trace="store.live.tree"
        :active="store.panelOpen && store.panelTrace === store.live.tree"
        live
        class="self-start"
        @open="openRunPanel(store.live.tree)"
      />

      <!-- 流式最终回答：与历史助手消息保持一致的去框化排版 -->
      <div
        v-if="store.live?.answer"
        class="prose prose-sm dark:prose-invert w-full max-w-none leading-relaxed"
        v-html="renderMarkdown(store.live.answer)"
      ></div>
    </div>

    <!-- 回到底部悬浮按钮 -->
    <div
      v-if="!atBottom"
      class="pointer-events-none sticky bottom-4 z-10 flex justify-center"
    >
      <Button
        variant="outline"
        size="icon-sm"
        class="pointer-events-auto rounded-full border-border/80 bg-background/90 shadow-md backdrop-blur-md hover:bg-accent"
        aria-label="回到底部"
        title="回到底部"
        @click="scrollToBottom(true)"
      >
        <ArrowDownIcon class="size-4" />
      </Button>
    </div>
  </main>

  <!-- 底部输入区 -->
  <footer class="flex-none bg-background px-3 pt-1 pb-3 sm:px-6 sm:pb-4">
    <div class="mx-auto max-w-3xl">
      <div
        class="flex items-end gap-2 rounded-2xl border border-border/80 bg-card p-2 shadow-xs transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20"
      >
        <Textarea
          ref="inputEl"
          v-model="input"
          rows="1"
          class="max-h-44 min-h-9 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none focus-visible:ring-0"
          placeholder="描述你的任务或问题…"
          aria-label="消息输入框"
          autocomplete="off"
          @keydown="onKeydown"
        />

        <Button
          v-if="store.pending"
          id="send"
          type="button"
          size="icon"
          variant="destructive"
          class="size-8 flex-none rounded-xl"
          aria-label="停止"
          :title="stopping ? '停止请求已发出，本轮结束后生效…' : '停止执行'"
          @click="onStop"
        >
          <Loader2Icon v-if="stopping" class="size-4 animate-spin" />
          <SquareIcon v-else class="size-3.5 fill-current" />
        </Button>

        <Button
          v-else
          id="send"
          type="button"
          size="icon"
          class="size-8 flex-none rounded-xl transition-opacity"
          aria-label="发送"
          title="发送"
          :disabled="!input.trim() || store.pending"
          @click="send"
        >
          <ArrowUpIcon class="size-4" />
        </Button>
      </div>
      <p
        class="mt-1.5 text-center text-[11px] text-muted-foreground/85"
        aria-live="polite"
      >
        {{ hint }}
      </p>
    </div>
  </footer>
</template>
