import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  LayoutGrid,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";
import { api } from "../../api";
import type {
  ChapterListItem,
  ForeshadowingItem,
  MemoryPayload,
  NovelEvalReportData,
  NovelOverview,
} from "../../types";

interface StoryboardViewProps {
  slug: string;
  overview: NovelOverview;
  memory: MemoryPayload;
  chapters: ChapterListItem[];
  onJumpToChapter: (num: number) => void;
}

const BEAT_META: Record<
  string,
  { label: string; badgeClass: string; dotClass: string }
> = {
  buildup: {
    label: "蓄力铺垫",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500",
  },
  payoff: {
    label: "兑现高燃",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-500",
  },
  reversal: {
    label: "意外反转",
    badgeClass: "bg-violet-50 text-violet-800 border-violet-200",
    dotClass: "bg-violet-500",
  },
  breather: {
    label: "降速喘息",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
    dotClass: "bg-sky-500",
  },
  climax_closure: {
    label: "卷末高潮",
    badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
    dotClass: "bg-rose-500",
  },
};

const FS_STATUS_META: Record<
  ForeshadowingItem["status"],
  { label: string; barClass: string; badgeClass: string }
> = {
  open: {
    label: "埋设待解",
    barClass: "bg-amber-400",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  hinted: {
    label: "已提示",
    barClass: "bg-sky-400",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
  },
  resolved: {
    label: "已回收",
    barClass: "bg-emerald-500",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  abandoned: {
    label: "已搁置",
    barClass: "bg-stone-300",
    badgeClass: "bg-stone-100 text-stone-600 border-stone-200",
  },
};

const ROLE_LABELS: Record<string, string> = {
  protagonist: "主角",
  major: "核心",
  antagonist: "反派",
  supporting: "配角",
  minor: "次要",
};

export function StoryboardView({
  slug,
  overview,
  memory,
  chapters,
  onJumpToChapter,
}: StoryboardViewProps) {
  const [beatFilter, setBeatFilter] = useState<string>("all");
  const [fsFilter, setFsFilter] = useState<"all" | "active" | "resolved">("all");
  const [evalReport, setEvalReport] = useState<NovelEvalReportData | null>(null);
  const [evalMarkdown, setEvalMarkdown] = useState<string>("");
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [volumeOpenOverrides, setVolumeOpenOverrides] = useState<Record<number, boolean>>({});

  const loadEval = useCallback(async () => {
    setEvalLoading(true);
    setEvalError(null);
    try {
      const res = await api.getNovelEval(slug);
      setEvalReport(res.report);
      setEvalMarkdown(res.markdown);
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : String(err));
    } finally {
      setEvalLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadEval();
  }, [loadEval, chapters.length]);

  const effectiveChapters = useMemo(() => {
    const summaryMap = new Map((memory.chapterSummaries ?? []).map((s) => [s.chapterNumber, s]));
    if (chapters.length > 0) {
      return chapters.map((ch) => {
        const s = summaryMap.get(ch.chapterNumber);
        return s
          ? {
              ...ch,
              summary: ch.summary || s.summary,
              keyEvents: ch.keyEvents?.length ? ch.keyEvents : s.keyEvents,
              unresolvedThreads: ch.unresolvedThreads?.length
                ? ch.unresolvedThreads
                : s.unresolvedThreads,
              emotionalBeat: ch.emotionalBeat || s.emotionalBeat,
            }
          : ch;
      });
    }
    return memory.chapterSummaries ?? [];
  }, [chapters, memory.chapterSummaries]);

  const filteredChapters = useMemo(() => {
    if (beatFilter === "all") return effectiveChapters;
    return effectiveChapters.filter((ch) => (ch.emotionalBeat || "unknown") === beatFilter);
  }, [effectiveChapters, beatFilter]);

  const volumeGroups = useMemo(() => {
    const map = new Map<number, ChapterListItem[]>();
    for (const ch of filteredChapters) {
      const v = ch.volumeNumber || 1;
      const list = map.get(v) ?? [];
      list.push(ch);
      map.set(v, list);
    }
    const outlineVolMap = new Map(
      (overview.bookOutline?.volumes ?? []).map((v) => [v.volumeNumber, v]),
    );
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([volumeNumber, items]) => ({
        volumeNumber,
        outline: outlineVolMap.get(volumeNumber),
        chapters: items.sort((a, b) => a.chapterNumber - b.chapterNumber),
      }));
  }, [filteredChapters, overview.bookOutline?.volumes]);

  const currentMaxChapter = useMemo(() => {
    const chMax = effectiveChapters.reduce((m, c) => Math.max(m, c.chapterNumber), 0);
    const fsMax = memory.foreshadowing.reduce(
      (m, f) => Math.max(m, f.plantedChapter, f.resolvedChapter ?? 0),
      0,
    );
    return Math.max(1, chMax, fsMax, overview.runState.completedChapters);
  }, [effectiveChapters, memory.foreshadowing, overview.runState.completedChapters]);

  const filteredForeshadowing = useMemo(() => {
    return memory.foreshadowing
      .filter((item) => {
        if (fsFilter === "active") return item.status === "open" || item.status === "hinted";
        if (fsFilter === "resolved") return item.status === "resolved";
        return true;
      })
      .sort((a, b) => a.plantedChapter - b.plantedChapter);
  }, [memory.foreshadowing, fsFilter]);

  const handleCopyMarkdown = async () => {
    if (!evalMarkdown) return;
    try {
      await navigator.clipboard.writeText(evalMarkdown);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  return (
    <div className="space-y-6" data-testid="storyboard-view">
      {/* 1. 分卷剧情看板 */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <LayoutGrid className="h-4 w-4 text-indigo-600" />
              分卷剧情看板
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              按卷纵览章节推进、情绪节奏与未决线索，点击任意卡片即可跳入阅读器精修。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" data-testid="storyboard-beat-filters">
            <button
              type="button"
              onClick={() => setBeatFilter("all")}
              data-testid="beat-filter-all"
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                beatFilter === "all"
                  ? "bg-stone-900 text-white"
                  : "border border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100"
              }`}
            >
              全部 ({effectiveChapters.length})
            </button>
            {Object.entries(BEAT_META).map(([key, meta]) => {
              const count = effectiveChapters.filter((c) => c.emotionalBeat === key).length;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setBeatFilter(key)}
                  data-testid={`beat-filter-${key}`}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    beatFilter === key
                      ? "bg-stone-900 text-white"
                      : "border border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                  {meta.label} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {volumeGroups.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-stone-200 bg-stone-50/70 py-10 text-center text-xs text-stone-500">
            {effectiveChapters.length === 0
              ? "尚无已写章节，完成写作后将在此自动生成分卷剧情卡片。"
              : "当前情绪筛选条件下暂无匹配章节。"}
          </div>
        ) : (
          <div className="mt-4 space-y-5">
            {volumeGroups.length > 2 && effectiveChapters.length > 40 && beatFilter === "all" && (
              <div className="flex items-center justify-between rounded-xl border border-stone-200/80 bg-stone-50/70 px-3 py-2 text-xs text-stone-600">
                <span>
                  长篇自动折叠模式：共 {volumeGroups.length} 卷 / {effectiveChapters.length} 章，默认展开最近两卷以保持流畅渲染。
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<number, boolean> = {};
                      for (const g of volumeGroups) next[g.volumeNumber] = true;
                      setVolumeOpenOverrides(next);
                    }}
                    className="rounded-lg border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-stone-50"
                  >
                    展开全部
                  </button>
                  <button
                    type="button"
                    onClick={() => setVolumeOpenOverrides({})}
                    className="rounded-lg border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-medium hover:bg-stone-50"
                  >
                    收起旧卷
                  </button>
                </div>
              </div>
            )}
            {volumeGroups.map((group, groupIdx) => {
              const autoExpanded =
                effectiveChapters.length <= 40 ||
                beatFilter !== "all" ||
                groupIdx >= Math.max(0, volumeGroups.length - 2);
              const isExpanded = volumeOpenOverrides[group.volumeNumber] ?? autoExpanded;
              return (
              <div key={group.volumeNumber} className="space-y-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setVolumeOpenOverrides((prev) => ({
                      ...prev,
                      [group.volumeNumber]: !isExpanded,
                    }))
                  }
                  className="flex w-full flex-wrap items-baseline justify-between gap-2 border-b border-stone-100 pb-1.5 text-left hover:opacity-85"
                >
                  <div className="flex items-center gap-2">
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    )}
                    <span className="rounded-md bg-stone-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                      第 {group.volumeNumber} 卷
                    </span>
                    <span className="text-xs font-semibold text-stone-800">
                      {group.outline?.title ?? `第 ${group.volumeNumber} 卷`}
                    </span>
                    {group.outline?.goal && (
                      <span className="hidden text-xs text-stone-500 sm:inline">
                        · {group.outline.goal}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-stone-400">
                    {group.chapters.length} 章 ·{" "}
                    {group.chapters
                      .reduce((s, c) => s + (c.wordCount || 0), 0)
                      .toLocaleString()}{" "}
                    字
                  </span>
                </button>

                {isExpanded && (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.chapters.map((ch) => {
                    const beat = ch.emotionalBeat ? BEAT_META[ch.emotionalBeat] : undefined;
                    return (
                      <button
                        key={ch.chapterNumber}
                        type="button"
                        onClick={() => onJumpToChapter(ch.chapterNumber)}
                        data-testid={`storyboard-card-${ch.chapterNumber}`}
                        className="group flex flex-col justify-between rounded-xl border border-stone-200 bg-stone-50/50 p-3.5 text-left transition hover:border-indigo-300 hover:bg-white hover:shadow-sm"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-stone-500">
                              第 {ch.chapterNumber} 章
                            </span>
                            <div className="flex items-center gap-1.5">
                              {beat && (
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${beat.badgeClass}`}
                                >
                                  {beat.label}
                                </span>
                              )}
                              {typeof ch.finalScore === "number" && (
                                <span className="rounded-md bg-stone-200/70 px-1.5 py-0.5 text-[10px] font-semibold text-stone-700">
                                  {ch.finalScore} 分
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="text-sm font-semibold text-stone-900 group-hover:text-indigo-700">
                            {ch.title}
                          </div>

                          {ch.summary && (
                            <p className="line-clamp-3 text-xs leading-relaxed text-stone-600">
                              {ch.summary}
                            </p>
                          )}

                          {ch.keyEvents && ch.keyEvents.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {ch.keyEvents.slice(0, 3).map((ev, idx) => (
                                <span
                                  key={idx}
                                  className="rounded bg-white px-1.5 py-0.5 text-[10px] text-stone-600 ring-1 ring-stone-200/80"
                                >
                                  {ev}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-stone-200/60 pt-2 text-[11px] text-stone-400">
                          <span>{(ch.wordCount || 0).toLocaleString()} 字</span>
                          {ch.unresolvedThreads && ch.unresolvedThreads.length > 0 ? (
                            <span className="text-amber-700">
                              {ch.unresolvedThreads.length} 条未决线索
                            </span>
                          ) : (
                            <span>无挂起线索</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. 伏笔生命周期时间轴 */}
      <section
        className="rounded-2xl border border-stone-200 bg-white p-5"
        data-testid="foreshadowing-timeline-section"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <GitBranch className="h-4 w-4 text-amber-600" />
              伏笔生命周期时间轴
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              追踪每条伏笔从埋设到回收的跨章生命周期（当前跨度：第 1 – {currentMaxChapter} 章）。
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "all", label: `全部 (${memory.foreshadowing.length})` },
                {
                  id: "active",
                  label: `未回收 (${memory.foreshadowing.filter((f) => f.status === "open" || f.status === "hinted").length})`,
                },
                {
                  id: "resolved",
                  label: `已回收 (${memory.foreshadowing.filter((f) => f.status === "resolved").length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFsFilter(opt.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  fsFilter === opt.id
                    ? "bg-stone-900 text-white"
                    : "border border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredForeshadowing.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-stone-200 bg-stone-50/70 py-8 text-center text-xs text-stone-500">
            当前筛选条件下暂无伏笔条目。
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {/* Axis ticks */}
            <div className="flex items-center justify-between px-1 text-[10px] font-medium text-stone-400">
              <span>第 1 章</span>
              {currentMaxChapter > 2 && <span>第 {Math.ceil(currentMaxChapter / 2)} 章</span>}
              <span>第 {currentMaxChapter} 章</span>
            </div>

            {filteredForeshadowing.map((fs) => {
              const meta = FS_STATUS_META[fs.status];
              const startCh = Math.max(1, fs.plantedChapter);
              const endCh =
                fs.status === "resolved" && fs.resolvedChapter
                  ? Math.max(startCh, fs.resolvedChapter)
                  : currentMaxChapter;
              const leftPct = ((startCh - 1) / currentMaxChapter) * 100;
              const widthPct = Math.max(
                4,
                ((endCh - startCh + 1) / currentMaxChapter) * 100,
              );
              const spanChapters = endCh - startCh;
              const isOverdue =
                (fs.status === "open" || fs.status === "hinted") && spanChapters >= 10;

              return (
                <div
                  key={fs.id}
                  data-testid={`foreshadowing-timeline-item-${fs.id}`}
                  className="rounded-xl border border-stone-200/80 bg-stone-50/40 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-stone-500">
                        {fs.id}
                      </span>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {isOverdue && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                          <AlertTriangle className="h-3 w-3" />
                          悬置 {spanChapters} 章
                        </span>
                      )}
                      <span className="truncate text-xs font-medium text-stone-800">
                        {fs.summary}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-stone-500">
                      <button
                        type="button"
                        onClick={() => onJumpToChapter(startCh)}
                        className="rounded bg-white px-1.5 py-0.5 ring-1 ring-stone-200 hover:text-indigo-700"
                      >
                        埋设：第 {startCh} 章
                      </button>
                      {fs.status === "resolved" && fs.resolvedChapter ? (
                        <button
                          type="button"
                          onClick={() => onJumpToChapter(fs.resolvedChapter!)}
                          className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"
                        >
                          回收：第 {fs.resolvedChapter} 章
                        </button>
                      ) : (
                        <span className="text-stone-400">
                          {fs.targetResolveVolume
                            ? `计划第 ${fs.targetResolveVolume} 卷回收`
                            : "持续追踪中"}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Lifecycle bar */}
                  <div className="relative mt-2.5 h-3 w-full overflow-hidden rounded-full bg-stone-200/70">
                    <div
                      className={`absolute top-0 h-full rounded-full transition-all ${meta.barClass}`}
                      style={{
                        left: `${Math.min(96, leftPct)}%`,
                        width: `${Math.min(100 - Math.min(96, leftPct), widthPct)}%`,
                      }}
                      title={`第 ${startCh} 章 → 第 ${endCh} 章`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Eval 2.0：声线区分度与角色戏份分布（0-Token） */}
      <section
        className="rounded-2xl border border-stone-200 bg-white p-5"
        data-testid="eval2-panel"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
              <Sparkles className="h-4 w-4 text-violet-600" />
              Eval 2.0 声线区分度与角色戏份体检（0-Token）
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              纯本地确定性分析全书对白归属、声线节奏差异与角色出场分布，不消耗任何模型 Token。
            </p>
          </div>
          <div className="flex items-center gap-2">
            {evalMarkdown && (
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                {copiedMd ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    已复制报告
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    复制 Markdown
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadEval()}
              disabled={evalLoading}
              className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-60"
            >
              {evalLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              刷新体检
            </button>
          </div>
        </div>

        {evalError && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            加载 Eval 2.0 报告失败：{evalError}
          </div>
        )}

        {!evalReport && evalLoading && (
          <div className="mt-6 flex items-center justify-center gap-2 py-8 text-xs text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在执行全书 0-Token 声线与戏份体检...
          </div>
        )}

        {evalReport && (
          <div className="mt-4 space-y-5">
            {/* KPI Row */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5">
                <div className="text-[11px] font-medium text-stone-500">角色声线区分度</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span
                    className={`text-2xl font-bold ${
                      evalReport.voiceDistinctiveness.score >= 70
                        ? "text-emerald-700"
                        : evalReport.voiceDistinctiveness.score >= 55
                          ? "text-amber-700"
                          : "text-rose-700"
                    }`}
                    data-testid="eval2-voice-score"
                  >
                    {evalReport.voiceDistinctiveness.score}
                  </span>
                  <span className="text-xs text-stone-400">/ 100</span>
                </div>
                <div className="mt-1 text-[11px] text-stone-500">
                  已归属 {evalReport.voiceDistinctiveness.attributedDialogueLines} /{" "}
                  {evalReport.voiceDistinctiveness.totalDialogueLines} 句对白（
                  {Math.round(evalReport.voiceDistinctiveness.attributionRate * 100)}%）
                </div>
              </div>

              <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5">
                <div className="text-[11px] font-medium text-stone-500">实时 Linter 均分</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-stone-900">
                    {evalReport.quality.avgFreshLintScore}
                  </span>
                  <span className="text-xs text-stone-400">
                    最低 {evalReport.quality.minFreshLintScore}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-stone-500">
                  Tier-1 套话 {evalReport.quality.per10kWords.tier1Cliches} / 万字
                </div>
              </div>

              <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5">
                <div className="text-[11px] font-medium text-stone-500">情绪爽点/反转占比</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-stone-900">
                    {Math.round(evalReport.pacing.payoffOrReversalRatio * 100)}%
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-stone-500">
                  最长连续铺垫 {evalReport.pacing.maxConsecutiveBuildup} 章
                </div>
              </div>

              <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5">
                <div className="text-[11px] font-medium text-stone-500">伏笔回收率</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-stone-900">
                    {Math.round(evalReport.consistency.foreshadowingResolutionRate * 100)}%
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-stone-500">
                  已回收 {evalReport.consistency.foreshadowingResolved} /{" "}
                  {evalReport.consistency.foreshadowingTotal} 条
                </div>
              </div>
            </div>

            {/* Voice & Presence 2-column grid */}
            <div className="grid gap-4 lg:grid-cols-2">
              {/* Voice Distinctiveness Speakers */}
              <div className="rounded-xl border border-stone-200/80 p-4">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                  <MessageSquareText className="h-3.5 w-3.5 text-violet-600" />
                  主要角色对白声线画像
                </h3>
                {evalReport.voiceDistinctiveness.speakers.length === 0 ? (
                  <p className="mt-3 text-xs text-stone-400">
                    暂未检测到可归属的角色对白（请确认人物档案已建立且正文含规范引号对白）。
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {evalReport.voiceDistinctiveness.speakers.slice(0, 6).map((sp) => (
                      <div
                        key={sp.name}
                        className="rounded-lg border border-stone-100 bg-stone-50/60 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-stone-900">{sp.name}</span>
                            <span className="rounded bg-stone-200/70 px-1.5 py-0.5 text-[10px] text-stone-600">
                              {ROLE_LABELS[sp.role] ?? sp.role}
                            </span>
                          </div>
                          <span className="text-[11px] font-medium text-stone-600">
                            {sp.dialogueLines} 句（{Math.round(sp.dialogueShare * 100)}%）
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-stone-500">
                          <span>句均 {sp.avgUtteranceChars} 字</span>
                          <span>疑问 {Math.round(sp.questionRatio * 100)}%</span>
                          <span>感叹 {Math.round(sp.exclamationRatio * 100)}%</span>
                          <span>词汇多样 {Math.round(sp.lexicalDiversity * 100)}%</span>
                        </div>
                        {sp.sampleLine && (
                          <p className="mt-1.5 truncate text-[11px] italic text-stone-500">
                            “{sp.sampleLine}”
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Character Presence Distribution */}
              <div className="rounded-xl border border-stone-200/80 p-4">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                  <Users className="h-3.5 w-3.5 text-indigo-600" />
                  角色戏份与出场分布
                </h3>
                {evalReport.characterPresence.length === 0 ? (
                  <p className="mt-3 text-xs text-stone-400">暂无角色档案数据。</p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {evalReport.characterPresence.slice(0, 8).map((cp) => {
                      const pct = Math.round(cp.appearanceRate * 100);
                      return (
                        <div key={cp.name} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-stone-900">{cp.name}</span>
                              <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                                {ROLE_LABELS[cp.role] ?? cp.role}
                              </span>
                            </div>
                            <span className="text-[11px] text-stone-500">
                              {cp.chaptersAppeared} 章（{pct}%）· 提及 {cp.mentionCount} 次
                              {cp.firstChapter !== null && cp.lastChapter !== null
                                ? ` · 第${cp.firstChapter}-${cp.lastChapter}章`
                                : ""}
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
                            <div
                              className="h-full rounded-full bg-indigo-500 transition-all"
                              style={{ width: `${Math.max(cp.chaptersAppeared > 0 ? 4 : 0, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Findings */}
            {evalReport.findings.length > 0 && (
              <div className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5">
                <div className="text-xs font-semibold text-stone-800">自动诊断结论</div>
                <ul className="mt-1.5 space-y-1 text-xs text-stone-600">
                  {evalReport.findings.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
