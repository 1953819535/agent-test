// src/composables/useImeTextarea.js
import { nextTick, onUnmounted, ref, watch } from "vue";

export function resolveTextareaElement(target) {
  if (!target) return null;
  return target instanceof HTMLTextAreaElement ? target : (target.$el ?? null);
}

export function useImeTextarea({ elRef, model, maxHeight = 176, onSubmit }) {
  const composing = ref(false);
  let lastCompositionEndAt = 0;

  function syncHeight() {
    nextTick(() => {
      const el = resolveTextareaElement(elRef.value);
      if (!el) return;
      el.style.height = "auto";
      const next = Math.min(el.scrollHeight, maxHeight);
      el.style.height = `${next}px`;
      el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
    });
  }

  watch(model, syncHeight, { immediate: true });

  // 窗口宽度变化会改变折行数：inline height 需要重算（节流，避免拖动窗口时抖动）
  let resizeTimer = null;
  function onWindowResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(syncHeight, 120);
  }
  if (typeof window !== "undefined") window.addEventListener("resize", onWindowResize);
  onUnmounted(() => {
    clearTimeout(resizeTimer);
    if (typeof window !== "undefined") window.removeEventListener("resize", onWindowResize);
  });

  function onCompositionStart() {
    composing.value = true;
  }

  function onCompositionEnd() {
    composing.value = false;
    lastCompositionEndAt = performance.now();
  }

  function onKeydown(e) {
    // 兼容 Safari：部分场景 compositionend 会紧贴在回车 keydown 前毫秒级触发
    if (
      e.isComposing ||
      composing.value ||
      (e.key === "Enter" && performance.now() - lastCompositionEndAt < 30)
    ) {
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSubmit?.();
    }
  }

  function focus() {
    nextTick(() => resolveTextareaElement(elRef.value)?.focus());
  }

  return {
    syncHeight,
    onCompositionStart,
    onCompositionEnd,
    onKeydown,
    focus,
  };
}
