import {
  ArcAuditReportSchema,
  ChapterBeatsSchema,
  CriticReviewSchema,
  StateExtractionDiffSchema,
  type ArcAuditReport,
  type ChapterBeats,
  type ChapterReviewLog,
  type CharacterState,
  type CriticReview,
  type EngineEvent,
  type EngineEventListener,
  type ForeshadowingItem,
  type NovelConfig,
  type RunStage,
  type RunState,
  type StateExtractionDiff,
  type StoryProposal,
  type StyleLintReport,
  type VolumeOutline,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import type { NovelRepository } from "../storage/novel-repository.js";
import {
  extendBookOutlineSaga,
  generateInitialProjectBundle,
  generateNextVolumeOutline,
} from "../agents/architect.js";
import { generateChapterBeats } from "../agents/outliner.js";
import { draftChapter, reviseChapter } from "../agents/writer.js";
import { reviewChapter } from "../agents/critic.js";
import { polishChapter } from "../agents/line-editor.js";
import {
  extractChapterStateDiff,
  summarizeCompletedSaga,
  summarizeCompletedVolume,
} from "../agents/archivist.js";
import { auditStoryArc } from "../agents/auditor.js";
import { buildDynamicRollingBanlist } from "../quality/banlist-tracker.js";
import { DEFAULT_TIER1_CLICHES } from "../quality/default-cliches.js";
import { lintChapter } from "../quality/style-linter.js";
import { countChineseWords, extractEntityWhitelist } from "../quality/text-utils.js";
import { mergeChapterStateDiff } from "./state-merger.js";
import { resolveVolumeClosingContext } from "./closing-mode.js";
import { resolveActiveDirectorNotes } from "./director-notes.js";
import {
  selectActiveCharactersForContext,
  selectRelevantForeshadowing,
} from "./memory-selector.js";
import { createEmptyWorldLedger, mergeWorldLedgerUpdate } from "./world-ledger.js";

export interface RunOptions {
  chapters?: number;
  resume?: boolean;
  /** Two-stage co-creation: pause after generating L3 beats so human director can review/edit before drafting */
  outlineOnly?: boolean;
  /** Optional one-shot director instruction applied to the next chapter in this run */
  directorNote?: string;
  onEvent?: EngineEventListener;
  signal?: AbortSignal;
}

export interface RunSummary {
  chaptersCompletedThisRun: number;
  lastCompletedChapter: number;
  totalCompletedChapters: number;
  stoppedEarly?: boolean;
  pausedAfterOutline?: boolean;
  plannedChapter?: number;
}

export interface ReviseCommittedChapterOptions {
  chapterNumber: number;
  instruction: string;
  mode?: "polish" | "rewrite";
  resyncState?: boolean;
  onEvent?: EngineEventListener;
}

export interface ReviseCommittedChapterResult {
  chapterNumber: number;
  title: string;
  mode: "polish" | "rewrite";
  wordCount: number;
  finalScore: number;
  lintReport: StyleLintReport;
  criticReview?: CriticReview;
  resynced: boolean;
}

export interface ResyncChapterStateResult {
  chapterNumber: number;
  mode: "full_state" | "summary_only";
  warnings: string[];
}

export interface ExtendNovelOptions {
  addVolumes?: number;
  newTargetTotalChapters?: number;
  serialMode?: "fixed" | "ongoing";
  directionHint?: string;
  planNextSagaNow?: boolean;
  onEvent?: EngineEventListener;
}

export interface ExtendNovelResult {
  previousTargetTotalChapters: number;
  targetTotalChapters: number;
  serialMode: "fixed" | "ongoing";
  plannedVolumes: number;
  addedPlannedVolumes: number;
}

const STAGE_ORDER: Record<RunStage, number> = {
  AUDIT: 0,
  OUTLINE: 1,
  DRAFT: 2,
  LINT: 3,
  CRITIC: 4,
  POLISH: 5,
  EXTRACT: 6,
  COMMIT: 7,
};

function computeCompositeScore(lint: StyleLintReport, critic?: CriticReview): number {
  if (!critic) return lint.score;
  if (typeof critic.clarityScore === "number" && typeof critic.engagementScore === "number") {
    return Math.round(
      lint.score * 0.25 +
        critic.overallScore * 0.25 +
        critic.naturalnessScore * 0.15 +
        critic.clarityScore * 0.175 +
        critic.engagementScore * 0.175,
    );
  }
  return Math.round(lint.score * 0.35 + critic.overallScore * 0.4 + critic.naturalnessScore * 0.25);
}

export interface LineEditorGuardInput {
  beforeLint: StyleLintReport;
  candidateLint: StyleLintReport;
  wordCountBefore: number;
  wordCountAfter: number;
  maxSafeTrimRatio: number;
  maxSafeExpandRatio: number;
  maxScoreDrop: number;
}

export interface LineEditorGuardResult {
  allow: boolean;
  reason?: string;
}

export function evaluateLineEditorGuard(input: LineEditorGuardInput): LineEditorGuardResult {
  const {
    beforeLint,
    candidateLint,
    wordCountBefore,
    wordCountAfter,
    maxSafeTrimRatio,
    maxSafeExpandRatio,
    maxScoreDrop,
  } = input;

  const trimRatio =
    wordCountBefore > 0 ? (wordCountBefore - wordCountAfter) / wordCountBefore : 0;
  const expandRatio =
    wordCountBefore > 0 ? (wordCountAfter - wordCountBefore) / wordCountBefore : 0;

  if (candidateLint.issues.some((i) => i.code === "truncated_ending")) {
    return { allow: false, reason: "精修稿疑似截断" };
  }
  if (trimRatio > maxSafeTrimRatio) {
    return {
      allow: false,
      reason: `精修过度缩水 ${(trimRatio * 100).toFixed(1)}% > 上限 ${(maxSafeTrimRatio * 100).toFixed(0)}%（防削成干瘪提纲）`,
    };
  }
  if (expandRatio > maxSafeExpandRatio) {
    return {
      allow: false,
      reason: `精修违规扩写 +${(expandRatio * 100).toFixed(1)}%`,
    };
  }
  if (candidateLint.metrics.tier1Count > beforeLint.metrics.tier1Count) {
    return {
      allow: false,
      reason: `精修引入禁用 Tier-1 AI 套话 (${beforeLint.metrics.tier1Count} → ${candidateLint.metrics.tier1Count})`,
    };
  }
  if (candidateLint.verdict === "HARD_FAIL" && beforeLint.verdict !== "HARD_FAIL") {
    return {
      allow: false,
      reason: `精修后降级为 HARD_FAIL (${beforeLint.score} → ${candidateLint.score})`,
    };
  }
  if (candidateLint.score < beforeLint.score - maxScoreDrop) {
    return {
      allow: false,
      reason: `精修后 Linter 得分下降 (${beforeLint.score} → ${candidateLint.score})`,
    };
  }
  return { allow: true };
}

function applyAuditForeshadowingClosures(
  items: ForeshadowingItem[],
  audit: ArcAuditReport | undefined,
  chapterNumber: number,
): ForeshadowingItem[] {
  if (!audit || audit.foreshadowingIdsToClose.length === 0) {
    return items.map((i) => ({ ...i, clues: [...i.clues] }));
  }
  const closeMap = new Map(audit.foreshadowingIdsToClose.map((c) => [c.id, c]));
  return items.map((orig) => {
    const item = { ...orig, clues: [...orig.clues] };
    const closeCmd = closeMap.get(item.id);
    if (closeCmd && (item.status === "open" || item.status === "hinted")) {
      item.status = closeCmd.status;
      if (closeCmd.status === "resolved") {
        item.resolvedChapter = chapterNumber - 1;
      }
      item.resolutionNote = `[ArcAudit ch.${chapterNumber}] ${closeCmd.reason}`;
    }
    return item;
  });
}

function buildResolvedSearchKeywords(input: {
  rawTerms?: Array<string | undefined>;
  featuredCharRefs?: string[];
  foreshadowingRefs?: string[];
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
}): string[] {
  const out = new Set<string>();
  const addPhraseOrTokens = (text?: string) => {
    if (!text) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    for (const part of trimmed.split(/[，。！？；：、“”‘’（）()【】[\]\n\r\t]+/)) {
      const clean = part.trim();
      if (!clean) continue;
      const len = Array.from(clean).length;
      if (len >= 2 && len <= 12) {
        out.add(clean);
      } else if (len > 12) {
        out.add(Array.from(clean).slice(0, 10).join(""));
      }
    }
  };

  for (const ref of input.featuredCharRefs ?? []) {
    const cleanRef = ref.trim();
    if (!cleanRef) continue;
    const matched = input.characters.find(
      (c) => c.id === cleanRef || c.name === cleanRef || c.aliases.includes(cleanRef),
    );
    if (matched) {
      out.add(matched.name);
      for (const alias of matched.aliases) {
        if (Array.from(alias.trim()).length >= 2) out.add(alias.trim());
      }
    } else if (!/^(?:char|npc|role)_[a-z0-9_-]+$/i.test(cleanRef)) {
      addPhraseOrTokens(cleanRef);
    }
  }

  for (const fsRef of input.foreshadowingRefs ?? []) {
    const cleanRef = fsRef.trim();
    if (!cleanRef) continue;
    const matchedFs = input.foreshadowing.find((f) => f.id === cleanRef);
    if (matchedFs) {
      for (const clue of matchedFs.clues) {
        addPhraseOrTokens(clue);
      }
      addPhraseOrTokens(matchedFs.summary);
    } else if (!/^fs_[a-z0-9_-]+$/i.test(cleanRef)) {
      addPhraseOrTokens(cleanRef);
    }
  }

  for (const term of input.rawTerms ?? []) {
    addPhraseOrTokens(term);
  }

  return Array.from(out).slice(0, 18);
}

export class StoryOrchestrator {
  private listener?: EngineEventListener;

  constructor(
    private readonly repo: NovelRepository,
    private readonly gateway: LLMGateway,
    listener?: EngineEventListener,
  ) {
    this.listener = listener;
    if (listener) {
      this.gateway.setEventListener(listener);
    }
  }

  private emit(event: EngineEvent): void {
    this.listener?.(event);
  }

  async initProject(
    config: NovelConfig,
    onEvent?: EngineEventListener,
    options?: { selectedProposal?: StoryProposal },
  ): Promise<void> {
    if (onEvent) {
      this.listener = onEvent;
      this.gateway.setEventListener(onEvent);
    }

    this.emit({ type: "init_started", title: config.title, genre: config.genre });

    const { bundle, reasoning } = await generateInitialProjectBundle(
      this.gateway,
      config,
      options,
    );
    await this.repo.initStructure();
    if (reasoning) {
      await this.repo.writeReasoningLog("init-architect", reasoning);
    }

    // Merge discovered whitelist entities into config
    const mergedWhitelist = Array.from(
      new Set([...config.style.antiRepetition.customWhitelistEntities, ...bundle.whitelistEntities]),
    );
    const updatedConfig: NovelConfig = {
      ...config,
      style: {
        ...config.style,
        antiRepetition: {
          ...config.style.antiRepetition,
          customWhitelistEntities: mergedWhitelist,
        },
      },
    };

    await this.repo.writeConfig(updatedConfig);
    await this.repo.writeWorldBible(bundle.worldMarkdown);
    await this.repo.writeStyleGuide(bundle.styleGuideMarkdown);
    await this.repo.writeBookOutline(bundle.bookOutline);
    await this.repo.writeVolumeOutline(bundle.firstVolumeOutline);
    await this.repo.writeCharacters(bundle.initialCharacters);
    await this.repo.writeForeshadowing([]);
    await this.repo.writeCanonicalFacts([]);
    await this.repo.writeDirectorNotes([]);
    await this.repo.writeTimeline({
      ...bundle.initialTimeline,
      recentEvents: [],
    });
    await this.repo.writeVolumeSummaries([]);
    await this.repo.writeSagaSummaries([]);
    await this.repo.writeChapterSummaries([]);
    await this.repo.writeWorldLedger(
      bundle.initialWorldLedger ?? createEmptyWorldLedger(),
    );

    await this.repo.writeRunState({
      currentChapter: 1,
      currentStage: "OUTLINE",
      completedChapters: 0,
      rewriteAttempt: 0,
      usage: this.gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    });

    // Save baseline snapshot at chapter 0 so user can even roll back to chapter 0
    await this.repo.saveSnapshot(0);

    this.emit({
      type: "init_completed",
      title: updatedConfig.title,
      volumes: bundle.bookOutline.volumes.length,
      characters: bundle.initialCharacters.length,
    });
  }

  private async persistStage(
    chapterNumber: number,
    stage: RunStage,
    completedChapters: number,
    rewriteAttempt = 0,
  ): Promise<void> {
    const state: RunState = {
      currentChapter: chapterNumber,
      currentStage: stage,
      completedChapters,
      rewriteAttempt,
      usage: this.gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    };
    await this.repo.writeRunState(state);
  }

  private async ensureVolumeOutline(
    config: NovelConfig,
    volumeNumber: number,
  ): Promise<VolumeOutline> {
    const existing = await this.repo.readVolumeOutline(volumeNumber);
    const volumeSummaries = await this.repo.readVolumeSummaries();
    const sagaSummaries = await this.repo.readSagaSummaries();
    let worldLedger = await this.repo.readWorldLedger();
    const sagaHorizon = Math.max(2, config.sagaHorizonVolumes ?? 4);

    // 1. Always summarize previous volume if completed and not yet summarized, EVEN IF `existing` vol-XX.json already exists!
    if (volumeNumber > 1 && !volumeSummaries.some((v) => v.volumeNumber === volumeNumber - 1)) {
      const prevOutline = await this.repo.readVolumeOutline(volumeNumber - 1);
      if (prevOutline) {
        const chapterSummaries = await this.repo.readChapterSummaries();
        const { summary, reasoning } = await summarizeCompletedVolume({
          gateway: this.gateway,
          volumeOutline: prevOutline,
          chapterSummaries,
          currentWorldLedger: worldLedger,
        });
        if (reasoning) {
          await this.repo.writeReasoningLog(`vol-summary-${volumeNumber - 1}`, reasoning);
        }
        volumeSummaries.push(summary);
        await this.repo.writeVolumeSummaries(volumeSummaries);
        if (summary.worldProgression) {
          worldLedger = mergeWorldLedgerUpdate(
            worldLedger,
            summary.worldProgression,
            volumeNumber - 1,
          );
          await this.repo.writeWorldLedger(worldLedger);
        }
      }
    }

    // 2. Hierarchical Saga Compression: every `sagaHorizonVolumes` completed volumes, compress older block
    const lastCompressedVol = sagaSummaries.reduce(
      (max, s) => Math.max(max, s.volumeRange[1]),
      0,
    );
    const uncompressedVols = volumeSummaries
      .filter((v) => v.volumeNumber > lastCompressedVol)
      .sort((a, b) => a.volumeNumber - b.volumeNumber);
    if (uncompressedVols.length >= sagaHorizon) {
      const batchToCompress = uncompressedVols.slice(0, sagaHorizon);
      const nextSagaNum = sagaSummaries.length + 1;
      const { sagaSummary, reasoning } = await summarizeCompletedSaga({
        gateway: this.gateway,
        sagaNumber: nextSagaNum,
        volumes: batchToCompress,
        currentWorldLedger: worldLedger,
      });
      if (reasoning) {
        await this.repo.writeReasoningLog(`saga-summary-${nextSagaNum}`, reasoning);
      }
      sagaSummaries.push(sagaSummary);
      await this.repo.writeSagaSummaries(sagaSummaries);
      this.emit({
        type: "saga_compressed",
        sagaNumber: sagaSummary.sagaNumber,
        volumeRange: sagaSummary.volumeRange,
      });
    }

    if (existing) return existing;

    let bookOutline = await this.repo.readBookOutline();
    const worldBible = await this.repo.readWorldBible();
    const foreshadowing = await this.repo.readForeshadowing();

    const openFsText = selectRelevantForeshadowing({
      foreshadowing,
      currentVolume: volumeNumber,
      maxItems: 25,
    })
      .map((f) => `- ${f.id}（第${f.plantedChapter}章，目标卷=${f.targetResolveVolume ?? "未定"}）：${f.summary}`)
      .join("\n");

    // 3. Rolling Saga Extension: if entering a volume beyond planned L1 bookOutline.volumes, plan next Saga
    const maxPlannedVol = bookOutline.volumes.reduce(
      (max, v) => Math.max(max, v.volumeNumber),
      0,
    );
    if (volumeNumber > maxPlannedVol) {
      const totalPossibleVols = Math.max(
        volumeNumber,
        Math.ceil(config.targetTotalChapters / config.chaptersPerVolume),
      );
      const fromVolume = maxPlannedVol + 1;
      const toVolume = Math.min(totalPossibleVols, fromVolume + sagaHorizon - 1);
      const { extension, reasoning } = await extendBookOutlineSaga({
        gateway: this.gateway,
        worldBible,
        bookOutline,
        sagaSummaries,
        recentVolumeSummaries: volumeSummaries,
        worldLedger,
        openForeshadowingSummary: openFsText,
        fromVolume,
        toVolume,
        chaptersPerVolume: config.chaptersPerVolume,
        targetTotalChapters: config.targetTotalChapters,
        serialMode: config.serialMode,
        narrativeMode: config.style.narrativeMode,
      });
      if (reasoning) {
        await this.repo.writeReasoningLog(`architect-saga-v${fromVolume}-${toVolume}`, reasoning);
      }
      const existingVolMap = new Map(bookOutline.volumes.map((v) => [v.volumeNumber, v]));
      for (const nv of extension.newVolumes) {
        existingVolMap.set(nv.volumeNumber, nv);
      }
      bookOutline = {
        ...bookOutline,
        protagonistArc: extension.updatedProtagonistArc?.trim() || bookOutline.protagonistArc,
        endingAnchor: extension.updatedEndingAnchor?.trim() || bookOutline.endingAnchor,
        volumes: Array.from(existingVolMap.values()).sort(
          (a, b) => a.volumeNumber - b.volumeNumber,
        ),
      };
      await this.repo.writeBookOutline(bookOutline);
      this.emit({
        type: "saga_extended",
        fromVolume,
        toVolume,
        newTotalChapters: config.targetTotalChapters,
      });
    }

    const startChapter = (volumeNumber - 1) * config.chaptersPerVolume + 1;
    const endChapter = Math.min(config.targetTotalChapters, volumeNumber * config.chaptersPerVolume);

    const { volumeOutline, reasoning } = await generateNextVolumeOutline({
      gateway: this.gateway,
      worldBible,
      bookOutline,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      volumeNumber,
      startChapter,
      endChapter,
      openForeshadowingSummary: openFsText,
      narrativeMode: config.style.narrativeMode,
    });
    if (reasoning) {
      await this.repo.writeReasoningLog(`architect-vol-${volumeNumber}`, reasoning);
    }

    await this.repo.writeVolumeOutline(volumeOutline);
    return volumeOutline;
  }

  private async syncRunStateUsageOnly(): Promise<void> {
    const latest = await this.repo.readRunState();
    const usage = this.gateway.getUsage();
    if (
      usage.totalPromptTokens !== latest.usage.totalPromptTokens ||
      usage.totalCompletionTokens !== latest.usage.totalCompletionTokens ||
      usage.estimatedCostUsd !== latest.usage.estimatedCostUsd
    ) {
      await this.repo.writeRunState({
        ...latest,
        usage,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  /**
   * Dynamically extends an existing novel's target chapters / serialMode and optionally rolls out
   * the next Saga in bookOutline.volumes immediately (supports scaling 100 -> 500 -> 1000+ chapters).
   */
  async extendNovel(options: ExtendNovelOptions): Promise<ExtendNovelResult> {
    if (options.onEvent) {
      this.listener = options.onEvent;
      this.gateway.setEventListener(options.onEvent);
    }

    const config = await this.repo.readConfig();
    const runState = await this.repo.readRunState();
    this.gateway.loadUsage(runState.usage);

    const prevTarget = config.targetTotalChapters;
    let nextTarget = prevTarget;
    if (typeof options.newTargetTotalChapters === "number") {
      nextTarget = Math.max(
        runState.completedChapters,
        Math.min(2000, Math.floor(options.newTargetTotalChapters)),
      );
    } else if (typeof options.addVolumes === "number" && options.addVolumes > 0) {
      nextTarget = Math.min(
        2000,
        prevTarget + Math.floor(options.addVolumes) * config.chaptersPerVolume,
      );
    }

    const nextSerialMode = options.serialMode ?? config.serialMode ?? "fixed";
    const updatedConfig: NovelConfig = {
      ...config,
      targetTotalChapters: Math.max(3, nextTarget),
      serialMode: nextSerialMode,
    };
    await this.repo.writeConfig(updatedConfig);

    let bookOutline = await this.repo.readBookOutline();
    const maxPlannedVol = bookOutline.volumes.reduce(
      (max, v) => Math.max(max, v.volumeNumber),
      0,
    );

    // If the last planned volume was previously capped at an unaligned `prevTarget`, expand its `chapterRange[1]`
    // up to its natural volume boundary so `resolveVolumeClosingContext` unlocks from premature `volume_closing`.
    if (updatedConfig.targetTotalChapters > prevTarget && maxPlannedVol > 0) {
      let outlineRangeAdjusted = false;
      const normalizedVolumes = bookOutline.volumes.map((v) => {
        if (v.volumeNumber !== maxPlannedVol) return v;
        const naturalVolEnd = Math.min(
          updatedConfig.targetTotalChapters,
          v.volumeNumber * updatedConfig.chaptersPerVolume,
        );
        if (v.chapterRange[1] < naturalVolEnd) {
          outlineRangeAdjusted = true;
          return {
            ...v,
            chapterRange: [v.chapterRange[0], naturalVolEnd] as [number, number],
          };
        }
        return v;
      });
      if (outlineRangeAdjusted) {
        bookOutline = { ...bookOutline, volumes: normalizedVolumes };
        await this.repo.writeBookOutline(bookOutline);
      }
    }

    const totalNeededVols = Math.ceil(
      updatedConfig.targetTotalChapters / updatedConfig.chaptersPerVolume,
    );
    let addedPlannedVolumes = 0;

    try {
      if (options.planNextSagaNow && totalNeededVols > maxPlannedVol) {
        const sagaHorizon = Math.max(2, updatedConfig.sagaHorizonVolumes ?? 4);
        const fromVolume = maxPlannedVol + 1;
        const toVolume = Math.min(totalNeededVols, fromVolume + sagaHorizon - 1);
        const [worldBible, volumeSummaries, sagaSummaries, initialWorldLedger, foreshadowing] =
          await Promise.all([
            this.repo.readWorldBible(),
            this.repo.readVolumeSummaries(),
            this.repo.readSagaSummaries(),
            this.repo.readWorldLedger(),
            this.repo.readForeshadowing(),
          ]);
        let worldLedger = initialWorldLedger;

        // If the final previously planned volume is already completed, summarize it first so the new Saga inherits its payoff & WorldLedger
        const lastPlannedVolMeta = bookOutline.volumes.find((v) => v.volumeNumber === maxPlannedVol);
        const lastPlannedEndCh =
          lastPlannedVolMeta?.chapterRange[1] ?? maxPlannedVol * updatedConfig.chaptersPerVolume;
        if (
          maxPlannedVol >= 1 &&
          runState.completedChapters >= lastPlannedEndCh &&
          !volumeSummaries.some((v) => v.volumeNumber === maxPlannedVol)
        ) {
          const prevOutline = await this.repo.readVolumeOutline(maxPlannedVol);
          if (prevOutline) {
            const chapterSummaries = await this.repo.readChapterSummaries();
            const { summary, reasoning: sumReasoning } = await summarizeCompletedVolume({
              gateway: this.gateway,
              volumeOutline: prevOutline,
              chapterSummaries,
              currentWorldLedger: worldLedger,
            });
            if (sumReasoning) {
              await this.repo.writeReasoningLog(`vol-summary-${maxPlannedVol}`, sumReasoning);
            }
            volumeSummaries.push(summary);
            await this.repo.writeVolumeSummaries(volumeSummaries);
            if (summary.worldProgression) {
              worldLedger = mergeWorldLedgerUpdate(
                worldLedger,
                summary.worldProgression,
                maxPlannedVol,
              );
              await this.repo.writeWorldLedger(worldLedger);
            }
          }
        }

        const openFsText = selectRelevantForeshadowing({
          foreshadowing,
          currentVolume: fromVolume,
          maxItems: 25,
        })
          .map((f) => `- ${f.id}（第${f.plantedChapter}章）：${f.summary}`)
          .join("\n");

        const { extension, reasoning } = await extendBookOutlineSaga({
          gateway: this.gateway,
          worldBible,
          bookOutline,
          sagaSummaries,
          recentVolumeSummaries: volumeSummaries,
          worldLedger,
          openForeshadowingSummary: openFsText,
          fromVolume,
          toVolume,
          chaptersPerVolume: updatedConfig.chaptersPerVolume,
          targetTotalChapters: updatedConfig.targetTotalChapters,
          serialMode: updatedConfig.serialMode,
          userDirectionHint: options.directionHint,
          narrativeMode: updatedConfig.style.narrativeMode,
        });
        if (reasoning) {
          await this.repo.writeReasoningLog(`architect-saga-v${fromVolume}-${toVolume}`, reasoning);
        }
        const existingVolMap = new Map(bookOutline.volumes.map((v) => [v.volumeNumber, v]));
        for (const nv of extension.newVolumes) {
          existingVolMap.set(nv.volumeNumber, nv);
        }
        bookOutline = {
          ...bookOutline,
          protagonistArc: extension.updatedProtagonistArc?.trim() || bookOutline.protagonistArc,
          endingAnchor: extension.updatedEndingAnchor?.trim() || bookOutline.endingAnchor,
          volumes: Array.from(existingVolMap.values()).sort(
            (a, b) => a.volumeNumber - b.volumeNumber,
          ),
        };
        await this.repo.writeBookOutline(bookOutline);
        addedPlannedVolumes = bookOutline.volumes.length - maxPlannedVol;

        this.emit({
          type: "saga_extended",
          fromVolume,
          toVolume,
          newTotalChapters: updatedConfig.targetTotalChapters,
        });
      }
    } finally {
      await this.syncRunStateUsageOnly();
    }

    return {
      previousTargetTotalChapters: prevTarget,
      targetTotalChapters: updatedConfig.targetTotalChapters,
      serialMode: updatedConfig.serialMode,
      plannedVolumes: bookOutline.volumes.length,
      addedPlannedVolumes,
    };
  }

  async runChapters(options: RunOptions = {}): Promise<RunSummary> {
    if (options.onEvent) {
      this.listener = options.onEvent;
      this.gateway.setEventListener(options.onEvent);
    }

    const config = await this.repo.readConfig();
    let runState = await this.repo.readRunState();
    this.gateway.loadUsage(runState.usage);

    const remainingTotal = Math.max(0, config.targetTotalChapters - runState.completedChapters);
    const requested = options.outlineOnly ? 1 : (options.chapters ?? remainingTotal);
    const toRun = Math.min(requested, remainingTotal);

    let completedThisRun = 0;
    let stoppedEarly = false;
    let pausedAfterOutline = false;
    let plannedChapter: number | undefined;

    try {
      for (let i = 0; i < toRun; i++) {
        if (options.signal?.aborted) {
          stoppedEarly = true;
          this.emit({
            type: "warning",
            message: "收到停止指令，已在章节边界安全暂停（下次可断点续跑）。",
          });
          break;
        }
        runState = await this.repo.readRunState();
        const chapterNumber = runState.completedChapters + 1;
        const isResumingThisChapter =
          Boolean(options.resume) && runState.currentChapter === chapterNumber;
        const resumeStage: RunStage | undefined = isResumingThisChapter
          ? runState.currentStage
          : undefined;
        const resumeRewriteAttempt = isResumingThisChapter ? runState.rewriteAttempt : 0;

        const outcome = await this.runSingleChapter(
          config,
          chapterNumber,
          runState.completedChapters,
          resumeStage,
          {
            outlineOnly: Boolean(options.outlineOnly),
            adHocDirectorNote: i === 0 ? options.directorNote : undefined,
            resumeRewriteAttempt,
          },
        );
        if (outcome.pausedAfterOutline) {
          pausedAfterOutline = true;
          plannedChapter = chapterNumber;
          break;
        }
        completedThisRun += 1;
      }
    } finally {
      await this.syncRunStateUsageOnly();
    }

    const finalState = await this.repo.readRunState();
    return {
      chaptersCompletedThisRun: completedThisRun,
      lastCompletedChapter: finalState.completedChapters,
      totalCompletedChapters: finalState.completedChapters,
      stoppedEarly,
      pausedAfterOutline: pausedAfterOutline || undefined,
      plannedChapter,
    };
  }

  async planNextChapter(options?: {
    directorNote?: string;
    onEvent?: EngineEventListener;
  }): Promise<ChapterBeats> {
    const summary = await this.runChapters({
      chapters: 1,
      resume: false,
      outlineOnly: true,
      directorNote: options?.directorNote,
      onEvent: options?.onEvent,
    });
    const targetChapter = summary.plannedChapter ?? summary.lastCompletedChapter + 1;
    const beats = await this.repo.readChapterBeats(targetChapter);
    if (!beats) {
      throw new Error(`Failed to load planned beats for chapter ${targetChapter}`);
    }
    return beats;
  }

  private async runSingleChapter(
    config: NovelConfig,
    chapterNumber: number,
    completedChapters: number,
    resumeStage?: RunStage,
    execOpts?: {
      outlineOnly?: boolean;
      adHocDirectorNote?: string;
      resumeRewriteAttempt?: number;
    },
  ): Promise<{ pausedAfterOutline?: boolean }> {
    this.emit({
      type: "chapter_started",
      chapterNumber,
      resumedFrom: resumeStage,
    });

    if (!resumeStage) {
      await this.repo.clearTempDir(chapterNumber);
    }

    let effectiveAdHocNote = execOpts?.adHocDirectorNote?.trim() || undefined;
    if (effectiveAdHocNote) {
      await this.repo.writeTempFile(chapterNumber, "ad-hoc-note.txt", effectiveAdHocNote);
    } else if (resumeStage) {
      const savedNote = await this.repo.readTempFile(chapterNumber, "ad-hoc-note.txt");
      if (savedNote?.trim()) {
        effectiveAdHocNote = savedNote.trim();
      }
    }

    const volumeNumber = Math.floor((chapterNumber - 1) / config.chaptersPerVolume) + 1;
    let volumeOutline = await this.ensureVolumeOutline(config, volumeNumber);
    const worldBible = await this.repo.readWorldBible();
    const styleGuide = await this.repo.readStyleGuide();
    const bookOutline = await this.repo.readBookOutline();
    const volumeSummaries = await this.repo.readVolumeSummaries();
    const sagaSummaries = await this.repo.readSagaSummaries();
    const worldLedger = await this.repo.readWorldLedger();
    const characters = await this.repo.readCharacters();
    const foreshadowing = await this.repo.readForeshadowing();
    const canonicalFacts = await this.repo.readCanonicalFacts();
    const directorNotes = await this.repo.readDirectorNotes();
    const { text: directorDirectivesText, appliedChapterNoteIds } = resolveActiveDirectorNotes(
      directorNotes,
      chapterNumber,
      volumeNumber,
      effectiveAdHocNote,
    );
    const timeline = await this.repo.readTimeline();
    const allSummaries = await this.repo.readChapterSummaries();
    const closingContext = resolveVolumeClosingContext({
      config,
      bookOutline,
      chapterNumber,
      volumeNumber,
    });

    const shouldAudit =
      chapterNumber > 1 && (chapterNumber - 1) % config.auditIntervalChapters === 0;
    const minStageOrder = resumeStage ? STAGE_ORDER[resumeStage] : 0;

    // 1. Periodic Arc Audit (and carry forward latest active audit across the audit interval)
    let latestAudit: ArcAuditReport | undefined;
    if (shouldAudit) {
      const cachedAudit = await this.repo.readTempFile(chapterNumber, "audit.json");
      if (cachedAudit && minStageOrder > STAGE_ORDER.AUDIT) {
        latestAudit = ArcAuditReportSchema.parse(JSON.parse(cachedAudit));
      } else {
        await this.persistStage(chapterNumber, "AUDIT", completedChapters);
        this.emit({ type: "stage_started", chapterNumber, stage: "AUDIT" });
        const { report, reasoning } = await auditStoryArc({
          gateway: this.gateway,
          upcomingChapter: chapterNumber,
          bookOutline,
          volumeOutline,
          recentSummaries: allSummaries,
          foreshadowing,
          characters,
          narrativeMode: config.style.narrativeMode,
        });
        if (reasoning) {
          await this.repo.writeReasoningLog(`audit-ch-${chapterNumber}`, reasoning);
        }
        latestAudit = report;
        await this.repo.writeAuditReport(report);
        await this.repo.writeTempFile(chapterNumber, "audit.json", JSON.stringify(report, null, 2));

        // Prune duplicate or already-resolved foreshadowing items flagged by Arc Auditor
        if (report.foreshadowingIdsToClose.length > 0) {
          const closeMap = new Map(report.foreshadowingIdsToClose.map((c) => [c.id, c]));
          let changed = false;
          for (const item of foreshadowing) {
            const closeCmd = closeMap.get(item.id);
            if (closeCmd && (item.status === "open" || item.status === "hinted")) {
              item.status = closeCmd.status;
              if (closeCmd.status === "resolved") {
                item.resolvedChapter = chapterNumber - 1;
              }
              item.resolutionNote = `[ArcAudit ch.${chapterNumber}] ${closeCmd.reason}`;
              changed = true;
            }
          }
          if (changed) {
            await this.repo.writeForeshadowing(foreshadowing);
          }
        }

        // Apply updated upcoming chapter sketches into volumeOutline if provided
        if (report.updatedUpcomingSketches.length > 0) {
          const sketchMap = new Map(
            volumeOutline.chapterSketches.map((sk) => [sk.chapterNumber, sk]),
          );
          for (const upd of report.updatedUpcomingSketches) {
            if (upd.chapterNumber >= chapterNumber) {
              sketchMap.set(upd.chapterNumber, upd);
            }
          }
          volumeOutline = {
            ...volumeOutline,
            chapterSketches: Array.from(sketchMap.values()).sort(
              (a, b) => a.chapterNumber - b.chapterNumber,
            ),
          };
          await this.repo.writeVolumeOutline(volumeOutline);
        }
        this.emit({
          type: "stage_completed",
          chapterNumber,
          stage: "AUDIT",
          detail: `${report.driftAssessment} (overdue fs: ${report.overdueForeshadowingIds.length})`,
        });
      }
    } else {
      const priorAudits = await this.repo.listAuditReports();
      const recentAudit = priorAudits
        .filter(
          (a) =>
            a.auditedAtChapter <= chapterNumber &&
            chapterNumber - a.auditedAtChapter < config.auditIntervalChapters,
        )
        .sort((a, b) => b.auditedAtChapter - a.auditedAtChapter)[0];
      if (recentAudit) {
        latestAudit = recentAudit;
      }
    }

    // Collect recent chapters for tail continuity, rolling banlist, cross-chapter echo & ending motif check
    const banWindow = config.style.antiRepetition.rollingBanWindowChapters;
    const endingWindow = Math.max(banWindow, config.style.antiRepetition.endingEchoWindowChapters);
    const recentChapterObjs: Array<{ chapterNumber: number; body: string }> = [];
    const recentChapterEndings: Array<{ chapterNumber: number; tail: string }> = [];
    for (let ch = Math.max(1, chapterNumber - endingWindow); ch < chapterNumber; ch++) {
      const body = await this.repo.readChapterText(ch);
      if (body) {
        recentChapterEndings.push({ chapterNumber: ch, tail: body.trim().slice(-200) });
        if (ch >= chapterNumber - banWindow) {
          recentChapterObjs.push({ chapterNumber: ch, body });
        }
      }
    }
    const prevChapterBody = recentChapterObjs.find((c) => c.chapterNumber === chapterNumber - 1)?.body;
    const previousChapterTail = prevChapterBody ? prevChapterBody.slice(-1200) : undefined;

    // 2. OUTLINE stage (with pre-outline FTS5 history recall for long-range continuity)
    let beats: ChapterBeats;
    const existingBeats = await this.repo.readChapterBeats(chapterNumber);
    if (existingBeats && minStageOrder > STAGE_ORDER.OUTLINE) {
      beats = existingBeats;
    } else {
      await this.persistStage(chapterNumber, "OUTLINE", completedChapters);
      this.emit({ type: "stage_started", chapterNumber, stage: "OUTLINE" });
      const sketchForSearch = volumeOutline.chapterSketches.find(
        (sk) => sk.chapterNumber === chapterNumber,
      );
      const { detailed: activeSearchChars } = selectActiveCharactersForContext({
        characters,
        currentChapter: chapterNumber,
        queryTexts: sketchForSearch ? [sketchForSearch.workingTitle, sketchForSearch.summary] : [],
        maxDetailed: 8,
      });
      const outlineKeywords = buildResolvedSearchKeywords({
        rawTerms: sketchForSearch
          ? [sketchForSearch.workingTitle, sketchForSearch.conflictPattern, sketchForSearch.summary]
          : [],
        featuredCharRefs: activeSearchChars.map((c) => c.name),
        characters,
        foreshadowing,
      });
      const outlineHistoryHits =
        chapterNumber > 6
          ? await this.repo.searchHistory(outlineKeywords, chapterNumber - 6, 4)
          : [];
      const { beats: generatedBeats, reasoning } = await generateChapterBeats({
        gateway: this.gateway,
        config,
        worldBible,
        styleGuide,
        bookOutline,
        volumeOutline,
        volumeSummaries,
        sagaSummaries,
        worldLedger,
        chapterNumber,
        timeline,
        characters,
        foreshadowing,
        canonicalFacts,
        recentSummaries: allSummaries,
        previousChapterTail,
        historyHits: outlineHistoryHits,
        latestAudit,
        closingContext,
        directorDirectivesText,
      });
      if (reasoning) {
        await this.repo.writeReasoningLog(`outliner-ch-${chapterNumber}`, reasoning);
      }
      beats = ChapterBeatsSchema.parse(generatedBeats);
      await this.repo.writeChapterBeats(beats);
      await this.repo.writeTempFile(chapterNumber, "beats.json", JSON.stringify(beats, null, 2));
      this.emit({
        type: "stage_completed",
        chapterNumber,
        stage: "OUTLINE",
        detail: `《${beats.title}》(${beats.beats.length} beats, ${beats.openingType}→${beats.endingType}, emo=${beats.emotionalBeat}${closingContext.mode !== "normal" ? `, ${closingContext.mode}` : ""})`,
      });
    }

    if (execOpts?.outlineOnly) {
      await this.persistStage(chapterNumber, "DRAFT", completedChapters);
      this.emit({
        type: "outline_awaiting_approval",
        chapterNumber,
        title: beats.title,
      });
      return { pausedAfterOutline: true };
    }

    // Build dynamic rolling banlist & FTS5 history retrieval
    const whitelist = extractEntityWhitelist(
      characters,
      config.style.antiRepetition.customWhitelistEntities,
      { bookOutline, foreshadowing, canonicalFacts },
    );
    const rollingBanlist = buildDynamicRollingBanlist(
      recentChapterObjs.map((c) => c.body),
      whitelist,
      config.style.antiRepetition.rollingBanTopK,
      [...DEFAULT_TIER1_CLICHES, ...config.style.antiRepetition.extraBannedPhrases],
    );

    const relevantFs = selectRelevantForeshadowing({
      foreshadowing,
      currentVolume: volumeNumber,
      queryTexts: [
        beats.title,
        beats.coreConflict ?? "",
        ...beats.featuredCharacters,
        ...beats.foreshadowingToAdvanceOrResolve,
      ],
      maxItems: 18,
    });

    const searchKeywords = buildResolvedSearchKeywords({
      featuredCharRefs: beats.featuredCharacters,
      foreshadowingRefs: beats.foreshadowingToAdvanceOrResolve,
      rawTerms: [
        beats.title,
        beats.coreConflict,
        ...beats.beats.map((b) => b.sceneLocation),
      ],
      characters,
      foreshadowing,
    });
    const historyHits =
      chapterNumber > 6
        ? await this.repo.searchHistory(searchKeywords, chapterNumber - 6, 4)
        : [];

    // 3. DRAFT → LINT → CRITIC loop with bounded rewrites & best-candidate tracking
    const chapterWarnings: string[] = [];
    const maxRewrites = config.limits.maxRewritesPerChapter;
    let draftBody = "";
    let lintReport!: StyleLintReport;
    let criticReview!: CriticReview;
    let attemptsUsed = 0;

    const cachedDraft = await this.repo.readTempFile(chapterNumber, "draft.md");
    const cachedCritic = await this.repo.readTempFile(chapterNumber, "critic.json");

    if (cachedDraft && cachedCritic && minStageOrder >= STAGE_ORDER.POLISH) {
      draftBody = cachedDraft;
      criticReview = CriticReviewSchema.parse(JSON.parse(cachedCritic));
      lintReport = lintChapter({
        body: draftBody,
        styleConfig: config.style,
        beatCount: beats.beats.length,
        whitelistEntities: whitelist,
        rollingBanlist,
        recentChapters: recentChapterObjs,
        recentChapterEndings,
      });
      attemptsUsed = 1;
    } else {
      let bestCandidate:
        | { body: string; lint: StyleLintReport; critic?: CriticReview; score: number }
        | undefined;

      const requestedResumeAttempt = Math.max(
        0,
        Math.min(maxRewrites, execOpts?.resumeRewriteAttempt ?? 0),
      );
      let startAttempt = 0;
      if (requestedResumeAttempt > 0 && cachedDraft) {
        draftBody = cachedDraft;
        lintReport = lintChapter({
          body: draftBody,
          styleConfig: config.style,
          beatCount: beats.beats.length,
          whitelistEntities: whitelist,
          rollingBanlist,
          recentChapters: recentChapterObjs,
          recentChapterEndings,
        });
        if (cachedCritic) {
          criticReview = CriticReviewSchema.parse(JSON.parse(cachedCritic));
        }
        const initialScore = computeCompositeScore(lintReport, criticReview);
        bestCandidate = {
          body: draftBody,
          lint: lintReport,
          critic: criticReview,
          score: initialScore,
        };
        startAttempt = requestedResumeAttempt;
      }

      for (let attempt = startAttempt; attempt <= maxRewrites; attempt++) {
        attemptsUsed = attempt + 1;
        await this.persistStage(chapterNumber, "DRAFT", completedChapters, attempt);
        this.emit({ type: "stage_started", chapterNumber, stage: "DRAFT", attempt: attemptsUsed });

        if (attempt === 0 && cachedDraft && minStageOrder > STAGE_ORDER.DRAFT) {
          draftBody = cachedDraft;
        } else if (attempt === 0) {
          const drafted = await draftChapter({
            gateway: this.gateway,
            worldBible,
            styleGuide,
            bookOutline,
            volumeOutline,
            volumeSummaries,
            sagaSummaries,
            worldLedger,
            beats,
            timeline,
            characters,
            relevantForeshadowing: relevantFs,
            canonicalFacts,
            recentSummaries: allSummaries.slice(-6),
            previousChapterTail,
            historyHits,
            rollingBanlist,
            narrativeMode: config.style.narrativeMode,
            closingContext,
            directorDirectivesText,
          });
          if (drafted.reasoning) {
            await this.repo.writeReasoningLog(`writer-ch-${chapterNumber}-a1`, drafted.reasoning);
          }
          draftBody = drafted.body;
        } else {
          const revised = await reviseChapter({
            gateway: this.gateway,
            worldBible,
            styleGuide,
            bookOutline,
            volumeOutline,
            volumeSummaries,
            sagaSummaries,
            worldLedger,
            beats,
            timeline,
            characters,
            relevantForeshadowing: relevantFs,
            canonicalFacts,
            recentSummaries: allSummaries.slice(-6),
            previousChapterTail,
            historyHits,
            rollingBanlist,
            previousDraft: draftBody,
            lintReport,
            criticReview,
            narrativeMode: config.style.narrativeMode,
            closingContext,
            directorDirectivesText,
          });
          if (revised.reasoning) {
            await this.repo.writeReasoningLog(
              `writer-revise-ch-${chapterNumber}-a${attemptsUsed}`,
              revised.reasoning,
            );
          }
          draftBody = revised.body;
        }

        await this.repo.writeTempFile(chapterNumber, "draft.md", draftBody);
        this.emit({
          type: "stage_completed",
          chapterNumber,
          stage: "DRAFT",
          detail: `${countChineseWords(draftBody)} 字 (attempt ${attemptsUsed})`,
        });

        // 4. 0-Token Bidirectional StyleLinter
        await this.persistStage(chapterNumber, "LINT", completedChapters, attempt);
        this.emit({ type: "stage_started", chapterNumber, stage: "LINT", attempt: attemptsUsed });
        lintReport = lintChapter({
          body: draftBody,
          styleConfig: config.style,
          beatCount: beats.beats.length,
          whitelistEntities: whitelist,
          rollingBanlist,
          recentChapters: recentChapterObjs,
          recentChapterEndings,
        });
        this.emit({
          type: "lint_completed",
          chapterNumber,
          phase: "draft",
          report: lintReport,
        });

        if (lintReport.verdict === "HARD_FAIL" && attempt < maxRewrites) {
          const candidateScore = computeCompositeScore(lintReport);
          if (!bestCandidate || candidateScore > bestCandidate.score) {
            bestCandidate = { body: draftBody, lint: lintReport, score: candidateScore };
          }
          continue;
        }

        // 5. Critic LLM Review
        await this.persistStage(chapterNumber, "CRITIC", completedChapters, attempt);
        this.emit({ type: "stage_started", chapterNumber, stage: "CRITIC", attempt: attemptsUsed });
        const reviewed = await reviewChapter({
          gateway: this.gateway,
          worldBible,
          styleGuide,
          bookOutline,
          volumeOutline,
          volumeSummaries,
          sagaSummaries,
          worldLedger,
          beats,
          timeline,
          characters,
          relevantForeshadowing: relevantFs,
          canonicalFacts,
          recentSummaries: allSummaries.slice(-6),
          previousChapterTail,
          historyHits,
          draftBody,
          lintReport,
          narrativeMode: config.style.narrativeMode,
          closingContext,
          directorDirectivesText,
        });
        if (reviewed.reasoning) {
          await this.repo.writeReasoningLog(
            `critic-ch-${chapterNumber}-a${attemptsUsed}`,
            reviewed.reasoning,
          );
        }
        criticReview = reviewed.review;
        await this.repo.writeTempFile(
          chapterNumber,
          "critic.json",
          JSON.stringify(criticReview, null, 2),
        );
        this.emit({ type: "critic_completed", chapterNumber, review: criticReview });

        const composite = computeCompositeScore(lintReport, criticReview);
        if (!bestCandidate || composite >= bestCandidate.score) {
          bestCandidate = {
            body: draftBody,
            lint: lintReport,
            critic: criticReview,
            score: composite,
          };
        }

        const criticalErrors = criticReview.continuityErrors.filter(
          (e) => e.severity === "critical",
        );
        const hasSevereReadabilityFailure =
          (typeof criticReview.clarityScore === "number" && criticReview.clarityScore < 70) ||
          (typeof criticReview.engagementScore === "number" && criticReview.engagementScore < 70) ||
          (criticReview.engagementIssues ?? []).some((e) => e.type === "broken_opening_seam");

        const canRouteLocalCriticalToLineEditor =
          !criticReview.pass &&
          !hasSevereReadabilityFailure &&
          lintReport.verdict !== "HARD_FAIL" &&
          criticReview.beatCoverage.missingBeats.length === 0 &&
          criticReview.overallScore >= 82 &&
          criticalErrors.length <= 1 &&
          criticReview.oocIssues.length <= 2 &&
          /不必整章重写|不做整章重写|不必回炉重写|留给\s*LineEditor|定点(?:手术|返工)/.test(
            criticReview.revisionInstructions,
          );

        const hasCriticalLogicError =
          !criticReview.pass ||
          criticalErrors.length > 0 ||
          criticReview.beatCoverage.missingBeats.length > 0 ||
          hasSevereReadabilityFailure;

        if (
          (!hasCriticalLogicError && lintReport.verdict !== "HARD_FAIL") ||
          canRouteLocalCriticalToLineEditor
        ) {
          break;
        }

        if (attempt === maxRewrites && bestCandidate) {
          draftBody = bestCandidate.body;
          lintReport = bestCandidate.lint;
          if (bestCandidate.critic) criticReview = bestCandidate.critic;
          const warnMsg = `第 ${chapterNumber} 章达到最大重写上限 (${maxRewrites + 1} 次)，已择优放行（Linter=${lintReport.score}, Critic=${criticReview.overallScore}, Naturalness=${criticReview.naturalnessScore}）`;
          chapterWarnings.push(warnMsg);
          this.emit({ type: "warning", chapterNumber, message: warnMsg });
        }
      }
    }

    // 6. Surgical LineEditor (POLISH) + Post-Polish Safety Guard
    let finalBody = draftBody;
    let postPolishLint: StyleLintReport | undefined;
    let lineEditorApplied = false;
    let lineEditorDecision: ChapterReviewLog["lineEditorDecision"] = "skipped_clean";
    const wordCountBeforePolish = countChineseWords(draftBody);

    const cachedPolished = await this.repo.readTempFile(chapterNumber, "polished.md");
    if (cachedPolished && minStageOrder > STAGE_ORDER.POLISH) {
      finalBody = cachedPolished;
      lineEditorApplied = true;
      lineEditorDecision = "applied";
      postPolishLint = lintChapter({
        body: finalBody,
        styleConfig: config.style,
        beatCount: beats.beats.length,
        whitelistEntities: whitelist,
        rollingBanlist,
        recentChapters: recentChapterObjs,
        recentChapterEndings,
      });
    } else {
      await this.persistStage(chapterNumber, "POLISH", completedChapters);
      const mode = config.style.antiRepetition.lineEditorMode;
      const hasAnyContinuity = criticReview.continuityErrors.length > 0;
      const hasOoc = criticReview.oocIssues.length > 0;
      const hasEngagementIssues = (criticReview.engagementIssues?.length ?? 0) > 0;
      const hasActionableLintIssue = lintReport.issues.some((i) => i.code !== "word_count_low");
      const hasPolishTargets =
        hasActionableLintIssue ||
        criticReview.bloatIssues.length > 0 ||
        criticReview.naturalnessIssues.length > 0 ||
        hasEngagementIssues ||
        hasAnyContinuity ||
        hasOoc ||
        (!criticReview.pass && criticReview.revisionInstructions.trim().length > 0);

      if (mode === "off") {
        lineEditorDecision = "skipped_off";
        this.emit({
          type: "polish_decision",
          chapterNumber,
          decision: "skipped_off",
          beforeWords: wordCountBeforePolish,
          afterWords: wordCountBeforePolish,
          reason: "配置已关闭 LineEditor",
        });
      } else if (mode === "surgical" && !hasPolishTargets) {
        lineEditorDecision = "skipped_clean";
        this.emit({
          type: "polish_decision",
          chapterNumber,
          decision: "skipped_clean",
          beforeWords: wordCountBeforePolish,
          afterWords: wordCountBeforePolish,
          reason: "初稿无套话/冗余/机械感病灶，保留原稿鲜活语感",
        });
      } else {
        this.emit({ type: "stage_started", chapterNumber, stage: "POLISH" });
        const polished = await polishChapter({
          gateway: this.gateway,
          beats,
          characters,
          draftBody,
          lintReport,
          criticReview,
          rollingBanlist,
          narrativeMode: config.style.narrativeMode,
          directorInstruction: directorDirectivesText,
        });
        if (polished.reasoning) {
          await this.repo.writeReasoningLog(`line-editor-ch-${chapterNumber}`, polished.reasoning);
        }

        let candidateBody = polished.body;
        let candidateWords = countChineseWords(candidateBody);
        let trimRatio =
          wordCountBeforePolish > 0
            ? (wordCountBeforePolish - candidateWords) / wordCountBeforePolish
            : 0;
        let expandRatio =
          wordCountBeforePolish > 0
            ? (candidateWords - wordCountBeforePolish) / wordCountBeforePolish
            : 0;

        let candidateLint = lintChapter({
          body: candidateBody,
          styleConfig: config.style,
          beatCount: beats.beats.length,
          whitelistEntities: whitelist,
          rollingBanlist,
          recentChapters: recentChapterObjs,
          recentChapterEndings,
        });

        // If LineEditor kept safe length & fixed Critic's issues, but accidentally introduced a
        // minor Linter dip (e.g., 1 rolling-ban phrase), give it 1 fast Linter-only cleanup pass
        // instead of discarding all Critic continuity/naturalness/OOC improvements.
        const hasHighValueCriticFixes =
          criticReview.continuityErrors.length > 0 ||
          criticReview.oocIssues.length > 0 ||
          (criticReview.engagementIssues?.length ?? 0) > 0 ||
          criticReview.naturalnessIssues.length >= 2;
        const maxScoreDrop = hasHighValueCriticFixes ? 12 : 8;
        const initialTruncated = candidateLint.issues.some((i) => i.code === "truncated_ending");
        const initialOverTrimmed = trimRatio > config.style.antiRepetition.maxSafeTrimRatio;
        const initialOverExpanded = expandRatio > config.style.antiRepetition.maxSafeExpandRatio;
        const initialNeedsCleanup =
          candidateLint.score < lintReport.score - 8 ||
          candidateLint.verdict === "HARD_FAIL";

        if (!initialTruncated && !initialOverTrimmed && !initialOverExpanded && initialNeedsCleanup) {
          const cleanupCritic: CriticReview = {
            pass: true,
            overallScore: criticReview.overallScore,
            naturalnessScore: criticReview.naturalnessScore,
            continuityErrors: [],
            oocIssues: [],
            bloatIssues: [],
            naturalnessIssues: [],
            engagementIssues: [],
            beatCoverage: criticReview.beatCoverage,
            revisionInstructions: "",
          };
          const cleaned = await polishChapter({
            gateway: this.gateway,
            beats,
            characters,
            draftBody: candidateBody,
            lintReport: candidateLint,
            criticReview: cleanupCritic,
            rollingBanlist,
            narrativeMode: config.style.narrativeMode,
          });
          const cleanedWords = countChineseWords(cleaned.body);
          const cleanedLint = lintChapter({
            body: cleaned.body,
            styleConfig: config.style,
            beatCount: beats.beats.length,
            whitelistEntities: whitelist,
            rollingBanlist,
            recentChapters: recentChapterObjs,
            recentChapterEndings,
          });
          const cleanedGuard = evaluateLineEditorGuard({
            beforeLint: lintReport,
            candidateLint: cleanedLint,
            wordCountBefore: wordCountBeforePolish,
            wordCountAfter: cleanedWords,
            maxSafeTrimRatio: config.style.antiRepetition.maxSafeTrimRatio,
            maxSafeExpandRatio: config.style.antiRepetition.maxSafeExpandRatio,
            maxScoreDrop,
          });
          if (cleanedGuard.allow && cleanedLint.score > candidateLint.score) {
            candidateBody = cleaned.body;
            candidateWords = cleanedWords;
            candidateLint = cleanedLint;
          }
        }

        this.emit({
          type: "lint_completed",
          chapterNumber,
          phase: "post_polish",
          report: candidateLint,
        });

        const guard = evaluateLineEditorGuard({
          beforeLint: lintReport,
          candidateLint,
          wordCountBefore: wordCountBeforePolish,
          wordCountAfter: candidateWords,
          maxSafeTrimRatio: config.style.antiRepetition.maxSafeTrimRatio,
          maxSafeExpandRatio: config.style.antiRepetition.maxSafeExpandRatio,
          maxScoreDrop,
        });

        if (!guard.allow) {
          lineEditorDecision = "reverted_guard";
          const reason = guard.reason ?? "精修未通过安全守门";
          const warnMsg = `第 ${chapterNumber} 章 LineEditor 触发安全守门并自动回退原稿：${reason}`;
          chapterWarnings.push(warnMsg);
          this.emit({
            type: "polish_decision",
            chapterNumber,
            decision: "reverted_guard",
            beforeWords: wordCountBeforePolish,
            afterWords: candidateWords,
            reason,
          });
        } else {
          finalBody = candidateBody;
          postPolishLint = candidateLint;
          lineEditorApplied = true;
          lineEditorDecision = "applied";
          await this.repo.writeTempFile(chapterNumber, "polished.md", finalBody);
          await this.repo.writeChapterDiff({
            chapterNumber,
            beforeBody: draftBody,
            afterBody: finalBody,
            source: "line_editor",
            beforeScore: lintReport.score,
            afterScore: candidateLint.score,
            recordedAt: new Date().toISOString(),
          });
          const deltaPct =
            wordCountBeforePolish > 0
              ? (((candidateWords - wordCountBeforePolish) / wordCountBeforePolish) * 100).toFixed(1)
              : "0.0";
          this.emit({
            type: "polish_decision",
            chapterNumber,
            decision: "applied",
            beforeWords: wordCountBeforePolish,
            afterWords: candidateWords,
            reason: `定点精修生效（字数变化 ${Number(deltaPct) >= 0 ? "+" : ""}${deltaPct}%，Linter ${lintReport.score} → ${candidateLint.score}）`,
          });
        }
      }
    }

    // 7. EXTRACT incremental state diff
    let stateDiff: StateExtractionDiff;
    const cachedDiff = await this.repo.readTempFile(chapterNumber, "diff.json");
    if (cachedDiff && minStageOrder > STAGE_ORDER.EXTRACT) {
      stateDiff = StateExtractionDiffSchema.parse(JSON.parse(cachedDiff));
    } else {
      await this.persistStage(chapterNumber, "EXTRACT", completedChapters);
      this.emit({ type: "stage_started", chapterNumber, stage: "EXTRACT" });
      const extracted = await extractChapterStateDiff({
        gateway: this.gateway,
        beats,
        finalBody,
        characters,
        foreshadowing,
        canonicalFacts,
        timeline,
        closingContext,
      });
      if (extracted.reasoning) {
        await this.repo.writeReasoningLog(`archivist-ch-${chapterNumber}`, extracted.reasoning);
      }
      stateDiff = extracted.diff;
      await this.repo.writeTempFile(chapterNumber, "diff.json", JSON.stringify(stateDiff, null, 2));
      this.emit({
        type: "stage_completed",
        chapterNumber,
        stage: "EXTRACT",
        detail: `${stateDiff.characterUpdates.length} 角色更新, +${stateDiff.newForeshadowing.length} 伏笔, +${stateDiff.canonicalFactsAdd?.length ?? 0} 硬事实`,
      });
    }

    // 8. COMMIT atomically (idempotent against mid-commit crashes by loading baseline from snapshot N-1)
    await this.persistStage(chapterNumber, "COMMIT", completedChapters);
    this.emit({ type: "stage_started", chapterNumber, stage: "COMMIT" });

    const commitBaseSnapshot = await this.repo.readSnapshotState(chapterNumber - 1);
    const baseCharacters = commitBaseSnapshot?.characters ?? characters;
    const baseForeshadowing = commitBaseSnapshot
      ? applyAuditForeshadowingClosures(
          commitBaseSnapshot.foreshadowing,
          shouldAudit ? latestAudit : undefined,
          chapterNumber,
        )
      : foreshadowing;
    const baseCanonicalFacts = commitBaseSnapshot?.canonicalFacts ?? canonicalFacts;
    const baseTimeline = commitBaseSnapshot?.timeline ?? timeline;

    const finalWordCount = countChineseWords(finalBody);
    const merged = mergeChapterStateDiff({
      chapterNumber,
      volumeNumber,
      wordCount: finalWordCount,
      beats,
      diff: stateDiff,
      characters: baseCharacters,
      foreshadowing: baseForeshadowing,
      canonicalFacts: baseCanonicalFacts,
      timeline: baseTimeline,
      forbidNewForeshadowing:
        closingContext.mode === "book_finale" && !closingContext.openEnding,
      dormancyWindowChapters: Math.max(30, config.chaptersPerVolume * 2),
    });
    chapterWarnings.push(...merged.warnings);

    const activeLint = postPolishLint ?? lintReport;
    const finalScore = computeCompositeScore(activeLint, criticReview);

    await this.repo.writeChapterText(chapterNumber, beats.title, finalBody);
    await this.repo.writeCharacters(merged.characters);
    await this.repo.writeForeshadowing(merged.foreshadowing);
    await this.repo.writeCanonicalFacts(merged.canonicalFacts);
    await this.repo.writeTimeline(merged.timeline);
    await this.repo.appendChapterSummary(merged.chapterSummary);

    // Mark any chapter-scoped director notes as consumed once committed
    if (appliedChapterNoteIds.length > 0) {
      const consumedSet = new Set(appliedChapterNoteIds);
      const updatedNotes = directorNotes.map((n) =>
        consumedSet.has(n.id)
          ? { ...n, status: "consumed" as const, consumedAtChapter: chapterNumber }
          : n,
      );
      await this.repo.writeDirectorNotes(updatedNotes);
    }

    const reviewLog: ChapterReviewLog = {
      chapterNumber,
      title: beats.title,
      attempts: attemptsUsed,
      prePolishLint: lintReport,
      criticReview,
      lineEditorApplied,
      lineEditorDecision,
      postPolishLint,
      wordCountBeforePolish,
      wordCountAfterPolish: finalWordCount,
      finalScore,
      warnings: chapterWarnings,
      recordedAt: new Date().toISOString(),
    };
    await this.repo.writeReviewLog(reviewLog);

    for (const w of chapterWarnings) {
      await this.repo.appendWarning(w);
    }

    await this.repo.saveSnapshot(chapterNumber);
    await this.repo.pruneOldSnapshots(
      chapterNumber,
      config.snapshotRetentionChapters ?? 25,
      config.chaptersPerVolume,
    );
    await this.repo.writeRunState({
      currentChapter: chapterNumber + 1,
      currentStage: "OUTLINE",
      completedChapters: chapterNumber,
      rewriteAttempt: 0,
      usage: this.gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    });
    await this.repo.clearTempDir(chapterNumber);
    await this.repo.upsertChapterSearchIndex(
      chapterNumber,
      beats.title,
      `${merged.chapterSummary.summary}\n${merged.chapterSummary.keyEvents.join("；")}`,
      finalBody,
    );

    this.emit({
      type: "chapter_committed",
      chapterNumber,
      title: beats.title,
      wordCount: finalWordCount,
      finalScore,
    });
    return {};
  }

  /**
   * Re-runs Archivist on an existing chapter after manual human edits or targeted revision.
   * For the latest committed chapter (when snapshot N-1 exists), cleanly rebuilds state from snapshot N-1
   * so there is zero double-counting of items, facts, or days. For older chapters, refreshes the summary & FTS index.
   */
  async resyncChapterState(
    chapterNumber: number,
    onEvent?: EngineEventListener,
  ): Promise<ResyncChapterStateResult> {
    if (onEvent) {
      this.listener = onEvent;
      this.gateway.setEventListener(onEvent);
    }

    const config = await this.repo.readConfig();
    const runState = await this.repo.readRunState();
    this.gateway.loadUsage(runState.usage);

    const body = await this.repo.readChapterText(chapterNumber);
    if (!body) {
      throw new Error(`第 ${chapterNumber} 章不存在，无法重同步状态账本。`);
    }

    const volumeNumber = Math.floor((chapterNumber - 1) / config.chaptersPerVolume) + 1;
    const bookOutline = await this.repo.readBookOutline();
    const closingContext = resolveVolumeClosingContext({
      config,
      bookOutline,
      chapterNumber,
      volumeNumber,
    });

    const summaries = await this.repo.readChapterSummaries();
    const existingSummary = summaries.find((s) => s.chapterNumber === chapterNumber);
    const existingBeats = await this.repo.readChapterBeats(chapterNumber);
    const beats: ChapterBeats = existingBeats ?? {
      chapterNumber,
      volumeNumber,
      title: existingSummary?.title ?? `第${chapterNumber}章`,
      povCharacter: "主角",
      openingType: existingSummary?.openingType ?? "detail",
      endingType: existingSummary?.endingType ?? "reveal",
      emotionalBeat: existingSummary?.emotionalBeat ?? "buildup",
      conflictPattern: existingSummary?.conflictPattern ?? "推进",
      forbiddenClosingMotifs: [],
      featuredCharacters: (await this.repo.readCharacters()).slice(0, 4).map((c) => c.id),
      beats: [
        { order: 1, sceneLocation: "现场", characters: ["主角"], action: "推进主线", delta: "完成本章剧情推进" },
        { order: 2, sceneLocation: "现场", characters: ["主角"], action: "冲突交锋", delta: "局势产生新变化" },
        { order: 3, sceneLocation: "现场", characters: ["主角"], action: "章末落点", delta: "留下后续悬念或结果" },
      ],
      doNotRecap: ["无"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [config.style.targetWords.min, config.style.targetWords.max],
    };

    const isLatestChapter = chapterNumber === runState.completedChapters;
    const prevSnapshot = isLatestChapter
      ? await this.repo.readSnapshotState(chapterNumber - 1)
      : null;

    this.emit({ type: "stage_started", chapterNumber, stage: "EXTRACT" });

    try {
      if (isLatestChapter && prevSnapshot) {
        const extracted = await extractChapterStateDiff({
          gateway: this.gateway,
          beats,
          finalBody: body,
          characters: prevSnapshot.characters,
          foreshadowing: prevSnapshot.foreshadowing,
          canonicalFacts: prevSnapshot.canonicalFacts,
          timeline: prevSnapshot.timeline,
          closingContext,
        });
        const wordCount = countChineseWords(body);
        const merged = mergeChapterStateDiff({
          chapterNumber,
          volumeNumber,
          wordCount,
          beats,
          diff: extracted.diff,
          characters: prevSnapshot.characters,
          foreshadowing: prevSnapshot.foreshadowing,
          canonicalFacts: prevSnapshot.canonicalFacts,
          timeline: prevSnapshot.timeline,
          forbidNewForeshadowing:
            closingContext.mode === "book_finale" && !closingContext.openEnding,
          dormancyWindowChapters: Math.max(30, config.chaptersPerVolume * 2),
        });

        await this.repo.writeCharacters(merged.characters);
        await this.repo.writeForeshadowing(merged.foreshadowing);
        await this.repo.writeCanonicalFacts(merged.canonicalFacts);
        await this.repo.writeTimeline(merged.timeline);
        await this.repo.appendChapterSummary(merged.chapterSummary);
        await this.repo.saveSnapshot(chapterNumber);
        await this.repo.writeRunState({
          ...runState,
          usage: this.gateway.getUsage(),
          updatedAt: new Date().toISOString(),
        });
        await this.repo.upsertChapterSearchIndex(
          chapterNumber,
          merged.chapterSummary.title,
          `${merged.chapterSummary.summary}\n${merged.chapterSummary.keyEvents.join("；")}`,
          body,
        );

        const detail = `已基于第 ${chapterNumber - 1} 章快照完整重建状态账本（${merged.characters.length} 角色 / ${merged.foreshadowing.length} 伏笔 / ${merged.canonicalFacts.length} 硬事实）`;
        this.emit({ type: "chapter_resynced", chapterNumber, detail });
        return { chapterNumber, mode: "full_state", warnings: merged.warnings };
      }

      // Historical chapter (< completedChapters): refresh chapter summary & FTS index safely
      const characters = await this.repo.readCharacters();
      const foreshadowing = await this.repo.readForeshadowing();
      const canonicalFacts = await this.repo.readCanonicalFacts();
      const timeline = await this.repo.readTimeline();
      const extracted = await extractChapterStateDiff({
        gateway: this.gateway,
        beats,
        finalBody: body,
        characters,
        foreshadowing,
        canonicalFacts,
        timeline,
        closingContext,
      });
      const wordCount = countChineseWords(body);
      await this.repo.appendChapterSummary({
        chapterNumber,
        volumeNumber,
        title: existingSummary?.title ?? beats.title,
        wordCount,
        openingType: beats.openingType,
        endingType: beats.endingType,
        emotionalBeat: beats.emotionalBeat,
        conflictPattern: beats.conflictPattern,
        summary: extracted.diff.chapterSummary.summary,
        keyEvents: extracted.diff.chapterSummary.keyEvents,
        unresolvedThreads: extracted.diff.chapterSummary.unresolvedThreads,
        closingScenePattern: extracted.diff.chapterSummary.closingScenePattern,
        endingState: extracted.diff.chapterSummary.endingState,
      });
      if (isLatestChapter) {
        await this.repo.saveSnapshot(chapterNumber);
      }
      await this.repo.writeRunState({
        ...runState,
        usage: this.gateway.getUsage(),
        updatedAt: new Date().toISOString(),
      });
      await this.repo.upsertChapterSearchIndex(
        chapterNumber,
        existingSummary?.title ?? beats.title,
        `${extracted.diff.chapterSummary.summary}\n${extracted.diff.chapterSummary.keyEvents.join("；")}`,
        body,
      );

      const warn = isLatestChapter
        ? `第 ${chapterNumber - 1} 章前置快照已按长篇分层保留策略归档清理，已安全刷新第 ${chapterNumber} 章摘要、当前卷点快照与全文索引。`
        : `第 ${chapterNumber} 章非最新已提交章（当前已写至第 ${runState.completedChapters} 章），已安全刷新本章摘要与全文索引；若修改影响了后续章节设定，请手动微调记忆账本或回滚重跑。`;
      this.emit({ type: "chapter_resynced", chapterNumber, detail: warn });
      return { chapterNumber, mode: "summary_only", warnings: [warn] };
    } finally {
      await this.syncRunStateUsageOnly();
    }
  }

  /**
   * Revises an already committed chapter with explicit human director feedback,
   * either via targeted LineEditor polish ("polish") or Writer rewrite + Critic check ("rewrite").
   */
  async reviseCommittedChapter(
    options: ReviseCommittedChapterOptions,
  ): Promise<ReviseCommittedChapterResult> {
    if (options.onEvent) {
      this.listener = options.onEvent;
      this.gateway.setEventListener(options.onEvent);
    }

    const mode = options.mode ?? "polish";
    const { chapterNumber, instruction } = options;
    const config = await this.repo.readConfig();
    const runState = await this.repo.readRunState();
    this.gateway.loadUsage(runState.usage);

    const existingBody = await this.repo.readChapterText(chapterNumber);
    if (!existingBody) {
      throw new Error(`第 ${chapterNumber} 章不存在，无法返工修订。`);
    }

    const volumeNumber = Math.floor((chapterNumber - 1) / config.chaptersPerVolume) + 1;
    const volumeOutline = await this.ensureVolumeOutline(config, volumeNumber);
    const worldBible = await this.repo.readWorldBible();
    const styleGuide = await this.repo.readStyleGuide();
    const bookOutline = await this.repo.readBookOutline();
    const volumeSummaries = await this.repo.readVolumeSummaries();
    const sagaSummaries = await this.repo.readSagaSummaries();
    const worldLedger = await this.repo.readWorldLedger();
    const prevSnapshot = await this.repo.readSnapshotState(chapterNumber - 1);
    const characters = prevSnapshot?.characters ?? (await this.repo.readCharacters());
    const foreshadowing = prevSnapshot?.foreshadowing ?? (await this.repo.readForeshadowing());
    const canonicalFacts = prevSnapshot?.canonicalFacts ?? (await this.repo.readCanonicalFacts());
    const timeline = prevSnapshot?.timeline ?? (await this.repo.readTimeline());
    const allSummaries = (await this.repo.readChapterSummaries()).filter(
      (s) => s.chapterNumber < chapterNumber,
    );
    const existingReview = await this.repo.readReviewLog(chapterNumber);
    const existingSummary = (await this.repo.readChapterSummaries()).find(
      (s) => s.chapterNumber === chapterNumber,
    );
    const existingBeats = await this.repo.readChapterBeats(chapterNumber);
    const beats: ChapterBeats = existingBeats ?? {
      chapterNumber,
      volumeNumber,
      title: existingSummary?.title ?? `第${chapterNumber}章`,
      povCharacter: characters[0]?.name ?? "主角",
      openingType: existingSummary?.openingType ?? "detail",
      endingType: existingSummary?.endingType ?? "reveal",
      emotionalBeat: existingSummary?.emotionalBeat ?? "buildup",
      conflictPattern: existingSummary?.conflictPattern ?? "推进",
      forbiddenClosingMotifs: [],
      featuredCharacters: characters.slice(0, 4).map((c) => c.id),
      beats: [
        { order: 1, sceneLocation: "现场", characters: [characters[0]?.name ?? "主角"], action: "推进主线", delta: "落实本章核心剧情" },
        { order: 2, sceneLocation: "现场", characters: [characters[0]?.name ?? "主角"], action: "冲突推进", delta: "产生局势变化" },
        { order: 3, sceneLocation: "现场", characters: [characters[0]?.name ?? "主角"], action: "章末收束", delta: "形成本章落点" },
      ],
      doNotRecap: ["无"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [config.style.targetWords.min, config.style.targetWords.max],
    };

    const closingContext = resolveVolumeClosingContext({
      config,
      bookOutline,
      chapterNumber,
      volumeNumber,
    });

    const banWindow = config.style.antiRepetition.rollingBanWindowChapters;
    const endingWindow = Math.max(banWindow, config.style.antiRepetition.endingEchoWindowChapters);
    const recentChapterObjs: Array<{ chapterNumber: number; body: string }> = [];
    const recentChapterEndings: Array<{ chapterNumber: number; tail: string }> = [];
    for (let ch = Math.max(1, chapterNumber - endingWindow); ch < chapterNumber; ch++) {
      const text = await this.repo.readChapterText(ch);
      if (text) {
        recentChapterEndings.push({ chapterNumber: ch, tail: text.trim().slice(-200) });
        if (ch >= chapterNumber - banWindow) {
          recentChapterObjs.push({ chapterNumber: ch, body: text });
        }
      }
    }
    const previousChapterTail = recentChapterObjs
      .find((c) => c.chapterNumber === chapterNumber - 1)
      ?.body.slice(-1200);

    const whitelist = extractEntityWhitelist(
      characters,
      config.style.antiRepetition.customWhitelistEntities,
      { bookOutline, foreshadowing, canonicalFacts },
    );
    const rollingBanlist = buildDynamicRollingBanlist(
      recentChapterObjs.map((c) => c.body),
      whitelist,
      config.style.antiRepetition.rollingBanTopK,
      [...DEFAULT_TIER1_CLICHES, ...config.style.antiRepetition.extraBannedPhrases],
    );

    const preLint = lintChapter({
      body: existingBody,
      styleConfig: config.style,
      beatCount: beats.beats.length,
      whitelistEntities: whitelist,
      rollingBanlist,
      recentChapters: recentChapterObjs,
      recentChapterEndings,
    });

    const existingWordCount = countChineseWords(existingBody);
    let updatedBody = existingBody;
    let updatedCritic: CriticReview | undefined = existingReview?.criticReview;

    try {
      if (mode === "polish") {
        this.emit({ type: "stage_started", chapterNumber, stage: "POLISH" });
        const baseCritic: CriticReview = existingReview?.criticReview ?? {
          pass: true,
          overallScore: 85,
          naturalnessScore: 85,
          continuityErrors: [],
          oocIssues: [],
          bloatIssues: [],
          naturalnessIssues: [],
          engagementIssues: [],
          beatCoverage: { coveredCount: beats.beats.length, missingBeats: [] },
          revisionInstructions: "",
        };
        const polished = await polishChapter({
          gateway: this.gateway,
          beats,
          characters,
          draftBody: existingBody,
          lintReport: preLint,
          criticReview: baseCritic,
          rollingBanlist,
          narrativeMode: config.style.narrativeMode,
          directorInstruction: instruction,
        });
        updatedBody = polished.body;
      } else {
        this.emit({ type: "stage_started", chapterNumber, stage: "DRAFT" });
        const relevantFs = foreshadowing.filter(
          (f) =>
            (f.status === "open" || f.status === "hinted") &&
            (f.targetResolveVolume === undefined || f.targetResolveVolume <= volumeNumber),
        );
        const reviseKeywords = buildResolvedSearchKeywords({
          featuredCharRefs: beats.featuredCharacters,
          rawTerms: beats.beats.map((b) => b.sceneLocation),
          characters,
          foreshadowing,
        });
        const historyHits =
          chapterNumber > 6
            ? await this.repo.searchHistory(reviseKeywords, chapterNumber - 6, 3)
            : [];
        const revised = await reviseChapter({
          gateway: this.gateway,
          worldBible,
          styleGuide,
          bookOutline,
          volumeOutline,
          volumeSummaries,
          sagaSummaries,
          worldLedger,
          beats,
          timeline,
          characters,
          relevantForeshadowing: relevantFs,
          canonicalFacts,
          recentSummaries: allSummaries.slice(-6),
          previousChapterTail,
          historyHits,
          rollingBanlist,
          previousDraft: existingBody,
          lintReport: preLint,
          criticReview: existingReview?.criticReview,
          narrativeMode: config.style.narrativeMode,
          closingContext,
          customRevisionFeedback: instruction,
        });
        updatedBody = revised.body;

        const draftLint = lintChapter({
          body: updatedBody,
          styleConfig: config.style,
          beatCount: beats.beats.length,
          whitelistEntities: whitelist,
          rollingBanlist,
          recentChapters: recentChapterObjs,
          recentChapterEndings,
        });
        this.emit({ type: "stage_started", chapterNumber, stage: "CRITIC" });
        const reviewed = await reviewChapter({
          gateway: this.gateway,
          worldBible,
          styleGuide,
          bookOutline,
          volumeOutline,
          volumeSummaries,
          sagaSummaries,
          worldLedger,
          beats,
          timeline,
          characters,
          relevantForeshadowing: relevantFs,
          canonicalFacts,
          recentSummaries: allSummaries.slice(-6),
          previousChapterTail,
          historyHits,
          draftBody: updatedBody,
          lintReport: draftLint,
          narrativeMode: config.style.narrativeMode,
          closingContext,
          directorDirectivesText: instruction,
        });
        updatedCritic = reviewed.review;
        this.emit({ type: "critic_completed", chapterNumber, review: updatedCritic });
      }
    } finally {
      await this.syncRunStateUsageOnly();
    }

    const postLint = lintChapter({
      body: updatedBody,
      styleConfig: config.style,
      beatCount: beats.beats.length,
      whitelistEntities: whitelist,
      rollingBanlist,
      recentChapters: recentChapterObjs,
      recentChapterEndings,
    });
    const finalWordCount = countChineseWords(updatedBody);
    const minAcceptableWords =
      existingWordCount >= 300 ? Math.max(50, Math.floor(existingWordCount * 0.35)) : 20;
    if (finalWordCount < minAcceptableWords) {
      throw new Error(
        `第 ${chapterNumber} 章返工结果字数异常缩水（原稿 ${existingWordCount} 字 → 返工稿 ${finalWordCount} 字），已中止覆盖以保护已提交正文。`,
      );
    }
    const newlyTruncated =
      postLint.issues.some((i) => i.code === "truncated_ending") &&
      !preLint.issues.some((i) => i.code === "truncated_ending");
    if (mode === "polish" && newlyTruncated) {
      throw new Error(
        `第 ${chapterNumber} 章定点精修疑似发生末尾截断，已中止覆盖以保护原稿。`,
      );
    }

    const finalScore = computeCompositeScore(postLint, updatedCritic);

    await this.repo.writeChapterText(chapterNumber, beats.title, updatedBody);
    await this.repo.writeChapterDiff({
      chapterNumber,
      beforeBody: existingBody,
      afterBody: updatedBody,
      source: mode === "polish" ? "director_polish" : "director_rewrite",
      beforeScore: preLint.score,
      afterScore: postLint.score,
      note: instruction,
      recordedAt: new Date().toISOString(),
    });

    if (updatedCritic) {
      await this.repo.writeReviewLog({
        chapterNumber,
        title: beats.title,
        attempts: (existingReview?.attempts ?? 1) + 1,
        prePolishLint: preLint,
        criticReview: updatedCritic,
        lineEditorApplied: mode === "polish",
        lineEditorDecision: mode === "polish" ? "applied" : "skipped_clean",
        postPolishLint: postLint,
        wordCountBeforePolish: countChineseWords(existingBody),
        wordCountAfterPolish: finalWordCount,
        finalScore,
        warnings:
          postLint.verdict === "HARD_FAIL"
            ? [`第 ${chapterNumber} 章返工后 Linter 仍偏低（${postLint.score}/100）`]
            : [],
        recordedAt: new Date().toISOString(),
      });
    }

    await this.repo.writeRunState({
      ...runState,
      usage: this.gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    });
    await this.repo.upsertChapterSearchIndex(
      chapterNumber,
      beats.title,
      existingSummary
        ? `${existingSummary.summary}\n${existingSummary.keyEvents.join("；")}`
        : "",
      updatedBody,
    );

    const shouldResync =
      options.resyncState ?? chapterNumber === runState.completedChapters;
    if (shouldResync) {
      await this.resyncChapterState(chapterNumber, options.onEvent);
    }

    this.emit({
      type: "chapter_revised",
      chapterNumber,
      title: beats.title,
      mode,
      wordCount: finalWordCount,
      finalScore,
    });

    return {
      chapterNumber,
      title: beats.title,
      mode,
      wordCount: finalWordCount,
      finalScore,
      lintReport: postLint,
      criticReview: updatedCritic,
      resynced: shouldResync,
    };
  }
}
