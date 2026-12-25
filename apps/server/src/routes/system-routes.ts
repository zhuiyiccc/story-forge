import { constants as fsConstants, promises as fs } from "node:fs";
import type { Context, Hono } from "hono";
import QRCode from "qrcode";
import { z } from "zod";
import { ImageSettingsSchema } from "../image-gen.js";
import {
  DefaultModelProfileSchema,
  ENV_VAR_NAME_REGEX,
  HttpUrlSchema,
  isAllowedApiKeyEnv,
  isHttpOrHttpsUrl,
  isUsableApiKey,
} from "../settings-store.js";
import {
  TtsSettingsSchema,
  isLocalTtsBaseURL,
  normalizeTextForSpeech,
  synthesizeSpeechAsset,
} from "../tts-gen.js";
import { checkGithubReleaseUpdate } from "../update-check.js";
import {
  getClientRemoteAddress,
  getLanIpv4Addresses,
  type ServerRouteContext,
} from "./context.js";

const SaveProviderSettingsBodySchema = z.object({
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
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional(),
});

const TestProviderBodySchema = z.object({
  providerId: z.string().optional(),
  baseURL: HttpUrlSchema.optional(),
  apiKey: z.string().max(500).optional(),
  apiKeyEnv: z.string().max(64).optional(),
  model: z.string().min(1),
});

const SaveImageSettingsBodySchema = ImageSettingsSchema.partial().extend({
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional(),
});

const SaveTtsSettingsBodySchema = TtsSettingsSchema.partial().extend({
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional(),
});

const SynthesizeSpeechBodySchema = z.object({
  text: z.string().min(1).max(2500),
  voice: z.string().max(200).optional(),
  speed: z.number().min(0.5).max(2.0).optional(),
  // Optional unsaved overrides for in-modal voice preview testing
  protocol: z.enum(["openai", "dashscope"]).optional(),
  baseURL: HttpUrlSchema.optional(),
  apiKeyEnv: z.string().max(64).optional(),
  apiKey: z.string().max(500).optional(),
  model: z.string().min(1).max(200).optional(),
  instructions: z.string().max(400).optional(),
});

const SaveLibraryDirBodySchema = z.object({
  dir: z.string().min(1).max(1000).optional(),
  resetToDefault: z.boolean().optional(),
});

export function registerSystemRoutes(app: Hono, ctx: ServerRouteContext): void {
  const {
    options,
    env,
    jobs,
    appVersion,
    updateCacheRef,
    settingsStore,
    speechAudioCache,
    defaultNovelsRootDir,
    approvedHostPaths,
  } = ctx;

  const pairAttemptsByIp = new Map<string, { count: number; lockoutUntil: number }>();

  app.get("/api/auth/status", (c) => {
    const loopback = ctx.isLoopbackClient(c);
    return c.json({
      authenticated: loopback || ctx.hasValidLanSession(c),
      isLoopback: loopback,
      lanEnabled: ctx.getLanSharingEnabled(),
    });
  });

  app.post("/api/auth/pair", async (c) => {
    const now = Date.now();
    const clientIp = getClientRemoteAddress(c);
    const attempt = pairAttemptsByIp.get(clientIp);
    if (attempt && now < attempt.lockoutUntil) {
      return c.json({ error: "当前设备配对尝试过于频繁，请稍候 1 分钟再试。" }, 429);
    }
    const raw = (await c.req.json().catch(() => null)) as {
      token?: unknown;
      code?: unknown;
    } | null;
    const token = typeof raw?.token === "string" ? raw.token.trim() : "";
    const code = typeof raw?.code === "string" ? raw.code.trim() : "";

    const matched = ctx.isLanPairingCredentialValid({ token, code });

    if (!matched) {
      const baseCount =
        attempt && attempt.lockoutUntil > 0 && now >= attempt.lockoutUntil
          ? 0
          : (attempt?.count ?? 0);
      const nextCount = baseCount + 1;
      if (pairAttemptsByIp.size >= 256 && !pairAttemptsByIp.has(clientIp)) {
        const oldestIp = pairAttemptsByIp.keys().next().value;
        if (oldestIp) pairAttemptsByIp.delete(oldestIp);
      }
      if (nextCount >= 5) {
        pairAttemptsByIp.set(clientIp, { count: 0, lockoutUntil: now + 60_000 });
      } else {
        pairAttemptsByIp.set(clientIp, { count: nextCount, lockoutUntil: 0 });
      }
      return c.json({ ok: false, error: "配对码无效或已过期，请核对电脑端「手机扫码」弹窗。" }, 401);
    }

    pairAttemptsByIp.delete(clientIp);
    const cookieHeader = ctx.issueLanSessionCookie();
    c.header("Set-Cookie", cookieHeader);
    return c.json({ ok: true, authenticated: true });
  });

  // 1. Health & runtime status (never exposes secret values)
  app.get("/api/health", async (c) => {
    const [buildMeta, providerState] = await Promise.all([
      ctx.readWebBuildMeta(),
      settingsStore.listProviders(),
    ]);
    const configuredRemoteProviders = providerState.providers
      .filter((p) => p.hasKey)
      .map((p) => p.id);
    const readyProviderIds = providerState.providers
      .filter((p) => p.envDetected)
      .map((p) => p.id);
    const loopback = ctx.isLoopbackClient(c);
    return c.json({
      ok: true,
      version: appVersion,
      buildId: buildMeta.buildId,
      builtAt: buildMeta.builtAt,
      platform: process.platform,
      arch: process.arch,
      novelsRootDir: loopback ? ctx.getActiveNovelsRootDir() : "",
      defaultNovelsRootDir: loopback ? defaultNovelsRootDir : "",
      envFilePath: loopback ? providerState.envFilePath : undefined,
      lanEnabled: ctx.getLanSharingEnabled(),
      isLoopback: loopback,
      hasDeepSeekKey: isUsableApiKey(env.DEEPSEEK_API_KEY),
      hasAnyProviderKey: configuredRemoteProviders.length > 0,
      configuredRemoteProviders,
      readyProviderIds,
      defaultFastProvider: providerState.defaults.fastProvider,
      defaultProProvider: providerState.defaults.proProvider,
      activeJobs: jobs.listSnapshots().filter((j) => j.status === "running"),
    });
  });

  // 1a. Remote GitHub release check (shared by Web/PWA & fallback checks)
  app.get("/api/update/check", async (c) => {
    const force = c.req.query("force") === "1" || c.req.query("force") === "true";
    const result = await checkGithubReleaseUpdate({
      currentVersion: appVersion,
      fetchImpl: options.updateFetcher,
      force,
      cacheRef: updateCacheRef,
    });
    return c.json(result);
  });

  // 1b. Multi-provider presets & live env detection (boolean + masked preview only, never leaks keys)
  app.get("/api/providers/presets", async (c) => {
    const { providers, defaults, envFilePath } = await settingsStore.listProviders();
    return c.json({ presets: providers, defaults, envFilePath });
  });

  // 1c. Global Model & API Key Settings Center
  app.get("/api/settings/providers", async (c) => {
    const data = await settingsStore.listProviders();
    return c.json(data);
  });

  app.put("/api/settings/providers/:id", async (c) => {
    const id = c.req.param("id");
    const raw = await c.req.json();
    const parsed = SaveProviderSettingsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "厂商配置校验失败", details: parsed.error.issues }, 400);
    }
    try {
      const provider = await settingsStore.saveProvider({ id, ...parsed.data });
      const all = await settingsStore.listProviders();
      return c.json({ ok: true, provider, ...all });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/settings/providers/:id", async (c) => {
    const id = c.req.param("id");
    try {
      await settingsStore.removeProvider(id);
      const all = await settingsStore.listProviders();
      return c.json({ ok: true, ...all });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.put("/api/settings/defaults", async (c) => {
    const raw = await c.req.json();
    const parsed = DefaultModelProfileSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "默认模型配置校验失败", details: parsed.error.issues }, 400);
    }
    const defaults = await settingsStore.saveDefaults(parsed.data);
    return c.json({ ok: true, defaults });
  });

  app.post("/api/settings/providers/test", async (c) => {
    const raw = await c.req.json();
    const parsed = TestProviderBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "测试参数校验失败", details: parsed.error.issues }, 400);
    }
    const result = await settingsStore.testConnection({
      ...parsed.data,
      fetchImpl: options.providerTestFetcher,
    });
    return c.json(result);
  });

  // 1d. Global Image Generation Settings
  app.get("/api/settings/image", async (c) => {
    const data = await settingsStore.getImageSettings();
    return c.json(data);
  });

  app.put("/api/settings/image", async (c) => {
    const raw = await c.req.json();
    const parsed = SaveImageSettingsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "生图配置校验失败", details: parsed.error.issues }, 400);
    }
    try {
      const data = await settingsStore.saveImageSettings(parsed.data);
      return c.json({ ok: true, ...data });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 1d-1b. Global AI TTS (Audiobook Speech) Settings & Synthesis Endpoint
  app.get("/api/settings/tts", async (c) => {
    const data = await settingsStore.getTtsSettings();
    return c.json(data);
  });

  app.put("/api/settings/tts", async (c) => {
    const raw = await c.req.json();
    const parsed = SaveTtsSettingsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "语音听书配置校验失败", details: parsed.error.issues }, 400);
    }
    try {
      const data = await settingsStore.saveTtsSettings(parsed.data);
      return c.json({ ok: true, ...data });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/tts/synthesize", async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = SynthesizeSpeechBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "语音合成请求参数无效", details: parsed.error.issues }, 400);
    }
    const hasCustomEndpointOrKeyOverride = Boolean(
      parsed.data.baseURL !== undefined ||
        parsed.data.apiKey !== undefined ||
        parsed.data.apiKeyEnv !== undefined ||
        parsed.data.protocol !== undefined,
    );
    if (hasCustomEndpointOrKeyOverride && !ctx.isLoopbackClient(c)) {
      return c.json(
        { error: "安全限制：仅允许在电脑本机试听自定义语音接口地址或密钥。" },
        403,
      );
    }
    try {
      const savedTts = await settingsStore.getTtsSettings();
      const protocol = parsed.data.protocol ?? savedTts.settings.protocol;
      const baseURL = (parsed.data.baseURL ?? savedTts.settings.baseURL).trim().replace(/\/+$/, "");
      const model = (parsed.data.model ?? savedTts.settings.model).trim();
      const voice = (parsed.data.voice ?? savedTts.settings.voice).trim();
      const speed = parsed.data.speed ?? 1.0;
      const instructions = parsed.data.instructions ?? savedTts.settings.instructions;
      const apiKeyEnv = (parsed.data.apiKeyEnv ?? savedTts.settings.apiKeyEnv).trim().toUpperCase();
      if (!isHttpOrHttpsUrl(baseURL)) {
        return c.json({ error: "语音接口 Base URL 仅支持 http:// 或 https:// 协议" }, 400);
      }
      if (apiKeyEnv && !isAllowedApiKeyEnv(apiKeyEnv)) {
        return c.json({ error: `非法环境变量名 "${apiKeyEnv}"（必须以 _API_KEY 结尾）` }, 400);
      }
      const hasExplicitTtsKey = Boolean(parsed.data.apiKey && parsed.data.apiKey.trim());
      if (!hasExplicitTtsKey && !isLocalTtsBaseURL(baseURL) && apiKeyEnv) {
        const trusted = await settingsStore.isBaseUrlTrustedForStoredKey(baseURL, apiKeyEnv);
        if (!trusted) {
          return c.json(
            {
              error:
                "修改了语音接口域名（Base URL），为防止已保存密钥泄漏，请重新输入要试听或保存的 API Key。",
            },
            403,
          );
        }
      }
      const resolvedKey =
        (hasExplicitTtsKey ? parsed.data.apiKey!.trim() : undefined) ||
        settingsStore.resolveEnvValue(apiKeyEnv);

      const normalizedText = normalizeTextForSpeech(parsed.data.text);
      if (!normalizedText) {
        return c.json({ error: "待朗读文本为空" }, 400);
      }

      const useCache = !parsed.data.apiKey;
      const cacheKey = speechAudioCache.makeKey({
        protocol,
        baseURL,
        model,
        voice,
        speed,
        instructions: model.toLowerCase().includes("gpt-4o-mini-tts") ? instructions : "",
        text: normalizedText,
      });

      const cached = useCache ? speechAudioCache.get(cacheKey) : undefined;
      const asset =
        cached ??
        (await synthesizeSpeechAsset({
          protocol,
          baseURL,
          apiKey: resolvedKey,
          model,
          voice,
          text: normalizedText,
          speed,
          instructions,
          fetchImpl: options.ttsFetcher,
        }));

      if (useCache && !cached) {
        speechAudioCache.set(cacheKey, asset);
      }

      return new Response(new Uint8Array(asset.data), {
        status: 200,
        headers: {
          "Content-Type": asset.mediaType,
          "Cache-Control": "private, max-age=3600",
          "X-TTS-Cache": cached ? "hit" : "miss",
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 1d-2. Local Novels Library Directory Settings (switchable without restart)
  app.get("/api/settings/library", async (c) => {
    const activeDir = ctx.getActiveNovelsRootDir();
    await fs.mkdir(activeDir, { recursive: true }).catch(() => {});
    const novelCount = await ctx.countNovelsInDir(activeDir);
    return c.json({
      currentDir: activeDir,
      defaultDir: defaultNovelsRootDir,
      isCustom: activeDir !== defaultNovelsRootDir,
      novelCount,
    });
  });

  app.put("/api/settings/library", async (c) => {
    const activeJobs = jobs.listSnapshots().filter((j) => j.status === "running");
    if (activeJobs.length > 0 || ctx.extendingSlugs.size > 0) {
      return c.json({ error: "当前有写作或扩容任务正在运行，请先停止任务后再切换书库目录。" }, 409);
    }

    const parsed = SaveLibraryDirBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "目录参数校验失败", details: parsed.error.issues }, 400);
    }

    try {
      if (parsed.data.resetToDefault) {
        await fs.mkdir(defaultNovelsRootDir, { recursive: true });
        await settingsStore.saveNovelsRootDir(null);
        ctx.setActiveNovelsRootDir(defaultNovelsRootDir);
      } else {
        const rawDir = parsed.data.dir?.trim();
        if (!rawDir) {
          return c.json({ error: "请提供有效的本地文件夹路径" }, 400);
        }
        const pathCheck = ctx.assertHostPathAllowed(rawDir);
        if (!pathCheck.ok) {
          return c.json({ error: pathCheck.error }, pathCheck.status);
        }
        const resolved = pathCheck.resolved;
        await fs.mkdir(resolved, { recursive: true });
        const st = await fs.lstat(resolved);
        if (st.isSymbolicLink() || !st.isDirectory()) {
          return c.json({ error: "目标路径不是有效文件夹（拒绝符号链接）" }, 400);
        }
        await fs.access(resolved, fsConstants.R_OK | fsConstants.W_OK);
        if (resolved === defaultNovelsRootDir) {
          await settingsStore.saveNovelsRootDir(null);
        } else {
          await settingsStore.saveNovelsRootDir(resolved);
        }
        ctx.setActiveNovelsRootDir(resolved);
        approvedHostPaths.add(resolved);
      }

      const activeDir = ctx.getActiveNovelsRootDir();
      jobs.clearIdleJobs();
      options.onLibraryDirChanged?.(activeDir);
      const novelCount = await ctx.countNovelsInDir(activeDir);
      return c.json({
        ok: true,
        currentDir: activeDir,
        defaultDir: defaultNovelsRootDir,
        isCustom: activeDir !== defaultNovelsRootDir,
        novelCount,
      });
    } catch (err) {
      return c.json(
        { error: `无法切换到该目录：${err instanceof Error ? err.message : String(err)}` },
        400,
      );
    }
  });

  // 1e. LAN network & scannable QR code for mobile PWA pairing
  const buildNetworkInfoPayload = async (c: Context, requestedUrlOverride?: string) => {
    const hostHeader = c.req.header("host") ?? "localhost:3456";
    const portMatch = hostHeader.match(/:(\d+)$/);
    const port = portMatch
      ? Number.parseInt(portMatch[1]!, 10)
      : Number.parseInt(env.PORT ?? "3456", 10) || 3456;
    const lanIps = getLanIpv4Addresses();
    const localUrl = `http://127.0.0.1:${port}`;
    const lanUrls = lanIps.map((ip) => `http://${ip}:${port}`);
    const requestedUrl = requestedUrlOverride ?? c.req.query("url");
    const targetBaseUrl =
      requestedUrl && (lanUrls.includes(requestedUrl) || requestedUrl === localUrl)
        ? requestedUrl
        : (lanUrls[0] ?? localUrl);
    ctx.ensureFreshLanPairingCredentials();
    const lanEnabled = ctx.getLanSharingEnabled();
    const pairingUrl = `${targetBaseUrl}/?pair=${encodeURIComponent(ctx.getLanPairingToken())}`;
    const qrTarget = lanEnabled ? pairingUrl : localUrl;
    const qrSvg = await QRCode.toString(qrTarget, {
      type: "svg",
      margin: 2,
      width: 240,
      color: { dark: "#1c1917", light: "#ffffff" },
    });
    return {
      port,
      lanEnabled,
      localUrl,
      lanUrls,
      preferredUrl: targetBaseUrl,
      pairingUrl,
      pairingCode: ctx.getLanPairingCode(),
      qrSvg,
    };
  };

  app.get("/api/network/info", async (c) => {
    return c.json(await buildNetworkInfoPayload(c));
  });

  app.put("/api/network/lan", async (c) => {
    const raw = (await c.req.json().catch(() => null)) as {
      enabled?: unknown;
      rotateCode?: unknown;
      url?: unknown;
    } | null;
    const currentEnabled = ctx.getLanSharingEnabled();
    const nextEnabled = typeof raw?.enabled === "boolean" ? raw.enabled : currentEnabled;
    const shouldRotate = Boolean(raw?.rotateCode) || (!nextEnabled && currentEnabled);

    try {
      if (nextEnabled !== currentEnabled) {
        await options.onLanModeChange?.(nextEnabled);
        ctx.setLanSharingEnabled(nextEnabled);
        // Hint HTTP client to release the pre-rebind socket cleanly after receiving this JSON response
        c.header("Connection", "close");
      }
      if (shouldRotate) {
        // Revoke active device cookies only when disabling LAN sharing; keep existing paired devices alive when generating a new PIN for an additional device
        ctx.rotateLanPairingCredentials({ revokeSessions: !nextEnabled });
      }
      const urlHint = typeof raw?.url === "string" ? raw.url : undefined;
      return c.json(await buildNetworkInfoPayload(c, urlHint));
    } catch (err) {
      return c.json(
        { error: `切换局域网监听失败：${err instanceof Error ? err.message : String(err)}` },
        500,
      );
    }
  });
}
