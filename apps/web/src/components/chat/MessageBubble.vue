<!-- src/components/chat/MessageBubble.vue -->
<script setup>
import { AlertCircleIcon, RefreshCwIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import CopyButton from "@/components/common/CopyButton.vue";
import MarkdownRenderer from "@/components/common/MarkdownRenderer.vue";
import RunPill from "./RunPill.vue";
import { openRunPanel, store } from "@/store.js";

const props = defineProps({
  msg: { type: Object, required: true },
  isLast: { type: Boolean, default: false },
});

const emit = defineEmits(["retry"]);
</script>

<template>
  <div v-if="props.msg.role === 'user'" class="flex flex-col gap-3">
    <div class="flex justify-end">
      <div
        class="max-w-[82%] rounded-2xl rounded-br-sm bg-primary-strong px-4 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-primary-foreground shadow-xs"
      >
        {{ props.msg.content }}
      </div>
    </div>

    <RunPill
      v-if="props.msg.trace?.rows?.length && !props.msg.trace.live"
      :trace="props.msg.trace"
      :active="store.panelOpen && store.panelTrace === props.msg.trace"
      class="self-start"
      @open="openRunPanel(props.msg.trace)"
    />
  </div>

  <div v-else class="group flex flex-col items-start gap-1.5">
    <div
      v-if="props.msg.error"
      class="flex w-full max-w-[92%] items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/8 px-4 py-3 text-sm text-foreground"
    >
      <AlertCircleIcon class="mt-0.5 size-4 flex-none text-destructive" />
      <MarkdownRenderer :content="props.msg.content" tone="destructive" />
    </div>

    <MarkdownRenderer v-else :content="props.msg.content" />

    <div
      class="flex items-center gap-1 transition-opacity"
      :class="
        props.msg.error && props.isLast
          ? 'opacity-100'
          : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-sm:pointer-events-auto max-sm:opacity-100'
      "
    >
      <Button
        v-if="props.msg.error && props.isLast"
        variant="outline"
        size="sm"
        class="h-7 gap-1.5 text-xs"
        @click="emit('retry')"
      >
        <RefreshCwIcon class="size-3" />
        <span>重试</span>
      </Button>

      <CopyButton
        v-else
        :text="props.msg.content"
        class="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
      />
    </div>
  </div>
</template>
