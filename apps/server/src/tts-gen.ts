import { createHash } from "node:crypto";
import { z } from "zod";

const TTS_ENV_VAR_REGEX = /^[A-Z][A-Z0-9_]{0,55}_API_KEY$/;
const MAX_TTS_AUDIO_BYTES = 25 * 1024 * 1024;

function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d{1,3})\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  const m100 = h.match(/^100\.(\d{1,3})\./);
  if (m100 && Number(m100[1]) >= 64 && Number(m100[1]) <= 127) return true;
  if (/^(?:fc|fd|fe80:)/i.test(h)) return true;
  return false;
}

function assertSafeSecondaryAudioUrl(rawUrl: string, allowLoopbackHttp: boolean): void {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("语音接口返回的音频下载 URL 格式非法");
  }
  const host = u.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  if (allowLoopbackHttp && isLoopback && (u.protocol === "http:" || u.protocol === "https:")) {
    return;
  }
  if (u.protocol !== "https:") {
    throw new Error("安全拦截：远程语音下载 URL 必须使用 HTTPS 协议");
  }
  if (isPrivateOrMetadataHost(host)) {
    throw new Error("安全拦截：已拒绝访问内网或云元数据地址的音频下载 URL");
  }
}

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

const SILICONFLOW_BUILTIN_VOICES = new Set([
  "alex",
  "benjamin",
  "charles",
  "david",
  "anna",
  "bella",
  "claire",
  "diana",
]);

export const DEFAULT_TTS_INSTRUCTIONS =
  "用自然沉稳、富有画面感的中文有声书旁白口吻朗读，节奏松弛有度，人物对白略带情绪起伏，切忌机械播报腔。";

export type TtsProtocol = "openai" | "dashscope";

export interface TtsVoiceOption {
  id: string;
  label: string;
}

export interface TtsProviderPreset {
  id: string;
  label: string;
  protocol: TtsProtocol;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  defaultVoice: string;
  suggestedVoices: TtsVoiceOption[];
  isLocal?: boolean;
  supportsInstructions?: boolean;
  docUrl?: string;
}

export const BUILTIN_TTS_PRESETS: TtsProviderPreset[] = [
  {
    id: "siliconflow-tts",
    label: "硅基流动 (CosyVoice2 / IndexTTS，超拟人中文)",
    protocol: "openai",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    suggestedModels: [
      "FunAudioLLM/CosyVoice2-0.5B",
      "IndexTeam/IndexTTS-2",
      "fishaudio/fish-speech-1.5",
    ],
    defaultVoice: "FunAudioLLM/CosyVoice2-0.5B:alex",
    suggestedVoices: [
      { id: "FunAudioLLM/CosyVoice2-0.5B:alex", label: "Alex · 沉稳男声（小说旁白推荐）" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:benjamin", label: "Benjamin · 低沉磁性男声（悬疑/历史）" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:charles", label: "Charles · 醇厚男声" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:david", label: "David · 阳光清亮男声" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:anna", label: "Anna · 沉稳温润女声（旁白推荐）" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:claire", label: "Claire · 温柔细腻女声（言情/日常）" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:bella", label: "Bella · 饱满富有表现力女声" },
      { id: "FunAudioLLM/CosyVoice2-0.5B:diana", label: "Diana · 轻快灵动女声" },
    ],
    docUrl: "https://cloud.siliconflow.cn/account/ak",
  },
  {
    id: "dashscope-tts",
    label: "阿里云百炼 (Qwen3-TTS-Flash，拟人中文与方言)",
    protocol: "dashscope",
    baseURL: "https://dashscope.aliyuncs.com/api/v1",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    suggestedModels: ["qwen3-tts-flash", "qwen-tts"],
    defaultVoice: "Ethan",
    suggestedVoices: [
      { id: "Ethan", label: "Ethan · 晨煦（温暖沉稳男声，旁白推荐）" },
      { id: "Cherry", label: "Cherry · 芊悦（自然亲切女声）" },
      { id: "Serena", label: "Serena · 苏瑶（温柔知性女声）" },
      { id: "Chelsie", label: "Chelsie · 千雪（灵动轻小说女声）" },
      { id: "Dylan", label: "Dylan · 晓东（北京腔男声）" },
      { id: "Jada", label: "Jada · 阿珍（上海话女声）" },
      { id: "Sunny", label: "Sunny · 晴儿（四川话女声）" },
    ],
    docUrl: "https://bailian.console.aliyun.com/",
  },
  {
    id: "openai-tts",
    label: "OpenAI (gpt-4o-mini-tts / tts-1-hd)",
    protocol: "openai",
    baseURL: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    suggestedModels: ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"],
    defaultVoice: "coral",
    suggestedVoices: [
      { id: "coral", label: "Coral · 温暖自然（gpt-4o-mini-tts 推荐）" },
      { id: "onyx", label: "Onyx · 沉稳厚重男声" },
      { id: "nova", label: "Nova · 清晰柔和女声" },
      { id: "sage", label: "Sage · 冷静知性" },
      { id: "ash", label: "Ash · 低沉克制" },
      { id: "ballad", label: "Ballad · 舒缓叙事" },
      { id: "echo", label: "Echo · 温和男声" },
      { id: "alloy", label: "Alloy · 中性平稳" },
      { id: "shimmer", label: "Shimmer · 轻柔明亮" },
    ],
    supportsInstructions: true,
    docUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "zhipu-tts",
    label: "智谱 GLM-TTS",
    protocol: "openai",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "ZHIPU_API_KEY",
    suggestedModels: ["glm-tts"],
    defaultVoice: "tongtong",
    suggestedVoices: [
      { id: "tongtong", label: "彤彤 · 自然亲切女声" },
      { id: "xiaochen", label: "小陈 · 沉稳男声" },
      { id: "chuichui", label: "锤锤 · 活泼男声" },
      { id: "jam", label: "Jam · 磁性男声" },
      { id: "kazi", label: "Kazi · 故事旁白" },
      { id: "douji", label: "豆叽 · 轻快解说" },
      { id: "luodo", label: "罗多 · 沉着叙事" },
    ],
    docUrl: "https://open.bigmodel.cn/usercenter/apikeys",
  },
  {
    id: "local-tts",
    label: "本地神经 TTS（Kokoro / CosyVoice / GPT-SoVITS，零费用离线）",
    protocol: "openai",
    baseURL: "http://127.0.0.1:8880/v1",
    apiKeyEnv: "LOCAL_TTS_API_KEY",
    suggestedModels: ["kokoro", "tts-1", "cosyvoice"],
    defaultVoice: "zf_xiaoxiao",
    suggestedVoices: [
      { id: "zf_xiaoxiao", label: "Kokoro 晓晓 (zf_xiaoxiao · 中文女声)" },
      { id: "zf_xiaoyi", label: "Kokoro 晓伊 (zf_xiaoyi · 中文女声)" },
      { id: "zf_xiaobei", label: "Kokoro 晓北 (zf_xiaobei · 中文女声)" },
      { id: "zf_xiaoni", label: "Kokoro 晓妮 (zf_xiaoni · 中文女声)" },
      { id: "zm_yunxi", label: "Kokoro 云希 (zm_yunxi · 中文男声)" },
      { id: "zm_yunjian", label: "Kokoro 云健 (zm_yunjian · 中文男声)" },
      { id: "zm_yunyang", label: "Kokoro 云扬 (zm_yunyang · 中文男声)" },
      { id: "zm_yunxia", label: "Kokoro 云夏 (zm_yunxia · 中文男声)" },
    ],
    isLocal: true,
    docUrl: "https://github.com/remsky/Kokoro-FastAPI",
  },
  {
    id: "custom-tts",
    label: "自定义 OpenAI 兼容语音接口（OneAPI / NewAPI / Fish / MiniMax 网关）",
    protocol: "openai",
    baseURL: "https://api.openai.com/v1",
    apiKeyEnv: "TTS_API_KEY",
    suggestedModels: ["gpt-4o-mini-tts", "tts-1"],
    defaultVoice: "alloy",
    suggestedVoices: [],
  },
];

export const TtsSettingsSchema = z.object({
  presetId: z.string().min(1).default("siliconflow-tts"),
  protocol: z.enum(["openai", "dashscope"]).default("openai"),
  baseURL: z
    .string()
    .url()
    .refine(isHttpOrHttpsUrl, "Base URL 仅支持 http:// 或 https:// 协议")
    .default("https://api.siliconflow.cn/v1"),
  apiKeyEnv: z.string().regex(TTS_ENV_VAR_REGEX).default("SILICONFLOW_API_KEY"),
  model: z.string().min(1).default("FunAudioLLM/CosyVoice2-0.5B"),
  voice: z.string().min(1).default("FunAudioLLM/CosyVoice2-0.5B:alex"),
  instructions: z.string().max(400).default(DEFAULT_TTS_INSTRUCTIONS),
});

export type TtsSettings = z.infer<typeof TtsSettingsSchema>;

export function isLocalTtsBaseURL(baseURL: string): boolean {
  try {
    const u = new URL(baseURL);
    return (
      u.hostname === "localhost" ||
      u.hostname === "127.0.0.1" ||
      u.hostname === "::1" ||
      u.hostname === "0.0.0.0"
    );
  } catch {
    return false;
  }
}

/**
 * Clean Markdown / literary punctuation artifacts so TTS narrates smoothly
 * without reading symbols aloud or stumbling over em-dashes and ellipses.
 */
export function normalizeTextForSpeech(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[「『]/g, "“")
    .replace(/[」』]/g, "”")
    .replace(/——+/g, "，")
    .replace(/……+/g, "……")
    .replace(/\.{3,}/g, "……")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectAudioFormat(
  buf: Buffer,
  fallbackMime?: string,
): { mediaType: string; ext: string } {
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return { mediaType: "audio/wav", ext: "wav" };
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "OggS") {
    return { mediaType: "audio/ogg", ext: "ogg" };
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "fLaC") {
    return { mediaType: "audio/flac", ext: "flac" };
  }
  if (
    (buf.length >= 3 && buf.subarray(0, 3).toString("ascii") === "ID3") ||
    (buf.length >= 2 && buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0)
  ) {
    return { mediaType: "audio/mpeg", ext: "mp3" };
  }
  if (buf.length >= 8 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return { mediaType: "audio/mp4", ext: "m4a" };
  }

  const cleanMime = (fallbackMime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleanMime.includes("wav")) return { mediaType: "audio/wav", ext: "wav" };
  if (cleanMime.includes("ogg") || cleanMime.includes("opus")) {
    return { mediaType: "audio/ogg", ext: "ogg" };
  }
  if (cleanMime.includes("aac")) return { mediaType: "audio/aac", ext: "aac" };
  if (cleanMime.includes("flac")) return { mediaType: "audio/flac", ext: "flac" };
  if (cleanMime.includes("mp4") || cleanMime.includes("m4a")) {
    return { mediaType: "audio/mp4", ext: "m4a" };
  }
  return { mediaType: "audio/mpeg", ext: "mp3" };
}

export function resolveVoiceForProvider(baseURL: string, model: string, voice: string): string {
  const cleanVoice = voice.trim();
  const cleanModel = model.trim();
  if (!cleanVoice) return cleanVoice;
  if (!baseURL.toLowerCase().includes("siliconflow")) {
    return cleanVoice;
  }
  // Preserve user-uploaded / cloned SiliconFlow voice URIs (`speech:...`)
  if (cleanVoice.startsWith("speech:")) {
    return cleanVoice;
  }
  if (!cleanVoice.includes(":")) {
    return `${cleanModel}:${cleanVoice}`;
  }
  const colonIdx = cleanVoice.lastIndexOf(":");
  const suffix = cleanVoice.slice(colonIdx + 1).toLowerCase();
  if (SILICONFLOW_BUILTIN_VOICES.has(suffix)) {
    return `${cleanModel}:${suffix}`;
  }
  return cleanVoice;
}

function extractUpstreamError(rawText: string, statusText: string): string {
  let detail = rawText.slice(0, 260);
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") detail = parsed.error;
    else if (parsed.error?.message) detail = parsed.error.message;
    else if (parsed.message) detail = parsed.message;
  } catch {
    // keep raw slice
  }
  return detail || statusText;
}

export async function synthesizeSpeechAsset(options: {
  protocol: TtsProtocol;
  baseURL: string;
  apiKey?: string;
  model: string;
  voice: string;
  text: string;
  speed?: number;
  instructions?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ data: Buffer; mediaType: string; ext: string }> {
  const baseURL = options.baseURL.trim().replace(/\/+$/, "");
  const isLocal = isLocalTtsBaseURL(baseURL);
  const apiKey = options.apiKey?.trim() || (isLocal ? "local-tts" : "");
  if (!apiKey || apiKey.startsWith("sk-replace-")) {
    throw new Error("未检测到语音合成 API Key，请先在「模型与 API → 语音听书 TTS」中配置密钥。");
  }

  const inputText = normalizeTextForSpeech(options.text);
  if (!inputText) {
    throw new Error("待朗读文本为空");
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const speed =
    typeof options.speed === "number" && Number.isFinite(options.speed)
      ? Math.max(0.5, Math.min(2.0, options.speed))
      : 1.0;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);

  try {
    if (options.protocol === "dashscope") {
      const endpoint = baseURL.endsWith("/generation")
        ? baseURL
        : `${baseURL}/services/aigc/multimodal-generation/generation`;

      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: options.model.trim(),
          input: {
            text: inputText,
            voice: options.voice.trim() || "Ethan",
            language_type: "Chinese",
          },
        }),
        signal: controller.signal,
      });

      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`百炼语音接口报错 (HTTP ${res.status})：${extractUpstreamError(rawText, res.statusText)}`);
      }

      const payload = JSON.parse(rawText) as {
        output?: {
          audio?: {
            url?: string;
            data?: string;
          };
        };
      };

      const audioBase64 = payload.output?.audio?.data;
      if (audioBase64) {
        const data = Buffer.from(audioBase64, "base64");
        if (data.length === 0) throw new Error("百炼语音接口返回空音频数据");
        if (data.length > MAX_TTS_AUDIO_BYTES) {
          throw new Error("百炼语音接口返回的音频体积超过 25MB 安全上限");
        }
        const detected = detectAudioFormat(data, "audio/wav");
        return { data, ...detected };
      }

      const audioUrl = payload.output?.audio?.url;
      if (!audioUrl) {
        throw new Error("百炼语音接口未返回音频 URL 或数据，请检查模型名与音色名称。");
      }
      assertSafeSecondaryAudioUrl(audioUrl, isLocal);

      const dl = await fetchImpl(audioUrl, { signal: controller.signal, redirect: "error" });
      if (!dl.ok) {
        throw new Error(`下载百炼语音音频失败 (HTTP ${dl.status})`);
      }
      const declaredLen = Number.parseInt(dl.headers.get("content-length") ?? "0", 10);
      if (declaredLen > MAX_TTS_AUDIO_BYTES) {
        throw new Error("下载的语音音频超过 25MB 安全上限");
      }
      const data = Buffer.from(await dl.arrayBuffer());
      if (data.length === 0) throw new Error("下载到的语音音频为空");
      if (data.length > MAX_TTS_AUDIO_BYTES) {
        throw new Error("下载的语音音频超过 25MB 安全上限");
      }
      const detected = detectAudioFormat(data, dl.headers.get("content-type") ?? undefined);
      return { data, ...detected };
    }

    // Standard OpenAI-compatible `/audio/speech` protocol
    const endpoint = baseURL.endsWith("/audio/speech") ? baseURL : `${baseURL}/audio/speech`;
    const model = options.model.trim();
    const voice = resolveVoiceForProvider(baseURL, model, options.voice);
    const isZhipu = baseURL.toLowerCase().includes("bigmodel.cn");

    const body: Record<string, unknown> = {
      model,
      input: inputText,
      voice,
      speed,
      response_format: isZhipu ? "wav" : "mp3",
    };

    if (options.instructions?.trim() && model.toLowerCase().includes("gpt-4o-mini-tts")) {
      body.instructions = options.instructions.trim();
    }

    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok) {
      const rawText = await res.text().catch(() => "");
      throw new Error(`语音合成接口报错 (HTTP ${res.status})：${extractUpstreamError(rawText, res.statusText)}`);
    }

    // Some gateways occasionally return HTTP 200 with a JSON error payload
    if (contentType.toLowerCase().includes("application/json")) {
      const rawText = await res.text();
      throw new Error(`语音接口返回 JSON 而非音频：${extractUpstreamError(rawText, "unknown error")}`);
    }

    const data = Buffer.from(await res.arrayBuffer());
    if (data.length === 0) {
      throw new Error("语音合成接口返回了空音频文件");
    }
    if (data.length > MAX_TTS_AUDIO_BYTES) {
      throw new Error("语音合成接口返回的音频超过 25MB 安全上限");
    }

    const detected = detectAudioFormat(data, contentType);
    return { data, ...detected };
  } finally {
    clearTimeout(timer);
  }
}

interface CachedAudioEntry {
  data: Buffer;
  mediaType: string;
  ext: string;
}

/**
 * Bounded in-memory LRU cache for synthesized TTS clips so replaying or
 * seeking paragraphs never re-pays upstream synthesis latency/cost.
 */
export class SpeechAudioCache {
  private readonly map = new Map<string, CachedAudioEntry>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries = 48,
    private readonly maxBytes = 24 * 1024 * 1024,
  ) {}

  makeKey(parts: Record<string, string | number | undefined>): string {
    return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
  }

  get(key: string): CachedAudioEntry | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    // Refresh LRU recency
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, value: CachedAudioEntry): void {
    if (value.data.length > this.maxBytes) return;
    const prev = this.map.get(key);
    if (prev) {
      this.totalBytes -= prev.data.length;
      this.map.delete(key);
    }
    this.map.set(key, value);
    this.totalBytes += value.data.length;
    while (this.map.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.map.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldest) this.totalBytes -= oldest.data.length;
    }
  }
}
