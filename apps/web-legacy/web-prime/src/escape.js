/**
 * 唯一的 HTML 转义实现：所有 v-html 路径（markdown / confirm 预览）共用。
 * 字符集与兜底写法只有一处，任一路径要收紧时不会漏掉另一份。
 */
export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
