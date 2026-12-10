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
        behavior: smooth ? "smooth" : "auto",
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
