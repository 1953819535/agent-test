<!-- src/components/chat/ChatComposer.vue -->
<script setup>
import { computed, ref, watch } from "vue";
import { ArrowUpIcon, Loader2Icon, SquareIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useImeTextarea } from "@/composables/useImeTextarea.js";
import { notify, sessionRunning, store } from "@/store.js";
import { activeToolRow, argSummary } from "@/trace-format.js";

const model = defineModel({ type: String, default: "" });

const emit = defineEmits(["send", "stop"]);

const HINTS = {
  readonly: "只读模式 · 写文件与执行命令已禁用",
  confirm: "Enter 发送 · Shift+Enter 换行",
  auto: "自动模式 · 危险操作将直接执行",
};

const textareaRef = ref(null);
const stopping = ref(false);

// 当前查看会话是否有运行在途（其他会话在跑不影响本输入框）
const busy = computed(() => sessionRunning(store.currentSessionId));

// Live Ticker：当前正在执行的工具（无 pending 工具 = 思考中/等批准/轮间隙，回退运行状态）
const active = computed(() => activeToolRow(store.live?.tree));

const hint = computed(() => {
  if (!busy.value) return HINTS[store.mode] ?? HINTS.confirm;
  const tool = active.value;
  if (tool) {
    const arg = argSummary(tool.tool, tool.argsText);
    return `正在 ${tool.tool}${arg ? `：${arg}` : ""}`;
  }
  return store.live?.status || "执行中…";
});

watch(busy, (running) => {
  if (!running) stopping.value = false;
});

// 切到另一个会话后，停止按钮的"请求已发出"状态不能沿用上一个会话的
watch(
  () => store.currentSessionId,
  () => {
    stopping.value = false;
  },
);

function submit() {
  const text = model.value.trim();
  if (!text || busy.value) return;
  model.value = "";
  emit("send", text);
  focus();
}

function handleStop() {
  if (stopping.value) return;
  // 新会话的 id 还没下发（session 事件未到）时无法定向停止：明确提示而不是静默吞掉
  if (!store.currentSessionId) {
    notify("info", "会话还在创建中", "拿到会话 id 后再停止；若一直无法停止请刷新页面");
    return;
  }
  stopping.value = true;
  emit("stop");
}

const { onCompositionStart, onCompositionEnd, onKeydown, focus } =
  useImeTextarea({
    elRef: textareaRef,
    model,
    maxHeight: 176,
    onSubmit: submit,
  });

defineExpose({ focus });
</script>

<template>
  <footer class="flex-none bg-background px-3 pt-1 pb-3 sm:px-6 sm:pb-4">
    <div class="mx-auto max-w-3xl">
      <div
        class="flex items-end gap-2 rounded-2xl border border-border/80 bg-card p-2 shadow-xs transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20"
      >
        <Textarea
          ref="textareaRef"
          v-model="model"
          rows="1"
          class="field-sizing-fixed max-h-44 min-h-9 resize-none border-0 bg-transparent px-2 py-1.5 text-sm shadow-none focus-visible:ring-0"
          placeholder="描述你的任务或问题…"
          aria-label="消息输入框"
          autocomplete="off"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
          @keydown="onKeydown"
        />

        <Button
          v-if="busy"
          type="button"
          size="icon"
          variant="destructive"
          class="size-8 flex-none rounded-xl"
          aria-label="停止执行"
          :title="stopping ? '停止请求已发出，本轮结束后生效…' : '停止执行'"
          :disabled="stopping"
          @click="handleStop"
        >
          <Loader2Icon v-if="stopping" class="size-4 animate-spin" />
          <SquareIcon v-else class="size-3.5 fill-current" />
        </Button>

        <Button
          v-else
          type="button"
          size="icon"
          class="size-8 flex-none rounded-xl transition-opacity"
          aria-label="发送消息"
          title="发送"
          :disabled="!model.trim()"
          @click="submit"
        >
          <ArrowUpIcon class="size-4" />
        </Button>
      </div>

      <p
        class="mt-1.5 flex items-center justify-center gap-1.5 text-center text-[11px] text-muted-foreground"
        aria-live="polite"
      >
        <Loader2Icon v-if="busy" class="size-3 flex-none animate-spin" />
        <span class="min-w-0 truncate font-mono" :title="hint">{{ hint }}</span>
      </p>
    </div>
  </footer>
</template>
