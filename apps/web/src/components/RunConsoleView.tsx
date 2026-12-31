import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  Activity,
  Layers,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Square,
} from "lucide-react";
import { api } from "../api";
import { confirmDialog } from "../utils/appFeedback";
import { useLiveStreamPreview } from "../utils/liveStreamStore";
import { PreWriteReviewCard } from "./PreWriteReviewCard";

const ContextComposerPanel = lazy(() =>
  import("./context/ContextComposerPanel").then((m) => ({ default: m.ContextComposerPanel })),
);
import { LiveStreamPreviewCard } from "./console/LiveStreamPreviewCard";
import { DirectionPickCard } from "./console/DirectionPickCard";
import { BeatsCard } from "./console/BeatsCard";
import { DraftPickCard } from "./console/DraftPickCard";
import { FactConflictCard } from "./console/FactConflictCard";
import { FinalDraftCard, clearFinalDraftLocalState } from "./console/FinalDraftCard";
import { PickSteps } from "./console/PickSteps";
import { DirectorNotesPanel } from "./console/DirectorNotesPanel";
import { LogStreamSection } from "./console/LogStreamSection";
import type {
  PendingPickData,
  PickAnswerData,
  DirectorNoteItem,
  JobSnapshot,
  KeyChapterWriterUpgrade,
  LiveStreamPreview,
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
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(overview.config.limits.maxBudgetUsd);
  const [draftCandidates, setDraftCandidates] = useState<number>(
    overview.config.style.craft?.draftCandidates ?? 3,
  );
  const [keyChapterUpgrade, setKeyChapterUpgrade] = useState<KeyChapterWriterUpgrade>(
    overview.config.style.craft?.keyChapterWriterUpgrade ?? "explicit_route",
  );
  const [pendingPick, setPendingPick] = useState<PendingPickData | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [notes, setNotes] = useState<DirectorNoteItem[]>([]);
  const [noteScope, setNoteScope] = useState<"chapter" | "volume" | "global">("chapter");
  const [noteContent, setNoteContent] = useState("");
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
  const currentVolNum = Math.floor((nextChapterNum - 1) / overview.config.chaptersPerVolume) + 1;

  useEffect(() => {
    setDraftCandidates(overview.config.style.craft?.draftCandidates ?? 3);
    setKeyChapterUpgrade(overview.config.style.craft?.keyChapterWriterUpgrade ?? "explicit_route");
  }, [
    slug,
    overview.config.style.craft?.draftCandidates,
    overview.config.style.craft?.keyChapterWriterUpgrade,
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
    if (isRunning) {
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
    isRunning,
    overview.runState.currentChapter,
    overview.runState.currentStage,
    overview.runState.completedChapters,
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

  const handleChangeCraftStrategy = async (patch: {
    keyChapterWriterUpgrade?: KeyChapterWriterUpgrade;
    draftCandidates?: number;
  }) => {
    const prevUpgrade = keyChapterUpgrade;
    const prevCandidates = draftCandidates;
    if (patch.keyChapterWriterUpgrade) setKeyChapterUpgrade(patch.keyChapterWriterUpgrade);
    if (patch.draftCandidates !== undefined) setDraftCandidates(patch.draftCandidates);
    setSavingMode(true);
    setNotice(null);
    try {
      await api.saveNovelStyle(slug, { craft: patch });
      setNotice("已更新写作控制与质量增强策略（下一章规划与执笔即刻生效）。");
      onRefreshOverview();
    } catch (err) {
      setKeyChapterUpgrade(prevUpgrade);
      setDraftCandidates(prevCandidates);
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMode(false);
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
        chapters: 1,
        resume: true,
        maxBudgetUsd,
      });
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
      setNotice("已加入导演指令，下一轮想走向与写稿将优先落实。");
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

  const handleAnswerPick = async (answer: PickAnswerData) => {
    if (!pendingPick) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.answerPick(slug, pendingPick.chapterNumber, answer);
      if (answer.kind === "back") {
        clearFinalDraftLocalState(slug, pendingPick.chapterNumber);
        const nextPick =
          res.pick !== undefined
            ? res.pick
            : (await api.getPendingPick(slug)).pick;
        setPendingPick(nextPick);
        setNotice(
          answer.to === "drafts"
            ? "已退回到挑稿阶段，可直接改选另一稿或重新生成新稿。"
            : answer.to === "beats"
              ? "已退回到定细纲阶段，改好后会重新写稿。"
              : "已退回到挑走向阶段，可直接调整走向后重写。",
        );
        onRefreshOverview();
        return;
      }

      if (answer.kind === "redo" || answer.kind === "final") {
        clearFinalDraftLocalState(slug, pendingPick.chapterNumber);
      }

      setPendingPick(null);
      // Once a chapter is settled, also propose the next chapter's directions right away.
      const settles = answer.kind === "final";
      await api.startRun(slug, {
        chapters: settles && remaining > 1 ? 2 : 1,
        resume: true,
        maxBudgetUsd,
      });
      setNotice(
        answer.kind === "redo"
          ? answer.what === "drafts"
            ? answer.guidance
              ? "正在按你的要求重新生成新稿…"
              : "正在重新生成一批新稿…"
            : answer.what === "beats"
              ? "正在重写细纲…"
              : answer.guidance
              ? "正在按你的要求换一批走向…"
              : "正在换一批走向…"
          : answer.kind === "recheck"
            ? "正在用修改后的正文重新对账，完成后仍会回到定稿页。"
            : answer.kind === "directions"
              ? "正在按你选的走向写细纲。"
              : answer.kind === "beats"
                ? "正在照细纲写稿。"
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

  const handleStepBackFromStepper = async (to: "directions" | "beats" | "drafts") => {
    if (!pendingPick || busy || isRunning) return;
    if (pendingPick.kind === "final") {
      const draftKey = `sf_final_draft_${slug}_${pendingPick.chapterNumber}`;
      const hasUnsaved = (() => {
        try {
          return Boolean(localStorage.getItem(draftKey));
        } catch {
          return false;
        }
      })();
      if (hasUnsaved) {
        const ok = await confirmDialog({
          title: to === "drafts" ? "退回到挑稿阶段？" : to === "beats" ? "退回到定细纲阶段？" : "退回到挑走向阶段？",
          message: "当前定稿框中有尚未保存的精修改动，退回后这些修改会被丢弃。",
          confirmLabel: to === "drafts" ? "确认退回挑稿" : to === "beats" ? "确认退回定细纲" : "确认退回挑走向",
          cancelLabel: "留在定稿",
          tone: "warning",
        });
        if (!ok) return;
      }
    }
    await handleAnswerPick({ kind: "back", to });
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

  const canBackToDirections =
    pendingPick?.kind === "beats" || pendingPick?.kind === "drafts" || pendingPick?.kind === "facts" || pendingPick?.kind === "final"
      ? Boolean(pendingPick.canBackToDirections)
      : false;
  const canBackToDrafts =
    pendingPick?.kind === "facts" || pendingPick?.kind === "final"
      ? Boolean(pendingPick.canBackToDrafts)
      : false;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {overview.runState.completedChapters === 0 && !isRunning && (
        <PreWriteReviewCard
          slug={slug}
          onOpenBible={onOpenBible}
          onOpenMemory={onOpenMemory}
        />
      )}

      {/* Whatever waits for the author comes first */}
      {pendingPick?.kind === "directions" && !isRunning && (
        <DirectionPickCard
          key={`${slug}-dir-${pendingPick.chapterNumber}-${pendingPick.directions.length}-${pendingPick.previousPick ? "back" : "new"}`}
          pick={pendingPick}
          busy={busy}
          onAnswer={(a) => void handleAnswerPick(a)}
        />
      )}
      {pendingPick?.kind === "beats" && !isRunning && (
        <BeatsCard
          key={`${slug}-beats-${pendingPick.chapterNumber}-${overview.runState.updatedAt}`}
          pick={pendingPick}
          busy={busy}
          onAnswer={(a) => void handleAnswerPick(a)}
        />
      )}
      {pendingPick?.kind === "drafts" && !isRunning && (
        <DraftPickCard
          key={`${slug}-drafts-${pendingPick.chapterNumber}-${pendingPick.candidates.length}`}
          pick={pendingPick}
          busy={busy}
          onAnswer={(a) => void handleAnswerPick(a)}
        />
      )}
      {pendingPick?.kind === "final" && !isRunning && (
        <FinalDraftCard
          key={`${slug}-final-${pendingPick.chapterNumber}-${pendingPick.body.length}-${pendingPick.settled.length}-${pendingPick.warnings.length}`}
          slug={slug}
          pick={pendingPick}
          busy={busy}
          onAnswer={(a) => void handleAnswerPick(a)}
        />
      )}
      {pendingPick?.kind === "facts" && !isRunning && (
        <FactConflictCard
          key={`${slug}-facts-${pendingPick.chapterNumber}-${pendingPick.conflicts.length}`}
          pick={pendingPick}
          busy={busy}
          onAnswer={(a) => void handleAnswerPick(a)}
        />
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
                边写边选创作台
              </h2>
              <p className="text-xs text-stone-500">
                每章先挑走向、定细纲，再挑稿，对完账精修后由你定稿，随时可退回上一步重选或带要求重写 · 已规划{" "}
                {overview.bookOutline.volumes.length} 卷（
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
                {job.stopRequested ? "将在本步结束后安全暂停..." : "引擎运行中"}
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
                {job?.stopRequested ? "等待本步结束..." : "本步后安全停止"}
              </button>
            ) : (
              !pendingPick && (
                <button
                  type="button"
                  disabled={busy || remaining === 0}
                  onClick={handleStart}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-stone-800 disabled:opacity-40"
                >
                  <Play className="h-4 w-4" />
                  {remaining === 0 ? "全书已完结" : `写第 ${nextChapterNum} 章`}
                </button>
              )
            )}
          </div>
        </div>

        {/* Craft Control Strip */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200/80 bg-[#faf8f4] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-semibold text-stone-800">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              写作控制与增强
            </span>
            <label className="inline-flex items-center gap-1.5 text-stone-600">
              <span>每次写几稿</span>
              <select
                aria-label="候选稿数量"
                value={draftCandidates}
                disabled={isRunning || savingMode}
                onChange={(e) =>
                  void handleChangeCraftStrategy({ draftCandidates: Number(e.target.value) })
                }
                className="rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs font-medium text-stone-800 disabled:opacity-50"
              >
                <option value={2}>2 稿（省流快速）</option>
                <option value={3}>3 稿（推荐）</option>
                <option value={4}>4 稿</option>
                <option value={5}>5 稿（全角度对比）</option>
              </select>
            </label>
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

        {/* Interactive Step Pipeline Strip */}
        <PickSteps
          waiting={pendingPick?.kind}
          runningStage={isRunning ? activeStage : undefined}
          canBackToDirections={canBackToDirections}
          canBackToDrafts={canBackToDrafts}
          busy={busy}
          onStepBack={(to) => void handleStepBackFromStepper(to)}
        />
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

      {/* Live Token Streaming Prose Preview */}
      <ConnectedLiveStreamPreviewSection propPreview={livePreview} />

      {/* Layered Director Notes Panel */}
      <DirectorNotesPanel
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
        events={events}
        warnings={overview.warnings}
        feedEndRef={feedEndRef}
        onJumpToChapter={onJumpToChapter}
      />
    </div>
  );
}
