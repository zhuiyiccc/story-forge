import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import electronUpdater, { type ProgressInfo, type UpdateInfo } from "electron-updater";
import {
  GITHUB_OWNER,
  GITHUB_REPO,
  checkGithubReleaseUpdate,
  compareSemver,
  normalizeVersion,
  type ReleaseAsset,
} from "@story-forge/server/app";
import {
  canSelfReplaceMacBundle,
  extractMacZipAndStripQuarantine,
  isSafeExternalHttpUrl,
  isTrustedGithubReleaseUrl,
  launchMacSelfReplaceHelper,
  parseLatestMacYmlSha512,
  resolveMacAppBundlePath,
  resolveSafeDownloadFileName,
} from "./self-replace.js";

const { autoUpdater } = electronUpdater;

export type DesktopUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "up_to_date"
  | "error";

export type DesktopUpdateMode = "native" | "self_replace" | "installer";

export interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  mode: DesktopUpdateMode;
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  releaseUrl: string;
  downloadUrl?: string;
  downloadedFilePath?: string;
  detail?: string;
  autoInstallOnReady?: boolean;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  checkedAt?: string;
  error?: string;
}

const DEFAULT_RELEASE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const EXPECTED_MAC_BUNDLE_ID = "ai.storyforge.desktop";
const SAFE_INSTALLER_EXTS = new Set([".dmg", ".zip", ".exe", ".appimage", ".deb"]);

async function openExternalSafely(rawUrl: string): Promise<void> {
  const target = isSafeExternalHttpUrl(rawUrl) ? rawUrl : DEFAULT_RELEASE_URL;
  await shell.openExternal(target);
}

function extractReleaseNotesText(notes: UpdateInfo["releaseNotes"]): string {
  if (!notes) return "";
  if (typeof notes === "string") return notes.replace(/<[^>]+>/g, "").trim();
  if (Array.isArray(notes)) {
    return notes
      .map((item) =>
        typeof item === "string" ? item : `${item.version ?? ""}: ${item.note ?? ""}`,
      )
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
  }
  return "";
}

export function pickInstallerAsset(
  assets: ReleaseAsset[],
  platform: NodeJS.Platform,
  arch: string,
  options: { isPortableWin?: boolean; preferZip?: boolean } = {},
): ReleaseAsset | undefined {
  const lower = assets.map((a) => ({ asset: a, name: a.name.toLowerCase() }));

  if (platform === "darwin") {
    if (options.preferZip) {
      const exactZip = lower.find((x) => x.name.includes(`-${arch}`) && x.name.endsWith(".zip"));
      if (exactZip) return exactZip.asset;
      const anyZip = lower.find((x) => x.name.endsWith(".zip"));
      if (anyZip) return anyZip.asset;
    }
    const exactDmg = lower.find((x) => x.name.includes(`-${arch}`) && x.name.endsWith(".dmg"));
    if (exactDmg) return exactDmg.asset;
    const exactZip = lower.find((x) => x.name.includes(`-${arch}`) && x.name.endsWith(".zip"));
    if (exactZip) return exactZip.asset;
    return lower.find((x) => x.name.endsWith(".dmg"))?.asset;
  }

  if (platform === "win32") {
    if (options.isPortableWin) {
      const portable = lower.find((x) => x.name.includes("portable") && x.name.endsWith(".exe"));
      if (portable) return portable.asset;
    }
    const setup = lower.find((x) => x.name.includes("setup") && x.name.endsWith(".exe"));
    if (setup) return setup.asset;
    return lower.find((x) => x.name.endsWith(".exe"))?.asset;
  }

  if (platform === "linux") {
    return (
      lower.find((x) => x.name.endsWith(".appimage"))?.asset ??
      lower.find((x) => x.name.endsWith(".deb"))?.asset
    );
  }

  return undefined;
}

function canUseNativeAutoUpdater(): boolean {
  if (!app.isPackaged) return false;
  const appUpdateYml = path.join(process.resourcesPath, "app-update.yml");
  if (!existsSync(appUpdateYml)) return false;

  if (process.platform === "win32") {
    return !process.env.PORTABLE_EXECUTABLE_DIR;
  }
  if (process.platform === "linux") {
    return Boolean(process.env.APPIMAGE);
  }
  // Unsigned macOS builds fail Squirrel.Mac signature validation; allow opt-in when commercially signed.
  if (process.platform === "darwin") {
    return process.env.STORY_FORGE_SIGNED_MAC === "1";
  }
  return false;
}

export class DesktopUpdater {
  private state: DesktopUpdateState;
  private nativeEnabled: boolean;
  private macAppBundlePath: string | null;
  private macSelfReplaceEligible: boolean;
  private preparedMacAppPath: string | null = null;
  private preparedStagingDir: string | null = null;
  private latestMacYmlUrl: string | null = null;
  private matchedAssetName: string | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private ipcRegistered = false;
  private activeInteractiveCheck = false;

  constructor(private readonly getMainWindow: () => BrowserWindow | null) {
    this.nativeEnabled = canUseNativeAutoUpdater();
    this.macAppBundlePath = process.platform === "darwin" ? resolveMacAppBundlePath() : null;
    this.macSelfReplaceEligible =
      !this.nativeEnabled &&
      canSelfReplaceMacBundle({
        bundlePath: this.macAppBundlePath,
        isPackaged: app.isPackaged,
      });

    const initialMode: DesktopUpdateMode = this.nativeEnabled
      ? "native"
      : this.macSelfReplaceEligible
        ? "self_replace"
        : "installer";

    this.state = {
      status: "idle",
      mode: initialMode,
      currentVersion: normalizeVersion(app.getVersion()),
      releaseUrl: DEFAULT_RELEASE_URL,
      autoInstallOnReady: false,
    };

    if (this.nativeEnabled) {
      this.wireNativeEvents();
    }
  }

  getState(): DesktopUpdateState {
    return { ...this.state };
  }

  registerIpc(): void {
    if (this.ipcRegistered) return;
    this.ipcRegistered = true;

    ipcMain.handle("sf:updater:get-state", () => this.getState());
    ipcMain.handle("sf:updater:check", () => this.checkForUpdates({ interactive: false }));
    ipcMain.handle("sf:updater:download", () => this.downloadUpdate({ autoInstall: true }));
    ipcMain.handle("sf:updater:install", () => this.installUpdate());
    ipcMain.handle("sf:updater:set-auto-install", (_event, enabled: boolean) => {
      const nextVal = Boolean(enabled);
      this.setState({ autoInstallOnReady: nextVal });
      if (nextVal && this.state.status === "downloaded" && this.state.mode !== "installer") {
        void this.installUpdate();
      }
      return this.getState();
    });
    ipcMain.handle("sf:updater:open-release", async () => {
      await openExternalSafely(this.state.releaseUrl || DEFAULT_RELEASE_URL);
      return true;
    });
  }

  startBackgroundSchedule(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.periodicTimer) clearInterval(this.periodicTimer);

    this.startupTimer = setTimeout(() => {
      void this.checkForUpdates({ interactive: false });
    }, 6000);

    this.periodicTimer = setInterval(() => {
      void this.checkForUpdates({ interactive: false });
    }, CHECK_INTERVAL_MS);
  }

  dispose(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  private setState(patch: Partial<DesktopUpdateState>): void {
    this.state = { ...this.state, ...patch };
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send("sf:updater:state", this.getState());
    }
  }

  private wireNativeEvents(): void {
    // Auto-download in background so users only need a single "Restart to Update" click
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on("checking-for-update", () => {
      this.setState({ status: "checking", detail: undefined, error: undefined });
    });

    autoUpdater.on("update-available", (info: UpdateInfo) => {
      const latestVersion = normalizeVersion(info.version);
      this.setState({
        status: "downloading",
        mode: "native",
        latestVersion,
        percent: 0,
        detail: "正在后台下载更新包…",
        releaseNotes: extractReleaseNotesText(info.releaseNotes),
        releaseUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/v${latestVersion}`,
        checkedAt: new Date().toISOString(),
        error: undefined,
      });
      if (this.activeInteractiveCheck) {
        this.activeInteractiveCheck = false;
        this.focusMainWindow();
      }
    });

    autoUpdater.on("update-not-available", (info: UpdateInfo) => {
      const latestVersion = normalizeVersion(info.version ?? this.state.currentVersion);
      this.setState({
        status: "up_to_date",
        latestVersion,
        detail: undefined,
        checkedAt: new Date().toISOString(),
        error: undefined,
      });
      if (this.activeInteractiveCheck) {
        this.activeInteractiveCheck = false;
        void dialog.showMessageBox({
          type: "info",
          title: "已是最新版本",
          message: `Story Forge 墨工坊 v${this.state.currentVersion} 已是最新版本。`,
        });
      }
    });

    autoUpdater.on("download-progress", (progress: ProgressInfo) => {
      this.setState({
        status: "downloading",
        percent: Math.round(progress.percent),
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
        detail: undefined,
        error: undefined,
      });
    });

    autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
      this.setState({
        status: "downloaded",
        latestVersion: normalizeVersion(info.version),
        percent: 100,
        detail: undefined,
        error: undefined,
      });
      if (this.state.autoInstallOnReady) {
        void this.installUpdate();
      }
    });

    autoUpdater.on("error", (err: Error) => {
      console.error("[Story Forge Updater] Native autoUpdater error:", err);
      this.setState({
        status: "error",
        detail: undefined,
        error: err?.message ?? "检查更新失败",
        checkedAt: new Date().toISOString(),
      });
      if (this.activeInteractiveCheck) {
        this.activeInteractiveCheck = false;
        void dialog.showMessageBox({
          type: "warning",
          title: "检查更新失败",
          message: "自动更新通道暂时不可用，已切换为浏览器发布页查看。",
          detail: err?.message ?? String(err),
        });
      }
    });
  }

  private focusMainWindow(): void {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  }

  async checkForUpdates(options: { interactive?: boolean } = {}): Promise<DesktopUpdateState> {
    if (this.state.status === "downloading" || this.state.status === "checking") {
      return this.getState();
    }

    // If an update is already prepared and ready to install, just surface it!
    if (
      this.state.status === "downloaded" &&
      this.state.mode === "self_replace" &&
      this.preparedMacAppPath &&
      existsSync(this.preparedMacAppPath)
    ) {
      if (options.interactive) {
        this.focusMainWindow();
      }
      return this.getState();
    }

    const interactive = Boolean(options.interactive);
    this.activeInteractiveCheck = interactive;
    this.setState({ status: "checking", detail: undefined, error: undefined });

    if (this.nativeEnabled) {
      try {
        await autoUpdater.checkForUpdates();
        return this.getState();
      } catch (err) {
        console.warn(
          "[Story Forge Updater] Native check failed, falling back to GitHub Releases API:",
          err,
        );
        this.nativeEnabled = false;
        this.setState({ mode: this.macSelfReplaceEligible ? "self_replace" : "installer" });
      }
    }

    // GitHub Releases API check (used by macOS self_replace, portable Windows, and dev mode)
    const remote = await checkGithubReleaseUpdate({
      currentVersion: this.state.currentVersion,
      force: true,
    });

    if (remote.error) {
      this.setState({
        status: "error",
        mode: this.macSelfReplaceEligible ? "self_replace" : "installer",
        checkedAt: remote.checkedAt,
        releaseUrl: remote.releaseUrl,
        error: remote.error,
      });
      if (interactive) {
        this.activeInteractiveCheck = false;
        void dialog.showMessageBox({
          type: "warning",
          title: "检查更新失败",
          message: "无法连接到 GitHub Releases，请检查网络后重试。",
          detail: remote.error,
        });
      }
      return this.getState();
    }

    const hasUpdate = compareSemver(remote.latestVersion, this.state.currentVersion) > 0;
    const matchedAsset = pickInstallerAsset(remote.assets, process.platform, process.arch, {
      isPortableWin: Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
      preferZip: this.macSelfReplaceEligible,
    });
    const latestMacYmlAsset = remote.assets.find(
      (a) => a.name.toLowerCase() === "latest-mac.yml",
    );
    this.latestMacYmlUrl = latestMacYmlAsset?.downloadUrl ?? null;
    this.matchedAssetName = matchedAsset?.name ?? null;

    const canSelfReplaceThisRelease =
      this.macSelfReplaceEligible &&
      Boolean(matchedAsset?.name.toLowerCase().endsWith(".zip")) &&
      Boolean(this.latestMacYmlUrl);
    const resolvedMode: DesktopUpdateMode = canSelfReplaceThisRelease ? "self_replace" : "installer";

    if (hasUpdate) {
      this.setState({
        status: "available",
        mode: resolvedMode,
        latestVersion: remote.latestVersion,
        releaseNotes: remote.releaseNotes,
        releaseUrl: remote.releaseUrl,
        downloadUrl: matchedAsset?.downloadUrl,
        detail: undefined,
        checkedAt: remote.checkedAt,
        error: undefined,
      });
      if (interactive) {
        this.activeInteractiveCheck = false;
        this.focusMainWindow();
      }

      // On macOS self-replace mode, automatically download & stage the update in the background!
      // Users won't need to click "download installer" — just one click to restart & apply.
      if (resolvedMode === "self_replace" && matchedAsset?.downloadUrl) {
        void this.downloadUpdate({ autoInstall: false });
      }
    } else {
      this.setState({
        status: "up_to_date",
        mode: resolvedMode,
        latestVersion: remote.latestVersion,
        releaseUrl: remote.releaseUrl,
        detail: undefined,
        checkedAt: remote.checkedAt,
        error: undefined,
      });
      if (interactive) {
        this.activeInteractiveCheck = false;
        void dialog.showMessageBox({
          type: "info",
          title: "已是最新版本",
          message: `Story Forge 墨工坊 v${this.state.currentVersion} 已是最新版本。`,
        });
      }
    }

    return this.getState();
  }

  private async streamDownloadFile(
    downloadUrl: string,
    targetPath: string,
    maxProgressPct: number,
  ): Promise<{ transferred: number; total: number }> {
    const res = await fetch(downloadUrl, {
      headers: { "User-Agent": `Story-Forge/${this.state.currentVersion}` },
    });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status}`);
    }

    const total = Number.parseInt(res.headers.get("content-length") ?? "0", 10) || 0;
    let transferred = 0;
    let lastEmitAt = 0;
    const startTime = Date.now();
    const webReader = res.body.getReader();

    const updateProgress = (doneBytes: number, totalBytes: number, bps: number) => {
      const pct =
        totalBytes > 0
          ? Math.min(maxProgressPct, Math.round((doneBytes / totalBytes) * maxProgressPct))
          : undefined;
      this.setState({
        status: "downloading",
        percent: pct,
        transferred: doneBytes,
        total: totalBytes,
        bytesPerSecond: bps,
      });
    };

    const nodeStream = new Readable({
      async read() {
        try {
          const { done, value } = await webReader.read();
          if (done) {
            this.push(null);
            return;
          }
          transferred += value.byteLength;
          const now = Date.now();
          if (now - lastEmitAt >= 200) {
            lastEmitAt = now;
            const elapsedSec = Math.max(0.1, (now - startTime) / 1000);
            updateProgress(transferred, total, Math.round(transferred / elapsedSec));
          }
          this.push(Buffer.from(value));
        } catch (readErr) {
          this.destroy(readErr instanceof Error ? readErr : new Error(String(readErr)));
        }
      },
    });

    await pipeline(nodeStream, createWriteStream(targetPath));
    return { transferred, total: total || transferred };
  }

  async downloadUpdate(options: { autoInstall?: boolean } = {}): Promise<DesktopUpdateState> {
    if (options.autoInstall) {
      this.setState({ autoInstallOnReady: true });
    }

    if (this.state.status === "downloading") {
      return this.getState();
    }
    if (this.state.status === "downloaded") {
      if (this.state.autoInstallOnReady && this.state.mode !== "installer") {
        await this.installUpdate();
      }
      return this.getState();
    }

    if (this.state.mode === "native" && this.nativeEnabled) {
      this.setState({ status: "downloading", percent: 0, detail: undefined, error: undefined });
      try {
        await autoUpdater.downloadUpdate();
        return this.getState();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setState({ status: "error", detail: undefined, error: `下载更新失败：${msg}` });
        return this.getState();
      }
    }

    const downloadUrl = this.state.downloadUrl;
    if (!downloadUrl) {
      await openExternalSafely(this.state.releaseUrl || DEFAULT_RELEASE_URL);
      return this.getState();
    }
    if (!isTrustedGithubReleaseUrl(downloadUrl)) {
      this.setState({
        status: "error",
        detail: undefined,
        error: "拒绝从非授信域名下载更新包，请前往官方 GitHub Releases 页面查看。",
      });
      return this.getState();
    }

    // Mode 1: macOS Self-Replace In-App Update (verify latest-mac.yml SHA-512 -> download .zip -> verify hash -> ditto extract -> xattr -cr)
    if (this.state.mode === "self_replace" && this.macAppBundlePath) {
      const updatesRoot = path.join(app.getPath("userData"), "updates");
      const versionTag = `v${this.state.latestVersion ?? "latest"}`;
      const stagingDir = path.join(updatesRoot, `${versionTag}-${Date.now()}`);
      const zipPath = path.join(stagingDir, "update.zip");
      const extractDir = path.join(stagingDir, "extracted");

      this.setState({
        status: "downloading",
        percent: 0,
        transferred: 0,
        total: 0,
        detail: "正在校验发布清单并后台下载更新包…",
        error: undefined,
      });

      try {
        if (!this.latestMacYmlUrl || !isTrustedGithubReleaseUrl(this.latestMacYmlUrl)) {
          throw new Error("未找到官方 latest-mac.yml 完整性签名清单");
        }
        const ymlRes = await fetch(this.latestMacYmlUrl, {
          headers: { "User-Agent": `Story-Forge/${this.state.currentVersion}` },
        });
        if (!ymlRes.ok) {
          throw new Error(`获取 latest-mac.yml 校验清单失败（HTTP ${ymlRes.status}）`);
        }
        const ymlText = await ymlRes.text();
        const assetFileName =
          this.matchedAssetName ||
          resolveSafeDownloadFileName(downloadUrl, "Story-Forge-mac.zip");
        const expectedDigest = parseLatestMacYmlSha512(ymlText, assetFileName);
        if (!expectedDigest?.sha512) {
          throw new Error(`latest-mac.yml 中未找到 ${assetFileName} 的 SHA-512 校验值`);
        }

        // Remove stale staging directories from older attempts
        if (existsSync(updatesRoot)) {
          rmSync(updatesRoot, { recursive: true, force: true });
        }
        mkdirSync(stagingDir, { recursive: true });

        const { transferred, total } = await this.streamDownloadFile(downloadUrl, zipPath, 92);
        if (expectedDigest.size && transferred !== expectedDigest.size) {
          throw new Error(
            `更新包字节大小不匹配（期望 ${expectedDigest.size}，实际 ${transferred}）`,
          );
        }

        this.setState({
          status: "downloading",
          percent: 95,
          transferred,
          total,
          bytesPerSecond: undefined,
          detail: "正在执行 SHA-512 完整性校验并解压新版应用…",
          error: undefined,
        });

        const extractedAppPath = await extractMacZipAndStripQuarantine(zipPath, extractDir, {
          expectedSha512: expectedDigest.sha512,
          expectedBundleId: EXPECTED_MAC_BUNDLE_ID,
        });

        // Remove the downloaded zip now that the extracted .app is verified
        rmSync(zipPath, { force: true });

        this.preparedMacAppPath = extractedAppPath;
        this.preparedStagingDir = stagingDir;

        this.setState({
          status: "downloaded",
          percent: 100,
          transferred,
          total,
          bytesPerSecond: undefined,
          downloadedFilePath: extractedAppPath,
          detail: undefined,
          error: undefined,
        });

        if (this.state.autoInstallOnReady) {
          await this.installUpdate();
        }
        return this.getState();
      } catch (err) {
        rmSync(stagingDir, { recursive: true, force: true });
        this.preparedMacAppPath = null;
        this.preparedStagingDir = null;
        const msg = err instanceof Error ? err.message : String(err);
        this.setState({
          status: "error",
          detail: undefined,
          autoInstallOnReady: false,
          error: `准备自动更新失败（${msg}），可重试或前往发布页下载`,
        });
        return this.getState();
      }
    }

    // Mode 2: Fallback direct installer download (read-only DMG mount / portable .exe / dev mode)
    this.setState({
      status: "downloading",
      percent: 0,
      transferred: 0,
      total: 0,
      detail: undefined,
      error: undefined,
    });
    try {
      const downloadsDir = path.resolve(app.getPath("downloads"));
      mkdirSync(downloadsDir, { recursive: true });
      const safeFileName = resolveSafeDownloadFileName(
        downloadUrl,
        `Story-Forge-${this.state.latestVersion ?? "latest"}.dmg`,
      );
      const ext = path.extname(safeFileName).toLowerCase();
      if (!SAFE_INSTALLER_EXTS.has(ext)) {
        throw new Error(`不支持的安装包扩展名 "${ext || "无"}"`);
      }
      const targetPath = path.resolve(downloadsDir, safeFileName);
      if (!targetPath.startsWith(downloadsDir + path.sep)) {
        throw new Error("安装包目标保存路径非法");
      }

      const { transferred, total } = await this.streamDownloadFile(downloadUrl, targetPath, 99);

      if (process.platform === "darwin") {
        try {
          execFileSync("xattr", ["-cr", targetPath], { stdio: "ignore" });
        } catch {
          // Best-effort only
        }
      }

      this.setState({
        status: "downloaded",
        percent: 100,
        transferred,
        total,
        bytesPerSecond: undefined,
        downloadedFilePath: targetPath,
        detail: undefined,
        error: undefined,
      });
      return this.getState();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({
        status: "error",
        detail: undefined,
        error: `下载安装包失败（${msg}），可点击前往发布页手动下载`,
      });
      return this.getState();
    }
  }

  async installUpdate(): Promise<boolean> {
    if (this.state.mode === "native" && this.nativeEnabled) {
      autoUpdater.quitAndInstall(false, true);
      return true;
    }

    if (
      this.state.mode === "self_replace" &&
      this.macAppBundlePath &&
      this.preparedMacAppPath &&
      this.preparedStagingDir &&
      existsSync(this.preparedMacAppPath)
    ) {
      try {
        const logFile = path.join(app.getPath("userData"), "last-update.log");
        this.setState({ detail: "正在关闭旧版本并替换重启…" });
        launchMacSelfReplaceHelper({
          pid: process.pid,
          targetAppPath: this.macAppBundlePath,
          newAppPath: this.preparedMacAppPath,
          stagingDir: this.preparedStagingDir,
          logFile,
        });
        // Quit cleanly so the detached helper can swap the bundle and relaunch the new version
        setTimeout(() => {
          app.quit();
        }, 120);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setState({
          status: "error",
          detail: undefined,
          error: `启动自替换更新失败（${msg}），请前往发布页手动更新`,
        });
        return false;
      }
    }

    if (this.state.downloadedFilePath && existsSync(this.state.downloadedFilePath)) {
      const errMsg = await shell.openPath(this.state.downloadedFilePath);
      if (errMsg) {
        shell.showItemInFolder(this.state.downloadedFilePath);
      }
      return true;
    }

    await openExternalSafely(this.state.releaseUrl || DEFAULT_RELEASE_URL);
    return true;
  }
}
