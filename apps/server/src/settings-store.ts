import { existsSync, promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { NovelConfig, ProviderConfig } from "@story-forge/core";
import {
  BUILTIN_IMAGE_PRESETS,
  ImageSettingsSchema,
  type ImageSettings,
} from "./image-gen.js";
import {
  BUILTIN_TTS_PRESETS,
  DEFAULT_TTS_INSTRUCTIONS,
  TtsSettingsSchema,
  isLocalTtsBaseURL,
  type TtsProviderPreset,
  type TtsSettings,
} from "./tts-gen.js";

export interface ProviderPreset {
  id: string;
  label: string;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  pricingPer1M?: {
    inputCacheHit: number;
    inputCacheMiss: number;
    output: number;
  };
  isLocal?: boolean;
  docUrl?: string;
}

export const BUILTIN_PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek 官方",
    baseURL: "https://api.deepseek.com",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
    pricingPer1M: { inputCacheHit: 0.028, inputCacheMiss: 0.27, output: 1.1 },
    docUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openai",
    label: "OpenAI 官方",
    baseURL: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    suggestedModels: ["gpt-4.1", "gpt-4.1-mini", "o3-mini"],
    docUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "gemini",
    label: "Google Gemini (OpenAI 兼容)",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    suggestedModels: ["gemini-2.5-pro", "gemini-2.5-flash"],
    docUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "qwen",
    label: "通义千问 (阿里云百炼)",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    suggestedModels: ["qwen-plus", "qwen-max", "qwen3-235b-a22b"],
    docUrl: "https://bailian.console.aliyun.com/",
  },
  {
    id: "moonshot",
    label: "Kimi (月之暗面)",
    baseURL: "https://api.moonshot.cn/v1",
    apiKeyEnv: "MOONSHOT_API_KEY",
    suggestedModels: ["kimi-k2-0711-preview", "moonshot-v1-32k"],
    docUrl: "https://platform.moonshot.cn/console/api-keys",
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "ZHIPU_API_KEY",
    suggestedModels: ["glm-4-plus", "glm-4-air"],
    docUrl: "https://open.bigmodel.cn/usercenter/apikeys",
  },
  {
    id: "ark",
    label: "火山方舟 / 豆包 (Volcengine)",
    baseURL: "https://ark.cn-beijing.volces.com/api/v3",
    apiKeyEnv: "ARK_API_KEY",
    suggestedModels: ["doubao-1-5-pro-32k-250115", "deepseek-r1-250120"],
    docUrl: "https://console.volcengine.com/ark",
  },
  {
    id: "siliconflow",
    label: "硅基流动 (SiliconFlow)",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    suggestedModels: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen3-32B"],
    docUrl: "https://cloud.siliconflow.cn/account/ak",
  },
  {
    id: "openrouter",
    label: "OpenRouter (Claude / Gemini / GPT 聚合)",
    baseURL: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    suggestedModels: ["anthropic/claude-sonnet-4", "google/gemini-2.5-pro", "openai/gpt-4.1"],
    docUrl: "https://openrouter.ai/keys",
  },
  {
    id: "ollama",
    label: "Ollama 本地模型（零费用离线）",
    baseURL: "http://127.0.0.1:11434/v1",
    apiKeyEnv: "OLLAMA_API_KEY",
    suggestedModels: ["qwen2.5:14b", "deepseek-r1:14b"],
    pricingPer1M: { inputCacheHit: 0, inputCacheMiss: 0, output: 0 },
    isLocal: true,
    docUrl: "https://ollama.com/",
  },
];

export const PROVIDER_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const ENV_VAR_NAME_REGEX = /^[A-Z][A-Z0-9_]{1,63}$/;

export const SavedProviderOverrideSchema = z.object({
  id: z.string().regex(PROVIDER_ID_REGEX),
  label: z.string().min(1).max(60),
  baseURL: z.string().url(),
  apiKeyEnv: z.string().regex(ENV_VAR_NAME_REGEX),
  suggestedModels: z.array(z.string().min(1)).default([]),
  pricingPer1M: z
    .object({
      inputCacheHit: z.number().nonnegative(),
      inputCacheMiss: z.number().nonnegative(),
      output: z.number().nonnegative(),
    })
    .optional(),
  isLocal: z.boolean().optional(),
});

export const DefaultModelProfileSchema = z.object({
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).default("deepseek"),
  fastModel: z.string().min(1).default("deepseek-chat"),
  fastThinking: z.boolean().default(false),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).default("deepseek"),
  proModel: z.string().min(1).default("deepseek-reasoner"),
  proThinking: z.boolean().default(true),
});

export const GlobalSettingsFileSchema = z.object({
  providers: z.record(z.string(), SavedProviderOverrideSchema).default({}),
  defaults: DefaultModelProfileSchema.default({
    fastProvider: "deepseek",
    fastModel: "deepseek-chat",
    fastThinking: false,
    proProvider: "deepseek",
    proModel: "deepseek-reasoner",
    proThinking: true,
  }),
  image: ImageSettingsSchema.default({
    presetId: "siliconflow-img",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    model: "Kwai-Kolors/Kolors",
    coverSize: "768x1024",
    sceneSize: "1024x768",
    styleSuffix:
      "cinematic lighting, atmospheric editorial book illustration, rich texture, no text, no watermark",
  }),
  tts: TtsSettingsSchema.optional(),
  novelsRootDir: z.string().min(1).optional(),
});

export type SavedProviderOverride = z.infer<typeof SavedProviderOverrideSchema>;
export type DefaultModelProfile = z.infer<typeof DefaultModelProfileSchema>;
export type GlobalSettingsFile = z.infer<typeof GlobalSettingsFileSchema>;

export interface ResolvedProviderInfo extends ProviderPreset {
  isBuiltin: boolean;
  hasKey: boolean;
  keyMasked: string;
  envDetected: boolean;
}

export interface ResolvedTtsPresetInfo extends TtsProviderPreset {
  hasKey: boolean;
  keyMasked: string;
}

export function maskApiKey(raw: string | undefined): string {
  const val = (raw ?? "").trim();
  if (!val || val === "sk-replace-with-your-key") return "";
  if (val.length <= 8) {
    return `${val.slice(0, 2)}••••`;
  }
  return `${val.slice(0, 5)}••••${val.slice(-4)}`;
}

export function isUsableApiKey(raw: string | undefined): boolean {
  const val = (raw ?? "").trim();
  if (!val) return false;
  if (val.startsWith("sk-replace-")) return false;
  return val.length >= 6;
}

export function isLocalBaseURL(baseURL: string): boolean {
  return (
    baseURL.includes("127.0.0.1") ||
    baseURL.includes("localhost") ||
    baseURL.includes("[::1]")
  );
}

/**
 * Safely updates or removes a single key in a `.env` file while preserving comments and other keys.
 */
export async function upsertEnvFileVar(
  envFilePath: string,
  key: string,
  value: string | null,
): Promise<void> {
  if (!ENV_VAR_NAME_REGEX.test(key)) {
    throw new Error(`非法环境变量名 "${key}"（仅支持大写字母、数字与下划线，如 OPENAI_API_KEY）`);
  }

  let existing = "";
  try {
    existing = await fs.readFile(envFilePath, "utf8");
  } catch {
    existing = "";
  }

  const lines = existing ? existing.replace(/\r\n/g, "\n").split("\n") : [];
  // Remove trailing empty element introduced by trailing newline before processing
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const keyRegex = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  const sanitized = value === null ? null : value.replace(/[\r\n]/g, "").trim();
  const formattedLine =
    sanitized === null
      ? null
      : /[\s#"'`]/.test(sanitized)
        ? `${key}=${JSON.stringify(sanitized)}`
        : `${key}=${sanitized}`;

  let replaced = false;
  const nextLines: string[] = [];
  for (const line of lines) {
    if (keyRegex.test(line)) {
      if (!replaced && formattedLine !== null) {
        nextLines.push(formattedLine);
        replaced = true;
      }
      // Drop duplicate or cleared lines
      continue;
    }
    nextLines.push(line);
  }

  if (!replaced && formattedLine !== null) {
    nextLines.push(formattedLine);
  }

  await fs.mkdir(path.dirname(envFilePath), { recursive: true });
  const content = nextLines.length > 0 ? `${nextLines.join("\n")}\n` : "";
  const tmpPath = `${envFilePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmpPath, envFilePath);
  try {
    await fs.chmod(envFilePath, 0o600);
  } catch {
    // Windows does not enforce POSIX chmod; ignore cleanly
  }
}

export class GlobalSettingsStore {
  constructor(
    private readonly settingsFilePath: string,
    private readonly envFilePath: string | undefined,
    private readonly env: Record<string, string | undefined>,
  ) {}

  getEnvFilePath(): string | undefined {
    return this.envFilePath;
  }

  async readRaw(): Promise<GlobalSettingsFile> {
    try {
      const raw = await fs.readFile(this.settingsFilePath, "utf8");
      return GlobalSettingsFileSchema.parse(JSON.parse(raw));
    } catch {
      return GlobalSettingsFileSchema.parse({});
    }
  }

  private async writeRaw(data: GlobalSettingsFile): Promise<void> {
    const validated = GlobalSettingsFileSchema.parse(data);
    await fs.mkdir(path.dirname(this.settingsFilePath), { recursive: true });
    const tmpPath = `${this.settingsFilePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
    await fs.rename(tmpPath, this.settingsFilePath);
  }

  async listProviders(): Promise<{
    providers: ResolvedProviderInfo[];
    defaults: DefaultModelProfile;
    envFilePath?: string;
  }> {
    const saved = await this.readRaw();
    const builtinMap = new Map(BUILTIN_PROVIDER_PRESETS.map((p) => [p.id, p]));
    const resolved: ResolvedProviderInfo[] = [];

    for (const preset of BUILTIN_PROVIDER_PRESETS) {
      const override = saved.providers[preset.id];
      const merged: ProviderPreset = override
        ? {
            ...preset,
            label: override.label || preset.label,
            baseURL: override.baseURL || preset.baseURL,
            apiKeyEnv: override.apiKeyEnv || preset.apiKeyEnv,
            suggestedModels:
              override.suggestedModels.length > 0
                ? override.suggestedModels
                : preset.suggestedModels,
            pricingPer1M: override.pricingPer1M ?? preset.pricingPer1M,
            isLocal: override.isLocal ?? preset.isLocal,
          }
        : preset;

      const rawKey = this.env[merged.apiKeyEnv];
      const hasKey = isUsableApiKey(rawKey);
      const isLocal = Boolean(merged.isLocal || isLocalBaseURL(merged.baseURL));
      resolved.push({
        ...merged,
        isLocal,
        isBuiltin: true,
        hasKey,
        keyMasked: maskApiKey(rawKey),
        envDetected: isLocal || hasKey,
      });
    }

    for (const [id, custom] of Object.entries(saved.providers)) {
      if (builtinMap.has(id)) continue;
      const rawKey = this.env[custom.apiKeyEnv];
      const hasKey = isUsableApiKey(rawKey);
      const isLocal = Boolean(custom.isLocal || isLocalBaseURL(custom.baseURL));
      resolved.push({
        ...custom,
        isLocal,
        isBuiltin: false,
        hasKey,
        keyMasked: maskApiKey(rawKey),
        envDetected: isLocal || hasKey,
      });
    }

    return {
      providers: resolved,
      defaults: saved.defaults,
      envFilePath: this.envFilePath,
    };
  }

  async saveProvider(input: {
    id: string;
    label: string;
    baseURL: string;
    apiKeyEnv: string;
    suggestedModels?: string[];
    pricingPer1M?: ProviderPreset["pricingPer1M"];
    isLocal?: boolean;
    apiKey?: string;
    clearKey?: boolean;
  }): Promise<ResolvedProviderInfo> {
    const id = input.id.trim().toLowerCase();
    if (!PROVIDER_ID_REGEX.test(id)) {
      throw new Error(`厂商标识 "${input.id}" 仅支持小写字母、数字、连字符和下划线`);
    }
    const apiKeyEnv = input.apiKeyEnv.trim().toUpperCase();
    if (!ENV_VAR_NAME_REGEX.test(apiKeyEnv)) {
      throw new Error(`环境变量名 "${input.apiKeyEnv}" 仅支持大写字母、数字与下划线`);
    }

    const baseURL = input.baseURL.trim().replace(/\/+$/, "");
    const parsed = SavedProviderOverrideSchema.parse({
      id,
      label: input.label.trim(),
      baseURL,
      apiKeyEnv,
      suggestedModels: (input.suggestedModels ?? [])
        .map((m) => m.trim())
        .filter(Boolean),
      pricingPer1M: input.pricingPer1M,
      isLocal: input.isLocal ?? isLocalBaseURL(baseURL),
    });

    const saved = await this.readRaw();
    saved.providers[id] = parsed;
    await this.writeRaw(saved);

    if (input.clearKey) {
      delete this.env[apiKeyEnv];
      if (this.envFilePath) {
        await upsertEnvFileVar(this.envFilePath, apiKeyEnv, null);
      }
    } else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
      const cleanKey = input.apiKey.trim();
      this.env[apiKeyEnv] = cleanKey;
      if (this.envFilePath) {
        await upsertEnvFileVar(this.envFilePath, apiKeyEnv, cleanKey);
      }
    }

    const all = await this.listProviders();
    const updated = all.providers.find((p) => p.id === id);
    if (!updated) {
      throw new Error(`保存厂商 "${id}" 失败`);
    }
    return updated;
  }

  async removeProvider(id: string): Promise<void> {
    const builtin = BUILTIN_PROVIDER_PRESETS.some((p) => p.id === id);
    if (builtin) {
      throw new Error(`内置预设 "${id}" 不可删除，如需清除密钥请点击清除 Key。`);
    }
    const saved = await this.readRaw();
    if (!saved.providers[id]) {
      return;
    }
    delete saved.providers[id];
    await this.writeRaw(saved);
  }

  async saveDefaults(defaults: DefaultModelProfile): Promise<DefaultModelProfile> {
    const validated = DefaultModelProfileSchema.parse(defaults);
    const saved = await this.readRaw();
    saved.defaults = validated;
    await this.writeRaw(saved);
    return validated;
  }

  async getImageSettings(): Promise<{
    settings: ImageSettings;
    hasKey: boolean;
    keyMasked: string;
    presets: typeof BUILTIN_IMAGE_PRESETS;
  }> {
    const saved = await this.readRaw();
    const rawKey = this.env[saved.image.apiKeyEnv];
    return {
      settings: saved.image,
      hasKey: isUsableApiKey(rawKey) || isLocalBaseURL(saved.image.baseURL),
      keyMasked: maskApiKey(rawKey),
      presets: BUILTIN_IMAGE_PRESETS,
    };
  }

  async saveImageSettings(
    input: Partial<ImageSettings> & { apiKey?: string; clearKey?: boolean },
  ): Promise<{
    settings: ImageSettings;
    hasKey: boolean;
    keyMasked: string;
    presets: typeof BUILTIN_IMAGE_PRESETS;
  }> {
    const saved = await this.readRaw();
    const merged = ImageSettingsSchema.parse({
      ...saved.image,
      ...input,
      baseURL: (input.baseURL ?? saved.image.baseURL).trim().replace(/\/+$/, ""),
      apiKeyEnv: (input.apiKeyEnv ?? saved.image.apiKeyEnv).trim().toUpperCase(),
    });
    saved.image = merged;
    await this.writeRaw(saved);

    if (input.clearKey) {
      delete this.env[merged.apiKeyEnv];
      if (this.envFilePath) {
        await upsertEnvFileVar(this.envFilePath, merged.apiKeyEnv, null);
      }
    } else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
      const cleanKey = input.apiKey.trim();
      this.env[merged.apiKeyEnv] = cleanKey;
      if (this.envFilePath) {
        await upsertEnvFileVar(this.envFilePath, merged.apiKeyEnv, cleanKey);
      }
    }

    return this.getImageSettings();
  }

  private resolveDefaultTtsSettings(): TtsSettings {
    const autoReady = BUILTIN_TTS_PRESETS.find(
      (p) => !p.isLocal && isUsableApiKey(this.env[p.apiKeyEnv]),
    );
    if (autoReady) {
      return TtsSettingsSchema.parse({
        presetId: autoReady.id,
        protocol: autoReady.protocol,
        baseURL: autoReady.baseURL,
        apiKeyEnv: autoReady.apiKeyEnv,
        model: autoReady.suggestedModels[0] ?? "gpt-4o-mini-tts",
        voice: autoReady.defaultVoice,
        instructions: DEFAULT_TTS_INSTRUCTIONS,
      });
    }
    return TtsSettingsSchema.parse({});
  }

  async getTtsSettings(): Promise<{
    settings: TtsSettings;
    hasKey: boolean;
    keyMasked: string;
    isConfigured: boolean;
    presets: ResolvedTtsPresetInfo[];
  }> {
    const saved = await this.readRaw();
    const settings = saved.tts ?? this.resolveDefaultTtsSettings();
    const rawKey = this.env[settings.apiKeyEnv];
    const hasKey = isUsableApiKey(rawKey) || isLocalTtsBaseURL(settings.baseURL);
    const presets: ResolvedTtsPresetInfo[] = BUILTIN_TTS_PRESETS.map((p) => {
      const k = this.env[p.apiKeyEnv];
      return {
        ...p,
        hasKey: Boolean(p.isLocal || isUsableApiKey(k)),
        keyMasked: maskApiKey(k),
      };
    });
    return {
      settings,
      hasKey,
      keyMasked: maskApiKey(rawKey),
      isConfigured: Boolean(saved.tts) || (!isLocalTtsBaseURL(settings.baseURL) && hasKey),
      presets,
    };
  }

  async saveTtsSettings(
    input: Partial<TtsSettings> & { apiKey?: string; clearKey?: boolean },
  ): Promise<{
    settings: TtsSettings;
    hasKey: boolean;
    keyMasked: string;
    isConfigured: boolean;
    presets: ResolvedTtsPresetInfo[];
  }> {
    const saved = await this.readRaw();
    const current = saved.tts ?? this.resolveDefaultTtsSettings();
    const merged = TtsSettingsSchema.parse({
      ...current,
      ...input,
      baseURL: (input.baseURL ?? current.baseURL).trim().replace(/\/+$/, ""),
      apiKeyEnv: (input.apiKeyEnv ?? current.apiKeyEnv).trim().toUpperCase(),
      model: (input.model ?? current.model).trim(),
      voice: (input.voice ?? current.voice).trim(),
    });
    saved.tts = merged;
    await this.writeRaw(saved);

    if (input.clearKey) {
      delete this.env[merged.apiKeyEnv];
      if (this.envFilePath) {
        await upsertEnvFileVar(this.envFilePath, merged.apiKeyEnv, null);
      }
    } else if (typeof input.apiKey === "string" && input.apiKey.trim().length > 0) {
      const cleanKey = input.apiKey.trim();
      this.env[merged.apiKeyEnv] = cleanKey;
      if (this.envFilePath) {
        await upsertEnvFileVar(this.envFilePath, merged.apiKeyEnv, cleanKey);
      }
    }

    return this.getTtsSettings();
  }

  resolveEnvValue(envName: string): string | undefined {
    return this.env[envName];
  }

  async getProviderConfig(id: string): Promise<ProviderConfig | null> {
    const { providers } = await this.listProviders();
    const found = providers.find((p) => p.id === id);
    if (!found) return null;
    return {
      baseURL: found.baseURL,
      apiKeyEnv: found.apiKeyEnv,
      ...(found.pricingPer1M ? { pricingPer1M: found.pricingPer1M } : {}),
    };
  }

  async applyModelSelectionsToNovelConfig(
    config: NovelConfig,
    selection: Partial<DefaultModelProfile>,
  ): Promise<NovelConfig> {
    const { providers, defaults } = await this.listProviders();
    const providerMap = new Map(providers.map((p) => [p.id, p]));

    const fastProvider = selection.fastProvider ?? defaults.fastProvider;
    const fastModel = selection.fastModel ?? defaults.fastModel;
    const fastThinking = selection.fastThinking ?? defaults.fastThinking;
    const proProvider = selection.proProvider ?? defaults.proProvider;
    const proModel = selection.proModel ?? defaults.proModel;
    const proThinking = selection.proThinking ?? defaults.proThinking;

    const nextProviders: Record<string, ProviderConfig> = { ...config.providers };
    for (const pid of new Set([fastProvider, proProvider])) {
      const info = providerMap.get(pid);
      if (info) {
        nextProviders[pid] = {
          baseURL: info.baseURL,
          apiKeyEnv: info.apiKeyEnv,
          ...(info.pricingPer1M ? { pricingPer1M: info.pricingPer1M } : {}),
        };
      }
    }

    const fastRoles = ["outliner", "writer", "lineEditor", "archivist"] as const;
    const proRoles = ["architect", "critic", "auditor"] as const;

    const nextModels = { ...config.models };
    for (const role of fastRoles) {
      const existing = nextModels[role];
      nextModels[role] = {
        ...existing,
        provider: fastProvider,
        model: fastModel,
        thinking: fastThinking,
        maxTokens: fastThinking
          ? Math.max(existing.maxTokens, 16384)
          : Math.min(existing.maxTokens, 8192),
      };
    }
    for (const role of proRoles) {
      const existing = nextModels[role];
      nextModels[role] = {
        ...existing,
        provider: proProvider,
        model: proModel,
        thinking: proThinking,
        maxTokens: proThinking
          ? Math.max(existing.maxTokens, role === "auditor" ? 16384 : 24576)
          : Math.min(existing.maxTokens, 8192),
      };
    }

    return {
      ...config,
      providers: nextProviders,
      models: nextModels,
    };
  }

  getSavedNovelsRootDirSync(): string | null {
    try {
      if (!existsSync(this.settingsFilePath)) return null;
      const raw = readFileSync(this.settingsFilePath, "utf8");
      const parsed = GlobalSettingsFileSchema.safeParse(JSON.parse(raw));
      if (!parsed.success || !parsed.data.novelsRootDir) return null;
      return parsed.data.novelsRootDir;
    } catch {
      return null;
    }
  }

  async saveNovelsRootDir(dir: string | null): Promise<void> {
    const file = await this.readRaw();
    if (dir && dir.trim()) {
      file.novelsRootDir = path.resolve(dir.trim());
    } else {
      delete file.novelsRootDir;
    }
    await this.writeRaw(file);
  }

  async testConnection(input: {
    providerId?: string;
    baseURL?: string;
    apiKey?: string;
    apiKeyEnv?: string;
    model: string;
    fetchImpl?: typeof fetch;
  }): Promise<{
    ok: boolean;
    latencyMs: number;
    model: string;
    replyPreview?: string;
    error?: string;
  }> {
    const startedAt = Date.now();
    const { providers } = await this.listProviders();
    const matched = input.providerId
      ? providers.find((p) => p.id === input.providerId)
      : undefined;

    const baseURL = (input.baseURL ?? matched?.baseURL ?? "").trim().replace(/\/+$/, "");
    const apiKeyEnv = (input.apiKeyEnv ?? matched?.apiKeyEnv ?? "").trim();
    const model = input.model.trim();

    if (!baseURL) {
      return { ok: false, latencyMs: 0, model, error: "缺少 Base URL" };
    }
    if (!model) {
      return { ok: false, latencyMs: 0, model, error: "请先填写要测试的模型名称" };
    }

    const isLocal = Boolean(matched?.isLocal || isLocalBaseURL(baseURL));
    const resolvedKey =
      (input.apiKey && input.apiKey.trim()) ||
      (apiKeyEnv ? this.env[apiKeyEnv]?.trim() : undefined) ||
      (isLocal ? "local-ollama" : "");

    if (!resolvedKey || resolvedKey.startsWith("sk-replace-")) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        model,
        error: `未检测到可用 API Key（请填写密钥或配置环境变量 ${apiKeyEnv || "API_KEY"}）`,
      };
    }

    const fetchImpl = input.fetchImpl ?? globalThis.fetch;
    const endpoint = `${baseURL}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resolvedKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with OK only." }],
          max_tokens: 16,
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      if (!response.ok) {
        let detail = rawText.slice(0, 220);
        try {
          const parsedErr = JSON.parse(rawText) as {
            error?: { message?: string } | string;
            message?: string;
          };
          if (typeof parsedErr.error === "string") detail = parsedErr.error;
          else if (parsedErr.error?.message) detail = parsedErr.error.message;
          else if (parsedErr.message) detail = parsedErr.message;
        } catch {
          // keep rawText slice
        }
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          model,
          error: `HTTP ${response.status}：${detail || response.statusText}`,
        };
      }

      const payload = JSON.parse(rawText) as {
        choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
      };
      const first = payload.choices?.[0]?.message;
      const replyPreview = (first?.content ?? first?.reasoning_content ?? "OK").trim().slice(0, 80);
      return {
        ok: true,
        latencyMs: Date.now() - startedAt,
        model,
        replyPreview: replyPreview || "OK",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        model,
        error: msg,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
