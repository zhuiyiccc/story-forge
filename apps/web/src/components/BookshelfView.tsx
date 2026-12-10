import { useState } from "react";
import {
  ArrowDownCircle,
  BookOpen,
  CheckCircle2,
  Coins,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Wifi,
  X,
} from "lucide-react";
import { api } from "../api";
import type { AppUpdaterController } from "../hooks/useAppUpdater";
import type { HealthInfo, NovelListItem } from "../types";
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

          <div className="flex items-center gap-2">
            {health && (
              <span
                className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                  health.hasDeepSeekKey
                    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                    : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                }`}
              >
                <Wifi className="h-3.5 w-3.5" />
                {health.hasDeepSeekKey ? "DeepSeek Key 已就绪" : "未检测到 DEEPSEEK_API_KEY"}
              </span>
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
              <span className="hidden sm:inline">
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
              onClick={() => {
                setSlug(`story-${Date.now().toString(36).slice(-5)}`);
                setShowCreate(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-stone-800"
            >
              <Plus className="h-4 w-4" />
              <span>新建小说</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {novels.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
            <Sparkles className="mb-3 h-10 w-10 text-amber-500" />
            <h2 className="text-lg font-semibold text-stone-800">书架还是空的</h2>
            <p className="mt-1 max-w-md text-sm text-stone-500">
              点击右上角「新建小说」，输入一句创意种子，系统会自动为你生成世界观、文风规范、分卷大纲和带独立声线的角色档案。
            </p>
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

              return (
                <div
                  key={novel.slug}
                  onClick={() => onSelectNovel(novel.slug, "reader")}
                  className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-stone-200 bg-white p-5 shadow-xs transition hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-md"
                >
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

                    <h2 className="mt-3 text-xl font-bold tracking-tight text-stone-900 group-hover:text-amber-700">
                      《{novel.title}》
                    </h2>
                    <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-stone-600">
                      {novel.premise}
                    </p>
                  </div>

                  <div className="mt-5 border-t border-stone-100 pt-4">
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

                    <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
                      <span>未回收伏笔：{novel.openForeshadowing} 条</span>
                      <span className="inline-flex items-center gap-1">
                        <Coins className="h-3.5 w-3.5 text-stone-400" />$
                        {novel.estimatedCostUsd.toFixed(3)}
                      </span>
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
    </div>
  );
}
