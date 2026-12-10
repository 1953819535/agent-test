<!-- src/components/chat/ChatPanel.vue -->
<script setup>
import { computed, ref, watch } from "vue";
import { ArrowDownIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";

import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import ChatComposer from "./ChatComposer.vue";
import ChatEmptyState from "./ChatEmptyState.vue";
import MessageBubble from "./MessageBubble.vue";
import PendingApprovalBanner from "./PendingApprovalBanner.vue";
import RunPill from "./RunPill.vue";

import { useAutoScroll } from "@/composables/useAutoScroll.js";
import { useBreakpoints } from "@/composables/useBreakpoints.js";
import {
  openRunPanel,
  retryLast,
  sendMessage,
  stopRun,
  store,
} from "@/store.js";

const SUGGESTIONS = [
  "创建 hello.txt",
  "分析今天的运行日志",
  "搜索 safePath 的用例",
  "抓取 GitHub API",
];

const input = ref("");
const listEl = ref(null);
const composerRef = ref(null);

const { isNarrow } = useBreakpoints();
const { atBottom, onScroll, scrollToBottom, scheduleFollow } =
  useAutoScroll(listEl);

// 为无 id 的历史消息分配按对象引用稳定的唯一 key
const msgKeyMap = new WeakMap();
let msgSeq = 0;
function getMessageKey(msg) {
  if (msg?.id != null) return msg.id;
  let key = msgKeyMap.get(msg);
  if (!key) {
    key = `msg-${++msgSeq}`;
    msgKeyMap.set(msg, key);
  }
  return key;
}

const pendingConfirmCount = computed(() => {
  const index = store.live?.tree?.index;
  if (!index) return 0;
  return Object.values(index).filter((r) => r.state === "confirm").length;
});

const showApprovalBanner = computed(
  () => pendingConfirmCount.value > 0 && (!store.panelOpen || isNarrow.value),
);

watch(
  () => store.messages.length,
  () => {
    if (atBottom.value) scrollToBottom();
  },
);

watch(
  () => store.live?.answer,
  () => {
    scheduleFollow();
  },
);

watch(
  () => store.currentSessionId,
  () => scrollToBottom(),
);

function pickSuggestion(text) {
  input.value = text;
  composerRef.value?.focus();
}

function handleSend(text) {
  void sendMessage(text);
  scrollToBottom(true);
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <main
      ref="listEl"
      class="relative min-h-0 flex-1 overflow-y-auto"
      @scroll.passive="onScroll"
    >
      <ChatEmptyState
        v-if="!store.messages.length && !store.live"
        :suggestions="SUGGESTIONS"
        @pick="pickSuggestion"
      />

      <div
        v-else
        class="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-6 pb-8 sm:px-6"
      >
        <MessageBubble
          v-for="(m, i) in store.messages"
          :key="getMessageKey(m)"
          :msg="m"
          :is-last="i === store.messages.length - 1"
          :class="i > 0 && m.role === 'user' ? 'mt-4' : ''"
          @retry="retryLast"
        />

        <RunPill
          v-if="store.live"
          :trace="store.live.tree"
          :active="store.panelOpen && store.panelTrace === store.live.tree"
          live
          class="self-start"
          @open="openRunPanel(store.live.tree)"
        />

        <PendingApprovalBanner
          v-if="showApprovalBanner && store.live"
          :count="pendingConfirmCount"
          @open-panel="openRunPanel(store.live.tree)"
        />

        <MarkdownRenderer
          v-if="store.live?.answer"
          :content="store.live.answer"
        />
      </div>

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

    <ChatComposer
      ref="composerRef"
      v-model="input"
      @send="handleSend"
      @stop="stopRun"
    />
  </div>
</template>
