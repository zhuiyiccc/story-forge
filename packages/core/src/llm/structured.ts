import type { ZodType } from "zod";
import type { AgentRole, ModelRoute, ProviderConfig } from "../schemas/index.js";
import {
  stripInlineThinkBlocks,
  type ChatMessage,
  type LLMCallResult,
  type LLMGateway,
} from "./gateway.js";

export interface StructuredGenerateOptions<T> {
  gateway: LLMGateway;
  role: AgentRole;
  messages: ChatMessage[];
  schema: ZodType<T>;
  schemaHint: string;
  maxRepairAttempts?: number;
  maxTokensOverride?: number;
  routeOverride?: ModelRoute;
  providerOverride?: ProviderConfig;
  /**
   * When true (default), semantic gate errors (`superRefine` custom issues) reuse
   * the original conversation prefix (benefiting from prompt prefix cache) so the
   * model can see full characters/outline/prior context while fixing story gates,
   * whereas pure JSON syntax/type errors use the lightweight context-free fixer.
   */
  preserveContextOnSemanticError?: boolean;
  label?: string;
}

export type StructuredRepairMode = "syntax" | "semantic";

export interface StructuredGenerateResult<T> {
  data: T;
  rawContent: string;
  reasoningContent?: string;
  repairAttempts: number;
  lastRepairMode?: StructuredRepairMode;
  lastCall: LLMCallResult;
}

function findBalancedJsonSlice(text: string): string | null {
  let startIdx = -1;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      if (startIdx !== -1) {
        inString = true;
      }
      continue;
    }

    if (ch === "{" || ch === "[") {
      if (startIdx === -1) {
        startIdx = i;
      }
      stack.push(ch === "{" ? "}" : "]");
    } else if (ch === "}" || ch === "]") {
      if (stack.length > 0 && stack[stack.length - 1] === ch) {
        stack.pop();
        if (stack.length === 0 && startIdx !== -1) {
          return text.slice(startIdx, i + 1);
        }
      }
    }
  }
  return null;
}

export function extractJsonText(raw: string): string {
  const trimmed = stripInlineThinkBlocks(raw).content;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) {
    const inner = fenced[1].trim();
    if (inner.startsWith("{") || inner.startsWith("[")) {
      return inner;
    }
  }
  const balanced = findBalancedJsonSlice(trimmed);
  if (balanced) {
    return balanced;
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/**
 * Recursively removes `null` and `undefined` object properties before Zod validation.
 * Many OpenAI-compatible JSON-mode models emit `"optionalField": null` instead of omitting
 * the key, which causes Zod `.optional()` fields to fail unnecessarily.
 */
export function stripNullObjectProperties(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripNullObjectProperties(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined) continue;
      out[k] = stripNullObjectProperties(v);
    }
    return out;
  }
  return value;
}

function formatZodError(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues
    .slice(0, 15)
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.map(String).join(".") : "<root>"}: ${issue.message}`)
    .join("\n");
}

export async function generateStructured<T>(
  options: StructuredGenerateOptions<T>,
): Promise<StructuredGenerateResult<T>> {
  const maxRepairAttempts = options.maxRepairAttempts ?? 2;
  const preserveContextOnSemanticError = options.preserveContextOnSemanticError ?? true;
  let activeMaxTokensOverride = options.maxTokensOverride;

  let callResult = await options.gateway.complete({
    role: options.role,
    messages: options.messages,
    jsonMode: true,
    maxTokensOverride: activeMaxTokensOverride,
    routeOverride: options.routeOverride,
    providerOverride: options.providerOverride,
    label: options.label,
  });

  let lastErrorText = "";
  let rawText = callResult.content;
  let lastRepairMode: StructuredRepairMode | undefined;

  for (let repairAttempt = 0; repairAttempt <= maxRepairAttempts; repairAttempt++) {
    const jsonCandidate = extractJsonText(rawText);
    let hasSemanticGateError = false;
    try {
      const parsedJson: unknown = JSON.parse(jsonCandidate);
      const sanitizedJson = stripNullObjectProperties(parsedJson);
      const parsed = options.schema.safeParse(sanitizedJson);
      if (parsed.success) {
        return {
          data: parsed.data,
          rawContent: rawText,
          reasoningContent: callResult.reasoningContent,
          repairAttempts: repairAttempt,
          ...(lastRepairMode ? { lastRepairMode } : {}),
          lastCall: callResult,
        };
      }
      // An over-long list has to be condensed, which the format-only repair is told not to do.
      hasSemanticGateError = parsed.error.issues.some(
        (issue) => issue.code === "custom" || (issue.code === "too_big" && issue.origin === "array"),
      );
      lastErrorText = `Zod Schema 校验失败：\n${formatZodError(parsed.error)}`;
    } catch (err) {
      lastErrorText = `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`;
    }

    if (repairAttempt === maxRepairAttempts) {
      throw new Error(
        `Structured generation failed for role="${options.role}" (${options.label ?? "unnamed"}) after ${maxRepairAttempts} repair attempts.\n${lastErrorText}`,
      );
    }

    const useSemanticRepair = preserveContextOnSemanticError && hasSemanticGateError;
    lastRepairMode = useSemanticRepair ? "semantic" : "syntax";

    const repairMessages: ChatMessage[] = useSemanticRepair
      ? [
          ...options.messages,
          {
            role: "assistant",
            content: rawText,
          },
          {
            role: "user",
            content: [
              "你刚才输出的 JSON 触发了状态机语义门禁校验失败。请结合上方完整的世界观、人物档案、卷纲与前情上下文直接修正并重新输出完整 JSON（仅输出合法纯 JSON 对象，禁止解释、注释或 Markdown 代码块）：",
              "",
              "【门禁报错明细（必须逐条彻底满足）】",
              lastErrorText,
            ].join("\n"),
          },
        ]
      : [
          {
            role: "system",
            content:
              "你是一个严格的 JSON 修复器。根据报错信息修正给定 JSON 的语法、字段类型或缺失字段，仅输出合法的纯 JSON 对象，禁止输出任何解释、注释或 Markdown 代码块。",
          },
          {
            role: "user",
            content: [
              "【期望 JSON 结构说明】",
              options.schemaHint,
              "",
              "【校验错误明细（必须逐条彻底满足）】",
              lastErrorText,
              "",
              "【待修复的原始输出】",
              rawText,
              "",
              "请严格修复上述所有格式与字段错误，仅输出合法纯 JSON：",
            ].join("\n"),
          },
        ];

    if (callResult.finishReason === "length") {
      // Scale up token headroom by 50% (up to 32k) when JSON output was truncated by max_tokens
      const baseLimit = activeMaxTokensOverride ?? Math.max(8192, callResult.completionTokens);
      activeMaxTokensOverride = Math.min(32_768, Math.ceil(baseLimit * 1.5));
    }

    callResult = await options.gateway.complete({
      role: options.role,
      messages: repairMessages,
      jsonMode: true,
      temperatureOverride: useSemanticRepair ? 0.2 : 0.1,
      maxTokensOverride: activeMaxTokensOverride,
      routeOverride: options.routeOverride,
      providerOverride: options.providerOverride,
      label: `${options.label ?? options.role}:${lastRepairMode}-repair-${repairAttempt + 1}`,
    });
    rawText = callResult.content;
  }

  throw new Error("Unreachable structured generation state");
}
