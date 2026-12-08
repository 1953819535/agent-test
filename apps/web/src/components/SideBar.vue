<script setup>
import { nextTick, ref } from "vue";
import { store, openSession, deleteSession, changeMode, createSessionAt } from "../store.js";

// —— 新建会话弹窗：输入工作区目录（服务端做白名单校验） ——
const showWsModal = ref(false);
const wsInput = ref("");
const wsError = ref("");
const creating = ref(false);
const wsInputEl = ref(null);

function openWsModal() {
  wsInput.value = "";
  wsError.value = "";
  showWsModal.value = true;
  nextTick(() => wsInputEl.value?.focus()); // 打开即聚焦，直接粘贴路径
}

async function confirmCreate() {
  if (creating.value) return;
  creating.value = true;
  wsError.value = "";
  try {
    // 留空 = 不传，服务端用默认工作区（本项目根目录）
    await createSessionAt(wsInput.value.trim() || undefined);
    showWsModal.value = false;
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

function del(id, e) {
  e.stopPropagation();
  void deleteSession(id);
}
</script>

<template>
  <aside class="sidebar">
    <section class="sessions">
      <h2>对话 <button id="new-session" type="button" title="新建对话（可选工作区）" @click="openWsModal">＋</button></h2>
      <ul class="session-list">
        <li v-if="!store.sessions.length" class="session-empty">还没有对话</li>
        <li
          v-for="s in store.sessions"
          :key="s.id"
          class="session-item"
          :class="{ active: s.id === store.currentSessionId }"
          @click="openSession(s.id)"
        >
          <span class="session-title">{{ s.title }}</span>
          <span
            class="session-ws"
            v-if="s.workspaceDir && s.workspaceDir !== store.defaultWorkspace"
            :title="s.workspaceDir"
          >📁</span>
          <span class="session-time">{{ timeAgo(s.updatedAt) }}</span>
          <button class="session-del" type="button" title="删除会话" @click="del(s.id, $event)">×</button>
        </li>
      </ul>
    </section>

    <div class="sidebar-foot">
      <div class="mode-label">权限模式</div>
      <div class="seg" role="group" aria-label="权限模式">
        <button
          v-for="m in MODE_OPTIONS"
          :key="m.value"
          type="button"
          :class="{ on: store.mode === m.value }"
          :title="m.tip"
          @click="changeMode(m.value)"
        >{{ m.label }}</button>
      </div>
    </div>

    <!-- 新建会话弹窗：目录在白名单外会被服务端拒绝并回显原因 -->
    <div v-if="showWsModal" class="modal-mask" @click.self="showWsModal = false">
      <div class="modal">
        <h3>新建会话</h3>
        <label class="modal-label">工作区目录（agent 的读写与命令都以它为根）</label>
        <input
          ref="wsInputEl"
          v-model="wsInput"
          class="modal-input"
          placeholder="粘贴文件夹路径；留空 = 默认工作区"
          spellcheck="false"
          @keyup.enter="confirmCreate"
          @keydown.esc.prevent="showWsModal = false"
        />
        <p class="modal-hint">允许的根目录：{{ store.roots.join(" ｜ ") }}</p>
        <p v-if="wsError" class="modal-error">{{ wsError }}</p>
        <div class="modal-btns">
          <button type="button" @click="showWsModal = false">取消</button>
          <button type="button" class="primary" :disabled="creating" @click="confirmCreate">
            {{ creating ? "创建中…" : "创建" }}
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>
