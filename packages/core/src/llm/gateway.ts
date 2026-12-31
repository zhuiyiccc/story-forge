import OpenAI from "openai";
import type {
  AgentRole,
  EngineEventListener,
  ModelRoute,
  NovelConfig,
  ProviderConfig,
  UsageStats,
} from "../schemas/index.js";

export interface LLMToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LLMToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type ChatMessage =
  | {
      role: "system" | "user";
      content: string;
    }
  | {
      role: "assistant";
      content: string | null;
      reasoning_content?: string | null;
      tool_calls?: LLMToolCall[];
    }
  | {
      role: "tool";
      tool_call_id: string;
      name?: string;
      content: string;
    };

export interface LLMCallRequest {
  role: AgentRole;
  messages: ChatMessage[];
  jsonMode?: boolean;
  maxTokensOverride?: number;
  temperatureOverride?: number;
  routeOverride?: ModelRoute;
  providerOverride?: ProviderConfig;
  tools?: LLMToolDefinition[];
  toolChoice?: "auto" | "none" | { type: "function"; function: { name: string } };
  label?: string;
  signal?: AbortSignal;
  stream?: boolean;
  onDelta?: (delta: string, accumulatedVisibleText: string) => void;
  onReasoningDelta?: (delta: string) => void;
}

export interface LLMCallResult {
  content: string;
  reasoningContent?: string;
  toolCalls?: LLMToolCall[];
  model: string;
  promptTokens: number;
  cacheHitTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  finishReason?: string;
}

export class UnsupportedToolsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedToolsError";
  }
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
  cache_read_input_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  };
}

interface ExtendedToolCallDelta {
  index?: number;
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface ExtendedMessage {
  content?: string | null;
  reasoning_content?: string | null;
  tool_calls?: ExtendedToolCallDelta[];
}

const DEFAULT_REMOTE_PRICING_PER_1M = {
  inputCacheHit: 0.15,
  inputCacheMiss: 0.5,
  output: 1.5,
};

/** Peak rates: a provider has one price in the config, which would undercount this model about 4x. */
const DEEPSEEK_V4_PRO_PRICING_PER_1M = {
  inputCacheHit: 0.044,
  inputCacheMiss: 1.32,
  output: 3.96,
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

export interface ThinkBlockStreamFilterCallbacks {
  onReasoning?: (delta: string) => void;
  /** Invoked if a prefilled-`<think>` model emits a closing `</think>` without an opening `<think>`, requiring already-emitted text to be reclassified as reasoning. */
  onStrayCloseReset?: (reclassifiedReasoning: string) => void;
}

/**
 * Stateful streaming filter that suppresses <think>...</think> reasoning blocks
 * (even when tag boundaries are split across chunks) and emits only visible prose.
 */
export class ThinkBlockStreamFilter {
  private inThink = false;
  private buffer = "";
  private hasEmittedVisible = false;
  private visibleSoFar = "";

  constructor(private readonly callbacks?: ThinkBlockStreamFilterCallbacks) {}

  push(chunk: string): string {
    if (!chunk) return "";
    this.buffer += chunk;
    let out = "";

    while (this.buffer.length > 0) {
      if (this.inThink) {
        const closeMatch = /<\/think>/i.exec(this.buffer);
        if (closeMatch) {
          const thinkDelta = this.buffer.slice(0, closeMatch.index);
          if (thinkDelta) {
            this.callbacks?.onReasoning?.(thinkDelta);
          }
          this.buffer = this.buffer.slice(closeMatch.index + closeMatch[0].length);
          this.inThink = false;
          continue;
        }
        // Flush safe prefix to reasoning stream, keeping a tiny tail in case "</think>" is split across chunks
        if (this.buffer.length > 12) {
          const safeThink = this.buffer.slice(0, this.buffer.length - 12);
          this.callbacks?.onReasoning?.(safeThink);
          this.buffer = this.buffer.slice(-12);
        }
        break;
      }

      const openMatch = /<think\b[^>]*>/i.exec(this.buffer);
      if (openMatch) {
        const before = this.buffer.slice(0, openMatch.index);
        out += before;
        this.buffer = this.buffer.slice(openMatch.index + openMatch[0].length);
        this.inThink = true;
        continue;
      }

      // Check for stray "</think>" (prefilled-`<think>` deployments omit opening `<think>`)
      const strayClose = /<\/think>/i.exec(this.buffer);
      if (strayClose) {
        const beforeStray = this.buffer.slice(0, strayClose.index);
        const reclassified = `${this.visibleSoFar}${out}${beforeStray}`.trim();
        out = "";
        this.visibleSoFar = "";
        this.hasEmittedVisible = false;
        if (reclassified) {
          this.callbacks?.onStrayCloseReset?.(reclassified);
        }
        this.buffer = this.buffer.slice(strayClose.index + strayClose[0].length);
        continue;
      }

      // Hold back trailing "<..." that could be the beginning of "<think" or "</think>"
      const lastLt = this.buffer.lastIndexOf("<");
      if (lastLt !== -1) {
        const tail = this.buffer.slice(lastLt).toLowerCase();
        const couldBeThinkTag =
          "<think".startsWith(tail) ||
          "</think>".startsWith(tail) ||
          (tail.startsWith("<think") && !tail.includes(">"));
        if (couldBeThinkTag) {
          out += this.buffer.slice(0, lastLt);
          this.buffer = this.buffer.slice(lastLt);
          break;
        }
      }

      out += this.buffer;
      this.buffer = "";
    }

    if (!this.hasEmittedVisible && out.length > 0) {
      const trimmed = out.replace(/^\s+/, "");
      if (trimmed.length > 0) {
        this.hasEmittedVisible = true;
        this.visibleSoFar += trimmed;
        return trimmed;
      }
      return "";
    }
    if (out.length > 0) {
      this.visibleSoFar += out;
    }
    return out;
  }

  flush(): string {
    if (this.inThink) {
      if (this.buffer) {
        this.callbacks?.onReasoning?.(this.buffer);
      }
      this.buffer = "";
      return "";
    }
    const rem = this.buffer;
    this.buffer = "";
    if (!this.hasEmittedVisible) {
      const trimmed = rem.replace(/^\s+/, "");
      if (trimmed.length > 0) {
        this.hasEmittedVisible = true;
        this.visibleSoFar += trimmed;
        return trimmed;
      }
      return "";
    }
    this.visibleSoFar += rem;
    return rem;
  }
}

function isUnsupportedStreamOptionsError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as { status?: number }).status;
  if (status !== 400 && status !== 422) return false;
  const msg = err.message.toLowerCase();
  return msg.includes("stream_options") || msg.includes("include_usage");
}

function isUnsupportedStreamingError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as { status?: number }).status;
  if (status !== 400 && status !== 422) return false;
  const msg = err.message.toLowerCase();
  return msg.includes("stream") && (msg.includes("unsupported") || msg.includes("not support") || msg.includes("invalid"));
}

function isOpenAiReasoningSeriesModel(model: string, baseURL: string): boolean {
  const cleanModel = model.trim().replace(/^openai\//i, "");
  const isReasoningModelName = /^(?:o[134]|gpt-5)(?:[-_.]|$)/i.test(cleanModel);
  if (!isReasoningModelName) return false;
  try {
    const h = new URL(baseURL).hostname.toLowerCase();
    return (
      h === "api.openai.com" ||
      h.endsWith(".openai.com") ||
      h.endsWith(".openai.azure.com") ||
      h.endsWith(".cognitiveservices.azure.com")
    );
  } catch {
    return false;
  }
}

function isUnsupportedMaxTokensParamError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status !== 400 && anyErr.status !== 422) return false;
  return /max_tokens/i.test(String(anyErr.message ?? "")) &&
    /max_completion_tokens|unsupported|not supported/i.test(String(anyErr.message ?? ""));
}

function isUnsupportedTemperatureParamError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status !== 400 && anyErr.status !== 422) return false;
  return /temperature/i.test(String(anyErr.message ?? "")) &&
    /unsupported|not support|does not support|only the default/i.test(String(anyErr.message ?? ""));
}

function isAlternatingRoleRequiredError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status !== 400 && anyErr.status !== 422) return false;
  return /roles?\s+must\s+alternate|consecutive\s+user|alternate\s+between\s+user\s+and\s+assistant/i.test(
    String(anyErr.message ?? ""),
  );
}

function mergeConsecutiveUserMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const msg of messages) {
    const prev = out[out.length - 1];
    if (prev && prev.role === "user" && msg.role === "user") {
      out[out.length - 1] = {
        role: "user",
        content: `${prev.content}\n\n${msg.content}`,
      };
    } else {
      out.push(msg);
    }
  }
  return out;
}

function parseRetryAfterDelayMs(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const headers = (err as { headers?: Record<string, string | undefined> | Headers }).headers;
  if (!headers) return null;
  const getHeader = (name: string): string | undefined => {
    if (typeof (headers as Headers).get === "function") {
      return (headers as Headers).get(name) ?? undefined;
    }
    const rec = headers as Record<string, string | undefined>;
    return rec[name] ?? rec[name.toLowerCase()];
  };
  const msRaw = getHeader("retry-after-ms");
  if (msRaw) {
    const ms = Number.parseFloat(msRaw);
    if (Number.isFinite(ms) && ms > 0) return Math.min(60_000, Math.ceil(ms));
  }
  const secRaw = getHeader("retry-after");
  if (secRaw) {
    const sec = Number.parseFloat(secRaw);
    if (Number.isFinite(sec) && sec > 0) return Math.min(60_000, Math.ceil(sec * 1000));
  }
  return null;
}

function isUnsupportedJsonResponseFormatError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status !== 400 && anyErr.status !== 422) return false;
  return /response_format|json_object|json mode/i.test(String(anyErr.message ?? ""));
}

export function isUnsupportedToolsError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  if (anyErr.status !== 400 && anyErr.status !== 422) return false;
  const msg = String(anyErr.message ?? "");
  return /(?:tool_calls|tool_choice|tools|function.?call)/i.test(msg) &&
    /(?:not support|unsupported|invalid|not allowed|does not support|unrecognized|cannot|disabled|reasoning)/i.test(
      msg,
    );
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

  private getClient(providerName: string, providerOverride?: ProviderConfig): OpenAI {
    const cacheKey = providerOverride
      ? `__override__:${providerName}:${providerOverride.baseURL}:${providerOverride.apiKeyEnv}`
      : providerName;
    const existing = this.clients.get(cacheKey);
    if (existing) return existing;

    const providerCfg = providerOverride ?? this.config.providers[providerName];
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
    this.clients.set(cacheKey, client);
    return client;
  }

  private estimateCost(
    route: ModelRoute,
    promptTokens: number,
    cacheHitTokens: number,
    completionTokens: number,
    providerOverride?: ProviderConfig,
  ): number {
    const providerCfg = providerOverride ?? this.config.providers[route.provider];
    const isDeepSeekPro =
      route.model === "deepseek-v4-pro" && !!providerCfg?.baseURL.includes("api.deepseek.com");
    const pricing =
      (isDeepSeekPro ? DEEPSEEK_V4_PRO_PRICING_PER_1M : providerCfg?.pricingPer1M) ??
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

    const route =
      request.routeOverride ?? this.config.models[request.role] ?? this.config.models.writer;
    const providerCfg = request.providerOverride ?? this.config.providers[route.provider];
    const client = this.getClient(route.provider, request.providerOverride);
    const maxRetries = this.config.limits.maxApiRetries;
    const tokenLimit = request.maxTokensOverride ?? route.maxTokens;
    const useMaxCompletionTokens = Boolean(
      providerCfg && isOpenAiReasoningSeriesModel(route.model, providerCfg.baseURL),
    );

    const body: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
      max_completion_tokens?: number;
    } = {
      model: route.model,
      messages: request.messages as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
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

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools as OpenAI.Chat.Completions.ChatCompletionTool[];
      if (request.toolChoice) {
        body.tool_choice =
          request.toolChoice as OpenAI.Chat.Completions.ChatCompletionToolChoiceOption;
      }
    }

    const effectiveTimeoutMs = route.thinking || useMaxCompletionTokens
      ? Math.max(this.config.limits.requestTimeoutMs, 300_000)
      : this.config.limits.requestTimeoutMs;

    const effectiveSignal = request.signal ?? this.abortSignal;
    const wantsStream = Boolean(request.stream && !request.jsonMode);
    let droppedJsonResponseFormat = false;
    let switchedToMaxCompletionTokens = useMaxCompletionTokens;
    let droppedTemperature = false;
    let mergedUserRoles = false;
    let streamDisabled = false;
    let includeUsageOption = true;
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (effectiveSignal?.aborted) {
        throw new Error("LLM request aborted");
      }
      const startedAt = Date.now();
      let emittedVisibleChars = 0;
      try {
        let rawContent = "";
        let rawReasoning = "";
        let rawUsage: ExtendedUsage | undefined;
        let finishReason: string | undefined;
        const assembledToolCalls: LLMToolCall[] = [];

        if (wantsStream && !streamDisabled) {
          const streamBody: OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming & {
            max_completion_tokens?: number;
          } = {
            ...body,
            stream: true,
            ...(includeUsageOption ? { stream_options: { include_usage: true } } : {}),
          };
          const stream = await client.chat.completions.create(streamBody, {
            timeout: effectiveTimeoutMs,
            signal: effectiveSignal,
          });
          let visibleAccumulated = "";
          let pendingDelta = "";
          let lastEmitAt = Date.now();
          const filter = new ThinkBlockStreamFilter({
            onReasoning: (thinkDelta) => {
              request.onReasoningDelta?.(thinkDelta);
            },
            onStrayCloseReset: (reclassified) => {
              visibleAccumulated = "";
              pendingDelta = "";
              emittedVisibleChars = 0;
              request.onReasoningDelta?.(reclassified);
            },
          });
          const toolCallMap = new Map<
            number,
            { id: string; name: string; arguments: string }
          >();

          const flushDelta = (force = false) => {
            if (!pendingDelta) return;
            const now = Date.now();
            if (!force && pendingDelta.length < 24 && now - lastEmitAt < 90) {
              return;
            }
            const chunkToSend = pendingDelta;
            pendingDelta = "";
            lastEmitAt = now;
            emittedVisibleChars = visibleAccumulated.length;
            request.onDelta?.(chunkToSend, visibleAccumulated);
          };

          for await (const chunk of stream) {
            if (effectiveSignal?.aborted) {
              throw new Error("LLM request aborted");
            }
            if (chunk.usage) {
              rawUsage = chunk.usage as ExtendedUsage;
            }
            const chunkChoice = chunk.choices?.[0];
            if (chunkChoice?.finish_reason) {
              finishReason = chunkChoice.finish_reason;
            }
            const deltaObj = chunkChoice?.delta as ExtendedMessage | undefined;
            if (deltaObj?.reasoning_content) {
              rawReasoning += deltaObj.reasoning_content;
              request.onReasoningDelta?.(deltaObj.reasoning_content);
            }
            if (deltaObj?.tool_calls && Array.isArray(deltaObj.tool_calls)) {
              for (const tcDelta of deltaObj.tool_calls) {
                const idx = typeof tcDelta.index === "number" ? tcDelta.index : toolCallMap.size;
                const entry = toolCallMap.get(idx) ?? {
                  id: tcDelta.id ?? `call_${idx}`,
                  name: "",
                  arguments: "",
                };
                if (tcDelta.id) entry.id = tcDelta.id;
                if (tcDelta.function?.name) entry.name += tcDelta.function.name;
                if (tcDelta.function?.arguments) entry.arguments += tcDelta.function.arguments;
                toolCallMap.set(idx, entry);
              }
            }
            if (deltaObj?.content) {
              rawContent += deltaObj.content;
              const visible = filter.push(deltaObj.content);
              if (visible) {
                visibleAccumulated += visible;
                pendingDelta += visible;
                flushDelta(false);
              }
            }
          }

          const tailVisible = filter.flush();
          if (tailVisible) {
            visibleAccumulated += tailVisible;
            pendingDelta += tailVisible;
          }
          flushDelta(true);

          const sortedKeys = Array.from(toolCallMap.keys()).sort((a, b) => a - b);
          for (const k of sortedKeys) {
            const entry = toolCallMap.get(k);
            if (entry && entry.name.trim()) {
              assembledToolCalls.push({
                id: entry.id || `call_${k}`,
                type: "function",
                function: {
                  name: entry.name.trim(),
                  arguments: entry.arguments || "{}",
                },
              });
            }
          }
        } else {
          const response = await client.chat.completions.create(body, {
            timeout: effectiveTimeoutMs,
            signal: effectiveSignal,
          });
          const choice = response.choices[0];
          const msg = choice?.message as ExtendedMessage | undefined;
          rawContent = msg?.content ?? "";
          rawReasoning = msg?.reasoning_content ?? "";
          rawUsage = response.usage as ExtendedUsage | undefined;
          finishReason = choice?.finish_reason ?? undefined;
          if (msg?.tool_calls && Array.isArray(msg.tool_calls)) {
            for (let i = 0; i < msg.tool_calls.length; i++) {
              const tc = msg.tool_calls[i];
              if (tc?.function?.name) {
                assembledToolCalls.push({
                  id: tc.id || `call_${i}`,
                  type: "function",
                  function: {
                    name: tc.function.name,
                    arguments: tc.function.arguments ?? "{}",
                  },
                });
              }
            }
          }
        }

        const durationMs = Date.now() - startedAt;
        const stripped = stripInlineThinkBlocks(rawContent);
        const content = stripped.content;
        const reasoningParts = [
          rawReasoning.trim(),
          stripped.extractedReasoning,
        ].filter(Boolean);
        const reasoningContent =
          reasoningParts.length > 0 ? reasoningParts.join("\n\n") : undefined;

        const promptTokens = Math.max(0, rawUsage?.prompt_tokens ?? 0);
        const completionTokens = Math.max(0, rawUsage?.completion_tokens ?? 0);
        const rawCacheHit =
          rawUsage?.prompt_cache_hit_tokens ??
          rawUsage?.cache_read_input_tokens ??
          rawUsage?.prompt_tokens_details?.cached_tokens ??
          0;
        const cacheHitTokens = Math.max(0, Math.min(rawCacheHit, promptTokens));
        const estimatedCostUsd = this.estimateCost(
          route,
          promptTokens,
          cacheHitTokens,
          completionTokens,
          request.providerOverride,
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

        if (finishReason === "length") {
          this.listener?.({
            type: "warning",
            message: `LLM output hit max_tokens (${tokenLimit}) for role="${request.role}" (${route.model}); consider increasing maxTokens in novel.config.yaml.`,
          });
        }

        return {
          content,
          reasoningContent,
          ...(assembledToolCalls.length > 0 ? { toolCalls: assembledToolCalls } : {}),
          model: route.model,
          promptTokens,
          cacheHitTokens,
          completionTokens,
          estimatedCostUsd,
          durationMs,
          finishReason,
        };
      } catch (err) {
        lastError = err;
        if (effectiveSignal?.aborted) {
          throw err;
        }
        if (request.tools && request.tools.length > 0 && isUnsupportedToolsError(err)) {
          throw new UnsupportedToolsError(
            err instanceof Error ? err.message : String(err),
          );
        }
        if (
          wantsStream &&
          !streamDisabled &&
          emittedVisibleChars === 0 &&
          includeUsageOption &&
          isUnsupportedStreamOptionsError(err)
        ) {
          includeUsageOption = false;
          attempt -= 1;
          continue;
        }
        if (
          wantsStream &&
          !streamDisabled &&
          emittedVisibleChars === 0 &&
          isUnsupportedStreamingError(err)
        ) {
          streamDisabled = true;
          attempt -= 1;
          continue;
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
        if (
          !switchedToMaxCompletionTokens &&
          emittedVisibleChars === 0 &&
          isUnsupportedMaxTokensParamError(err)
        ) {
          delete body.max_tokens;
          body.max_completion_tokens = tokenLimit;
          switchedToMaxCompletionTokens = true;
          attempt -= 1;
          continue;
        }
        if (
          !droppedTemperature &&
          emittedVisibleChars === 0 &&
          body.temperature !== undefined &&
          isUnsupportedTemperatureParamError(err)
        ) {
          delete body.temperature;
          droppedTemperature = true;
          attempt -= 1;
          continue;
        }
        if (
          !mergedUserRoles &&
          emittedVisibleChars === 0 &&
          isAlternatingRoleRequiredError(err)
        ) {
          body.messages = mergeConsecutiveUserMessages(
            request.messages,
          ) as OpenAI.Chat.Completions.ChatCompletionMessageParam[];
          mergedUserRoles = true;
          attempt -= 1;
          continue;
        }
        if (
          attempt < maxRetries &&
          (!wantsStream || streamDisabled || emittedVisibleChars === 0) &&
          isRetryableError(err)
        ) {
          const retryAfterMs = parseRetryAfterDelayMs(err);
          const expBackoffMs = Math.min(
            30_000,
            1500 * 2 ** attempt + Math.floor(Math.random() * 500),
          );
          const delayMs = retryAfterMs !== null ? Math.max(retryAfterMs, expBackoffMs) : expBackoffMs;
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
