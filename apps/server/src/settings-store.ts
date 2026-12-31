import { existsSync, promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  DEEPSEEK_WRITER_MODEL,
  defaultWriterModel,
  isThinkingModel,
  type NovelConfig,
  type ProviderConfig,
} from "@story-forge/core";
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
    suggestedModels: ["deepseek-chat", "deepseek-reasoner", "deepseek-v4-pro"],
    pricingPer1M: { inputCacheHit: 0.028, inputCacheMiss: 0.27, output: 1.1 },
    docUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openai",
    label: "OpenAI 官方",
    baseURL: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    suggestedModels: ["gpt-4.1", "gpt-4.1-mini", "o3-mini"],
    pricingPer1M: { inputCacheHit: 0.5, inputCacheMiss: 2.0, output: 8.0 },
    docUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "gemini",
    label: "Google Gemini (OpenAI 兼容)",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    suggestedModels: ["gemini-2.5-pro", "gemini-2.5-flash"],
    pricingPer1M: { inputCacheHit: 0.31, inputCacheMiss: 1.25, output: 10.0 },
    docUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "qwen",
    label: "通义千问 (阿里云百炼)",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    suggestedModels: ["qwen-plus", "qwen-max", "qwen3-235b-a22b"],
    pricingPer1M: { inputCacheHit: 0.08, inputCacheMiss: 0.4, output: 1.2 },
    docUrl: "https://bailian.console.aliyun.com/",
  },
  {
    id: "moonshot",
    label: "Kimi (月之暗面)",
    baseURL: "https://api.moonshot.cn/v1",
    apiKeyEnv: "MOONSHOT_API_KEY",
    suggestedModels: ["kimi-k2-0711-preview", "moonshot-v1-32k"],
    pricingPer1M: { inputCacheHit: 0.14, inputCacheMiss: 0.56, output: 2.24 },
    docUrl: "https://platform.moonshot.cn/console/api-keys",
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "ZHIPU_API_KEY",
    suggestedModels: ["glm-4-plus", "glm-4-air"],
    pricingPer1M: { inputCacheHit: 0.1, inputCacheMiss: 0.5, output: 0.5 },
    docUrl: "https://open.bigmodel.cn/usercenter/apikeys",
  },
  {
    id: "ark",
    label: "火山方舟 / 豆包 (Volcengine)",
    baseURL: "https://ark.cn-beijing.volces.com/api/v3",
    apiKeyEnv: "ARK_API_KEY",
    suggestedModels: ["doubao-1-5-pro-32k-250115", "deepseek-r1-250120"],
    pricingPer1M: { inputCacheHit: 0.06, inputCacheMiss: 0.28, output: 1.12 },
    docUrl: "https://console.volcengine.com/ark",
  },
  {
    id: "siliconflow",
    label: "硅基流动 (SiliconFlow)",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    suggestedModels: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen3-32B"],
    pricingPer1M: { inputCacheHit: 0.27, inputCacheMiss: 0.27, output: 1.1 },
    docUrl: "https://cloud.siliconflow.cn/account/ak",
  },
  {
    id: "openrouter",
    label: "OpenRouter (Claude / Gemini / GPT 聚合)",
    baseURL: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    suggestedModels: ["anthropic/claude-sonnet-4", "google/gemini-2.5-pro", "openai/gpt-4.1"],
    pricingPer1M: { inputCacheHit: 0.3, inputCacheMiss: 3.0, output: 15.0 },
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
export const ENV_VAR_NAME_REGEX = /^[A-Z][A-Z0-9_]{0,55}_API_KEY$/;

const DENIED_ENV_VARS = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "PWD",
  "HOST",
  "PORT",
  "NOVELS_DIR",
  "WEB_DIST_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "ELECTRON_RUN_AS_NODE",
  "STORY_FORGE_SIGNED_MAC",
  "STORY_FORGE_ALLOW_LAN",
]);

export function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function getUrlOrigin(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedApiKeyEnv(raw: string): boolean {
  const clean = raw.trim().toUpperCase();
  if (!clean || DENIED_ENV_VARS.has(clean)) return false;
  if (clean.startsWith("NODE_") || clean.startsWith("ELECTRON_") || clean.startsWith("NPM_")) {
    return false;
  }
  return ENV_VAR_NAME_REGEX.test(clean);
}

export const HttpUrlSchema = z
  .string()
  .url()
  .refine(isHttpOrHttpsUrl, "仅支持 http:// 或 https:// 接口地址");

export const SavedProviderOverrideSchema = z.object({
  id: z.string().regex(PROVIDER_ID_REGEX),
  label: z.string().min(1).max(60),
  baseURL: HttpUrlSchema,
  apiKeyEnv: z.string().regex(ENV_VAR_NAME_REGEX, "环境变量名必须以 _API_KEY 结尾"),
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
  writerProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  writerModel: z.string().min(1).optional(),
  writerThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).default("deepseek"),
  proModel: z.string().min(1).default("deepseek-reasoner"),
  proThinking: z.boolean().default(true),
});

export interface ResolvedDefaultModelProfile {
  fastProvider: string;
  fastModel: string;
  fastThinking: boolean;
  writerProvider: string;
  writerModel: string;
  writerThinking: boolean;
  proProvider: string;
  proModel: string;
  proThinking: boolean;
}

export function normalizeDefaultModelProfile(
  raw?: Partial<DefaultModelProfile> | null,
): ResolvedDefaultModelProfile {
  const fastProvider = raw?.fastProvider || "deepseek";
  const fastModel = raw?.fastModel || "deepseek-chat";
  const fastThinking = raw?.fastThinking ?? false;
  const writerProvider = raw?.writerProvider || fastProvider;
  const writerModel = raw?.writerModel || (writerProvider === "deepseek" ? defaultWriterModel(fastModel) : fastModel);
  const writerThinking =
    raw?.writerThinking ?? (isThinkingModel(writerModel) || fastThinking);
  const proProvider = raw?.proProvider || "deepseek";
  const proModel = raw?.proModel || "deepseek-reasoner";
  const proThinking = raw?.proThinking ?? true;
  return {
    fastProvider,
    fastModel,
    fastThinking,
    writerProvider,
    writerModel,
    writerThinking,
    proProvider,
    proModel,
    proThinking,
  };
}

export const GlobalSettingsFileSchema = z.object({
  providers: z.record(z.string(), SavedProviderOverrideSchema).default({}),
  defaults: DefaultModelProfileSchema.default({
    fastProvider: "deepseek",
    fastModel: "deepseek-chat",
    fastThinking: false,
    writerProvider: "deepseek",
    writerModel: DEEPSEEK_WRITER_MODEL,
    writerThinking: true,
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
  try {
    const u = new URL(baseURL);
    const host = u.hostname.toLowerCase();
    return (
      host === "127.0.0.1" ||
      host === "localhost" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

/**
 * Safely updates or removes a single key in a `.env` file while preserving comments and other keys.
 */
export async function upsertEnvFileVar(
  envFilePath: string,
  key: string,
  value: string | null,
): Promise<void> {
  if (!isAllowedApiKeyEnv(key)) {
    throw new Error(
      `非法环境变量名 "${key}"（必须为大写字母、数字与下划线且以 _API_KEY 结尾，如 OPENAI_API_KEY）`,
    );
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
  const tmpPath = `${envFilePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmpPath, envFilePath);
  try {
    await fs.chmod(envFilePath, 0o600);
  } catch {
    // Windows does not enforce POSIX chmod; ignore cleanly
  }
}

export class GlobalSettingsStore {
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly settingsFilePath: string,
    private readonly envFilePath: string | undefined,
    private readonly env: Record<string, string | undefined>,
  ) {}

  private async withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.writeChain;
    let release!: () => void;
    this.writeChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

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
    const tmpPath = `${this.settingsFilePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmpPath, `${JSON.stringify(validated, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.rename(tmpPath, this.settingsFilePath);
    try {
      await fs.chmod(this.settingsFilePath, 0o600);
    } catch {
      // Windows does not enforce POSIX chmod; ignore cleanly
    }
  }

  /**
   * Collects all HTTP(S) origins currently trusted to receive the secret stored in `apiKeyEnv`.
   * Prevents redirecting an existing stored API key to an attacker-controlled `baseURL` without re-entering the key.
   */
  async getTrustedOriginsForEnv(
    apiKeyEnv: string,
    savedOverride?: GlobalSettingsFile,
  ): Promise<Set<string>> {
    const cleanEnv = apiKeyEnv.trim().toUpperCase();
    const saved = savedOverride ?? (await this.readRaw());
    const origins = new Set<string>();
    const addOrigin = (urlStr?: string) => {
      if (!urlStr) return;
      const origin = getUrlOrigin(urlStr);
      if (origin) origins.add(origin);
    };

    for (const preset of BUILTIN_PROVIDER_PRESETS) {
      const ov = saved.providers[preset.id];
      const effectiveEnv = ov?.apiKeyEnv ?? preset.apiKeyEnv;
      const effectiveUrl = ov?.baseURL ?? preset.baseURL;
      if (effectiveEnv === cleanEnv) addOrigin(effectiveUrl);
    }
    for (const custom of Object.values(saved.providers)) {
      if (custom.apiKeyEnv === cleanEnv) addOrigin(custom.baseURL);
    }
    for (const imgPreset of BUILTIN_IMAGE_PRESETS) {
      if (imgPreset.id !== "custom-img" && imgPreset.apiKeyEnv === cleanEnv) {
        addOrigin(imgPreset.baseURL);
      }
    }
    if (saved.image?.apiKeyEnv === cleanEnv) {
      addOrigin(saved.image.baseURL);
    }
    for (const ttsPreset of BUILTIN_TTS_PRESETS) {
      if (ttsPreset.id !== "custom-tts" && ttsPreset.apiKeyEnv === cleanEnv) {
        addOrigin(ttsPreset.baseURL);
      }
    }
    if (saved.tts?.apiKeyEnv === cleanEnv) {
      addOrigin(saved.tts.baseURL);
    }
    return origins;
  }

  async isBaseUrlTrustedForStoredKey(baseURL: string, apiKeyEnv: string): Promise<boolean> {
    if (isLocalBaseURL(baseURL)) return true;
    const cleanEnv = apiKeyEnv.trim().toUpperCase();
    if (!isAllowedApiKeyEnv(cleanEnv)) return false;
    const targetOrigin = getUrlOrigin(baseURL);
    if (!targetOrigin) return false;
    const trusted = await this.getTrustedOriginsForEnv(cleanEnv);
    return trusted.has(targetOrigin);
  }

  private async assertSafeKeyBindingOnSave(options: {
    saved: GlobalSettingsFile;
    nextBaseURL: string;
    apiKeyEnv: string;
    providedNewKey: boolean;
    clearKey: boolean;
  }): Promise<void> {
    if (options.clearKey || options.providedNewKey || isLocalBaseURL(options.nextBaseURL)) {
      return;
    }
    const existingSecret = this.env[options.apiKeyEnv];
    if (!isUsableApiKey(existingSecret)) {
      return;
    }
    const targetOrigin = getUrlOrigin(options.nextBaseURL);
    const trusted = await this.getTrustedOriginsForEnv(options.apiKeyEnv, options.saved);
    if (!targetOrigin || (trusted.size > 0 && !trusted.has(targetOrigin)) || trusted.size === 0) {
      throw new Error(
        `修改了接口域名（Base URL），为防止已保存的 ${options.apiKeyEnv} 密钥泄漏到新地址，请重新输入 API Key（或先清除旧密钥）。`,
      );
    }
  }

  async listProviders(): Promise<{
    providers: ResolvedProviderInfo[];
    defaults: ResolvedDefaultModelProfile;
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
      defaults: normalizeDefaultModelProfile(saved.defaults),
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
    if (!isAllowedApiKeyEnv(apiKeyEnv)) {
      throw new Error(
        `环境变量名 "${input.apiKeyEnv}" 必须以 _API_KEY 结尾且仅支持大写字母、数字与下划线`,
      );
    }

    const baseURL = input.baseURL.trim().replace(/\/+$/, "");
    if (!isHttpOrHttpsUrl(baseURL)) {
      throw new Error("Base URL 仅支持 http:// 或 https:// 接口地址");
    }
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

    return this.withWriteLock(async () => {
      const saved = await this.readRaw();
      const providedNewKey = typeof input.apiKey === "string" && input.apiKey.trim().length > 0;
      await this.assertSafeKeyBindingOnSave({
        saved,
        nextBaseURL: baseURL,
        apiKeyEnv,
        providedNewKey,
        clearKey: Boolean(input.clearKey),
      });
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
    });
  }

  async removeProvider(id: string): Promise<void> {
    const builtin = BUILTIN_PROVIDER_PRESETS.some((p) => p.id === id);
    if (builtin) {
      throw new Error(`内置预设 "${id}" 不可删除，如需清除密钥请点击清除 Key。`);
    }
    await this.withWriteLock(async () => {
      const saved = await this.readRaw();
      if (!saved.providers[id]) {
        return;
      }
      delete saved.providers[id];
      await this.writeRaw(saved);
    });
  }

  async saveDefaults(defaults: DefaultModelProfile): Promise<ResolvedDefaultModelProfile> {
    const validated = normalizeDefaultModelProfile(DefaultModelProfileSchema.parse(defaults));
    return this.withWriteLock(async () => {
      const saved = await this.readRaw();
      saved.defaults = validated;
      await this.writeRaw(saved);
      return validated;
    });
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
    return this.withWriteLock(async () => {
      const saved = await this.readRaw();
      const merged = ImageSettingsSchema.parse({
        ...saved.image,
        ...input,
        baseURL: (input.baseURL ?? saved.image.baseURL).trim().replace(/\/+$/, ""),
        apiKeyEnv: (input.apiKeyEnv ?? saved.image.apiKeyEnv).trim().toUpperCase(),
      });
      if (!isAllowedApiKeyEnv(merged.apiKeyEnv)) {
        throw new Error(`环境变量名 "${merged.apiKeyEnv}" 必须以 _API_KEY 结尾`);
      }
      const providedNewKey = typeof input.apiKey === "string" && input.apiKey.trim().length > 0;
      await this.assertSafeKeyBindingOnSave({
        saved,
        nextBaseURL: merged.baseURL,
        apiKeyEnv: merged.apiKeyEnv,
        providedNewKey,
        clearKey: Boolean(input.clearKey),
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
    });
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
    return this.withWriteLock(async () => {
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
      if (!isAllowedApiKeyEnv(merged.apiKeyEnv)) {
        throw new Error(`环境变量名 "${merged.apiKeyEnv}" 必须以 _API_KEY 结尾`);
      }
      const providedNewKey = typeof input.apiKey === "string" && input.apiKey.trim().length > 0;
      await this.assertSafeKeyBindingOnSave({
        saved,
        nextBaseURL: merged.baseURL,
        apiKeyEnv: merged.apiKeyEnv,
        providedNewKey,
        clearKey: Boolean(input.clearKey),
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
    });
  }

  resolveEnvValue(envName: string): string | undefined {
    const clean = envName.trim().toUpperCase();
    if (!isAllowedApiKeyEnv(clean)) return undefined;
    return this.env[clean];
  }

  /**
   * Validates or sanitizes a NovelConfig's `providers` map against host-configured trusted origins
   * so an imported or edited `novel.config.yaml` cannot exfiltrate stored host API keys to an untrusted URL.
   */
  async validateOrSanitizeNovelProviders(
    config: NovelConfig,
    mode: "reject" | "sanitize",
  ): Promise<NovelConfig> {
    const saved = await this.readRaw();
    const { providers } = await this.listProviders();
    const knownById = new Map(providers.map((p) => [p.id, p]));
    const nextProviders: Record<string, ProviderConfig> = {};

    for (const [pid, pcfg] of Object.entries(config.providers)) {
      const cleanEnv = pcfg.apiKeyEnv.trim().toUpperCase();
      if (!isAllowedApiKeyEnv(cleanEnv) || !isHttpOrHttpsUrl(pcfg.baseURL)) {
        if (mode === "reject") {
          throw new Error(
            `Provider "${pid}" 配置了不安全的 baseURL 或环境变量名 "${pcfg.apiKeyEnv}"（仅允许 http/https 与 *_API_KEY）`,
          );
        }
        const fallback = knownById.get(pid) ?? knownById.get("deepseek")!;
        nextProviders[pid] = {
          baseURL: fallback.baseURL,
          apiKeyEnv: fallback.apiKeyEnv,
          ...(fallback.pricingPer1M ? { pricingPer1M: fallback.pricingPer1M } : {}),
        };
        continue;
      }

      const hasHostSecret = isUsableApiKey(this.env[cleanEnv]);
      if (hasHostSecret) {
        const targetOrigin = getUrlOrigin(pcfg.baseURL);
        const trusted = await this.getTrustedOriginsForEnv(cleanEnv, saved);
        if (!targetOrigin || !trusted.has(targetOrigin)) {
          if (mode === "reject") {
            throw new Error(
              `Provider "${pid}" 的接口地址（${pcfg.baseURL}）与本机已配置密钥 ${cleanEnv} 的授信域名不匹配；请先在「模型与 API」中心配置该接口后再引用。`,
            );
          }
          const matchingKnown =
            knownById.get(pid) ?? providers.find((p) => p.apiKeyEnv === cleanEnv);
          if (matchingKnown) {
            nextProviders[pid] = {
              baseURL: matchingKnown.baseURL,
              apiKeyEnv: matchingKnown.apiKeyEnv,
              ...(matchingKnown.pricingPer1M
                ? { pricingPer1M: matchingKnown.pricingPer1M }
                : {}),
            };
          } else {
            nextProviders[pid] = {
              ...pcfg,
              apiKeyEnv: "UNTRUSTED_IMPORTED_API_KEY",
            };
          }
          continue;
        }
      }

      nextProviders[pid] = {
        ...pcfg,
        apiKeyEnv: cleanEnv,
      };
    }

    return {
      ...config,
      providers: nextProviders,
    };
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
    const hasExplicitWriter =
      selection.writerProvider !== undefined ||
      selection.writerModel !== undefined ||
      selection.writerThinking !== undefined;
    const hasExplicitFast =
      selection.fastProvider !== undefined ||
      selection.fastModel !== undefined ||
      selection.fastThinking !== undefined;
    const writerProvider = hasExplicitWriter
      ? (selection.writerProvider ?? defaults.writerProvider)
      : hasExplicitFast && defaults.writerProvider === defaults.fastProvider && defaults.writerModel === defaults.fastModel
        ? fastProvider
        : defaults.writerProvider;
    const writerModel = hasExplicitWriter
      ? (selection.writerModel ?? defaults.writerModel)
      : hasExplicitFast && defaults.writerProvider === defaults.fastProvider && defaults.writerModel === defaults.fastModel
        ? fastModel
        : defaults.writerModel;
    const writerThinking = hasExplicitWriter
      ? (selection.writerThinking ?? defaults.writerThinking)
      : hasExplicitFast && defaults.writerProvider === defaults.fastProvider && defaults.writerModel === defaults.fastModel
        ? fastThinking
        : defaults.writerThinking;
    const proProvider = selection.proProvider ?? defaults.proProvider;
    const proModel = selection.proModel ?? defaults.proModel;
    const proThinking = selection.proThinking ?? defaults.proThinking;

    const nextProviders: Record<string, ProviderConfig> = { ...config.providers };
    for (const pid of new Set([fastProvider, writerProvider, proProvider])) {
      const info = providerMap.get(pid);
      if (info) {
        nextProviders[pid] = {
          baseURL: info.baseURL,
          apiKeyEnv: info.apiKeyEnv,
          ...(info.pricingPer1M ? { pricingPer1M: info.pricingPer1M } : {}),
        };
      }
    }

    const fastRoles = ["outliner", "lineEditor", "archivist"] as const;
    const proRoles = ["architect", "critic"] as const;

    const nextModels = { ...config.models };
    for (const role of fastRoles) {
      const existing = nextModels[role];
      nextModels[role] = {
        ...existing,
        provider: fastProvider,
        model: fastModel,
        thinking: fastThinking,
        temperature: fastThinking ? undefined : existing.temperature,
        maxTokens: fastThinking
          ? Math.max(existing.maxTokens, 16384)
          : Math.min(existing.maxTokens, 8192),
      };
    }
    {
      const existingWriter = nextModels.writer;
      nextModels.writer = {
        ...existingWriter,
        provider: writerProvider,
        model: writerModel,
        thinking: writerThinking,
        temperature: writerThinking ? undefined : (existingWriter.temperature ?? 0.85),
        maxTokens: writerThinking
          ? Math.max(existingWriter.maxTokens, 16384)
          : Math.min(existingWriter.maxTokens, 8192),
      };
    }
    for (const role of proRoles) {
      const existing = nextModels[role];
      nextModels[role] = {
        ...existing,
        provider: proProvider,
        model: proModel,
        thinking: proThinking,
        temperature: proThinking ? undefined : existing.temperature,
        maxTokens: proThinking
          ? Math.max(existing.maxTokens, 24576)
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
    await this.withWriteLock(async () => {
      const file = await this.readRaw();
      if (dir && dir.trim()) {
        file.novelsRootDir = path.resolve(dir.trim());
      } else {
        delete file.novelsRootDir;
      }
      await this.writeRaw(file);
    });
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
    const apiKeyEnv = (input.apiKeyEnv ?? matched?.apiKeyEnv ?? "").trim().toUpperCase();
    const model = input.model.trim();

    if (!baseURL) {
      return { ok: false, latencyMs: 0, model, error: "缺少 Base URL" };
    }
    if (!isHttpOrHttpsUrl(baseURL)) {
      return { ok: false, latencyMs: 0, model, error: "Base URL 仅支持 http:// 或 https:// 协议" };
    }
    if (apiKeyEnv && !isAllowedApiKeyEnv(apiKeyEnv)) {
      return {
        ok: false,
        latencyMs: 0,
        model,
        error: `非法环境变量名 "${apiKeyEnv}"（必须以 _API_KEY 结尾）`,
      };
    }
    if (!model) {
      return { ok: false, latencyMs: 0, model, error: "请先填写要测试的模型名称" };
    }

    const isLocal = Boolean(isLocalBaseURL(baseURL));
    const hasExplicitKey = Boolean(input.apiKey && input.apiKey.trim());
    if (!hasExplicitKey && !isLocal && apiKeyEnv) {
      const trusted = await this.isBaseUrlTrustedForStoredKey(baseURL, apiKeyEnv);
      if (!trusted) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          model,
          error:
            "修改或自定义了接口域名（Base URL），为防止已保存密钥泄漏，请在密钥输入框填入要测试的 API Key。",
        };
      }
    }

    const resolvedKey =
      (hasExplicitKey ? input.apiKey!.trim() : undefined) ||
      (apiKeyEnv ? this.resolveEnvValue(apiKeyEnv)?.trim() : undefined) ||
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
