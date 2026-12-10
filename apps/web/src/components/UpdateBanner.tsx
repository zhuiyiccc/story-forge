import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import type { AppUpdaterController } from "../hooks/useAppUpdater";

interface UpdateBannerProps {
  updater: AppUpdaterController;
}

function formatSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return "";
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  return `${Math.round(bytesPerSec / 1024)} KB/s`;
}

export function UpdateBanner({ updater }: UpdateBannerProps) {
  const [showNotes, setShowNotes] = useState(false);

  if (updater.dismissed) {
    return null;
  }

  // 1. Mobile / Web PWA hot-update banner (highest priority on phone/browser)
  if (!updater.isDesktop && updater.pwaUpdateAvailable) {
    return (
      <div className="border-b border-emerald-200 bg-emerald-50/95 px-3 py-2.5 text-emerald-950">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs sm:px-3 sm:text-sm">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              发现新版客户端
              {updater.pwaLatestVersion ? ` v${updater.pwaLatestVersion}` : ""}
              ，点击立即无感刷新即可应用最新界面与功能。
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={updater.pwaUpdating}
              onClick={() => void updater.applyPwaUpdate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-emerald-800 disabled:opacity-60"
            >
              {updater.pwaUpdating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{updater.pwaUpdating ? "正在更新…" : "立即刷新更新"}</span>
            </button>
            <button
              type="button"
              onClick={updater.dismiss}
              className="rounded-md p-1 text-emerald-700/70 hover:bg-emerald-100 hover:text-emerald-900"
              title="稍后提醒"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. Desktop Electron auto-update banner (available / downloading / downloaded / error)
  const ds = updater.desktopState;
  if (
    updater.isDesktop &&
    ds &&
    (ds.status === "available" ||
      ds.status === "downloading" ||
      ds.status === "downloaded" ||
      ds.status === "error")
  ) {
    const canAutoInstall = ds.mode === "native" || ds.mode === "self_replace";
    const speedLabel = formatSpeed(ds.bytesPerSecond);

    return (
      <div
        className={`border-b px-3 py-2.5 ${
          ds.status === "error"
            ? "border-rose-200 bg-rose-50/95 text-rose-950"
            : ds.status === "downloaded"
              ? "border-emerald-200 bg-emerald-50/95 text-emerald-950"
              : "border-amber-200 bg-amber-50/95 text-amber-950"
        }`}
      >
        <div className="mx-auto max-w-6xl sm:px-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex min-w-0 items-center gap-2">
              {ds.status === "downloading" ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-700" />
              ) : (
                <Sparkles
                  className={`h-4 w-4 shrink-0 ${
                    ds.status === "downloaded"
                      ? "text-emerald-600"
                      : ds.status === "error"
                        ? "text-rose-600"
                        : "text-amber-600"
                  }`}
                />
              )}

              {ds.status === "available" && (
                <span className="truncate">
                  发现桌面端新版本 <strong>v{ds.latestVersion}</strong>（当前 v{ds.currentVersion}）
                </span>
              )}
              {ds.status === "downloading" && (
                <span>
                  {ds.detail
                    ? `${ds.detail}`
                    : `正在后台下载 v${ds.latestVersion}`}
                  {typeof ds.percent === "number" ? `（${ds.percent}%` : "（"}
                  {speedLabel ? ` · ${speedLabel}` : ""}）
                </span>
              )}
              {ds.status === "downloaded" && (
                <span>
                  {ds.detail ? (
                    ds.detail
                  ) : (
                    <>
                      新版本 <strong>v{ds.latestVersion}</strong> 已准备就绪
                      {canAutoInstall
                        ? "，点击即可重启并自动完成替换更新"
                        : window.storyForgeDesktop?.platform === "darwin"
                          ? '，已保存至下载目录（拖入「应用程序」后如遇系统拦截，终端执行 xattr -cr "/Applications/Story Forge.app"）'
                          : "，已保存至下载目录"}
                    </>
                  )}
                </span>
              )}
              {ds.status === "error" && (
                <span className="truncate">{ds.error ?? "检查或下载更新失败"}</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {ds.releaseNotes && ds.status !== "error" && (
                <button
                  type="button"
                  onClick={() => setShowNotes((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium opacity-80 hover:bg-black/5 hover:opacity-100"
                >
                  <span>更新内容</span>
                  {showNotes ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}

              {ds.status === "downloading" && canAutoInstall && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300/80 bg-white/75 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-white">
                  <input
                    type="checkbox"
                    checked={Boolean(ds.autoInstallOnReady)}
                    onChange={(e) => void updater.setDesktopAutoInstall(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-700"
                  />
                  <span>下完自动重启更新</span>
                </label>
              )}

              {ds.status === "available" && (
                <button
                  type="button"
                  onClick={() => void updater.downloadDesktopUpdate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-stone-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{canAutoInstall ? "立即更新" : "下载安装包"}</span>
                </button>
              )}

              {ds.status === "error" && (
                <button
                  type="button"
                  onClick={() => void updater.checkForUpdates()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-rose-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>重试更新</span>
                </button>
              )}

              {ds.status === "downloaded" && (
                <button
                  type="button"
                  onClick={() => void updater.installDesktopUpdate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-emerald-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{canAutoInstall ? "立即重启更新" : "打开安装包"}</span>
                </button>
              )}

              {(ds.status === "available" || ds.status === "error") && (
                <button
                  type="button"
                  onClick={() => void updater.openReleasePage()}
                  className="inline-flex items-center gap-1 rounded-lg border border-current/20 bg-white/70 px-2.5 py-1.5 text-xs font-medium hover:bg-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>发布页</span>
                </button>
              )}

              {ds.status !== "downloading" && (
                <button
                  type="button"
                  onClick={updater.dismiss}
                  className="rounded-md p-1 opacity-70 hover:bg-black/5 hover:opacity-100"
                  title="关闭提示"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {ds.status === "downloading" && typeof ds.percent === "number" && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-amber-200/80">
              <div
                className="h-full rounded-full bg-amber-600 transition-all duration-200"
                style={{ width: `${Math.max(4, Math.min(100, ds.percent))}%` }}
              />
            </div>
          )}

          {showNotes && ds.releaseNotes && (
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-black/10 bg-white/80 p-2.5 font-sans text-xs leading-relaxed text-stone-700">
              {ds.releaseNotes}
            </pre>
          )}
        </div>
      </div>
    );
  }

  // 3. Mobile / Web hint when host computer has a newer GitHub Release
  if (!updater.isDesktop && updater.remoteRelease?.hasUpdate) {
    return (
      <div className="border-b border-amber-200 bg-amber-50/90 px-3 py-2 text-amber-950">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs sm:px-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              Story Forge 已发布 <strong>v{updater.remoteRelease.latestVersion}</strong>
              （当前服务端 v{updater.remoteRelease.currentVersion}），在电脑端升级后手机客户端将自动提示刷新。
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void updater.openReleasePage()}
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100/60"
            >
              <ExternalLink className="h-3 w-3" />
              <span>查看新版</span>
            </button>
            <button
              type="button"
              onClick={updater.dismiss}
              className="rounded-md p-1 text-amber-700/70 hover:bg-amber-100 hover:text-amber-950"
              title="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 4. Transient feedback after clicking "检查更新" (e.g., "已是最新版本 v0.4.0")
  if (updater.feedbackMessage) {
    return (
      <div className="border-b border-stone-200 bg-stone-100/90 px-3 py-1.5 text-center text-xs text-stone-700">
        {updater.feedbackMessage}
      </div>
    );
  }

  return null;
}
