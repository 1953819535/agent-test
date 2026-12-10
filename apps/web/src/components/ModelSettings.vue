<script setup>
/**
 * 模型供应商设置（BYOK）：对齐 ZCode 的"模型设置"——供应商（Base URL / API Key）+ 模型行
 * （上下文窗口 / 最大输出 / 推理等级 / 推理参数映射）。整表编辑、整表保存（PUT /api/models）。
 * 推理参数映射 = 等级 → 请求体附加字段的 JSON（如 {"high":{"reasoning_effort":"high"}}），
 * 各家模型方言不硬编码在前端或引擎里，由映射透传。
 */
import { onMounted, reactive, ref } from "vue";
import { PlusIcon, Trash2Icon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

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
  p.models.push({ id: "", enabled: true, contextWindow: "", maxTokens: "", levelsText: "", mapText: "{}" });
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
  <Dialog :open="true" @update:open="(v) => (!v ? emit('close') : null)">
    <DialogContent class="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>模型设置（BYOK）</DialogTitle>
        <DialogDescription>
          供应商与模型保存在服务端 data/models.json（gitignore，含 Key 不进仓库）。
          选择串 = id/model，推理等级以 $等级 附加；映射按等级透传到请求体（如 reasoning_effort / thinking.budget_tokens）。
        </DialogDescription>
      </DialogHeader>

      <div v-for="(p, pi) in list" :key="pi" class="rounded-lg border p-3">
        <div class="flex flex-wrap items-center gap-2">
          <Input v-model="p.name" class="w-44" placeholder="供应商名称" />
          <Input v-model="p.id" class="w-28 font-mono" placeholder="id" />
          <label class="flex items-center gap-1.5 text-xs">
            <Switch v-model="p.enabled" /> 启用
          </label>
          <div class="flex-1"></div>
          <Button variant="ghost" size="sm" class="h-7 text-destructive text-xs" title="删除该供应商及其模型" aria-label="删除供应商" @click="removeProvider(pi)">
            <Trash2Icon /> 删除供应商
          </Button>
        </div>
        <Input v-model="p.baseUrl" class="mt-2 font-mono" placeholder="Base URL（如 https://xx.example.com/v4）" aria-label="供应商 Base URL" />
        <!-- new-password：阻止浏览器把已存密码自动填进 Key 输入框 -->
        <Input
          v-model="p.apiKey"
          class="mt-2 font-mono"
          type="password"
          placeholder="API Key"
          aria-label="API Key"
          autocomplete="new-password"
        />

        <div v-for="(m, mi) in p.models" :key="mi" class="mt-2.5 rounded-md bg-muted/40 p-2.5">
          <div class="flex flex-wrap items-center gap-2">
            <Input v-model="m.id" class="w-44 font-mono" placeholder="模型 ID" />
            <div class="flex items-center gap-1">
              <Label class="text-muted-foreground text-[11px] whitespace-nowrap">上下文</Label>
              <Input v-model="m.contextWindow" class="w-24" type="number" placeholder="窗口" />
            </div>
            <div class="flex items-center gap-1">
              <Label class="text-muted-foreground text-[11px] whitespace-nowrap">输出</Label>
              <Input v-model="m.maxTokens" class="w-24" type="number" placeholder="最大" />
            </div>
            <label class="flex items-center gap-1.5 text-xs">
              <!-- reka-ui CheckboxRoot 走 modelValue（v1 的 checked API 已废弃，写 checked 会静默失效） -->
              <Checkbox v-model="m.enabled" /> 启用
            </label>
            <div class="flex-1"></div>
            <Button variant="ghost" size="icon" class="size-6" title="删除模型" @click="removeModel(p, mi)">
              <Trash2Icon class="text-muted-foreground" />
            </Button>
          </div>
          <Input
            v-model="m.levelsText"
            class="mt-2"
            placeholder="推理等级（从低到高，逗号分隔，如 low, high）"
          />
          <Textarea
            v-model="m.mapText"
            class="mt-2 font-mono text-xs"
            rows="3"
            placeholder='推理参数映射 JSON：{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"}}'
          />
        </div>
        <Button variant="outline" size="sm" class="mt-2 h-7 text-xs" @click="addModel(p)">
          <PlusIcon /> 添加模型
        </Button>
      </div>

      <Button variant="outline" size="sm" class="w-full border-dashed" @click="addProvider">
        <PlusIcon /> 添加供应商
      </Button>

      <!-- role=alert：保存失败的报错要立刻被读屏播报 -->
      <p v-if="error" role="alert" class="text-destructive text-sm">{{ error }}</p>
      <DialogFooter>
        <Button variant="outline" @click="emit('close')">取消</Button>
        <Button :disabled="saving" @click="save">{{ saving ? "保存中…" : "保存" }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
