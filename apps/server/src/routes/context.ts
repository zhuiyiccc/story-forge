import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Context } from "hono";
import { z } from "zod";
import {
  FileSystemNovelRepository,
  type LLMGateway,
  type NovelConfig,
  type RunState,
} from "@story-forge/core";
import type { JobManager } from "../job-manager.js";
import type { GlobalSettingsStore } from "../settings-store.js";
import type { SpeechAudioCache } from "../tts-gen.js";
import type { UpdateCheckCache } from "../update-check.js";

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

export const SLUG_REGEX = /^[a-z0-9-]+$/;
export const SAFE_SERVED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export const ReadingProgressSchema = z.object({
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

export class InvalidSlugError extends Error {
  constructor(slug: string) {
    super(`Invalid novel slug: "${slug}"`);
    this.name = "InvalidSlugError";
  }
}

export function validateSlug(slug: string): string {
  if (!SLUG_REGEX.test(slug)) {
    throw new InvalidSlugError(slug);
  }
  return slug;
}

export function isLoopbackHostName(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
}

export function isLoopbackRemoteAddress(addr?: string): boolean {
  if (!addr) return true; // in-process Hono `app.request()` calls have no TCP socket
  const clean = addr.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1";
}

export function parseHostHeader(rawHost?: string): { hostname: string; port?: string } | null {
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

const VIRTUAL_IFACE_REGEX =
  /^(?:utun|tun|tap|ppp|ipsec|gif|stf|awdl|llw|anpi|bridge|docker|br-|veth|vboxnet|vmnet|tailscale|wg|zerotier|ham|wsl)/i;

function scoreLanCandidate(ifaceName: string, address: string): number {
  let score = 0;
  if (!VIRTUAL_IFACE_REGEX.test(ifaceName)) score += 100;
  if (/^(?:en\d+|eth\d+|wlan\d+|wi-?fi)$/i.test(ifaceName)) score += 30;
  if (address.startsWith("192.168.")) score += 40;
  else if (address.startsWith("10.")) score += 30;
  else if (/^172\.(?:1[6-9]|2\d|3[0-1])\./.test(address)) score += 25;
  else if (address.startsWith("198.18.") || address.startsWith("198.19.") || address.startsWith("169.254.")) {
    score -= 200;
  }
  return score;
}

let cachedLanIps: { expiresAt: number; ips: string[] } | null = null;

export function getLanIpv4Addresses(options?: { bypassCache?: boolean }): string[] {
  const now = Date.now();
  if (!options?.bypassCache && cachedLanIps && cachedLanIps.expiresAt > now) {
    return cachedLanIps.ips;
  }
  const nets = os.networkInterfaces();
  const candidates: Array<{ address: string; score: number }> = [];
  const seen = new Set<string>();
  for (const [ifaceName, list] of Object.entries(nets)) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal && !seen.has(net.address)) {
        seen.add(net.address);
        candidates.push({
          address: net.address,
          score: scoreLanCandidate(ifaceName, net.address),
        });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const ips = candidates.map((c) => c.address);
  cachedLanIps = { expiresAt: now + 5_000, ips };
  return ips;
}

export function getClientRemoteAddress(c: Context): string {
  const addr = (
    c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
  )?.incoming?.socket?.remoteAddress;
  return addr?.trim().toLowerCase() || "127.0.0.1";
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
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

export function timingSafeStringMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function getContentType(filePath: string): string {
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

export async function mapWithConcurrency<T, R>(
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

export function createKeyedAsyncMutex(): <T>(key: string, fn: () => Promise<T>) => Promise<T> {
  const locks = new Map<string, Promise<void>>();
  return async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => gate);
    locks.set(key, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(key) === chained) {
        locks.delete(key);
      }
    }
  };
}

export function mergeIncrementalUsage(
  latestUsage: RunState["usage"],
  beforeCallUsage: RunState["usage"],
  afterCallUsage: RunState["usage"],
): RunState["usage"] {
  return {
    totalPromptTokens:
      latestUsage.totalPromptTokens +
      Math.max(0, afterCallUsage.totalPromptTokens - beforeCallUsage.totalPromptTokens),
    totalCacheHitTokens:
      latestUsage.totalCacheHitTokens +
      Math.max(0, afterCallUsage.totalCacheHitTokens - beforeCallUsage.totalCacheHitTokens),
    totalCompletionTokens:
      latestUsage.totalCompletionTokens +
      Math.max(0, afterCallUsage.totalCompletionTokens - beforeCallUsage.totalCompletionTokens),
    estimatedCostUsd:
      latestUsage.estimatedCostUsd +
      Math.max(0, afterCallUsage.estimatedCostUsd - beforeCallUsage.estimatedCostUsd),
  };
}

export interface ServerRouteContext {
  options: ServerAppOptions;
  env: Record<string, string | undefined>;
  jobs: JobManager;
  makeGateway: (config: NovelConfig) => LLMGateway;
  appVersion: string;
  updateCacheRef: { current: UpdateCheckCache | null };
  settingsStore: GlobalSettingsStore;
  speechAudioCache: SpeechAudioCache;
  extendingSlugs: Set<string>;
  defaultNovelsRootDir: string;
  approvedHostPaths: Set<string>;
  getActiveNovelsRootDir: () => string;
  setActiveNovelsRootDir: (dir: string) => void;
  getLanSharingEnabled: () => boolean;
  setLanSharingEnabled: (enabled: boolean) => void;
  getLanPairingToken: () => string;
  getLanPairingCode: () => string;
  ensureFreshLanPairingCredentials: () => void;
  rotateLanPairingCredentials: (options?: { revokeSessions?: boolean }) => void;
  isLanPairingCredentialValid: (input: { token?: string; code?: string }) => boolean;
  issueLanSessionCookie: () => string;
  hasValidLanSession: (c: Context) => boolean;
  isLoopbackClient: (c: Context) => boolean;
  assertHostPathAllowed: (
    rawPath: string,
  ) => { ok: true; resolved: string } | { ok: false; status: 400 | 403; error: string };
  isNovelBusy: (slug: string) => boolean;
  withMediaLock: <T>(slug: string, fn: () => Promise<T>) => Promise<T>;
  withNovelLock: <T>(slug: string, fn: () => Promise<T>) => Promise<T>;
  withChatSessionLock: <T>(
    slug: string,
    sessionId: string,
    fn: () => Promise<T>,
  ) => Promise<T>;
  countNovelsInDir: (dir: string) => Promise<number>;
  readWebBuildMeta: () => Promise<{ buildId?: string; builtAt?: string }>;
  getRepo: (slug: string) => FileSystemNovelRepository;
  evictRepo: (slug?: string) => void;
  readReadingProgress: (slug: string) => Promise<ReadingProgressRecord | null>;
  writeReadingProgress: (
    slug: string,
    input: z.infer<typeof ReadingProgressSchema>,
  ) => Promise<ReadingProgressRecord>;
}
