import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDownCircle,
  ArrowUpDown,
  Bookmark,
  BookOpen,
  CheckCircle2,
  CloudDownload,
  CloudOff,
  Coins,
  Compass,
  Cpu,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Moon,
  MoreHorizontal,
  PenLine,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { api } from "../api";
import type { AppUpdaterController } from "../hooks/useAppUpdater";
import { usePwaInstall } from "../hooks/usePwaInstall";
import {
  removeOfflineNovel,
  type OfflineBookBadgeInfo,
} from "../offline/offlineStore";
import { cacheNovelOffline } from "../offline/offlineSync";
import {
  formatRelativeReadTime,
  loadLastReadSlug,
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
} from "../readingProgress";
import type { HealthInfo, NovelListItem, ReadingProgress, ReadingTheme } from "../types";
import { notifyToast } from "../utils/appFeedback";
import { THEME_CLASSES } from "./reader/readerTheme";
import { ModalShell } from "./ui/ModalShell";
import { UpdateBanner } from "./UpdateBanner";

const CreateNovelWizardModal = lazy(() =>
  import("./bookshelf/CreateNovelWizardModal").then((m) => ({ default: m.CreateNovelWizardModal })),
);
const ImportDraftModal = lazy(() =>
  import("./ImportDraftModal").then((m) => ({ default: m.ImportDraftModal })),
);
const LibrarySettingsModal = lazy(() =>
  import("./LibrarySettingsModal").then((m) => ({ default: m.LibrarySettingsModal })),
);
const MediaStudioModal = lazy(() =>
  import("./MediaStudioModal").then((m) => ({ default: m.MediaStudioModal })),
);
const ModelSettingsModal = lazy(() =>
  import("./ModelSettingsModal").then((m) => ({ default: m.ModelSettingsModal })),
);
const PwaInstallModal = lazy(() =>
  import("./PwaInstallModal").then((m) => ({ default: m.PwaInstallModal })),
);
const QrPairingModal = lazy(() =>
  import("./QrPairingModal").then((m) => ({ default: m.QrPairingModal })),
);

interface BookshelfViewProps {
  health: HealthInfo | null;
  novels: NovelListItem[];
  loading: boolean;
  isOffline: boolean;
  offlineCacheMap: Record<string, OfflineBookBadgeInfo>;
  syncedOfflineNotice?: string | null;
  updater: AppUpdaterController;
  theme: ReadingTheme;
  onThemeChange: (t: ReadingTheme) => void;
  onRefresh: () => void;
  onOfflineCacheUpdated: () => void;
  onSelectNovel: (slug: string, initialTab?: "reader" | "run" | "memory" | "bible") => void;
}

type ShelfFilter = "all" | "ongoing" | "completed" | "offline";
type ShelfSort = "recent" | "progress" | "words" | "title";

export function BookshelfView({
  health,
  novels,
  loading,
  isOffline,
  offlineCacheMap,
  syncedOfflineNotice,
  updater,
  theme,
  onThemeChange,
  onRefresh,
  onOfflineCacheUpdated,
  onSelectNovel,
}: BookshelfViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showLibrarySettings, setShowLibrarySettings] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showPwaInstall, setShowPwaInstall] = useState(false);
  const pwa = usePwaInstall();
  const [showModelSettings, setShowModelSettings] = useState(false);
  const [modelSettingsTab, setModelSettingsTab] = useState<"providers" | "defaults" | "image">("providers");
  const [providerRefreshKey, setProviderRefreshKey] = useState(0);
  const [coverTarget, setCoverTarget] = useState<NovelListItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<NovelListItem | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<NovelListItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [cachingProgressBySlug, setCachingProgressBySlug] = useState<
    Record<string, { done: number; total: number }>
  >({});

  // Search, Filter, Sort & Card Menu state
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ShelfFilter>("all");
  const [sortBy, setSortBy] = useState<ShelfSort>("recent");
  const [openMenuSlug, setOpenMenuSlug] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuSlug) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuSlug(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuSlug(null);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuSlug]);

  const handleCacheOffline = async (novel: NovelListItem) => {
    if (isOffline || cachingProgressBySlug[novel.slug]) return;
    setCachingProgressBySlug((prev) => ({
      ...prev,
      [novel.slug]: { done: offlineCacheMap[novel.slug]?.cachedChapters ?? 0, total: novel.completedChapters },
    }));
    try {
      await cacheNovelOffline(novel.slug, {
        listItem: novel,
        onProgress: (p) => {
          setCachingProgressBySlug((prev) => ({ ...prev, [novel.slug]: p }));
        },
      });
      onOfflineCacheUpdated();
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCachingProgressBySlug((prev) => {
        const next = { ...prev };
        delete next[novel.slug];
        return next;
      });
    }
  };

  const handleClearOffline = async (slug: string) => {
    await removeOfflineNovel(slug);
    onOfflineCacheUpdated();
  };

  const hasPendingUpdate =
    updater.pwaUpdateAvailable ||
    updater.desktopState?.status === "available" ||
    updater.desktopState?.status === "downloaded" ||
    Boolean(updater.remoteRelease?.hasUpdate);

  const configuredCount = health?.configuredRemoteProviders?.length ?? (health?.hasDeepSeekKey ? 1 : 0);
  const hasAnyRemoteKey = Boolean(health?.hasAnyProviderKey ?? health?.hasDeepSeekKey);

  const openModelSettings = (tab: "providers" | "defaults" | "image" = "providers") => {
    setModelSettingsTab(tab);
    setShowModelSettings(true);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameInput.trim()) return;
    setActionBusy(true);
    try {
      await api.renameNovel(renameTarget.slug, renameInput.trim());
      setRenameTarget(null);
      onRefresh();
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setActionBusy(true);
    try {
      await api.deleteNovel(deleteTarget.slug);
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      notifyToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setActionBusy(false);
    }
  };

  const novelProgressMap = useMemo(() => {
    const map = new Map<string, ReadingProgress | null>();
    for (const n of novels) {
      map.set(
        n.slug,
        n.completedChapters > 0
          ? resolveLatestReadingProgress(n.readingProgress, loadLocalReadingProgress(n.slug))
          : null,
      );
    }
    return map;
  }, [novels]);

  const bestResume = useMemo(() => {
    if (novels.length === 0) return null;
    const lastSlug = loadLastReadSlug();
    let best: { novel: NovelListItem; progress: ReadingProgress } | null = null;
    for (const n of novels) {
      const p = novelProgressMap.get(n.slug);
      if (!p) continue;
      const pTime = Date.parse(p.updatedAt) || 0;
      const bestTime = best ? Date.parse(best.progress.updatedAt) || 0 : -1;
      if (!best || pTime > bestTime || (pTime === bestTime && n.slug === lastSlug)) {
        best = { novel: n, progress: p };
      }
    }
    return best;
  }, [novels, novelProgressMap]);

  const filterCounts = useMemo(() => {
    let ongoing = 0;
    let completed = 0;
    let offline = 0;
    for (const n of novels) {
      if (n.completedChapters >= n.targetTotalChapters) completed += 1;
      else ongoing += 1;
      if ((offlineCacheMap[n.slug]?.cachedChapters ?? 0) > 0) offline += 1;
    }
    return { all: novels.length, ongoing, completed, offline };
  }, [novels, offlineCacheMap]);

  const filteredNovels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = novels.filter((n) => {
      const isDone = n.completedChapters >= n.targetTotalChapters;
      if (statusFilter === "ongoing" && isDone) return false;
      if (statusFilter === "completed" && !isDone) return false;
      if (statusFilter === "offline" && (offlineCacheMap[n.slug]?.cachedChapters ?? 0) === 0) {
        return false;
      }
      if (q) {
        const hay = `${n.title} ${n.genre} ${n.premise} ${n.slug}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === "recent") {
      return [...list].sort((a, b) => {
        const aTime = Date.parse(novelProgressMap.get(a.slug)?.updatedAt ?? "") || 0;
        const bTime = Date.parse(novelProgressMap.get(b.slug)?.updatedAt ?? "") || 0;
        if (aTime !== bTime) return bTime - aTime;
        return b.totalWords - a.totalWords;
      });
    }
    if (sortBy === "progress") {
      return [...list].sort(
        (a, b) =>
          b.completedChapters / Math.max(1, b.targetTotalChapters) -
          a.completedChapters / Math.max(1, a.targetTotalChapters),
      );
    }
    if (sortBy === "words") {
      return [...list].sort((a, b) => b.totalWords - a.totalWords);
    }
    return [...list].sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
  }, [novels, searchQuery, statusFilter, sortBy, offlineCacheMap, novelProgressMap]);

  const totalLibraryWords = useMemo(
    () => novels.reduce((sum, n) => sum + n.totalWords, 0),
    [novels],
  );
  const shelfPalette = THEME_CLASSES[theme];
  const nextTheme: ReadingTheme =
    theme === "light" ? "sepia" : theme === "sepia" ? "dark" : "light";
  const themeLabelMap: Record<ReadingTheme, string> = {
    light: "纸白",
    sepia: "护眼",
    dark: "夜间",
  };

  return (
    <div
      className={`sf-studio-surface min-h-screen transition-colors duration-200 ${shelfPalette.bg} ${shelfPalette.text}`}
    >
      <UpdateBanner updater={updater} />
      <header
        className={`sticky top-0 z-20 border-b backdrop-blur-md transition-colors duration-200 ${shelfPalette.border} ${shelfPalette.header}`}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div
              data-sf-static-surface
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-stone-900 via-stone-800 to-amber-950 text-amber-300 shadow-sm ring-1 ring-stone-900/10"
            >
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="reader-serif truncate text-base font-bold tracking-tight text-stone-900 sm:text-lg">
                  Story Forge · 墨工坊
                </h1>
              </div>
              <p className="truncate text-[11px] text-stone-500">
                本地优先 · 中长篇 AI 小说创作台
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => openModelSettings("providers")}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                hasAnyRemoteKey
                  ? "border border-emerald-200/90 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/80"
                  : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              }`}
              title="配置模型厂商、API Key、自定义 OpenAI 兼容接口、默认模型与生图模型"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {hasAnyRemoteKey ? `模型与 API（${configuredCount}）` : "配置模型 API Key"}
              </span>
              <span className="md:hidden">模型</span>
            </button>

            {/* Compact grouped utility buttons */}
            <div className="inline-flex items-center rounded-xl border border-stone-200/90 bg-white/90 p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => setShowLibrarySettings(true)}
                className="hidden items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 sm:inline-flex"
                title={
                  health?.novelsRootDir
                    ? `当前书库目录：${health.novelsRootDir}（点击切换）`
                    : "查看或切换本地小说书库目录"
                }
              >
                <FolderOpen className="h-3.5 w-3.5 text-amber-600" />
                <span className="hidden lg:inline">书库目录</span>
              </button>
              <button
                type="button"
                onClick={() => setShowQr(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
                title="手机 / 平板扫码直连局域网追更 (PWA)"
              >
                <QrCode className="h-3.5 w-3.5 text-stone-600" />
                <span className="hidden lg:inline">手机扫码</span>
              </button>
              <button
                type="button"
                onClick={() => void updater.checkForUpdates()}
                disabled={updater.checking}
                className="relative hidden items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900 disabled:opacity-60 sm:inline-flex"
                title={`当前版本 v${updater.currentVersion}，点击检查更新`}
              >
                {updater.checking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-500" />
                ) : (
                  <ArrowDownCircle
                    className={`h-3.5 w-3.5 ${hasPendingUpdate ? "text-emerald-600" : "text-stone-500"}`}
                  />
                )}
                <span className="hidden xl:inline">
                  {updater.checking ? "检查中…" : `v${updater.currentVersion}`}
                </span>
                {hasPendingUpdate && (
                  <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
                )}
              </button>
              <button
                type="button"
                data-testid="bookshelf-theme-toggle"
                onClick={() => onThemeChange(nextTheme)}
                aria-label={`切换界面主题（当前：${themeLabelMap[theme]}）`}
                title={`当前：${themeLabelMap[theme]}主题，点击切换为${themeLabelMap[nextTheme]}模式`}
                className="rounded-lg p-1.5 text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
              >
                {theme === "dark" ? (
                  <Moon className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                ) : theme === "sepia" ? (
                  <BookOpen className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                ) : (
                  <Sun className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onRefresh}
                className="rounded-lg p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
                title="刷新书架"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>

            {pwa.shouldShowInstallEntry && (
              <button
                type="button"
                onClick={() => {
                  if (pwa.canPromptInstall) {
                    void pwa.promptInstall().then((outcome) => {
                      if (outcome === "unavailable") setShowPwaInstall(true);
                    });
                  } else {
                    setShowPwaInstall(true);
                  }
                }}
                className={`items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                  pwa.canPromptInstall
                    ? "inline-flex border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : pwa.isMobile
                      ? "inline-flex border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                      : "inline-flex md:hidden border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                }`}
                title="安装为独立手机 App（支持全屏追更、语音听书与离线缓存）"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>安装 App</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200/90 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 shadow-2xs transition hover:border-stone-300 hover:bg-stone-50"
              title="导入本地小说文件夹（单本 / 多本 novels 目录 / 散章）或单文件草稿续写"
            >
              <FileUp className="h-3.5 w-3.5 text-amber-600" />
              <span className="hidden sm:inline">导入续写</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-amber-50 shadow-sm transition hover:bg-stone-800 sm:text-sm"
            >
              <Plus className="h-4 w-4 text-amber-300" />
              <span>新建</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        {isOffline && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <WifiOff className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>离线追更模式</strong>：当前无法连接电脑宿主，正在读取本机离线书库（共{" "}
                <strong>{novels.length}</strong> 本已离线小说）。离线阅读进度会暂存本地，重连局域网后自动同步。
              </span>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              重新连接并同步
            </button>
          </div>
        )}

        {!isOffline && syncedOfflineNotice && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{syncedOfflineNotice}</span>
          </div>
        )}

        {health && !hasAnyRemoteKey && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200/90 bg-gradient-to-r from-amber-50 via-[#fef9ef] to-amber-50/70 px-4 py-3.5 text-xs text-amber-950 shadow-2xs">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
                <Cpu className="h-4 w-4" />
              </div>
              <span className="leading-relaxed">
                尚未配置云端模型 API Key。支持 <strong>DeepSeek / OpenAI / Gemini / 通义千问 / Kimi / 智谱 / 豆包 / 硅基流动 / OpenRouter / 本地 Ollama</strong> 及任意 OpenAI 兼容中转站，界面内保存即生效。
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowModelSettings(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-amber-50 hover:bg-stone-800"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-300" />
              立即配置模型
            </button>
          </div>
        )}

        {/* Editorial Hero Continue Reading Card */}
        {bestResume && (() => {
          const { novel: resumeNovel, progress: rp } = bestResume;
          const relTime = formatRelativeReadTime(rp.updatedAt);
          return (
            <section className="relative overflow-hidden rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs transition hover:border-amber-300/70 hover:shadow-sm sm:p-5">
              <div className="pointer-events-none absolute -top-12 -right-12 h-36 w-36 rounded-full bg-amber-100/50 blur-2xl" />
              <div className="relative flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  {resumeNovel.coverUrl ? (
                    <img
                      src={resumeNovel.coverUrl}
                      alt={resumeNovel.title}
                      className="h-14 w-11 shrink-0 rounded-lg object-cover shadow-xs ring-1 ring-stone-200"
                    />
                  ) : (
                    <div className="flex h-14 w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-gradient-to-br from-stone-900 via-stone-800 to-amber-950 text-amber-300 shadow-xs">
                      <Bookmark className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200/80">
                        上次阅读
                      </span>
                      <span className="reader-serif truncate text-sm font-bold text-stone-900 sm:text-base">
                        《{resumeNovel.title}》
                      </span>
                      {relTime && <span className="text-[11px] text-stone-400">· {relTime}</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                      <span className="truncate">
                        第 {rp.chapterNumber} 章{rp.chapterTitle ? ` ${rp.chapterTitle}` : ""}
                      </span>
                      <span>·</span>
                      <span>
                        本章已读 <strong className="text-amber-700">{rp.scrollPercent}%</strong>
                      </span>
                      {rp.audioParagraphIndex !== undefined && rp.audioParagraphIndex > 0 && (
                        <span>· 听书至第 {rp.audioParagraphIndex + 1} 段</span>
                      )}
                    </div>
                    <div className="mt-2 h-1 w-44 max-w-full overflow-hidden rounded-full bg-stone-100">
                      <div
                        className="h-full rounded-full bg-amber-500 transition-all"
                        style={{ width: `${Math.max(4, rp.scrollPercent)}%` }}
                      />
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectNovel(resumeNovel.slug, "reader")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-800 sm:text-sm"
                >
                  <BookOpen className="h-4 w-4" />
                  继续阅读
                </button>
              </div>
            </section>
          );
        })()}

        {/* Bookshelf Filter, Search & Sort Bar */}
        {novels.length > 0 && (
          <section className="flex flex-col gap-3 rounded-2xl border border-stone-200/80 bg-white/85 px-3.5 py-3 shadow-2xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "全部", count: filterCounts.all },
                  { id: "ongoing", label: "连载中", count: filterCounts.ongoing },
                  { id: "completed", label: "已完结", count: filterCounts.completed },
                  { id: "offline", label: "已离线", count: filterCounts.offline },
                ] as const
              ).map((item) => {
                const active = statusFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`bookshelf-filter-${item.id}`}
                    onClick={() => setStatusFilter(item.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-stone-900 text-amber-50 shadow-2xs"
                        : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                    }`}
                  >
                    <span>{item.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                        active ? "bg-white/15 text-amber-200" : "bg-stone-100 text-stone-500"
                      }`}
                    >
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[190px] flex-1 sm:w-56 sm:flex-none">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  data-testid="bookshelf-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索书名、题材或简介…"
                  className="w-full rounded-xl border border-stone-200 bg-[#faf8f4] py-1.5 pr-7 pl-8 text-xs text-stone-800 placeholder:text-stone-400 transition focus:border-amber-500 focus:bg-white focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清空书架搜索"
                    onClick={() => setSearchQuery("")}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-stone-400 hover:text-stone-700"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <label className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-[#faf8f4] px-2.5 py-1.5 text-xs text-stone-600">
                <ArrowUpDown className="h-3.5 w-3.5 text-stone-400" />
                <select
                  aria-label="书架排序方式"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as ShelfSort)}
                  className="bg-transparent text-xs font-medium text-stone-700 focus:outline-none"
                >
                  <option value="recent">最近阅读</option>
                  <option value="progress">完成进度</option>
                  <option value="words">总字数</option>
                  <option value="title">书名排序</option>
                </select>
              </label>
            </div>
          </section>
        )}

        {loading && novels.length === 0 ? (
          <div
            data-testid="bookshelf-skeleton"
            className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
            aria-label="正在加载书架作品"
          >
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs"
              >
                <div className="h-44 w-full animate-pulse bg-stone-100" />
                <div className="space-y-3 p-5">
                  <div className="h-5 w-2/3 animate-pulse rounded-lg bg-stone-100" />
                  <div className="h-3.5 w-full animate-pulse rounded bg-stone-100" />
                  <div className="h-3.5 w-4/5 animate-pulse rounded bg-stone-100" />
                  <div className="pt-2">
                    <div className="h-1.5 w-full animate-pulse rounded-full bg-stone-100" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : novels.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-stone-300 bg-white px-6 py-20 text-center shadow-2xs">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-200/80">
              <Sparkles className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="reader-serif text-balance text-xl font-bold text-stone-900">书房尚空，执笔开卷</h2>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-stone-500">
              新建一本小说从大纲起笔，或导入本地已有小说文件夹与草稿续写，也可以把书库目录直接切换到已有{" "}
              <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">novels/</code> 文件夹。
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-xs font-semibold text-amber-50 shadow-sm hover:bg-stone-800"
              >
                <Plus className="h-4 w-4 text-amber-300" />
                新建小说
              </button>
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
              >
                <FileUp className="h-4 w-4 text-amber-600" />
                导入文件夹 / 草稿
              </button>
              <button
                type="button"
                onClick={() => setShowLibrarySettings(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <FolderOpen className="h-4 w-4 text-amber-700" />
                切换本地书库目录
              </button>
            </div>
          </div>
        ) : filteredNovels.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-14 text-center">
            <Search className="mb-2.5 h-7 w-7 text-stone-300" />
            <p className="text-sm font-medium text-stone-700">没有符合当前筛选条件的小说</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("all");
              }}
              className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              重置筛选条件
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {filteredNovels.map((novel) => {
              const pct = Math.min(
                100,
                Math.round((novel.completedChapters / Math.max(1, novel.targetTotalChapters)) * 100),
              );
              const isRunning = novel.job?.status === "running";
              const isDone = novel.completedChapters >= novel.targetTotalChapters;
              const readProgress = novelProgressMap.get(novel.slug) ?? null;
              const offlineInfo = offlineCacheMap[novel.slug];
              const cachingProgress = cachingProgressBySlug[novel.slug];
              const isFullyCached =
                Boolean(offlineInfo) &&
                novel.completedChapters > 0 &&
                offlineInfo!.cachedChapters >= novel.completedChapters;
              const hasNewUncached =
                Boolean(offlineInfo) &&
                offlineInfo!.cachedChapters > 0 &&
                offlineInfo!.cachedChapters < novel.completedChapters;
              const isMenuOpen = openMenuSlug === novel.slug;

              return (
                <article
                  key={novel.slug}
                  tabIndex={0}
                  aria-label={`打开小说《${novel.title}》`}
                  onClick={() => onSelectNovel(novel.slug, "reader")}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectNovel(novel.slug, "reader");
                    }
                  }}
                  className="group relative flex cursor-pointer flex-col justify-between overflow-visible rounded-2xl border border-stone-200/90 bg-white shadow-xs transition duration-200 hover:-translate-y-0.5 hover:border-amber-300/80 hover:shadow-md"
                >
                  {/* Cover art header */}
                  <div
                    data-sf-static-surface
                    className="relative h-44 w-full overflow-hidden rounded-t-2xl bg-gradient-to-br from-[#231f1c] via-[#2f2822] to-[#4a2e14]"
                  >
                    {novel.coverUrl ? (
                      <img
                        src={novel.coverUrl}
                        alt={novel.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="relative flex h-full w-full flex-col justify-between p-4 text-white/95">
                        {/* Decorative vertical book spine line */}
                        <div className="pointer-events-none absolute inset-y-0 left-3 w-px bg-amber-200/15" />
                        <div className="flex items-center justify-between gap-2 pl-2">
                          <span className="rounded-lg bg-white/12 px-2 py-0.5 text-[11px] font-medium text-amber-100 backdrop-blur-xs ring-1 ring-white/10">
                            {novel.genre}
                          </span>
                          <span className="truncate font-mono text-[10px] text-amber-200/65">
                            {novel.slug}
                          </span>
                        </div>
                        <div className="pl-2">
                          <h2 className="reader-serif text-balance text-xl font-bold tracking-wide text-amber-50 drop-shadow-xs transition group-hover:text-amber-200">
                            《{novel.title}》
                          </h2>
                          {!isRunning && !isDone && (
                            <div className="mt-1 text-[11px] text-amber-100/70">连载中</div>
                          )}
                        </div>
                      </div>
                    )}
                    {novel.coverUrl && (
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                    )}

                    {/* Floating status badge */}
                    <div className="absolute bottom-2.5 left-3 flex items-center gap-1.5">
                      {novel.coverUrl && (
                        <span className="rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-amber-100 backdrop-blur-xs">
                          {novel.genre}
                        </span>
                      )}
                    </div>

                    <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                      {isRunning ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/90 px-2.5 py-0.5 text-[11px] font-semibold text-stone-950 shadow-xs backdrop-blur-xs">
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          创作中
                        </span>
                      ) : isDone ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/90 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-xs backdrop-blur-xs">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          已完结
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCoverTarget(novel);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-medium text-white opacity-90 backdrop-blur-xs transition hover:bg-black/80 sm:opacity-0 sm:group-hover:opacity-100"
                        title="AI 配封面或上传自定义封面"
                      >
                        <ImageIcon className="h-3 w-3 text-amber-300" aria-hidden="true" />
                        {novel.coverUrl ? "换封面" : "配封面"}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
                    <div>
                      {novel.coverUrl && (
                        <div className="mb-1.5 flex items-start justify-between gap-2">
                          <h2 className="reader-serif text-lg font-bold tracking-tight text-stone-900 transition group-hover:text-amber-700">
                            《{novel.title}》
                          </h2>
                          {!isRunning && !isDone && (
                            <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500">
                              连载中
                            </span>
                          )}
                        </div>
                      )}
                      <p
                        className={`${
                          novel.coverUrl ? "line-clamp-2" : "line-clamp-3"
                        } text-xs leading-relaxed text-stone-500 sm:text-[13px]`}
                      >
                        {novel.premise}
                      </p>
                    </div>

                    <div className="mt-4 space-y-3 border-t border-stone-100 pt-3.5">
                      <div>
                        <div className="flex items-center justify-between tabular-nums text-xs text-stone-600">
                          <span>
                            进度 <strong className="text-stone-900">{novel.completedChapters}</strong> /{" "}
                            {novel.targetTotalChapters} 章
                          </span>
                          <span className="font-medium text-stone-700">
                            {(novel.totalWords / 10000).toFixed(2)} 万字
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isDone ? "bg-emerald-500" : "bg-amber-500"
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      {readProgress && (
                        <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-50/75 px-2.5 py-1.5 text-[11px] text-amber-900 ring-1 ring-amber-200/70">
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            <Bookmark className="h-3 w-3 shrink-0 text-amber-600" aria-hidden="true" />
                            <span className="truncate">
                              读至第 {readProgress.chapterNumber} 章
                              {readProgress.chapterTitle ? ` · ${readProgress.chapterTitle}` : ""}
                            </span>
                          </span>
                          <span className="shrink-0 tabular-nums font-semibold text-amber-700">
                            {readProgress.scrollPercent}%
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between tabular-nums text-[11px] text-stone-500">
                        <span>未回收伏笔 {novel.openForeshadowing} 条</span>
                        {offlineInfo && offlineInfo.cachedChapters > 0 ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                              isFullyCached
                                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                            }`}
                          >
                            <CloudDownload className="h-3 w-3" aria-hidden="true" />
                            已离线 {offlineInfo.cachedChapters}/
                            {Math.max(novel.completedChapters, offlineInfo.cachedChapters)} 章
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Coins className="h-3 w-3 text-stone-400" aria-hidden="true" />$
                            {novel.estimatedCostUsd.toFixed(3)}
                          </span>
                        )}
                      </div>

                      {/* Focused Footer: Primary quick entries + clean overflow menu */}
                      <div
                        className="flex items-center justify-between gap-1.5 border-t border-stone-100 pt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!isOffline && !isDone && (
                            <button
                              type="button"
                              onClick={() => onSelectNovel(novel.slug, "run")}
                              className="inline-flex items-center gap-1 rounded-lg bg-stone-100 px-2.5 py-1 text-[11px] font-semibold text-stone-800 transition hover:bg-stone-200"
                              title="直达自动创作控制台继续生成新章"
                            >
                              <PenLine className="h-3 w-3 text-amber-600" aria-hidden="true" />
                              继续创作
                            </button>
                          )}
                          {!isOffline && (
                            <button
                              type="button"
                              onClick={() => onSelectNovel(novel.slug, "memory")}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-100"
                              title="打开作家态势总览（势力格局、人物物品与 AI 上下文编排）"
                            >
                              <Compass className="h-3 w-3" aria-hidden="true" />
                              态势总览
                            </button>
                          )}
                          {!isOffline && novel.completedChapters > 0 && (
                            <button
                              type="button"
                              disabled={Boolean(cachingProgress)}
                              onClick={() => void handleCacheOffline(novel)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition disabled:opacity-60 ${
                                isFullyCached
                                  ? "text-emerald-700 hover:bg-emerald-50"
                                  : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                              }`}
                              title="将本书章节缓存在本机浏览器，离开电脑局域网也能离线追更"
                            >
                              {cachingProgress ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <CloudDownload className="h-3 w-3" />
                              )}
                              {cachingProgress
                                ? `缓存 ${cachingProgress.done}/${cachingProgress.total}`
                                : isFullyCached
                                  ? "更新离线"
                                  : hasNewUncached
                                    ? "补齐新章"
                                    : "缓存离线"}
                            </button>
                          )}
                        </div>

                        {(!isOffline || (offlineInfo && offlineInfo.cachedChapters > 0)) && (
                          <div
                            className="relative"
                            ref={isMenuOpen ? menuContainerRef : undefined}
                          >
                            <button
                              type="button"
                              aria-label="更多操作"
                              aria-expanded={isMenuOpen}
                              data-testid={`novel-more-${novel.slug}`}
                              onClick={() =>
                                setOpenMenuSlug((cur) => (cur === novel.slug ? null : novel.slug))
                              }
                              className={`inline-flex items-center justify-center rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-100 hover:text-stone-800 ${
                                isMenuOpen ? "bg-stone-100 text-stone-900" : ""
                              }`}
                              title="重命名、备份或删除"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </button>

                            {isMenuOpen && (
                              <div
                                role="menu"
                                className="sf-pop-in absolute right-0 bottom-full z-30 mb-1.5 w-40 rounded-xl border border-stone-200 bg-white p-1.5 text-xs shadow-xl ring-1 ring-stone-950/5"
                              >
                                {!isOffline && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuSlug(null);
                                        setRenameTarget(novel);
                                        setRenameInput(novel.title);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100"
                                    >
                                      <Pencil className="h-3.5 w-3.5 text-stone-400" />
                                      重命名书名
                                    </button>
                                    <a
                                      href={api.backupUrl(novel.slug)}
                                      role="menuitem"
                                      onClick={() => setOpenMenuSlug(null)}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100"
                                    >
                                      <Archive className="h-3.5 w-3.5 text-stone-400" />
                                      导出整书备份
                                    </a>
                                  </>
                                )}
                                {offlineInfo && offlineInfo.cachedChapters > 0 && !cachingProgress && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuSlug(null);
                                      void handleClearOffline(novel.slug);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-stone-700 transition hover:bg-stone-100"
                                  >
                                    <CloudOff className="h-3.5 w-3.5 text-stone-400" />
                                    清除离线缓存
                                  </button>
                                )}
                                {!isOffline && (
                                  <>
                                    <div className="my-1 border-t border-stone-100" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      disabled={isRunning}
                                      onClick={() => {
                                        setOpenMenuSlug(null);
                                        setDeleteTarget(novel);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-600 transition hover:bg-rose-50 disabled:opacity-40"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      删除项目
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Lightweight Library Footnote (replaces bulky top path banner) */}
        {!isOffline && health?.novelsRootDir && (
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/70 pt-4 text-[11px] text-stone-500">
            <div className="flex min-w-0 items-center gap-2">
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
              <span className="shrink-0">本地书库：</span>
              <code className="min-w-0 truncate wrap-anywhere font-mono text-[11px] text-stone-600">
                {health.novelsRootDir}
              </code>
              <button
                type="button"
                onClick={() => setShowLibrarySettings(true)}
                className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-amber-700 transition hover:bg-amber-50"
              >
                切换目录
              </button>
            </div>
            <div className="flex items-center gap-3 tabular-nums text-stone-400">
              <span>共 {novels.length} 部作品</span>
              <span>·</span>
              <span>累计 {(totalLibraryWords / 10000).toFixed(2)} 万字</span>
              <button
                type="button"
                onClick={() => setShowQr(true)}
                className="inline-flex items-center gap-1 text-stone-500 hover:text-stone-800 sm:hidden"
              >
                <QrCode className="h-3.5 w-3.5" />
                手机扫码
              </button>
            </div>
          </footer>
        )}
      </main>

      <Suspense fallback={null}>
        {showCreate && (
          <CreateNovelWizardModal
            open={showCreate}
            providerRefreshKey={providerRefreshKey}
            onClose={() => setShowCreate(false)}
            onOpenModelSettings={() => openModelSettings("providers")}
            onCreated={(slug) => {
              onRefresh();
              onSelectNovel(slug, "run");
            }}
          />
        )}

        {showModelSettings && (
          <ModelSettingsModal
            open={showModelSettings}
            initialTab={modelSettingsTab}
            onClose={() => setShowModelSettings(false)}
            onChanged={() => {
              onRefresh();
              setProviderRefreshKey((k) => k + 1);
            }}
          />
        )}

        {showQr && <QrPairingModal open={showQr} onClose={() => setShowQr(false)} />}
        {showPwaInstall && (
          <PwaInstallModal open={showPwaInstall} pwa={pwa} onClose={() => setShowPwaInstall(false)} />
        )}

        {showLibrarySettings && (
          <LibrarySettingsModal
            open={showLibrarySettings}
            onClose={() => setShowLibrarySettings(false)}
            onChanged={onRefresh}
          />
        )}

        {showImport && (
          <ImportDraftModal
            open={showImport}
            onClose={() => setShowImport(false)}
            onImported={(importedSlugs, switchedLibrary) => {
              onRefresh();
              if (!switchedLibrary && importedSlugs.length === 1 && importedSlugs[0]) {
                onSelectNovel(importedSlugs[0], "reader");
              }
            }}
          />
        )}

        {coverTarget && (
          <MediaStudioModal
            open
            slug={coverTarget.slug}
            bookTitle={coverTarget.title}
            target="cover"
            existingUrl={coverTarget.coverUrl}
            onClose={() => setCoverTarget(null)}
            onUpdated={onRefresh}
            onOpenImageSettings={() => {
              setCoverTarget(null);
              openModelSettings("image");
            }}
          />
        )}
      </Suspense>

      <ModalShell
        open={Boolean(renameTarget)}
        label="重命名小说"
        onClose={() => {
          if (!actionBusy) setRenameTarget(null);
        }}
        closeOnBackdrop={!actionBusy}
        closeOnEscape={!actionBusy}
        panelClassName="w-full max-w-sm rounded-2xl bg-white p-5 text-stone-900 shadow-2xl"
      >
        {renameTarget && (
          <form onSubmit={handleRenameSubmit}>
            <h3 className="text-base font-bold text-stone-900">重命名小说</h3>
            <p className="mt-0.5 text-xs text-stone-500">
              仅修改书名，目录标识 {renameTarget.slug} 保持不变
            </p>
            <input
              required
              autoFocus
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="mt-3 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-xl border border-stone-200 px-3.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {actionBusy ? "保存中…" : "确认重命名"}
              </button>
            </div>
          </form>
        )}
      </ModalShell>

      <ModalShell
        open={Boolean(deleteTarget)}
        label="删除小说项目"
        onClose={() => {
          if (!actionBusy) setDeleteTarget(null);
        }}
        closeOnBackdrop={!actionBusy}
        closeOnEscape={!actionBusy}
        panelClassName="w-full max-w-sm rounded-2xl bg-white p-5 text-stone-900 shadow-2xl"
      >
        {deleteTarget && (
          <div>
            <h3 className="text-base font-bold text-rose-700">删除小说项目？</h3>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              即将永久删除 <strong>《{deleteTarget.title}》</strong>（目录{" "}
              <code className="rounded bg-stone-100 px-1">{deleteTarget.slug}</code>
              ）及其全部章节、快照与审校记录。建议删除前先点击「导出整书备份」导出 `.zip`。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-stone-200 px-3.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleDeleteConfirm()}
                className="rounded-xl bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50 dark:bg-rose-600 dark:hover:bg-rose-500"
              >
                {actionBusy ? "删除中…" : "确认永久删除"}
              </button>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
}
