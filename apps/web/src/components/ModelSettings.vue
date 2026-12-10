<script setup>
/**
 * 模型供应商设置（BYOK，对齐 ZCode 的"模型设置"）：供应商（Base URL / API Key）+ 模型行
 * （上下文窗口 / 最大输出 / 推理等级 / 推理参数映射）。整表编辑、整表保存（PUT /api/models）。
 * 推理参数映射 = 等级 → 请求体附加字段的 JSON（如 {"high":{"reasoning_effort":"high"}}），
 * 各家模型方言不硬编码在前端或引擎里，由映射透传。
 */
import { onMounted, reactive, ref } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Textarea from "primevue/textarea";
import ToggleSwitch from "primevue/toggleswitch";
import Message from "primevue/message";
import { api } from "../api.js";
import { loadModels, notify, store } from "../store.js";

const emit = defineEmits(["close"]);
const list = reactive([]); // 可编辑副本（编辑形态：levelsText/mapText 为文本）
const error = ref("");
const saving = ref(false);

onMounted(async () => {
  try {
    const data = await api.models();
    for (const p of data.providers ?? []) list.push(toEditable(p));
  } catch {
    // 拉不到就从空白开始编辑
  }
});

/** 服务端形态 → 编辑形态：等级数组转逗号文本，映射转 JSON 文本 */
function toEditable(p) {
  return {
    ...JSON.parse(JSON.stringify(p)),
    models: (p.models ?? []).map((m) => ({
      ...m,
      levelsText: (m.reasoningLevels ?? []).join(", "),
      mapText: m.reasoningMap ? JSON.stringify(m.reasoningMap, null, 2) : "{}",
    })),
  };
}

function addProvider() {
  list.push({ id: "", name: "", enabled: true, baseUrl: "", apiKey: "", models: [] });
}
function removeProvider(i) {
  list.splice(i, 1);
}
function addModel(p) {
  p.models.push({
    id: "",
    enabled: true,
    contextWindow: "",
    maxTokens: "",
    levelsText: "",
    mapText: "{}",
  });
}
function removeModel(p, i) {
  p.models.splice(i, 1);
}

/** 编辑形态 → 服务端形态并整表保存；推理映射解析失败在本地即拦下 */
async function save() {
  error.value = "";
  let payload;
  try {
    payload = list.map((p) => ({
      id: p.id.trim(),
      name: p.name.trim() || p.id.trim(),
      enabled: p.enabled !== false,
      baseUrl: p.baseUrl.trim(),
      apiKey: p.apiKey,
      models: p.models.map((m) => {
        const reasoningMap = JSON.parse(m.mapText || "{}");
        for (const [k, v] of Object.entries(reasoningMap)) {
          if (typeof v !== "object" || v === null || Array.isArray(v)) {
            throw new Error(`推理参数映射的 "${k}" 必须是对象（如 {"reasoning_effort":"high"}）`);
          }
        }
        return {
          id: m.id.trim(),
          enabled: m.enabled !== false,
          contextWindow: Number(m.contextWindow) || undefined,
          maxTokens: Number(m.maxTokens) || undefined,
          reasoningLevels: m.levelsText.split(",").map((s) => s.trim()).filter(Boolean),
          reasoningMap,
        };
      }),
    }));
    if (payload.some((p) => !p.id || !p.baseUrl)) {
      throw new Error("每个供应商都需要 id 和 Base URL");
    }
  } catch (e) {
    error.value = `格式错误：${e.message}`;
    return;
  }
  saving.value = true;
  try {
    await api.saveModels(payload);
    await loadModels(); // 刷新注册表；已失效的当前选择会被自动清掉
    notify("success", "模型配置已保存");
    emit("close");
  } catch (e) {
    error.value = String(e.message || e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog
    :visible="true"
    header="模型设置（BYOK）"
    modal
    :style="{ width: 'min(720px, 94vw)' }"
    :closable="true"
    @update:visible="emit('close')"
  >
    <p class="ms-hint">
      供应商与模型配置保存在服务端 data/models.json（gitignore，含 Key 不进仓库）。
      选择串 = <code>id/model</code>，推理等级以 <code>$等级</code> 附加；映射按等级透传到请求体。
    </p>

    <div v-for="(p, pi) in list" :key="pi" class="ms-provider">
      <div class="ms-row">
        <InputText v-model="p.name" class="flex-1" placeholder="供应商名称" />
        <InputText v-model="p.id" class="ms-id" placeholder="id" />
        <div class="ms-switch">
          <ToggleSwitch v-model="p.enabled" />
          <span>启用</span>
        </div>
        <Button icon="pi pi-trash" severity="danger" text rounded @click="removeProvider(pi)" />
      </div>
      <InputText v-model="p.baseUrl" class="w-full" placeholder="Base URL（如 https://xx.example.com/v4）" />
      <InputText
        v-model="p.apiKey"
        class="w-full"
        type="password"
        placeholder="API Key"
        autocomplete="off"
      />

      <div v-for="(m, mi) in p.models" :key="mi" class="ms-model">
        <div class="ms-row">
          <InputText v-model="m.id" class="ms-id" placeholder="模型 ID" />
          <InputText v-model="m.contextWindow" class="ms-num" type="number" placeholder="上下文窗口" />
          <InputText v-model="m.maxTokens" class="ms-num" type="number" placeholder="最大输出" />
          <div class="ms-switch">
            <ToggleSwitch v-model="m.enabled" />
            <span>启用</span>
          </div>
          <Button icon="pi pi-times" severity="danger" text rounded @click="removeModel(p, mi)" />
        </div>
        <InputText
          v-model="m.levelsText"
          class="w-full"
          placeholder="推理等级（从低到高，逗号分隔，如 low, high）"
        />
        <Textarea
          v-model="m.mapText"
          class="w-full ms-map"
          rows="3"
          auto-resize
          placeholder='推理参数映射 JSON：{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"}}'
        />
      </div>
      <Button label="添加模型" icon="pi pi-plus" size="small" text severity="secondary" @click="addModel(p)" />
    </div>

    <Button label="添加供应商" icon="pi pi-plus" text severity="secondary" @click="addProvider" />

    <Message v-if="error" severity="error" :closable="false" class="ms-error">{{ error }}</Message>

    <template #footer>
      <Button label="取消" severity="secondary" text @click="emit('close')" />
      <Button label="保存" icon="pi pi-check" :loading="saving" @click="save" />
    </template>
  </Dialog>
</template>
