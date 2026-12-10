<!-- src/components/chat/ChatEmptyState.vue -->
<script setup>
import { SparklesIcon } from "@lucide/vue";

const props = defineProps({
  suggestions: { type: Array, required: true },
});

const emit = defineEmits(["pick"]);
</script>

<template>
  <div
    class="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-6 px-4 pb-16"
  >
    <div class="flex flex-col items-center gap-2 text-center">
      <div
        class="flex size-10 items-center justify-center rounded-xl border bg-muted/40 text-foreground shadow-2xs"
      >
        <SparklesIcon class="size-4.5" />
      </div>
      <h2 class="text-lg font-medium tracking-tight">有什么可以帮你？</h2>
      <p class="text-xs text-muted-foreground">输入指令或从下方示例开始任务</p>
    </div>

    <div class="flex max-w-lg flex-wrap justify-center gap-2">
      <button
        v-for="s in props.suggestions"
        :key="s"
        type="button"
        class="rounded-full border border-border/80 bg-card px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        @click="emit('pick', s)"
      >
        {{ s }}
      </button>
    </div>
  </div>
</template>
