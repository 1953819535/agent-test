// src/composables/useAutoScroll.js
import { nextTick, onUnmounted, ref } from "vue";

export function useAutoScroll(containerRef, threshold = 80) {
  const atBottom = ref(true);
  let rafId = null;

  function onScroll() {
    const el = containerRef.value;
    if (!el) return;
    atBottom.value =
      el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
  }

  function prefersReducedMotion() {
    return (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    );
  }

  function scrollToBottom(smooth = false) {
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    nextTick(() => {
      const el = containerRef.value;
      if (!el) return;
      el.scrollTo({
        top: el.scrollHeight,
        // 尊重系统"减少动态效果"：平滑滚动也属于动效
        behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto",
      });
      atBottom.value = true;
    });
  }

  function scheduleFollow() {
    if (!atBottom.value || rafId != null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      const el = containerRef.value;
      if (!el || !atBottom.value) return;
      el.scrollTop = el.scrollHeight;
    });
  }

  onUnmounted(() => {
    if (rafId != null) cancelAnimationFrame(rafId);
  });

  return {
    atBottom,
    onScroll,
    scrollToBottom,
    scheduleFollow,
  };
}
