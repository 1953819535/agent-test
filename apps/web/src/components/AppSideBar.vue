<script setup>
/**
 * 左侧会话栏：会话列表（切换/删除）、新建会话（可选工作区）、权限模式分段控件。
 * 与旧版功能一一对应；删除改为 PrimeVue 确认弹窗（破坏性操作不再静默）。
 */
import { nextTick, ref } from "vue";
import { useConfirm } from "primevue/useconfirm";
import Button from "primevue/button";
import SelectButton from "primevue/selectbutton";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import { store, openSession, deleteSession, changeMode, createSessionAt, notify } from "../store.js";

const confirm = useConfirm();

// —— 新建会话弹窗：输入工作区目录（服务端做白名单校验） ——
const showWsModal = ref(false);
const wsInput = ref("");
const wsError = ref("");
const creating = ref(false);

function openWsModal() {
  wsInput.value = "";
  wsError.value = "";
  showWsModal.value = true;
  nextTick(() => document.getElementById("ws-input")?.focus()); // 打开即聚焦，直接粘贴路径
}

async function confirmCreate() {
  if (creating.value) return;
  creating.value = true;
  wsError.value = "";
  try {
    // 留空 = 不传，服务端用默认工作区（本项目根目录）
    await createSessionAt(wsInput.value.trim() || undefined);
    showWsModal.value = false;
    notify("success", "会话已创建");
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

function del(id, title, e) {
  e.stopPropagation();
  confirm.require({
    header: "删除会话",
    message: `确定删除「${title || "未命名会话"}」？删除前会在服务端落盘快照。`,
    icon: "pi pi-exclamation-triangle",
    acceptLabel: "删除",
    rejectLabel: "取消",
    acceptClass: "p-button-danger",
    accept: () => void deleteSession(id),
  });
}
</script>

<template>
  <aside class="sidebar">
    <div class="side-head">
      <span class="side-title">对话</span>
      <Button
        icon="pi pi-plus"
        rounded
        text
        severity="secondary"
        v-tooltip.right="'新建对话（可选工作区）'"
        @click="openWsModal"
      />
    </div>

    <div class="session-list">
      <div v-if="!store.sessions.length" class="session-empty">还没有对话</div>
      <button
        v-for="s in store.sessions"
        :key="s.id"
        type="button"
        class="session-item"
        :class="{ active: s.id === store.currentSessionId }"
        @click="openSession(s.id)"
      >
        <span class="session-title" :title="s.title">{{ s.title || "未命名会话" }}</span>
        <span
          v-if="s.workspaceDir && s.workspaceDir !== store.defaultWorkspace"
          class="session-ws"
          :title="s.workspaceDir"
          >📁</span
        >
        <span class="session-time">{{ timeAgo(s.updatedAt) }}</span>
        <span
          class="session-del"
          role="button"
          tabindex="-1"
          title="删除会话"
          @click="del(s.id, s.title, $event)"
          >×</span
        >
      </button>
    </div>

    <div class="side-foot">
      <div class="mode-label">权限模式</div>
      <SelectButton
        :modelValue="store.mode"
        :options="MODE_OPTIONS"
        optionLabel="label"
        optionValue="value"
        :allowEmpty="false"
        class="mode-seg"
        @update:modelValue="changeMode"
      />
    </div>

    <!-- 新建会话弹窗：目录在白名单外会被服务端拒绝并回显原因 -->
    <Dialog v-model:visible="showWsModal" header="新建会话" :style="{ width: '440px' }" :modal="true">
      <label class="field-label" for="ws-input">工作区目录（agent 的读写与命令都以它为根）</label>
      <InputText
        id="ws-input"
        v-model="wsInput"
        class="w-full"
        placeholder="粘贴文件夹路径；留空 = 默认工作区"
        spellcheck="false"
        @keyup.enter="confirmCreate"
        @keydown.esc.prevent="showWsModal = false"
      />
      <Message severity="info" :closable="false" class="ws-roots">
        允许的根目录：{{ store.roots.join(" ｜ ") }}
      </Message>
      <Message v-if="wsError" severity="error" :closable="false">{{ wsError }}</Message>
      <template #footer>
        <Button label="取消" severity="secondary" text @click="showWsModal = false" />
        <Button label="创建" :loading="creating" @click="confirmCreate" />
      </template>
    </Dialog>
  </aside>
</template>
