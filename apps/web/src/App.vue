<!-- src/App.vue -->
<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Toaster } from "@/components/ui/sonner";

import AppHeader from "@/components/layout/AppHeader.vue";
import AppSideBar from "@/components/sidebar/AppSideBar.vue";
import ChatPanel from "@/components/chat/ChatPanel.vue";
import TracePanel from "@/components/trace/TracePanel.vue";
import ModelSettings from "@/components/settings/ModelSettings.vue";

import { useAppBootstrap } from "@/composables/useAppBootstrap.js";
import { useBreakpoints } from "@/composables/useBreakpoints.js";
import { useTheme } from "@/composables/useTheme.js";
import { closeRunPanel, store, submitApproval, submittingApprovalIds, toggleRunPanel } from "@/store.js";

const { isNarrow, isMobile } = useBreakpoints();
const { themeDark } = useTheme();
const { hasPendingConfirm, panelIsLive, hasAnyTrace, initApp } =
  useAppBootstrap();

const mobileNavOpen = ref(false);
const traceAside = ref(null);

// 窄屏执行过程是覆盖抽屉（模态）：打开时把焦点移进去，避免 Tab 走到被遮住的主区
watch(
  () => isNarrow.value && store.panelOpen,
  (open) => {
    if (open) nextTick(() => traceAside.value?.focus());
  },
);

function onKeydown(e) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (store.settingsOpen) return;
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;

  if (mobileNavOpen.value) {
    mobileNavOpen.value = false;
    return;
  }
  if (isNarrow.value && store.panelOpen) {
    closeRunPanel();
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
  void initApp();
});

onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div class="flex h-dvh overflow-hidden bg-background text-foreground">
    <!-- 移动端左侧会话抽屉遮罩 -->
    <Transition name="fade">
      <div
        v-if="isMobile && mobileNavOpen"
        class="fixed inset-0 z-30 bg-foreground/25 backdrop-blur-[2px] sm:hidden"
        aria-hidden="true"
        @click="mobileNavOpen = false"
      ></div>
    </Transition>

    <AppSideBar
      :drawer-open="mobileNavOpen"
      :narrow="isMobile"
      @navigate="mobileNavOpen = false"
      @close-drawer="mobileNavOpen = false"
    />

    <!-- 抽屉打开时主区不可聚焦/不可读屏（窄屏面板与移动端会话抽屉都算模态） -->
    <section
      class="flex min-w-0 flex-1 flex-col bg-background"
      :inert="(isNarrow && store.panelOpen) || (isMobile && mobileNavOpen)"
    >
      <AppHeader
        :mobile-nav-open="mobileNavOpen"
        :has-any-trace="hasAnyTrace"
        :has-pending-confirm="hasPendingConfirm"
        @toggle-mobile-nav="mobileNavOpen = !mobileNavOpen"
        @open-settings="store.settingsOpen = true"
        @toggle-panel="toggleRunPanel"
      />

      <ChatPanel />
    </section>

    <!-- 窄屏右侧执行过程抽屉遮罩 -->
    <Transition name="fade">
      <div
        v-if="isNarrow && store.panelOpen"
        class="fixed inset-0 z-30 bg-foreground/25 backdrop-blur-[2px]"
        aria-hidden="true"
        @click="closeRunPanel"
      ></div>
    </Transition>

    <Transition name="drawer">
      <aside
        v-if="store.panelOpen"
        ref="traceAside"
        :role="isNarrow ? 'dialog' : 'complementary'"
        :aria-modal="isNarrow ? 'true' : undefined"
        tabindex="-1"
        class="w-[420px] flex-none overflow-hidden border-l bg-background outline-none xl:w-[440px] max-[1080px]:fixed max-[1080px]:inset-y-0 max-[1080px]:right-0 max-[1080px]:z-40 max-[1080px]:w-[min(480px,92vw)] max-[1080px]:shadow-2xl"
        aria-label="执行过程"
      >
        <TracePanel
          :trace="store.panelTrace"
          :status="panelIsLive ? store.live.status : ''"
          :error="panelIsLive ? store.live.error : ''"
          :submitting-ids="submittingApprovalIds"
          @approve="submitApproval"
          @close="closeRunPanel"
        />
      </aside>
    </Transition>

    <ModelSettings v-model:open="store.settingsOpen" />
    <Toaster position="bottom-right" :theme="themeDark ? 'dark' : 'light'" />
  </div>
</template>
