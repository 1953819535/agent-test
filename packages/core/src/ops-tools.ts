/**
 * 操作类工具：写文件、精确编辑、执行命令、git 检查点/对比/回滚。
 *
 * 全部标记 dangerous=true，受权限模式控制（readonly 禁用 / confirm 需批准 / auto 放行）。
 * 安全设计：
 *   - 路径沙箱：文件操作的路径经 ctx.sandbox 限定在会话工作区内；
 *     run_command 仅以 cwd 限定起点，shell 本身可访问任意路径，不构成隔离（真隔离需进程级沙箱）
 *   - git 检查点：首次写操作前自动提交当前状态（每个"工作区+会话"一份），git_rollback 一键撤销
 *   - 输出截断：命令输出超长时截断，防止撑爆上下文
 */

import { mkdir, readFile, readdir, rmdir, stat as fsStat, unlink, writeFile } from "node:fs/promises";
import { exec, execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

import type { Tool, ToolContext } from "./tools.js";
import { logEvent } from "./logger.js";

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

const cut = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max)}\n...(已截断，原始 ${s.length} 字符)` : s;

/** 在指定目录执行一个 git 子命令（参数数组形式，不走 shell，避免命令注入） */
async function git(
  cwd: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("git", args, {
      cwd,
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? String((e as Error).message),
    };
  }
}

// ---------- git 检查点：agent 首次改动前的状态快照 ----------

/** 检查点按"工作区 + 会话"分键：多会话共用同一工作区时互不覆盖（rollback 不误伤其他会话的改动） */
function checkpointKey(ctx: ToolContext): string {
  return `${ctx.sandbox.root}\u0000${ctx.sessionId ?? ""}`;
}

/** 每个"工作区+会话"一份检查点：键 → 首次改动前的提交 hash */
const checkpoints = new Map<string, string>();
/** 检查点创建中的 Promise：同键并发写工具复用它，避免重复/并发的 git 操作 */
const inflightCheckpoints = new Map<string, Promise<string | null>>();

/**
 * 首次写操作前调用一次：把当前改动提交为检查点。
 * 之后 git_rollback 回到这个点 = 撤销 agent 在该工作区/会话内做的所有改动。
 *
 * ⚠ 路径限定是硬要求：git 会从 cwd 向上找仓库根，本机仓库根可能停在用户主目录
 * （包含工作区之外的文件），所有 git 操作必须用 "-- ." 限定在工作区子目录内，
 * 否则 git add -A 会把主目录里的其他文件卷进暂存区。
 * 返回检查点 hash；创建失败返回 null（调用方应在结果里提示无法回滚）。
 */
async function ensureCheckpoint(ctx: ToolContext): Promise<string | null> {
  const key = checkpointKey(ctx);
  const saved = checkpoints.get(key);
  if (saved) return saved;
  // 同一轮的并发写工具（提示词鼓励"新建多个文件一轮内发完"）会同时走到这里：
  // 缓存"进行中的 Promise"而不是只缓存结果，让它们复用同一次 git 操作——
  // 否则两次 git add 并发会在 Windows 上撞 index.lock，检查点静默失败、回滚能力丢失
  const running = inflightCheckpoints.get(key);
  if (running) return running;
  const p = createCheckpoint(ctx).finally(() => inflightCheckpoints.delete(key));
  inflightCheckpoints.set(key, p);
  return p;
}

/** 真正的检查点创建：同会话的并发调用经 ensureCheckpoint 去重，这里只会被执行一次 */
async function createCheckpoint(ctx: ToolContext): Promise<string | null> {
  const sandbox = ctx.sandbox;
  await git(sandbox.root, ["add", "-A", "--", "."]);
  const before = await git(sandbox.root, ["rev-parse", "HEAD"]);
  // commit 也带 pathspec：外层仓库（本机仓库根可能停在用户主目录）里已暂存的工作区外
  // 改动不能被卷进检查点提交，仓库钩子也只在该路径上触发
  const commit = await git(sandbox.root, [
    "commit",
    "-m",
    "chore: agent checkpoint (auto)",
    "--",
    ".",
  ]);
  const head = await git(sandbox.root, ["rev-parse", "HEAD"]);
  if (head.code !== 0) {
    logEvent("git_checkpoint_failed", {
      workspace: sandbox.root,
      reason: (head.stderr || commit.stderr || "unknown").slice(0, 200),
    });
    return null;
  }
  const hash = head.stdout.trim();
  const beforeHash = before.code === 0 ? before.stdout.trim() : "";
  // 没有产生新提交：工作区本来就干净时 HEAD 仍是有效回滚点；
  // 否则说明 commit 失败（缺 user.name / 钩子拒绝等），不能承诺"改动保存在检查点里"
  if (hash === beforeHash) {
    const dirty = await git(sandbox.root, ["status", "--porcelain", "--", "."]);
    if (dirty.stdout.trim()) {
      logEvent("git_checkpoint_failed", {
        workspace: sandbox.root,
        reason: (commit.stderr || commit.stdout || "commit 未产生新提交").slice(0, 200),
      });
      return null;
    }
  }
  checkpoints.set(checkpointKey(ctx), hash);
  logEvent("git_checkpoint", {
    workspace: sandbox.root,
    commit: hash,
    commitMade: hash !== beforeHash,
  });
  return hash;
}

// ---------- 工具定义 ----------

const writeFileTool: Tool = {
  name: "write_file",
  dangerous: true,
  description:
    "在工作区内新建或覆盖一个文本文件。首次写操作前会自动创建 git 检查点（可用 git_diff 查看、git_rollback 回滚）",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description: "相对工作区根目录的路径，如 test/demo.txt",
      },
      content: { type: "string", description: "要写入的完整内容" },
    },
    required: ["path", "content"],
  },
  async execute(args, ctx) {
    const filePath = ctx.sandbox.safePath(String(args.path ?? ""));
    const content = String(args.content ?? "");
    const checkpoint = await ensureCheckpoint(ctx);
    await mkdir(path.dirname(filePath), { recursive: true });
    const existed = await readFile(filePath, "utf8")
      .then(() => true)
      .catch(() => false);
    await writeFile(filePath, content, "utf8");
    const rel = ctx.sandbox.rel(filePath);
    logEvent("file_write", { path: rel, chars: content.length });
    return (
      `已${existed ? "覆盖" : "新建"} ${rel}（${content.length} 字符 / ${content.split("\n").length} 行）` +
      (checkpoint ? "" : "\n⚠ git 检查点创建失败，本次改动无法用 git_rollback 回滚")
    );
  },
};

const editFileTool: Tool = {
  name: "edit_file",
  dangerous: true,
  description:
    "精确编辑工作区内的文件：把 oldText（必须与文件内容完全一致且在文件中唯一）替换为 newText。找不到或不唯一时报错，不会写入",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对工作区根目录的路径" },
      oldText: {
        type: "string",
        description: "要被替换的原文（含缩进换行，必须精确且唯一）",
      },
      newText: { type: "string", description: "替换后的新文本" },
    },
    required: ["path", "oldText", "newText"],
  },
  async execute(args, ctx) {
    const filePath = ctx.sandbox.safePath(String(args.path ?? ""));
    const oldText = String(args.oldText ?? "");
    const newText = String(args.newText ?? "");
    if (!oldText) return "错误：oldText 不能为空";
    const original = await readFile(filePath, "utf8").catch(() => null);
    if (original === null) return `错误：文件不存在：${args.path}`;

    const hits = original.split(oldText).length - 1;
    if (hits === 0) {
      return "错误：未在文件中找到 oldText。它必须与文件内容逐字符一致（含缩进、换行）。可先用 read_file 确认原文";
    }
    if (hits > 1) {
      return `错误：oldText 匹配到 ${hits} 处。请在 oldText 前后多带一些上下文，使其在文件中唯一`;
    }

    const checkpoint = await ensureCheckpoint(ctx);
    await writeFile(filePath, original.replace(oldText, () => newText), "utf8");
    const rel = ctx.sandbox.rel(filePath);
    logEvent("file_edit", { path: rel });
    return (
      `已编辑 ${rel}：替换 1 处（${oldText.length} → ${newText.length} 字符）` +
      (checkpoint ? "" : "\n⚠ git 检查点创建失败，本次改动无法用 git_rollback 回滚")
    );
  },
};

const runCommandTool: Tool = {
  name: "run_command",
  dangerous: true,
  description:
    "在工作区根目录执行一条 shell 命令（如 node、pnpm、git），返回退出码和输出。超时默认 60s，可用 timeoutSec 调大（最大 300，装依赖、跑构建等慢命令请主动调大）。输出超长会截断",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "要执行的命令行，如 pnpm typecheck" },
      timeoutSec: {
        type: "number",
        description: "可选，超时秒数，默认 60，最大 300",
      },
    },
    required: ["command"],
  },
  async execute(args, ctx) {
    const command = String(args.command ?? "").trim();
    if (!command) return "错误：command 不能为空";
    // 防非数字输入（"60s"/"两分钟"）产生 NaN：NaN 会穿过 clamp，NaN*1000 传给 exec 抛 ERR_OUT_OF_RANGE
    const timeoutSec = Math.min(300, Math.max(5, Number(args.timeoutSec) || 60));

    let stdout = "";
    let stderr = "";
    let code: number | string = "?";
    let killed = false;
    try {
      const r = await execAsync(command, {
        cwd: ctx.sandbox.root,
        timeout: timeoutSec * 1000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      });
      stdout = r.stdout;
      stderr = r.stderr;
      code = 0;
    } catch (e) {
      const err = e as {
        code?: number | string;
        stdout?: string;
        stderr?: string;
        killed?: boolean;
        message: string;
      };
      stdout = err.stdout ?? "";
      stderr = err.stderr ?? "";
      killed = err.killed === true;
      code = err.code ?? err.message.slice(0, 80);
    }

    logEvent("command_run", { command: command.slice(0, 200), code });
    // 非零退出码不是工具错误——输出本身就是喂给模型修 bug 的原料，照常返回
    return (
      `退出码 ${code}${killed ? `（${timeoutSec}s 超时被终止，可用 timeoutSec 参数调大后重试）` : ""}\n` +
      `[stdout]\n${cut(stdout, 6000)}` +
      (stderr ? `\n[stderr]\n${cut(stderr, 2000)}` : "")
    );
  },
};

const gitDiffTool: Tool = {
  name: "git_diff",
  dangerous: false,
  description:
    "查看工作区当前未提交的差异：git status --porcelain 列变更清单（?? 为新文件）+ git diff HEAD 看已跟踪文件改动，超过 8KB 截断。只读：不改工作树（git 可能刷新自身索引）",
  parameters: { type: "object", properties: {} },
  async execute(_args, ctx) {
    // 只读实现：旧版用 `git add --intent-to-add` 让新文件进 diff——那会写 index，
    // 在 readonly 模式下属于副作用，已废弃。新文件的差异用 read_file 查看。
    // "-- ." 限定工作区：外层仓库（本机仓库根可能停在用户主目录）的改动不进入结果
    const status = await git(ctx.sandbox.root, ["status", "--porcelain", "--", "."]);
    const diff = await git(ctx.sandbox.root, ["diff", "HEAD", "--", "."]);
    if (!status.stdout.trim() && !diff.stdout.trim()) {
      return "当前没有未提交的改动";
    }
    return (
      `变更文件（status --porcelain，?? 为未跟踪新文件）：\n${cut(status.stdout, 3000)}\n` +
      (diff.stdout.trim()
        ? `\n已跟踪文件的改动（diff HEAD）：\n${cut(diff.stdout, 8000)}`
        : "\n（变更全是新文件，不产生 diff，用 read_file 查看内容）")
    );
  },
};

const gitRollbackTool: Tool = {
  name: "git_rollback",
  dangerous: true,
  description:
    "回滚到本工作区首次改动前的检查点：恢复 agent 改动过的已有文件（agent 新建的文件不会被删除，需手动清理；你自己此前的改动保存在检查点提交里，不会丢失）",
  parameters: { type: "object", properties: {} },
  async execute(_args, ctx) {
    const hash = checkpoints.get(checkpointKey(ctx));
    if (!hash) {
      return "错误：本工作区还没有创建过回滚点（尚未发生过写操作）";
    }
    // "-- ." 限定只回滚工作区子目录（外层仓库可能包含工作区之外的文件）。
    // 不能用 `git reset --hard <hash> -- .`：git 对 hard reset 携带 pathspec 会直接报
    // "Cannot do hard reset with paths"（实测发现的 bug）。
    // `git checkout <hash> -- .` 同时更新 index 与工作树，且只作用于该路径范围。
    const r = await git(ctx.sandbox.root, ["checkout", hash, "--", "."]);
    if (r.code !== 0) {
      return `错误：回滚失败：${r.stderr.slice(0, 300)}`;
    }
    logEvent("git_rollback", { workspace: ctx.sandbox.root, commit: hash });
    return `已回滚到检查点 ${hash.slice(0, 8)}，agent 的未提交改动已全部撤销`;
  },
};

const deleteFileTool: Tool = {
  name: "delete_file",
  dangerous: true,
  description:
    "删除工作区内的一个文件（或空目录；非空目录拒绝，防误伤）。删除前自动创建 git 检查点，已提交过的内容误删后可用 git_rollback 恢复",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对工作区根目录的路径" },
    },
    required: ["path"],
  },
  async execute(args, ctx) {
    const filePath = ctx.sandbox.safePath(String(args.path ?? ""));
    const st = await fsStat(filePath).catch(() => null);
    if (!st) return `错误：文件不存在：${args.path}`;
    if (st.isDirectory()) {
      const entries = await readdir(filePath);
      if (entries.length > 0) {
        return `错误：${args.path} 是非空目录（${entries.length} 项）。delete_file 只删文件或空目录；确要递归删除请先向用户说明，再用 run_command 执行`;
      }
    }
    const checkpoint = await ensureCheckpoint(ctx);
    if (st.isDirectory()) await rmdir(filePath);
    else await unlink(filePath);
    const rel = ctx.sandbox.rel(filePath);
    logEvent("file_delete", { path: rel, dir: st.isDirectory() });
    return (
      `已删除 ${rel}` +
      (checkpoint ? "" : "\n⚠ git 检查点创建失败，本次删除无法用 git_rollback 恢复")
    );
  },
};

export const opsTools: Tool[] = [
  writeFileTool,
  editFileTool,
  runCommandTool,
  gitDiffTool,
  gitRollbackTool,
  deleteFileTool,
];
