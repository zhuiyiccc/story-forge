import { formatOutlineConflicts } from "../agents/outline-checker.js";
import {
  ArcAuditReportSchema,
  ChapterBeatsSchema,
  type ArcAuditReport,
  type AutonomyMode,
  type ChapterBeats,
  type EngineEvent,
  type EngineEventListener,
  type NovelConfig,
  type PickKind,
  type RunStage,
  type RunState,
  type StoryProposal,
  type VolumeOutline,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import type { NovelRepository } from "../storage/novel-repository.js";
import { generateInitialProjectBundle } from "../agents/architect.js";
import { generateChapterBeats } from "../agents/outliner.js";
import { planChapterFrame } from "../agents/frame-planner.js";
import { auditStoryArc } from "../agents/auditor.js";
import { buildDynamicRollingBanlist } from "../quality/banlist-tracker.js";
import { DEFAULT_TIER1_CLICHES } from "../quality/default-cliches.js";
import { lintChapter } from "../quality/style-linter.js";
import { countChineseWords, extractEntityWhitelist } from "../quality/text-utils.js";
import { formatClosingModeDirective, resolveVolumeClosingContext } from "./closing-mode.js";
import { classifyChapterTier, shouldPauseAfterOutline } from "./chapter-tier.js";
import { resolveActiveDirectorNotes } from "./director-notes.js";
import { extractLockedFutureSpoilerTerms } from "./spoiler-guard.js";
import {
  selectActiveCharactersForContext,
  selectRelevantForeshadowing,
} from "./memory-selector.js";
import { createEmptyWorldLedger } from "./world-ledger.js";
import {
  applyContextPinToCharacters,
  applyContextPinToFacts,
  applyContextPinToForeshadowing,
  applyContextPinToWorldLedger,
  mergeDirectorDirectivesWithPinNote,
  selectSummariesWithPins,
} from "./context-composer.js";
import { applyLedgerDeltas } from "./numeric-ledger.js";
import {
  STAGE_ORDER,
  buildResolvedSearchKeywords,
  computeCompositeScore,
  evaluateLineEditorGuard,
  resolveEffectiveMaxExpandRatio,
  syncRunStateUsageOnly,
  type ExtendNovelOptions,
  type ExtendNovelResult,
  type LineEditorGuardInput,
  type LineEditorGuardResult,
  type ResyncChapterStateResult,
  type ReviseCommittedChapterOptions,
  type ReviseCommittedChapterResult,
  type RunOptions,
  type RunSummary,
} from "./orchestrator/helpers.js";
import {
  ensureVolumeOutline as ensureVolumeOutlineImpl,
  executeExtendNovel,
} from "./orchestrator/volume-planner.js";
import {
  executeResyncChapterState,
  executeReviseCommittedChapter,
} from "./orchestrator/revision-service.js";
import {
  executeIngestExistingChapters,
  type IngestExistingChaptersOptions,
  type IngestExistingChaptersResult,
} from "./orchestrator/ingest-service.js";
import { clearSavedDrafts, runDraftPickStage } from "./orchestrator/draft-pick-stage.js";
import { runDirectionStage, type ChosenDirection } from "./orchestrator/direction-stage.js";
import { readFactState, runFactStage } from "./orchestrator/fact-stage.js";
import { runDraftLintCriticStage } from "./orchestrator/draft-critic-loop.js";
import { runPolishStage, shouldRunPolishLintCleanup } from "./orchestrator/polish-stage.js";
import { runExtractAndCommitStage } from "./orchestrator/commit-stage.js";

export {
  computeCompositeScore,
  evaluateLineEditorGuard,
  resolveEffectiveMaxExpandRatio,
  shouldRunPolishLintCleanup,
  type ExtendNovelOptions,
  type ExtendNovelResult,
  type IngestExistingChaptersOptions,
  type IngestExistingChaptersResult,
  type LineEditorGuardInput,
  type LineEditorGuardResult,
  type ResyncChapterStateResult,
  type ReviseCommittedChapterOptions,
  type ReviseCommittedChapterResult,
  type RunOptions,
  type RunSummary,
};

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
      bundle.initialWorldState ?? bundle.initialWorldLedger ?? createEmptyWorldLedger(),
    );

    await this.repo.writeRunState({
      currentChapter: 1,
      currentStage: "OUTLINE",
      completedChapters: 0,
      rewriteAttempt: 0,
      usage: this.gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    });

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
    return ensureVolumeOutlineImpl(
      { repo: this.repo, gateway: this.gateway, emit: (e) => this.emit(e) },
      config,
      volumeNumber,
    );
  }

  private async syncRunStateUsageOnly(): Promise<void> {
    return syncRunStateUsageOnly(this.repo, this.gateway);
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
    return executeExtendNovel(
      { repo: this.repo, gateway: this.gateway, emit: (e) => this.emit(e) },
      options,
    );
  }

  /**
   * Batch-extracts structured story state (factions, regions, characters, items,
   * hard facts, foreshadowing & compact chapter summaries) from already-written or imported chapters.
   */
  async ingestExistingChapters(
    options: IngestExistingChaptersOptions = {},
  ): Promise<IngestExistingChaptersResult> {
    if (options.onEvent) {
      this.listener = options.onEvent;
      this.gateway.setEventListener(options.onEvent);
    }
    return executeIngestExistingChapters(
      { repo: this.repo, gateway: this.gateway, emit: (e) => this.emit(e) },
      options,
    );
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
    let awaitingPick: PickKind | undefined;
    let plannedChapter: number | undefined;
    let pauseReason: string | undefined;
    const effectiveAutonomyMode: AutonomyMode =
      options.autonomyMode ?? config.style.craft?.autonomyMode ?? "director_key_chapters";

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
            autonomyMode: effectiveAutonomyMode,
            adHocDirectorNote: i === 0 ? options.directorNote : undefined,
            resumeRewriteAttempt,
          },
        );
        if (outcome.pausedAfterOutline) {
          pausedAfterOutline = true;
          plannedChapter = chapterNumber;
          pauseReason = outcome.pauseReason;
          break;
        }
        if (outcome.awaitingPick) {
          awaitingPick = outcome.awaitingPick;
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
      awaitingPick,
      plannedChapter,
      pauseReason,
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
      autonomyMode?: AutonomyMode;
      adHocDirectorNote?: string;
      resumeRewriteAttempt?: number;
    },
  ): Promise<{ pausedAfterOutline?: boolean; awaitingPick?: PickKind; pauseReason?: string }> {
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
    const pickWorkflow = config.style.craft.draftWorkflow === "pick";
    let volumeOutline = await this.ensureVolumeOutline(config, volumeNumber);
    const worldBible = await this.repo.readWorldBible();
    const styleGuide = await this.repo.readStyleGuide();
    const styleReference = await this.repo.readStyleReference();
    const bookOutline = await this.repo.readBookOutline();
    // Plans made for the classic workflow stay on disk but no longer steer the story.
    if (pickWorkflow) {
      const far = bookOutline.volumes.find((v) => v.volumeNumber === volumeNumber);
      volumeOutline = {
        ...volumeOutline,
        mainConflict: far?.goal ?? volumeOutline.mainConflict,
        milestones: [],
        chapterSketches: [],
      };
    }
    const volumeSummaries = await this.repo.readVolumeSummaries();
    const sagaSummaries = await this.repo.readSagaSummaries();
    const worldLedger = await this.repo.readWorldLedger();
    const contextPin = await this.repo.readContextPinConfig();
    const characters = await this.repo.readCharacters();
    const foreshadowing = await this.repo.readForeshadowing();
    const canonicalFacts = await this.repo.readCanonicalFacts();
    const directorNotes = await this.repo.readDirectorNotes();
    const { text: baseDirectorDirectivesText, appliedChapterNoteIds } = resolveActiveDirectorNotes(
      directorNotes,
      chapterNumber,
      volumeNumber,
      effectiveAdHocNote,
    );
    const directorDirectivesText = mergeDirectorDirectivesWithPinNote(
      baseDirectorDirectivesText,
      contextPin,
    );
    const effectiveWorldBible = contextPin.includeWorldBible
      ? worldBible
      : "（作家已在上下文编排中关闭完整世界观全文注入，请遵循分卷大纲与当前活世界态势。）";
    const effectiveStyleGuide = contextPin.includeStyleGuide
      ? styleGuide
      : "（作家已在上下文编排中关闭完整文风手册注入，请保持自然流畅的叙事风格。）";
    const effectiveStyleReference = contextPin.includeStyleGuide ? styleReference : null;
    const effectiveWorldLedger = applyContextPinToWorldLedger(worldLedger, contextPin);
    const effectiveCanonicalFacts = applyContextPinToFacts(canonicalFacts, contextPin);
    const { characters: pinFilteredCharacters } = applyContextPinToCharacters(
      characters,
      [],
      contextPin,
    );
    const timeline = await this.repo.readTimeline();
    const allSummaries = await this.repo.readChapterSummaries();
    const closingContext = resolveVolumeClosingContext({
      config,
      bookOutline,
      chapterNumber,
      volumeNumber,
    });

    const atReviewPoint =
      chapterNumber > 1 && (chapterNumber - 1) % config.auditIntervalChapters === 0;
    // The audit rewrites chapter plans; the pick workflow has none and reviews its far points instead.
    const shouldAudit = atReviewPoint && !pickWorkflow;
    const minStageOrder = resumeStage ? STAGE_ORDER[resumeStage] : 0;

    // 1. Periodic Arc Audit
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
          worldLedger,
          narrativeMode: config.style.narrativeMode,
        });
        if (reasoning) {
          await this.repo.writeReasoningLog(`audit-ch-${chapterNumber}`, reasoning);
        }
        latestAudit = report;
        await this.repo.writeAuditReport(report);
        await this.repo.writeTempFile(chapterNumber, "audit.json", JSON.stringify(report, null, 2));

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
    const previousChapterTail =
      contextPin.includePreviousChapterTail && prevChapterBody
        ? prevChapterBody.slice(-1200)
        : undefined;
    const pinnedRecentSummaries = selectSummariesWithPins(allSummaries, contextPin, 6);

    // 2. OUTLINE stage
    const autoPick = (execOpts?.autonomyMode ?? config.style.craft.autonomyMode) === "full_auto";
    let beats: ChapterBeats;
    let outlinedFreshThisTurn = false;
    const existingBeats = await this.repo.readChapterBeats(chapterNumber);
    if (existingBeats && minStageOrder > STAGE_ORDER.OUTLINE) {
      beats = existingBeats;
    } else {
      outlinedFreshThisTurn = true;
      await this.persistStage(chapterNumber, "OUTLINE", completedChapters);
      this.emit({ type: "stage_started", chapterNumber, stage: "OUTLINE" });
      const previousBeats =
        chapterNumber > 1 ? await this.repo.readChapterBeats(chapterNumber - 1) : null;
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
      let chosen: ChosenDirection | null = null;
      if (pickWorkflow) {
        const recentBeats = await Promise.all(
          Array.from({ length: Math.min(10, chapterNumber - 1) }, (_, i) =>
            this.repo.readChapterBeats(chapterNumber - Math.min(10, chapterNumber - 1) + i),
          ),
        );
        chosen = await runDirectionStage({
          repo: this.repo,
          emit: (e) => this.emit(e),
          autoPick,
          input: {
            gateway: this.gateway,
            bookOutline,
            volumeOutline,
            chapterNumber,
            characters: pinFilteredCharacters,
            foreshadowing: applyContextPinToForeshadowing(foreshadowing, foreshadowing, contextPin),
            recentSummaries: pinnedRecentSummaries,
            recentBeats: recentBeats.filter((b) => b !== null),
            previousChapterTail,
            worldLedger: effectiveWorldLedger,
            closingContext,
            directorDirectivesText,
            reviewFarPoints: atReviewPoint,
          },
        });
        if (!chosen) return { awaitingPick: "directions" };
      }
      // Drafts and picks saved under an older frame must not be mistaken for this one's.
      if (pickWorkflow) await clearSavedDrafts(this.repo, chapterNumber);
      const { beats: generatedBeats, reasoning } = chosen
        ? await planChapterFrame({
            gateway: this.gateway,
            config,
            bookOutline,
            volumeOutline,
            chapterNumber,
            characters: pinFilteredCharacters,
            ...chosen,
            recentSummaries: pinnedRecentSummaries,
            previousChapterTail,
            worldLedger: effectiveWorldLedger,
            closingContext,
            directorDirectivesText,
          })
        : await generateChapterBeats({
        gateway: this.gateway,
        config,
        worldBible: effectiveWorldBible,
        styleGuide: effectiveStyleGuide,
        styleReference: effectiveStyleReference,
        bookOutline,
        volumeOutline,
        volumeSummaries,
        sagaSummaries,
        worldLedger: effectiveWorldLedger,
        chapterNumber,
        timeline,
        characters: pinFilteredCharacters,
        foreshadowing: applyContextPinToForeshadowing(foreshadowing, foreshadowing, contextPin),
        canonicalFacts: effectiveCanonicalFacts,
        recentSummaries: allSummaries,
        previousChapterTail,
        previousBeats,
        historyHits: outlineHistoryHits,
        latestAudit,
        closingContext,
        directorDirectivesText,
      });
      if (reasoning) {
        await this.repo.writeReasoningLog(`outliner-ch-${chapterNumber}`, reasoning);
      }
      beats = ChapterBeatsSchema.parse(generatedBeats);
      if (beats.unresolvedConflicts) {
        this.emit({
          type: "warning",
          chapterNumber,
          message: `第 ${chapterNumber} 章细纲修正后仍有疑似矛盾，建议在起草前核对：\n${formatOutlineConflicts(beats.unresolvedConflicts)}`,
        });
      }
      await this.repo.writeChapterBeats(beats);
      await this.repo.writeTempFile(chapterNumber, "beats.json", JSON.stringify(beats, null, 2));
      if (beats.chapterContract?.nextChapterHandoffStatus === "replan_next_sketch") {
        this.emit({
          type: "warning",
          chapterNumber,
          message: `第 ${chapterNumber} 章显式声明改道交接（replan_next_sketch）：${beats.chapterContract.handoffNote}（下一章将顺势适配，不硬拗倒回）`,
        });
      }
      this.emit({
        type: "stage_completed",
        chapterNumber,
        stage: "OUTLINE",
        detail: `《${beats.title}》(${beats.beats.length} beats, ${beats.openingType}→${beats.endingType}, emo=${beats.emotionalBeat}${closingContext.mode !== "normal" ? `, ${closingContext.mode}` : ""})`,
      });
    }

    const chapterTier = classifyChapterTier({
      chapterNumber,
      volumeOutline,
      closingContext,
      beats,
    });
    const pauseDecision = outlinedFreshThisTurn
      ? shouldPauseAfterOutline({
          // The pick itself is the reader's checkpoint, so the frame is not approved separately.
          autonomyMode: pickWorkflow
            ? "full_auto"
            : (execOpts?.autonomyMode ?? config.style.craft?.autonomyMode),
          tier: chapterTier.tier,
          tierReasons: chapterTier.reasons,
          outlineOnly: execOpts?.outlineOnly,
        })
      : { pause: false };

    if (pauseDecision.pause) {
      await this.persistStage(chapterNumber, "DRAFT", completedChapters);
      this.emit({
        type: "outline_awaiting_approval",
        chapterNumber,
        title: beats.title,
        reason: pauseDecision.reason,
      });
      return { pausedAfterOutline: true, pauseReason: pauseDecision.reason };
    }

    const ledgerBeforeResources = worldLedger?.resources ?? [];
    const ledgerAfterResources = applyLedgerDeltas(
      ledgerBeforeResources,
      beats.plannedLedgerDeltas ?? [],
      chapterNumber,
    ).resources;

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

    const baseRelevantFs = selectRelevantForeshadowing({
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
    const relevantFs = applyContextPinToForeshadowing(foreshadowing, baseRelevantFs, contextPin);
    const {
      characters: effectiveDraftCharacters,
      featuredNamesOrIds: effectiveFeaturedCharacters,
    } = applyContextPinToCharacters(characters, beats.featuredCharacters, contextPin);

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

    const emitFn = (e: EngineEvent) => this.emit(e);
    const persistStageFn = (
      ch: number,
      st: RunStage,
      comp: number,
      att = 0,
    ) => this.persistStage(ch, st, comp, att);

    const lockedSpoilersForChapter = extractLockedFutureSpoilerTerms({
      bookOutline,
      volumeOutline,
      chapterNumber,
      canonicalFacts: effectiveCanonicalFacts,
      recentSummaries: pinnedRecentSummaries,
      directorDirectivesText,
    });

    // Several drafts, one pick, no model reviewing or rewriting the prose
    if (pickWorkflow) {
      if (minStageOrder < STAGE_ORDER.EXTRACT) {
        await this.persistStage(chapterNumber, "DRAFT", completedChapters);
      }
      const picked = await runDraftPickStage({
        repo: this.repo,
        gateway: this.gateway,
        emit: emitFn,
        config,
        prompt: {
          beats,
          worldBible: effectiveWorldBible,
          bookOutline,
          characters: effectiveDraftCharacters,
          recentSummaries: pinnedRecentSummaries,
          previousChapterTail,
          worldLedger: effectiveWorldLedger,
          closingDirective: formatClosingModeDirective(closingContext, "writer"),
          directorDirectivesText,
        },
        tier: chapterTier.tier,
        lockedSpoilers: lockedSpoilersForChapter,
        autoPick,
        lint: (body) =>
          lintChapter({
            body,
            styleConfig: config.style,
            beatCount: beats.beats.length,
            whitelistEntities: whitelist,
            rollingBanlist,
            recentChapters: recentChapterObjs,
            recentChapterEndings,
            ledgerBeforeResources,
            ledgerAfterResources,
          }),
      });
      if (picked.status === "waiting") return { awaitingPick: "drafts" };
      const checked = await runFactStage({
        repo: this.repo,
        gateway: this.gateway,
        emit: emitFn,
        chapterNumber,
        draftIndex: picked.draftPick.index,
        body: picked.body,
        beats,
        characters,
        foreshadowing,
        canonicalFacts,
        timeline,
        worldLedger,
        closingContext,
        autoFix: autoPick,
      });
      if (!checked) {
        const waiting = await readFactState(this.repo, chapterNumber);
        return { awaitingPick: waiting?.conflicts.length ? "facts" : "final" };
      }
      await runExtractAndCommitStage({
        repo: this.repo,
        gateway: this.gateway,
        emit: emitFn,
        persistStage: persistStageFn,
        config,
        chapterNumber,
        volumeNumber,
        completedChapters,
        minStageOrder,
        beats,
        finalBody: checked.body,
        stateDiff: checked.diff,
        characters,
        foreshadowing,
        canonicalFacts,
        timeline,
        worldLedger,
        closingContext,
        shouldAudit,
        latestAudit,
        directorNotes,
        appliedChapterNoteIds,
        attemptsUsed: 1,
        lintReport: picked.lint,
        criticReview: picked.review,
        lineEditorApplied: false,
        lineEditorDecision: "skipped_off",
        wordCountBeforePolish: countChineseWords(checked.body),
        chapterWarnings: [
          ...picked.notes.map((n) => `第 ${chapterNumber} 章选中的稿子：${n}`),
          ...checked.warnings,
        ],
        draftPick: picked.draftPick,
      });
      return {};
    }

    // 3–5. DRAFT → LINT → CRITIC bounded loop
    const draftResult = await runDraftLintCriticStage({
      repo: this.repo,
      gateway: this.gateway,
      emit: emitFn,
      persistStage: persistStageFn,
      config,
      chapterNumber,
      completedChapters,
      minStageOrder,
      resumeRewriteAttempt: execOpts?.resumeRewriteAttempt,
      worldBible: effectiveWorldBible,
      styleGuide: effectiveStyleGuide,
      styleReference: effectiveStyleReference,
      bookOutline,
      volumeOutline,
      volumeSummaries,
      sagaSummaries,
      worldLedger: effectiveWorldLedger,
      beats,
      timeline,
      characters: effectiveDraftCharacters,
      featuredNamesOrIdsOverride: effectiveFeaturedCharacters,
      relevantForeshadowing: relevantFs,
      canonicalFacts: effectiveCanonicalFacts,
      recentSummaries: pinnedRecentSummaries,
      previousChapterTail,
      historyHits,
      rollingBanlist,
      whitelist,
      recentChapterObjs,
      recentChapterEndings,
      ledgerBeforeResources,
      ledgerAfterResources,
      closingContext,
      directorDirectivesText,
    });

    // 6. Surgical LineEditor (POLISH) + Post-Polish Safety Guard
    const polishResult = await runPolishStage({
      repo: this.repo,
      gateway: this.gateway,
      emit: emitFn,
      persistStage: persistStageFn,
      config,
      chapterNumber,
      completedChapters,
      minStageOrder,
      beats,
      characters,
      draftBody: draftResult.draftBody,
      lintReport: draftResult.lintReport,
      criticReview: draftResult.criticReview,
      whitelist,
      rollingBanlist,
      recentChapterObjs,
      recentChapterEndings,
      ledgerBeforeResources,
      ledgerAfterResources,
      styleReference,
      worldLedger,
      directorDirectivesText,
      volumeOutline,
      lockedSpoilers: lockedSpoilersForChapter,
    });

    // 7–8. EXTRACT + Idempotent COMMIT
    const chapterWarnings = [...draftResult.warnings, ...polishResult.warnings];
    await runExtractAndCommitStage({
      repo: this.repo,
      gateway: this.gateway,
      emit: emitFn,
      persistStage: persistStageFn,
      config,
      chapterNumber,
      volumeNumber,
      completedChapters,
      minStageOrder,
      beats,
      finalBody: polishResult.finalBody,
      characters,
      foreshadowing,
      canonicalFacts,
      timeline,
      worldLedger,
      closingContext,
      shouldAudit,
      latestAudit,
      directorNotes,
      appliedChapterNoteIds,
      attemptsUsed: draftResult.attemptsUsed,
      lintReport: draftResult.lintReport,
      postPolishLint: polishResult.postPolishLint,
      criticReview: draftResult.criticReview,
      lineEditorApplied: polishResult.lineEditorApplied,
      lineEditorDecision: polishResult.lineEditorDecision,
      wordCountBeforePolish: polishResult.wordCountBeforePolish,
      chapterWarnings,
    });
    return {};
  }

  /**
   * Re-runs Archivist on an existing chapter after manual human edits or targeted revision.
   */
  async resyncChapterState(
    chapterNumber: number,
    onEvent?: EngineEventListener,
  ): Promise<ResyncChapterStateResult> {
    if (onEvent) {
      this.listener = onEvent;
      this.gateway.setEventListener(onEvent);
    }
    return executeResyncChapterState(
      {
        repo: this.repo,
        gateway: this.gateway,
        emit: (e) => this.emit(e),
        ensureVolumeOutline: (cfg, vol) => this.ensureVolumeOutline(cfg, vol),
      },
      chapterNumber,
    );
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
    return executeReviseCommittedChapter(
      {
        repo: this.repo,
        gateway: this.gateway,
        emit: (e) => this.emit(e),
        ensureVolumeOutline: (cfg, vol) => this.ensureVolumeOutline(cfg, vol),
      },
      options,
    );
  }
}
