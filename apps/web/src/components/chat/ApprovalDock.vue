<!-- src/components/chat/ApprovalDock.vue -->
<script setup>
import { computed } from "vue";
import { ShieldAlertIcon } from "@lucide/vue";
import { store, submittingApprovalIds, submitApproval } from "@/store.js";
import { collectConfirmRows } from "@/trace-format.js";
import TraceConfirmCard from "./TraceConfirmCard.vue";

// 当前查看会话的待批准队列：按发生顺序（含子 agent 嵌套）。
// 批准/拒绝后 reducer 收到 tool_result 自动把行转出 confirm，队列随之前进
const queue = computed(() => collectConfirmRows(store.live?.tree?.rows));
</script>

<template>
  <!-- 锚定输入框上方的审批浮层：宽窄屏均可见，运行期间不随消息滚动 -->
  <div
    v-if="queue.length"
    class="flex-none px-3 pt-1 sm:px-6"
    role="region"
    aria-label="等待批准的操作"
  >
    <div class="mx-auto max-w-3xl">
      <div
        class="flex items-center gap-1.5 px-1 pb-1 text-xs font-medium text-warning"
        aria-live="polite"
      >
        <ShieldAlertIcon class="size-3.5 flex-none animate-pulse" />
        <span>{{ queue.length }} 项危险操作等待批准后继续执行</span>
      </div>
      <TraceConfirmCard
        v-for="row in queue"
        :key="row.id"
        :row="row"
        :submitting="submittingApprovalIds.has(row.id)"
        @approve="(id, ok, always) => submitApproval(id, ok, always)"
      />
    </div>
  </div>
</template>
