import OpenAI from "openai";
import type {
  AgentRole,
  EngineEventListener,
  ModelRoute,
  NovelConfig,
  UsageStats,
} from "../schemas/index.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMCallRequest {
  role: AgentRole;
  messages: ChatMessage[];
  jsonMode?: boolean;
  maxTokensOverride?: number;
  temperatureOverride?: number;
  label?: string;
  signal?: AbortSignal;
}

export interface LLMCallResult {
  content: string;
  reasoningContent?: string;
  model: string;
  promptTokens: number;
  cacheHitTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  finishReason?: string;
}

export interface LLMGateway {
  complete(request: LLMCallRequest): Promise<LLMCallResult>;
  getUsage(): UsageStats;
  loadUsage(usage: UsageStats): void;
  setEventListener(listener?: EngineEventListener): void;
  setAbortSignal?(signal?: AbortSignal): void;
}

export class BudgetExceededError extends Error {
  constructor(
    public readonly spentUsd: number,
    public readonly limitUsd: number,
  ) {
    super(
      `Budget limit exceeded: spent $${spentUsd.toFixed(4)} >= limit $${limitUsd.toFixed(4)}`,
    );
    this.name = "BudgetExceededError";
  }
}

interface ExtendedUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  };
}

interface ExtendedMessage {
  content?: string | null;
  reasoning_content?: string | null;
}

const DEFAULT_REMOTE_PRICING_PER_1M = {
  inputCacheHit: 0.15,
  inputCacheMiss: 0.5,
  output: 1.5,
};

function isLocalProviderBaseUrl(baseURL: string): boolean {
  try {
    const u = new URL(baseURL);
    const h = u.hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h === "0.0.0.0";
  } catch {
    return baseURL.includes("localhost") || baseURL.includes("127.0.0.1");
  }
}

export function stripInlineThinkBlocks(raw: string): {
  content: string;
  extractedReasoning?: string;
} {
  if (!raw) return { content: "" };
  const reasoningParts: string[] = [];
  let cleaned = raw.replace(/<think\b[^>]*>([\s\S]*?)<\/think>/gi, (_m, inner: string) => {
    const trimmedInner = inner.trim();
    if (trimmedInner) reasoningParts.push(trimmedInner);
    return "";
  });

  // Handle unclosed leading <think>... (if truncated) or stray prefix before </think>
  const strayCloseIdx = cleaned.search(/<\/think>/i);
  if (strayCloseIdx !== -1) {
    const before = cleaned.slice(0, strayCloseIdx).replace(/^<think\b[^>]*>/i, "").trim();
    if (before) reasoningParts.push(before);
    cleaned = cleaned.slice(strayCloseIdx + "</think>".length);
  } else if (/^\s*<think\b[^>]*>/i.test(cleaned)) {
    const unclosed = cleaned.replace(/^\s*<think\b[^>]*>/i, "").trim();
    if (unclosed) reasoningParts.push(unclosed);
    cleaned = "";
  }

  return {
    content: cleaned.trim(),
    ...(reasoningParts.length > 0 ? { extractedReasoning: reasoningParts.join("\n\n") } : {}),
  };
}

function isOpenAiReasoningSeriesModel(model: string, baseURL: string): boolean {
  const isOfficialOpenAi = /(^|\.)api\.openai\.com$/i.test(
    (() => {
      try {
        return new URL(baseURL).hostname;
      } catch {
        return "";
      }
    })(),
  );
  return isOfficialOpenAi && /^o[134](?:[-_]|$)/i.test(model.trim());
}

function isUnsupportedJsonResponseFormatError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status !== 400 && anyErr.status !== 422) return false;
  return /response_format|json_object|json mode/i.test(String(anyErr.message ?? ""));
}

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; code?: string; name?: string; message?: string };
  const msg = String(anyErr.message ?? "");
  const code = String(anyErr.code ?? "").toUpperCase();

  if (anyErr.status === 429) {
    if (
      code === "INSUFFICIENT_QUOTA" ||
      /insufficient_quota|exceeded your current quota|账户余额不足|quota exceeded/i.test(msg)
    ) {
      return false;
    }
    return true;
  }
  if (anyErr.status !== undefined) {
    if (anyErr.status >= 500 || anyErr.status === 408 || anyErr.status === 409) {
      return true;
    }
    if (anyErr.status >= 400 && anyErr.status < 500) {
      return false;
    }
  }
  if (["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) {
    return true;
  }
  if (
    anyErr.name === "APIConnectionTimeoutError" ||
    anyErr.name === "APIConnectionError" ||
    /timed out|timeout/i.test(msg)
  ) {
    return true;
  }
  return false;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error("LLM request aborted"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("LLM request aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class OpenAICompatibleGateway implements LLMGateway {
  private readonly clients = new Map<string, OpenAI>();
  private usage: UsageStats = {
    totalPromptTokens: 0,
    totalCacheHitTokens: 0,
    totalCompletionTokens: 0,
    estimatedCostUsd: 0,
  };
  private listener?: EngineEventListener;
  private abortSignal?: AbortSignal;

  constructor(
    private readonly config: NovelConfig,
    private readonly env: Record<string, string | undefined> = process.env,
    listener?: EngineEventListener,
  ) {
    this.listener = listener;
  }

  setEventListener(listener?: EngineEventListener): void {
    this.listener = listener;
  }

  setAbortSignal(signal?: AbortSignal): void {
    this.abortSignal = signal;
  }

  getUsage(): UsageStats {
    return { ...this.usage };
  }

  loadUsage(usage: UsageStats): void {
    this.usage = { ...usage };
  }

  private getClient(providerName: string): OpenAI {
    const existing = this.clients.get(providerName);
    if (existing) return existing;

    const providerCfg = this.config.providers[providerName];
    if (!providerCfg) {
      throw new Error(`Unknown LLM provider in config: "${providerName}"`);
    }
    const isLocalhost = isLocalProviderBaseUrl(providerCfg.baseURL);
    const apiKey = this.env[providerCfg.apiKeyEnv] ?? (isLocalhost ? "local-ollama" : undefined);
    if (!apiKey) {
      throw new Error(
        `Missing API key for provider "${providerName}". Set environment variable ${providerCfg.apiKeyEnv}.`,
      );
    }

    const client = new OpenAI({
      apiKey,
      baseURL: providerCfg.baseURL,
      timeout: this.config.limits.requestTimeoutMs,
      maxRetries: 0, // handled explicitly below for visibility and custom backoff
    });
    this.clients.set(providerName, client);
    return client;
  }

  private estimateCost(
    route: ModelRoute,
    promptTokens: number,
    cacheHitTokens: number,
    completionTokens: number,
  ): number {
    const providerCfg = this.config.providers[route.provider];
    const pricing =
      providerCfg?.pricingPer1M ??
      (providerCfg && isLocalProviderBaseUrl(providerCfg.baseURL)
        ? undefined
        : DEFAULT_REMOTE_PRICING_PER_1M);
    if (!pricing) return 0;

    const clampedCacheHit = Math.max(0, Math.min(cacheHitTokens, promptTokens));
    const cacheMissTokens = Math.max(0, promptTokens - clampedCacheHit);
    return (
      (clampedCacheHit * pricing.inputCacheHit +
        cacheMissTokens * pricing.inputCacheMiss +
        completionTokens * pricing.output) /
      1_000_000
    );
  }

  async complete(request: LLMCallRequest): Promise<LLMCallResult> {
    const maxBudget = this.config.limits.maxBudgetUsd;
    if (
      !Number.isFinite(maxBudget) ||
      maxBudget <= 0 ||
      !Number.isFinite(this.usage.estimatedCostUsd) ||
      this.usage.estimatedCostUsd >= maxBudget
    ) {
      this.listener?.({
        type: "budget_exceeded",
        spentUsd: this.usage.estimatedCostUsd,
        limitUsd: maxBudget,
      });
      throw new BudgetExceededError(this.usage.estimatedCostUsd, maxBudget);
    }

    const route = this.config.models[request.role];
    const providerCfg = this.config.providers[route.provider];
    const client = this.getClient(route.provider);
    const maxRetries = this.config.limits.maxApiRetries;
    const tokenLimit = request.maxTokensOverride ?? route.maxTokens;
    const useMaxCompletionTokens = Boolean(
      providerCfg && isOpenAiReasoningSeriesModel(route.model, providerCfg.baseURL),
    );

    const body: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
      max_completion_tokens?: number;
    } = {
      model: route.model,
      messages: request.messages,
      ...(useMaxCompletionTokens
        ? { max_completion_tokens: tokenLimit }
        : { max_tokens: tokenLimit }),
    };

    if (!route.thinking && !useMaxCompletionTokens) {
      const temp = request.temperatureOverride ?? route.temperature;
      if (temp !== undefined) {
        body.temperature = temp;
      }
    }

    if (request.jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const effectiveTimeoutMs = route.thinking || useMaxCompletionTokens
      ? Math.max(this.config.limits.requestTimeoutMs, 300_000)
      : this.config.limits.requestTimeoutMs;

    const effectiveSignal = request.signal ?? this.abortSignal;
    let droppedJsonResponseFormat = false;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (effectiveSignal?.aborted) {
        throw new Error("LLM request aborted");
      }
      const startedAt = Date.now();
      try {
        const response = await client.chat.completions.create(body, {
          timeout: effectiveTimeoutMs,
          signal: effectiveSignal,
        });
        const durationMs = Date.now() - startedAt;
        const choice = response.choices[0];
        const msg = choice?.message as ExtendedMessage | undefined;
        const stripped = stripInlineThinkBlocks(msg?.content ?? "");
        const content = stripped.content;
        const reasoningParts = [
          msg?.reasoning_content?.trim(),
          stripped.extractedReasoning,
        ].filter(Boolean);
        const reasoningContent =
          reasoningParts.length > 0 ? reasoningParts.join("\n\n") : undefined;

        const rawUsage = response.usage as ExtendedUsage | undefined;
        const promptTokens = Math.max(0, rawUsage?.prompt_tokens ?? 0);
        const completionTokens = Math.max(0, rawUsage?.completion_tokens ?? 0);
        const rawCacheHit =
          rawUsage?.prompt_cache_hit_tokens ??
          rawUsage?.prompt_tokens_details?.cached_tokens ??
          0;
        const cacheHitTokens = Math.max(0, Math.min(rawCacheHit, promptTokens));
        const estimatedCostUsd = this.estimateCost(
          route,
          promptTokens,
          cacheHitTokens,
          completionTokens,
        );

        this.usage = {
          totalPromptTokens: this.usage.totalPromptTokens + promptTokens,
          totalCacheHitTokens: this.usage.totalCacheHitTokens + cacheHitTokens,
          totalCompletionTokens: this.usage.totalCompletionTokens + completionTokens,
          estimatedCostUsd: this.usage.estimatedCostUsd + estimatedCostUsd,
        };

        this.listener?.({
          type: "llm_call_completed",
          role: request.role,
          model: route.model,
          promptTokens,
          cacheHitTokens,
          completionTokens,
          estimatedCostUsd,
          durationMs,
          totalUsage: this.getUsage(),
        });

        if (choice?.finish_reason === "length") {
          this.listener?.({
            type: "warning",
            message: `LLM output hit max_tokens (${tokenLimit}) for role="${request.role}" (${route.model}); consider increasing maxTokens in novel.config.yaml.`,
          });
        }

        return {
          content,
          reasoningContent,
          model: route.model,
          promptTokens,
          cacheHitTokens,
          completionTokens,
          estimatedCostUsd,
          durationMs,
          finishReason: choice?.finish_reason ?? undefined,
        };
      } catch (err) {
        lastError = err;
        if (effectiveSignal?.aborted) {
          throw err;
        }
        if (
          request.jsonMode &&
          !droppedJsonResponseFormat &&
          body.response_format &&
          isUnsupportedJsonResponseFormatError(err)
        ) {
          delete body.response_format;
          droppedJsonResponseFormat = true;
          attempt -= 1;
          continue;
        }
        if (attempt < maxRetries && isRetryableError(err)) {
          const delayMs = Math.min(30_000, 1500 * 2 ** attempt + Math.floor(Math.random() * 500));
          this.listener?.({
            type: "warning",
            message: `LLM request failed (${request.role}, attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delayMs}ms: ${
              err instanceof Error ? err.message : String(err)
            }`,
          });
          await abortableSleep(delayMs, effectiveSignal);
          continue;
        }
        throw err;
      }
    }

    throw lastError;
  }
}
