import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync } from "node:fs";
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

const { autoUpdater } = electronUpdater;

export type DesktopUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "up_to_date"
  | "error";

export type DesktopUpdateMode = "native" | "installer";

export interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  mode: DesktopUpdateMode;
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  releaseUrl: string;
  downloadUrl?: string;
  downloadedFilePath?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  checkedAt?: string;
  error?: string;
}

const DEFAULT_RELEASE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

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
  isPortableWin = false,
): ReleaseAsset | undefined {
  const lower = assets.map((a) => ({ asset: a, name: a.name.toLowerCase() }));

  if (platform === "darwin") {
    const exactDmg = lower.find((x) => x.name.includes(`-${arch}`) && x.name.endsWith(".dmg"));
    if (exactDmg) return exactDmg.asset;
    const exactZip = lower.find((x) => x.name.includes(`-${arch}`) && x.name.endsWith(".zip"));
    if (exactZip) return exactZip.asset;
    return lower.find((x) => x.name.endsWith(".dmg"))?.asset;
  }

  if (platform === "win32") {
    if (isPortableWin) {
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
  // Unsigned macOS builds fail Squirrel.Mac signature validation; allow opt-in when signed.
  if (process.platform === "darwin") {
    return process.env.STORY_FORGE_SIGNED_MAC === "1";
  }
  return false;
}

export class DesktopUpdater {
  private state: DesktopUpdateState;
  private nativeEnabled: boolean;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private ipcRegistered = false;
  private activeInteractiveCheck = false;

  constructor(private readonly getMainWindow: () => BrowserWindow | null) {
    this.nativeEnabled = canUseNativeAutoUpdater();
    this.state = {
      status: "idle",
      mode: this.nativeEnabled ? "native" : "installer",
      currentVersion: normalizeVersion(app.getVersion()),
      releaseUrl: DEFAULT_RELEASE_URL,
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
    ipcMain.handle("sf:updater:download", () => this.downloadUpdate());
    ipcMain.handle("sf:updater:install", () => this.installUpdate());
    ipcMain.handle("sf:updater:open-release", async () => {
      await shell.openExternal(this.state.releaseUrl || DEFAULT_RELEASE_URL);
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
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;

    autoUpdater.on("checking-for-update", () => {
      this.setState({ status: "checking", error: undefined });
    });

    autoUpdater.on("update-available", (info: UpdateInfo) => {
      const latestVersion = normalizeVersion(info.version);
      this.setState({
        status: "available",
        mode: "native",
        latestVersion,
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
        error: undefined,
      });
    });

    autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
      this.setState({
        status: "downloaded",
        latestVersion: normalizeVersion(info.version),
        percent: 100,
        error: undefined,
      });
    });

    autoUpdater.on("error", (err: Error) => {
      console.error("[Story Forge Updater] Native autoUpdater error:", err);
      // Keep UI usable; fallback check will kick in on next check or via installer mode
      this.setState({
        status: "error",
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

    const interactive = Boolean(options.interactive);
    this.activeInteractiveCheck = interactive;
    this.setState({ status: "checking", error: undefined });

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
        this.setState({ mode: "installer" });
      }
    }

    // Fallback / Installer mode (unsigned macOS, portable Windows, dev mode)
    const remote = await checkGithubReleaseUpdate({
      currentVersion: this.state.currentVersion,
      force: true,
    });

    if (remote.error) {
      this.setState({
        status: "error",
        mode: "installer",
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
    const matchedAsset = pickInstallerAsset(
      remote.assets,
      process.platform,
      process.arch,
      Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
    );

    if (hasUpdate) {
      this.setState({
        status: "available",
        mode: "installer",
        latestVersion: remote.latestVersion,
        releaseNotes: remote.releaseNotes,
        releaseUrl: remote.releaseUrl,
        downloadUrl: matchedAsset?.downloadUrl,
        checkedAt: remote.checkedAt,
        error: undefined,
      });
      if (interactive) {
        this.activeInteractiveCheck = false;
        this.focusMainWindow();
      }
    } else {
      this.setState({
        status: "up_to_date",
        mode: "installer",
        latestVersion: remote.latestVersion,
        releaseUrl: remote.releaseUrl,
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

  async downloadUpdate(): Promise<DesktopUpdateState> {
    if (this.state.status === "downloading" || this.state.status === "downloaded") {
      return this.getState();
    }

    if (this.state.mode === "native" && this.nativeEnabled) {
      this.setState({ status: "downloading", percent: 0, error: undefined });
      try {
        await autoUpdater.downloadUpdate();
        return this.getState();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.setState({ status: "error", error: `下载更新失败：${msg}` });
        return this.getState();
      }
    }

    // Direct installer download (macOS .dmg / portable .exe) into user Downloads folder
    const downloadUrl = this.state.downloadUrl;
    if (!downloadUrl) {
      await shell.openExternal(this.state.releaseUrl || DEFAULT_RELEASE_URL);
      return this.getState();
    }

    this.setState({ status: "downloading", percent: 0, transferred: 0, total: 0, error: undefined });
    try {
      const res = await fetch(downloadUrl, {
        headers: { "User-Agent": `Story-Forge/${this.state.currentVersion}` },
      });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      const total = Number.parseInt(res.headers.get("content-length") ?? "0", 10) || 0;
      const downloadsDir = app.getPath("downloads");
      mkdirSync(downloadsDir, { recursive: true });
      const rawFileName = path.basename(new URL(downloadUrl).pathname) || `Story-Forge-${this.state.latestVersion ?? "latest"}`;
      const targetPath = path.join(downloadsDir, decodeURIComponent(rawFileName));

      let transferred = 0;
      let lastEmitAt = 0;
      const startTime = Date.now();
      const webReader = res.body.getReader();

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

      const updateProgress = (doneBytes: number, totalBytes: number, bps: number) => {
        const pct = totalBytes > 0 ? Math.min(99, Math.round((doneBytes / totalBytes) * 100)) : undefined;
        this.setState({
          status: "downloading",
          percent: pct,
          transferred: doneBytes,
          total: totalBytes,
          bytesPerSecond: bps,
        });
      };

      await pipeline(nodeStream, createWriteStream(targetPath));

      // Clear any inherited macOS quarantine xattr on the in-app downloaded installer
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
        total: total || transferred,
        downloadedFilePath: targetPath,
        error: undefined,
      });
      return this.getState();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setState({
        status: "error",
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

    if (this.state.downloadedFilePath && existsSync(this.state.downloadedFilePath)) {
      const errMsg = await shell.openPath(this.state.downloadedFilePath);
      if (errMsg) {
        shell.showItemInFolder(this.state.downloadedFilePath);
      }
      return true;
    }

    await shell.openExternal(this.state.releaseUrl || DEFAULT_RELEASE_URL);
    return true;
  }
}
