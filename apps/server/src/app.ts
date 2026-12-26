import crypto from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  FileSystemNovelRepository,
  OpenAICompatibleGateway,
  closeAllNovelRepositories,
  type NovelConfig,
} from "@story-forge/core";
import {
  checkForbiddenHostDirectory,
  expandUserPath,
} from "./folder-importer.js";
export {
  ALLOWED_PROJECT_ROOT_ENTRIES,
  assertSafeNovelTargetDir,
  checkForbiddenHostDirectory,
  expandUserPath,
  importLocalFolder,
  importUploadedFolderFiles,
  scanLocalFolder,
  type FolderConflictPolicy,
  type FolderScanResult,
  type ImportedNovelResult,
} from "./folder-importer.js";
export {
  assertSafeSecondaryMediaUrl,
  isPrivateOrMetadataHost,
} from "./net-safety.js";
export {
  createRebindableServerController,
  type RebindableServerController,
} from "./lan-rebind.js";
export {
  BUILTIN_IMAGE_PRESETS,
  ImageSettingsSchema,
  buildDefaultCoverPrompt,
  buildDefaultScenePrompt,
  type ImageProviderPreset,
  type ImageSettings,
} from "./image-gen.js";
import { SpeechAudioCache } from "./tts-gen.js";
export {
  BUILTIN_TTS_PRESETS,
  TtsSettingsSchema,
  normalizeTextForSpeech,
  type TtsProtocol,
  type TtsProviderPreset,
  type TtsSettings,
  type TtsVoiceOption,
} from "./tts-gen.js";
export { splitManuscriptIntoChapters } from "./draft-importer.js";
import { JobManager } from "./job-manager.js";
export { JobManager, type BufferedEvent, type NovelJobSnapshot } from "./job-manager.js";
import { GlobalSettingsStore } from "./settings-store.js";
export {
  BUILTIN_PROVIDER_PRESETS,
  GlobalSettingsStore,
  isAllowedApiKeyEnv,
  isHttpOrHttpsUrl,
  maskApiKey,
  upsertEnvFileVar,
  type DefaultModelProfile,
  type ProviderPreset,
  type ResolvedProviderInfo,
} from "./settings-store.js";
import { APP_VERSION, type UpdateCheckCache } from "./update-check.js";
export {
  APP_VERSION,
  GITHUB_OWNER,
  GITHUB_REPO,
  checkGithubReleaseUpdate,
  compareSemver,
  normalizeVersion,
  type ReleaseAsset,
  type UpdateCheckResult,
} from "./update-check.js";
import {
  InvalidSlugError,
  ReadingProgressSchema,
  SLUG_REGEX,
  createKeyedAsyncMutex,
  exists,
  getContentType,
  getLanIpv4Addresses,
  isLoopbackHostName,
  isLoopbackRemoteAddress,
  parseCookieHeader,
  parseHostHeader,
  timingSafeStringMatch,
  validateSlug,
  type ReadingProgressRecord,
  type ServerAppOptions,
  type ServerRouteContext,
} from "./routes/context.js";
export { getLanIpv4Addresses };
export type { ReadingProgressRecord, ServerAppOptions } from "./routes/context.js";
import { registerSystemRoutes } from "./routes/system-routes.js";
import { registerNovelRoutes } from "./routes/novel-routes.js";
import { registerMemoryAndJobRoutes } from "./routes/memory-job-routes.js";
import { registerMediaRoutes } from "./routes/media-routes.js";
import { registerChatRoutes } from "./routes/chat-routes.js";

const LAN_SESSION_COOKIE = "sf_lan_session";
const LAN_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LAN_PAIRING_TTL_MS = 15 * 60 * 1000;
const SPA_CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

function sanitizeSameOriginRedirectPath(rawPath?: string): string {
  const cleaned = (rawPath || "/").replace(/[\r\n\t]/g, "").replace(/^\/+/, "");
  return `/${cleaned}`;
}

export function createServerApp(options: ServerAppOptions): Hono {
  const app = new Hono();
  const defaultNovelsRootDir = path.resolve(options.novelsRootDir);
  const env = options.env ?? process.env;
  const jobs = options.jobManager ?? new JobManager();
  const makeGateway =
    options.gatewayFactory ?? ((cfg: NovelConfig) => new OpenAICompatibleGateway(cfg, env));
  const appVersion = options.appVersion ?? APP_VERSION;
  const updateCacheRef: { current: UpdateCheckCache | null } = { current: null };
  const settingsFilePath =
    options.settingsFilePath ?? path.join(defaultNovelsRootDir, ".story-forge-providers.json");
  const settingsStore = new GlobalSettingsStore(settingsFilePath, options.envFilePath, env);
  const speechAudioCache = new SpeechAudioCache();
  const extendingSlugs = new Set<string>();
  const withMediaLock = createKeyedAsyncMutex();
  const withNovelLock = createKeyedAsyncMutex();
  const withChatSessionLockByKey = createKeyedAsyncMutex();
  const withChatSessionLock = <T>(
    slug: string,
    sessionId: string,
    fn: () => Promise<T>,
  ): Promise<T> => withChatSessionLockByKey(`${slug}:${sessionId}`, fn);
  const isNovelBusy = (slug: string): boolean =>
    jobs.isRunning(slug) || extendingSlugs.has(slug);

  const savedNovelsDir = settingsStore.getSavedNovelsRootDirSync();
  let activeNovelsRootDir =
    savedNovelsDir && existsSync(savedNovelsDir) && !checkForbiddenHostDirectory(savedNovelsDir)
      ? path.resolve(savedNovelsDir)
      : defaultNovelsRootDir;
  if (activeNovelsRootDir !== defaultNovelsRootDir) {
    options.onLibraryDirChanged?.(activeNovelsRootDir);
  }

  const approvedHostPaths = options.approvedHostPaths ?? new Set<string>();
  approvedHostPaths.add(defaultNovelsRootDir);
  approvedHostPaths.add(activeNovelsRootDir);

  let isLanSharingEnabled =
    options.lanEnabled ??
    (env.HOST === "0.0.0.0" || env.STORY_FORGE_ALLOW_LAN === "1");
  let lanPairingToken = crypto.randomBytes(24).toString("base64url");
  let lanPairingCode = String(crypto.randomInt(100000, 1000000));
  let lanPairingExpiresAt = Date.now() + LAN_PAIRING_TTL_MS;
  const lanSessions = new Map<string, number>();

  const rotateLanPairingCredentials = (rotateOpts?: { revokeSessions?: boolean }) => {
    lanPairingToken = crypto.randomBytes(24).toString("base64url");
    lanPairingCode = String(crypto.randomInt(100000, 1000000));
    lanPairingExpiresAt = Date.now() + LAN_PAIRING_TTL_MS;
    if (rotateOpts?.revokeSessions !== false) {
      lanSessions.clear();
    }
  };

  const ensureFreshLanPairingCredentials = () => {
    if (Date.now() > lanPairingExpiresAt) {
      rotateLanPairingCredentials({ revokeSessions: false });
    }
  };

  const isLanPairingCredentialValid = (input: { token?: string; code?: string }): boolean => {
    if (Date.now() > lanPairingExpiresAt) return false;
    const token = input.token?.trim() ?? "";
    const code = input.code?.trim() ?? "";
    return (
      (token.length > 0 && timingSafeStringMatch(token, lanPairingToken)) ||
      (code.length > 0 && timingSafeStringMatch(code, lanPairingCode))
    );
  };

  const issueLanSessionCookie = (): string => {
    const now = Date.now();
    for (const [k, exp] of lanSessions.entries()) {
      if (exp <= now) lanSessions.delete(k);
    }
    while (lanSessions.size >= 32) {
      const oldest = lanSessions.keys().next().value;
      if (!oldest) break;
      lanSessions.delete(oldest);
    }
    const sid = crypto.randomBytes(32).toString("base64url");
    lanSessions.set(sid, now + LAN_SESSION_TTL_MS);
    const maxAgeSec = Math.floor(LAN_SESSION_TTL_MS / 1000);
    return `${LAN_SESSION_COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
  };

  const hasValidLanSession = (c: Context): boolean => {
    const cookies = parseCookieHeader(c.req.header("cookie"));
    const sid = cookies[LAN_SESSION_COOKIE];
    if (!sid) return false;
    const exp = lanSessions.get(sid);
    if (!exp) return false;
    if (exp <= Date.now()) {
      lanSessions.delete(sid);
      return false;
    }
    return true;
  };

  const isLoopbackClient = (c: Context): boolean => {
    const remoteAddr = (
      c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
    )?.incoming?.socket?.remoteAddress;
    const parsedHost = parseHostHeader(c.req.header("host"));
    return (
      isLoopbackRemoteAddress(remoteAddr) &&
      (!parsedHost || isLoopbackHostName(parsedHost.hostname))
    );
  };

  const assertHostPathAllowed = (
    rawPath: string,
  ): { ok: true; resolved: string } | { ok: false; status: 400 | 403; error: string } => {
    const resolved = path.resolve(expandUserPath(rawPath));
    const forbidden = checkForbiddenHostDirectory(resolved);
    if (forbidden) {
      return { ok: false, status: 403, error: forbidden };
    }
    if (options.requireApprovedHostPaths && !approvedHostPaths.has(resolved)) {
      return {
        ok: false,
        status: 403,
        error: "桌面端安全保护：请点击「浏览选择 / 选择文件夹」通过系统弹窗授权该本地目录。",
      };
    }
    return { ok: true, resolved };
  };

  app.onError((err, c) => {
    if (err instanceof InvalidSlugError) {
      return c.json({ error: err.message }, 400);
    }
    console.error("[Story Forge Server] Unhandled route error:", err);
    return c.json({ error: err instanceof Error ? err.message : "Internal Server Error" }, 500);
  });

  const countNovelsInDir = async (dir: string): Promise<number> => {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      let count = 0;
      for (const e of entries) {
        if (!e.isDirectory() || !SLUG_REGEX.test(e.name)) continue;
        if (existsSync(path.join(dir, e.name, "novel.config.yaml"))) count++;
      }
      return count;
    } catch {
      return 0;
    }
  };

  const readWebBuildMeta = async (): Promise<{ buildId?: string; builtAt?: string }> => {
    if (!options.webDistDir) return {};
    const metaPath = path.join(path.resolve(options.webDistDir), "version.json");
    try {
      const raw = await fs.readFile(metaPath, "utf8");
      const parsed = JSON.parse(raw) as { buildId?: string; builtAt?: string };
      return {
        buildId: typeof parsed.buildId === "string" ? parsed.buildId : undefined,
        builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : undefined,
      };
    } catch {
      return {};
    }
  };

  const repoCache = new Map<string, FileSystemNovelRepository>();

  const evictRepo = (slug?: string) => {
    if (!slug) {
      for (const cached of repoCache.values()) {
        cached.close();
      }
      repoCache.clear();
      closeAllNovelRepositories(activeNovelsRootDir);
      return;
    }
    const targetDir = path.join(activeNovelsRootDir, validateSlug(slug));
    const existing = repoCache.get(targetDir);
    if (existing) {
      existing.close();
      repoCache.delete(targetDir);
    }
    closeAllNovelRepositories(targetDir);
  };

  const getRepo = (slug: string) => {
    const targetDir = path.join(activeNovelsRootDir, validateSlug(slug));
    let repo = repoCache.get(targetDir);
    if (!repo) {
      if (repoCache.size >= 32) {
        const oldestKey = repoCache.keys().next().value;
        if (oldestKey) {
          repoCache.get(oldestKey)?.close();
          repoCache.delete(oldestKey);
        }
      }
      repo = new FileSystemNovelRepository(targetDir);
      repoCache.set(targetDir, repo);
    }
    return repo;
  };

  const readingProgressPath = (slug: string) =>
    path.join(activeNovelsRootDir, validateSlug(slug), "state", "reading-progress.json");

  const readReadingProgress = async (slug: string): Promise<ReadingProgressRecord | null> => {
    try {
      const raw = await fs.readFile(readingProgressPath(slug), "utf8");
      const parsed = ReadingProgressSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return null;
      return {
        chapterNumber: parsed.data.chapterNumber,
        ...(parsed.data.chapterTitle ? { chapterTitle: parsed.data.chapterTitle } : {}),
        scrollPercent: Math.round(parsed.data.scrollPercent),
        paragraphIndex: parsed.data.paragraphIndex,
        ...(parsed.data.audioParagraphIndex !== undefined
          ? { audioParagraphIndex: parsed.data.audioParagraphIndex }
          : {}),
        maxChapterRead: Math.max(parsed.data.maxChapterRead ?? 0, parsed.data.chapterNumber),
        updatedAt: parsed.data.updatedAt ?? new Date(0).toISOString(),
      };
    } catch {
      return null;
    }
  };

  const writeReadingProgress = async (
    slug: string,
    input: z.infer<typeof ReadingProgressSchema>,
  ): Promise<ReadingProgressRecord> => {
    const existing = await readReadingProgress(slug);
    const next: ReadingProgressRecord = {
      chapterNumber: input.chapterNumber,
      ...(input.chapterTitle?.trim() ? { chapterTitle: input.chapterTitle.trim() } : {}),
      scrollPercent: Math.max(0, Math.min(100, Math.round(input.scrollPercent))),
      paragraphIndex: Math.max(0, Math.floor(input.paragraphIndex)),
      ...(input.audioParagraphIndex !== undefined
        ? { audioParagraphIndex: Math.max(0, Math.floor(input.audioParagraphIndex)) }
        : existing &&
            existing.chapterNumber === input.chapterNumber &&
            existing.audioParagraphIndex !== undefined
          ? { audioParagraphIndex: existing.audioParagraphIndex }
          : {}),
      maxChapterRead: Math.max(
        existing?.maxChapterRead ?? 0,
        input.maxChapterRead ?? 0,
        input.chapterNumber,
      ),
      updatedAt: new Date().toISOString(),
    };
    const filePath = readingProgressPath(slug);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await fs.rename(tmpPath, filePath);
    return next;
  };

  // Security Boundary Middleware:
  // 1) Defeats DNS Rebinding by enforcing Host header allowlist (loopback + active LAN IPs).
  // 2) Defeats Cross-Origin / CSRF browser attacks by rejecting external `Origin` and `Sec-Fetch-Site: cross-site` (no wildcard CORS!).
  // 3) Enforces explicit LAN toggle + QR/PIN pairing session cookie for non-loopback devices, while locking host-admin endpoints to loopback.
  const isHostAdminApi = (method: string, pathname: string): boolean => {
    if (pathname.startsWith("/api/network/")) return true;
    if (pathname === "/api/novels/import/folder" || pathname === "/api/novels/import/folder/scan") {
      return true;
    }
    if (method === "DELETE" && /^\/api\/novels\/[^/]+$/.test(pathname)) {
      return true;
    }
    if (pathname === "/api/settings/library" && method !== "GET") return true;
    if (pathname === "/api/settings/providers/test") return true;
    if (
      (pathname.startsWith("/api/settings/providers") ||
        pathname === "/api/settings/defaults" ||
        pathname === "/api/settings/image" ||
        pathname === "/api/settings/tts") &&
      method !== "GET"
    ) {
      return true;
    }
    return false;
  };

  app.use("*", async (c, next) => {
    const rawHost = c.req.header("host");
    const parsedHost = parseHostHeader(rawHost);
    if (rawHost !== undefined) {
      const allowedHost =
        parsedHost !== null &&
        (isLoopbackHostName(parsedHost.hostname) ||
          getLanIpv4Addresses().includes(parsedHost.hostname));
      if (!allowedHost) {
        return c.json({ error: "非法 Host 请求头（已拦截潜在 DNS Rebinding 攻击）" }, 403);
      }
    }

    const loopback = isLoopbackClient(c);
    if (!loopback && !isLanSharingEnabled) {
      return c.json(
        {
          error: "局域网访问默认已关闭，请在电脑端墨工坊点击右上角「手机扫码」开启局域网追更。",
          lanDisabled: true,
        },
        403,
      );
    }

    if (c.req.method === "GET" && !c.req.path.startsWith("/api/")) {
      const pairQuery = c.req.query("pair");
      if (
        isLanSharingEnabled &&
        pairQuery &&
        isLanPairingCredentialValid({ token: pairQuery })
      ) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: sanitizeSameOriginRedirectPath(c.req.path),
            "Set-Cookie": issueLanSessionCookie(),
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }

    if (c.req.path.startsWith("/api/")) {
      const secFetchSite = c.req.header("sec-fetch-site")?.trim().toLowerCase();
      if (secFetchSite === "cross-site") {
        return c.json({ error: "已拒绝跨站 API 请求（Cross-Site Request Blocked）" }, 403);
      }

      const originHeader = c.req.header("origin");
      let approvedCorsOrigin: string | null = null;
      if (originHeader !== undefined) {
        let originAllowed = false;
        try {
          const originUrl = new URL(originHeader);
          if (originUrl.protocol === "http:" || originUrl.protocol === "https:") {
            if (rawHost && originUrl.host.toLowerCase() === rawHost.trim().toLowerCase()) {
              originAllowed = true;
            } else if (loopback && isLoopbackHostName(originUrl.hostname)) {
              originAllowed = true;
            }
          }
        } catch {
          originAllowed = false;
        }
        if (!originAllowed) {
          return c.json({ error: "已拦截未授权的跨域请求（Origin Not Allowed）" }, 403);
        }
        approvedCorsOrigin = originHeader;
      }

      if (c.req.method === "OPTIONS") {
        if (!approvedCorsOrigin) {
          return new Response(null, { status: 204 });
        }
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": approvedCorsOrigin,
            "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Allow-Credentials": "true",
            Vary: "Origin",
          },
        });
      }

      if (!loopback) {
        const isPublicAuthRoute =
          c.req.path === "/api/auth/status" || c.req.path === "/api/auth/pair";
        if (!isPublicAuthRoute && !hasValidLanSession(c)) {
          return c.json(
            {
              error: "局域网设备尚未配对，请在电脑端打开「手机扫码」扫描二维码或输入 6 位配对码。",
              requiresPairing: true,
            },
            401,
          );
        }
        if (isHostAdminApi(c.req.method, c.req.path)) {
          return c.json({ error: "安全限制：API 密钥、本机目录与局域网开关仅允许在电脑本机修改。" }, 403);
        }
      }

      await next();
      c.res.headers.set("X-Content-Type-Options", "nosniff");
      c.res.headers.set("X-Frame-Options", "DENY");
      c.res.headers.set("Referrer-Policy", "same-origin");
      if (approvedCorsOrigin) {
        c.res.headers.set("Access-Control-Allow-Origin", approvedCorsOrigin);
        c.res.headers.set("Access-Control-Allow-Credentials", "true");
        c.res.headers.set("Vary", "Origin");
      }
      return;
    }

    await next();
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("X-Frame-Options", "DENY");
    c.res.headers.set("Referrer-Policy", "same-origin");
  });

  app.use("/api/*", async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") {
      return next();
    }
    const p = c.req.path;
    const maxSize =
      p === "/api/novels/import/folder-files"
        ? 64 * 1024 * 1024
        : p === "/api/novels/import" ||
            p === "/api/novels/import/preview" ||
            p.includes("/media/")
          ? 16 * 1024 * 1024
          : 4 * 1024 * 1024;
    return bodyLimit({
      maxSize,
      onError: (ctx) =>
        ctx.json(
          { error: `请求体过大（已超出 ${Math.round(maxSize / (1024 * 1024))}MB 安全上限）` },
          413,
        ),
    })(c, next);
  });

  const routeCtx: ServerRouteContext = {
    options,
    env,
    jobs,
    makeGateway,
    appVersion,
    updateCacheRef,
    settingsStore,
    speechAudioCache,
    extendingSlugs,
    defaultNovelsRootDir,
    approvedHostPaths,
    getActiveNovelsRootDir: () => activeNovelsRootDir,
    setActiveNovelsRootDir: (dir) => {
      if (dir !== activeNovelsRootDir) {
        evictRepo();
      }
      activeNovelsRootDir = dir;
    },
    getLanSharingEnabled: () => isLanSharingEnabled,
    setLanSharingEnabled: (enabled) => {
      isLanSharingEnabled = enabled;
    },
    getLanPairingToken: () => lanPairingToken,
    getLanPairingCode: () => lanPairingCode,
    ensureFreshLanPairingCredentials,
    rotateLanPairingCredentials,
    isLanPairingCredentialValid,
    issueLanSessionCookie,
    hasValidLanSession,
    isLoopbackClient,
    assertHostPathAllowed,
    isNovelBusy,
    withMediaLock,
    withNovelLock,
    withChatSessionLock,
    countNovelsInDir,
    readWebBuildMeta,
    getRepo,
    evictRepo,
    readReadingProgress,
    writeReadingProgress,
  };

  registerSystemRoutes(app, routeCtx);
  registerNovelRoutes(app, routeCtx);
  registerMemoryAndJobRoutes(app, routeCtx);
  registerMediaRoutes(app, routeCtx);
  registerChatRoutes(app, routeCtx);

  // 17. Serve built SPA + PWA static files in production / unified single-port mode
  if (options.webDistDir) {
    const distRoot = path.resolve(options.webDistDir);
    app.get("*", async (c) => {
      if (c.req.path.startsWith("/api/")) {
        return c.json({ error: "Not Found" }, 404);
      }
      if (!(await exists(distRoot))) {
        return c.text(
          "Web frontend not built yet. Run `npm run build` or start Vite dev server (`npm run dev:web`).",
          503,
        );
      }
      const relPath = c.req.path === "/" ? "index.html" : c.req.path.replace(/^\/+/, "");
      const candidate = path.resolve(distRoot, relPath);
      const resolveCacheControl = (relativeFile: string): string => {
        const normalized = relativeFile.replace(/\\/g, "/");
        if (
          normalized === "index.html" ||
          normalized === "sw.js" ||
          normalized === "manifest.webmanifest" ||
          normalized === "version.json"
        ) {
          return "no-cache, no-store, must-revalidate";
        }
        if (normalized.startsWith("assets/")) {
          return "public, max-age=31536000, immutable";
        }
        return "no-cache";
      };

      const pairQuery = c.req.query("pair");
      const pairSetCookie =
        isLanSharingEnabled &&
        pairQuery &&
        isLanPairingCredentialValid({ token: pairQuery })
          ? issueLanSessionCookie()
          : null;

      if (
        (candidate === distRoot || candidate.startsWith(distRoot + path.sep)) &&
        (await exists(candidate))
      ) {
        const stat = await fs.stat(candidate);
        if (stat.isFile()) {
          const buf = await fs.readFile(candidate);
          const contentType = getContentType(candidate);
          const headers: Record<string, string> = {
            "Content-Type": contentType,
            "Cache-Control": resolveCacheControl(relPath),
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "same-origin",
            ...(contentType.startsWith("text/html")
              ? { "Content-Security-Policy": SPA_CSP_HEADER }
              : {}),
          };
          if (pairSetCookie) {
            headers["Set-Cookie"] = pairSetCookie;
          }
          return new Response(buf, { headers });
        }
      }
      const indexPath = path.join(distRoot, "index.html");
      if (await exists(indexPath)) {
        const html = await fs.readFile(indexPath, "utf8");
        const headers: Record<string, string> = {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          "Content-Security-Policy": SPA_CSP_HEADER,
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "same-origin",
        };
        if (pairSetCookie) {
          headers["Set-Cookie"] = pairSetCookie;
        }
        return new Response(html, { headers });
      }
      return c.text("index.html not found", 404);
    });
  }

  return app;
}
