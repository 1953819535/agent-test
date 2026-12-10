<!-- src/components/sidebar/ModeSwitcher.vue -->
<script setup>
import { computed, ref } from "vue";
import { LockIcon, ShieldCheckIcon, XIcon, ZapIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { changeMode, revokeAllowedTool, store } from "@/store.js";

const MODE_OPTIONS = [
  {
    value: "readonly",
    label: "只读",
    icon: LockIcon,
    tip: "禁用写文件 / 执行命令等危险工具",
  },
  {
    value: "confirm",
    label: "确认",
    icon: ShieldCheckIcon,
    tip: "危险操作逐个征求批准",
  },
  {
    value: "auto",
    label: "自动",
    icon: ZapIcon,
    tip: "危险操作直接执行，不再确认",
  },
];

const btnRefs = ref([]);
const activeLabel = computed(
  () => MODE_OPTIONS.find((m) => m.value === store.mode)?.label ?? "",
);

// 切到自动模式 = 全局解除危险操作确认：二次确认，避免一键误触
const confirmingAuto = ref(false);
let autoTimer = null;

function pick(mode) {
  if (mode === "auto" && store.mode !== "auto" && !confirmingAuto.value) {
    confirmingAuto.value = true;
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => (confirmingAuto.value = false), 4000);
    return;
  }
  confirmingAuto.value = false;
  clearTimeout(autoTimer);
  changeMode(mode);
}

function onKeydown(index, e) {
  let nextIndex = null;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    nextIndex = (index + 1) % MODE_OPTIONS.length;
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    nextIndex = (index - 1 + MODE_OPTIONS.length) % MODE_OPTIONS.length;
  }
  if (nextIndex == null) return;
  e.preventDefault();
  pick(MODE_OPTIONS[nextIndex].value);
  btnRefs.value[nextIndex]?.focus();
}
</script>

<template>
  <div class="flex-none border-t border-sidebar-border/60 px-3 py-3">
    <div class="mb-1.5 flex items-center justify-between px-0.5">
      <span class="text-[11px] font-medium text-muted-foreground"
        >执行权限</span
      >
      <span class="text-[11px] text-muted-foreground/80">
        {{ activeLabel }}
      </span>
    </div>
    <div
      class="grid grid-cols-3 gap-0.5 rounded-lg border bg-muted/60 p-0.5"
      role="radiogroup"
      aria-label="权限模式"
    >
      <button
        v-for="(m, idx) in MODE_OPTIONS"
        :key="m.value"
        :ref="(el) => (btnRefs[idx] = el)"
        type="button"
        role="radio"
        :aria-checked="store.mode === m.value"
        :tabindex="store.mode === m.value ? 0 : -1"
        class="flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs transition-all focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        :class="
          store.mode === m.value
            ? 'bg-background font-medium text-foreground shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        "
        :title="m.tip"
        @click="pick(m.value)"
        @keydown="onKeydown(idx, $event)"
      >
        <component
          :is="m.icon"
          class="size-3"
          :class="
            store.mode === m.value && m.value === 'auto'
              ? 'text-warning'
              : store.mode === m.value && m.value === 'confirm'
                ? 'text-success'
                : ''
          "
        />
        <span>{{ m.label }}</span>
      </button>
    </div>

    <!-- 已放行的危险工具：可见、可撤销（"本会话允许"的入口在审批卡） -->
    <div
      v-if="store.allowedTools.length"
      class="mt-1.5 flex flex-wrap items-center gap-1 px-0.5"
    >
      <span class="text-[11px] text-muted-foreground">已放行：</span>
      <button
        v-for="t in store.allowedTools"
        :key="t"
        type="button"
        class="inline-flex items-center gap-0.5 rounded-full bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
        :title="`撤销「${t}」的会话级放行`"
        @click="revokeAllowedTool(t)"
      >
        {{ t }}
        <XIcon class="size-2.5" />
      </button>
    </div>

    <!-- 自动模式二次确认：选中前明确提示"不再询问" -->
    <div
      v-if="confirmingAuto"
      class="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5"
    >
      <span class="text-[11px] text-warning-foreground"
        >危险操作将不再询问，确认切换？</span
      >
      <div class="flex flex-none gap-1">
        <Button size="sm" class="h-6 px-2 text-[11px]" @click="pick('auto')"
          >确认</Button
        >
        <Button
          size="sm"
          variant="outline"
          class="h-6 px-2 text-[11px]"
          @click="confirmingAuto = false"
          >取消</Button
        >
      </div>
    </div>
  </div>
</template>
