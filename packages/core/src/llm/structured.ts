import type { ZodType } from "zod";
import type { AgentRole } from "../schemas/index.js";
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
  label?: string;
}

export interface StructuredGenerateResult<T> {
  data: T;
  rawContent: string;
  reasoningContent?: string;
  repairAttempts: number;
  lastCall: LLMCallResult;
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

  let callResult = await options.gateway.complete({
    role: options.role,
    messages: options.messages,
    jsonMode: true,
    maxTokensOverride: options.maxTokensOverride,
    label: options.label,
  });

  let lastErrorText = "";
  let rawText = callResult.content;

  for (let repairAttempt = 0; repairAttempt <= maxRepairAttempts; repairAttempt++) {
    const jsonCandidate = extractJsonText(rawText);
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
          lastCall: callResult,
        };
      }
      lastErrorText = `Zod Schema 校验失败：\n${formatZodError(parsed.error)}`;
    } catch (err) {
      lastErrorText = `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`;
    }

    if (repairAttempt === maxRepairAttempts) {
      throw new Error(
        `Structured generation failed for role="${options.role}" (${options.label ?? "unnamed"}) after ${maxRepairAttempts} repair attempts.\n${lastErrorText}`,
      );
    }

    const repairMessages: ChatMessage[] = [
      {
        role: "system",
        content:
          "你是一个严格的 JSON 修复器与状态门禁执行器。根据报错信息修正给定 JSON 的语法、字段类型以及状态机门禁违规（如更换被冷却锁禁用的破局手段、落实超限反派退场或修正关键数值越界），仅输出合法的纯 JSON 对象，禁止输出任何解释、注释或 Markdown 代码块。",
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
          "请严格修复上述所有校验与门禁错误，仅输出合法纯 JSON：",
        ].join("\n"),
      },
    ];

    callResult = await options.gateway.complete({
      role: options.role,
      messages: repairMessages,
      jsonMode: true,
      temperatureOverride: 0.1,
      maxTokensOverride: options.maxTokensOverride,
      label: `${options.label ?? options.role}:repair-${repairAttempt + 1}`,
    });
    rawText = callResult.content;
  }

  throw new Error("Unreachable structured generation state");
}
