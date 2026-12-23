import type { ChatMode } from "../schemas/index.js";
import type { NovelRepository } from "../storage/novel-repository.js";
import { getChatToolDefinitions } from "./chat-tools/definitions.js";
import {
  executeReadOnlyChatTool,
  type ExecuteChatToolResult,
} from "./chat-tools/read-handlers.js";
import {
  applyChapterHunks,
  executeProposalChatTool,
} from "./chat-tools/proposal-builders.js";
import {
  applyChatProposal,
  restoreChatCheckpoint,
  type ApplyProposalResult,
} from "./chat-tools/proposal-apply.js";

export {
  getChatToolDefinitions,
  applyChapterHunks,
  applyChatProposal,
  restoreChatCheckpoint,
  type ExecuteChatToolResult,
  type ApplyProposalResult,
};

export async function executeChatToolCall(params: {
  repo: NovelRepository;
  toolName: string;
  rawArgs: string;
  mode: ChatMode;
}): Promise<ExecuteChatToolResult> {
  const { repo, toolName, rawArgs, mode } = params;
  let args: Record<string, unknown>;
  try {
    args = rawArgs.trim() ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  } catch (err) {
    return {
      ok: false,
      resultText: `参数 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      resultSummary: "参数解析失败",
    };
  }

  // Enforce mode permissions even if model hallucinates a write tool in ask mode
  const allowedNames = new Set(getChatToolDefinitions(mode).map((t) => t.function.name));
  if (!allowedNames.has(toolName)) {
    return {
      ok: false,
      resultText: `当前模式 (${mode}) 不允许调用工具 ${toolName}。`,
      resultSummary: `权限拦截 (${mode})`,
    };
  }

  const readResult = await executeReadOnlyChatTool(repo, toolName, args);
  if (readResult) return readResult;

  const proposalResult = await executeProposalChatTool(repo, toolName, args);
  if (proposalResult) return proposalResult;

  return {
    ok: false,
    resultText: `未知工具: ${toolName}`,
    resultSummary: `未知工具: ${toolName}`,
  };
}
