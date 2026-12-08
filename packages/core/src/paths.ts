/**
 * 共享路径工具：工作区根定位 + 会话沙箱 + 白名单校验。
 * 被 tools.ts、logger.ts、log-report.ts、ops-tools.ts、server.ts 共用。
 */

import fs from "node:fs";
import path from "node:path";

/** 从当前目录逐级向上找文件（最多 6 层：workspace 下脚本运行在包目录，配置文件在工作区根）；找不到返回 null */
export function findUp(name: string): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** 从当前目录向上找 pnpm-workspace.yaml；找不到就退回当前目录 */
export function workspaceRoot(): string {
  const found = findUp("pnpm-workspace.yaml");
  return found ? path.dirname(found) : process.cwd();
}

/** 沙箱边界 = 工作区根目录（启动目录在 workspace 下会因包而异，向上定位保证一致） */
export const PROJECT_ROOT = workspaceRoot();

// ---------- 会话工作区（沙箱）与白名单 ----------

export interface Sandbox {
  root: string;
  /** 相对路径 → 沙箱内绝对路径（越界抛错） */
  safePath(p: string): string;
  /** 绝对路径 → 相对沙箱根的展示路径 */
  rel(p: string): string;
}

/** 把一个目录变成会话沙箱：该会话的所有文件/命令操作都以它为根 */
export function createSandbox(root: string): Sandbox {
  const resolved = path.resolve(root);
  const sandbox: Sandbox = {
    root: resolved,
    safePath(p: string): string {
      const r = path.resolve(resolved, p);
      if (r !== resolved && !r.startsWith(resolved + path.sep)) {
        throw new Error(`路径超出工作区（${resolved}），已拒绝：${p}`);
      }
      return r;
    },
    rel(p: string): string {
      return path.relative(resolved, p);
    },
  };
  return sandbox;
}

/** 允许作为工作区的根目录白名单：.env 的 AGENT_ALLOWED_ROOTS（逗号分隔）；默认含本工作区 */
export function allowedRoots(): string[] {
  const env = process.env.AGENT_ALLOWED_ROOTS;
  const list = (env ?? "")
    .split(/[;,]/)
    .map((s) => path.resolve(s.trim()))
    .filter((s) => s.length > 0);
  const self = workspaceRoot();
  if (!list.includes(self)) list.push(self);
  return list;
}

/** dir 是否等于或位于 root 之内（Windows 路径不区分大小写，比较前先归一） */
function insideRoot(dir: string, root: string): boolean {
  const a = path.sep === "\\" ? dir.toLowerCase() : dir;
  const b = path.sep === "\\" ? root.toLowerCase() : root;
  return a === b || a.startsWith(b + path.sep.toLowerCase());
}

/** 校验用户输入的工作区目录：必须存在、是目录、且落在白名单内。返回绝对路径，失败抛错 */
export function resolveWorkspaceDir(input: string): string {
  const dir = path.resolve(String(input ?? "").trim());
  if (!dir) throw new Error("工作区目录不能为空");
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dir);
  } catch {
    throw new Error(`目录不存在：${dir}`);
  }
  if (!stat.isDirectory()) throw new Error(`不是目录：${dir}`);
  if (!allowedRoots().some((root) => insideRoot(dir, root))) {
    throw new Error(
      `目录不在允许范围内：${dir}。允许的根目录：${allowedRoots().join(" ; ")}`,
    );
  }
  return dir;
}
