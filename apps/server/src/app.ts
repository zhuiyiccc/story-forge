import crypto from "node:crypto";
import { constants as fsConstants, existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import QRCode from "qrcode";
import YAML from "yaml";
import { z } from "zod";
import {
  CanonicalFactSchema,
  ChapterBeatsSchema,
  CharacterStateSchema,
  DirectorNoteScopeSchema,
  FileSystemNovelRepository,
  ModelRouteSchema,
  NarrativeModeSchema,
  NovelConfigSchema,
  OpenAICompatibleGateway,
  ProviderConfigSchema,
  StoryOrchestrator,
  StoryProposalSchema,
  WorldLedgerSchema,
  createDefaultNovelConfig,
  extractEntityWhitelist,
  generateStoryProposals,
  lintChapter,
  packZip,
  type LLMGateway,
  type NovelConfig,
  type ZipEntry,
} from "@story-forge/core";
import {
  importManuscriptToNovel,
  splitManuscriptIntoChapters,
} from "./draft-importer.js";
import {
  ALLOWED_PROJECT_ROOT_ENTRIES,
  assertSafeNovelTargetDir,
  checkForbiddenHostDirectory,
  expandUserPath,
  importLocalFolder,
  importUploadedFolderFiles,
  scanLocalFolder,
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
import {
  BUILTIN_IMAGE_PRESETS,
  ImageSettingsSchema,
  buildDefaultCoverPrompt,
  buildDefaultScenePrompt,
  generateImageAsset,
  parseUploadedDataUrl,
} from "./image-gen.js";
export {
  BUILTIN_IMAGE_PRESETS,
  ImageSettingsSchema,
  buildDefaultCoverPrompt,
  buildDefaultScenePrompt,
  type ImageProviderPreset,
  type ImageSettings,
} from "./image-gen.js";
import {
  BUILTIN_TTS_PRESETS,
  SpeechAudioCache,
  TtsSettingsSchema,
  isLocalTtsBaseURL,
  normalizeTextForSpeech,
  synthesizeSpeechAsset,
} from "./tts-gen.js";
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
import { JobManager, type BufferedEvent } from "./job-manager.js";
export { JobManager, type BufferedEvent, type NovelJobSnapshot } from "./job-manager.js";
import {
  DefaultModelProfileSchema,
  ENV_VAR_NAME_REGEX,
  GlobalSettingsStore,
  HttpUrlSchema,
  PROVIDER_ID_REGEX,
  isAllowedApiKeyEnv,
  isHttpOrHttpsUrl,
  isUsableApiKey,
  type ProviderPreset,
} from "./settings-store.js";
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
import {
  APP_VERSION,
  checkGithubReleaseUpdate,
  type UpdateCheckCache,
} from "./update-check.js";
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

export interface ServerAppOptions {
  novelsRootDir: string;
  webDistDir?: string;
  env?: Record<string, string | undefined>;
  envFilePath?: string;
  settingsFilePath?: string;
  gatewayFactory?: (config: NovelConfig) => LLMGateway;
  jobManager?: JobManager;
  appVersion?: string;
  updateFetcher?: typeof fetch;
  providerTestFetcher?: typeof fetch;
  imageFetcher?: typeof fetch;
  ttsFetcher?: typeof fetch;
  onLibraryDirChanged?: (newDir: string) => void;
  /** Initial LAN access toggle (defaults to false unless HOST=0.0.0.0 or STORY_FORGE_ALLOW_LAN=1) */
  lanEnabled?: boolean;
  /** Optional listener rebind hook when user toggles LAN mobile sharing live */
  onLanModeChange?: (enabled: boolean) => Promise<void> | void;
  /** When true (e.g. Electron Desktop), switching library or local folder scan/import requires OS picker authorization */
  requireApprovedHostPaths?: boolean;
  /** Shared set of host folder paths explicitly approved via native OS folder dialog */
  approvedHostPaths?: Set<string>;
}

const SLUG_REGEX = /^[a-z0-9-]+$/;

const CreateNovelBodySchema = z.object({
  slug: z.string().regex(SLUG_REGEX, "slug 只能包含小写字母、数字和连字符"),
  title: z.string().min(1),
  genre: z.string().min(1),
  premise: z.string().min(5),
  targetTotalChapters: z.number().int().min(3).max(2000).default(30),
  chaptersPerVolume: z.number().int().min(3).max(100).default(15),
  serialMode: z.enum(["fixed", "ongoing"]).default("fixed"),
  volumeClosingWindow: z.number().int().min(1).max(3).default(1),
  openEnding: z.boolean().default(false),
  pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
  narrativeMode: NarrativeModeSchema.default("engaging_plot"),
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
  maxBudgetUsd: z.number().positive().default(5),
  selectedProposal: StoryProposalSchema.optional(),
});

const ExtendNovelBodySchema = z.object({
  addVolumes: z.number().int().min(1).max(50).optional(),
  newTargetTotalChapters: z.number().int().min(3).max(2000).optional(),
  serialMode: z.enum(["fixed", "ongoing"]).optional(),
  directionHint: z.string().max(1500).optional(),
  planNextSagaNow: z.boolean().default(false),
});

const GenerateProposalsBodySchema = z.object({
  idea: z.string().min(4, "请至少输入 4 个字的创意方向"),
  genre: z.string().max(60).optional(),
  title: z.string().max(100).optional(),
  targetTotalChapters: z.number().int().min(3).max(2000).default(60),
  chaptersPerVolume: z.number().int().min(3).max(100).default(15),
  count: z.number().int().min(2).max(4).default(3),
  refinementHint: z.string().max(600).optional(),
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
});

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

const RenameNovelBodySchema = z.object({
  title: z.string().min(1).max(100),
});

const UpdateStyleBodySchema = z.object({
  narrativeMode: NarrativeModeSchema.optional(),
  pov: z.enum(["third_limited", "first_person"]).optional(),
});

const ReadingProgressSchema = z.object({
  chapterNumber: z.number().int().min(1),
  chapterTitle: z.string().max(200).optional(),
  scrollPercent: z.number().min(0).max(100).default(0),
  paragraphIndex: z.number().int().min(0).default(0),
  audioParagraphIndex: z.number().int().min(0).optional(),
  maxChapterRead: z.number().int().min(1).optional(),
  updatedAt: z.string().optional(),
});

export type ReadingProgressRecord = {
  chapterNumber: number;
  chapterTitle?: string;
  scrollPercent: number;
  paragraphIndex: number;
  audioParagraphIndex?: number;
  maxChapterRead: number;
  updatedAt: string;
};

const ImportDraftBodySchema = z.object({
  slug: z.string().regex(SLUG_REGEX, "slug 只能包含小写字母、数字和连字符"),
  title: z.string().min(1).max(100),
  genre: z.string().min(1).max(60),
  premise: z.string().min(5).max(2000),
  rawText: z.string().min(20),
  targetTotalChapters: z.number().int().min(3).max(2000).default(60),
  chaptersPerVolume: z.number().int().min(3).max(100).default(15),
  pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
  maxBudgetUsd: z.number().positive().default(5),
  worldMarkdown: z.string().optional(),
  styleGuideMarkdown: z.string().optional(),
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
});

const SaveLibraryDirBodySchema = z.object({
  dir: z.string().min(1).max(1000).optional(),
  resetToDefault: z.boolean().optional(),
});

const ScanFolderBodySchema = z.object({
  folderPath: z.string().min(1).max(1000),
});

const ImportLocalFolderBodySchema = z.object({
  folderPath: z.string().min(1).max(1000),
  selectedSlugs: z.array(z.string().min(1)).optional(),
  conflictPolicy: z.enum(["skip", "rename", "overwrite"]).default("skip"),
  looseTitle: z.string().max(100).optional(),
  looseSlug: z.string().max(60).optional(),
  looseGenre: z.string().max(60).optional(),
  loosePremise: z.string().max(2000).optional(),
  targetTotalChapters: z.number().int().min(3).max(2000).optional(),
  chaptersPerVolume: z.number().int().min(3).max(100).optional(),
  pov: z.enum(["third_limited", "first_person"]).optional(),
  maxBudgetUsd: z.number().positive().optional(),
});

const ImportFolderFilesBodySchema = z.object({
  files: z
    .array(
      z.object({
        relativePath: z.string().min(1).max(500),
        contentBase64: z.string(),
      }),
    )
    .min(1)
    .max(2500),
  conflictPolicy: z.enum(["skip", "rename", "overwrite"]).default("skip"),
  looseTitle: z.string().max(100).optional(),
  looseSlug: z.string().max(60).optional(),
  looseGenre: z.string().max(60).optional(),
  loosePremise: z.string().max(2000).optional(),
  targetTotalChapters: z.number().int().min(3).max(2000).optional(),
  chaptersPerVolume: z.number().int().min(3).max(100).optional(),
  pov: z.enum(["third_limited", "first_person"]).optional(),
  maxBudgetUsd: z.number().positive().optional(),
});

const MediaGenerateOrUploadSchema = z.object({
  mode: z.enum(["ai", "upload"]).default("ai"),
  prompt: z.string().max(2000).optional(),
  caption: z.string().max(200).optional(),
  size: z.string().max(32).optional(),
  dataUrl: z.string().optional(),
});

const RunNovelBodySchema = z.object({
  chapters: z.number().int().min(1).max(200).default(1),
  resume: z.boolean().default(true),
  outlineOnly: z.boolean().default(false),
  directorNote: z.string().max(1500).optional(),
  maxBudgetUsd: z.number().positive().optional(),
});

const CreateDirectorNoteBodySchema = z.object({
  scope: DirectorNoteScopeSchema.default("chapter"),
  targetVolume: z.number().int().positive().optional(),
  targetChapter: z.number().int().positive().optional(),
  content: z.string().min(1).max(1500),
});

const ReviseChapterBodySchema = z.object({
  instruction: z.string().min(1).max(2000),
  mode: z.enum(["polish", "rewrite"]).default("polish"),
  resyncState: z.boolean().optional(),
});

const UpdateBibleBodySchema = z.object({
  worldMarkdown: z.string().min(10).optional(),
  styleGuideMarkdown: z.string().min(10).optional(),
  configYaml: z.string().min(10).optional(),
});

const UpdateChapterBodySchema = z.object({
  title: z.string().min(1).optional(),
  body: z.string().min(1),
});

const RollbackBodySchema = z.object({
  targetChapter: z.number().int().min(0),
});

const UpdateModelsBodySchema = z.object({
  providers: z.record(z.string(), ProviderConfigSchema),
  models: z.object({
    architect: ModelRouteSchema,
    outliner: ModelRouteSchema,
    writer: ModelRouteSchema,
    critic: ModelRouteSchema,
    lineEditor: ModelRouteSchema,
    archivist: ModelRouteSchema,
    auditor: ModelRouteSchema,
  }),
});

class InvalidSlugError extends Error {
  constructor(slug: string) {
    super(`Invalid novel slug: "${slug}"`);
    this.name = "InvalidSlugError";
  }
}

function validateSlug(slug: string): string {
  if (!SLUG_REGEX.test(slug)) {
    throw new InvalidSlugError(slug);
  }
  return slug;
}

const SAFE_SERVED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const LAN_SESSION_COOKIE = "sf_lan_session";
const LAN_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function isLoopbackHostName(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

function isLoopbackRemoteAddress(addr?: string): boolean {
  if (!addr) return true; // in-process Hono `app.request()` calls have no TCP socket
  const clean = addr.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1";
}

function parseHostHeader(rawHost?: string): { hostname: string; port?: string } | null {
  if (!rawHost) return null;
  const trimmed = rawHost.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx === -1) return null;
    const hostname = trimmed.slice(0, closeIdx + 1).toLowerCase();
    const rest = trimmed.slice(closeIdx + 1);
    if (!rest) return { hostname };
    if (rest.startsWith(":")) return { hostname, port: rest.slice(1) };
    return null;
  }
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx === -1) return { hostname: trimmed.toLowerCase() };
  return {
    hostname: trimmed.slice(0, colonIdx).toLowerCase(),
    port: trimmed.slice(colonIdx + 1),
  };
}

function getLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const lanIps: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) {
        lanIps.push(net.address);
      }
    }
  }
  return lanIps;
}

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
  };
  return map[ext] ?? "application/octet-stream";
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const current = nextIdx++;
      if (current >= items.length) break;
      results[current] = await mapper(items[current]!, current);
    }
  });
  await Promise.all(workers);
  return results;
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
  const mediaManifestLocks = new Map<string, Promise<void>>();

  const withMediaLock = async <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const prev = mediaManifestLocks.get(slug) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => gate);
    mediaManifestLocks.set(slug, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (mediaManifestLocks.get(slug) === chained) {
        mediaManifestLocks.delete(slug);
      }
    }
  };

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
  const lanSessions = new Map<string, number>();
  let failedPairCount = 0;
  let pairLockoutUntil = 0;

  const rotateLanPairingCredentials = () => {
    lanPairingToken = crypto.randomBytes(24).toString("base64url");
    lanPairingCode = String(crypto.randomInt(100000, 1000000));
    lanSessions.clear();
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

  const assertHostPathAllowed = (rawPath: string): { ok: true; resolved: string } | { ok: false; status: 400 | 403; error: string } => {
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

  // Security Boundary Middleware:
  // 1) Defeats DNS Rebinding by enforcing Host header allowlist (loopback + active LAN IPs).
  // 2) Defeats Cross-Origin / CSRF browser attacks by rejecting external `Origin` and `Sec-Fetch-Site: cross-site` (no wildcard CORS!).
  // 3) Enforces explicit LAN toggle + QR/PIN pairing session cookie for non-loopback devices, while locking host-admin endpoints to loopback.
  const isHostAdminApi = (method: string, pathname: string): boolean => {
    if (pathname.startsWith("/api/network/")) return true;
    if (pathname === "/api/novels/import/folder" || pathname === "/api/novels/import/folder/scan") {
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
        timingSafeStringMatch(pairQuery.trim(), lanPairingToken)
      ) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: c.req.path || "/",
            "Set-Cookie": issueLanSessionCookie(),
            "Cache-Control": "no-cache, no-store, must-revalidate",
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
      if (approvedCorsOrigin) {
        c.res.headers.set("Access-Control-Allow-Origin", approvedCorsOrigin);
        c.res.headers.set("Access-Control-Allow-Credentials", "true");
        c.res.headers.set("Vary", "Origin");
      }
      return;
    }

    await next();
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

  app.get("/api/auth/status", (c) => {
    const loopback = isLoopbackClient(c);
    return c.json({
      authenticated: loopback || hasValidLanSession(c),
      isLoopback: loopback,
      lanEnabled: isLanSharingEnabled,
    });
  });

  app.post("/api/auth/pair", async (c) => {
    const now = Date.now();
    if (now < pairLockoutUntil) {
      return c.json({ error: "配对尝试过于频繁，请稍候 1 分钟再试。" }, 429);
    }
    const raw = (await c.req.json().catch(() => null)) as {
      token?: unknown;
      code?: unknown;
    } | null;
    const token = typeof raw?.token === "string" ? raw.token.trim() : "";
    const code = typeof raw?.code === "string" ? raw.code.trim() : "";

    const matched =
      (token.length > 0 && timingSafeStringMatch(token, lanPairingToken)) ||
      (code.length > 0 && timingSafeStringMatch(code, lanPairingCode));

    if (!matched) {
      failedPairCount += 1;
      if (failedPairCount >= 5) {
        pairLockoutUntil = now + 60_000;
        failedPairCount = 0;
      }
      return c.json({ ok: false, error: "配对码无效或已过期，请核对电脑端「手机扫码」弹窗。" }, 401);
    }

    failedPairCount = 0;
    const cookieHeader = issueLanSessionCookie();
    c.header("Set-Cookie", cookieHeader);
    return c.json({ ok: true, authenticated: true });
  });

  const getRepo = (slug: string) =>
    new FileSystemNovelRepository(path.join(activeNovelsRootDir, validateSlug(slug)));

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
        : existing && existing.chapterNumber === input.chapterNumber && existing.audioParagraphIndex !== undefined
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

  // 1. Health & runtime status (never exposes secret values)
  app.get("/api/health", async (c) => {
    const [buildMeta, providerState] = await Promise.all([
      readWebBuildMeta(),
      settingsStore.listProviders(),
    ]);
    const configuredRemoteProviders = providerState.providers
      .filter((p) => p.hasKey)
      .map((p) => p.id);
    const readyProviderIds = providerState.providers
      .filter((p) => p.envDetected)
      .map((p) => p.id);
    const loopback = isLoopbackClient(c);
    return c.json({
      ok: true,
      version: appVersion,
      buildId: buildMeta.buildId,
      builtAt: buildMeta.builtAt,
      platform: process.platform,
      arch: process.arch,
      novelsRootDir: loopback ? activeNovelsRootDir : "",
      defaultNovelsRootDir: loopback ? defaultNovelsRootDir : "",
      envFilePath: loopback ? providerState.envFilePath : undefined,
      lanEnabled: isLanSharingEnabled,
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
    await fs.mkdir(activeNovelsRootDir, { recursive: true }).catch(() => {});
    const novelCount = await countNovelsInDir(activeNovelsRootDir);
    return c.json({
      currentDir: activeNovelsRootDir,
      defaultDir: defaultNovelsRootDir,
      isCustom: activeNovelsRootDir !== defaultNovelsRootDir,
      novelCount,
    });
  });

  app.put("/api/settings/library", async (c) => {
    const activeJobs = jobs.listSnapshots().filter((j) => j.status === "running");
    if (activeJobs.length > 0) {
      return c.json({ error: "当前有写作任务正在运行，请先停止任务后再切换书库目录。" }, 409);
    }

    const parsed = SaveLibraryDirBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "目录参数校验失败", details: parsed.error.issues }, 400);
    }

    try {
      if (parsed.data.resetToDefault) {
        await fs.mkdir(defaultNovelsRootDir, { recursive: true });
        await settingsStore.saveNovelsRootDir(null);
        activeNovelsRootDir = defaultNovelsRootDir;
      } else {
        const rawDir = parsed.data.dir?.trim();
        if (!rawDir) {
          return c.json({ error: "请提供有效的本地文件夹路径" }, 400);
        }
        const pathCheck = assertHostPathAllowed(rawDir);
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
        activeNovelsRootDir = resolved;
        approvedHostPaths.add(resolved);
      }

      jobs.clearIdleJobs();
      options.onLibraryDirChanged?.(activeNovelsRootDir);
      const novelCount = await countNovelsInDir(activeNovelsRootDir);
      return c.json({
        ok: true,
        currentDir: activeNovelsRootDir,
        defaultDir: defaultNovelsRootDir,
        isCustom: activeNovelsRootDir !== defaultNovelsRootDir,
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
    const pairingUrl = `${targetBaseUrl}/?pair=${encodeURIComponent(lanPairingToken)}`;
    const qrTarget = isLanSharingEnabled ? pairingUrl : localUrl;
    const qrSvg = await QRCode.toString(qrTarget, {
      type: "svg",
      margin: 2,
      width: 240,
      color: { dark: "#1c1917", light: "#ffffff" },
    });
    return {
      port,
      lanEnabled: isLanSharingEnabled,
      localUrl,
      lanUrls,
      preferredUrl: targetBaseUrl,
      pairingUrl,
      pairingCode: lanPairingCode,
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
    const nextEnabled =
      typeof raw?.enabled === "boolean" ? raw.enabled : isLanSharingEnabled;
    const shouldRotate = Boolean(raw?.rotateCode) || (!nextEnabled && isLanSharingEnabled);

    try {
      if (nextEnabled !== isLanSharingEnabled) {
        await options.onLanModeChange?.(nextEnabled);
        isLanSharingEnabled = nextEnabled;
      }
      if (shouldRotate) {
        rotateLanPairingCredentials();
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

  // 2. List all novels in bookshelf
  app.get("/api/novels", async (c) => {
    await fs.mkdir(activeNovelsRootDir, { recursive: true });
    const entries = await fs.readdir(activeNovelsRootDir, { withFileTypes: true });
    const list: Array<Record<string, unknown>> = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || !SLUG_REGEX.test(entry.name)) continue;
      const repo = getRepo(entry.name);
      if (!(await repo.exists())) continue;
      try {
        const [config, runState, summaries, fsList, media, readingProgress] = await Promise.all([
          repo.readConfig(),
          repo.readRunState(),
          repo.readChapterSummaries(),
          repo.readForeshadowing(),
          repo.readMediaManifest(),
          readReadingProgress(entry.name),
        ]);
        const totalWords = summaries.reduce((acc, s) => acc + s.wordCount, 0);
        const openForeshadowing = fsList.filter(
          (f) => f.status === "open" || f.status === "hinted",
        ).length;
        const job = jobs.getSnapshot(entry.name);
        const coverUrl = media.cover
          ? `/api/novels/${entry.name}/assets/${encodeURIComponent(media.cover.file)}?v=${encodeURIComponent(media.cover.createdAt)}`
          : null;
        list.push({
          slug: entry.name,
          title: config.title,
          genre: config.genre,
          premise: config.premise,
          completedChapters: runState.completedChapters,
          targetTotalChapters: config.targetTotalChapters,
          totalWords,
          openForeshadowing,
          estimatedCostUsd: runState.usage.estimatedCostUsd,
          maxBudgetUsd: config.limits.maxBudgetUsd,
          updatedAt: runState.updatedAt,
          coverUrl,
          readingProgress,
          job: job && job.jobId !== "idle" ? job : null,
        });
      } catch {
        // skip corrupted directories gracefully
      }
    }

    list.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
    return c.json({ novels: list });
  });

  // 2b. Generate 3 distinct category outline proposals from a rough idea for user selection & tweaking
  app.post("/api/novels/proposals", async (c) => {
    const raw = await c.req.json();
    const parsed = GenerateProposalsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "大纲提案参数校验失败", details: parsed.error.issues }, 400);
    }
    const body = parsed.data;
    const baseConfig = createDefaultNovelConfig({
      slug: "proposal-draft",
      title: body.title?.trim() || "未命名企划",
      genre: body.genre?.trim() || "待定",
      premise: body.idea.trim(),
      targetTotalChapters: body.targetTotalChapters,
      chaptersPerVolume: body.chaptersPerVolume,
      baseURL: env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      fastModel: body.fastModel ?? env.STORY_MODEL_FAST ?? "deepseek-chat",
      proModel: body.proModel ?? env.STORY_MODEL_PRO ?? "deepseek-reasoner",
      maxBudgetUsd: 2,
    });
    const config = await settingsStore.applyModelSelectionsToNovelConfig(baseConfig, {
      fastProvider: body.fastProvider,
      fastModel: body.fastModel,
      fastThinking: body.fastThinking,
      proProvider: body.proProvider,
      proModel: body.proModel,
      proThinking: body.proThinking,
    });
    // Use fast/outliner route with high creative temperature for snappy (~10s) diverse proposals
    config.models.outliner.temperature = config.models.outliner.thinking ? undefined : 0.82;
    config.models.outliner.maxTokens = Math.max(config.models.outliner.maxTokens, 4096);

    try {
      const gateway = makeGateway(config);
      const { proposals } = await generateStoryProposals({
        gateway,
        idea: body.idea,
        genre: body.genre,
        title: body.title,
        targetTotalChapters: body.targetTotalChapters,
        chaptersPerVolume: body.chaptersPerVolume,
        count: body.count,
        refinementHint: body.refinementHint,
        role: "outliner",
      });
      return c.json({ proposals, usage: gateway.getUsage() });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : `生成大纲提案失败：${String(err)}` },
        500,
      );
    }
  });

  // 3. Create & async-init a new novel
  app.post("/api/novels", async (c) => {
    const raw = await c.req.json();
    const parsed = CreateNovelBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const body = parsed.data;
    const repo = getRepo(body.slug);
    try {
      await assertSafeNovelTargetDir(repo.rootDir);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 403);
    }
    if (await repo.exists()) {
      return c.json({ error: `小说标识 "${body.slug}" 已存在` }, 409);
    }
    if (jobs.isRunning(body.slug)) {
      return c.json({ error: `小说 "${body.slug}" 正在初始化中` }, 409);
    }

    const baseConfig = createDefaultNovelConfig({
      slug: body.slug,
      title: body.title,
      genre: body.genre,
      premise: body.premise,
      targetTotalChapters: body.targetTotalChapters,
      chaptersPerVolume: body.chaptersPerVolume,
      serialMode: body.serialMode,
      pov: body.pov,
      narrativeMode: body.narrativeMode,
      baseURL: env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      fastModel: body.fastModel ?? env.STORY_MODEL_FAST ?? "deepseek-chat",
      proModel: body.proModel ?? env.STORY_MODEL_PRO ?? "deepseek-reasoner",
      maxBudgetUsd: body.maxBudgetUsd,
    });
    baseConfig.volumeClosingWindow = body.volumeClosingWindow;
    baseConfig.openEnding = body.openEnding;
    const config = await settingsStore.applyModelSelectionsToNovelConfig(baseConfig, {
      fastProvider: body.fastProvider,
      fastModel: body.fastModel,
      fastThinking: body.fastThinking,
      proProvider: body.proProvider,
      proModel: body.proModel,
      proThinking: body.proThinking,
    });

    const snapshot = jobs.startJob(body.slug, "init", async ({ forceSignal, emit }) => {
      const gateway = makeGateway(config);
      gateway.setAbortSignal?.(forceSignal);
      const orchestrator = new StoryOrchestrator(repo, gateway, emit);
      await orchestrator.initProject(config, emit, {
        selectedProposal: body.selectedProposal,
      });
      return { message: `《${config.title}》初始化完成` };
    });

    return c.json({ job: snapshot, slug: body.slug }, 202);
  });

  // 3b. Preview manuscript chapter splitting before importing
  app.post("/api/novels/import/preview", async (c) => {
    const raw = (await c.req.json()) as { rawText?: string };
    const chapters = splitManuscriptIntoChapters(String(raw?.rawText ?? ""));
    return c.json({
      count: chapters.length,
      totalWords: chapters.reduce((acc, ch) => acc + ch.wordCount, 0),
      chapters: chapters.map((ch, idx) => ({
        index: idx + 1,
        title: ch.title,
        wordCount: ch.wordCount,
        excerpt: ch.body.replace(/\s+/g, " ").slice(0, 90),
      })),
    });
  });

  // 3c. Import an existing TXT/MD manuscript into a ready-to-continue novel repository
  app.post("/api/novels/import", async (c) => {
    const parsed = ImportDraftBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "导入参数校验失败", details: parsed.error.issues }, 400);
    }
    const body = parsed.data;
    const repo = getRepo(body.slug);
    try {
      await assertSafeNovelTargetDir(repo.rootDir);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 403);
    }
    if (await repo.exists()) {
      return c.json({ error: `小说标识 "${body.slug}" 已存在` }, 409);
    }
    const chapters = splitManuscriptIntoChapters(body.rawText);
    if (chapters.length === 0) {
      return c.json({ error: "未识别到有效正文内容" }, 400);
    }
    const result = await importManuscriptToNovel({
      repo,
      slug: body.slug,
      title: body.title,
      genre: body.genre,
      premise: body.premise,
      chapters,
      targetTotalChapters: body.targetTotalChapters,
      chaptersPerVolume: body.chaptersPerVolume,
      pov: body.pov,
      maxBudgetUsd: body.maxBudgetUsd,
      worldMarkdown: body.worldMarkdown,
      styleGuideMarkdown: body.styleGuideMarkdown,
      configureConfig: (base) =>
        settingsStore.applyModelSelectionsToNovelConfig(base, {
          fastProvider: body.fastProvider,
          fastModel: body.fastModel,
          fastThinking: body.fastThinking,
          proProvider: body.proProvider,
          proModel: body.proModel,
          proThinking: body.proThinking,
        }),
    });
    return c.json({ ok: true, slug: body.slug, ...result }, 201);
  });

  // 3c-2. Scan a local folder to detect Story Forge project(s) or loose .txt/.md chapters
  app.post("/api/novels/import/folder/scan", async (c) => {
    const parsed = ScanFolderBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "请提供有效的文件夹路径" }, 400);
    }
    const pathCheck = assertHostPathAllowed(parsed.data.folderPath);
    if (!pathCheck.ok) {
      return c.json({ error: pathCheck.error }, pathCheck.status);
    }
    try {
      const result = await scanLocalFolder(pathCheck.resolved, activeNovelsRootDir);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 3c-3. Import from a local folder (single Story Forge project, multi-project novels/ dir, or loose chapter files)
  app.post("/api/novels/import/folder", async (c) => {
    const parsed = ImportLocalFolderBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "文件夹导入参数校验失败", details: parsed.error.issues }, 400);
    }
    const pathCheck = assertHostPathAllowed(parsed.data.folderPath);
    if (!pathCheck.ok) {
      return c.json({ error: pathCheck.error }, pathCheck.status);
    }
    try {
      const result = await importLocalFolder({
        ...parsed.data,
        folderPath: pathCheck.resolved,
        targetNovelsRootDir: activeNovelsRootDir,
        configureConfig: (base) => settingsStore.applyModelSelectionsToNovelConfig(base, {}),
        sanitizeImportedConfig: (cfg) =>
          settingsStore.validateOrSanitizeNovelProviders(cfg, "sanitize"),
      });
      return c.json({ ok: true, ...result }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 3c-4. Import folder uploaded from a web browser (webkitdirectory)
  app.post("/api/novels/import/folder-files", async (c) => {
    const parsed = ImportFolderFilesBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "上传文件夹参数校验失败", details: parsed.error.issues }, 400);
    }
    try {
      const result = await importUploadedFolderFiles({
        ...parsed.data,
        targetNovelsRootDir: activeNovelsRootDir,
        configureConfig: (base) => settingsStore.applyModelSelectionsToNovelConfig(base, {}),
        sanitizeImportedConfig: (cfg) =>
          settingsStore.validateOrSanitizeNovelProviders(cfg, "sanitize"),
      });
      return c.json({ ok: true, ...result }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 3d. Rename a novel title
  app.patch("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "任务运行期间暂不可重命名，请先停止任务" }, 409);
    }
    const parsed = RenameNovelBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "无效书名", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const config = await repo.readConfig();
    config.title = parsed.data.title.trim();
    await repo.writeConfig(config);
    return c.json({ ok: true, slug, title: config.title });
  });

  // 3e. Delete a novel project safely
  app.delete("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "任务运行期间禁止删除，请先停止任务" }, 409);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await fs.rm(repo.rootDir, { recursive: true, force: true });
    return c.json({ ok: true, deleted: slug });
  });

  // 3f. Export full novel project backup (.zip)
  app.get("/api/novels/:slug/backup", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const config = await repo.readConfig();
    const entries: ZipEntry[] = [];

    const walk = async (absDir: string, relPrefix: string, depth = 0) => {
      const items = await fs.readdir(absDir, { withFileTypes: true });
      for (const item of items) {
        if (item.isSymbolicLink()) continue;
        if (item.name === ".tmp" || item.name.startsWith("index.sqlite")) continue;
        if (depth === 0 && !ALLOWED_PROJECT_ROOT_ENTRIES.has(item.name)) continue;
        const abs = path.join(absDir, item.name);
        const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        if (item.isDirectory()) {
          await walk(abs, rel, depth + 1);
        } else if (item.isFile()) {
          const data = await fs.readFile(abs);
          entries.push({ name: `${slug}/${rel}`, data });
        }
      }
    };

    await walk(repo.rootDir, "");
    const zipBuf = packZip(entries);
    const encoded = encodeURIComponent(`${config.title}-backup.zip`);
    return new Response(new Uint8Array(zipBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${slug}-backup.zip"; filename*=UTF-8''${encoded}`,
      },
    });
  });

  // 4. Get full novel overview
  app.get("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = getRepo(slug);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Invalid slug" }, 400);
    }
    if (!(await repo.exists())) {
      return c.json({ error: "小说不存在" }, 404);
    }

    const [
      config,
      runState,
      bookOutline,
      summaries,
      chars,
      fsList,
      canonicalFacts,
      directorNotes,
      timeline,
      warnings,
      volNums,
      media,
      readingProgress,
    ] = await Promise.all([
      repo.readConfig(),
      repo.readRunState(),
      repo.readBookOutline(),
      repo.readChapterSummaries(),
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readTimeline(),
      repo.readWarnings(),
      repo.listVolumeNumbers(),
      repo.readMediaManifest(),
      readReadingProgress(slug),
    ]);

    const pendingBeats =
      runState.currentStage === "DRAFT" && runState.currentChapter > runState.completedChapters
        ? await repo.readChapterBeats(runState.currentChapter)
        : null;

    const chapters = await mapWithConcurrency(summaries, 32, async (s) => {
      const review = await repo.readReviewLog(s.chapterNumber);
      return {
        ...s,
        finalScore: review?.finalScore ?? null,
        linterScore: (review?.postPolishLint ?? review?.prePolishLint)?.score ?? null,
        criticScore: review?.criticReview.overallScore ?? null,
        naturalnessScore: review?.criticReview.naturalnessScore ?? null,
        clarityScore: review?.criticReview.clarityScore ?? null,
        engagementScore: review?.criticReview.engagementScore ?? null,
        lineEditorDecision: review?.lineEditorDecision ?? null,
      };
    });

    const job = jobs.getSnapshot(slug);
    const coverUrl = media.cover
      ? `/api/novels/${slug}/assets/${encodeURIComponent(media.cover.file)}?v=${encodeURIComponent(media.cover.createdAt)}`
      : null;
    const chapterImages: Record<
      number,
      { url: string; caption?: string; prompt?: string; model?: string; createdAt: string }
    > = {};
    for (const [k, entry] of Object.entries(media.chapterImages)) {
      const chNum = Number.parseInt(k, 10);
      if (Number.isInteger(chNum)) {
        chapterImages[chNum] = {
          url: `/api/novels/${slug}/assets/${encodeURIComponent(entry.file)}?v=${encodeURIComponent(entry.createdAt)}`,
          caption: entry.caption,
          prompt: entry.prompt,
          model: entry.model,
          createdAt: entry.createdAt,
        };
      }
    }

    return c.json({
      config,
      runState,
      bookOutline,
      volumeNumbers: volNums,
      timeline,
      chapters,
      media: {
        coverUrl,
        coverMeta: media.cover ?? null,
        chapterImages,
      },
      pendingOutlineChapter: pendingBeats ? runState.currentChapter : null,
      stats: {
        totalWords: summaries.reduce((acc, s) => acc + s.wordCount, 0),
        characterCount: chars.length,
        foreshadowingTotal: fsList.length,
        foreshadowingOpen: fsList.filter((f) => f.status === "open" || f.status === "hinted").length,
        foreshadowingResolved: fsList.filter((f) => f.status === "resolved").length,
        canonicalFactCount: canonicalFacts.filter((f) => f.status === "active").length,
        activeDirectorNotes: directorNotes.filter((n) => n.status === "active").length,
      },
      warnings,
      readingProgress,
      job: job && job.jobId !== "idle" ? job : null,
    });
  });

  // 4b. Read / save per-novel reading progress (shared across desktop & mobile LAN clients)
  app.get("/api/novels/:slug/reading-progress", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = getRepo(slug);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Invalid slug" }, 400);
    }
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const readingProgress = await readReadingProgress(slug);
    return c.json({ readingProgress });
  });

  app.put("/api/novels/:slug/reading-progress", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = getRepo(slug);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Invalid slug" }, 400);
    }
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = await c.req.json().catch(() => null);
    const parsed = ReadingProgressSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "阅读进度参数无效", details: parsed.error.issues }, 400);
    }
    const readingProgress = await writeReadingProgress(slug, parsed.data);
    return c.json({ ok: true, readingProgress });
  });

  // 5. Read single chapter with beats & full review report
  app.get("/api/novels/:slug/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [body, beats, review, summaries, diff, media] = await Promise.all([
      repo.readChapterText(num),
      repo.readChapterBeats(num),
      repo.readReviewLog(num),
      repo.readChapterSummaries(),
      repo.readChapterDiff(num),
      repo.readMediaManifest(),
    ]);
    if (body === null) return c.json({ error: `第 ${num} 章不存在` }, 404);

    const summary = summaries.find((s) => s.chapterNumber === num) ?? null;
    const chImg = media.chapterImages[String(num)];
    return c.json({
      chapterNumber: num,
      title: summary?.title ?? beats?.title ?? `第${num}章`,
      body,
      summary,
      beats,
      review,
      hasDiff: Boolean(diff),
      illustration: chImg
        ? {
            url: `/api/novels/${slug}/assets/${encodeURIComponent(chImg.file)}?v=${encodeURIComponent(chImg.createdAt)}`,
            caption: chImg.caption,
            prompt: chImg.prompt,
            model: chImg.model,
            createdAt: chImg.createdAt,
          }
        : null,
    });
  });

  // 5b. Read chapter before/after polish/revision diff
  app.get("/api/novels/:slug/chapters/:num/diff", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const diff = await repo.readChapterDiff(num);
    return c.json({ diff });
  });

  // 6. Save manual human edit to a chapter + run 0-token StyleLinter
  app.put("/api/novels/:slug/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在生成章节，请等待完成或暂停后再编辑" }, 409);
    }
    const parsed = UpdateChapterBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const [config, summaries, chars, beats, prevBody] = await Promise.all([
      repo.readConfig(),
      repo.readChapterSummaries(),
      repo.readCharacters(),
      repo.readChapterBeats(num),
      repo.readChapterText(num),
    ]);
    const existingSum = summaries.find((s) => s.chapterNumber === num);
    const title = parsed.data.title ?? existingSum?.title ?? beats?.title ?? `第${num}章`;

    await repo.writeChapterText(num, title, parsed.data.body);
    if (prevBody !== null && prevBody !== parsed.data.body) {
      await repo.writeChapterDiff({
        chapterNumber: num,
        beforeBody: prevBody,
        afterBody: parsed.data.body,
        source: "manual_edit",
        recordedAt: new Date().toISOString(),
      });
    }

    const whitelist = extractEntityWhitelist(
      chars,
      config.style.antiRepetition.customWhitelistEntities,
    );
    const lintReport = lintChapter({
      body: parsed.data.body,
      styleConfig: config.style,
      beatCount: beats?.beats.length ?? 4,
      whitelistEntities: whitelist,
    });

    if (existingSum) {
      existingSum.title = title;
      existingSum.wordCount = lintReport.wordCount;
      await repo.writeChapterSummaries(summaries);
    }
    await repo.upsertChapterSearchIndex(
      num,
      title,
      existingSum?.summary ?? "",
      parsed.data.body,
    );

    return c.json({
      ok: true,
      chapterNumber: num,
      title,
      lintReport,
    });
  });

  // 7. Read Bible, Outlines & Config YAML
  app.get("/api/novels/:slug/bible", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [worldMarkdown, styleGuideMarkdown, bookOutline, config, volNums] = await Promise.all([
      repo.readWorldBible(),
      repo.readStyleGuide(),
      repo.readBookOutline(),
      repo.readConfig(),
      repo.listVolumeNumbers(),
    ]);

    const volumes = (
      await Promise.all(volNums.map((v) => repo.readVolumeOutline(v)))
    ).filter(Boolean);

    return c.json({
      worldMarkdown,
      styleGuideMarkdown,
      bookOutline,
      volumes,
      config,
      configYaml: YAML.stringify(config),
    });
  });

  // 8. Save edits to World Bible, Style Guide, or Config YAML
  app.put("/api/novels/:slug/bible", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改设定或配置" }, 409);
    }
    const parsed = UpdateBibleBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    if (parsed.data.worldMarkdown !== undefined) {
      await repo.writeWorldBible(parsed.data.worldMarkdown);
    }
    if (parsed.data.styleGuideMarkdown !== undefined) {
      await repo.writeStyleGuide(parsed.data.styleGuideMarkdown);
    }
    if (parsed.data.configYaml !== undefined) {
      try {
        const parsedCfg = NovelConfigSchema.parse(YAML.parse(parsed.data.configYaml));
        if (parsedCfg.slug !== slug) {
          return c.json({ error: "不能修改配置文件中的 slug 标识" }, 400);
        }
        const safeCfg = await settingsStore.validateOrSanitizeNovelProviders(parsedCfg, "reject");
        await repo.writeConfig(safeCfg);
      } catch (err) {
        return c.json(
          { error: `YAML 配置校验失败：${err instanceof Error ? err.message : String(err)}` },
          400,
        );
      }
    }

    return c.json({ ok: true });
  });

  // 8b. Update Multi-Provider & Per-Role Model Routing visually
  app.put("/api/novels/:slug/models", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改模型路由" }, 409);
    }
    const parsed = UpdateModelsBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "模型路由配置校验失败", details: parsed.error.issues }, 400);
    }

    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const existing = await repo.readConfig();

    // Ensure every referenced provider exists in providers map
    for (const [role, route] of Object.entries(parsed.data.models)) {
      if (!parsed.data.providers[route.provider]) {
        return c.json(
          { error: `角色 "${role}" 引用了未定义的 Provider "${route.provider}"` },
          400,
        );
      }
    }

    try {
      const nextConfig = NovelConfigSchema.parse({
        ...existing,
        providers: parsed.data.providers,
        models: parsed.data.models,
      });
      const safeConfig = await settingsStore.validateOrSanitizeNovelProviders(
        nextConfig,
        "reject",
      );
      await repo.writeConfig(safeConfig);
      return c.json({ ok: true, config: safeConfig });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 8c. Update novel narrative mode / style preferences
  app.put("/api/novels/:slug/style", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改叙事模式" }, 409);
    }
    const parsed = UpdateStyleBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "叙事模式参数校验失败", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const existing = await repo.readConfig();
    const nextConfig = NovelConfigSchema.parse({
      ...existing,
      style: {
        ...existing.style,
        ...(parsed.data.narrativeMode ? { narrativeMode: parsed.data.narrativeMode } : {}),
        ...(parsed.data.pov ? { pov: parsed.data.pov } : {}),
      },
    });
    await repo.writeConfig(nextConfig);
    return c.json({ ok: true, style: nextConfig.style });
  });

  // 8d. Extend target chapters / serialMode / optionally roll out next Saga outline (supports 500-2000 chapters)
  app.post("/api/novels/:slug/extend", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先等待结束或安全暂停后再调整篇幅" }, 409);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = ExtendNovelBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "扩容参数校验失败", details: parsed.error.issues }, 400);
    }
    extendingSlugs.add(slug);
    try {
      const config = await repo.readConfig();
      const gateway = makeGateway(config);
      const orchestrator = new StoryOrchestrator(repo, gateway);
      const result = await orchestrator.extendNovel({
        addVolumes: parsed.data.addVolumes,
        newTargetTotalChapters: parsed.data.newTargetTotalChapters,
        serialMode: parsed.data.serialMode,
        directionHint: parsed.data.directionHint,
        planNextSagaNow: parsed.data.planNextSagaNow,
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    } finally {
      extendingSlugs.delete(slug);
    }
  });

  // 9. Read Memory Ledger (Characters, Foreshadowing, Canonical Facts, Director Notes, Timeline, Audits, Volume/Saga Summaries, World Ledger)
  app.get("/api/novels/:slug/memory", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      timeline,
      audits,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      snapshotChapters,
    ] = await Promise.all([
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readTimeline(),
      repo.listAuditReports(),
      repo.readVolumeSummaries(),
      repo.readSagaSummaries(),
      repo.readWorldLedger(),
      repo.listSnapshotChapters(),
    ]);

    return c.json({
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      timeline,
      audits,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      snapshotChapters,
    });
  });

  // 9a-2. Save Living World & Faction Ledger
  app.put("/api/novels/:slug/world-ledger", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改势力与世界账本" }, 409);
    }
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = WorldLedgerSchema.safeParse(raw?.worldLedger ?? raw);
    if (!parsed.success) {
      return c.json({ error: "世界与势力账本校验失败", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await repo.writeWorldLedger(parsed.data);
    return c.json({ ok: true, worldLedger: parsed.data });
  });

  // 9b. Canonical Hard Facts Ledger (read & save)
  app.get("/api/novels/:slug/facts", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const facts = await repo.readCanonicalFacts();
    return c.json({ facts });
  });

  app.put("/api/novels/:slug/facts", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改硬事实账本" }, 409);
    }
    const raw = await c.req.json();
    const parsed = z.object({ facts: z.array(CanonicalFactSchema) }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "硬事实账本校验失败", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await repo.writeCanonicalFacts(parsed.data.facts);
    return c.json({ ok: true, count: parsed.data.facts.length });
  });

  // 9c. Layered Director Notes CRUD (global / volume / chapter)
  app.get("/api/novels/:slug/director-notes", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const notes = await repo.readDirectorNotes();
    return c.json({ notes });
  });

  app.post("/api/novels/:slug/director-notes", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = CreateDirectorNoteBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "导演指令校验失败", details: parsed.error.issues }, 400);
    }
    const [notes, runState] = await Promise.all([repo.readDirectorNotes(), repo.readRunState()]);
    const targetChapter =
      parsed.data.scope === "chapter"
        ? (parsed.data.targetChapter ?? runState.completedChapters + 1)
        : undefined;
    const note = {
      id: `dir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      scope: parsed.data.scope,
      targetVolume: parsed.data.scope === "volume" ? parsed.data.targetVolume : undefined,
      targetChapter,
      content: parsed.data.content.trim(),
      status: "active" as const,
      createdAt: new Date().toISOString(),
    };
    notes.push(note);
    await repo.writeDirectorNotes(notes);
    return c.json({ ok: true, note, notes }, 201);
  });

  app.delete("/api/novels/:slug/director-notes/:id", async (c) => {
    const slug = c.req.param("slug");
    const noteId = c.req.param("id");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const notes = await repo.readDirectorNotes();
    const next = notes.filter((n) => n.id !== noteId);
    await repo.writeDirectorNotes(next);
    return c.json({ ok: true, notes: next });
  });

  // 9d. Read & Edit Chapter L3 Beats (for Outline-Gate human co-creation)
  app.get("/api/novels/:slug/chapters/:num/beats", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const beats = await repo.readChapterBeats(num);
    if (!beats) return c.json({ error: `第 ${num} 章细纲尚未生成` }, 404);
    return c.json({ beats });
  });

  app.put("/api/novels/:slug/chapters/:num/beats", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请等待完成或暂停后再编辑细纲" }, 409);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = (await c.req.json()) as Record<string, unknown>;
    const parsed = ChapterBeatsSchema.safeParse(raw?.beats ?? raw);
    if (!parsed.success) {
      return c.json({ error: "章节细纲校验失败", details: parsed.error.issues }, 400);
    }
    const normalized = { ...parsed.data, chapterNumber: num };
    await repo.writeChapterBeats(normalized);
    await repo.writeTempFile(num, "beats.json", JSON.stringify(normalized, null, 2));
    return c.json({ ok: true, beats: normalized });
  });

  // 10. Save Character updates
  app.put("/api/novels/:slug/characters", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改人物档案" }, 409);
    }
    const raw = await c.req.json();
    const parsed = z.object({ characters: z.array(CharacterStateSchema) }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "人物档案校验失败", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await repo.writeCharacters(parsed.data.characters);
    return c.json({ ok: true, count: parsed.data.characters.length });
  });

  // 11. Start async chapter generation job
  app.post("/api/novels/:slug/run", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
      return c.json({ error: "该小说已有正在运行的生成任务" }, 409);
    }

    const parsed = RunNovelBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const config = await repo.readConfig();
    if (parsed.data.maxBudgetUsd !== undefined) {
      config.limits.maxBudgetUsd = parsed.data.maxBudgetUsd;
    }

    const snapshot = jobs.startJob(
      slug,
      parsed.data.outlineOnly ? "plan" : "run",
      async ({ signal, forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const summary = await orchestrator.runChapters({
          chapters: parsed.data.chapters,
          resume: parsed.data.resume,
          outlineOnly: parsed.data.outlineOnly,
          directorNote: parsed.data.directorNote,
          onEvent: emit,
          signal,
        });
        if (summary.pausedAfterOutline && summary.plannedChapter) {
          return {
            message: `第 ${summary.plannedChapter} 章细纲已生成，等待导演审阅确认后起草正文`,
          };
        }
        return {
          stoppedEarly: summary.stoppedEarly,
          message: `完成 ${summary.chaptersCompletedThisRun} 章，总进度 ${summary.totalCompletedChapters}/${config.targetTotalChapters}`,
        };
      },
      parsed.data.outlineOnly ? 1 : parsed.data.chapters,
    );

    return c.json({ job: snapshot }, 202);
  });

  // 11b. Two-stage co-creation: plan next chapter outline only
  app.post("/api/novels/:slug/plan", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const directorNote =
      typeof raw?.directorNote === "string" && raw.directorNote.trim()
        ? raw.directorNote.trim()
        : undefined;
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "plan",
      async ({ signal, forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const summary = await orchestrator.runChapters({
          chapters: 1,
          resume: false,
          outlineOnly: true,
          directorNote,
          onEvent: emit,
          signal,
        });
        return {
          message: `第 ${summary.plannedChapter ?? summary.lastCompletedChapter + 1} 章细纲已规划完成`,
        };
      },
      1,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 11c. Director-feedback targeted chapter revision (polish or rewrite)
  app.post("/api/novels/:slug/chapters/:num/revise", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const parsed = ReviseChapterBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "修订参数校验失败", details: parsed.error.issues }, 400);
    }
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "revise",
      async ({ forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const res = await orchestrator.reviseCommittedChapter({
          chapterNumber: num,
          instruction: parsed.data.instruction,
          mode: parsed.data.mode,
          resyncState: parsed.data.resyncState,
          onEvent: emit,
        });
        return {
          message: `第 ${res.chapterNumber} 章《${res.title}》已完成${res.mode === "polish" ? "定点精修" : "带意见重写"}（${res.wordCount} 字，综合 ${res.finalScore}）`,
        };
      },
      1,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 11d. Resync Archivist state ledger after manual human chapter edit
  app.post("/api/novels/:slug/chapters/:num/resync", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "resync",
      async ({ forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const res = await orchestrator.resyncChapterState(num, emit);
        return {
          message: `第 ${res.chapterNumber} 章记忆账本已重同步（${res.mode === "full_state" ? "完整重建" : "摘要与索引刷新"}）`,
        };
      },
      1,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 12. Gracefully stop running job after current chapter (or force-abort stuck LLM call on second click / ?force=1)
  app.post("/api/novels/:slug/stop", (c) => {
    const slug = c.req.param("slug");
    const snap = jobs.getSnapshot(slug);
    const force = c.req.query("force") === "1" || Boolean(snap?.stopRequested);
    const ok = jobs.requestStop(slug, force);
    if (!ok) {
      return c.json({ ok: false, message: "当前没有运行中的任务" }, 404);
    }
    return c.json({
      ok: true,
      forced: force,
      message: force
        ? "已发送强制中断信号，正在立即取消当前模型请求并保留已完成阶段。"
        : "已发送安全停止信号，将在当前章节原子提交后停止（再次点击可立即中断模型请求）。",
    });
  });

  // 13. SSE live stream for novel job events (with replay on reconnect!)
  app.get("/api/novels/:slug/stream", (c) => {
    const slug = validateSlug(c.req.param("slug"));
    return streamSSE(c, async (stream) => {
      const snapshot = jobs.getSnapshot(slug);
      await stream.writeSSE({
        event: "snapshot",
        data: JSON.stringify({ job: snapshot && snapshot.jobId !== "idle" ? snapshot : null }),
      });

      let closed = false;
      let replayFlushed = false;
      const pendingDuringReplay: BufferedEvent[] = [];

      const sendEvent = (item: BufferedEvent) => {
        if (closed) return;
        void stream
          .writeSSE({
            id: String(item.seq),
            event: "engine",
            data: JSON.stringify(item),
          })
          .catch(() => {});
      };

      const { replay, unsubscribe } = jobs.subscribe(slug, (item) => {
        if (closed) return;
        if (!replayFlushed) {
          pendingDuringReplay.push(item);
          return;
        }
        sendEvent(item);
      });

      let lastReplayedSeq = 0;
      for (const item of replay) {
        if (closed) break;
        lastReplayedSeq = Math.max(lastReplayedSeq, item.seq);
        await stream.writeSSE({
          id: String(item.seq),
          event: "engine",
          data: JSON.stringify(item),
        });
      }
      replayFlushed = true;
      for (const queued of pendingDuringReplay.splice(0)) {
        if (closed) break;
        if (queued.seq > lastReplayedSeq) {
          await stream.writeSSE({
            id: String(queued.seq),
            event: "engine",
            data: JSON.stringify(queued),
          });
        }
      }

      stream.onAbort(() => {
        closed = true;
        unsubscribe();
      });

      while (!closed) {
        await stream.sleep(15_000);
        if (!closed) {
          await stream.writeSSE({ event: "ping", data: String(Date.now()) });
        }
      }
    });
  });

  // 14. Rollback to chapter snapshot
  app.post("/api/novels/:slug/rollback", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "任务运行期间禁止回滚，请先停止任务" }, 409);
    }
    const parsed = RollbackBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "无效回滚参数", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    try {
      await repo.rollbackToChapter(parsed.data.targetChapter);
      return c.json({ ok: true, rolledBackTo: parsed.data.targetChapter });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 15. Search novel history (FTS5 / fallback + exact match counts & rich excerpts)
  app.get("/api/novels/:slug/search", async (c) => {
    const slug = c.req.param("slug");
    const q = (c.req.query("q") ?? "").trim();
    const limit = Math.min(30, Math.max(1, Number.parseInt(c.req.query("limit") ?? "20", 10) || 20));
    if (!q) return c.json({ hits: [] });
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const keywords = q.split(/\s+/).filter(Boolean);
    const rawHits = await repo.searchHistory(keywords, 9999, limit);

    const enriched = await Promise.all(
      rawHits.map(async (hit) => {
        const body = (await repo.readChapterText(hit.chapterNumber)) ?? "";
        let matchCount = 0;
        let firstIdx = -1;
        for (const kw of keywords) {
          let pos = 0;
          while ((pos = body.indexOf(kw, pos)) !== -1) {
            if (firstIdx === -1) firstIdx = pos;
            matchCount += 1;
            pos += kw.length;
          }
        }
        const excerpt =
          firstIdx >= 0
            ? body.slice(Math.max(0, firstIdx - 36), firstIdx + 140).replace(/\s+/g, " ").trim()
            : hit.excerpt;
        return {
          ...hit,
          matchCount,
          excerpt,
        };
      }),
    );
    return c.json({ hits: enriched });
  });

  // 15b. Novel media assets (cover & chapter illustrations: serve, generate via AI, upload, delete)
  app.get("/api/novels/:slug/assets/:filename", async (c) => {
    const slug = c.req.param("slug");
    const fileName = c.req.param("filename");
    const safeBase = path.basename(fileName);
    const ext = path.extname(safeBase).toLowerCase();
    if (
      !safeBase ||
      safeBase !== fileName ||
      safeBase === "." ||
      safeBase === ".." ||
      !SAFE_SERVED_IMAGE_EXTS.has(ext)
    ) {
      return c.json({ error: "不支持的资源类型（仅允许 PNG/JPG/WebP 图片）" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const data = await repo.readAssetFile(safeBase);
    if (!data) return c.json({ error: "资源不存在" }, 404);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": getContentType(safeBase),
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  });

  app.get("/api/novels/:slug/media", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const [config, media, imgCfg] = await Promise.all([
      repo.readConfig(),
      repo.readMediaManifest(),
      settingsStore.getImageSettings(),
    ]);
    return c.json({
      media,
      suggestedCoverPrompt: buildDefaultCoverPrompt({
        title: config.title,
        genre: config.genre,
        premise: config.premise,
        styleSuffix: imgCfg.settings.styleSuffix,
      }),
      imageReady: imgCfg.hasKey,
      imageModel: imgCfg.settings.model,
    });
  });

  app.post("/api/novels/:slug/media/cover", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = MediaGenerateOrUploadSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "封面参数校验失败", details: parsed.error.issues }, 400);
    }

    const [config, imgCfg] = await Promise.all([
      repo.readConfig(),
      settingsStore.getImageSettings(),
    ]);

    try {
      let data: Buffer;
      let mediaType: string;
      let ext: string;
      let usedPrompt: string | undefined;
      let usedModel: string | undefined;

      if (parsed.data.mode === "upload") {
        if (!parsed.data.dataUrl) {
          return c.json({ error: "缺少上传图片数据" }, 400);
        }
        const uploaded = parseUploadedDataUrl(parsed.data.dataUrl);
        data = uploaded.data;
        mediaType = uploaded.mediaType;
        ext = uploaded.ext;
        usedModel = "local-upload";
      } else {
        const prompt =
          parsed.data.prompt?.trim() ||
          buildDefaultCoverPrompt({
            title: config.title,
            genre: config.genre,
            premise: config.premise,
            styleSuffix: imgCfg.settings.styleSuffix,
          });
        const generated = await generateImageAsset({
          baseURL: imgCfg.settings.baseURL,
          apiKey: settingsStore.resolveEnvValue(imgCfg.settings.apiKeyEnv),
          model: imgCfg.settings.model,
          prompt,
          size: parsed.data.size || imgCfg.settings.coverSize,
          fetchImpl: options.imageFetcher,
        });
        data = generated.data;
        mediaType = generated.mediaType;
        ext = generated.ext;
        usedPrompt = generated.revisedPrompt ?? prompt;
        usedModel = imgCfg.settings.model;
      }

      const fileName = `cover.${ext}`;
      const createdAt = new Date().toISOString();
      const coverMeta = await withMediaLock(slug, async () => {
        const latestMedia = await repo.readMediaManifest();
        if (latestMedia.cover && latestMedia.cover.file !== fileName) {
          await repo.deleteAssetFile(latestMedia.cover.file);
        }
        await repo.writeAssetFile(fileName, data);
        latestMedia.cover = {
          file: fileName,
          mediaType,
          prompt: usedPrompt,
          model: usedModel,
          createdAt,
        };
        await repo.writeMediaManifest(latestMedia);
        return latestMedia.cover;
      });
      return c.json({
        ok: true,
        coverUrl: `/api/novels/${slug}/assets/${encodeURIComponent(fileName)}?v=${encodeURIComponent(createdAt)}`,
        coverMeta,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/novels/:slug/media/cover", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await withMediaLock(slug, async () => {
      const media = await repo.readMediaManifest();
      if (media.cover) {
        await repo.deleteAssetFile(media.cover.file);
        delete media.cover;
        await repo.writeMediaManifest(media);
      }
    });
    return c.json({ ok: true });
  });

  app.post("/api/novels/:slug/media/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = MediaGenerateOrUploadSchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "插画参数校验失败", details: parsed.error.issues }, 400);
    }

    const [config, body, summaries, imgCfg] = await Promise.all([
      repo.readConfig(),
      repo.readChapterText(num),
      repo.readChapterSummaries(),
      settingsStore.getImageSettings(),
    ]);
    if (body === null) return c.json({ error: `第 ${num} 章不存在` }, 404);
    const chTitle = summaries.find((s) => s.chapterNumber === num)?.title ?? `第${num}章`;

    try {
      let data: Buffer;
      let mediaType: string;
      let ext: string;
      let usedPrompt: string | undefined;
      let usedModel: string | undefined;

      if (parsed.data.mode === "upload") {
        if (!parsed.data.dataUrl) {
          return c.json({ error: "缺少上传图片数据" }, 400);
        }
        const uploaded = parseUploadedDataUrl(parsed.data.dataUrl);
        data = uploaded.data;
        mediaType = uploaded.mediaType;
        ext = uploaded.ext;
        usedModel = "local-upload";
      } else {
        const prompt =
          parsed.data.prompt?.trim() ||
          buildDefaultScenePrompt({
            title: config.title,
            genre: config.genre,
            chapterTitle: chTitle,
            chapterBody: body,
            styleSuffix: imgCfg.settings.styleSuffix,
          });
        const generated = await generateImageAsset({
          baseURL: imgCfg.settings.baseURL,
          apiKey: settingsStore.resolveEnvValue(imgCfg.settings.apiKeyEnv),
          model: imgCfg.settings.model,
          prompt,
          size: parsed.data.size || imgCfg.settings.sceneSize,
          fetchImpl: options.imageFetcher,
        });
        data = generated.data;
        mediaType = generated.mediaType;
        ext = generated.ext;
        usedPrompt = generated.revisedPrompt ?? prompt;
        usedModel = imgCfg.settings.model;
      }

      const pad = String(num).padStart(3, "0");
      const fileName = `ch-${pad}.${ext}`;
      const createdAt = new Date().toISOString();
      const entry = {
        file: fileName,
        mediaType,
        prompt: usedPrompt,
        caption: parsed.data.caption?.trim() || `第${num}章 · ${chTitle}`,
        model: usedModel,
        createdAt,
      };
      await withMediaLock(slug, async () => {
        const latestMedia = await repo.readMediaManifest();
        const existing = latestMedia.chapterImages[String(num)];
        if (existing && existing.file !== fileName) {
          await repo.deleteAssetFile(existing.file);
        }
        await repo.writeAssetFile(fileName, data);
        latestMedia.chapterImages[String(num)] = entry;
        await repo.writeMediaManifest(latestMedia);
      });
      return c.json({
        ok: true,
        illustration: {
          url: `/api/novels/${slug}/assets/${encodeURIComponent(fileName)}?v=${encodeURIComponent(createdAt)}`,
          caption: entry.caption,
          prompt: entry.prompt,
          model: entry.model,
          createdAt,
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/novels/:slug/media/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await withMediaLock(slug, async () => {
      const media = await repo.readMediaManifest();
      const existing = media.chapterImages[String(num)];
      if (existing) {
        await repo.deleteAssetFile(existing.file);
        delete media.chapterImages[String(num)];
        await repo.writeMediaManifest(media);
      }
    });
    return c.json({ ok: true });
  });

  // 16. Export TXT / Markdown / EPUB 3 download
  app.get("/api/novels/:slug/export", async (c) => {
    const slug = c.req.param("slug");
    const rawFmt = c.req.query("format");
    const format = rawFmt === "md" ? "md" : rawFmt === "epub" ? "epub" : "txt";
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const config = await repo.readConfig();
    const filename = encodeURIComponent(`${config.title}.${format}`);

    if (format === "epub") {
      const epubBuf = await repo.exportEpub();
      return new Response(new Uint8Array(epubBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/epub+zip",
          "Content-Disposition": `attachment; filename="${config.slug}.epub"; filename*=UTF-8''${filename}`,
        },
      });
    }

    const content = await repo.exportManuscript(format);
    return new Response(content, {
      status: 200,
      headers: {
        "Content-Type":
          format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${config.slug}.${format}"; filename*=UTF-8''${filename}`,
      },
    });
  });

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
        timingSafeStringMatch(pairQuery.trim(), lanPairingToken)
          ? issueLanSessionCookie()
          : null;

      if (
        (candidate === distRoot || candidate.startsWith(distRoot + path.sep)) &&
        (await exists(candidate))
      ) {
        const stat = await fs.stat(candidate);
        if (stat.isFile()) {
          const buf = await fs.readFile(candidate);
          const headers: Record<string, string> = {
            "Content-Type": getContentType(candidate),
            "Cache-Control": resolveCacheControl(relPath),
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
