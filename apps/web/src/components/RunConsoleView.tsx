import { useEffect, useRef, useState } from "react";
import {
  Activity,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Layers,
  Loader2,
  Megaphone,
  PenLine,
  Play,
  Plus,
  Save,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { api } from "../api";
import { ContextComposerPanel } from "./context/ContextComposerPanel";
import { PreWriteReviewCard } from "./PreWriteReviewCard";
import type {
  ChapterBeatsData,
  DirectorNoteItem,
  JobSnapshot,
  LiveStreamPreview,
  NarrativeMode,
  NovelOverview,
  SerialMode,
  StreamBufferedEvent,
} from "../types";

interface RunConsoleViewProps {
  slug: string;
  overview: NovelOverview;
  job: JobSnapshot | null;
  livePreview?: LiveStreamPreview | null;
  events: StreamBufferedEvent[];
  onRefreshOverview: () => void;
  onJumpToChapter: (num: number) => void;
  onOpenBible?: () => void;
  onOpenMemory?: () => void;
}

const STAGES = ["AUDIT", "OUTLINE", "DRAFT", "LINT", "CRITIC", "POLISH", "EXTRACT", "COMMIT"] as const;

function renderEventSummary(ev: Record<string, unknown> & { type: string }): {
  label: string;
  tone: "info" | "success" | "warn" | "error" | "dim";
  chapterLink?: number;
} {
  switch (ev.type) {
    case "job_started": {
      const kindMap: Record<string, string> = {
        init: "初始化蓝本",
        plan: "规划单章细纲（二段式共创）",
        revise: "导演批注返工修订",
        resync: "记忆档案重同步",
        ingest: "汇总已有正文现状（势力/人物/物品/前情）",
      };
      return {
        label: `任务启动 (${kindMap[String(ev.kind)] ?? `连续生成 ${ev.targetChapters ?? 1} 章`})`,
        tone: "info",
      };
    }
    case "job_finished":
      return {
        label: `任务结束 [${ev.status}]${ev.message ? `：${ev.message}` : ""}`,
        tone: ev.status === "failed" ? "error" : ev.status === "stopped" ? "warn" : "success",
      };
    case "job_stop_requested":
      return {
        label: "⏸ 已收到安全停止指令，等待当前章节原子提交...",
        tone: "warn",
      };
    case "init_started":
      return { label: `开始初始化《${ev.title}》（${ev.genre}）...`, tone: "info" };
    case "init_completed":
      return {
        label: `初始化完成：规划 ${ev.volumes} 卷，创建 ${ev.characters} 位初始角色`,
        tone: "success",
      };
    case "chapter_started":
      return {
        label: `━━━ 开始第 ${ev.chapterNumber} 章${ev.resumedFrom ? `（从 ${ev.resumedFrom} 续跑）` : ""} ━━━`,
        tone: "info",
      };
    case "stage_started":
      return {
        label: `第 ${ev.chapterNumber} 章 · [${ev.stage}] 执行中${ev.attempt && Number(ev.attempt) > 1 ? ` (第 ${ev.attempt} 次尝试)` : ""}...`,
        tone: "dim",
      };
    case "stage_completed":
      return {
        label: `第 ${ev.chapterNumber} 章 · [${ev.stage}] 完成${ev.detail ? `：${ev.detail}` : ""}`,
        tone: "success",
      };
    case "lint_completed": {
      const r = ev.report as { verdict: string; score: number; wordCount: number };
      return {
        label: `第 ${ev.chapterNumber} 章 · [LINT/${ev.phase === "draft" ? "初稿" : "精修"}] ${r.verdict} ${r.score}/100（${r.wordCount} 字）`,
        tone: r.verdict === "HARD_FAIL" ? "error" : r.verdict === "CLEAN" ? "success" : "warn",
      };
    }
    case "critic_completed": {
      const rev = ev.review as {
        pass: boolean;
        overallScore: number;
        naturalnessScore: number;
        clarityScore?: number;
        engagementScore?: number;
      };
      const extra =
        typeof rev.clarityScore === "number" && typeof rev.engagementScore === "number"
          ? ` / 清晰 ${rev.clarityScore} / 爽感 ${rev.engagementScore}`
          : "";
      return {
        label: `第 ${ev.chapterNumber} 章 · [CRITIC] ${rev.pass ? "PASS" : "REWRITE"}（综合 ${rev.overallScore} / 人味 ${rev.naturalnessScore}${extra}）`,
        tone: rev.pass ? "success" : "warn",
      };
    }
    case "polish_decision":
      return {
        label: `第 ${ev.chapterNumber} 章 · [POLISH/${ev.decision}] ${ev.beforeWords} → ${ev.afterWords} 字 · ${ev.reason}`,
        tone: ev.decision === "reverted_guard" ? "warn" : "success",
      };
    case "llm_call_completed": {
      const pt = Number(ev.promptTokens ?? 0);
      const ch = Number(ev.cacheHitTokens ?? 0);
      const rate = pt > 0 ? Math.round((ch / pt) * 100) : 0;
      return {
        label: `LLM[${ev.role}/${ev.model}] in=${pt}(cache ${rate}%) out=${ev.completionTokens} · $${Number(ev.estimatedCostUsd ?? 0).toFixed(4)}`,
        tone: "dim",
      };
    }
    case "chapter_committed":
      return {
        label: `✔ 第 ${ev.chapterNumber} 章《${ev.title}》已原子提交（${ev.wordCount} 字，综合 ${ev.finalScore}/100）`,
        tone: "success",
        chapterLink: Number(ev.chapterNumber),
      };
    case "outline_awaiting_approval":
      return {
        label: `⏸ 第 ${ev.chapterNumber} 章《${ev.title}》细纲已生成，等待导演审阅/微调后起草正文`,
        tone: "warn",
      };
    case "chapter_revised":
      return {
        label: `✔ 第 ${ev.chapterNumber} 章《${ev.title}》已按导演批注完成${ev.mode === "polish" ? "定点精修" : "重写"}（${ev.wordCount} 字，综合 ${ev.finalScore}/100）`,
        tone: "success",
        chapterLink: Number(ev.chapterNumber),
      };
    case "chapter_resynced":
      return {
        label: `↻ 第 ${ev.chapterNumber} 章记忆档案重同步：${ev.detail}`,
        tone: "info",
      };
    case "saga_extended":
      return {
        label: `✦ 滚动篇章已扩展：新规划第 ${ev.fromVolume}–${ev.toVolume} 卷（目标总章 ${ev.newTotalChapters} 章）`,
        tone: "info",
      };
    case "saga_compressed":
      return {
        label: `✦ 历史篇章压缩归档：第 ${ev.sagaNumber} 篇（第 ${(ev.volumeRange as number[])?.[0] ?? "?"}–${(ev.volumeRange as number[])?.[1] ?? "?"} 卷）`,
        tone: "info",
      };
    case "warning":
      return { label: `⚠ ${ev.message}`, tone: "warn" };
    case "budget_exceeded":
      return {
        label: `✖ 预算熔断：已花 $${Number(ev.spentUsd).toFixed(4)} / 上限 $${Number(ev.limitUsd).toFixed(2)}`,
        tone: "error",
      };
    default:
      return { label: JSON.stringify(ev), tone: "dim" };
  }
}

export function RunConsoleView({
  slug,
  overview,
  job,
  livePreview,
  events,
  onRefreshOverview,
  onJumpToChapter,
  onOpenBible,
  onOpenMemory,
}: RunConsoleViewProps) {
  const [chaptersToRun, setChaptersToRun] = useState(3);
  const [resume, setResume] = useState(true);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(overview.config.limits.maxBudgetUsd);
  const [narrativeMode, setNarrativeMode] = useState<NarrativeMode>(
    overview.config.style.narrativeMode ?? "engaging_plot",
  );
  const [savingMode, setSavingMode] = useState(false);
  const [reshapingStyleGuide, setReshapingStyleGuide] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [notes, setNotes] = useState<DirectorNoteItem[]>([]);
  const [noteScope, setNoteScope] = useState<"chapter" | "volume" | "global">("chapter");
  const [noteContent, setNoteContent] = useState("");
  const [pendingBeats, setPendingBeats] = useState<ChapterBeatsData | null>(null);
  const [savingBeats, setSavingBeats] = useState(false);
  const [showExtendPanel, setShowExtendPanel] = useState(false);
  const [extendTargetChapters, setExtendTargetChapters] = useState(
    Math.min(2000, overview.config.targetTotalChapters + overview.config.chaptersPerVolume * 2),
  );
  const [extendSerialMode, setExtendSerialMode] = useState<SerialMode>(
    overview.config.serialMode ?? "fixed",
  );
  const [extendDirectionHint, setExtendDirectionHint] = useState("");
  const [extendPlanNow, setExtendPlanNow] = useState(false);
  const [extending, setExtending] = useState(false);
  const [showContextWorkbench, setShowContextWorkbench] = useState(false);
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [previewAutoScroll, setPreviewAutoScroll] = useState(true);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);

  const isRunning = job?.status === "running";
  const remaining = Math.max(0, overview.config.targetTotalChapters - overview.runState.completedChapters);
  const nextChapterNum = overview.runState.completedChapters + 1;
  const currentVolNum = Math.floor((nextChapterNum - 1) / overview.config.chaptersPerVolume) + 1;

  useEffect(() => {
    setNarrativeMode(overview.config.style.narrativeMode ?? "engaging_plot");
  }, [slug, overview.config.style.narrativeMode]);

  useEffect(() => {
    setMaxBudgetUsd(overview.config.limits.maxBudgetUsd);
  }, [slug, overview.config.limits.maxBudgetUsd]);

  useEffect(() => {
    setExtendTargetChapters(
      Math.min(2000, overview.config.targetTotalChapters + overview.config.chaptersPerVolume * 2),
    );
    setExtendSerialMode(overview.config.serialMode ?? "fixed");
  }, [slug, overview.config.targetTotalChapters, overview.config.chaptersPerVolume, overview.config.serialMode]);

  useEffect(() => {
    api
      .listDirectorNotes(slug)
      .then((res) => setNotes(res.notes))
      .catch(() => {});
  }, [slug, overview.runState.completedChapters]);

  useEffect(() => {
    const ch = overview.pendingOutlineChapter;
    if (!ch) {
      setPendingBeats(null);
      return;
    }
    api
      .getChapterBeats(slug, ch)
      .then((res) => setPendingBeats(res.beats))
      .catch(() => setPendingBeats(null));
  }, [slug, overview.pendingOutlineChapter, overview.runState.currentStage]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  useEffect(() => {
    if (!previewAutoScroll || previewCollapsed || !livePreview?.text) return;
    const el = previewScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [livePreview?.text, previewAutoScroll, previewCollapsed]);

  const latestJobStartedIdx = (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i]?.event.type === "job_started") return i;
    }
    return -1;
  })();
  const currentJobEvents = latestJobStartedIdx >= 0 ? events.slice(latestJobStartedIdx) : events;
  const currentJobFinished =
    latestJobStartedIdx >= 0 && currentJobEvents.some((e) => e.event.type === "job_finished");
  const activeStageEvent = currentJobFinished
    ? undefined
    : [...currentJobEvents].reverse().find((e) => e.event.type === "stage_started");
  const activeStage = (activeStageEvent?.event.stage as string | undefined) ?? overview.runState.currentStage;

  const usage = overview.runState.usage;
  const cacheHitPct =
    usage.totalPromptTokens > 0
      ? ((usage.totalCacheHitTokens / usage.totalPromptTokens) * 100).toFixed(1)
      : "0.0";

  const modeLabelMap: Record<NarrativeMode, string> = {
    high_payoff: "网文爽文 · 强爽点快节奏",
    engaging_plot: "精品剧情 · 强剧情高追读",
    literary_suspense: "悬疑质感 · 克制悬疑质感",
  };

  const handleChangeNarrativeMode = async (nextMode: NarrativeMode) => {
    setNarrativeMode(nextMode);
    setSavingMode(true);
    setNotice(null);
    try {
      await api.saveNovelStyle(slug, { narrativeMode: nextMode });
      setNotice(
        `已切换叙事模式为「${modeLabelMap[nextMode]}」，下一章细纲、Linter 与审校即刻覆盖生效；若老书旧版《文风手册》存在冲突，可点旁侧「重塑文风手册」一键重写。`,
      );
      onRefreshOverview();
    } catch (err) {
      setNarrativeMode(overview.config.style.narrativeMode ?? "engaging_plot");
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMode(false);
    }
  };

  const handleReshapeStyleGuide = async () => {
    setReshapingStyleGuide(true);
    setNotice(null);
    try {
      await api.reshapeStyleGuide(slug, {
        narrativeMode,
        saveToNovel: true,
      });
      setNotice(
        `已按「${modeLabelMap[narrativeMode]}」一键重塑并写入 bible/style-guide.md，后续章节将全面按新模式创作与审校。`,
      );
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setReshapingStyleGuide(false);
    }
  };

  const handleExtendNovel = async (override?: {
    addVolumes?: number;
    newTargetTotalChapters?: number;
    serialMode?: SerialMode;
    planNextSagaNow?: boolean;
  }) => {
    setExtending(true);
    setNotice(null);
    try {
      const res = await api.extendNovel(slug, {
        addVolumes: override?.addVolumes,
        newTargetTotalChapters:
          override?.addVolumes !== undefined
            ? undefined
            : (override?.newTargetTotalChapters ?? extendTargetChapters),
        serialMode: override?.serialMode ?? extendSerialMode,
        directionHint: extendDirectionHint.trim() || undefined,
        planNextSagaNow: override?.planNextSagaNow ?? extendPlanNow,
      });
      setNotice(
        `篇幅已更新：${res.previousTargetTotalChapters} → ${res.targetTotalChapters} 章（${res.serialMode === "ongoing" ? "开放长连载" : "固定终卷"}，已规划 ${res.plannedVolumes} 卷${res.addedPlannedVolumes > 0 ? `，本次新增规划 +${res.addedPlannedVolumes} 卷` : ""}）。`,
      );
      setExtendDirectionHint("");
      setShowExtendPanel(false);
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setExtending(false);
    }
  };

  const handleStart = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await api.startRun(slug, {
        chapters: chaptersToRun,
        resume,
        maxBudgetUsd,
      });
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePlanOutlineOnly = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await api.planNextChapter(slug);
      setNotice(`正在规划第 ${nextChapterNum} 章细纲，完成后可在此审阅并微调节拍...`);
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddDirectorNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    setBusy(true);
    try {
      const res = await api.addDirectorNote(slug, {
        scope: noteScope,
        targetChapter: noteScope === "chapter" ? nextChapterNum : undefined,
        targetVolume: noteScope === "volume" ? currentVolNum : undefined,
        content: noteContent.trim(),
      });
      setNotes(res.notes);
      setNoteContent("");
      setNotice("已加入导演指令，下一轮规划与写作将优先落实。");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteNote = async (id: string) => {
    try {
      const res = await api.deleteDirectorNote(slug, id);
      setNotes(res.notes);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveBeats = async (andDraft = false) => {
    if (!pendingBeats) return;
    setSavingBeats(true);
    setNotice(null);
    try {
      const res = await api.saveChapterBeats(slug, pendingBeats.chapterNumber, pendingBeats);
      setPendingBeats(res.beats);
      if (andDraft) {
        await api.startRun(slug, { chapters: 1, resume: true, maxBudgetUsd });
        setNotice(`已保存第 ${pendingBeats.chapterNumber} 章细纲并启动正文撰写！`);
        onRefreshOverview();
      } else {
        setNotice(`已保存第 ${pendingBeats.chapterNumber} 章细纲修改。`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingBeats(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      const res = await api.stopRun(slug);
      setNotice(res.message);
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      {overview.runState.completedChapters === 0 && !isRunning && (
        <PreWriteReviewCard
          slug={slug}
          onOpenBible={onOpenBible}
          onOpenMemory={onOpenMemory}
        />
      )}

      {/* Control Card */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-stone-900">
              <Activity className="h-4 w-4 text-amber-600" />
              全自动创作控制台（后台运行，手机锁屏不断线）
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              当前进度：{overview.runState.completedChapters} / {overview.config.targetTotalChapters} 章（已规划 {overview.bookOutline.volumes.length} 卷 ·{" "}
              {overview.config.serialMode === "ongoing" ? "开放长连载" : "固定终卷"}） · 累计{" "}
              {(overview.stats.totalWords / 10000).toFixed(2)} 万字 · 缓存命中 {cacheHitPct}% · 已用 $
              {usage.estimatedCostUsd.toFixed(4)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!isRunning && (
              <button
                type="button"
                onClick={() => setShowExtendPanel((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              >
                <Plus className="h-3.5 w-3.5 text-amber-600" />
                {showExtendPanel ? "收起篇幅扩容" : "追加新卷 / 扩容"}
              </button>
            )}
            {isRunning && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {job.stopRequested ? "将在本章结束后安全暂停..." : "引擎运行中"}
              </span>
            )}
          </div>
        </div>

        {showExtendPanel && !isRunning && (
          <div className="mt-3.5 space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-stone-900">
                  动态扩容 / 滚动篇章规划（最高支持 2000 章）
                </div>
                <div className="mt-0.5 text-[11px] text-stone-600">
                  当前目标 {overview.config.targetTotalChapters} 章（每卷 {overview.config.chaptersPerVolume} 章），已规划至第 {overview.bookOutline.volumes.length} 卷。超过已规划卷数时引擎会自动滚动规划下一大篇章，也可在此指定方向提前规划。
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[1, 3, 5].map((vCount) => (
                  <button
                    key={vCount}
                    type="button"
                    disabled={extending}
                    onClick={() => void handleExtendNovel({ addVolumes: vCount, planNextSagaNow: false })}
                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    +{vCount} 卷（+{vCount * overview.config.chaptersPerVolume} 章）
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-stone-600">
                  新目标总章数 (最高 2000)
                </label>
                <input
                  type="number"
                  min={Math.max(3, overview.runState.completedChapters)}
                  max={2000}
                  value={extendTargetChapters}
                  onChange={(e) => setExtendTargetChapters(Number(e.target.value))}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-stone-600">
                  连载收官策略
                </label>
                <select
                  value={extendSerialMode}
                  onChange={(e) => setExtendSerialMode(e.target.value as SerialMode)}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="ongoing">开放长连载（卷末不强制大结局）</option>
                  <option value="fixed">固定终卷（到达目标章数即收官）</option>
                </select>
              </div>
              <div className="flex items-end">
                <label className="inline-flex items-center gap-1.5 pb-1.5 text-[11px] text-stone-700">
                  <input
                    type="checkbox"
                    checked={extendPlanNow}
                    onChange={(e) => setExtendPlanNow(e.target.checked)}
                  />
                  立即调用 Architect 规划下一篇章卷纲
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={extendDirectionHint}
                onChange={(e) => setExtendDirectionHint(e.target.value)}
                placeholder="（选填，勾「立即规划」时生效）下一大篇章走向提示：如主角北上王都、换地图揭开教廷秘密…"
                className="min-w-[220px] flex-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={extending}
                onClick={() => void handleExtendNovel()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {extending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {extending ? "更新中…" : "确认更新篇幅"}
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
            {notice}
          </div>
        )}

        {overview.runState.completedChapters === 0 && !pendingBeats && !isRunning && (
          <div className="mt-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                <span>本书创作蓝本已初始化完成 · 接下来建议按需操作：</span>
              </div>
              {onOpenBible && (
                <button
                  type="button"
                  onClick={onOpenBible}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-50"
                >
                  <BookMarked className="h-3.5 w-3.5 text-emerald-600" />
                  查看 / 微调设定大纲
                </button>
              )}
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 text-[11px] leading-relaxed text-emerald-900/90 sm:grid-cols-3">
              <div className="rounded-lg bg-white/80 px-2.5 py-2 ring-1 ring-emerald-200/70">
                <strong className="text-emerald-950">① 核对本书专属设定</strong>
                <div>
                  在「设定大纲」检查世界观、文风规范与第一卷走向，可直接改定再开写。
                </div>
              </div>
              <div className="rounded-lg bg-white/80 px-2.5 py-2 ring-1 ring-emerald-200/70">
                <strong className="text-emerald-950">② 先看第 1 章细纲（推荐）</strong>
                <div>
                  点击下方「先规划细纲」，可先微调第 1 章开局冲突、转折与爽点再写正文。
                </div>
              </div>
              <div className="rounded-lg bg-white/80 px-2.5 py-2 ring-1 ring-emerald-200/70">
                <strong className="text-emerald-950">③ 一键连续生成</strong>
                <div>
                  满意当前大纲也可直接点「开始自动生成」，随时可在右侧调整节奏模式。
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-end gap-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">本次连续生成章数</label>
            <div className="flex items-center gap-1.5">
              {[1, 3, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setChaptersToRun(n)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    chaptersToRun === n
                      ? "bg-stone-900 text-white"
                      : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                  }`}
                >
                  {n} 章
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={200}
                disabled={isRunning}
                value={chaptersToRun}
                onChange={(e) => setChaptersToRun(Math.max(1, Number(e.target.value)))}
                className="w-16 rounded-lg border border-stone-300 px-2 py-1.5 text-center text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">预算上限 (USD)</label>
            <input
              type="number"
              step="0.5"
              min={0.5}
              disabled={isRunning}
              value={maxBudgetUsd}
              onChange={(e) => setMaxBudgetUsd(Number(e.target.value))}
              className="w-24 rounded-lg border border-stone-300 px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">创作与审校模式</label>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={narrativeMode}
                disabled={isRunning || savingMode || reshapingStyleGuide}
                onChange={(e) => void handleChangeNarrativeMode(e.target.value as NarrativeMode)}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 disabled:opacity-50"
              >
                <option value="engaging_plot">精品剧情 · 强剧情高追读（推荐）</option>
                <option value="high_payoff">网文爽文 · 强爽点快节奏</option>
                <option value="literary_suspense">悬疑质感 · 克制悬疑质感</option>
              </select>
              <button
                type="button"
                disabled={isRunning || savingMode || reshapingStyleGuide}
                onClick={() => void handleReshapeStyleGuide()}
                title="按当前所选模式一键重写 bible/style-guide.md，清理老书旧版手册里的冲突文风条款"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                {reshapingStyleGuide ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                )}
                {reshapingStyleGuide ? "重塑中..." : "重塑文风手册"}
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-1.5 pb-2 text-xs text-stone-700">
            <input
              type="checkbox"
              disabled={isRunning}
              checked={resume}
              onChange={(e) => setResume(e.target.checked)}
            />
            断点续跑（--resume）
          </label>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowContextWorkbench((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                showContextWorkbench
                  ? "border-amber-400 bg-amber-100 text-amber-950"
                  : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
              }`}
              title="预览并编排 AI 写作前看到的「已有内容（势力/人物物品/前情）」与「接下来剧情」及 Token 占用"
            >
              <Layers className="h-3.5 w-3.5 text-amber-600" />
              {showContextWorkbench ? "收起上下文编排" : "预览/编排 AI 上下文"}
            </button>
            {isRunning ? (
              <button
                type="button"
                disabled={busy || job?.stopRequested}
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-rose-700 disabled:opacity-50"
              >
                <Square className="h-4 w-4" />
                {job?.stopRequested ? "等待本章结束..." : "本章后安全停止"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy || remaining === 0}
                  onClick={handlePlanOutlineOnly}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                  title="先只生成下一章 L3 细纲并暂停，方便人工审阅微调后再写正文"
                >
                  <ClipboardList className="h-4 w-4" />
                  先规划细纲
                </button>
                <button
                  type="button"
                  disabled={busy || remaining === 0}
                  onClick={handleStart}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-stone-800 disabled:opacity-40"
                >
                  <Play className="h-4 w-4" />
                  {remaining === 0 ? "全书已完结" : `开始自动生成 (${Math.min(chaptersToRun, remaining)} 章)`}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Stage Pipeline Strip */}
        <div className="mt-5 grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          {STAGES.map((st) => {
            const active = isRunning && activeStage === st;
            return (
              <div
                key={st}
                className={`rounded-lg border px-2 py-1.5 text-center text-[11px] font-medium transition ${
                  active
                    ? "border-amber-400 bg-amber-50 text-amber-800 shadow-xs"
                    : "border-stone-200 bg-stone-50 text-stone-500"
                }`}
              >
                {st}
              </div>
            );
          })}
        </div>
      </section>

      {/* Transparent AI Context Composer Workbench */}
      {showContextWorkbench && (
        <ContextComposerPanel
          slug={slug}
          targetChapter={nextChapterNum}
          compact
        />
      )}

      {/* Live Token Streaming Prose Preview */}
      {livePreview && (livePreview.streaming || livePreview.text.length > 0) && (
        <section
          data-testid="live-stream-preview"
          className="overflow-hidden rounded-2xl border border-amber-300 bg-gradient-to-b from-amber-50/60 to-white shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/80 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-stone-900">
                <PenLine className="h-3.5 w-3.5 text-amber-600" />
                实时写作直播
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  livePreview.stage === "POLISH"
                    ? "bg-violet-100 text-violet-800"
                    : "bg-amber-200/80 text-amber-900"
                }`}
              >
                {livePreview.streaming && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                )}
                {livePreview.stage === "POLISH" ? "手术精修 POLISH" : "正文起草 DRAFT"}
              </span>
              <span className="text-stone-700">
                {livePreview.label ?? `第 ${livePreview.chapterNumber} 章`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200">
                {livePreview.charCount} 字
              </span>
              <button
                type="button"
                onClick={() => setPreviewAutoScroll((v) => !v)}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                  previewAutoScroll
                    ? "border-amber-300 bg-white text-amber-900"
                    : "border-stone-200 bg-stone-100 text-stone-500"
                }`}
              >
                {previewAutoScroll ? "自动跟随" : "已暂停滚动"}
              </button>
              <button
                type="button"
                onClick={() => setPreviewCollapsed((v) => !v)}
                className="inline-flex items-center gap-0.5 rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 hover:bg-stone-50"
              >
                {previewCollapsed ? (
                  <>
                    展开 <ChevronDown className="h-3 w-3" />
                  </>
                ) : (
                  <>
                    收起 <ChevronUp className="h-3 w-3" />
                  </>
                )}
              </button>
            </div>
          </div>

          {!previewCollapsed && (
            <div
              ref={previewScrollRef}
              className="reader-serif max-h-[340px] overflow-y-auto px-5 py-4 text-sm leading-7 text-stone-800"
            >
              {livePreview.text.length === 0 ? (
                <div className="flex items-center gap-2 py-6 text-xs text-stone-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
                  模型正在构思并等待首个可见正文段落输出（思考过程已自动隐藏）…
                </div>
              ) : (
                <div className="space-y-3 whitespace-pre-wrap">
                  {livePreview.text
                    .split(/\n+/)
                    .filter((line) => line.length > 0)
                    .map((para, idx, arr) => (
                      <p key={idx} className="indent-[2em]">
                        {para}
                        {livePreview.streaming && idx === arr.length - 1 && (
                          <span className="ml-0.5 inline-block animate-pulse font-sans text-amber-600">
                            ▍
                          </span>
                        )}
                      </p>
                    ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Pending Outline-Gate Editor (Two-Stage Co-Creation) */}
      {pendingBeats && !isRunning && (
        <section className="rounded-2xl border-2 border-amber-300 bg-amber-50/40 p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900">
                <ClipboardList className="h-4 w-4 text-amber-600" />
                二段式共创 · 待确认第 {pendingBeats.chapterNumber} 章细纲
              </h3>
              <p className="mt-0.5 text-xs text-stone-600">
                可直接修改章名、情绪节拍、反转支点或每一拍的阻力/转折/结果，保存后点击右侧按钮即按此细纲撰写正文。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingBeats}
                onClick={() => void handleSaveBeats(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                <Save className="h-3.5 w-3.5" />
                仅保存细纲
              </button>
              <button
                type="button"
                disabled={savingBeats}
                onClick={() => void handleSaveBeats(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
              >
                <Play className="h-3.5 w-3.5" />
                确认细纲并写正文
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-stone-600">章节标题</label>
              <input
                value={pendingBeats.title}
                onChange={(e) => setPendingBeats({ ...pendingBeats, title: e.target.value })}
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-stone-600">情绪节拍</label>
              <select
                value={pendingBeats.emotionalBeat ?? "buildup"}
                onChange={(e) => setPendingBeats({ ...pendingBeats, emotionalBeat: e.target.value })}
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              >
                <option value="buildup">buildup（蓄压/受阻）</option>
                <option value="payoff">payoff（反杀/爽点突破）</option>
                <option value="reversal">reversal（意外反转/升级）</option>
                <option value="breather">breather（人物温情/缓冲）</option>
                <option value="climax_closure">climax_closure（高潮清算）</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-stone-600">本章钩子 / 反转支点</label>
              <input
                value={pendingBeats.chapterHook ?? ""}
                onChange={(e) => setPendingBeats({ ...pendingBeats, chapterHook: e.target.value })}
                placeholder="具体画面或信息差钩子..."
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
            <div>
              <label className="mb-1 block font-medium text-stone-600">承上衔接方案（openingBridge）</label>
              <input
                value={pendingBeats.openingBridge ?? ""}
                onChange={(e) => setPendingBeats({ ...pendingBeats, openingBridge: e.target.value })}
                placeholder="第 1 拍如何正面承接上一章末尾的未完动作/悬念..."
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-stone-600">核心矛盾与后果（coreConflict）</label>
              <input
                value={pendingBeats.coreConflict ?? ""}
                onChange={(e) => setPendingBeats({ ...pendingBeats, coreConflict: e.target.value })}
                placeholder="谁想达成什么 vs 谁拼死阻拦 + 失败后果..."
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-stone-600">中段加速点（midChapterTurn）</label>
              <input
                value={pendingBeats.midChapterTurn ?? ""}
                onChange={(e) => setPendingBeats({ ...pendingBeats, midChapterTurn: e.target.value })}
                placeholder="40%-60%处的正面碰撞/线索拼合/小反转..."
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-stone-600">爽点 / 情绪兑现点（payoffPoint）</label>
              <input
                value={pendingBeats.payoffPoint ?? ""}
                onChange={(e) => setPendingBeats({ ...pendingBeats, payoffPoint: e.target.value })}
                placeholder="主角反制/打脸/巧用规则破局/实质收获..."
                className="w-full rounded-lg border border-emerald-300 bg-emerald-50/30 px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="mt-3 space-y-2.5">
            {pendingBeats.beats.map((b, idx) => (
              <div key={b.order} className="rounded-xl border border-stone-200 bg-white p-3 text-xs space-y-2">
                <div className="flex items-center gap-2">
                  <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-white">
                    Beat {b.order}
                  </span>
                  <input
                    value={b.sceneLocation}
                    onChange={(e) => {
                      const next = [...pendingBeats.beats];
                      next[idx] = { ...b, sceneLocation: e.target.value };
                      setPendingBeats({ ...pendingBeats, beats: next });
                    }}
                    className="w-40 rounded border border-stone-200 px-2 py-1 text-xs"
                    placeholder="地点"
                  />
                  <span className="text-stone-400">人物：{b.characters.join("、")}</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={b.action}
                    onChange={(e) => {
                      const next = [...pendingBeats.beats];
                      next[idx] = { ...b, action: e.target.value };
                      setPendingBeats({ ...pendingBeats, beats: next });
                    }}
                    className="rounded border border-stone-200 px-2 py-1"
                    placeholder="核心行动"
                  />
                  <input
                    value={b.delta}
                    onChange={(e) => {
                      const next = [...pendingBeats.beats];
                      next[idx] = { ...b, delta: e.target.value };
                      setPendingBeats({ ...pendingBeats, beats: next });
                    }}
                    className="rounded border border-emerald-200 bg-emerald-50/30 px-2 py-1"
                    placeholder="必须落地的变化 (delta)"
                  />
                  <input
                    value={b.obstacle ?? ""}
                    onChange={(e) => {
                      const next = [...pendingBeats.beats];
                      next[idx] = { ...b, obstacle: e.target.value };
                      setPendingBeats({ ...pendingBeats, beats: next });
                    }}
                    className="rounded border border-stone-200 px-2 py-1"
                    placeholder="阻力/反制 (obstacle，可选)"
                  />
                  <input
                    value={b.turn ?? ""}
                    onChange={(e) => {
                      const next = [...pendingBeats.beats];
                      next[idx] = { ...b, turn: e.target.value };
                      setPendingBeats({ ...pendingBeats, beats: next });
                    }}
                    className="rounded border border-amber-200 bg-amber-50/30 px-2 py-1"
                    placeholder="本拍转折/信息差揭露 (turn，可选)"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Layered Director Notes Panel */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900">
              <Megaphone className="h-4 w-4 text-amber-600" />
              导演指令台（贯穿注入 Outliner → Writer → Critic → LineEditor）
            </h3>
            <p className="mt-0.5 text-xs text-stone-500">
              单章指令仅对第 {nextChapterNum} 章生效并在提交后自动归档；分卷/全局指令持续生效。
            </p>
          </div>
          <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
            生效中 {notes.filter((n) => n.status === "active").length} 条
          </span>
        </div>

        <form onSubmit={handleAddDirectorNote} className="mt-3 flex flex-wrap gap-2">
          <select
            value={noteScope}
            onChange={(e) => setNoteScope(e.target.value as "chapter" | "volume" | "global")}
            className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700"
          >
            <option value="chapter">单章（第 {nextChapterNum} 章）</option>
            <option value="volume">分卷（第 {currentVolNum} 卷）</option>
            <option value="global">全局（全书长期）</option>
          </select>
          <input
            value={noteContent}
            onChange={(e) => setNoteContent(e.target.value)}
            placeholder="例如：本章放慢节奏，写一场雨夜面馆的暗流拉扯，结尾让反派主动出招反杀..."
            className="min-w-[240px] flex-1 rounded-lg border border-stone-300 px-3 py-2 text-xs focus:border-stone-900 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !noteContent.trim()}
            className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            添加指令
          </button>
        </form>

        {notes.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {notes.map((n) => {
              const scopeBadge =
                n.scope === "global"
                  ? "全局"
                  : n.scope === "volume"
                    ? `第${n.targetVolume ?? currentVolNum}卷`
                    : `第${n.targetChapter ?? nextChapterNum}章`;
              return (
                <div
                  key={n.id}
                  className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                    n.status === "active"
                      ? "border-amber-200 bg-amber-50/50 text-stone-800"
                      : "border-stone-100 bg-stone-50 text-stone-400"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-stone-700 ring-1 ring-stone-200">
                      {scopeBadge}
                    </span>
                    {n.status !== "active" && (
                      <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] text-stone-600">
                        已执行
                      </span>
                    )}
                    <span>{n.content}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteNote(n.id)}
                    className="shrink-0 rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    title="删除指令"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Real-time SSE Log Stream */}
      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-950 text-stone-200 shadow-xs">
        <div className="flex items-center justify-between border-b border-stone-800 px-4 py-2.5 text-xs">
          <span className="font-mono font-semibold text-stone-300">实时引擎事件流（SSE）</span>
          <span className="text-stone-500">{events.length} 条记录</span>
        </div>

        <div className="h-[420px] overflow-y-auto p-4 font-mono text-xs leading-6">
          {events.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-stone-500">
              <CheckCircle2 className="mb-2 h-7 w-7 text-stone-600" />
              <p>点击上方「开始自动生成」，每个阶段的细纲、Linter、Critic、精修与缓存命中将实时推送到这里。</p>
            </div>
          ) : (
            <div className="space-y-1">
              {events.map((item) => {
                const { label, tone, chapterLink } = renderEventSummary(item.event);
                const color =
                  tone === "success"
                    ? "text-emerald-400"
                    : tone === "warn"
                      ? "text-amber-300"
                      : tone === "error"
                        ? "text-rose-400"
                        : tone === "info"
                          ? "text-sky-300"
                          : "text-stone-400";
                const time = new Date(item.timestamp).toLocaleTimeString("zh-CN", {
                  hour12: false,
                });
                return (
                  <div
                    key={`${item.jobId ?? "job"}:${item.seq}`}
                    className={`flex items-start gap-2 ${color}`}
                  >
                    <span className="shrink-0 text-stone-600">[{time}]</span>
                    <span className="break-all">
                      {label}
                      {chapterLink && (
                        <button
                          type="button"
                          onClick={() => onJumpToChapter(chapterLink)}
                          className="ml-2 inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-500/30"
                        >
                          <BookOpen className="h-3 w-3" />
                          立即阅读
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              <div ref={feedEndRef} />
            </div>
          )}
        </div>
      </section>

      {/* Historical Warnings */}
      {overview.warnings.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
          <div className="mb-2 flex items-center gap-1.5 font-semibold">
            <TriangleAlert className="h-4 w-4 text-amber-600" />
            历史运行告警日志（{overview.warnings.length} 条）
          </div>
          <ul className="space-y-1 font-mono text-[11px]">
            {overview.warnings.slice(-8).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
