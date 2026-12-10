<!-- src/components/chat/ChatComposer.vue -->
<script setup>
import { computed, ref, watch } from "vue";
import { ArrowUpIcon, Loader2Icon, SquareIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useImeTextarea } from "@/composables/useImeTextarea.js";
import { store } from "@/store.js";

const model = defineModel({ type: String, default: "" });

const emit = defineEmits(["send", "stop"]);

const HINTS = {
  readonly: "只读模式 · 写文件与执行命令已禁用",
  confirm: "Enter 发送 · Shift+Enter 换行",
  auto: "自动模式 · 危险操作将直接执行",
};

const textareaRef = ref(null);
const stopping = ref(false);

const hint = computed(() =>
  store.pending
    ? "执行中… 点击停止按钮将在本轮边界取消"
    : (HINTS[store.mode] ?? HINTS.confirm),
);

watch(
  () => store.pending,
  (pending) => {
    if (!pending) stopping.value = false;
  },
);

function submit() {
  const text = model.value.trim();
  if (!text || store.pending) return;
  model.value = "";
  emit("send", text);
  focus();
}

function handleStop() {
  if (stopping.value) return;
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
          v-if="store.pending"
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
          :disabled="!model.trim() || store.pending"
          @click="submit"
        >
          <ArrowUpIcon class="size-4" />
        </Button>
      </div>

      <p
        class="mt-1.5 text-center text-[11px] text-muted-foreground/85"
        aria-live="polite"
      >
        {{ hint }}
      </p>
    </div>
  </footer>
</template>
