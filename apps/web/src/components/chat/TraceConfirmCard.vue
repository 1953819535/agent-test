<!-- src/components/chat/TraceConfirmCard.vue -->
<script setup>
import { computed, ref } from "vue";
import { TriangleAlertIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { agentLabel, confirmPreviewHtml, cut } from "@/trace-format.js";

const props = defineProps({
  row: { type: Object, required: true },
  submitting: { type: Boolean, default: false },
  /** 只有正在运行的审批项可操作；历史/面板里的确认卡降级为只读详情 */
  interactive: { type: Boolean, default: true },
});

const emit = defineEmits(["approve"]);

const preview = computed(() =>
  confirmPreviewHtml(props.row.tool, props.row.argsText),
);

// "本会话允许"是持久策略变更：先点一次展开确认，避免与"批准"并排时误触
const confirmingAlways = ref(false);

function askAlways() {
  confirmingAlways.value = true;
}

function confirmAlways() {
  confirmingAlways.value = false;
  emit("approve", props.row.id, true, props.row.tool);
}
</script>

<template>
  <div
    data-confirm
    role="group"
    aria-label="危险操作等待批准"
    class="mx-1 mt-1.5 rounded-xl border border-warning/45 bg-warning/10 p-3 shadow-2xs"
  >
    <div class="mb-2 flex items-center justify-between gap-2 text-xs">
      <span class="font-medium text-foreground">
        {{ agentLabel(props.row.agentId) }}
        <template v-if="props.row.depth">
          · 第 {{ props.row.depth }} 层</template
        >
      </span>
      <span
        class="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning-foreground"
      >
        <TriangleAlertIcon class="size-3 text-warning" />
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

    <template v-if="!props.interactive">
      <p class="text-xs text-muted-foreground">
        该项不在当前运行中，无法操作（请在上方审批栏处理待批准项）
      </p>
    </template>

    <template v-else-if="confirmingAlways">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-xs text-warning-foreground"
          >确认整个会话不再询问「{{ props.row.tool }}」？</span
        >
        <Button
          size="sm"
          class="h-8 px-3 text-xs"
          :disabled="props.submitting"
          @click="confirmAlways"
        >
          确认放行
        </Button>
        <Button
          size="sm"
          variant="outline"
          class="h-8 px-2.5 text-xs"
          :disabled="props.submitting"
          @click="confirmingAlways = false"
        >
          取消
        </Button>
      </div>
    </template>

    <div v-else class="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        class="h-8 px-3 text-xs"
        :disabled="props.submitting"
        @click="emit('approve', props.row.id, true)"
      >
        批准
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="h-8 px-2.5 text-xs"
        :disabled="props.submitting"
        @click="askAlways"
      >
        本会话允许
      </Button>
      <div class="flex-1"></div>
      <Button
        size="sm"
        variant="destructive"
        class="h-8 px-2.5 text-xs"
        :disabled="props.submitting"
        @click="emit('approve', props.row.id, false)"
      >
        拒绝
      </Button>
    </div>
  </div>
</template>
