<!-- src/components/chat/ApprovalDock.vue -->
<script setup>
import { computed, nextTick, ref } from "vue";
import { ShieldAlertIcon } from "@lucide/vue";
import { store, submittingApprovalIds, submitApproval } from "@/store.js";
import { collectConfirmRows } from "@/trace-format.js";
import TraceConfirmCard from "./TraceConfirmCard.vue";

const emit = defineEmits(["focus-composer"]);

// 当前查看会话的待批准队列：按发生顺序（含子 agent 嵌套）。
// 批准/拒绝后 reducer 收到 tool_result 自动把行转出 confirm，队列随之前进
const queue = computed(() => collectConfirmRows(store.live?.tree?.rows));

const regionEl = ref(null);

async function onApprove(id, ok, always) {
  await submitApproval(id, ok, always);
  await nextTick();
  // 卡片随状态卸载后焦点会掉到 body：交给下一张卡的首个按钮，队列清空则回到输入框
  if (document.activeElement !== document.body) return;
  const next = regionEl.value?.querySelector("button");
  if (next) next.focus();
  else emit("focus-composer");
}
</script>

<template>
  <!-- 屏幕阅读器播报（常驻节点：带内容创建不会被播报） -->
  <div class="sr-only" aria-live="polite">
    {{ queue.length ? `${queue.length} 项危险操作等待批准` : "" }}
  </div>

  <!-- 锚定输入框上方的审批浮层：宽窄屏均可见；限高滚动，队列再长也不把输入框挤出视口 -->
  <div
    v-if="queue.length"
    ref="regionEl"
    class="flex-none px-3 pt-1 sm:px-6"
    role="region"
    aria-label="等待批准的操作"
  >
    <div class="mx-auto max-w-3xl">
      <div
        class="flex items-center gap-1.5 px-1 pb-1 text-xs font-medium text-warning-foreground"
      >
        <ShieldAlertIcon class="size-3.5 flex-none animate-pulse text-warning" />
        <span>{{ queue.length }} 项危险操作等待批准后继续执行</span>
      </div>
      <div
        class="max-h-[min(40vh,20rem)] space-y-1 overflow-y-auto overscroll-contain pr-1"
      >
        <TraceConfirmCard
          v-for="row in queue"
          :key="row.id"
          :row="row"
          :submitting="submittingApprovalIds.has(row.id)"
          @approve="onApprove"
        />
      </div>
    </div>
  </div>
</template>
