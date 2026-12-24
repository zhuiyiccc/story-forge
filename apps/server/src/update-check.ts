export const APP_VERSION = "0.14.0";
export const GITHUB_OWNER = "zhuiyiccc";
export const GITHUB_REPO = "story-forge";

export interface ReleaseAsset {
  name: string;
  downloadUrl: string;
  size: number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt?: string;
  assets: ReleaseAsset[];
  checkedAt: string;
  error?: string;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, "");
}

/**
 * Compares two semantic version strings (e.g. "0.4.0" vs "0.4.1" or "v1.0.0-beta.1").
 * Returns > 0 if a > b, < 0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (input: string) => {
    const cleaned = normalizeVersion(input);
    const [corePart = "0.0.0", prePart] = cleaned.split("-", 2);
    const parts = corePart.split(".").map((n) => {
      const parsed = Number.parseInt(n, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
    return {
      major: parts[0] ?? 0,
      minor: parts[1] ?? 0,
      patch: parts[2] ?? 0,
      prerelease: prePart ?? "",
    };
  };

  const va = parse(a);
  const vb = parse(b);
  if (va.major !== vb.major) return va.major - vb.major;
  if (va.minor !== vb.minor) return va.minor - vb.minor;
  if (va.patch !== vb.patch) return va.patch - vb.patch;

  // Release beats prerelease on equal core version (e.g. 0.4.0 > 0.4.0-beta.1)
  if (!va.prerelease && vb.prerelease) return 1;
  if (va.prerelease && !vb.prerelease) return -1;
  return va.prerelease.localeCompare(vb.prerelease);
}

interface GithubReleaseApiPayload {
  tag_name?: string;
  html_url?: string;
  body?: string;
  published_at?: string;
  assets?: Array<{
    name?: string;
    browser_download_url?: string;
    size?: number;
  }>;
}

export interface UpdateCheckCache {
  result: UpdateCheckResult;
  expiresAt: number;
}

const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;

export async function checkGithubReleaseUpdate(options: {
  currentVersion?: string;
  owner?: string;
  repo?: string;
  fetchImpl?: typeof fetch;
  force?: boolean;
  cacheRef?: { current: UpdateCheckCache | null };
}): Promise<UpdateCheckResult> {
  const currentVersion = normalizeVersion(options.currentVersion ?? APP_VERSION);
  const owner = options.owner ?? GITHUB_OWNER;
  const repo = options.repo ?? GITHUB_REPO;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const fallbackReleaseUrl = `https://github.com/${owner}/${repo}/releases`;

  const now = Date.now();
  if (!options.force && options.cacheRef?.current && options.cacheRef.current.expiresAt > now) {
    return options.cacheRef.current.result;
  }

  const checkedAt = new Date().toISOString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetchImpl(
        `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": `Story-Forge/${currentVersion}`,
          },
          signal: controller.signal,
        },
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 404) {
      const result: UpdateCheckResult = {
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseUrl: fallbackReleaseUrl,
        releaseNotes: "",
        assets: [],
        checkedAt,
      };
      if (options.cacheRef) {
        options.cacheRef.current = { result, expiresAt: now + DEFAULT_CACHE_TTL_MS };
      }
      return result;
    }

    if (!response.ok) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseUrl: fallbackReleaseUrl,
        releaseNotes: "",
        assets: [],
        checkedAt,
        error: `GitHub Release 查询失败（HTTP ${response.status}）`,
      };
    }

    const payload = (await response.json()) as GithubReleaseApiPayload;
    const latestVersion = normalizeVersion(payload.tag_name ?? currentVersion);
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const assets: ReleaseAsset[] = (payload.assets ?? [])
      .filter((a) => Boolean(a.name && a.browser_download_url))
      .map((a) => ({
        name: a.name!,
        downloadUrl: a.browser_download_url!,
        size: typeof a.size === "number" ? a.size : 0,
      }));

    const result: UpdateCheckResult = {
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseUrl: payload.html_url || fallbackReleaseUrl,
      releaseNotes: (payload.body ?? "").trim(),
      publishedAt: payload.published_at,
      assets,
      checkedAt,
    };

    if (options.cacheRef) {
      options.cacheRef.current = { result, expiresAt: now + DEFAULT_CACHE_TTL_MS };
    }
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseUrl: fallbackReleaseUrl,
      releaseNotes: "",
      assets: [],
      checkedAt,
      error: `检查更新失败：${msg}`,
    };
  }
}
