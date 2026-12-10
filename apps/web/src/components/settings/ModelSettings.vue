<!-- src/components/settings/ModelSettings.vue -->
<script setup>
import { reactive, ref, watch } from "vue";
import {
  AlertCircleIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  ServerIcon,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import ProviderCard from "./ProviderCard.vue";
import { api } from "@/api.js";
import { loadModels, notify } from "@/store.js";

const props = defineProps({
  open: { type: Boolean, default: false },
});

const emit = defineEmits(["update:open"]);

const list = ref([]);
const loading = ref(false);
const loadError = ref("");
const saveError = ref("");
const saving = ref(false);
const collapsed = reactive({});

let uidCounter = 0;
const nextUid = () => ++uidCounter;

function toEditable(p) {
  return {
    ...JSON.parse(JSON.stringify(p)),
    _uid: nextUid(),
    models: (p.models ?? []).map((m) => ({
      ...m,
      _uid: nextUid(),
      levelsText: (m.reasoningLevels ?? []).join(", "),
      mapText: m.reasoningMap ? JSON.stringify(m.reasoningMap, null, 2) : "{}",
    })),
  };
}

async function fetchProviders() {
  loading.value = true;
  loadError.value = "";
  saveError.value = "";
  try {
    const data = await api.models();
    list.value = (data.providers ?? []).map(toEditable);
  } catch (e) {
    loadError.value = `加载配置失败：${e.message || e}`;
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) void fetchProviders();
  },
  { immediate: true },
);

function addProvider() {
  const uid = nextUid();
  collapsed[uid] = false;
  list.value.push({
    _uid: uid,
    id: "",
    name: "",
    enabled: true,
    baseUrl: "",
    apiKey: "",
    models: [],
  });
}

function removeProvider(index) {
  list.value.splice(index, 1);
}

function addModel(provider) {
  provider.models.push({
    _uid: nextUid(),
    id: "",
    enabled: true,
    contextWindow: "",
    maxTokens: "",
    levelsText: "",
    mapText: "{}",
  });
}

function removeModel(provider, index) {
  provider.models.splice(index, 1);
}

function buildValidatedPayload() {
  const seenProviders = new Set();

  return list.value.map((p, pi) => {
    const id = p.id.trim();
    const baseUrl = p.baseUrl.trim();
    const label = p.name.trim() || id || `第 ${pi + 1} 个供应商`;

    if (!id || !baseUrl) {
      throw new Error(`供应商「${label}」需要填写 ID 和 Base URL`);
    }
    if (seenProviders.has(id)) {
      throw new Error(`供应商 ID "${id}" 重复`);
    }
    seenProviders.add(id);

    const seenModels = new Set();
    const models = p.models.map((m, mi) => {
      const modelId = m.id.trim();
      if (!modelId) {
        throw new Error(`供应商「${label}」第 ${mi + 1} 个模型缺少模型 ID`);
      }
      if (seenModels.has(modelId)) {
        throw new Error(`供应商「${label}」存在重复模型 ID "${modelId}"`);
      }
      seenModels.add(modelId);

      let reasoningMap;
      try {
        reasoningMap = JSON.parse(m.mapText || "{}");
      } catch (e) {
        throw new Error(
          `供应商「${label}」的模型「${modelId}」推理参数映射 JSON 无效：${e.message}`,
        );
      }

      if (
        typeof reasoningMap !== "object" ||
        reasoningMap === null ||
        Array.isArray(reasoningMap)
      ) {
        throw new Error(
          `供应商「${label}」的模型「${modelId}」推理参数映射必须是 JSON 对象`,
        );
      }

      for (const [k, v] of Object.entries(reasoningMap)) {
        if (typeof v !== "object" || v === null || Array.isArray(v)) {
          throw new Error(
            `供应商「${label}」的模型「${modelId}」映射键 "${k}" 必须是 JSON 对象`,
          );
        }
      }

      const ctx = Number(m.contextWindow);
      const max = Number(m.maxTokens);

      return {
        id: modelId,
        enabled: m.enabled !== false,
        contextWindow: Number.isFinite(ctx) && ctx > 0 ? ctx : undefined,
        maxTokens: Number.isFinite(max) && max > 0 ? max : undefined,
        reasoningLevels: (m.levelsText || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        reasoningMap,
      };
    });

    return {
      id,
      name: p.name.trim() || id,
      enabled: p.enabled !== false,
      baseUrl,
      apiKey: p.apiKey,
      models,
    };
  });
}

async function save() {
  if (loading.value || loadError.value || saving.value) return;
  saveError.value = "";

  let payload;
  try {
    payload = buildValidatedPayload();
  } catch (e) {
    saveError.value = e.message;
    return;
  }

  saving.value = true;
  try {
    await api.saveModels(payload);
    await loadModels();
    notify("success", "模型配置已保存");
    emit("update:open", false);
  } catch (e) {
    saveError.value = String(e.message || e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="emit('update:open', $event)">
    <DialogContent
      class="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
    >
      <DialogHeader class="flex-none border-b px-6 py-4">
        <DialogTitle>模型设置（BYOK）</DialogTitle>
        <DialogDescription class="text-xs leading-relaxed">
          配置保存在服务端
          <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
            data/models.json
          </code>
          。选择串格式为
          <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
            id/model
          </code>
          ，推理等级将按映射表透传到请求体。
        </DialogDescription>
      </DialogHeader>

      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <div
          v-if="loading"
          class="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground"
        >
          <Loader2Icon class="size-4 animate-spin" />
          <span>正在加载模型配置…</span>
        </div>

        <!-- 修复：拉取失败时阻断保存并允许重试，防止空列表误覆盖服务端配置 -->
        <div
          v-else-if="loadError"
          class="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/35 bg-destructive/5 px-4 py-10 text-center"
        >
          <AlertCircleIcon class="size-6 text-destructive" />
          <p class="text-xs font-medium text-destructive">{{ loadError }}</p>
          <Button
            variant="outline"
            size="sm"
            class="h-7 gap-1.5 text-xs"
            @click="fetchProviders"
          >
            <RefreshCwIcon class="size-3" />
            <span>重新加载</span>
          </Button>
        </div>

        <template v-else>
          <div
            v-if="!list.length"
            class="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed py-10 text-center"
          >
            <ServerIcon class="size-6 text-muted-foreground/60" />
            <p class="text-sm font-medium">尚未配置自定义供应商</p>
            <p class="text-xs text-muted-foreground">
              点击下方按钮添加 OpenAI 兼容或专属接口供应商
            </p>
          </div>

          <ProviderCard
            v-for="(p, pi) in list"
            :key="p._uid"
            :provider="p"
            :collapsed="Boolean(collapsed[p._uid])"
            @toggle-collapse="collapsed[p._uid] = !collapsed[p._uid]"
            @remove="removeProvider(pi)"
            @add-model="addModel(p)"
            @remove-model="removeModel(p, $event)"
          />

          <Button
            type="button"
            variant="outline"
            size="sm"
            class="h-9 w-full gap-1.5 border-dashed text-xs"
            @click="addProvider"
          >
            <PlusIcon class="size-3.5" />
            <span>添加供应商</span>
          </Button>
        </template>
      </div>

      <DialogFooter
        class="mx-0 mb-0 flex-none flex-col gap-2 border-t bg-muted/20 px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <p
          v-if="saveError"
          role="alert"
          class="text-xs font-medium text-destructive sm:max-w-[65%]"
        >
          {{ saveError }}
        </p>
        <div v-else class="hidden sm:block"></div>

        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="emit('update:open', false)">
            取消
          </Button>
          <Button
            :disabled="loading || Boolean(loadError) || saving"
            @click="save"
          >
            {{ saving ? "保存中…" : "保存配置" }}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
