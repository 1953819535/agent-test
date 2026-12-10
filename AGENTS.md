# agent-test 项目须知（供本仓库内运行的 agent 阅读，`agentsMemo` 会并入系统提示词）

最小 Agent 学习项目：pnpm workspace = `packages/core`（引擎）+ `apps/server`（HTTP/SSE）+ `apps/web`（Vue 3）。
定位是练习/参考实现：核心逻辑保持最小可行，宁可单文件可读，不做预防性抽象。

## 常用命令

- `pnpm test` —— 类型检查 + e2e 全量回归（stub 网关，不消耗真实配额，改动后必跑）
- `pnpm start` —— server（3000）+ vite（5173，代理 /api）并行；`pnpm serve` —— 只起 server
- `pnpm dev "问题"` —— 终端 CLI 聊天（不带参数会打印用法并退出）
- `pnpm web:build` —— 构建前端到 apps/web/dist（server 优先伺服 dist）
- `pnpm --filter @agent/server exec tsx scripts/demo-ui.mjs` —— stub 演示（浏览器 UI 验证用，不耗配额）
- 日志分析工具：让 agent 调用 `analyze_logs`

## 结构约定

- 引擎循环在 `packages/core/src/agent.ts`（单文件内聚：提示词/主循环/校验/spawn 工具是有意为之，不要拆散）
- 终止协议：自然终止（纯文本 = 收尾），无 finish 工具；防"只表态不行动"靠
  ①系统提示词收尾规则 ②目标完成校验（`goal_continuation`/`goal_verify_result` 事件）
- 事件契约：`tool_result` 的策略拒绝带 `code:"policy"`，前端/日志统计读字段，不猜文案
- 历史协议合法性优先级最高：tool 结果必须紧跟对应 assistant tool_calls；hidden 消息进模型不进回看

## 禁区与注意

- `logs/`、`.env` 不提交；`.env` 从 `.env.example` 复制
- 改 agent.ts 核心循环后必跑 `pnpm test`；改动事件结构要同步 web 的 reducer（store.js）与 log-report
- 安全边界：文件类工具受工作区沙箱约束（AGENT_ALLOWED_ROOTS 白名单），**run_command 不受沙箱约束**——
  在本仓库内跑 shell 命令前先确认影响面
- git checkpoint 机制会用 `git add -A` 提交工作区：自己先提交好再让 agent 跑会改文件的任务
