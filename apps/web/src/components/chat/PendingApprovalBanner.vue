<!-- src/components/chat/PendingApprovalBanner.vue -->
<script setup>
import { ShieldAlertIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";

const props = defineProps({
  count: { type: Number, default: 0 },
});

const emit = defineEmits(["open-panel"]);
</script>

<template>
  <div
    v-if="props.count > 0"
    role="status"
    aria-live="polite"
    class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-warning/45 bg-warning/10 px-3.5 py-2.5 text-xs"
  >
    <div class="flex items-center gap-2 text-warning">
      <ShieldAlertIcon
        class="size-4 flex-none animate-pulse text-warning"
      />
      <span>
        当前有 <strong>{{ props.count }}</strong> 项危险操作等待批准后继续执行
      </span>
    </div>
    <Button
      size="sm"
      variant="outline"
      class="h-7 border-warning/40 bg-background/80 text-xs hover:bg-background"
      @click="emit('open-panel')"
    >
      查看并审批
    </Button>
  </div>
</template>
