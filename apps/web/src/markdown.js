/** 迷你 Markdown 渲染：标题 / 加粗 / 行内码 / 代码块 / 列表 / 表格 / 段落 */

import { escapeHtml } from "./escape.js";

/** 行内格式：`代码` / **加粗** / 链接 / 裸 URL（先转义 HTML 再替换） */
function inline(s) {
  let out = escapeHtml(s);

  // 占位符：\u0000 是模型可控字符，用随机 key 防止输出内容碰巧命中哨兵。
  // 代码 span / 链接 / 裸 URL 全部先占位再还原——链接必须占位，否则裸 URL 规则会
  // 二次匹配刚生成的 <a> 内部文本，产出"链接套链接"的嵌套标签
  const key = Math.random().toString(36).slice(2);
  const frags = [];
  const slot = (html) => {
    frags.push(html);
    return `\u0000${key}:${frags.length - 1}\u0000`;
  };

  out = out.replace(/`([^`]+)`/g, (_, c) => slot(`<code>${c}</code>`));

  out = out
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    // markdown 链接：只放行 http(s)，杜绝 javascript: 之类
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      (_, text, url) =>
        slot(`<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`),
    )
    // 裸 URL（前面不是引号/等号，避开已生成标签的属性）
    .replace(
      /(^|[^"'=\w])((?:https?:\/\/)[^\s<>"']+)/g,
      (_, pre, url) =>
        `${pre}${slot(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)}`,
    );

  const re = new RegExp(`\\u0000${key}:(\\d+)\\u0000`, "g");
  return out.replace(re, (_, i) => frags[Number(i)]);
}

export function renderMarkdown(src) {
  const lines = String(src ?? "").split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) buf.push(lines[i++]);
      i++;
      // 外面包一层 .pre-block：右上角挂复制按钮（点击行为由 ChatPanel 事件委托处理）
      out.push(
        `<div class="pre-block"><button class="pre-copy" type="button" data-copy="1">复制</button><pre><code>${escapeHtml(buf.join("\n"))}</code></pre></div>`,
      );
      continue;
    }

    if (/^\|.*\|/.test(line.trim())) {
      const rows = [];
      while (i < lines.length && /^\|.*\|/.test(lines[i].trim())) rows.push(lines[i++].trim());
      const cells = (r) => r.slice(1, -1).split("|").map((c) => c.trim());
      const isSep = (r) => /^[\s|:-]+$/.test(r);
      let html = "<table>";
      rows.forEach((r, idx) => {
        if (isSep(r)) return;
        const tag = rows.some(isSep) && idx === 0 ? "th" : "td";
        html += `<tr>${cells(r).map((c) => `<${tag}>${inline(c)}</${tag}>`).join("")}</tr>`;
      });
      out.push(html + "</table>");
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]))
        items.push(lines[i++].replace(/^\s*[-*]\s+/, ""));
      out.push(`<ul>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</ul>`);
      continue;
    }

    // 有序列表（1. / 1) 开头的连续行）——模型最爱用编号列表
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]))
        items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ""));
      out.push(`<ol>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</ol>`);
      continue;
    }

    if (line.trim() === "") {
      out.push("");
      i++;
      continue;
    }

    out.push(`<p>${inline(line)}</p>`);
    i++;
  }
  return out.join("\n");
}
