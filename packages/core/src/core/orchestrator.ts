import {
  ArcAuditReportSchema,
  ChapterBeatsSchema,
  CriticReviewSchema,
  StateExtractionDiffSchema,
  type ArcAuditReport,
  type ChapterBeats,
  type ChapterReviewLog,
  type CriticReview,
  type EngineEvent,
  type EngineEventListener,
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
import { generateInitialProjectBundle } from "../agents/architect.js";
import { generateChapterBeats } from "../agents/outliner.js";
import { draftChapter, reviseChapter } from "../agents/writer.js";
import { reviewChapter } from "../agents/critic.js";
import { polishChapter } from "../agents/line-editor.js";
import { extractChapterStateDiff } from "../agents/archivist.js";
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
  applyAuditForeshadowingClosures,
  buildResolvedSearchKeywords,
  computeCompositeScore,
  evaluateLineEditorGuard,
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
  archiveCompletedVolumeIfNeeded,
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

export {
  evaluateLineEditorGuard,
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
    const styleReference = await this.repo.readStyleReference();
    const bookOutline = await this.repo.readBookOutline();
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
    const previousChapterTail =
      contextPin.includePreviousChapterTail && prevChapterBody
        ? prevChapterBody.slice(-1200)
        : undefined;
    const pinnedRecentSummaries = selectSummariesWithPins(allSummaries, contextPin, 6);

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

    const ledgerBeforeResources = worldLedger?.resources ?? [];
    const ledgerAfterResources = applyLedgerDeltas(
      ledgerBeforeResources,
      beats.plannedLedgerDeltas ?? [],
      chapterNumber,
    ).resources;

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
        ledgerBeforeResources,
        ledgerAfterResources,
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
          ledgerBeforeResources,
          ledgerAfterResources,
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
          let streamedChars = 0;
          this.emit({
            type: "text_stream_start",
            chapterNumber,
            stage: "DRAFT",
            attempt: attemptsUsed,
            label: `第 ${chapterNumber} 章《${beats.title}》初稿撰稿中`,
          });
          try {
            const drafted = await draftChapter({
              gateway: this.gateway,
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
              narrativeMode: config.style.narrativeMode,
              closingContext,
              directorDirectivesText,
              onStreamDelta: (delta, accumulated) => {
                streamedChars = accumulated.length;
                this.emit({
                  type: "text_stream_delta",
                  chapterNumber,
                  stage: "DRAFT",
                  delta,
                  accumulatedChars: accumulated.length,
                });
              },
            });
            if (drafted.reasoning) {
              await this.repo.writeReasoningLog(`writer-ch-${chapterNumber}-a1`, drafted.reasoning);
            }
            draftBody = drafted.body;
          } finally {
            this.emit({
              type: "text_stream_end",
              chapterNumber,
              stage: "DRAFT",
              totalChars: streamedChars,
            });
          }
        } else {
          let streamedChars = 0;
          this.emit({
            type: "text_stream_start",
            chapterNumber,
            stage: "DRAFT",
            attempt: attemptsUsed,
            label: `第 ${chapterNumber} 章《${beats.title}》返工重写中 (第 ${attemptsUsed} 稿)`,
          });
          try {
            const revised = await reviseChapter({
              gateway: this.gateway,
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
              previousDraft: draftBody,
              lintReport,
              criticReview,
              narrativeMode: config.style.narrativeMode,
              closingContext,
              directorDirectivesText,
              onStreamDelta: (delta, accumulated) => {
                streamedChars = accumulated.length;
                this.emit({
                  type: "text_stream_delta",
                  chapterNumber,
                  stage: "DRAFT",
                  delta,
                  accumulatedChars: accumulated.length,
                });
              },
            });
            if (revised.reasoning) {
              await this.repo.writeReasoningLog(
                `writer-revise-ch-${chapterNumber}-a${attemptsUsed}`,
                revised.reasoning,
              );
            }
            draftBody = revised.body;
          } finally {
            this.emit({
              type: "text_stream_end",
              chapterNumber,
              stage: "DRAFT",
              totalChars: streamedChars,
            });
          }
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
          ledgerBeforeResources,
          ledgerAfterResources,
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
        const jumpOrRiddleCount = (criticReview.engagementIssues ?? []).filter(
          (e) => e.type === "unexplained_jump" || e.type === "riddle_speak",
        ).length;
        const hasSevereReadabilityFailure =
          (typeof criticReview.clarityScore === "number" && criticReview.clarityScore < 75) ||
          (typeof criticReview.engagementScore === "number" && criticReview.engagementScore < 70) ||
          (criticReview.engagementIssues ?? []).some((e) => e.type === "broken_opening_seam") ||
          jumpOrRiddleCount >= 2;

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
        ledgerBeforeResources,
        ledgerAfterResources,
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
        let polishStreamChars = 0;
        this.emit({
          type: "text_stream_start",
          chapterNumber,
          stage: "POLISH",
          label: `第 ${chapterNumber} 章《${beats.title}》LineEditor 手术级精修中`,
        });
        let polished: Awaited<ReturnType<typeof polishChapter>>;
        try {
          polished = await polishChapter({
            gateway: this.gateway,
            beats,
            characters,
            draftBody,
            lintReport,
            criticReview,
            rollingBanlist,
            narrativeMode: config.style.narrativeMode,
            styleReference,
            worldLedger,
            directorInstruction: directorDirectivesText,
            onStreamDelta: (delta, accumulated) => {
              polishStreamChars = accumulated.length;
              this.emit({
                type: "text_stream_delta",
                chapterNumber,
                stage: "POLISH",
                delta,
                accumulatedChars: accumulated.length,
              });
            },
          });
        } finally {
          this.emit({
            type: "text_stream_end",
            chapterNumber,
            stage: "POLISH",
            totalChars: polishStreamChars,
          });
        }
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
          ledgerBeforeResources,
          ledgerAfterResources,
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
        const safeExpandedCap = Math.max(
          Math.ceil(wordCountBeforePolish * (1 + config.style.antiRepetition.maxSafeExpandRatio)),
          wordCountBeforePolish < config.style.targetWords.min
            ? Math.ceil(
                config.style.targetWords.min * (1 + config.style.antiRepetition.maxSafeExpandRatio),
              )
            : 0,
        );
        const initialOverExpanded =
          expandRatio > config.style.antiRepetition.maxSafeExpandRatio &&
          candidateWords > safeExpandedCap;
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
          let cleanupStreamChars = 0;
          this.emit({
            type: "text_stream_start",
            chapterNumber,
            stage: "POLISH",
            attempt: 2,
            label: `第 ${chapterNumber} 章《${beats.title}》二轮精修清理中`,
          });
          let cleaned: Awaited<ReturnType<typeof polishChapter>>;
          try {
            cleaned = await polishChapter({
              gateway: this.gateway,
              beats,
              characters,
              draftBody: candidateBody,
              lintReport: candidateLint,
              criticReview: cleanupCritic,
              rollingBanlist,
              narrativeMode: config.style.narrativeMode,
              styleReference,
              worldLedger,
              onStreamDelta: (delta, accumulated) => {
                cleanupStreamChars = accumulated.length;
                this.emit({
                  type: "text_stream_delta",
                  chapterNumber,
                  stage: "POLISH",
                  delta,
                  accumulatedChars: accumulated.length,
                });
              },
            });
          } finally {
            this.emit({
              type: "text_stream_end",
              chapterNumber,
              stage: "POLISH",
              totalChars: cleanupStreamChars,
            });
          }
          const cleanedWords = countChineseWords(cleaned.body);
          const cleanedLint = lintChapter({
            body: cleaned.body,
            styleConfig: config.style,
            beatCount: beats.beats.length,
            whitelistEntities: whitelist,
            rollingBanlist,
            recentChapters: recentChapterObjs,
            recentChapterEndings,
            ledgerBeforeResources,
            ledgerAfterResources,
          });
          const cleanedGuard = evaluateLineEditorGuard({
            beforeLint: lintReport,
            candidateLint: cleanedLint,
            wordCountBefore: wordCountBeforePolish,
            wordCountAfter: cleanedWords,
            maxSafeTrimRatio: config.style.antiRepetition.maxSafeTrimRatio,
            maxSafeExpandRatio: config.style.antiRepetition.maxSafeExpandRatio,
            maxScoreDrop,
            targetMinWords: config.style.targetWords.min,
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
          targetMinWords: config.style.targetWords.min,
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
        worldLedger,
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
    const snapLedger = commitBaseSnapshot?.worldLedger;
    const baseWorldLedger =
      snapLedger && (worldLedger?.updatedAtVolume ?? 0) <= (snapLedger.updatedAtVolume ?? 0)
        ? snapLedger
        : worldLedger
          ? {
              ...worldLedger,
              resources: snapLedger?.resources ?? worldLedger.resources,
            }
          : snapLedger;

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
      worldLedger: baseWorldLedger,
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
    await this.repo.writeWorldLedger(merged.worldLedger);
    await this.repo.appendChapterSummary(merged.chapterSummary);

    // Immediately archive VolumeSummary + WorldLedger progression when committing the final chapter of a volume
    const naturalVolumeEnd = Math.min(
      config.targetTotalChapters,
      volumeNumber * config.chaptersPerVolume,
    );
    if (
      chapterNumber === closingContext.volumeEndChapter ||
      chapterNumber === naturalVolumeEnd
    ) {
      await archiveCompletedVolumeIfNeeded(
        { repo: this.repo, gateway: this.gateway, emit: (e) => this.emit(e) },
        config,
        volumeNumber,
      );
    }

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
