import {
  CriticReviewSchema,
  countElevationIssues,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type CriticReview,
  type EngineEvent,
  type ForeshadowingItem,
  type NovelConfig,
  type NumericResourceEntry,
  type RunStage,
  type SagaSummary,
  type StyleLintReport,
  type StyleReferenceProfile,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { draftChapter, reviseChapter } from "../../agents/writer.js";
import { reviewChapter } from "../../agents/critic.js";
import { checkChapterConsistency } from "../../quality/consistency-checker.js";
import { lintChapter } from "../../quality/style-linter.js";
import { countChineseWords } from "../../quality/text-utils.js";
import { checkDraftContractConsistency } from "../chapter-contract.js";
import { classifyChapterTier, resolveWriterRouteForChapter } from "../chapter-tier.js";
import {
  detectDraftSpoilerLeaks,
  extractLockedFutureSpoilerTerms,
} from "../spoiler-guard.js";
import type { VolumeClosingContext } from "../closing-mode.js";
import { CRITIC_REWRITE_GATES, LOCAL_FIX_MIN_OVERALL } from "../../quality/critic-scoring.js";
import { STAGE_ORDER, computeCompositeScore } from "./helpers.js";

export interface DraftCriticStageResult {
  draftBody: string;
  lintReport: StyleLintReport;
  criticReview: CriticReview;
  attemptsUsed: number;
  warnings: string[];
}

export async function runDraftLintCriticStage(params: {
  repo: NovelRepository;
  gateway: LLMGateway;
  emit: (event: EngineEvent) => void;
  persistStage: (
    chapterNumber: number,
    stage: RunStage,
    completedChapters: number,
    rewriteAttempt?: number,
  ) => Promise<void>;
  config: NovelConfig;
  chapterNumber: number;
  completedChapters: number;
  minStageOrder: number;
  resumeRewriteAttempt?: number;
  worldBible: string;
  styleGuide: string;
  styleReference: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  volumeSummaries: VolumeSummary[];
  sagaSummaries: SagaSummary[];
  worldLedger: WorldLedger | null | undefined;
  beats: ChapterBeats;
  timeline: TimelineState;
  characters: CharacterState[];
  featuredNamesOrIdsOverride: string[];
  relevantForeshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  historyHits: Awaited<ReturnType<NovelRepository["searchHistory"]>>;
  rollingBanlist: string[];
  whitelist: string[];
  recentChapterObjs: Array<{ chapterNumber: number; body: string }>;
  recentChapterEndings: Array<{ chapterNumber: number; tail: string }>;
  ledgerBeforeResources: NumericResourceEntry[];
  ledgerAfterResources: NumericResourceEntry[];
  closingContext: VolumeClosingContext;
  directorDirectivesText?: string;
}): Promise<DraftCriticStageResult> {
  const {
    repo,
    gateway,
    emit,
    persistStage,
    config,
    chapterNumber,
    completedChapters,
    minStageOrder,
    resumeRewriteAttempt,
    worldBible,
    styleGuide,
    styleReference,
    bookOutline,
    volumeOutline,
    volumeSummaries,
    sagaSummaries,
    worldLedger,
    beats,
    timeline,
    characters,
    featuredNamesOrIdsOverride,
    relevantForeshadowing,
    canonicalFacts,
    recentSummaries,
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
  } = params;

  const warnings: string[] = [];
  const maxRewrites = config.limits.maxRewritesPerChapter;
  let draftBody = "";
  let lintReport!: StyleLintReport;
  let criticReview!: CriticReview;
  let attemptsUsed = 0;

  const runLint = (body: string) =>
    lintChapter({
      body,
      styleConfig: config.style,
      beatCount: beats.beats.length,
      beatWeights: beats.beats.map((b) => b.weight ?? "normal"),
      whitelistEntities: whitelist,
      rollingBanlist,
      recentChapters: recentChapterObjs,
      recentChapterEndings,
      ledgerBeforeResources,
      ledgerAfterResources,
    });

  const cachedDraft = await repo.readTempFile(chapterNumber, "draft.md");
  const cachedCritic = await repo.readTempFile(chapterNumber, "critic.json");

  if (cachedDraft && cachedCritic && minStageOrder >= STAGE_ORDER.POLISH) {
    draftBody = cachedDraft;
    criticReview = CriticReviewSchema.parse(JSON.parse(cachedCritic));
    lintReport = runLint(draftBody);
    return { draftBody, lintReport, criticReview, attemptsUsed: 1, warnings };
  }

  const buildFallbackCriticReview = (
    lint: StyleLintReport,
    hardIssueDetails: string[] = [],
  ): CriticReview => ({
    pass: false,
    scoreBasis: "fallback",
    overallScore: Math.max(40, lint.score - 15 - hardIssueDetails.length * 10),
    naturalnessScore: 70,
    continuityErrors: hardIssueDetails.map((detail) => ({
      severity: "critical" as const,
      paragraphIndex: 0,
      description: detail,
      fixSuggestion: "修正硬门禁违规并确保设定与交付物前后一致",
    })),
    oocIssues: [],
    bloatIssues: [],
    naturalnessIssues: [],
    engagementIssues: [],
    beatCoverage: { coveredCount: beats.beats.length, missingBeats: [] },
    revisionInstructions:
      hardIssueDetails.length > 0
        ? `【0-Token 硬门禁必改项】${hardIssueDetails.join("；")}`
        : "修正 Linter HARD_FAIL 项并保持剧情完整。",
  });

  const lockedSpoilers = extractLockedFutureSpoilerTerms({
    bookOutline,
    volumeOutline,
    chapterNumber,
    canonicalFacts,
    recentSummaries,
    directorDirectivesText,
  });

  let bestCandidate:
    | { body: string; lint: StyleLintReport; critic: CriticReview; score: number; reviewed: boolean }
    | undefined;

  const requestedResumeAttempt = Math.max(0, Math.min(maxRewrites, resumeRewriteAttempt ?? 0));
  let startAttempt = 0;
  if (requestedResumeAttempt > 0 && cachedDraft) {
    draftBody = cachedDraft;
    lintReport = runLint(draftBody);
    criticReview = cachedCritic
      ? CriticReviewSchema.parse(JSON.parse(cachedCritic))
      : buildFallbackCriticReview(lintReport);
    bestCandidate = {
      body: draftBody,
      lint: lintReport,
      critic: criticReview,
      score:
        computeCompositeScore(lintReport, cachedCritic ? criticReview : undefined) -
        (lintReport.verdict === "HARD_FAIL" ? 25 : 0),
      reviewed: Boolean(cachedCritic),
    };
    startAttempt = requestedResumeAttempt;
  }

  const chapterTier = classifyChapterTier({
    chapterNumber,
    volumeOutline,
    closingContext,
    beats,
  });
  const writerRoute = resolveWriterRouteForChapter(config, chapterTier.tier);
  const keyRouteTag = writerRoute.upgraded ? ` [★关键章:${writerRoute.effectiveModel}]` : "";

  for (let attempt = startAttempt; attempt <= maxRewrites; attempt++) {
    attemptsUsed = attempt + 1;
    await persistStage(chapterNumber, "DRAFT", completedChapters, attempt);
    emit({ type: "stage_started", chapterNumber, stage: "DRAFT", attempt: attemptsUsed });

    if (attempt === 0 && cachedDraft && minStageOrder > STAGE_ORDER.DRAFT) {
      draftBody = cachedDraft;
    } else if (attempt === 0) {
      let streamedChars = 0;
      emit({
        type: "text_stream_start",
        chapterNumber,
        stage: "DRAFT",
        attempt: attemptsUsed,
        label: `第 ${chapterNumber} 章《${beats.title}》初稿撰稿中${keyRouteTag}`,
      });
      try {
        const drafted = await draftChapter({
          gateway,
          worldBible,
          styleGuide,
          styleReference,
          bookOutline,
          volumeOutline,
          volumeSummaries,
          sagaSummaries,
          worldLedger,
          beats,
          timeline,
          characters,
          featuredNamesOrIdsOverride,
          relevantForeshadowing,
          canonicalFacts,
          recentSummaries,
          previousChapterTail,
          historyHits,
          rollingBanlist,
          narrativeMode: config.style.narrativeMode,
          closingContext,
          directorDirectivesText,
          routeOverride: writerRoute.routeOverride,
          onStreamDelta: (delta, accumulated) => {
            streamedChars = accumulated.length;
            emit({
              type: "text_stream_delta",
              chapterNumber,
              stage: "DRAFT",
              delta,
              accumulatedChars: accumulated.length,
            });
          },
        });
        if (drafted.reasoning) {
          await repo.writeReasoningLog(`writer-ch-${chapterNumber}-a1`, drafted.reasoning);
        }
        draftBody = drafted.body;
      } finally {
        emit({
          type: "text_stream_end",
          chapterNumber,
          stage: "DRAFT",
          totalChars: streamedChars,
        });
      }
    } else {
      let streamedChars = 0;
      emit({
        type: "text_stream_start",
        chapterNumber,
        stage: "DRAFT",
        attempt: attemptsUsed,
        label: `第 ${chapterNumber} 章《${beats.title}》返工重写中 (第 ${attemptsUsed} 稿)${keyRouteTag}`,
      });
      try {
        const revised = await reviseChapter({
          gateway,
          worldBible,
          styleGuide,
          styleReference,
          bookOutline,
          volumeOutline,
          volumeSummaries,
          sagaSummaries,
          worldLedger,
          beats,
          timeline,
          characters,
          featuredNamesOrIdsOverride,
          relevantForeshadowing,
          canonicalFacts,
          recentSummaries,
          previousChapterTail,
          historyHits,
          rollingBanlist,
          previousDraft: draftBody,
          lintReport,
          criticReview,
          narrativeMode: config.style.narrativeMode,
          closingContext,
          directorDirectivesText,
          routeOverride: writerRoute.routeOverride,
          onStreamDelta: (delta, accumulated) => {
            streamedChars = accumulated.length;
            emit({
              type: "text_stream_delta",
              chapterNumber,
              stage: "DRAFT",
              delta,
              accumulatedChars: accumulated.length,
            });
          },
        });
        if (revised.reasoning) {
          await repo.writeReasoningLog(
            `writer-revise-ch-${chapterNumber}-a${attemptsUsed}`,
            revised.reasoning,
          );
        }
        draftBody = revised.body;
      } finally {
        emit({
          type: "text_stream_end",
          chapterNumber,
          stage: "DRAFT",
          totalChars: streamedChars,
        });
      }
    }

    await repo.writeTempFile(chapterNumber, "draft.md", draftBody);
    emit({
      type: "stage_completed",
      chapterNumber,
      stage: "DRAFT",
      detail: `${countChineseWords(draftBody)} 字 (attempt ${attemptsUsed})`,
    });

    // 4. 0-Token Bidirectional StyleLinter
    await persistStage(chapterNumber, "LINT", completedChapters, attempt);
    emit({ type: "stage_started", chapterNumber, stage: "LINT", attempt: attemptsUsed });
    lintReport = runLint(draftBody);
    emit({
      type: "lint_completed",
      chapterNumber,
      phase: "draft",
      report: lintReport,
    });

    const draftLeaks = detectDraftSpoilerLeaks(draftBody, lockedSpoilers);
    const draftContractIssues = checkDraftContractConsistency({
      body: draftBody,
      volumeOutline,
      chapterNumber,
      beats,
    });

    if (lintReport.verdict === "HARD_FAIL" && attempt < maxRewrites) {
      const hardDetails = [
        ...draftLeaks.map(
          (leak) =>
            `正文提前泄露了尚未解锁的后期关键揭示词「${leak.term}」（原定于 ${leak.source} 揭示）`,
        ),
        ...draftContractIssues,
      ];
      // Penalize unreviewed HARD_FAIL drafts (-25) plus any deterministic spoiler/contract violations (-15 each)
      // and attach a draft-aligned fallback CriticReview so LineEditor never receives a review from a different draft.
      const candidateScore =
        computeCompositeScore(lintReport) - 25 - hardDetails.length * 15;
      // An unreviewed HARD_FAIL draft must never displace a reviewed draft that cleared the linter.
      const bestIsReviewedAndClean =
        bestCandidate?.reviewed && bestCandidate.lint.verdict !== "HARD_FAIL";
      if (!bestCandidate || (!bestIsReviewedAndClean && candidateScore > bestCandidate.score)) {
        bestCandidate = {
          body: draftBody,
          lint: lintReport,
          critic: buildFallbackCriticReview(lintReport, hardDetails),
          score: candidateScore,
          reviewed: false,
        };
      }
      continue;
    }

    // 5. Critic LLM Review (fed with 0-token consistency pre-check cues when anomalies are found)
    await persistStage(chapterNumber, "CRITIC", completedChapters, attempt);
    emit({ type: "stage_started", chapterNumber, stage: "CRITIC", attempt: attemptsUsed });
    const consistencyReport = checkChapterConsistency({
      chapterNumber,
      body: draftBody,
      characters,
      worldLedger,
      ledgerAfterResources,
      canonicalFacts,
      foreshadowing: relevantForeshadowing,
      stateAsOfChapter: Math.max(0, chapterNumber - 1),
      chapterVolumeNumber: volumeOutline.volumeNumber,
      usedHistoricalSnapshot: true,
    });
    for (const leak of draftLeaks) {
      consistencyReport.issues.push({
        code: "premature_spoiler_leak",
        severity: "error",
        paragraphIndex: 0,
        entityName: leak.term,
        snippet: leak.term,
        detail: `正文提前泄露了尚未解锁的后期关键揭示词「${leak.term}」（原定于 ${leak.source} 揭示），请删除或改写为当下阶段合理线索。`,
        suggestion: `删除「${leak.term}」并保持当下悬念边界`,
      });
    }
    for (const detail of draftContractIssues) {
      consistencyReport.issues.push({
        code: "chapter_contract_conflict",
        severity: "error",
        paragraphIndex: 0,
        entityName: `第${chapterNumber}章契约`,
        snippet: detail.slice(0, 40),
        detail,
        suggestion: "补齐本章标题与交付契约要求的关键过程与结果，确保前后严格一致",
      });
    }
    const reviewed = await reviewChapter({
      gateway,
      worldBible,
      styleGuide,
      styleReference,
      bookOutline,
      volumeOutline,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      beats,
      timeline,
      characters,
      featuredNamesOrIdsOverride,
      relevantForeshadowing,
      canonicalFacts,
      recentSummaries,
      previousChapterTail,
      historyHits,
      draftBody,
      lintReport,
      consistencyReport,
      narrativeMode: config.style.narrativeMode,
      closingContext,
      directorDirectivesText,
    });
    if (reviewed.reasoning) {
      await repo.writeReasoningLog(
        `critic-ch-${chapterNumber}-a${attemptsUsed}`,
        reviewed.reasoning,
      );
    }
    criticReview = reviewed.review;
    const deterministicHardIssues = consistencyReport.issues.filter(
      (i) => i.code === "chapter_contract_conflict" || i.code === "premature_spoiler_leak",
    );
    if (deterministicHardIssues.length > 0) {
      const injectedErrors = deterministicHardIssues.map((iss) => ({
        severity: "critical" as const,
        paragraphIndex: iss.paragraphIndex,
        description: iss.detail,
        fixSuggestion: iss.suggestion,
      }));
      const hardInstructions = deterministicHardIssues.map((iss) => iss.detail).join("；");
      criticReview = {
        ...criticReview,
        pass: false,
        continuityErrors: [...injectedErrors, ...criticReview.continuityErrors],
        revisionInstructions: criticReview.revisionInstructions.trim()
          ? `【0-Token 硬门禁必改项】${hardInstructions}\n${criticReview.revisionInstructions}`
          : `【0-Token 硬门禁必改项】${hardInstructions}`,
      };
    }

    await repo.writeTempFile(chapterNumber, "critic.json", JSON.stringify(criticReview, null, 2));
    emit({ type: "critic_completed", chapterNumber, review: criticReview });

    const hardFailPenalty = lintReport.verdict === "HARD_FAIL" ? 25 : 0;
    const composite =
      computeCompositeScore(lintReport, criticReview) -
      deterministicHardIssues.length * 15 -
      hardFailPenalty;
    const replacesUnreviewed =
      bestCandidate && !bestCandidate.reviewed && lintReport.verdict !== "HARD_FAIL";
    if (!bestCandidate || replacesUnreviewed || composite >= bestCandidate.score) {
      bestCandidate = {
        body: draftBody,
        lint: lintReport,
        critic: criticReview,
        score: composite,
        reviewed: true,
      };
    }

    const criticalErrors = criticReview.continuityErrors.filter((e) => e.severity === "critical");
    const jumpOrRiddleCount = (criticReview.engagementIssues ?? []).filter(
      (e) => e.type === "unexplained_jump" || e.type === "riddle_speak",
    ).length;
    const elevationIssueCount = countElevationIssues(criticReview);
    const hasSevereFlatnessFailure =
      typeof criticReview.hookPullScore === "number" &&
      criticReview.hookPullScore < CRITIC_REWRITE_GATES.hookPull &&
      elevationIssueCount >= 2;
    const hasSevereReadabilityFailure =
      (typeof criticReview.clarityScore === "number" && criticReview.clarityScore < CRITIC_REWRITE_GATES.clarity) ||
      (typeof criticReview.engagementScore === "number" && criticReview.engagementScore < CRITIC_REWRITE_GATES.engagement) ||
      hasSevereFlatnessFailure ||
      (criticReview.engagementIssues ?? []).some((e) => e.type === "broken_opening_seam") ||
      jumpOrRiddleCount >= 2;

    const canRouteLocalCriticalToLineEditor =
      deterministicHardIssues.length === 0 &&
      !criticReview.pass &&
      !hasSevereReadabilityFailure &&
      lintReport.verdict !== "HARD_FAIL" &&
      criticReview.beatCoverage.missingBeats.length === 0 &&
      criticReview.overallScore >= LOCAL_FIX_MIN_OVERALL &&
      criticalErrors.length <= 1 &&
      criticReview.oocIssues.length <= 2 &&
      /不必整章重写|不做整章重写|不必回炉重写|留给\s*LineEditor|定点(?:手术|返工)/.test(
        criticReview.revisionInstructions,
      );

    const hasCriticalLogicError =
      deterministicHardIssues.length > 0 ||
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
      criticReview = bestCandidate.critic;
      const warnMsg = `第 ${chapterNumber} 章达到最大重写上限 (${maxRewrites + 1} 次)，已择优放行（Linter=${lintReport.score}, Critic=${criticReview.overallScore}, Naturalness=${criticReview.naturalnessScore}）`;
      warnings.push(warnMsg);
      emit({ type: "warning", chapterNumber, message: warnMsg });
    }
  }

  return { draftBody, lintReport, criticReview, attemptsUsed, warnings };
}
