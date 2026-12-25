import { useMemo, useState } from "react";
import { Activity, BookOpen, Coins, Flame, Sparkles, TrendingUp } from "lucide-react";
import type { ChapterListItem, MemoryPayload, NovelOverview } from "../types";

interface AnalyticsDashboardProps {
  overview: NovelOverview;
  memory: MemoryPayload;
  onJumpToChapter: (num: number) => void;
}

const EMO_META: Record<string, { label: string; color: string; dot: string }> = {
  buildup: { label: "蓄力铺垫", color: "#f59e0b", dot: "bg-amber-500" },
  payoff: { label: "兑现高燃", color: "#10b981", dot: "bg-emerald-500" },
  breather: { label: "降速喘息", color: "#0ea5e9", dot: "bg-sky-500" },
  reversal: { label: "意外反转", color: "#8b5cf6", dot: "bg-violet-500" },
  climax_closure: { label: "卷末高潮", color: "#f43f5e", dot: "bg-rose-500" },
};

export function AnalyticsDashboard({
  overview,
  memory,
  onJumpToChapter,
}: AnalyticsDashboardProps) {
  const [hoveredCh, setHoveredCh] = useState<ChapterListItem | null>(null);
  const [windowMode, setWindowMode] = useState<"recent50" | "all" | number>("recent50");
  const chapters = overview.chapters;
  const distinctVolumes = useMemo(
    () => Array.from(new Set(chapters.map((c) => c.volumeNumber || 1))).sort((a, b) => a - b),
    [chapters],
  );
  const chartChapters = useMemo(
    () =>
      chapters.length <= 50 || windowMode === "all"
        ? chapters
        : windowMode === "recent50"
          ? chapters.slice(-50)
          : chapters.filter((c) => (c.volumeNumber || 1) === windowMode),
    [chapters, windowMode],
  );

  const {
    scoredChapters,
    hookPullChapters,
    avgFinal,
    avgLint,
    avgNat,
    avgHookPull,
  } = useMemo(() => {
    const scored = chapters.filter((c) => typeof c.finalScore === "number");
    const lint = chapters.filter((c) => typeof c.linterScore === "number");
    const nat = chapters.filter((c) => typeof c.naturalnessScore === "number");
    const hookPull = chapters.filter((c) => typeof c.hookPullScore === "number");
    const mean = (list: ChapterListItem[], pick: (c: ChapterListItem) => number) =>
      list.length > 0 ? (list.reduce((sum, c) => sum + pick(c), 0) / list.length).toFixed(1) : "—";
    return {
      scoredChapters: scored,
      hookPullChapters: hookPull,
      avgFinal: mean(scored, (c) => c.finalScore ?? 0),
      avgLint: mean(lint, (c) => c.linterScore ?? 0),
      avgNat: mean(nat, (c) => c.naturalnessScore ?? 0),
      avgHookPull: mean(hookPull, (c) => c.hookPullScore ?? 0),
    };
  }, [chapters]);

  const totalWords = overview.stats.totalWords;
  const avgWords = chapters.length > 0 ? Math.round(totalWords / chapters.length) : 0;
  const usage = overview.runState.usage;
  const cacheRate =
    usage.totalPromptTokens > 0
      ? Math.round((usage.totalCacheHitTokens / usage.totalPromptTokens) * 100)
      : 0;
  const fsTotal = overview.stats.foreshadowingTotal;
  const fsResolved = overview.stats.foreshadowingResolved;
  const fsRate = fsTotal > 0 ? Math.round((fsResolved / fsTotal) * 100) : 0;

  // Quality line chart geometry
  const W = 720;
  const H = 220;
  const PAD_L = 38;
  const PAD_R = 20;
  const PAD_T = 18;
  const PAD_B = 28;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const minY = 50;
  const maxY = 100;
  const xFor = (idx: number, count: number) =>
    count <= 1 ? PAD_L + plotW / 2 : PAD_L + (idx / (count - 1)) * plotW;
  const yFor = (val: number) =>
    PAD_T + plotH - ((Math.max(minY, Math.min(maxY, val)) - minY) / (maxY - minY)) * plotH;

  // Bucket 500–2,000 chapter line charts to <= 120 SVG points so hover/render stays < 2ms
  const lineChapters = useMemo<ChapterListItem[]>(() => {
    if (chartChapters.length <= 120) return chartChapters;
    const step = Math.ceil(chartChapters.length / 120);
    const avgNullable = (slice: ChapterListItem[], pick: (c: ChapterListItem) => number | null | undefined) => {
      const nums = slice.map(pick).filter((v): v is number => typeof v === "number");
      if (nums.length === 0) return null;
      return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
    };
    return Array.from({ length: Math.ceil(chartChapters.length / step) }, (_, bIdx) => {
      const slice = chartChapters.slice(bIdx * step, (bIdx + 1) * step);
      const last = slice[slice.length - 1]!;
      const first = slice[0]!;
      return {
        ...last,
        title:
          first.chapterNumber === last.chapterNumber
            ? last.title
            : `第${first.chapterNumber}–${last.chapterNumber}章均值（末章：${last.title}）`,
        wordCount: Math.round(slice.reduce((s, c) => s + c.wordCount, 0) / slice.length),
        finalScore: avgNullable(slice, (c) => c.finalScore),
        linterScore: avgNullable(slice, (c) => c.linterScore),
        naturalnessScore: avgNullable(slice, (c) => c.naturalnessScore),
        hookPullScore: avgNullable(slice, (c) => c.hookPullScore) ?? undefined,
      };
    });
  }, [chartChapters]);

  const { lintPath, natPath, hookPath, finalPath } = useMemo(() => {
    const buildPath = (getter: (c: ChapterListItem) => number | null) => {
      const pts: string[] = [];
      lineChapters.forEach((c, idx) => {
        const v = getter(c);
        if (typeof v !== "number") return;
        pts.push(
          `${pts.length === 0 ? "M" : "L"} ${xFor(idx, lineChapters.length).toFixed(1)} ${yFor(v).toFixed(1)}`,
        );
      });
      return pts.join(" ");
    };
    return {
      lintPath: buildPath((c) => c.linterScore),
      natPath: buildPath((c) => c.naturalnessScore),
      hookPath: buildPath((c) => c.hookPullScore ?? null),
      finalPath: buildPath((c) => c.finalScore),
    };
  }, [lineChapters]);

  const { maxWords, barItems } = useMemo(() => {
    const computedMaxWords = Math.max(3500, ...chartChapters.map((c) => c.wordCount));
    const barStep = chartChapters.length > 100 ? Math.ceil(chartChapters.length / 100) : 1;
    const items =
      barStep === 1
        ? chartChapters.map((c) => ({
            key: String(c.chapterNumber),
            jumpChapter: c.chapterNumber,
            label: String(c.chapterNumber),
            wordCount: c.wordCount,
            emotionalBeat: c.emotionalBeat,
            titleText: `第 ${c.chapterNumber} 章《${c.title}》 · ${c.wordCount} 字`,
          }))
        : Array.from({ length: Math.ceil(chartChapters.length / barStep) }, (_, bIdx) => {
            const slice = chartChapters.slice(bIdx * barStep, (bIdx + 1) * barStep);
            const first = slice[0]!;
            const last = slice[slice.length - 1]!;
            const avgBucketWords = Math.round(
              slice.reduce((sum, c) => sum + c.wordCount, 0) / slice.length,
            );
            return {
              key: `${first.chapterNumber}-${last.chapterNumber}`,
              jumpChapter: last.chapterNumber,
              label:
                first.chapterNumber === last.chapterNumber
                  ? String(first.chapterNumber)
                  : `${first.chapterNumber}–${last.chapterNumber}`,
              wordCount: avgBucketWords,
              emotionalBeat: last.emotionalBeat,
              titleText: `第 ${first.chapterNumber}–${last.chapterNumber} 章 · 均 ${avgBucketWords} 字`,
            };
          });
    return { maxWords: computedMaxWords, barItems: items };
  }, [chartChapters]);
  const activeBarChars = [...memory.characters]
    .sort((a, b) => b.lastAppearedChapter - a.lastAppearedChapter)
    .slice(0, 8);

  return (
    <div className="space-y-5">
      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <BookOpen className="h-3.5 w-3.5 text-amber-600" />
            累计字数
          </div>
          <div className="mt-1 text-lg font-bold text-stone-900">
            {(totalWords / 10000).toFixed(2)} 万
          </div>
          <div className="text-[11px] text-stone-400">
            {chapters.length}/{overview.config.targetTotalChapters} 章 · 均 {avgWords} 字
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
            均章综合分
          </div>
          <div className="mt-1 text-lg font-bold text-stone-900">{avgFinal}</div>
          <div className="text-[11px] text-stone-400">Linter 均值 {avgLint}</div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <Sparkles className="h-3.5 w-3.5 text-violet-600" />
            人味 / 追读拉力
          </div>
          <div className="mt-1 text-lg font-bold text-stone-900">{avgNat}</div>
          <div className="text-[11px] text-stone-400">
            {hookPullChapters.length > 0
              ? `追读拉力均值 ${avgHookPull}`
              : "Critic 声线/活人感均值"}
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <Coins className="h-3.5 w-3.5 text-amber-600" />
            累计开销
          </div>
          <div className="mt-1 text-lg font-bold text-stone-900">
            ${usage.estimatedCostUsd.toFixed(3)}
          </div>
          <div className="text-[11px] text-stone-400">
            预算 ${overview.config.limits.maxBudgetUsd} · 缓存命中 {cacheRate}%
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <Flame className="h-3.5 w-3.5 text-rose-500" />
            伏笔回收率
          </div>
          <div className="mt-1 text-lg font-bold text-stone-900">{fsRate}%</div>
          <div className="text-[11px] text-stone-400">
            已收 {fsResolved} / 总计 {fsTotal} 条
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <Activity className="h-3.5 w-3.5 text-sky-600" />
            设定档案密度
          </div>
          <div className="mt-1 text-lg font-bold text-stone-900">
            {overview.stats.characterCount} 人
          </div>
          <div className="text-[11px] text-stone-400">
            硬事实 {overview.stats.canonicalFactCount ?? 0} 条 · 审计 {memory.audits.length} 次
          </div>
        </div>
      </div>

      {/* Quality trend chart */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-stone-900">每章质量得分走势（点击节点直达阅读）</h3>
            <p className="text-[11px] text-stone-500">
              {hoveredCh
                ? `第 ${hoveredCh.chapterNumber} 章《${hoveredCh.title}》 · 综合 ${hoveredCh.finalScore ?? "—"} / Linter ${hoveredCh.linterScore ?? "—"} / 自然度 ${hoveredCh.naturalnessScore ?? "—"}${typeof hoveredCh.hookPullScore === "number" ? ` / 追读拉力 ${hoveredCh.hookPullScore}` : ""} · ${hoveredCh.wordCount} 字`
                : "对比全书综合分、0-Token 文风 Linter、人味自然度与普适追读拉力波动"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-600">
            {chapters.length > 50 && (
              <select
                value={String(windowMode)}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "recent50" || val === "all") setWindowMode(val);
                  else setWindowMode(Number(val));
                }}
                className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-medium text-stone-700"
              >
                <option value="recent50">最近 50 章</option>
                <option value="all">全书（{chapters.length} 章）</option>
                {distinctVolumes.map((v) => (
                  <option key={v} value={String(v)}>
                    第 {v} 卷
                  </option>
                ))}
              </select>
            )}
            <span className="inline-flex items-center gap-1.5">
              <svg width="18" height="8" aria-hidden="true" className="shrink-0">
                <line x1="1" y1="4" x2="17" y2="4" stroke="var(--sf-text)" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
              综合分
            </span>
            <span className="inline-flex items-center gap-1.5">
              <svg width="18" height="8" aria-hidden="true" className="shrink-0">
                <line x1="1" y1="4" x2="17" y2="4" stroke="#10b981" strokeWidth="2" strokeDasharray="6 3" />
              </svg>
              Linter
            </span>
            <span className="inline-flex items-center gap-1.5">
              <svg width="18" height="8" aria-hidden="true" className="shrink-0">
                <line x1="1" y1="4" x2="17" y2="4" stroke="#f59e0b" strokeWidth="2" strokeDasharray="2.5 2.5" />
              </svg>
              自然度
            </span>
            {hookPullChapters.length > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <svg width="18" height="8" aria-hidden="true" className="shrink-0">
                  <line x1="1" y1="4" x2="17" y2="4" stroke="#8b5cf6" strokeWidth="2" strokeDasharray="8 3 2 3" />
                </svg>
                追读拉力
              </span>
            )}
          </div>
        </div>

        {scoredChapters.length === 0 ? (
          <div className="py-10 text-center text-xs text-stone-400">暂无章节审校得分数据</div>
        ) : (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="group"
            aria-label="每章质量得分走势折线图"
            data-testid="quality-trend-chart"
            className="h-auto w-full"
          >
            {[60, 70, 80, 90, 100].map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD_L}
                  x2={W - PAD_R}
                  y1={yFor(tick)}
                  y2={yFor(tick)}
                  stroke="var(--sf-border)"
                  strokeOpacity={tick === 80 ? 1 : 0.65}
                  strokeDasharray={tick === 80 ? "4 3" : undefined}
                />
                <text
                  x={PAD_L - 8}
                  y={yFor(tick)}
                  textAnchor="end"
                  dominantBaseline="central"
                  fontSize={10}
                  fill="var(--sf-muted)"
                >
                  {tick}
                </text>
              </g>
            ))}

            <path
              d={lintPath}
              fill="none"
              stroke="#10b981"
              strokeWidth={1.8}
              strokeOpacity={0.85}
              strokeDasharray="6 3"
            />
            <path
              d={natPath}
              fill="none"
              stroke="#f59e0b"
              strokeWidth={1.8}
              strokeOpacity={0.9}
              strokeDasharray="2.5 2.5"
            />
            {hookPullChapters.length > 0 && (
              <path
                d={hookPath}
                fill="none"
                stroke="#8b5cf6"
                strokeWidth={1.8}
                strokeOpacity={0.9}
                strokeDasharray="8 3 2 3"
              />
            )}
            <path d={finalPath} fill="none" stroke="var(--sf-text)" strokeWidth={2.4} />

            {lineChapters.map((c, idx) => {
              const x = xFor(idx, lineChapters.length);
              const showLabel =
                lineChapters.length <= 20 ||
                idx % Math.ceil(lineChapters.length / 15) === 0 ||
                idx === lineChapters.length - 1;
              return (
                <g key={c.chapterNumber}>
                  {showLabel && (
                    <text
                      x={x}
                      y={H - 8}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill="var(--sf-muted)"
                    >
                      {c.chapterNumber}
                    </text>
                  )}
                  {typeof c.finalScore === "number" && (
                    <circle
                      cx={x}
                      cy={yFor(c.finalScore)}
                      r={
                        hoveredCh?.chapterNumber === c.chapterNumber
                          ? 6
                          : lineChapters.length > 80
                            ? 2.8
                            : 4
                      }
                      fill="var(--sf-text)"
                      stroke="var(--sf-card)"
                      strokeWidth={lineChapters.length > 80 ? 0.9 : 1.5}
                      tabIndex={0}
                      role="button"
                      aria-label={`第 ${c.chapterNumber} 章《${c.title}》，综合 ${c.finalScore} 分，点击跳转阅读`}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredCh(c)}
                      onMouseLeave={() => setHoveredCh(null)}
                      onFocus={() => setHoveredCh(c)}
                      onBlur={() => setHoveredCh(null)}
                      onClick={() => onJumpToChapter(c.chapterNumber)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onJumpToChapter(c.chapterNumber);
                        }
                      }}
                    />
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {/* Word count + Emotional Wave bar chart */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-stone-900">情绪波浪 & 单章字数分布</h3>
              <p className="text-[11px] text-stone-500">
                柱高代表字数，配色代表单章情绪拍位，点击柱条跳转阅读
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-stone-600">
              {Object.entries(EMO_META).map(([k, v]) => (
                <span key={k} className="inline-flex items-center gap-1">
                  <span className={`h-2.5 w-2.5 rounded-xs ${v.dot}`} />
                  {v.label}
                </span>
              ))}
            </div>
          </div>

          {barItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-stone-400">暂无章节字数数据</div>
          ) : (
            <div className="flex h-44 items-end gap-1.5 overflow-x-auto pb-5 pt-4">
              {barItems.map((item) => {
                const hPct = Math.max(8, Math.round((item.wordCount / maxWords) * 100));
                const emo = EMO_META[item.emotionalBeat ?? "buildup"] ?? EMO_META.buildup!;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onJumpToChapter(item.jumpChapter)}
                    className="group relative flex h-full min-w-[20px] flex-1 flex-col items-center justify-end"
                    title={`${item.titleText} · ${emo.label}`}
                    aria-label={`${item.titleText} · ${emo.label}`}
                  >
                    <div
                      className="w-full max-w-[32px] rounded-t-md transition group-hover:opacity-80"
                      style={{ height: `${hPct}%`, backgroundColor: emo.color }}
                    />
                    <span className="mt-1 font-mono text-[9.5px] tabular-nums text-stone-500">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Character status snapshot */}
        <div className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-4">
          <h3 className="text-sm font-bold text-stone-900">群像活跃与资产状态</h3>
          <p className="mb-3 text-[11px] text-stone-500">按最近出场章节排序</p>
          <div className="space-y-2.5">
            {activeBarChars.map((ch) => (
              <div key={ch.id} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-stone-800">
                    {ch.name}
                    {ch.status === "dead" && (
                      <span className="ml-1 text-[10px] font-normal text-stone-400">(已退场)</span>
                    )}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-stone-500">
                    Ch.{ch.lastAppearedChapter} · 物品 {ch.inventory.length}/18
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                  <div
                    className={`h-full rounded-full ${
                      ch.role === "protagonist"
                        ? "bg-amber-500"
                        : ch.role === "antagonist"
                          ? "bg-rose-500"
                          : "bg-indigo-500"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (ch.lastAppearedChapter / Math.max(1, chapters.length)) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
