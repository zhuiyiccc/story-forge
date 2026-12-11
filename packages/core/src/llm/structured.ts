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
      const parsed = options.schema.safeParse(parsedJson);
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
          "你是一个严格的 JSON 修复器。根据报错信息修正给定 JSON 的语法与字段类型/缺失项，仅输出合法的纯 JSON 对象，禁止输出任何解释、注释或 Markdown 代码块。",
      },
      {
        role: "user",
        content: [
          "【期望 JSON 结构说明】",
          options.schemaHint,
          "",
          "【校验错误明细】",
          lastErrorText,
          "",
          "【待修复的原始输出】",
          rawText,
          "",
          "请保持原有业务含义不变，仅修复结构错误并输出合法 JSON：",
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
