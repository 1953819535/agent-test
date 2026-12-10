<!-- src/components/settings/ModelEditorRow.vue -->
<script setup>
import { computed, useId } from "vue";
import { Trash2Icon, WandSparklesIcon } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const props = defineProps({
  model: { type: Object, required: true },
});

const emit = defineEmits(["remove"]);

const idFieldId = useId();
const ctxFieldId = useId();
const maxFieldId = useId();
const enabledFieldId = useId();
const levelsFieldId = useId();
const mapFieldId = useId();

const parsedLevels = computed(() =>
  (props.model.levelsText || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const mapValidationError = computed(() => {
  try {
    const parsed = JSON.parse(props.model.mapText || "{}");
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return "必须是 JSON 对象";
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== "object" || v === null || Array.isArray(v)) {
        return `字段 "${k}" 的值必须是对象，如 {"reasoning_effort":"${k}"}`;
      }
    }
    return "";
  } catch (e) {
    return `JSON 语法错误：${e.message}`;
  }
});

function generateTemplateFromLevels() {
  if (!parsedLevels.value.length) return;
  let base = {};
  try {
    const existing = JSON.parse(props.model.mapText || "{}");
    if (existing && typeof existing === "object" && !Array.isArray(existing)) {
      base = { ...existing };
    }
  } catch {
    base = {};
  }
  for (const level of parsedLevels.value) {
    if (!base[level]) base[level] = { reasoning_effort: level };
  }
  props.model.mapText = JSON.stringify(base, null, 2);
}

function formatJson() {
  if (mapValidationError.value) return;
  const parsed = JSON.parse(props.model.mapText || "{}");
  props.model.mapText = JSON.stringify(parsed, null, 2);
}
</script>

<template>
  <div class="space-y-2.5 rounded-lg border bg-muted/25 p-3">
    <div class="flex flex-wrap items-end gap-2.5">
      <div class="min-w-36 flex-1 space-y-1">
        <Label :for="idFieldId" class="text-[11px] text-muted-foreground">
          模型 ID <span class="text-destructive">*</span>
        </Label>
        <Input
          :id="idFieldId"
          v-model="props.model.id"
          class="h-8 font-mono text-xs"
          placeholder="如 gpt-4o"
        />
      </div>

      <div class="w-24 space-y-1">
        <Label :for="ctxFieldId" class="text-[11px] text-muted-foreground">
          上下文窗口
        </Label>
        <Input
          :id="ctxFieldId"
          v-model="props.model.contextWindow"
          class="h-8 text-xs"
          type="number"
          min="1"
          placeholder="128000"
        />
      </div>

      <div class="w-24 space-y-1">
        <Label :for="maxFieldId" class="text-[11px] text-muted-foreground">
          最大输出
        </Label>
        <Input
          :id="maxFieldId"
          v-model="props.model.maxTokens"
          class="h-8 text-xs"
          type="number"
          min="1"
          placeholder="8192"
        />
      </div>

      <div class="flex h-8 items-center gap-2 pb-0.5">
        <div class="flex items-center gap-1.5">
          <Checkbox :id="enabledFieldId" v-model="props.model.enabled" />
          <Label :for="enabledFieldId" class="cursor-pointer text-xs">
            启用
          </Label>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="size-7 text-muted-foreground hover:text-destructive"
          title="删除模型"
          aria-label="删除模型"
          @click="emit('remove')"
        >
          <Trash2Icon class="size-3.5" />
        </Button>
      </div>
    </div>

    <div class="space-y-1">
      <Label :for="levelsFieldId" class="text-[11px] text-muted-foreground">
        推理等级（逗号分隔，从低到高）
      </Label>
      <Input
        :id="levelsFieldId"
        v-model="props.model.levelsText"
        class="h-8 text-xs"
        placeholder="如 low, medium, high"
      />
    </div>

    <div class="space-y-1">
      <div class="flex items-center justify-between gap-2">
        <Label :for="mapFieldId" class="text-[11px] text-muted-foreground">
          推理参数映射（JSON）
        </Label>
        <div class="flex items-center gap-1">
          <Button
            v-if="parsedLevels.length"
            type="button"
            variant="ghost"
            size="xs"
            class="h-5 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
            @click="generateTemplateFromLevels"
          >
            <WandSparklesIcon class="size-2.5" />
            <span>按等级生成</span>
          </Button>
          <Button
            v-if="!mapValidationError"
            type="button"
            variant="ghost"
            size="xs"
            class="h-5 px-1.5 text-[10px] text-muted-foreground hover:text-foreground"
            @click="formatJson"
          >
            格式化
          </Button>
        </div>
      </div>

      <Textarea
        :id="mapFieldId"
        v-model="props.model.mapText"
        class="min-h-16 font-mono text-[11px] leading-relaxed"
        :aria-invalid="Boolean(mapValidationError)"
        rows="2"
        placeholder='{"low":{"reasoning_effort":"low"},"high":{"reasoning_effort":"high"}}'
      />

      <p v-if="mapValidationError" class="text-[11px] text-destructive">
        {{ mapValidationError }}
      </p>
    </div>
  </div>
</template>
