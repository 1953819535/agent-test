<!-- src/components/common/MarkdownRenderer.vue -->
<script setup>
import { computed, onUnmounted } from "vue";
import { renderMarkdown } from "@/markdown.js";
import { copyText } from "@/store.js";

const props = defineProps({
  content: { type: String, default: "" },
  tone: { type: String, default: "default" }, // 'default' | 'destructive'
});

const renderedHtml = computed(() => renderMarkdown(props.content || ""));

const btnTimers = new WeakMap();
const activeTimers = new Set();

async function onContainerClick(e) {
  const btn = e.target?.closest?.(".pre-copy");
  if (!btn) return;

  const code =
    btn.closest(".pre-block")?.querySelector("code")?.textContent ?? "";
  const ok = await copyText(code);

  btn.textContent = ok ? "已复制" : "复制失败";
  const prev = btnTimers.get(btn);
  if (prev) {
    clearTimeout(prev);
    activeTimers.delete(prev);
  }

  const timer = setTimeout(() => {
    activeTimers.delete(timer);
    if (btn.isConnected) btn.textContent = "复制";
  }, 1200);

  btnTimers.set(btn, timer);
  activeTimers.add(timer);
}

onUnmounted(() => {
  for (const timer of activeTimers) clearTimeout(timer);
  activeTimers.clear();
});
</script>

<template>
  <div
    class="prose prose-sm dark:prose-invert w-full max-w-none leading-relaxed"
    :class="
      tone === 'destructive'
        ? 'text-destructive [--tw-prose-body:var(--destructive)] [--tw-prose-bold:var(--destructive)] [--tw-prose-code:var(--destructive)] [--tw-prose-headings:var(--destructive)]'
        : ''
    "
    @click="onContainerClick"
    v-html="renderedHtml"
  ></div>
</template>
