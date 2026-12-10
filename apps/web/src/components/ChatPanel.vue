<script setup>
/**
 * 对话主列：欢迎页（建议示例）+ 消息气泡 + 运行中胶囊 + 最终答案 + 底部输入框。
 * 过程详情不在这里撑高对话列——每条用户消息只留一行"运行胶囊"，点开看右侧面板。
 */
import { computed, nextTick, ref, watch } from "vue";
import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, SquareIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import { copyText, openRunPanel, retryLast, sendMessage, stopRun, store } from "../store.js";
import { renderMarkdown } from "../markdown.js";
import MessageBubble from "./MessageBubble.vue";
import RunPill from "./RunPill.vue";

const input = ref("");
const listEl = ref(null);
const inputEl = ref(null);

const WELCOME =
  "你好！我是一个运行在你电脑上的**编码 Agent**（Vue 3 前端 · Node.js 零依赖后端）。\n\n能力：查时间/系统信息、浏览与检索项目、分页读代码、HTTP 抓取、日志自评估；**confirm 模式下写文件/执行命令需要你批准**。\n\n试试下面的例子，或直接提问：";

const welcomeHtml = renderMarkdown(WELCOME);

/** 空状态建议：点击填入输入框，展示工具覆盖面 */
const SUGGESTIONS = [
  "创建文件 hello.txt，内容写 hello world",
  "分析一下今天的运行日志",
  "搜索代码里所有用到 safePath 的位置",
  "抓取 https://api.github.com/zen 看看它说了什么",
];

/** 提示文案跟着权限模式走：用户时刻知道当前"危险操作"意味着什么 */
const HINTS = {
  readonly: "只读模式：写文件 / 执行命令等危险操作已被禁用",
  confirm: "Enter 发送 · Shift+Enter 换行 · 写文件 / 执行命令会先征求你的批准",
  auto: "Enter 发送 · Shift+Enter 换行 · 自动模式：危险操作直接执行，不再逐个确认",
};

// 生成中的提示要和平时不同：解释"为什么发送键变成了停止键"，并明确还能继续打字
const hint = computed(() =>
  store.pending
    ? "回复生成中：发送键已变成停止键，可以先把下一句话打好"
    : (HINTS[store.mode] ?? HINTS.confirm),
);

// —— 滚动跟随：只有用户本来就在底部附近（80px 容差）才跟着新内容往下走，
//    上翻看历史时不被流式输出拽回去；发送消息 / 切会话则无条件回底 ——
const FOLLOW_THRESHOLD = 80;
const atBottom = ref(true);

function onScroll() {
  const el = listEl.value;
  if (!el) return;
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD;
}

function scrollToBottom(smooth = false) {
  nextTick(() => {
    const el = listEl.value;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    atBottom.value = true;
  });
}

watch(() => [store.messages.length, store.live?.answer], () => {
  if (atBottom.value) scrollToBottom();
});
// 切会话是"换一页内容"：无条件回底，避免停留在旧会话的滚动位置
watch(() => store.currentSessionId, () => scrollToBottom());

function pick(s) {
  input.value = s;
  nextTick(() => inputEl.value?.focus());
}

function send() {
  const text = input.value.trim();
  if (!text || store.pending) return;
  input.value = "";
  void sendMessage(text);
  scrollToBottom(true); // 自己刚发的消息必须可见，不受"是否在底部"判断影响
  nextTick(() => inputEl.value?.focus());
}

/** Enter 发送 / Shift+Enter 换行。isComposing：中文输入法选词的那次 Enter 不算发送 */
function onKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
}

// —— 停止按钮的点击反馈：请求发出后转圈，流真正结束（pending 归假）才复原 ——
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

/**
 * 代码块复制按钮的事件委托（点击行为统一挂在这里，markdown 渲染器只负责出按钮）。
 * 等待期间不禁输入框：可以先把下一句话打好，只锁发送。
 */
async function onCopyClick(e) {
  const btn = e.target.closest(".pre-copy");
  if (!btn) return;
  const code = btn.closest(".pre-block")?.querySelector("code")?.textContent ?? "";
  const ok = await copyText(code);
  btn.textContent = ok ? "已复制" : "复制失败";
  setTimeout(() => (btn.textContent = "复制"), 1200);
}
</script>

<template>
  <main ref="listEl" class="relative min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll" @click="onCopyClick">
    <div v-if="!store.messages.length && !store.live" class="mx-auto max-w-2xl px-4 py-8">
      <!-- prose 的 max-width 挂在内层：外层气泡保持 w-fit + 上限，两者不再互相覆盖 -->
      <div class="w-fit max-w-full rounded-2xl rounded-bl-md border bg-muted/40 px-4 py-3">
        <div class="prose prose-sm dark:prose-invert max-w-none" v-html="welcomeHtml"></div>
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <Button
          v-for="s in SUGGESTIONS"
          :key="s"
          variant="outline"
          size="sm"
          class="rounded-full text-xs text-muted-foreground"
          @click="pick(s)"
        >{{ s }}</Button>
      </div>
    </div>

    <div v-else class="mx-auto flex max-w-3xl flex-col gap-3 px-4 pt-6 pb-4">
      <MessageBubble v-for="(m, i) in store.messages" :key="i" :msg="m" @retry="retryLast" />

      <!-- 执行中：对话里只显示一行"运行胶囊"，详情在右侧面板 -->
      <RunPill
        v-if="store.live"
        :trace="store.live.tree"
        live
        class="self-start"
        @open="openRunPanel(store.live.tree)"
      />

      <!-- 执行中的最终答案（到达后才出现；过程不在这里） -->
      <div v-if="store.live?.answer" class="w-fit max-w-[92%] rounded-2xl rounded-bl-md border bg-muted/40 px-4 py-3">
        <div class="prose prose-sm dark:prose-invert max-w-none" v-html="renderMarkdown(store.live.answer)"></div>
      </div>
    </div>

    <!-- 用户上翻后新内容仍在追加：给一个"回到底部"的快捷入口（sticky 不占布局） -->
    <div v-if="!atBottom" class="pointer-events-none sticky bottom-3 z-10 flex justify-center">
      <Button
        variant="outline"
        size="icon-sm"
        class="pointer-events-auto rounded-full shadow-md"
        aria-label="回到底部"
        title="回到底部"
        @click="scrollToBottom(true)"
      >
        <ArrowDownIcon />
      </Button>
    </div>
  </main>

  <footer class="flex-none border-t bg-background px-3 py-3 sm:px-4">
    <div class="mx-auto max-w-3xl">
      <div class="flex items-end gap-2 rounded-xl border bg-muted/30 p-2 focus-within:ring-3 focus-within:ring-ring/40">
        <Textarea
          ref="inputEl"
          v-model="input"
          rows="1"
          class="max-h-40 min-h-9 resize-none border-0 bg-transparent py-1.5 shadow-none focus-visible:ring-0 md:text-sm"
          placeholder="输入问题，Enter 发送，Shift+Enter 换行…"
          aria-label="消息输入框"
          autocomplete="off"
          @keydown="onKeydown"
        />
        <!-- 执行中：发送键换成停止键（断开 SSE，服务端在轮边界协作式取消） -->
        <Button
          v-if="store.pending"
          id="send"
          type="button"
          size="icon"
          variant="destructive"
          aria-label="停止"
          :title="stopping ? '停止请求已发出，本轮结束后生效…' : '停止执行'"
          @click="onStop"
        >
          <Loader2Icon v-if="stopping" class="spin" />
          <SquareIcon v-else />
        </Button>
        <Button
          v-else
          id="send"
          type="button"
          size="icon"
          aria-label="发送"
          title="发送"
          :disabled="!input.trim() || store.pending"
          @click="send"
        >
          <ArrowUpIcon />
        </Button>
      </div>
      <p class="mt-1.5 text-center text-[11px] text-muted-foreground" aria-live="polite">{{ hint }}</p>
    </div>
  </footer>
</template>
