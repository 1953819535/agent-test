<!-- src/App.vue -->
<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import { Toaster } from "@/components/ui/sonner";

import AppHeader from "@/components/layout/AppHeader.vue";
import AppSideBar from "@/components/sidebar/AppSideBar.vue";
import ChatPanel from "@/components/chat/ChatPanel.vue";
import TracePanel from "@/components/trace/TracePanel.vue";
import ModelSettings from "@/components/settings/ModelSettings.vue";

import { useAppBootstrap } from "@/composables/useAppBootstrap.js";
import { useBreakpoints } from "@/composables/useBreakpoints.js";
import { useTheme } from "@/composables/useTheme.js";
import { closeRunPanel, store, toggleRunPanel } from "@/store.js";

const { isNarrow, isMobile } = useBreakpoints();
const { themeDark } = useTheme();
const {
  submittingApprovalIds,
  hasPendingConfirm,
  panelIsLive,
  hasAnyTrace,
  initApp,
  handleApprove,
} = useAppBootstrap();

const mobileNavOpen = ref(false);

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

    <section class="flex min-w-0 flex-1 flex-col bg-background">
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
        class="w-[420px] flex-none overflow-hidden border-l bg-background xl:w-[440px] max-[1080px]:fixed max-[1080px]:inset-y-0 max-[1080px]:right-0 max-[1080px]:z-40 max-[1080px]:w-[min(480px,92vw)] max-[1080px]:shadow-2xl"
        role="complementary"
        aria-label="执行过程"
      >
        <TracePanel
          :trace="store.panelTrace"
          :status="panelIsLive ? store.live.status : ''"
          :error="panelIsLive ? store.live.error : ''"
          :submitting-ids="submittingApprovalIds"
          @approve="handleApprove"
          @close="closeRunPanel"
        />
      </aside>
    </Transition>

    <ModelSettings v-model:open="store.settingsOpen" />
    <Toaster position="bottom-right" :theme="themeDark ? 'dark' : 'light'" />
  </div>
</template>
