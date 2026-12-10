<script setup>
/**
 * 左侧会话栏：会话列表（打开/删除）+ 新建会话弹窗（可选工作区）+ 权限模式分段控件。
 *
 * 响应式：<640px 时整栏变成左侧覆盖抽屉（由 App 控制 drawerOpen）——
 * w-48 的挤压方案会压得标题和分段控件都读不动，抽屉化让功能可达且完整可读；
 * 宽屏保持静态布局列。transform 动画不触发布局重排，开合不卡。
 */
import { nextTick, ref } from "vue";
import { FolderIcon, PlusIcon, Trash2Icon, XIcon } from "@lucide/vue";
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

import { changeMode, createSessionAt, deleteSession, openSession, store } from "../store.js";

const props = defineProps({
  drawerOpen: { type: Boolean, default: false }, // <640px 抽屉是否展开（App 持有状态）
  narrow: { type: Boolean, default: false }, // 是否处于抽屉断点（inert 只在抽屉态挂）
});
const emit = defineEmits(["navigate", "close-drawer"]);

// —— 新建会话弹窗：输入工作区目录（服务端做白名单校验） ——
const wsOpen = ref(false);
const wsInput = ref("");
const wsError = ref("");
const creating = ref(false);
const wsInputEl = ref(null);

function openWsModal() {
  wsInput.value = "";
  wsError.value = "";
  wsOpen.value = true;
  nextTick(() => wsInputEl.value?.focus()); // 打开即聚焦，直接粘贴路径
}

async function confirmCreate() {
  if (creating.value) return;
  creating.value = true;
  wsError.value = "";
  try {
    // 留空 = 不传，服务端用默认工作区（本项目根目录）
    await createSessionAt(wsInput.value.trim() || undefined);
    wsOpen.value = false;
  } catch (e) {
    wsError.value = String(e.message || e); // 白名单拒绝的原因在这里展示
  } finally {
    creating.value = false;
  }
}

// —— 权限模式分段控件 ——
const MODE_OPTIONS = [
  { value: "readonly", label: "只读", tip: "禁用写文件 / 执行命令等危险工具" },
  { value: "confirm", label: "确认", tip: "危险操作逐个征求批准" },
  { value: "auto", label: "自动", tip: "危险操作直接执行，不再确认" },
];

function timeAgo(ts) {
  const d = Date.now() - ts;
  if (d < 60_000) return "刚刚";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} 分钟前`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} 小时前`;
  return new Date(ts).toLocaleDateString();
}

// 删除走确认弹窗：会话列表窄，误触代价高
const deleteTarget = ref(null); // 待确认删除的会话
function askDelete(id) {
  deleteTarget.value = id;
}
function confirmDelete() {
  if (deleteTarget.value) void deleteSession(deleteTarget.value);
  deleteTarget.value = null;
}

/** 打开会话；窄屏抽屉里选完顺手收起，别挡着刚打开的会话 */
function pickSession(id) {
  void openSession(id);
  emit("navigate");
}
</script>

<template>
  <aside
    class="flex w-60 flex-none flex-col border-r bg-sidebar text-sidebar-foreground max-sm:fixed max-sm:inset-y-0 max-sm:left-0 max-sm:z-40 max-sm:w-72 max-sm:shadow-xl max-sm:transition-transform"
    :class="drawerOpen ? '' : 'max-sm:-translate-x-full'"
    :inert="narrow && !drawerOpen"
    aria-label="会话栏"
  >
    <div class="flex flex-none items-center justify-between px-3 pt-3 pb-1">
      <span class="text-xs font-medium tracking-wide text-muted-foreground">对话</span>
      <div class="flex items-center gap-0.5">
        <Button size="icon" variant="ghost" class="size-7" title="新建对话（可选工作区）" aria-label="新建对话" @click="openWsModal">
          <PlusIcon />
        </Button>
        <!-- 抽屉关闭按钮：仅 <640px 出现 -->
        <Button
          size="icon"
          variant="ghost"
          class="size-7 sm:hidden"
          title="收起会话列表"
          aria-label="收起会话列表"
          @click="emit('close-drawer')"
        >
          <XIcon />
        </Button>
      </div>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      <p v-if="!store.sessions.length" class="px-2 py-6 text-center text-xs text-muted-foreground">还没有对话</p>
      <!-- 会话项是可交互行：给上键盘语义（Tab 可达 / Enter 打开），删除按钮 focus 时也要显形 -->
      <div
        v-for="s in store.sessions"
        :key="s.id"
        class="group relative mb-0.5 flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-sm hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        :class="s.id === store.currentSessionId ? 'bg-accent' : ''"
        role="button"
        tabindex="0"
        :aria-current="s.id === store.currentSessionId ? 'true' : undefined"
        @click="pickSession(s.id)"
        @keydown.enter.prevent="pickSession(s.id)"
        @keydown.space.prevent="pickSession(s.id)"
      >
        <span class="min-w-0 flex-1 truncate" :title="s.title">{{ s.title }}</span>
        <span v-if="s.workspaceDir && s.workspaceDir !== store.defaultWorkspace" :title="s.workspaceDir">
          <FolderIcon class="size-3.5 text-muted-foreground" />
        </span>
        <!-- 时间戳 <sm 隐藏：给常显的删除按钮让位，避免两者叠字 -->
        <span class="hidden flex-none text-[10px] text-muted-foreground sm:inline">{{ timeAgo(s.updatedAt) }}</span>
        <!-- 删除按钮 hover 才显形；触屏没有 hover（常显）、键盘 focus 也要显形；阻止冒泡避免触发打开 -->
        <Button
          variant="ghost"
          size="icon"
          class="absolute -right-1 size-6 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-sm:opacity-100"
          title="删除会话"
          aria-label="删除会话"
          @click.stop="askDelete(s.id)"
        >
          <Trash2Icon class="text-muted-foreground" />
        </Button>
      </div>
    </nav>

    <div class="flex-none border-t px-3 py-3">
      <div class="mb-1.5 text-xs font-medium tracking-wide text-muted-foreground">权限模式</div>
      <div class="flex rounded-lg border bg-muted/50 p-0.5" role="group" aria-label="权限模式">
        <button
          v-for="m in MODE_OPTIONS"
          :key="m.value"
          type="button"
          class="flex-1 rounded-md px-2 py-1 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          :class="store.mode === m.value ? 'bg-background shadow-sm font-medium' : 'text-muted-foreground hover:text-foreground'"
          :aria-pressed="store.mode === m.value"
          :title="m.tip"
          @click="changeMode(m.value)"
        >{{ m.label }}</button>
      </div>
    </div>

    <!-- 新建会话弹窗：目录在白名单外会被服务端拒绝并回显原因 -->
    <Dialog :open="wsOpen" @update:open="wsOpen = $event">
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建会话</DialogTitle>
          <DialogDescription>工作区目录是 agent 的读写与命令的根目录</DialogDescription>
        </DialogHeader>
        <Input
          ref="wsInputEl"
          v-model="wsInput"
          placeholder="粘贴文件夹路径；留空 = 默认工作区"
          spellcheck="false"
          @keyup.enter="confirmCreate"
        />
        <p class="text-xs leading-relaxed text-muted-foreground">允许的根目录：{{ store.roots.join(" ｜ ") }}</p>
        <p v-if="wsError" class="text-destructive text-sm">{{ wsError }}</p>
        <DialogFooter>
          <Button variant="outline" @click="wsOpen = false">取消</Button>
          <Button :disabled="creating" @click="confirmCreate">{{ creating ? "创建中…" : "创建" }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 删除确认：删除不可恢复，二次确认 -->
    <AlertDialog :open="!!deleteTarget" @update:open="(v) => (v ? null : (deleteTarget = null))">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除这个会话？</AlertDialogTitle>
          <AlertDialogDescription>
            会话与它的历史消息将被删除，且不可恢复。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            class="bg-destructive text-white hover:bg-destructive/90"
            @click="confirmDelete"
          >删除</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </aside>
</template>
