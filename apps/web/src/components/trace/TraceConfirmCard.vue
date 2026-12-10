<!-- src/components/trace/TraceConfirmCard.vue -->
<script setup>
import { computed } from "vue";
import { TriangleAlertIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { agentLabel, confirmPreviewHtml, cut } from "@/trace-format.js";

const props = defineProps({
  row: { type: Object, required: true },
  submitting: { type: Boolean, default: false },
});

const emit = defineEmits(["approve"]);

const preview = computed(() =>
  confirmPreviewHtml(props.row.tool, props.row.argsText),
);
</script>

<template>
  <div
    data-confirm
    role="group"
    aria-label="危险操作等待批准"
    class="mx-1 mt-1.5 rounded-xl border border-amber-500/45 bg-amber-500/8 p-3 shadow-2xs"
  >
    <div class="mb-2 flex items-center justify-between gap-2 text-xs">
      <span class="font-medium text-foreground">
        {{ agentLabel(props.row.agentId) }}
        <template v-if="props.row.depth">
          · 第 {{ props.row.depth }} 层</template
        >
      </span>
      <span
        class="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
      >
        <TriangleAlertIcon class="size-3" />
        等待批准
      </span>
    </div>

    <div
      v-if="preview"
      class="mb-2.5 rounded-lg border border-border/60 bg-background/85 p-2 text-xs"
      v-html="preview"
    ></div>
    <pre
      v-else
      class="mb-2.5 max-h-40 overflow-y-auto rounded-lg border border-border/60 bg-background/85 p-2 font-mono text-[11px] break-all whitespace-pre-wrap"
      >{{ cut(props.row.argsText, 400) }}</pre
    >

    <div class="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        class="h-7 px-3 text-xs"
        :disabled="props.submitting"
        @click="emit('approve', props.row.id, true)"
      >
        批准
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="h-7 px-2.5 text-xs"
        :disabled="props.submitting"
        @click="emit('approve', props.row.id, true, props.row.tool)"
      >
        本会话允许
      </Button>
      <div class="flex-1"></div>
      <Button
        size="sm"
        variant="destructive"
        class="h-7 px-2.5 text-xs"
        :disabled="props.submitting"
        @click="emit('approve', props.row.id, false)"
      >
        拒绝
      </Button>
    </div>
  </div>
</template>
