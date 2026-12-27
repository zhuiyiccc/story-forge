import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  Activity,
  ClipboardList,
  Layers,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Square,
} from "lucide-react";
import { api } from "../api";
import { useLiveStreamPreview } from "../utils/liveStreamStore";
import { PreWriteReviewCard } from "./PreWriteReviewCard";

const ContextComposerPanel = lazy(() =>
  import("./context/ContextComposerPanel").then((m) => ({ default: m.ContextComposerPanel })),
);
import { STAGES } from "./console/eventSummary";
import { LiveStreamPreviewCard } from "./console/LiveStreamPreviewCard";
import { DirectionPickCard } from "./console/DirectionPickCard";
import { DraftPickCard } from "./console/DraftPickCard";
import { FactConflictCard } from "./console/FactConflictCard";
import { FinalDraftCard } from "./console/FinalDraftCard";
import { PickSteps } from "./console/PickSteps";
import { OutlineGateEditorCard } from "./console/OutlineGateEditorCard";
import { DirectorNotesPanel } from "./console/DirectorNotesPanel";
import { LogStreamSection } from "./console/LogStreamSection";
import type {
  AutonomyMode,
  DraftWorkflow,
  PendingPickData,
  PickAnswerData,
  ChapterBeatsData,
  DirectorNoteItem,
  JobSnapshot,
  KeyChapterWriterUpgrade,
  LiveStreamPreview,
  NarrativeMode,
  NovelOverview,
  OutlinerBakeoffMode,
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

function ConnectedLiveStreamPreviewSection({
  propPreview,
}: {
  propPreview?: LiveStreamPreview | null;
}) {
  const storePreview = useLiveStreamPreview();
  const livePreview = propPreview !== undefined ? propPreview : storePreview;
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [previewAutoScroll, setPreviewAutoScroll] = useState(true);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!previewAutoScroll || previewCollapsed || !livePreview?.text) return;
    const el = previewScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [livePreview?.text, previewAutoScroll, previewCollapsed]);

  if (!livePreview || (!livePreview.streaming && livePreview.text.length === 0)) {
    return null;
  }

  return (
    <LiveStreamPreviewCard
      livePreview={livePreview}
      autoScroll={previewAutoScroll}
      collapsed={previewCollapsed}
      scrollRef={previewScrollRef}
      onToggleAutoScroll={() => setPreviewAutoScroll((v) => !v)}
      onToggleCollapsed={() => setPreviewCollapsed((v) => !v)}
    />
  );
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
  const [autonomyMode, setAutonomyMode] = useState<AutonomyMode>(
    overview.config.style.craft?.autonomyMode ?? "director_key_chapters",
  );
  const [outlinerBakeoff, setOutlinerBakeoff] = useState<OutlinerBakeoffMode>(
    overview.config.style.craft?.outlinerBakeoff ?? "key_chapters",
  );
  const [keyChapterUpgrade, setKeyChapterUpgrade] = useState<KeyChapterWriterUpgrade>(
    overview.config.style.craft?.keyChapterWriterUpgrade ?? "explicit_route",
  );
  const [draftWorkflow, setDraftWorkflow] = useState<DraftWorkflow>(
    overview.config.style.craft?.draftWorkflow ?? "classic",
  );
  const [pendingPick, setPendingPick] = useState<PendingPickData | null>(null);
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
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const isRunning = job?.status === "running";
  const remaining = Math.max(0, overview.config.targetTotalChapters - overview.runState.completedChapters);
  const nextChapterNum = overview.runState.completedChapters + 1;
  const picking = draftWorkflow === "pick";
  // The author decides at every step, so a run never goes further than the next choice.
  const byHand = picking && autonomyMode !== "full_auto";
  const currentVolNum = Math.floor((nextChapterNum - 1) / overview.config.chaptersPerVolume) + 1;

  useEffect(() => {
    setNarrativeMode(overview.config.style.narrativeMode ?? "engaging_plot");
    setAutonomyMode(overview.config.style.craft?.autonomyMode ?? "director_key_chapters");
    setOutlinerBakeoff(overview.config.style.craft?.outlinerBakeoff ?? "key_chapters");
    setKeyChapterUpgrade(overview.config.style.craft?.keyChapterWriterUpgrade ?? "explicit_route");
    setDraftWorkflow(overview.config.style.craft?.draftWorkflow ?? "classic");
  }, [
    slug,
    overview.config.style.narrativeMode,
    overview.config.style.craft?.autonomyMode,
    overview.config.style.craft?.outlinerBakeoff,
    overview.config.style.craft?.keyChapterWriterUpgrade,
    overview.config.style.craft?.draftWorkflow,
  ]);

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

  const savedWorkflow = overview.config.style.craft?.draftWorkflow;
  useEffect(() => {
    if (savedWorkflow !== "pick" || isRunning) {
      setPendingPick(null);
      return;
    }
    let cancelled = false;
    api
      .getPendingPick(slug)
      .then((res) => {
        if (!cancelled) setPendingPick(res.pick);
      })
      .catch((err) => {
        if (!cancelled) setNotice(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [
    slug,
    savedWorkflow,
    isRunning,
    overview.runState.currentChapter,
    overview.runState.currentStage,
  ]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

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

  const handleChangeCraftStrategy = async (patch: {
    autonomyMode?: AutonomyMode;
    outlinerBakeoff?: OutlinerBakeoffMode;
    keyChapterWriterUpgrade?: KeyChapterWriterUpgrade;
    draftWorkflow?: DraftWorkflow;
  }) => {
    const prevWorkflow = draftWorkflow;
    if (patch.draftWorkflow) setDraftWorkflow(patch.draftWorkflow);
    const prevAutonomy = autonomyMode;
    const prevBakeoff = outlinerBakeoff;
    const prevUpgrade = keyChapterUpgrade;
    if (patch.autonomyMode) setAutonomyMode(patch.autonomyMode);
    if (patch.outlinerBakeoff) setOutlinerBakeoff(patch.outlinerBakeoff);
    if (patch.keyChapterWriterUpgrade) setKeyChapterUpgrade(patch.keyChapterWriterUpgrade);
    setSavingMode(true);
    setNotice(null);
    try {
      await api.saveNovelStyle(slug, { craft: patch });
      setNotice("已更新写作控制与质量增强策略（下一章规划与执笔即刻生效）。");
      onRefreshOverview();
    } catch (err) {
      setAutonomyMode(prevAutonomy);
      setOutlinerBakeoff(prevBakeoff);
      setKeyChapterUpgrade(prevUpgrade);
      setDraftWorkflow(prevWorkflow);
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
        chapters: byHand ? 1 : chaptersToRun,
        resume: picking || resume,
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

  const handleAnswerPick = async (answer: PickAnswerData) => {
    if (!pendingPick) return;
    setBusy(true);
    setNotice(null);
    try {
      await api.answerPick(slug, pendingPick.chapterNumber, answer);
      setPendingPick(null);
      // Once a chapter is settled, carry on to the next one's directions.
      const settles = answer.kind === "final";
      await api.startRun(slug, { chapters: settles && remaining > 1 ? 2 : 1, resume: true, maxBudgetUsd });
      setNotice(
        answer.kind === "redo"
          ? "正在换一批。"
          : answer.kind === "directions"
            ? "正在按你选的走向写。"
            : answer.kind === "final"
              ? "正在归档。改过正文的话会先再对一次账。"
              : "正在对账，对完请你定稿。",
      );
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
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
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {overview.runState.completedChapters === 0 && !isRunning && (
        <PreWriteReviewCard
          slug={slug}
          onOpenBible={onOpenBible}
          onOpenMemory={onOpenMemory}
          onPlanFirstChapter={
            !picking && !pendingBeats && remaining > 0 ? () => void handlePlanOutlineOnly() : undefined
          }
        />
      )}

      {/* Whatever waits for the author comes first */}
      {pendingPick?.kind === "directions" && !isRunning && (
        <DirectionPickCard pick={pendingPick} busy={busy} onAnswer={(a) => void handleAnswerPick(a)} />
      )}
      {pendingPick?.kind === "drafts" && !isRunning && (
        <DraftPickCard pick={pendingPick} busy={busy} onAnswer={(a) => void handleAnswerPick(a)} />
      )}
      {pendingPick?.kind === "final" && !isRunning && (
        <FinalDraftCard
          key={`${slug}-${pendingPick.chapterNumber}`}
          slug={slug}
          pick={pendingPick}
          busy={busy}
          onAnswer={(a) => void handleAnswerPick(a)}
        />
      )}
      {pendingPick?.kind === "facts" && !isRunning && (
        <FactConflictCard pick={pendingPick} busy={busy} onAnswer={(a) => void handleAnswerPick(a)} />
      )}

      {/* Control Card */}
      <section className="rounded-2xl border border-stone-200/90 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/80">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="reader-serif text-base font-bold text-stone-900 sm:text-lg">
                {picking ? "边写边选" : "全自动创作控制台"}
              </h2>
              <p className="text-xs text-stone-500">
                {byHand
                  ? "每章先挑走向，再挑稿，对完账由你定稿"
                  : "后台持久化运行，手机锁屏与切换页面均不断线"}{" "}
                · 已规划 {overview.bookOutline.volumes.length} 卷（
                {overview.config.serialMode === "ongoing" ? "开放长连载" : "固定终卷"}）
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!isRunning && (
              <button
                type="button"
                onClick={() => setShowExtendPanel((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-[#faf8f4] px-3 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-100"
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

        {/* Visual KPI Metrics Strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
          <div className="rounded-xl border border-stone-200/80 bg-[#faf8f4] p-3">
            <div className="text-[11px] font-medium text-stone-500">章节进度</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-lg font-bold text-stone-900">
                {overview.runState.completedChapters}
              </span>
              <span className="text-xs text-stone-400">
                / {overview.config.targetTotalChapters} 章
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-stone-200/80">
              <div
                className="h-full rounded-full bg-amber-500 transition-all"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (overview.runState.completedChapters /
                        Math.max(1, overview.config.targetTotalChapters)) *
                        100,
                    ),
                  )}%`,
                }}
              />
            </div>
          </div>
          <div className="rounded-xl border border-stone-200/80 bg-[#faf8f4] p-3">
            <div className="text-[11px] font-medium text-stone-500">累计正文</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-lg font-bold text-stone-900">
                {(overview.stats.totalWords / 10000).toFixed(2)}
              </span>
              <span className="text-xs text-stone-500">万字</span>
            </div>
            <div className="mt-1.5 text-[11px] text-stone-400">
              剩余 {remaining} 章待创作
            </div>
          </div>
          <div className="rounded-xl border border-stone-200/80 bg-[#faf8f4] p-3">
            <div className="text-[11px] font-medium text-stone-500">Prompt 缓存命中</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-lg font-bold text-emerald-700">{cacheHitPct}%</span>
            </div>
            <div className="mt-1.5 text-[11px] text-stone-400">
              稳定前缀自动省流降费
            </div>
          </div>
          <div className="rounded-xl border border-stone-200/80 bg-[#faf8f4] p-3">
            <div className="text-[11px] font-medium text-stone-500">累计预估消耗</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-lg font-bold text-stone-900">
                ${usage.estimatedCostUsd.toFixed(4)}
              </span>
            </div>
            <div className="mt-1.5 text-[11px] text-stone-400">
              预算上限 ${maxBudgetUsd}
            </div>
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

        <div className="mt-4 flex flex-wrap items-end gap-4">
          {!byHand && (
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
          )}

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

          {!picking && (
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
          )}

          {!picking && (
          <label className="inline-flex items-center gap-1.5 pb-2 text-xs text-stone-700">
            <input
              type="checkbox"
              disabled={isRunning}
              checked={resume}
              onChange={(e) => setResume(e.target.checked)}
            />
            断点续跑（--resume）
          </label>
          )}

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
                {!picking && (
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
                )}
                {!pendingPick && (
                <button
                  type="button"
                  disabled={busy || remaining === 0}
                  onClick={handleStart}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-stone-800 disabled:opacity-40"
                >
                  <Play className="h-4 w-4" />
                  {remaining === 0
                    ? "全书已完结"
                    : byHand
                      ? `写第 ${nextChapterNum} 章`
                      : `开始自动生成 (${Math.min(chaptersToRun, remaining)} 章)`}
                </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Craft Quality Enhancement Strip (Phase 3 Controls) */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200/80 bg-[#faf8f4] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-semibold text-stone-800">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              写作控制与增强
            </span>
            <label className="inline-flex items-center gap-1.5 text-stone-600">
              <span>写法</span>
              <select
                aria-label="写法"
                value={draftWorkflow}
                disabled={isRunning || savingMode}
                onChange={(e) =>
                  void handleChangeCraftStrategy({ draftWorkflow: e.target.value as DraftWorkflow })
                }
                className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:opacity-50"
              >
                <option value="classic">写一稿，审校后修改</option>
                <option value="pick">边写边选：挑走向，再挑稿</option>
              </select>
            </label>
            {picking ? (
              <label className="inline-flex items-center gap-1.5 text-stone-600">
                <span>谁来挑</span>
                <select
                  aria-label="谁来挑"
                  value={byHand ? "director_every_chapter" : "full_auto"}
                  disabled={isRunning || savingMode}
                  onChange={(e) => void handleChangeCraftStrategy({ autonomyMode: e.target.value as AutonomyMode })}
                  className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:opacity-50"
                >
                  <option value="director_every_chapter">我来挑</option>
                  <option value="full_auto">自动挑，一直写下去</option>
                </select>
              </label>
            ) : (
              <>
            <label className="inline-flex items-center gap-1.5 text-stone-600">
              <span>自动驾驶分级</span>
              <select
                aria-label="创作自动驾驶分级"
                value={autonomyMode}
                disabled={isRunning || savingMode}
                onChange={(e) =>
                  void handleChangeCraftStrategy({
                    autonomyMode: e.target.value as AutonomyMode,
                  })
                }
                className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:opacity-50"
              >
                <option value="director_key_chapters">L3 关键章导演（推荐）</option>
                <option value="director_every_chapter">L2 精雕导演（每章审细纲）</option>
                <option value="full_auto">L4 全自动巡航</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 text-stone-600">
              <span>细纲双案竞优</span>
              <select
                aria-label="细纲双案竞优策略"
                value={outlinerBakeoff}
                disabled={isRunning || savingMode}
                onChange={(e) =>
                  void handleChangeCraftStrategy({
                    outlinerBakeoff: e.target.value as OutlinerBakeoffMode,
                  })
                }
                className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:opacity-50"
              >
                <option value="key_chapters">仅关键章（推荐）</option>
                <option value="always">每章双案择优</option>
                <option value="off">关闭</option>
              </select>
            </label>
              </>
            )}
            <label className="inline-flex items-center gap-1.5 text-stone-600">
              <span>关键章执笔路由</span>
              <select
                aria-label="关键章执笔模型升级策略"
                value={keyChapterUpgrade}
                disabled={isRunning || savingMode}
                onChange={(e) =>
                  void handleChangeCraftStrategy({
                    keyChapterWriterUpgrade: e.target.value as KeyChapterWriterUpgrade,
                  })
                }
                className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:opacity-50"
              >
                <option value="explicit_route">仅用关键章专属路由</option>
                <option value="auto_pro">自动借用架构师强模型</option>
                <option value="off">关闭（统一常规写手）</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-stone-500">
            <span>自动识别黄金前三章、分卷里程碑与卷高潮章</span>
            {onOpenBible && (
              <button
                type="button"
                onClick={onOpenBible}
                className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
              >
                配置专属模型
              </button>
            )}
          </div>
        </div>

        {/* Stage Pipeline Strip */}
        {picking ? (
          <PickSteps waiting={pendingPick?.kind} runningStage={isRunning ? activeStage : undefined} />
        ) : (
        <div className="mt-5 grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          {STAGES.map((st, idx) => {
            const active = isRunning && activeStage === st;
            return (
              <div
                key={st}
                className={`flex items-center justify-center gap-1 rounded-xl border px-2 py-2 text-center text-[11px] font-medium transition ${
                  active
                    ? "border-amber-400 bg-amber-50 text-amber-900 shadow-xs ring-1 ring-amber-300/60"
                    : "border-stone-200/80 bg-[#faf8f4] text-stone-500"
                }`}
              >
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    active ? "animate-pulse bg-amber-500" : "bg-stone-300"
                  }`}
                />
                <span>
                  {idx + 1}. {st}
                </span>
              </div>
            );
          })}
        </div>
        )}
      </section>

      {/* Transparent AI Context Composer Workbench */}
      {showContextWorkbench && (
        <Suspense
          fallback={
            <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-xs text-stone-500">
              正在加载上下文编排工作台...
            </div>
          }
        >
          <ContextComposerPanel
            slug={slug}
            targetChapter={nextChapterNum}
            compact
          />
        </Suspense>
      )}

      {/* Live Token Streaming Prose Preview (isolated subscription so token deltas don't re-render console) */}
      <ConnectedLiveStreamPreviewSection propPreview={livePreview} />

      {/* Pending Outline-Gate Editor (Two-Stage Co-Creation) */}
      {pendingBeats && !picking && !isRunning && (
        <OutlineGateEditorCard
          pendingBeats={pendingBeats}
          savingBeats={savingBeats}
          onChangeBeats={setPendingBeats}
          onSaveBeats={(andDraft) => void handleSaveBeats(andDraft)}
        />
      )}

      {/* Layered Director Notes Panel */}
      <DirectorNotesPanel
        picking={picking}
        notes={notes}
        noteScope={noteScope}
        noteContent={noteContent}
        nextChapterNum={nextChapterNum}
        currentVolNum={currentVolNum}
        busy={busy}
        onChangeScope={setNoteScope}
        onChangeContent={setNoteContent}
        onSubmit={handleAddDirectorNote}
        onDelete={(id) => void handleDeleteNote(id)}
      />

      {/* Real-time SSE Log Stream & Historical Warnings */}
      <LogStreamSection
        picking={picking}
        events={events}
        warnings={overview.warnings}
        feedEndRef={feedEndRef}
        onJumpToChapter={onJumpToChapter}
      />
    </div>
  );
}
