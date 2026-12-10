import { useEffect, useState } from "react";
import {
  Archive,
  ArrowDownCircle,
  Bookmark,
  BookOpen,
  CheckCircle2,
  Coins,
  Cpu,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import type { AppUpdaterController } from "../hooks/useAppUpdater";
import { usePwaInstall } from "../hooks/usePwaInstall";
import {
  formatRelativeReadTime,
  loadLastReadSlug,
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
} from "../readingProgress";
import type {
  DefaultModelProfile,
  HealthInfo,
  NovelListItem,
  ProviderPreset,
  ReadingProgress,
} from "../types";
import { ImportDraftModal } from "./ImportDraftModal";
import { LibrarySettingsModal } from "./LibrarySettingsModal";
import { MediaStudioModal } from "./MediaStudioModal";
import { ModelSettingsModal } from "./ModelSettingsModal";
import { PwaInstallModal } from "./PwaInstallModal";
import { QrPairingModal } from "./QrPairingModal";
import { UpdateBanner } from "./UpdateBanner";

interface BookshelfViewProps {
  health: HealthInfo | null;
  novels: NovelListItem[];
  loading: boolean;
  updater: AppUpdaterController;
  onRefresh: () => void;
  onSelectNovel: (slug: string, initialTab?: "reader" | "run") => void;
}

const GENRE_PRESETS = [
  "都市悬疑",
  "高燃仙侠",
  "低魔奇幻",
  "近未来科幻",
  "古风权谋",
  "无限流惊悚",
];

function slugifySuggestion(input: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 32);
  return `story-${Date.now().toString(36).slice(-5)}`;
}

export function BookshelfView({
  health,
  novels,
  loading,
  updater,
  onRefresh,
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
  const [coverTarget, setCoverTarget] = useState<NovelListItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<NovelListItem | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<NovelListItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [globalProviders, setGlobalProviders] = useState<ProviderPreset[]>([]);
  const [modelProfile, setModelProfile] = useState<DefaultModelProfile>({
    fastProvider: "deepseek",
    fastModel: "deepseek-chat",
    fastThinking: false,
    proProvider: "deepseek",
    proModel: "deepseek-reasoner",
    proThinking: true,
  });

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [genre, setGenre] = useState("都市悬疑");
  const [premise, setPremise] = useState("");
  const [targetTotalChapters, setTargetTotalChapters] = useState(30);
  const [chaptersPerVolume, setChaptersPerVolume] = useState(15);
  const [volumeClosingWindow, setVolumeClosingWindow] = useState(1);
  const [openEnding, setOpenEnding] = useState(false);
  const [pov, setPov] = useState<"third_limited" | "first_person">("third_limited");
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(5);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProviderSettings = async () => {
    try {
      const res = await api.getGlobalProviders();
      setGlobalProviders(res.providers);
      setModelProfile(res.defaults);
    } catch {
      // ignore if offline
    }
  };

  useEffect(() => {
    if (showCreate) {
      void loadProviderSettings();
    }
  }, [showCreate]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const finalSlug = (slug.trim() || slugifySuggestion(title)).toLowerCase();
    if (!/^[a-z0-9-]+$/.test(finalSlug)) {
      setError("项目标识（slug）只能包含小写英文字母、数字和连字符 -");
      return;
    }
    setSubmitting(true);
    try {
      await api.createNovel({
        slug: finalSlug,
        title: title.trim(),
        genre: genre.trim(),
        premise: premise.trim(),
        targetTotalChapters,
        chaptersPerVolume,
        volumeClosingWindow,
        openEnding,
        pov,
        fastProvider: modelProfile.fastProvider,
        fastModel: modelProfile.fastModel,
        fastThinking: modelProfile.fastThinking,
        proProvider: modelProfile.proProvider,
        proModel: modelProfile.proModel,
        proThinking: modelProfile.proThinking,
        maxBudgetUsd,
      });
      setShowCreate(false);
      onRefresh();
      onSelectNovel(finalSlug, "run");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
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
      alert(err instanceof Error ? err.message : String(err));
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
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <UpdateBanner updater={updater} />
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-stone-50/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-900 text-amber-400 shadow-sm">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-stone-900 sm:text-lg">
                Story Forge · 墨工坊
              </h1>
              <p className="text-xs text-stone-500">本地优先 · 跨端中长篇 AI 小说创作台</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => openModelSettings("providers")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                hasAnyRemoteKey
                  ? "border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80"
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
            <button
              type="button"
              onClick={() => setShowLibrarySettings(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
              title="手机 / 平板扫码直连局域网追更 (PWA)"
            >
              <QrCode className="h-3.5 w-3.5 text-stone-600" />
              <span className="hidden lg:inline">手机扫码</span>
            </button>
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
                className={`items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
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
              onClick={() => void updater.checkForUpdates()}
              disabled={updater.checking}
              className="relative inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-60"
              title={`当前版本 v${updater.currentVersion}，点击检查更新`}
            >
              {updater.checking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-500" />
              ) : (
                <ArrowDownCircle
                  className={`h-3.5 w-3.5 ${hasPendingUpdate ? "text-emerald-600" : "text-stone-500"}`}
                />
              )}
              <span className="hidden lg:inline">
                {updater.checking ? "检查中…" : `v${updater.currentVersion}`}
              </span>
              {hasPendingUpdate && (
                <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
              )}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg border border-stone-200 bg-white p-2 text-stone-600 hover:bg-stone-100"
              title="刷新书架"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
              title="导入本地小说文件夹（单本 / 多本 novels 目录 / 散章）或单文件草稿续写"
            >
              <FileUp className="h-3.5 w-3.5 text-amber-600" />
              <span className="hidden sm:inline">导入续写</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSlug(`story-${Date.now().toString(36).slice(-5)}`);
                setShowCreate(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white shadow-sm hover:bg-stone-800 sm:px-3.5 sm:text-sm"
            >
              <Plus className="h-4 w-4" />
              <span>新建</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {health?.novelsRootDir && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-white px-3.5 py-2 text-xs text-stone-600">
            <div className="flex min-w-0 items-center gap-2">
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span className="shrink-0 text-stone-500">当前书库：</span>
              <code className="truncate font-mono text-[11px] text-stone-700">
                {health.novelsRootDir}
              </code>
            </div>
            <button
              type="button"
              onClick={() => setShowLibrarySettings(true)}
              className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-50 hover:text-amber-900"
            >
              切换目录
            </button>
          </div>
        )}
        {health && !hasAnyRemoteKey && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950">
            <div className="flex items-center gap-2.5">
              <Cpu className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                尚未配置云端模型 API Key。支持 <strong>DeepSeek / OpenAI / Gemini / 通义千问 / Kimi / 智谱 / 豆包 / 硅基流动 / OpenRouter / 本地 Ollama</strong> 及任意 OpenAI 兼容中转站，界面内保存即生效（无需改 .env 或重启）。
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowModelSettings(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
            >
              <KeyRound className="h-3.5 w-3.5" />
              立即配置模型
            </button>
          </div>
        )}
        {novels.length > 0 &&
          (() => {
            const lastSlug = loadLastReadSlug();
            let bestResume: { novel: NovelListItem; progress: ReadingProgress } | null = null;
            for (const n of novels) {
              if (n.completedChapters === 0) continue;
              const p = resolveLatestReadingProgress(n.readingProgress, loadLocalReadingProgress(n.slug));
              if (!p) continue;
              const pTime = Date.parse(p.updatedAt) || 0;
              const bestTime = bestResume ? Date.parse(bestResume.progress.updatedAt) || 0 : -1;
              if (
                !bestResume ||
                pTime > bestTime ||
                (pTime === bestTime && n.slug === lastSlug)
              ) {
                bestResume = { novel: n, progress: p };
              }
            }
            if (!bestResume) return null;
            const { novel: resumeNovel, progress: rp } = bestResume;
            const relTime = formatRelativeReadTime(rp.updatedAt);
            return (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
                <div className="flex min-w-0 items-center gap-2.5 text-xs text-stone-700">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/80">
                    <Bookmark className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-stone-400">上次阅读</span>
                      <span className="truncate font-bold text-stone-900">《{resumeNovel.title}》</span>
                      {relTime && <span className="text-[11px] text-stone-400">· {relTime}</span>}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-stone-500">
                      第 {rp.chapterNumber} 章{rp.chapterTitle ? ` ${rp.chapterTitle}` : ""} · 已读{" "}
                      <strong className="text-amber-700">{rp.scrollPercent}%</strong>
                      {rp.audioParagraphIndex !== undefined && rp.audioParagraphIndex > 0
                        ? ` · 听书至第 ${rp.audioParagraphIndex + 1} 段`
                        : ""}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectNovel(resumeNovel.slug, "reader")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  继续阅读
                </button>
              </div>
            );
          })()}

        {novels.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
            <Sparkles className="mb-3 h-10 w-10 text-amber-500" />
            <h2 className="text-lg font-semibold text-stone-800">当前书库里还没有小说</h2>
            <p className="mt-1 max-w-lg text-sm text-stone-500">
              你可以新建一本小说，或直接导入本地已有小说文件夹（完整墨工坊项目 / 章节目录），也可以把书库目录直接切换到已有 <code className="rounded bg-stone-100 px-1 text-xs">novels/</code> 文件夹。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSlug(`story-${Date.now().toString(36).slice(-5)}`);
                  setShowCreate(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
              >
                <Plus className="h-4 w-4" />
                新建小说
              </button>
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
              >
                <FileUp className="h-4 w-4 text-amber-600" />
                导入文件夹 / 草稿
              </button>
              <button
                type="button"
                onClick={() => setShowLibrarySettings(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <FolderOpen className="h-4 w-4 text-amber-700" />
                切换本地书库目录
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {novels.map((novel) => {
              const pct = Math.min(
                100,
                Math.round((novel.completedChapters / Math.max(1, novel.targetTotalChapters)) * 100),
              );
              const isRunning = novel.job?.status === "running";
              const isDone = novel.completedChapters >= novel.targetTotalChapters;
              const readProgress =
                novel.completedChapters > 0
                  ? resolveLatestReadingProgress(
                      novel.readingProgress,
                      loadLocalReadingProgress(novel.slug),
                    )
                  : null;

              return (
                <div
                  key={novel.slug}
                  onClick={() => onSelectNovel(novel.slug, "reader")}
                  className="group flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs transition hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-md"
                >
                  {/* Cover art header */}
                  <div className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-stone-900 via-stone-800 to-amber-950">
                    {novel.coverUrl ? (
                      <img
                        src={novel.coverUrl}
                        alt={novel.title}
                        className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col justify-between p-4 text-white/90">
                        <div className="flex items-center justify-between">
                          <span className="rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-medium backdrop-blur-xs">
                            {novel.genre}
                          </span>
                          <span className="font-mono text-[10px] text-amber-300/80">{novel.slug}</span>
                        </div>
                        <div className="font-serif text-xl font-bold tracking-wide text-amber-50 drop-shadow-xs">
                          《{novel.title}》
                        </div>
                      </div>
                    )}
                    {novel.coverUrl && (
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCoverTarget(novel);
                      }}
                      className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-medium text-white opacity-90 backdrop-blur-xs transition hover:bg-black/80 sm:opacity-0 sm:group-hover:opacity-100"
                      title="AI 配封面或上传自定义封面"
                    >
                      <ImageIcon className="h-3 w-3 text-amber-300" />
                      {novel.coverUrl ? "换封面" : "配封面"}
                    </button>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center rounded-md bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700">
                          {novel.genre}
                        </span>
                        {isRunning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            创作中
                          </span>
                        ) : isDone ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                            <CheckCircle2 className="h-3 w-3" />
                            已完结
                          </span>
                        ) : (
                          <span className="text-xs text-stone-400">连载中</span>
                        )}
                      </div>

                      <h2 className="mt-2.5 text-lg font-bold tracking-tight text-stone-900 group-hover:text-amber-700">
                        《{novel.title}》
                      </h2>
                      <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-stone-600 sm:text-sm">
                        {novel.premise}
                      </p>
                    </div>

                    <div className="mt-4 border-t border-stone-100 pt-3.5">
                      <div className="flex items-center justify-between text-xs text-stone-600">
                        <span>
                          进度 <strong>{novel.completedChapters}</strong> / {novel.targetTotalChapters} 章
                        </span>
                        <span>{(novel.totalWords / 10000).toFixed(2)} 万字</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isDone ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      {readProgress && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-900 ring-1 ring-amber-200/70">
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            <Bookmark className="h-3 w-3 shrink-0 text-amber-600" />
                            <span className="truncate">
                              读至第 {readProgress.chapterNumber} 章
                              {readProgress.chapterTitle ? ` · ${readProgress.chapterTitle}` : ""}
                            </span>
                          </span>
                          <span className="shrink-0 font-semibold text-amber-700">
                            {readProgress.scrollPercent}%
                          </span>
                        </div>
                      )}

                      <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
                        <span>未回收伏笔：{novel.openForeshadowing} 条</span>
                        <span className="inline-flex items-center gap-1">
                          <Coins className="h-3.5 w-3.5 text-stone-400" />$
                          {novel.estimatedCostUsd.toFixed(3)}
                        </span>
                      </div>

                      {/* Quick card management actions */}
                      <div
                        className="mt-3 flex items-center justify-end gap-1 border-t border-stone-100 pt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(novel);
                            setRenameInput(novel.title);
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="重命名书名"
                        >
                          <Pencil className="h-3 w-3" />
                          改名
                        </button>
                        <a
                          href={api.backupUrl(novel.slug)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="导出整书完整备份 (.zip)"
                        >
                          <Archive className="h-3 w-3" />
                          备份
                        </a>
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => setDeleteTarget(novel)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                          title="删除此项目"
                        >
                          <Trash2 className="h-3 w-3" />
                          删除
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div>
                <h2 className="text-lg font-bold text-stone-900">新建中长篇小说项目</h2>
                <p className="text-xs text-stone-500">
                  初始化将由 Architect 自动生成世界观、文风规范、总纲、卷一与角色声线
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-4 space-y-4">
              {error && (
                <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">书名 *</label>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：霓虹当铺"
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">
                    目录标识 slug（英文/数字/-）*
                  </label>
                  <input
                    required
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase())}
                    placeholder="neon-pawnshop"
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-sm focus:border-stone-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">题材</label>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {GENRE_PRESETS.map((g) => (
                    <button
                      type="button"
                      key={g}
                      onClick={() => setGenre(g)}
                      className={`rounded-full px-2.5 py-1 text-xs transition ${
                        genre === g
                          ? "bg-stone-900 text-white"
                          : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
                <input
                  required
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">
                  核心创意种子与主线卖点 *
                </label>
                <textarea
                  required
                  rows={3}
                  value={premise}
                  onChange={(e) => setPremise(e.target.value)}
                  placeholder="一句话或一段话描述主角身份、核心冲突、爽点与世界规则代价..."
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">预计总章</label>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={targetTotalChapters}
                    onChange={(e) => setTargetTotalChapters(Number(e.target.value))}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">每卷章数</label>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    value={chaptersPerVolume}
                    onChange={(e) => setChaptersPerVolume(Number(e.target.value))}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">卷收官窗口</label>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={volumeClosingWindow}
                    onChange={(e) => setVolumeClosingWindow(Number(e.target.value))}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-700">预算上限($)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0.5}
                    value={maxBudgetUsd}
                    onChange={(e) => setMaxBudgetUsd(Number(e.target.value))}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-stone-50 px-3.5 py-2.5 text-sm">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-stone-600">视角：</span>
                  <label className="inline-flex items-center gap-1 text-xs">
                    <input
                      type="radio"
                      checked={pov === "third_limited"}
                      onChange={() => setPov("third_limited")}
                    />
                    第三人称限知
                  </label>
                  <label className="inline-flex items-center gap-1 text-xs">
                    <input
                      type="radio"
                      checked={pov === "first_person"}
                      onChange={() => setPov("first_person")}
                    />
                    第一人称
                  </label>
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs text-stone-700">
                  <input
                    type="checkbox"
                    checked={openEnding}
                    onChange={(e) => setOpenEnding(e.target.checked)}
                  />
                  终卷允许开放尾声
                </label>
              </div>

              {/* Model selection for the new novel */}
              <div className="space-y-2.5 rounded-xl border border-stone-200 bg-stone-50/80 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                    <Cpu className="h-3.5 w-3.5 text-amber-600" />
                    本书模型方案（支持跨厂商混搭）
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowModelSettings(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:text-amber-900"
                  >
                    <KeyRound className="h-3 w-3" />
                    管理 API Key / 自定义厂商
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-stone-600">
                      规划 / 审校档（Architect · Critic）
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={modelProfile.proProvider}
                        onChange={(e) => {
                          const pid = e.target.value;
                          const p = globalProviders.find((x) => x.id === pid);
                          const suggested =
                            p?.suggestedModels[1] ?? p?.suggestedModels[0] ?? modelProfile.proModel;
                          setModelProfile((prev) => ({
                            ...prev,
                            proProvider: pid,
                            proModel: suggested,
                            proThinking: /reasoner|r1|o3|o1|thinking/i.test(suggested),
                          }));
                        }}
                        className="w-28 shrink-0 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
                      >
                        {(globalProviders.length > 0
                          ? globalProviders
                          : [{ id: "deepseek", label: "DeepSeek", envDetected: true, baseURL: "", apiKeyEnv: "", suggestedModels: ["deepseek-chat", "deepseek-reasoner"] }]
                        ).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.id} {p.envDetected ? "✓" : "⚠"}
                          </option>
                        ))}
                      </select>
                      <input
                        list="create-pro-models"
                        value={modelProfile.proModel}
                        onChange={(e) =>
                          setModelProfile((prev) => ({ ...prev, proModel: e.target.value }))
                        }
                        className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 font-mono text-xs"
                        placeholder="模型名"
                      />
                      <datalist id="create-pro-models">
                        {(
                          globalProviders.find((x) => x.id === modelProfile.proProvider)
                            ?.suggestedModels ?? []
                        ).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-stone-600">
                      主力写作档（Writer · Outliner）
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={modelProfile.fastProvider}
                        onChange={(e) => {
                          const pid = e.target.value;
                          const p = globalProviders.find((x) => x.id === pid);
                          const suggested = p?.suggestedModels[0] ?? modelProfile.fastModel;
                          setModelProfile((prev) => ({
                            ...prev,
                            fastProvider: pid,
                            fastModel: suggested,
                            fastThinking: false,
                          }));
                        }}
                        className="w-28 shrink-0 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
                      >
                        {(globalProviders.length > 0
                          ? globalProviders
                          : [{ id: "deepseek", label: "DeepSeek", envDetected: true, baseURL: "", apiKeyEnv: "", suggestedModels: ["deepseek-chat", "deepseek-reasoner"] }]
                        ).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.id} {p.envDetected ? "✓" : "⚠"}
                          </option>
                        ))}
                      </select>
                      <input
                        list="create-fast-models"
                        value={modelProfile.fastModel}
                        onChange={(e) =>
                          setModelProfile((prev) => ({ ...prev, fastModel: e.target.value }))
                        }
                        className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 font-mono text-xs"
                        placeholder="模型名"
                      />
                      <datalist id="create-fast-models">
                        {(
                          globalProviders.find((x) => x.id === modelProfile.fastProvider)
                            ?.suggestedModels ?? []
                        ).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-stone-200 px-4 py-2 text-sm text-stone-600 hover:bg-stone-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  创建并自动初始化蓝本
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ModelSettingsModal
        open={showModelSettings}
        initialTab={modelSettingsTab}
        onClose={() => setShowModelSettings(false)}
        onChanged={() => {
          onRefresh();
          void loadProviderSettings();
        }}
      />

      <QrPairingModal open={showQr} onClose={() => setShowQr(false)} />
      <PwaInstallModal open={showPwaInstall} pwa={pwa} onClose={() => setShowPwaInstall(false)} />

      <LibrarySettingsModal
        open={showLibrarySettings}
        onClose={() => setShowLibrarySettings(false)}
        onChanged={onRefresh}
      />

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

      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
          >
            <h3 className="text-base font-bold text-stone-900">重命名小说</h3>
            <p className="mt-0.5 text-xs text-stone-500">仅修改书名，目录标识 {renameTarget.slug} 保持不变</p>
            <input
              required
              autoFocus
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="mt-3 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-lg border border-stone-200 px-3.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {actionBusy ? "保存中…" : "确认重命名"}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-base font-bold text-rose-700">删除小说项目？</h3>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              即将永久删除 <strong>《{deleteTarget.title}》</strong>（目录 <code className="rounded bg-stone-100 px-1">{deleteTarget.slug}</code>）及其全部章节、快照与审校记录。建议删除前先点击「备份」导出 `.zip`。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-stone-200 px-3.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleDeleteConfirm()}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {actionBusy ? "删除中…" : "确认永久删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
