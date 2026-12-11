import { z } from "zod";

const IMAGE_ENV_VAR_REGEX = /^[A-Z][A-Z0-9_]{0,55}_API_KEY$/;
const MAX_GENERATED_IMAGE_BYTES = 25 * 1024 * 1024;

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

function assertSafeSecondaryImageUrl(rawUrl: string, allowLoopbackHttp: boolean): void {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("生图接口返回的图片下载 URL 格式非法");
  }
  const host = u.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  if (allowLoopbackHttp && isLoopback && (u.protocol === "http:" || u.protocol === "https:")) {
    return;
  }
  if (u.protocol !== "https:") {
    throw new Error("安全拦截：远程生图结果 URL 必须使用 HTTPS 协议");
  }
  if (isPrivateOrMetadataHost(host)) {
    throw new Error("安全拦截：已拒绝访问内网或云元数据地址的图片 URL");
  }
}

export function isRecognizedImageMagic(buf: Buffer): boolean {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return true;
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return true;
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }
  return false;
}

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function isLocalImageBaseURL(baseURL: string): boolean {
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

export interface ImageProviderPreset {
  id: string;
  label: string;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  defaultSize: string;
  docUrl?: string;
}

export const BUILTIN_IMAGE_PRESETS: ImageProviderPreset[] = [
  {
    id: "siliconflow-img",
    label: "硅基流动 (FLUX / Kolors，免费额度/极低价)",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    suggestedModels: ["Kwai-Kolors/Kolors", "black-forest-labs/FLUX.1-schnell", "black-forest-labs/FLUX.1-dev"],
    defaultSize: "768x1024",
    docUrl: "https://cloud.siliconflow.cn/account/ak",
  },
  {
    id: "openai-img",
    label: "OpenAI (gpt-image-1 / dall-e-3)",
    baseURL: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    suggestedModels: ["gpt-image-1", "dall-e-3"],
    defaultSize: "1024x1536",
    docUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "zhipu-img",
    label: "智谱 CogView-4",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "ZHIPU_API_KEY",
    suggestedModels: ["cogview-4-250304", "cogview-3-flash"],
    defaultSize: "768x1024",
    docUrl: "https://open.bigmodel.cn/usercenter/apikeys",
  },
  {
    id: "custom-img",
    label: "自定义 OpenAI 兼容生图接口 (OneAPI / NewAPI)",
    baseURL: "https://api.openai.com/v1",
    apiKeyEnv: "IMAGE_API_KEY",
    suggestedModels: ["dall-e-3", "flux-schnell"],
    defaultSize: "1024x1024",
  },
];

export const ImageSettingsSchema = z.object({
  presetId: z.string().min(1).default("siliconflow-img"),
  baseURL: z
    .string()
    .url()
    .refine(isHttpOrHttpsUrl, "Base URL 仅支持 http:// 或 https:// 协议")
    .default("https://api.siliconflow.cn/v1"),
  apiKeyEnv: z.string().regex(IMAGE_ENV_VAR_REGEX).default("SILICONFLOW_API_KEY"),
  model: z.string().min(1).default("Kwai-Kolors/Kolors"),
  coverSize: z.string().min(3).default("768x1024"),
  sceneSize: z.string().min(3).default("1024x768"),
  styleSuffix: z
    .string()
    .max(400)
    .default("cinematic lighting, atmospheric editorial book illustration, rich texture, no text, no watermark"),
});

export type ImageSettings = z.infer<typeof ImageSettingsSchema>;

export function detectImageFormat(buf: Buffer, fallbackMime?: string): {
  mediaType: string;
  ext: string;
} {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mediaType: "image/png", ext: "png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mediaType: "image/jpeg", ext: "jpg" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mediaType: "image/webp", ext: "webp" };
  }
  if (fallbackMime?.includes("jpeg") || fallbackMime?.includes("jpg")) {
    return { mediaType: "image/jpeg", ext: "jpg" };
  }
  if (fallbackMime?.includes("webp")) {
    return { mediaType: "image/webp", ext: "webp" };
  }
  return { mediaType: "image/png", ext: "png" };
}

export function parseUploadedDataUrl(dataUrl: string): {
  data: Buffer;
  mediaType: string;
  ext: string;
} {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new Error("仅支持 PNG / JPG / WebP 格式图片上传");
  }
  const data = Buffer.from(match[2]!.replace(/\s+/g, ""), "base64");
  if (data.length === 0 || data.length > 8 * 1024 * 1024) {
    throw new Error("图片大小需在 1B ~ 8MB 之间");
  }
  if (!isRecognizedImageMagic(data)) {
    throw new Error("上传图片文件头校验失败：仅支持真实的 PNG / JPG / WebP 图像");
  }
  const detected = detectImageFormat(data, match[1]!.toLowerCase());
  return { data, ...detected };
}

export function buildDefaultCoverPrompt(input: {
  title: string;
  genre: string;
  premise: string;
  styleSuffix?: string;
}): string {
  const suffix =
    input.styleSuffix?.trim() ||
    "cinematic lighting, atmospheric editorial novel cover art, rich composition, no text, no letters, no watermark";
  return `Book cover illustration for a Chinese ${input.genre} novel titled "${input.title}". Story mood and visual world: ${input.premise.slice(0, 260)}. ${suffix}`;
}

export function buildDefaultScenePrompt(input: {
  title: string;
  genre: string;
  chapterTitle: string;
  chapterBody: string;
  styleSuffix?: string;
}): string {
  const excerpt = input.chapterBody
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 20)
    .slice(0, 4)
    .join(" ")
    .slice(0, 320);
  const suffix =
    input.styleSuffix?.trim() ||
    "cinematic lighting, atmospheric editorial book illustration, wide shot, moody depth, no text, no speech bubbles, no watermark";
  return `Key scene illustration for chapter "${input.chapterTitle}" of Chinese ${input.genre} novel "${input.title}". Scene details: ${excerpt}. ${suffix}`;
}

export async function generateImageAsset(options: {
  baseURL: string;
  apiKey?: string;
  model: string;
  prompt: string;
  size: string;
  fetchImpl?: typeof fetch;
}): Promise<{ data: Buffer; mediaType: string; ext: string; revisedPrompt?: string }> {
  const baseURL = options.baseURL.trim().replace(/\/+$/, "");
  const isLocal = isLocalImageBaseURL(baseURL);
  const apiKey = options.apiKey?.trim() || (isLocal ? "local-image" : "");
  if (!apiKey || apiKey.startsWith("sk-replace-")) {
    throw new Error("未检测到生图接口 API Key，请先在「模型与 API → 封面与插画生图」中配置密钥。");
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const endpoint = `${baseURL}/images/generations`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);

  try {
    const body: Record<string, unknown> = {
      model: options.model.trim(),
      prompt: options.prompt.trim(),
      n: 1,
      size: options.size.trim(),
    };
    // SiliconFlow Flux/Kolors accepts image_size; OpenAI/Zhipu accepts size
    if (baseURL.includes("siliconflow")) {
      body.image_size = options.size.trim();
    } else if (!options.model.includes("gpt-image")) {
      body.response_format = "b64_json";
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

    const raw = await res.text();
    if (!res.ok) {
      let detail = raw.slice(0, 260);
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
        if (typeof parsed.error === "string") detail = parsed.error;
        else if (parsed.error?.message) detail = parsed.error.message;
        else if (parsed.message) detail = parsed.message;
      } catch {
        // keep slice
      }
      throw new Error(`生图请求失败（HTTP ${res.status}）：${detail}`);
    }

    const parsed = JSON.parse(raw) as {
      data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
      images?: Array<{ url?: string; b64_json?: string }>;
    };
    const item = parsed.data?.[0] ?? parsed.images?.[0];
    if (!item) {
      throw new Error("生图接口返回为空，请检查模型名与接口格式是否兼容 OpenAI /images/generations。");
    }

    const revisedPrompt =
      "revised_prompt" in item && typeof item.revised_prompt === "string"
        ? item.revised_prompt
        : undefined;

    if (item.b64_json) {
      const buf = Buffer.from(item.b64_json, "base64");
      if (buf.length === 0 || buf.length > MAX_GENERATED_IMAGE_BYTES) {
        throw new Error("生图接口返回图片大小异常（超出 25MB 上限或为空）");
      }
      if (!isRecognizedImageMagic(buf)) {
        throw new Error("生图接口返回的数据不是有效的 PNG / JPG / WebP 图像");
      }
      const fmt = detectImageFormat(buf);
      return { data: buf, ...fmt, revisedPrompt };
    }

    if (item.url) {
      assertSafeSecondaryImageUrl(item.url, isLocal);
      const imgRes = await fetchImpl(item.url, { signal: controller.signal, redirect: "error" });
      if (!imgRes.ok) {
        throw new Error(`拉取生成图片失败（HTTP ${imgRes.status}）`);
      }
      const declaredLen = Number.parseInt(imgRes.headers.get("content-length") ?? "0", 10);
      if (declaredLen > MAX_GENERATED_IMAGE_BYTES) {
        throw new Error("拉取的生成图片超过 25MB 安全上限");
      }
      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length === 0 || buf.length > MAX_GENERATED_IMAGE_BYTES) {
        throw new Error("拉取的生成图片大小异常（超出 25MB 上限或为空）");
      }
      if (!isRecognizedImageMagic(buf)) {
        throw new Error("拉取的图片文件头不是有效的 PNG / JPG / WebP 图像");
      }
      const fmt = detectImageFormat(buf, imgRes.headers.get("content-type") ?? undefined);
      return { data: buf, ...fmt, revisedPrompt };
    }

    throw new Error("生图接口响应中既无 b64_json 也无 url 字段。");
  } finally {
    clearTimeout(timer);
  }
}
