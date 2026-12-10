// src/composables/useModels.js
import { computed } from "vue";
import { findModelBySpec, setModelSpec, store } from "@/store.js";

export function useModels() {
  const enabledModels = computed(() => {
    const raw = store.providers.flatMap((p) =>
      p.enabled
        ? (p.models ?? [])
            .filter((m) => m.enabled)
            .map((m) => ({
              spec: `${p.id}/${m.id}`,
              id: m.id,
              providerId: p.id,
            }))
        : [],
    );

    const idCounts = raw.reduce((acc, item) => {
      acc[item.id] = (acc[item.id] ?? 0) + 1;
      return acc;
    }, {});

    return raw.map((item) => ({
      spec: item.spec,
      label:
        idCounts[item.id] > 1 ? `${item.id} (${item.providerId})` : item.id,
    }));
  });

  const hasSelection = computed(() => enabledModels.value.length > 0);
  const selected = computed(() => findModelBySpec(store.modelSpec));
  const rawBase = computed(() =>
    store.modelSpec ? store.modelSpec.split("$")[0] : "",
  );
  const modelBase = computed(() =>
    enabledModels.value.some((m) => m.spec === rawBase.value)
      ? rawBase.value
      : "",
  );
  const modelLevels = computed(
    () => selected.value?.model?.reasoningLevels ?? [],
  );
  const modelLevel = computed(() => selected.value?.level ?? "");

  function setModel(spec) {
    setModelSpec(spec || "");
  }

  function setLevel(level) {
    if (!modelBase.value) return;
    setModelSpec(
      level === "__default" ? modelBase.value : `${modelBase.value}$${level}`,
    );
  }

  return {
    enabledModels,
    hasSelection,
    modelBase,
    modelLevels,
    modelLevel,
    setModel,
    setLevel,
  };
}
