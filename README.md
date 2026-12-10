# agent-test

最小 Agent 学习项目：用最少的代码实现一个能干活的编程 agent 的完整核心链路，作为参考实现用来对照真实产品（如 ZCode）的设计。

**定位**：练习 / 参考实现。核心逻辑保持最小可行，宁可单文件可读，不做预防性抽象。

## 架构

```
agent-test/
├── packages/core/     # 引擎：ReAct 循环、工具、LLM 调用、日志（纯 Node，无框架）
│   └── src/agent.ts   # 核心循环单文件内聚：系统提示词 / 主循环 / 目标校验 / spawn 工具
├── apps/server/       # HTTP/SSE 服务：会话管理、权限模式、事件流（无框架，原生 http）
├── apps/web/          # 前端：Vue 3 + Tailwind CSS + shadcn-vue（tweakcn "AstroVista" 主题，明暗双套），活动流轨迹面板
└── logs/              # 运行日志（jsonl，gitignore），analyze_logs 工具可分析
```

## 快速开始

```bash
pnpm install
cp .env.example .env    # 填 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
pnpm start              # server（3000）+ vite 开发服务（5173，代理 /api）并行
pnpm serve              # 只起 server（伺服已构建的 web/dist，默认 3000）
pnpm web:build          # 构建前端到 apps/web/dist
```

打开 http://localhost:5173（开发）或 http://localhost:3000（构建产物）即可对话。文件/命令类操作默认会弹批准框（confirm 模式）。

不消耗真实配额的验证：

```bash
pnpm test               # 类型检查 + e2e 全量回归（22 项断言，stub 网关）
pnpm --filter @agent/server exec tsx scripts/demo-ui.mjs   # stub 演示，浏览器打开 3100 端口（LLM_DELAY_MS 可调速）
```

## 核心设计

### 自然终止 + 目标完成校验

模型停止调用工具、只回纯文本 = 任务自然收尾，**没有 finish 工具**。
依据是同任务 A/B 实测：finish 强协议产生大量轮中纠偏（~18% 轮次浪费），自然终止一侧 0 纠偏完成。

自然终止的代价是模型可能"只表态不行动"（如回复"我先看一下项目结构"就停）。
防线有两条：

1. 系统提示词收尾规则（点破"纯文本会结束本轮、没有下一轮"）
2. **目标完成校验**（对齐 ZCode 的 `targetCompletionVerification`）：纯文本停住时，
   发起一次无工具的独立 LLM 校验，判 `{passed, reason, nextAction}`；
   未通过则注入 hidden 用户提醒续跑（`goal_continuation` 事件），上限 3 次，校验失败一律放行（fail-open）

### 刷新不中断

运行归属**服务端**而非连接：发起连接断开不影响运行；刷新后 `openSession` 检测到 `busy`
自动 attach，服务端回放 `runEvents` 再续流。取消只走显式 `POST /api/sessions/:id/stop`，
点停止即 abort 在途 LLM 请求（实测 ~500ms 返回），轮边界协作取消兜底。

### 活动流 UI

轨迹不按轮次分组——思考块、正文、工具卡片按发生顺序平铺（对齐 ZCode）；
轮数只在运行结束的 summary 统计里出现。`spawn_agent` 的子 agent 事件挂到对应调用行下，可展开。

### 子 agent（spawn_agent）

- 防线①：达到深度上限的层级**不再下发 spawn 工具**（连选项都看不见）
- 防线②：即便硬调，执行层返回"未知工具"，模型自纠
- 预算共享：已派生总数全树共享；子 agent 轮数取父级一半

### 权限模式

`readonly` / `confirm`（默认，危险工具弹批准框）/ `auto`。批准框可勾选"本会话允许"，累积进会话级免批清单。

## 环境变量

全部见 [.env.example](./.env.example)。必填三个：

| 变量 | 说明 |
|---|---|
| `LLM_BASE_URL` | OpenAI 兼容的 chat/completions 网关地址 |
| `LLM_API_KEY` | 网关令牌 |
| `LLM_MODEL` | 模型名 |

可选：`AGENT_MODE`（权限模式）、`PORT` / `HOST`（默认 127.0.0.1:3000，无鉴权，勿绑 0.0.0.0 暴露公网）、
`AGENT_MAX_STEPS`（轮数硬闸）、`AGENT_ALLOWED_ROOTS`（文件沙箱白名单）、`LLM_TIMEOUT_MS`、`AGENT_LOG_DIR`。

## 安全边界

- 文件类工具（读写/列目录）受工作区沙箱约束（`AGENT_ALLOWED_ROOTS` 白名单）
- **`run_command` 不受沙箱约束**——它能执行任意 shell 命令，这是能力也是边界，部署时自行评估
- 服务无鉴权：默认只监听本机

## 日志与分析

运行日志写 `logs/YYYY-MM-DD.jsonl`（每行一个事件：`llm_call` / `tool_call` / `turn_end` /
`goal_continuation` 等）。对话里让 agent 调用 `analyze_logs` 即可拿到轮次分布、出口分布、
目标校验统计、工具成功率、token 与缓存率等口径一致的报告。
