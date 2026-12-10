/**
 * 配置模块：CLI（main.ts）和 Web 服务（server.ts）共用
 */

import fs from "node:fs";

import { findUp } from "./paths.js";

/** 极简 .env 解析：只认 KEY=VALUE 行，不覆盖已有的环境变量 */
export function loadEnvFile(file = ".env"): void {
  const envPath = findUp(file);
  if (!envPath) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(\w+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

export interface LLMConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** 单次请求超时（毫秒）。没有它，网络一断请求会永远挂着 */
  timeoutMs: number;
  /**
   * 附加请求体字段（模型配置里的"推理参数映射"等）：原样合并进 chat/completions 请求体。
   * 各家模型的推理方言不硬编码在引擎里——reasoning_effort / thinking.budget_tokens /
   * enable_thinking 都由配置注入，引擎保持单协议（chat-completions）+ 透传
   */
  extraBody?: Record<string, unknown>;
}

export function loadConfig(): LLMConfig {
  loadEnvFile();
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    throw new Error("缺少 LLM_API_KEY：请在 .env 里填入 Coding Plan 的 Key");
  }
  return {
    apiKey,
    baseUrl:
      process.env.LLM_BASE_URL ?? "https://open.bigmodel.cn/api/coding/paas/v4",
    model: process.env.LLM_MODEL ?? "glm-5.2",
    // 带思考的模型一轮可能很久（实测重思考轮 67s+，复杂任务会超 3 分钟），默认 5 分钟；
    // || 兜底防 NaN/0，下限 5s 防手滑写死过短
    timeoutMs: Math.max(5_000, Number(process.env.LLM_TIMEOUT_MS) || 300_000),
  };
}
