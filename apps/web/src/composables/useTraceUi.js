// src/composables/useTraceUi.js
import { inject, provide, reactive, ref } from "vue";

const TRACE_UI_KEY = Symbol("trace-ui");
const traceMaps = new WeakMap();

function getOverrideMap(trace) {
  if (!trace) return null;
  let map = traceMaps.get(trace);
  if (!map) {
    map = reactive(new Map());
    traceMaps.set(trace, map);
  }
  return map;
}

export function hasPendingConfirmInRow(row) {
  if (!row) return false;
  if (row.state === "confirm") return true;
  return (
    Array.isArray(row.children) &&
    row.children.some((child) => hasPendingConfirmInRow(child))
  );
}

export function isIssueRow(row) {
  if (!row || row.kind !== "tool") return false;
  if (
    row.state === "error" ||
    row.state === "rejected" ||
    row.state === "confirm"
  ) {
    return true;
  }
  return Array.isArray(row.children) && row.children.some((c) => isIssueRow(c));
}

export function provideTraceUi(traceRef) {
  const filter = ref("all"); // 'all' | 'tools' | 'issues'

  function isNodeOpen(row) {
    const map = getOverrideMap(traceRef.value);
    if (map?.has(row.id)) return map.get(row.id);
    return Boolean(row.open);
  }

  function setNodeOpen(row, open) {
    const map = getOverrideMap(traceRef.value);
    map?.set(row.id, Boolean(open));
  }

  function toggleNode(row) {
    setNodeOpen(row, !isNodeOpen(row));
  }

  function setAllExpanded(expand) {
    const trace = traceRef.value;
    const map = getOverrideMap(trace);
    if (!trace?.rows || !map) return;

    const walk = (rows) => {
      for (const row of rows) {
        if (row.kind === "think" || row.kind === "tool") {
          const keepForConfirm = !expand && hasPendingConfirmInRow(row);
          map.set(row.id, keepForConfirm ? true : expand);
        }
        if (Array.isArray(row.children) && row.children.length) {
          walk(row.children);
        }
      }
    };
    walk(trace.rows);
  }

  function filterRows(rows) {
    if (!Array.isArray(rows)) return [];
    if (filter.value === "tools") {
      return rows.filter((r) => r.kind === "tool");
    }
    if (filter.value === "issues") {
      return rows.filter(isIssueRow);
    }
    return rows;
  }

  const ctx = {
    filter,
    isNodeOpen,
    setNodeOpen,
    toggleNode,
    expandAll: () => setAllExpanded(true),
    collapseAll: () => setAllExpanded(false),
    filterRows,
  };

  provide(TRACE_UI_KEY, ctx);
  return ctx;
}

export function useTraceUi() {
  const ctx = inject(TRACE_UI_KEY, null);
  if (!ctx) {
    throw new Error("useTraceUi 必须在 TracePanel 提供的上下文中调用");
  }
  return ctx;
}
