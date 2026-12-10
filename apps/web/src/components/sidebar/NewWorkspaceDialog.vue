<!-- src/components/sidebar/NewWorkspaceDialog.vue -->
<script setup>
import { nextTick, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { createSessionAt, store } from "@/store.js";

const props = defineProps({
  open: { type: Boolean, default: false },
});

const emit = defineEmits(["update:open", "created"]);

const wsInput = ref("");
const wsError = ref("");
const creating = ref(false);
const inputRef = ref(null);

function focusInput() {
  nextTick(() => {
    const el = inputRef.value?.$el ?? inputRef.value;
    el?.focus?.();
  });
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    wsInput.value = "";
    wsError.value = "";
    focusInput();
  },
);

function pickRoot(root) {
  wsInput.value = root;
  wsError.value = "";
  focusInput();
}

async function confirmCreate() {
  if (creating.value) return;
  creating.value = true;
  wsError.value = "";
  try {
    await createSessionAt(wsInput.value.trim() || undefined);
    emit("update:open", false);
    emit("created");
  } catch (e) {
    wsError.value = String(e.message || e);
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>新建会话</DialogTitle>
        <DialogDescription>
          工作区目录将作为 Agent 读写文件与执行命令的根目录。
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-3 py-1">
        <Input
          ref="inputRef"
          v-model="wsInput"
          class="font-mono text-xs"
          placeholder="粘贴文件夹路径；留空使用默认工作区"
          spellcheck="false"
          @keyup.enter="confirmCreate"
        />

        <div v-if="store.roots.length" class="space-y-1.5">
          <p class="text-[11px] font-medium text-muted-foreground">
            允许的根目录（点击可填入）：
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="r in store.roots"
              :key="r"
              type="button"
              class="max-w-full truncate rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              :title="r"
              @click="pickRoot(r)"
            >
              {{ r }}
            </button>
          </div>
        </div>

        <p v-if="wsError" role="alert" class="text-xs text-destructive">
          {{ wsError }}
        </p>
      </div>

      <DialogFooter>
        <Button variant="outline" @click="emit('update:open', false)">
          取消
        </Button>
        <Button :disabled="creating" @click="confirmCreate">
          {{ creating ? "创建中…" : "创建" }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
