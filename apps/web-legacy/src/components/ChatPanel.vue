<script setup>
import { nextTick, ref, watch } from "vue";
import {
  store,
  sendMessage,
  stopRun,
  retryLast,
  copyText,
  openRunPanel,
} from "../store.js";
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

const scrollBottom = () =>
  nextTick(() => {
    if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
  });

// 消息数 / 答案变化时自动滚到底部。执行过程在右侧面板里独立滚动，
// 不再让每个过程事件都拽动对话列表（用户上翻历史时不会被打断）
watch(() => [store.messages.length, store.live?.answer], scrollBottom);

// 编辑框自适应高度：随内容长高（上限 160px），发送/清空后收回单行
watch(input, () => {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
});

function pick(s) {
  input.value = s;
  nextTick(() => inputEl.value?.focus());
}

function send() {
  const text = input.value.trim();
  if (!text || store.pending) return;
  input.value = "";
  void sendMessage(text);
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
  <main ref="listEl" class="messages" @click="onCopyClick">
    <div v-if="!store.messages.length && !store.live" class="welcome">
      <div class="bubble assistant">
        <div v-html="welcomeHtml"></div>
      </div>
      <div class="suggest">
        <button v-for="s in SUGGESTIONS" :key="s" type="button" @click="pick(s)">{{ s }}</button>
      </div>
    </div>

    <MessageBubble v-for="(m, i) in store.messages" :key="i" :msg="m" @retry="retryLast" />

    <!-- 执行中：对话里只显示一行"运行胶囊"，详情在右侧面板 -->
    <RunPill
      v-if="store.live"
      :trace="store.live.tree"
      live
      @open="openRunPanel(store.live.tree)"
    />

    <!-- 执行中的最终答案（到达后才出现；过程不在这里） -->
    <div v-if="store.live?.answer" class="bubble assistant live">
      <div class="answer" v-html="renderMarkdown(store.live.answer)"></div>
    </div>
  </main>

  <footer>
    <form @submit.prevent="send">
      <textarea
        ref="inputEl"
        v-model="input"
        rows="1"
        placeholder="输入问题，Enter 发送，Shift+Enter 换行…"
        autocomplete="off"
        @keydown="onKeydown"
      ></textarea>
      <!-- 执行中：发送键换成停止键（断开 SSE，服务端在轮边界协作式取消） -->
      <button v-if="store.pending" id="send" type="button" class="stop" aria-label="停止" title="停止执行" @click="stopRun">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
          <rect x="6.5" y="6.5" width="11" height="11" rx="2" />
        </svg>
      </button>
      <button v-else id="send" type="submit" :disabled="store.pending" aria-label="发送">
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 19V5" />
          <path d="M5 12l7-7 7 7" />
        </svg>
      </button>
    </form>
    <p class="hints">{{ HINTS[store.mode] ?? HINTS.confirm }}</p>
  </footer>
</template>
