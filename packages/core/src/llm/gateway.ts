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

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; code?: string; name?: string; message?: string };
  if (anyErr.status === 429 || (anyErr.status !== undefined && anyErr.status >= 500)) {
    return true;
  }
  const code = String(anyErr.code ?? "").toUpperCase();
  if (["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) {
    return true;
  }
  if (
    anyErr.name === "APIConnectionTimeoutError" ||
    anyErr.name === "APIConnectionError" ||
    /timed out|timeout/i.test(String(anyErr.message ?? ""))
  ) {
    return true;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    const isLocalhost =
      providerCfg.baseURL.includes("localhost") || providerCfg.baseURL.includes("127.0.0.1");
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
    const pricing = providerCfg?.pricingPer1M;
    if (!pricing) return 0;

    const clampedCacheHit = Math.min(cacheHitTokens, promptTokens);
    const cacheMissTokens = Math.max(0, promptTokens - clampedCacheHit);
    return (
      (clampedCacheHit * pricing.inputCacheHit +
        cacheMissTokens * pricing.inputCacheMiss +
        completionTokens * pricing.output) /
      1_000_000
    );
  }

  async complete(request: LLMCallRequest): Promise<LLMCallResult> {
    if (this.usage.estimatedCostUsd >= this.config.limits.maxBudgetUsd) {
      this.listener?.({
        type: "budget_exceeded",
        spentUsd: this.usage.estimatedCostUsd,
        limitUsd: this.config.limits.maxBudgetUsd,
      });
      throw new BudgetExceededError(
        this.usage.estimatedCostUsd,
        this.config.limits.maxBudgetUsd,
      );
    }

    const route = this.config.models[request.role];
    const client = this.getClient(route.provider);
    const maxRetries = this.config.limits.maxApiRetries;

    const body: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
      model: route.model,
      messages: request.messages,
      max_tokens: request.maxTokensOverride ?? route.maxTokens,
    };

    if (!route.thinking) {
      const temp = request.temperatureOverride ?? route.temperature;
      if (temp !== undefined) {
        body.temperature = temp;
      }
    }

    if (request.jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const effectiveTimeoutMs = route.thinking
      ? Math.max(this.config.limits.requestTimeoutMs, 300_000)
      : this.config.limits.requestTimeoutMs;

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const startedAt = Date.now();
      try {
        const response = await client.chat.completions.create(body, {
          timeout: effectiveTimeoutMs,
        });
        const durationMs = Date.now() - startedAt;
        const choice = response.choices[0];
        const msg = choice?.message as ExtendedMessage | undefined;
        const content = (msg?.content ?? "").trim();
        const reasoningContent = msg?.reasoning_content ?? undefined;

        const rawUsage = response.usage as ExtendedUsage | undefined;
        const promptTokens = rawUsage?.prompt_tokens ?? 0;
        const completionTokens = rawUsage?.completion_tokens ?? 0;
        const cacheHitTokens =
          rawUsage?.prompt_cache_hit_tokens ??
          rawUsage?.prompt_tokens_details?.cached_tokens ??
          0;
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
            message: `LLM output hit max_tokens (${body.max_tokens}) for role="${request.role}" (${route.model}); consider increasing maxTokens in novel.config.yaml.`,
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
        if (attempt < maxRetries && isRetryableError(err)) {
          const delayMs = Math.min(30_000, 1500 * 2 ** attempt + Math.floor(Math.random() * 500));
          this.listener?.({
            type: "warning",
            message: `LLM request failed (${request.role}, attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delayMs}ms: ${
              err instanceof Error ? err.message : String(err)
            }`,
          });
          await sleep(delayMs);
          continue;
        }
        throw err;
      }
    }

    throw lastError;
  }
}
