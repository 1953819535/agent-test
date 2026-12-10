<!-- src/components/sidebar/SessionListItem.vue -->
<script setup>
import { FolderIcon, Loader2Icon, Trash2Icon } from "@lucide/vue";
import { Button } from "@/components/ui/button";

const props = defineProps({
  session: { type: Object, required: true },
  active: { type: Boolean, default: false },
  hasCustomWorkspace: { type: Boolean, default: false },
  running: { type: Boolean, default: false },
  pendingConfirm: { type: Number, default: 0 },
});

const emit = defineEmits(["select", "delete"]);
</script>

<template>
  <li
    class="group mb-0.5 flex items-center gap-0.5 rounded-lg pr-1 transition-colors"
    :class="
      props.active
        ? 'bg-accent text-accent-foreground'
        : 'text-sidebar-foreground/85 hover:bg-accent/60 hover:text-accent-foreground'
    "
  >
    <button
      type="button"
      class="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      :class="props.active ? 'font-medium' : ''"
      :aria-current="props.active ? 'page' : undefined"
      :title="props.session.title"
      @click="emit('select', props.session.id)"
    >
      <Loader2Icon
        v-if="props.running"
        class="size-3.5 flex-none animate-spin text-muted-foreground"
        aria-label="运行中"
      />
      <span class="min-w-0 flex-1 truncate">{{ props.session.title }}</span>
      <span
        v-if="props.pendingConfirm > 0"
        class="flex-none rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning-foreground"
      >
        {{ props.pendingConfirm }} 待批
      </span>
      <span
        v-if="props.hasCustomWorkspace"
        class="flex size-5 flex-none items-center justify-center text-muted-foreground/70"
        :title="`工作区：${props.session.workspaceDir}`"
      >
        <FolderIcon class="size-3.5" />
      </span>
    </button>

    <Button
      variant="ghost"
      size="icon"
      class="pointer-events-none size-6 flex-none text-muted-foreground opacity-0 transition-opacity hover:bg-background/80 hover:text-destructive group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-sm:pointer-events-auto max-sm:opacity-100"
      title="删除会话"
      :aria-label="`删除会话 ${props.session.title}`"
      @click="emit('delete', props.session)"
    >
      <Trash2Icon class="size-3.5" />
    </Button>
  </li>
</template>
