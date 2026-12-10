<script setup>
/**
 * 左侧会话栏：新建会话（可选工作区）+ 会话列表 + 权限模式分段控件。
 * 重构要点：消除绝对定位删除按钮对工作区图标的遮挡；根路径支持点击一键填入；增加明确栏头。
 */
import { nextTick, ref } from "vue";
import {
  FolderIcon,
  LockIcon,
  PlusIcon,
  ShieldCheckIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "@lucide/vue";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import {
  changeMode,
  createSessionAt,
  deleteSession,
  openSession,
  store,
} from "../store.js";

const props = defineProps({
  drawerOpen: { type: Boolean, default: false },
  narrow: { type: Boolean, default: false },
});
const emit = defineEmits(["navigate", "close-drawer"]);

const wsOpen = ref(false);
const wsInput = ref("");
const wsError = ref("");
const creating = ref(false);
const wsInputEl = ref(null);

function focusInput(compRef) {
  const target = compRef?.value;
  if (!target) return;
  if (typeof target.focus === "function") target.focus();
  else target.$el?.focus?.();
}

function openWsModal() {
  wsInput.value = "";
  wsError.value = "";
  wsOpen.value = true;
  nextTick(() => focusInput(wsInputEl));
}

function pickRoot(root) {
  wsInput.value = root;
  wsError.value = "";
  nextTick(() => focusInput(wsInputEl));
}

async function confirmCreate() {
  if (creating.value) return;
  creating.value = true;
  wsError.value = "";
  try {
    await createSessionAt(wsInput.value.trim() || undefined);
    wsOpen.value = false;
  } catch (e) {
    wsError.value = String(e.message || e);
  } finally {
    creating.value = false;
  }
}

const MODE_OPTIONS = [
  {
    value: "readonly",
    label: "只读",
    icon: LockIcon,
    tip: "禁用写文件 / 执行命令等危险工具",
  },
  {
    value: "confirm",
    label: "确认",
    icon: ShieldCheckIcon,
    tip: "危险操作逐个征求批准",
  },
  {
    value: "auto",
    label: "自动",
    icon: ZapIcon,
    tip: "危险操作直接执行，不再确认",
  },
];

const deleteTarget = ref(null);
function askDelete(id) {
  deleteTarget.value = id;
}
function confirmDelete() {
  if (deleteTarget.value) void deleteSession(deleteTarget.value);
  deleteTarget.value = null;
}

function pickSession(id) {
  void openSession(id);
  emit("navigate");
}
</script>

<template>
  <aside
    class="flex w-64 flex-none flex-col border-r bg-sidebar text-sidebar-foreground max-sm:fixed max-sm:inset-y-0 max-sm:left-0 max-sm:z-40 max-sm:w-72 max-sm:shadow-xl max-sm:transition-transform"
    :class="drawerOpen ? '' : 'max-sm:-translate-x-full'"
    :inert="narrow && !drawerOpen"
    aria-label="会话栏"
  >
    <!-- 栏头 + 新建主动作 -->
    <div
      class="flex flex-none flex-col gap-2.5 border-b border-sidebar-border/60 px-3 pt-3 pb-3"
    >
      <div class="flex items-center justify-between">
        <span
          class="px-1 text-xs font-semibold tracking-wide text-muted-foreground"
          >会话</span
        >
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
        @click="openWsModal"
      >
        <PlusIcon class="size-3.5 text-muted-foreground" />
        <span>新建对话</span>
      </Button>
    </div>

    <!-- 会话列表 -->
    <nav class="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-label="历史会话">
      <p
        v-if="!store.sessions.length"
        class="px-2 py-10 text-center text-xs text-muted-foreground"
      >
        暂无对话记录
      </p>

      <div
        v-for="s in store.sessions"
        :key="s.id"
        class="group mb-0.5 flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        :class="
          s.id === store.currentSessionId
            ? 'bg-accent font-medium text-accent-foreground'
            : 'text-sidebar-foreground/85 hover:bg-accent/60 hover:text-accent-foreground'
        "
        role="button"
        tabindex="0"
        :aria-current="s.id === store.currentSessionId ? 'true' : undefined"
        :title="s.title"
        @click="pickSession(s.id)"
        @keydown.enter.prevent="pickSession(s.id)"
        @keydown.space.prevent="pickSession(s.id)"
      >
        <span class="min-w-0 flex-1 truncate">{{ s.title }}</span>

        <!-- 右侧固定操作槽位：工作区标与删除按钮并排，彻底避免叠加遮挡 -->
        <div class="flex flex-none items-center gap-0.5">
          <span
            v-if="s.workspaceDir && s.workspaceDir !== store.defaultWorkspace"
            class="flex size-5 items-center justify-center text-muted-foreground/70"
            :title="`工作区：${s.workspaceDir}`"
          >
            <FolderIcon class="size-3.5" />
          </span>
          <Button
            variant="ghost"
            size="icon"
            class="size-6 text-muted-foreground opacity-0 transition-opacity hover:bg-background/80 hover:text-destructive group-hover:opacity-100 group-focus-within:opacity-100 max-sm:opacity-100"
            title="删除会话"
            aria-label="删除会话"
            @click.stop="askDelete(s.id)"
          >
            <Trash2Icon class="size-3.5" />
          </Button>
        </div>
      </div>
    </nav>

    <!-- 权限模式分段控件 -->
    <div class="flex-none border-t border-sidebar-border/60 px-3 py-3">
      <div class="mb-1.5 flex items-center justify-between px-0.5">
        <span class="text-[11px] font-medium text-muted-foreground"
          >执行权限</span
        >
        <span class="text-[11px] text-muted-foreground/80">
          {{ MODE_OPTIONS.find((m) => m.value === store.mode)?.label }}
        </span>
      </div>
      <div
        class="grid grid-cols-3 gap-0.5 rounded-lg border bg-muted/60 p-0.5"
        role="group"
        aria-label="权限模式"
      >
        <button
          v-for="m in MODE_OPTIONS"
          :key="m.value"
          type="button"
          class="flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs transition-all focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          :class="
            store.mode === m.value
              ? 'bg-background font-medium text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          :aria-pressed="store.mode === m.value"
          :title="m.tip"
          @click="changeMode(m.value)"
        >
          <component
            :is="m.icon"
            class="size-3"
            :class="
              store.mode === m.value && m.value === 'auto'
                ? 'text-amber-500'
                : store.mode === m.value && m.value === 'confirm'
                  ? 'text-emerald-600 dark:text-emerald-500'
                  : ''
            "
          />
          <span>{{ m.label }}</span>
        </button>
      </div>
    </div>

    <!-- 新建会话弹窗 -->
    <Dialog :open="wsOpen" @update:open="wsOpen = $event">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建会话</DialogTitle>
          <DialogDescription
            >工作区目录将作为 Agent
            读写文件与执行命令的根目录。</DialogDescription
          >
        </DialogHeader>
        <div class="space-y-3 py-1">
          <Input
            ref="wsInputEl"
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
                class="max-w-full truncate rounded-md border bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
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
          <Button variant="outline" @click="wsOpen = false">取消</Button>
          <Button :disabled="creating" @click="confirmCreate">{{
            creating ? "创建中…" : "创建"
          }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 删除确认 -->
    <AlertDialog
      :open="!!deleteTarget"
      @update:open="(v) => (v ? null : (deleteTarget = null))"
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除这个会话？</AlertDialogTitle>
          <AlertDialogDescription>
            会话及其全部历史消息与执行轨迹将被永久删除，且不可恢复。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            class="bg-destructive text-white hover:bg-destructive/90"
            @click="confirmDelete"
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </aside>
</template>
