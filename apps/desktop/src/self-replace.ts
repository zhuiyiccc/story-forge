import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { lstat, open, readdir, readFile, readlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function isTrustedGithubReleaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "github.com" ||
      host === "api.github.com" ||
      host === "objects.githubusercontent.com" ||
      host === "release-assets.githubusercontent.com" ||
      host === "codeload.github.com" ||
      host.endsWith(".githubusercontent.com")
    );
  } catch {
    return false;
  }
}

/**
 * Safely extracts a clean filename from a download URL by decoding percent-encoding
 * BEFORE `path.basename`, preventing `%2F..%2F` path traversal attacks.
 */
export function resolveSafeDownloadFileName(downloadUrl: string, fallbackName: string): string {
  let candidate = "";
  try {
    const pathname = new URL(downloadUrl).pathname;
    let decoded = pathname;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      decoded = pathname;
    }
    const normalized = decoded.replace(/\\/g, "/");
    candidate = path.posix.basename(normalized);
  } catch {
    candidate = "";
  }
  const sanitized = candidate.replace(/[^A-Za-z0-9._ -]/g, "-").trim();
  if (!sanitized || sanitized === "." || sanitized === ".." || sanitized.startsWith(".")) {
    return fallbackName.replace(/[^A-Za-z0-9._ -]/g, "-");
  }
  return sanitized;
}

/**
 * Parses `electron-builder`'s `latest*.yml` (`latest-mac.yml`, `latest.yml`, `latest-linux.yml`)
 * manifest and extracts the expected SHA-512 digest (and optional byte size) for `targetAssetName`.
 */
export function parseReleaseYmlSha512(
  ymlContent: string,
  targetAssetName: string,
): { sha512: string; size?: number } | null {
  const cleanTarget = path.posix.basename(targetAssetName.trim()).toLowerCase();
  if (!cleanTarget) return null;

  const lines = ymlContent.replace(/\r\n/g, "\n").split("\n");
  interface EntryCandidate {
    url?: string;
    sha512?: string;
    size?: number;
  }
  const entries: EntryCandidate[] = [];
  let current: EntryCandidate | null = null;
  let topPath: string | undefined;
  let topSha512: string | undefined;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const listUrlMatch = rawLine.match(/^\s*-\s*url:\s*(.+)$/i);
    if (listUrlMatch?.[1]) {
      if (current) entries.push(current);
      current = { url: listUrlMatch[1].trim().replace(/^['"]|['"]$/g, "") };
      continue;
    }

    if (current && /^\s+/.test(rawLine)) {
      const shaMatch = trimmed.match(/^sha512:\s*(.+)$/i);
      if (shaMatch?.[1]) {
        current.sha512 = shaMatch[1].trim().replace(/^['"]|['"]$/g, "");
        continue;
      }
      const sizeMatch = trimmed.match(/^size:\s*(\d+)$/i);
      if (sizeMatch?.[1]) {
        current.size = Number.parseInt(sizeMatch[1], 10);
        continue;
      }
      const urlMatch = trimmed.match(/^url:\s*(.+)$/i);
      if (urlMatch?.[1]) {
        current.url = urlMatch[1].trim().replace(/^['"]|['"]$/g, "");
        continue;
      }
    } else if (current) {
      entries.push(current);
      current = null;
    }

    const topPathMatch = rawLine.match(/^path:\s*(.+)$/i);
    if (topPathMatch?.[1]) {
      topPath = topPathMatch[1].trim().replace(/^['"]|['"]$/g, "");
      continue;
    }
    const topShaMatch = rawLine.match(/^sha512:\s*(.+)$/i);
    if (topShaMatch?.[1]) {
      topSha512 = topShaMatch[1].trim().replace(/^['"]|['"]$/g, "");
    }
  }
  if (current) entries.push(current);

  const matchesTarget = (rawUrl?: string): boolean => {
    if (!rawUrl) return false;
    let decoded = rawUrl;
    try {
      decoded = decodeURIComponent(rawUrl);
    } catch {
      decoded = rawUrl;
    }
    return path.posix.basename(decoded.replace(/\\/g, "/")).toLowerCase() === cleanTarget;
  };

  for (const item of entries) {
    if (matchesTarget(item.url) && item.sha512) {
      return { sha512: item.sha512, ...(item.size !== undefined ? { size: item.size } : {}) };
    }
  }
  if (matchesTarget(topPath) && topSha512) {
    return { sha512: topSha512 };
  }
  return null;
}

export const parseLatestMacYmlSha512 = parseReleaseYmlSha512;

/**
 * Computes the streaming SHA-512 hash of `filePath` and compares it in constant time
 * against an expected base64 or hex SHA-512 string from `latest-mac.yml`.
 */
export async function verifyFileSha512(
  filePath: string,
  expectedSha512: string,
): Promise<boolean> {
  const expectedTrimmed = expectedSha512.trim();
  if (!expectedTrimmed) return false;

  const hash = crypto.createHash("sha512");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve());
    stream.on("error", (err) => reject(err));
  });
  const actualDigest = hash.digest();

  const isHex = /^[0-9a-fA-F]{128}$/.test(expectedTrimmed);
  const expectedBuf = isHex
    ? Buffer.from(expectedTrimmed, "hex")
    : Buffer.from(expectedTrimmed, "base64");

  if (expectedBuf.length !== actualDigest.length) return false;
  return crypto.timingSafeEqual(actualDigest, expectedBuf);
}

/**
 * Verifies that an extracted `.app` bundle resides inside `extractRoot`, contains no symlinks
 * escaping the `.app` bundle boundary itself, and (if `expectedBundleId` is provided) matches
 * `CFBundleIdentifier` in `Contents/Info.plist`.
 */
export async function assertSafeExtractedMacBundle(
  appPath: string,
  extractRoot: string,
  expectedBundleId?: string,
): Promise<void> {
  const resolvedExtractRoot = path.resolve(extractRoot);
  const resolvedAppRoot = path.resolve(appPath);
  if (
    resolvedAppRoot !== resolvedExtractRoot &&
    !resolvedAppRoot.startsWith(resolvedExtractRoot + path.sep)
  ) {
    throw new Error(`解压出的应用路径超出暂存目录边界：${appPath}`);
  }

  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir);
    for (const name of entries) {
      const fullPath = path.join(dir, name);
      const st = await lstat(fullPath);
      if (st.isSymbolicLink()) {
        const linkTarget = await readlink(fullPath);
        const resolvedTarget = path.resolve(path.dirname(fullPath), linkTarget);
        if (
          resolvedTarget !== resolvedAppRoot &&
          !resolvedTarget.startsWith(resolvedAppRoot + path.sep)
        ) {
          throw new Error(`更新包包含指向应用包 (.app) 外部的非法符号链接：${name} -> ${linkTarget}`);
        }
      } else if (st.isDirectory()) {
        await walk(fullPath);
      }
    }
  };

  await walk(resolvedAppRoot);

  if (expectedBundleId) {
    const plistPath = path.join(appPath, "Contents", "Info.plist");
    const plistRaw = await readFile(plistPath, "utf8");
    const idMatch = plistRaw.match(
      /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>\s*([^<\s]+)\s*<\/string>/i,
    );
    if (!idMatch?.[1] || idMatch[1].trim() !== expectedBundleId) {
      throw new Error(
        `更新包应用标识校验失败（期望 ${expectedBundleId}，实际 ${idMatch?.[1] ?? "缺失"}）`,
      );
    }
  }
}

/**
 * Resolve the enclosing `*.app` bundle directory from a macOS executable path
 * (e.g. `/Applications/Story Forge.app/Contents/MacOS/Story Forge` -> `/Applications/Story Forge.app`).
 */
export function resolveMacAppBundlePath(execPath = process.execPath): string | null {
  const pathMod = execPath.startsWith("/") ? path.posix : path;
  let cur = pathMod.resolve(execPath);
  for (let i = 0; i < 8; i++) {
    if (cur.endsWith(".app")) {
      return cur;
    }
    const parent = pathMod.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/**
 * Determine whether the running macOS `.app` bundle can be safely replaced in place.
 * Rejects read-only DMG mounts (`/Volumes/...`), Gatekeeper AppTranslocation paths,
 * unpackaged dev runs, and directories without write permission.
 */
export function canSelfReplaceMacBundle(options: {
  bundlePath: string | null;
  isPackaged: boolean;
  platform?: NodeJS.Platform;
}): boolean {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin" || !options.isPackaged) return false;
  const bundlePath = options.bundlePath;
  if (!bundlePath || !bundlePath.endsWith(".app")) return false;

  // Never attempt to overwrite a read-only mounted DMG or translocated temporary path
  if (bundlePath.startsWith("/Volumes/") || bundlePath.includes("/AppTranslocation/")) {
    return false;
  }

  try {
    if (!existsSync(bundlePath)) return false;
    accessSync(path.dirname(bundlePath), fsConstants.W_OK);
    accessSync(bundlePath, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Verify a downloaded file starts with the ZIP local file header (`PK\x03\x04`).
 */
export async function verifyZipHeader(filePath: string): Promise<boolean> {
  const fh = await open(filePath, "r");
  try {
    const header = Buffer.alloc(4);
    const { bytesRead } = await fh.read(header, 0, 4, 0);
    return (
      bytesRead === 4 &&
      header[0] === 0x50 &&
      header[1] === 0x4b &&
      header[2] === 0x03 &&
      header[3] === 0x04
    );
  } finally {
    await fh.close();
  }
}

/**
 * Locate the extracted `*.app` bundle (verifying `Contents/Info.plist` and `Contents/MacOS` exist).
 */
export function findExtractedAppBundle(extractDir: string): string | null {
  if (!existsSync(extractDir)) return null;

  const isValidApp = (candidate: string): boolean =>
    candidate.endsWith(".app") &&
    existsSync(path.join(candidate, "Contents", "Info.plist")) &&
    existsSync(path.join(candidate, "Contents", "MacOS"));

  const entries = readdirSync(extractDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(extractDir, entry.name);
    if (isValidApp(full)) return full;
  }

  // Check one directory level deeper in case zip has a wrapper folder
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "__MACOSX") continue;
    const subDir = path.join(extractDir, entry.name);
    const subEntries = readdirSync(subDir, { withFileTypes: true });
    for (const sub of subEntries) {
      if (!sub.isDirectory()) continue;
      const full = path.join(subDir, sub.name);
      if (isValidApp(full)) return full;
    }
  }

  return null;
}

/**
 * Extract a macOS release `.zip` via Apple's native `ditto` (preserving symlinks,
 * frameworks, and executable bits), verify the app bundle, and clear quarantine xattrs.
 */
export async function extractMacZipAndStripQuarantine(
  zipPath: string,
  extractDir: string,
  options?: {
    expectedSha512?: string;
    expectedBundleId?: string;
    requireValidCodesign?: boolean;
  },
): Promise<string> {
  const validZip = await verifyZipHeader(zipPath);
  if (!validZip) {
    throw new Error("下载的更新包格式校验失败（非有效 ZIP 文件）");
  }

  if (options?.expectedSha512) {
    const hashOk = await verifyFileSha512(zipPath, options.expectedSha512);
    if (!hashOk) {
      throw new Error("下载的更新包 SHA-512 完整性校验不匹配，已拒绝安装更新");
    }
  }

  mkdirSync(extractDir, { recursive: true });
  await execFileAsync("/usr/bin/ditto", ["-xk", zipPath, extractDir], {
    maxBuffer: 10 * 1024 * 1024,
  });

  const appPath = findExtractedAppBundle(extractDir);
  if (!appPath) {
    throw new Error("更新包解压后未找到有效的 .app 应用目录");
  }

  await assertSafeExtractedMacBundle(appPath, extractDir, options?.expectedBundleId);

  const requireCodesign =
    Boolean(options?.requireValidCodesign) || process.env.STORY_FORGE_SIGNED_MAC === "1";
  const hasEmbeddedSignature = existsSync(path.join(appPath, "Contents", "_CodeSignature"));
  if (process.platform === "darwin" && (requireCodesign || hasEmbeddedSignature)) {
    try {
      await execFileAsync("/usr/bin/codesign", ["--verify", "--deep", "--strict", appPath]);
    } catch {
      throw new Error("更新包代码签名完整性校验失败（二进制或资源可能被篡改），已拒绝安装更新");
    }
  }

  // Strip any quarantine attributes ahead of swap so relaunched app opens cleanly
  try {
    await execFileAsync("/usr/bin/xattr", ["-cr", appPath]);
  } catch {
    // Best-effort only
  }

  return appPath;
}

/**
 * Build the detached POSIX shell script that waits for the old Electron process to quit,
 * atomically swaps the `.app` bundle (with `.sf-backup` rollback on any failure),
 * clears quarantine xattrs, cleans up staging files, and relaunches the updated app.
 *
 * All paths are passed via positional parameters ($1..$5) to prevent shell escaping bugs.
 */
export function buildMacSelfReplaceScript(): string {
  return [
    "#!/bin/sh",
    "set -u",
    'export PATH="/usr/bin:/bin:/usr/sbin:/sbin"',
    'OLD_PID="$1"',
    'TARGET_APP="$2"',
    'NEW_APP="$3"',
    'STAGING_DIR="$4"',
    'LOG_FILE="$5"',
    'BACKUP_APP="${TARGET_APP}.sf-backup"',
    "",
    'mkdir -p "$(dirname "$LOG_FILE")"',
    'exec >> "$LOG_FILE" 2>&1',
    'echo "[$(date)] Starting Story Forge self-replace update (pid=$OLD_PID)"',
    'echo "Target: $TARGET_APP"',
    'echo "Source: $NEW_APP"',
    "",
    "# 1. Wait up to 30 seconds for the previous process to exit cleanly",
    "i=0",
    'while [ "$OLD_PID" != "0" ] && kill -0 "$OLD_PID" 2>/dev/null; do',
    "  i=$((i + 1))",
    '  if [ "$i" -ge 60 ]; then',
    '    echo "Timed out waiting for process $OLD_PID to exit; aborting."',
    "    exit 1",
    "  fi",
    "  sleep 0.5",
    "done",
    "",
    "# Brief settle delay for macOS file handles",
    "sleep 0.3",
    "",
    'if [ ! -d "$NEW_APP" ] || [ ! -f "$NEW_APP/Contents/Info.plist" ]; then',
    '  echo "Prepared app bundle missing or invalid: $NEW_APP"',
    "  exit 1",
    "fi",
    "",
    "# 2. Move existing bundle aside as rollback backup",
    'rm -rf "$BACKUP_APP"',
    'if [ -d "$TARGET_APP" ]; then',
    '  if ! mv "$TARGET_APP" "$BACKUP_APP"; then',
    '    echo "Failed to move existing app to backup: $BACKUP_APP"',
    "    exit 1",
    "  fi",
    "fi",
    "",
    "# 3. Move new bundle into place (O(1) rename on same volume; fallback to ditto across volumes)",
    'if ! mv "$NEW_APP" "$TARGET_APP" 2>/dev/null; then',
    '  if ! /usr/bin/ditto "$NEW_APP" "$TARGET_APP"; then',
    '    echo "Failed to place new app; rolling back backup."',
    '    rm -rf "$TARGET_APP"',
    '    [ -d "$BACKUP_APP" ] && mv "$BACKUP_APP" "$TARGET_APP"',
    "    exit 1",
    "  fi",
    "fi",
    "",
    "# 4. Strip quarantine xattr & verify bundle integrity",
    '/usr/bin/xattr -cr "$TARGET_APP" 2>/dev/null || true',
    'if [ ! -f "$TARGET_APP/Contents/Info.plist" ] || [ ! -d "$TARGET_APP/Contents/MacOS" ]; then',
    '  echo "Installed app failed integrity check; rolling back backup."',
    '  rm -rf "$TARGET_APP"',
    '  [ -d "$BACKUP_APP" ] && mv "$BACKUP_APP" "$TARGET_APP"',
    "  exit 1",
    "fi",
    "",
    "# 5. Clean up backup & staging directory, then relaunch",
    'rm -rf "$BACKUP_APP" "$STAGING_DIR"',
    'echo "[$(date)] Self-replace update succeeded."',
    'if [ "${SF_SKIP_RELAUNCH:-0}" != "1" ]; then',
    '  /usr/bin/open "$TARGET_APP"',
    "fi",
    "",
  ].join("\n");
}

/**
 * Write and launch the detached macOS self-replace helper script.
 * Caller should quit Electron immediately after calling this.
 */
export function launchMacSelfReplaceHelper(options: {
  pid: number;
  targetAppPath: string;
  newAppPath: string;
  stagingDir: string;
  logFile: string;
}): string {
  const scriptPath = path.join(options.stagingDir, "apply-update.sh");
  writeFileSync(scriptPath, buildMacSelfReplaceScript(), "utf8");
  chmodSync(scriptPath, 0o755);

  const child = spawn(
    "/bin/sh",
    [
      scriptPath,
      String(options.pid),
      options.targetAppPath,
      options.newAppPath,
      options.stagingDir,
      options.logFile,
    ],
    {
      detached: true,
      stdio: "ignore",
    },
  );
  child.unref();
  return scriptPath;
}
