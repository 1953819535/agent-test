<script setup>
/**
 * 模型供应商设置（BYOK）：固定头部/底部 + 中间滚动表单 + 稳定列表 key + 清晰表单标签。
 */
import { onMounted, reactive, ref } from "vue";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  ServerIcon,
  Trash2Icon,
} from "@lucide/vue";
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
import { loadModels, notify } from "../store.js";

const emit = defineEmits(["close"]);
const list = reactive([]);
const error = ref("");
const saving = ref(false);
const showKeys = reactive({});
const collapsed = reactive({});

let uidCounter = 0;
const nextUid = () => ++uidCounter;

onMounted(async () => {
  try {
    const data = await api.models();
    for (const p of data.providers ?? []) list.push(toEditable(p));
  } catch {
    // 拉取失败则从空白列表开始
  }
});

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

function addProvider() {
  const uid = nextUid();
  collapsed[uid] = false;
  list.push({
    _uid: uid,
    id: "",
    name: "",
    enabled: true,
    baseUrl: "",
    apiKey: "",
    models: [],
  });
}
function removeProvider(i) {
  list.splice(i, 1);
}
function addModel(p) {
  p.models.push({
    _uid: nextUid(),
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
        if (
          typeof reasoningMap !== "object" ||
          reasoningMap === null ||
          Array.isArray(reasoningMap)
        ) {
          throw new Error("推理参数映射必须是 JSON 对象");
        }
        for (const [k, v] of Object.entries(reasoningMap)) {
          if (typeof v !== "object" || v === null || Array.isArray(v)) {
            throw new Error(
              `推理参数映射的 "${k}" 必须是对象（如 {"reasoning_effort":"high"}）`,
            );
          }
        }
        return {
          id: m.id.trim(),
          enabled: m.enabled !== false,
          contextWindow: Number(m.contextWindow) || undefined,
          maxTokens: Number(m.maxTokens) || undefined,
          reasoningLevels: m.levelsText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          reasoningMap,
        };
      }),
    }));
    if (payload.some((p) => !p.id || !p.baseUrl)) {
      throw new Error("每个供应商都需要填写 id 和 Base URL");
    }
  } catch (e) {
    error.value = `格式错误：${e.message}`;
    return;
  }

  saving.value = true;
  try {
    await api.saveModels(payload);
    await loadModels();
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
    <DialogContent
      class="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
    >
      <!-- 固定头部 -->
      <DialogHeader class="flex-none border-b px-6 py-4">
        <DialogTitle>模型设置（BYOK）</DialogTitle>
        <DialogDescription class="text-xs leading-relaxed">
          配置保存在服务端
          <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px]"
            >data/models.json</code
          >。选择串格式为
          <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px]"
            >id/model</code
          >，推理等级将按映射表透传到请求体。
        </DialogDescription>
      </DialogHeader>

      <!-- 可滚动表单体 -->
      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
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

        <div
          v-for="(p, pi) in list"
          :key="p._uid"
          class="rounded-xl border bg-card transition-colors"
        >
          <!-- 供应商标题栏 -->
          <div
            class="flex flex-wrap items-center gap-2 border-b bg-muted/25 px-4 py-2.5"
          >
            <button
              type="button"
              class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium focus-visible:outline-none"
              @click="collapsed[p._uid] = !collapsed[p._uid]"
            >
              <ChevronRightIcon
                v-if="collapsed[p._uid]"
                class="size-4 flex-none text-muted-foreground"
              />
              <ChevronDownIcon
                v-else
                class="size-4 flex-none text-muted-foreground"
              />
              <span class="truncate">{{
                p.name || p.id || "未命名供应商"
              }}</span>
              <span
                v-if="p.id"
                class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-normal text-muted-foreground"
              >
                {{ p.id }}
              </span>
              <span class="text-xs font-normal text-muted-foreground"
                >({{ p.models.length }} 个模型)</span
              >
            </button>

            <label
              class="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Switch v-model="p.enabled" />
              <span>启用</span>
            </label>

            <Button
              variant="ghost"
              size="icon"
              class="size-7 text-muted-foreground hover:text-destructive"
              title="删除该供应商及其模型"
              aria-label="删除供应商"
              @click="removeProvider(pi)"
            >
              <Trash2Icon class="size-3.5" />
            </Button>
          </div>

          <!-- 供应商表单主体 -->
          <div v-show="!collapsed[p._uid]" class="space-y-3 p-4">
            <div class="grid gap-3 sm:grid-cols-2">
              <div class="space-y-1">
                <Label class="text-xs text-muted-foreground">供应商名称</Label>
                <Input
                  v-model="p.name"
                  class="h-8 text-xs"
                  placeholder="如 DeepSeek"
                />
              </div>
              <div class="space-y-1">
                <Label class="text-xs text-muted-foreground"
                  >供应商 ID <span class="text-destructive">*</span></Label
                >
                <Input
                  v-model="p.id"
                  class="h-8 font-mono text-xs"
                  placeholder="如 deepseek"
                />
              </div>
            </div>

            <div class="space-y-1">
              <Label class="text-xs text-muted-foreground"
                >Base URL <span class="text-destructive">*</span></Label
              >
              <Input
                v-model="p.baseUrl"
                class="h-8 font-mono text-xs"
                placeholder="https://api.example.com/v1"
                aria-label="供应商 Base URL"
              />
            </div>

            <div class="space-y-1">
              <Label class="text-xs text-muted-foreground">API Key</Label>
              <div class="relative">
                <Input
                  v-model="p.apiKey"
                  class="h-8 pr-9 font-mono text-xs"
                  :type="showKeys[p._uid] ? 'text' : 'password'"
                  placeholder="sk-..."
                  aria-label="API Key"
                  autocomplete="new-password"
                />
                <button
                  type="button"
                  class="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-muted-foreground hover:text-foreground"
                  :aria-label="
                    showKeys[p._uid] ? '隐藏 API Key' : '显示 API Key'
                  "
                  @click="showKeys[p._uid] = !showKeys[p._uid]"
                >
                  <EyeOffIcon v-if="showKeys[p._uid]" class="size-3.5" />
                  <EyeIcon v-else class="size-3.5" />
                </button>
              </div>
            </div>

            <!-- 模型子列表 -->
            <div class="space-y-2.5 pt-1">
              <div class="flex items-center justify-between">
                <span class="text-xs font-medium text-muted-foreground"
                  >模型列表</span
                >
                <Button
                  variant="outline"
                  size="sm"
                  class="h-7 gap-1 px-2 text-xs"
                  @click="addModel(p)"
                >
                  <PlusIcon class="size-3" />
                  <span>添加模型</span>
                </Button>
              </div>

              <div
                v-for="(m, mi) in p.models"
                :key="m._uid"
                class="space-y-2.5 rounded-lg border bg-muted/25 p-3"
              >
                <div class="flex flex-wrap items-end gap-2.5">
                  <div class="min-w-36 flex-1 space-y-1">
                    <Label class="text-[11px] text-muted-foreground"
                      >模型 ID</Label
                    >
                    <Input
                      v-model="m.id"
                      class="h-8 font-mono text-xs"
                      placeholder="如 gpt-4o"
                    />
                  </div>
                  <div class="w-24 space-y-1">
                    <Label class="text-[11px] text-muted-foreground"
                      >上下文窗口</Label
                    >
                    <Input
                      v-model="m.contextWindow"
                      class="h-8 text-xs"
                      type="number"
                      placeholder="128000"
                    />
                  </div>
                  <div class="w-24 space-y-1">
                    <Label class="text-[11px] text-muted-foreground"
                      >最大输出</Label
                    >
                    <Input
                      v-model="m.maxTokens"
                      class="h-8 text-xs"
                      type="number"
                      placeholder="8192"
                    />
                  </div>
                  <div class="flex h-8 items-center gap-2 pb-0.5">
                    <label
                      class="flex cursor-pointer items-center gap-1.5 text-xs"
                    >
                      <Checkbox v-model="m.enabled" />
                      <span>启用</span>
                    </label>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="size-7 text-muted-foreground hover:text-destructive"
                      title="删除模型"
                      aria-label="删除模型"
                      @click="removeModel(p, mi)"
                    >
                      <Trash2Icon class="size-3.5" />
                    </Button>
                  </div>
                </div>

                <div class="space-y-1">
                  <Label class="text-[11px] text-muted-foreground"
                    >推理等级（逗号分隔，从低到高）</Label
                  >
                  <Input
                    v-model="m.levelsText"
                    class="h-8 text-xs"
                    placeholder="如 low, medium, high"
                  />
                </div>

                <div class="space-y-1">
                  <Label class="text-[11px] text-muted-foreground"
                    >推理参数映射（JSON）</Label
                  >
                  <Textarea
                    v-model="m.mapText"
                    class="min-h-16 font-mono text-[11px] leading-relaxed"
                    rows="2"
                    placeholder='{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"}}'
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          class="h-9 w-full gap-1.5 border-dashed text-xs"
          @click="addProvider"
        >
          <PlusIcon class="size-3.5" />
          <span>添加供应商</span>
        </Button>
      </div>

      <!-- 固定底部操作栏 -->
      <DialogFooter
        class="flex-none flex-col gap-2 border-t bg-muted/20 px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      >
        <p
          v-if="error"
          role="alert"
          class="text-xs font-medium text-destructive sm:max-w-[60%]"
        >
          {{ error }}
        </p>
        <div v-else class="hidden sm:block"></div>
        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="emit('close')">取消</Button>
          <Button :disabled="saving" @click="save">{{
            saving ? "保存中…" : "保存配置"
          }}</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
