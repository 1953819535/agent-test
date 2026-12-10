<!-- src/components/sidebar/ModeSwitcher.vue -->
<script setup>
import { computed, ref } from "vue";
import { LockIcon, ShieldCheckIcon, ZapIcon } from "@lucide/vue";
import { changeMode, store } from "@/store.js";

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

function onKeydown(index, e) {
  let nextIndex = null;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    nextIndex = (index + 1) % MODE_OPTIONS.length;
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    nextIndex = (index - 1 + MODE_OPTIONS.length) % MODE_OPTIONS.length;
  }
  if (nextIndex == null) return;
  e.preventDefault();
  changeMode(MODE_OPTIONS[nextIndex].value);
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
        @click="changeMode(m.value)"
        @keydown="onKeydown(idx, $event)"
      >
        <component
          :is="m.icon"
          class="size-3"
          :class="
            store.mode === m.value && m.value === 'auto'
              ? 'text-amber-500'
              : store.mode === m.value && m.value === 'confirm'
                ? 'text-emerald-600 dark:text-emerald-500'
                : ''
          "
        />
        <span>{{ m.label }}</span>
      </button>
    </div>
  </div>
</template>
