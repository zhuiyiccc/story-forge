import { execFile, spawn } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Resolve the enclosing `*.app` bundle directory from a macOS executable path
 * (e.g. `/Applications/Story Forge.app/Contents/MacOS/Story Forge` -> `/Applications/Story Forge.app`).
 */
export function resolveMacAppBundlePath(execPath = process.execPath): string | null {
  let cur = path.resolve(execPath);
  for (let i = 0; i < 8; i++) {
    if (cur.endsWith(".app")) {
      return cur;
    }
    const parent = path.dirname(cur);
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
): Promise<string> {
  const validZip = await verifyZipHeader(zipPath);
  if (!validZip) {
    throw new Error("下载的更新包格式校验失败（非有效 ZIP 文件）");
  }

  mkdirSync(extractDir, { recursive: true });
  await execFileAsync("/usr/bin/ditto", ["-xk", zipPath, extractDir], {
    maxBuffer: 10 * 1024 * 1024,
  });

  const appPath = findExtractedAppBundle(extractDir);
  if (!appPath) {
    throw new Error("更新包解压后未找到有效的 .app 应用目录");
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
    '  /usr/bin/open -n "$TARGET_APP"',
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
