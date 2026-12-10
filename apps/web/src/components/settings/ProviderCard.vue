<!-- src/components/settings/ProviderCard.vue -->
<script setup>
import { ref, useId } from "vue";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  Trash2Icon,
} from "@lucide/vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import ModelEditorRow from "./ModelEditorRow.vue";

const props = defineProps({
  provider: { type: Object, required: true },
  collapsed: { type: Boolean, default: false },
});

const emit = defineEmits([
  "toggle-collapse",
  "remove",
  "add-model",
  "remove-model",
]);

const showKey = ref(false);
const enableId = useId();
const nameId = useId();
const idFieldId = useId();
const urlId = useId();
const keyId = useId();
</script>

<template>
  <div class="rounded-xl border bg-card transition-colors">
    <div
      class="flex flex-wrap items-center gap-2 border-b bg-muted/25 px-4 py-2.5"
    >
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium focus-visible:outline-none"
        :aria-expanded="!props.collapsed"
        @click="emit('toggle-collapse')"
      >
        <ChevronRightIcon
          v-if="props.collapsed"
          class="size-4 flex-none text-muted-foreground"
        />
        <ChevronDownIcon
          v-else
          class="size-4 flex-none text-muted-foreground"
        />
        <span class="truncate">
          {{ props.provider.name || props.provider.id || "未命名供应商" }}
        </span>
        <span
          v-if="props.provider.id"
          class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-normal text-muted-foreground"
        >
          {{ props.provider.id }}
        </span>
        <span class="text-xs font-normal text-muted-foreground">
          ({{ props.provider.models.length }} 个模型)
        </span>
      </button>

      <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Switch :id="enableId" v-model="props.provider.enabled" />
        <Label :for="enableId" class="cursor-pointer text-xs font-normal">
          启用
        </Label>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        class="size-7 text-muted-foreground hover:text-destructive"
        title="删除该供应商及其模型"
        aria-label="删除供应商"
        @click="emit('remove')"
      >
        <Trash2Icon class="size-3.5" />
      </Button>
    </div>

    <div v-show="!props.collapsed" class="space-y-3 p-4">
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="space-y-1">
          <Label :for="nameId" class="text-xs text-muted-foreground">
            供应商名称
          </Label>
          <Input
            :id="nameId"
            v-model="props.provider.name"
            class="h-8 text-xs"
            placeholder="如 DeepSeek"
          />
        </div>

        <div class="space-y-1">
          <Label :for="idFieldId" class="text-xs text-muted-foreground">
            供应商 ID <span class="text-destructive">*</span>
          </Label>
          <Input
            :id="idFieldId"
            v-model="props.provider.id"
            class="h-8 font-mono text-xs"
            placeholder="如 deepseek"
          />
        </div>
      </div>

      <div class="space-y-1">
        <Label :for="urlId" class="text-xs text-muted-foreground">
          Base URL <span class="text-destructive">*</span>
        </Label>
        <Input
          :id="urlId"
          v-model="props.provider.baseUrl"
          class="h-8 font-mono text-xs"
          placeholder="https://api.example.com/v1"
        />
      </div>

      <div class="space-y-1">
        <Label :for="keyId" class="text-xs text-muted-foreground">
          API Key
        </Label>
        <div class="relative">
          <Input
            :id="keyId"
            v-model="props.provider.apiKey"
            class="h-8 pr-9 font-mono text-xs"
            :type="showKey ? 'text' : 'password'"
            placeholder="sk-..."
            autocomplete="new-password"
          />
          <button
            type="button"
            class="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-muted-foreground hover:text-foreground"
            :aria-label="showKey ? '隐藏 API Key' : '显示 API Key'"
            @click="showKey = !showKey"
          >
            <EyeOffIcon v-if="showKey" class="size-3.5" />
            <EyeIcon v-else class="size-3.5" />
          </button>
        </div>
      </div>

      <div class="space-y-2.5 pt-1">
        <div class="flex items-center justify-between">
          <span class="text-xs font-medium text-muted-foreground">
            模型列表
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            class="h-7 gap-1 px-2 text-xs"
            @click="emit('add-model')"
          >
            <PlusIcon class="size-3" />
            <span>添加模型</span>
          </Button>
        </div>

        <ModelEditorRow
          v-for="(m, mi) in props.provider.models"
          :key="m._uid"
          :model="m"
          @remove="emit('remove-model', mi)"
        />
      </div>
    </div>
  </div>
</template>
