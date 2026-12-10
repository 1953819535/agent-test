<!-- src/components/sidebar/AppSideBar.vue -->
<script setup>
import { ref } from "vue";
import { PlusIcon, XIcon } from "@lucide/vue";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

import ModeSwitcher from "./ModeSwitcher.vue";
import NewWorkspaceDialog from "./NewWorkspaceDialog.vue";
import SessionListItem from "./SessionListItem.vue";
import { deleteSession, notify, openSession, store } from "@/store.js";

const props = defineProps({
  drawerOpen: { type: Boolean, default: false },
  narrow: { type: Boolean, default: false },
});

const emit = defineEmits(["navigate", "close-drawer"]);

const wsOpen = ref(false);
const deleteTarget = ref(null);
// reka 的 AlertDialogAction 内部 close 先于 @click 执行（点击时 update:open(false)
// 已把 deleteTarget 置空），确认动作必须读"打开确认框那一刻冻结"的 id 快照
const deleteId = ref(null);

function askDelete(s) {
  deleteTarget.value = s;
  deleteId.value = s.id;
}

async function pickSession(id) {
  const r = await openSession(id);
  emit("navigate");
  if (r !== true) {
    notify(
      "warn",
      "打开会话失败",
      r === "gone" ? "会话已不存在（服务重启或已删除）" : "网络异常，请稍后重试",
    );
  }
}

function confirmDelete() {
  if (deleteId.value) {
    void deleteSession(deleteId.value);
  }
  deleteId.value = null;
  deleteTarget.value = null;
}

// 多任务并行徽标：哪些会话在跑（spinner）、哪些有待批准（warning 小片）
const confirmCountOf = (run) =>
  Object.values(run.tree?.index ?? {}).filter((r) => r.state === "confirm")
    .length;
</script>

<template>
  <aside
    class="flex w-64 flex-none flex-col border-r bg-sidebar text-sidebar-foreground max-sm:fixed max-sm:inset-y-0 max-sm:left-0 max-sm:z-40 max-sm:w-72 max-sm:shadow-xl max-sm:transition-transform"
    :class="props.drawerOpen ? '' : 'max-sm:-translate-x-full'"
    :inert="props.narrow && !props.drawerOpen"
    aria-label="会话栏"
  >
    <div
      class="flex flex-none flex-col gap-2.5 border-b border-sidebar-border/60 px-3 pt-3 pb-3"
    >
      <div class="flex items-center justify-between">
        <span
          class="px-1 text-xs font-semibold tracking-wide text-muted-foreground"
        >
          会话
        </span>
        <Button
          size="icon"
          variant="ghost"
          class="size-7 sm:hidden"
          title="收起会话列表"
          aria-label="收起会话列表"
          @click="emit('close-drawer')"
        >
          <XIcon class="size-4" />
        </Button>
      </div>

      <Button
        variant="outline"
        size="sm"
        class="h-8 w-full justify-start gap-2 bg-background/80 text-xs font-medium shadow-none hover:bg-background"
        title="新建对话（可选工作区）"
        @click="wsOpen = true"
      >
        <PlusIcon class="size-3.5 text-muted-foreground" />
        <span>新建对话</span>
      </Button>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-label="历史会话">
      <p
        v-if="!store.sessions.length"
        class="px-2 py-10 text-center text-xs text-muted-foreground"
      >
        暂无对话记录
      </p>

      <ul v-else class="m-0 list-none p-0">
        <SessionListItem
          v-for="s in store.sessions"
          :key="s.id"
          :session="s"
          :active="s.id === store.currentSessionId"
          :has-custom-workspace="
            Boolean(s.workspaceDir && s.workspaceDir !== store.defaultWorkspace)
          "
          :running="Boolean(store.runs[s.id])"
          :pending-confirm="
            store.runs[s.id] ? confirmCountOf(store.runs[s.id]) : 0
          "
          @select="pickSession"
          @delete="askDelete"
        />
      </ul>
    </nav>

    <ModeSwitcher />

    <NewWorkspaceDialog v-model:open="wsOpen" @created="emit('navigate')" />

    <AlertDialog
      :open="!!deleteTarget"
      @update:open="(v) => (!v ? (deleteTarget = null) : null)"
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            删除会话「{{ deleteTarget?.title || "未命名" }}」？
          </AlertDialogTitle>
          <AlertDialogDescription>
            会话及其全部历史消息与执行轨迹将被永久删除，且不可恢复。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            @click="confirmDelete"
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </aside>
</template>
