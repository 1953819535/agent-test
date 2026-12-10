<!-- src/components/common/CopyButton.vue -->
<script setup>
import { onUnmounted, ref } from "vue";
import { CheckIcon, CopyIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { copyText } from "@/store.js";

const props = defineProps({
  text: { type: String, default: "" },
  label: { type: String, default: "复制" },
  copiedLabel: { type: String, default: "已复制" },
  variant: { type: String, default: "ghost" },
  size: { type: String, default: "sm" },
  iconOnly: { type: Boolean, default: false },
});

const copied = ref(false);
let timer = null;

async function handleCopy() {
  const ok = await copyText(props.text);
  if (!ok) return;
  copied.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    copied.value = false;
  }, 1400);
}

onUnmounted(() => {
  clearTimeout(timer);
});
</script>

<template>
  <Button
    type="button"
    :variant="variant"
    :size="size"
    :aria-label="copied ? copiedLabel : label"
    :title="copied ? copiedLabel : label"
    @click="handleCopy"
  >
    <CheckIcon
      v-if="copied"
      class="size-3.5 text-emerald-600 dark:text-emerald-400"
    />
    <CopyIcon v-else class="size-3.5" />
    <span v-if="!iconOnly">{{ copied ? copiedLabel : label }}</span>
  </Button>
</template>
