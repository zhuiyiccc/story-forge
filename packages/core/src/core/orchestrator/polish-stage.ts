import type {
  ChapterBeats,
  ChapterReviewLog,
  CharacterState,
  CriticReview,
  EngineEvent,
  LintIssueCode,
  NovelConfig,
  NumericResourceEntry,
  RunStage,
  StyleLintReport,
  StyleReferenceProfile,
  VolumeOutline,
  WorldLedger,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { polishChapter } from "../../agents/line-editor.js";
import { diffPolish, revertConflictingPolishEdits } from "../../agents/polish-checker.js";
import { checkDraftContractConsistency } from "../chapter-contract.js";
import { detectDraftSpoilerLeaks, type LockedSpoilerTerm } from "../spoiler-guard.js";
import { lintChapter } from "../../quality/style-linter.js";
import { countChineseWords } from "../../quality/text-utils.js";
import {
  STAGE_ORDER,
  evaluateLineEditorGuard,
  resolveEffectiveMaxExpandRatio,
} from "./helpers.js";

export interface PolishStageResult {
  finalBody: string;
  postPolishLint?: StyleLintReport;
  lineEditorApplied: boolean;
  lineEditorDecision: ChapterReviewLog["lineEditorDecision"];
  wordCountBeforePolish: number;
  warnings: string[];
}

const CLEANUP_ACTIONABLE_LINT_CODES: ReadonlySet<LintIssueCode> = new Set([
  "intra_ngram_repeat",
  "rolling_ban_hit",
  "micro_tic_over_budget",
  "tier1_cliche",
  "tier2_cliche_over_budget",
  "cross_chapter_echo",
  "ending_motif_repeat",
]);

/**
 * Determines whether a fast, Linter-only 2nd cleanup pass should run after primary LineEditor polish.
 * Catches three concrete failure modes without wasting tokens on clean chapters:
 * 1. Severe regression or HARD_FAIL after polish.
 * 2. Residual multi-issue style repeats/clichés left behind when LineEditor focused on Critic fixes/elevation (score < 92 with >= 2 actionable issues).
 * 3. Brand-new intra-chapter repeats or rolling-ban hits introduced by LineEditor itself (e.g. single-phrase substitution trap) while score failed to improve (< 95).
 */
export function shouldRunPolishLintCleanup(
  beforeLint: StyleLintReport,
  candidateLint: StyleLintReport,
): boolean {
  if (candidateLint.verdict === "HARD_FAIL") return true;
  if (candidateLint.score < beforeLint.score - 8) return true;

  const actionableCandidateIssues = candidateLint.issues.filter((i) =>
    CLEANUP_ACTIONABLE_LINT_CODES.has(i.code),
  );
  if (candidateLint.score < 92 && actionableCandidateIssues.length >= 2) {
    return true;
  }

  if (candidateLint.score < 95 && candidateLint.score <= beforeLint.score) {
    const beforeRepeatKeys = new Set(
      beforeLint.issues
        .filter((i) => i.code === "intra_ngram_repeat" || i.code === "rolling_ban_hit")
        .map((i) => `${i.code}:${i.snippet}`),
    );
    const introducedNewRepeat = candidateLint.issues.some(
      (i) =>
        (i.code === "intra_ngram_repeat" || i.code === "rolling_ban_hit") &&
        !beforeRepeatKeys.has(`${i.code}:${i.snippet}`),
    );
    if (introducedNewRepeat) return true;
  }

  return false;
}

export async function runPolishStage(params: {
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
  beats: ChapterBeats;
  characters: CharacterState[];
  draftBody: string;
  lintReport: StyleLintReport;
  criticReview: CriticReview;
  whitelist: string[];
  rollingBanlist: string[];
  recentChapterObjs: Array<{ chapterNumber: number; body: string }>;
  recentChapterEndings: Array<{ chapterNumber: number; tail: string }>;
  ledgerBeforeResources: NumericResourceEntry[];
  ledgerAfterResources: NumericResourceEntry[];
  styleReference: StyleReferenceProfile | null;
  worldLedger: WorldLedger | null | undefined;
  directorDirectivesText?: string;
  volumeOutline?: VolumeOutline;
  lockedSpoilers?: LockedSpoilerTerm[];
}): Promise<PolishStageResult> {
  const {
    repo,
    gateway,
    emit,
    persistStage,
    config,
    chapterNumber,
    completedChapters,
    minStageOrder,
    beats,
    characters,
    draftBody,
    lintReport,
    criticReview,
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
    lockedSpoilers,
  } = params;

  const evaluateHardGates = (body: string): { count: number; reason?: string } => {
    const reasons: string[] = [];
    if (lockedSpoilers && lockedSpoilers.length > 0) {
      const leaks = detectDraftSpoilerLeaks(body, lockedSpoilers);
      for (const leak of leaks) {
        reasons.push(`提前泄露未解锁词「${leak.term}」`);
      }
    }
    if (volumeOutline) {
      const contractIssues = checkDraftContractConsistency({
        body,
        volumeOutline,
        chapterNumber,
        beats,
      });
      reasons.push(...contractIssues);
    }
    return { count: reasons.length, reason: reasons[0] };
  };
  const beforeHardGates = evaluateHardGates(draftBody);

  const warnings: string[] = [];
  let finalBody = draftBody;
  let postPolishLint: StyleLintReport | undefined;
  let lineEditorApplied = false;
  let lineEditorDecision: ChapterReviewLog["lineEditorDecision"] = "skipped_clean";
  const wordCountBeforePolish = countChineseWords(draftBody);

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

  const cachedPolished = await repo.readTempFile(chapterNumber, "polished.md");
  if (cachedPolished && minStageOrder > STAGE_ORDER.POLISH) {
    finalBody = cachedPolished;
    lineEditorApplied = true;
    lineEditorDecision = "applied";
    postPolishLint = runLint(finalBody);
    return {
      finalBody,
      postPolishLint,
      lineEditorApplied,
      lineEditorDecision,
      wordCountBeforePolish,
      warnings,
    };
  }

  await persistStage(chapterNumber, "POLISH", completedChapters);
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
    emit({
      type: "polish_decision",
      chapterNumber,
      decision: "skipped_off",
      beforeWords: wordCountBeforePolish,
      afterWords: wordCountBeforePolish,
      reason: "配置已关闭 LineEditor",
    });
    return {
      finalBody,
      postPolishLint,
      lineEditorApplied,
      lineEditorDecision,
      wordCountBeforePolish,
      warnings,
    };
  }

  if (mode === "surgical" && !hasPolishTargets) {
    lineEditorDecision = "skipped_clean";
    emit({
      type: "polish_decision",
      chapterNumber,
      decision: "skipped_clean",
      beforeWords: wordCountBeforePolish,
      afterWords: wordCountBeforePolish,
      reason: "初稿无套话/冗余/机械感病灶，保留原稿鲜活语感",
    });
    return {
      finalBody,
      postPolishLint,
      lineEditorApplied,
      lineEditorDecision,
      wordCountBeforePolish,
      warnings,
    };
  }

  emit({ type: "stage_started", chapterNumber, stage: "POLISH" });
  let polishStreamChars = 0;
  emit({
    type: "text_stream_start",
    chapterNumber,
    stage: "POLISH",
    label: `第 ${chapterNumber} 章《${beats.title}》LineEditor 手术级精修中`,
  });
  let polished: Awaited<ReturnType<typeof polishChapter>>;
  try {
    polished = await polishChapter({
      gateway,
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
        emit({
          type: "text_stream_delta",
          chapterNumber,
          stage: "POLISH",
          delta,
          accumulatedChars: accumulated.length,
        });
      },
    });
  } finally {
    emit({
      type: "text_stream_end",
      chapterNumber,
      stage: "POLISH",
      totalChars: polishStreamChars,
    });
  }
  if (polished.reasoning) {
    await repo.writeReasoningLog(`line-editor-ch-${chapterNumber}`, polished.reasoning);
  }

  let candidateBody = polished.body;
  let candidateWords = countChineseWords(candidateBody);
  const trimRatio =
    wordCountBeforePolish > 0
      ? (wordCountBeforePolish - candidateWords) / wordCountBeforePolish
      : 0;
  const expandRatio =
    wordCountBeforePolish > 0
      ? (candidateWords - wordCountBeforePolish) / wordCountBeforePolish
      : 0;

  let candidateLint = runLint(candidateBody);

  // If LineEditor kept safe length & fixed Critic's issues, but accidentally introduced a
  // minor Linter dip (e.g., 1 rolling-ban phrase), give it 1 fast Linter-only cleanup pass
  // instead of discarding all Critic continuity/naturalness/OOC improvements.
  const hasHighValueCriticFixes =
    criticReview.continuityErrors.length > 0 ||
    criticReview.oocIssues.length > 0 ||
    (criticReview.engagementIssues?.length ?? 0) > 0 ||
    criticReview.naturalnessIssues.length >= 2;
  const maxScoreDrop = hasHighValueCriticFixes ? 12 : 8;
  const effectiveMaxSafeExpandRatio = resolveEffectiveMaxExpandRatio(
    config.style.antiRepetition.maxSafeExpandRatio,
    criticReview,
  );
  const initialTruncated = candidateLint.issues.some((i) => i.code === "truncated_ending");
  const initialOverTrimmed = trimRatio > config.style.antiRepetition.maxSafeTrimRatio;
  const safeExpandedCap = Math.max(
    Math.ceil(wordCountBeforePolish * (1 + effectiveMaxSafeExpandRatio)),
    wordCountBeforePolish < config.style.targetWords.min
      ? Math.ceil(config.style.targetWords.min * (1 + effectiveMaxSafeExpandRatio))
      : 0,
  );
  const initialOverExpanded =
    expandRatio > effectiveMaxSafeExpandRatio && candidateWords > safeExpandedCap;
  const initialNeedsCleanup = shouldRunPolishLintCleanup(lintReport, candidateLint);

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
    emit({
      type: "text_stream_start",
      chapterNumber,
      stage: "POLISH",
      attempt: 2,
      label: `第 ${chapterNumber} 章《${beats.title}》二轮精修清理中`,
    });
    let cleaned: Awaited<ReturnType<typeof polishChapter>>;
    try {
      cleaned = await polishChapter({
        gateway,
        beats,
        characters,
        draftBody: candidateBody,
        lintReport: candidateLint,
        criticReview: cleanupCritic,
        rollingBanlist,
        narrativeMode: config.style.narrativeMode,
        styleReference,
        worldLedger,
        directorInstruction:
          "【二轮去复读微调】保留当前稿件已修好的逻辑连续性、高光场景与章末钩子，只针对下方 Linter 残余复读短语/禁词/微动作癖做分散轮换替换（严禁把原词全量替换成另一个单一短语），其余段落尽量原封不动保留。",
        onStreamDelta: (delta, accumulated) => {
          cleanupStreamChars = accumulated.length;
          emit({
            type: "text_stream_delta",
            chapterNumber,
            stage: "POLISH",
            delta,
            accumulatedChars: accumulated.length,
          });
        },
      });
    } finally {
      emit({
        type: "text_stream_end",
        chapterNumber,
        stage: "POLISH",
        totalChars: cleanupStreamChars,
      });
    }
    const cleanedWords = countChineseWords(cleaned.body);
    const cleanedLint = runLint(cleaned.body);
    const cleanedHardGates = evaluateHardGates(cleaned.body);
    const cleanedGuard = evaluateLineEditorGuard({
      beforeLint: lintReport,
      candidateLint: cleanedLint,
      wordCountBefore: wordCountBeforePolish,
      wordCountAfter: cleanedWords,
      maxSafeTrimRatio: config.style.antiRepetition.maxSafeTrimRatio,
      maxSafeExpandRatio: effectiveMaxSafeExpandRatio,
      maxScoreDrop,
      targetMinWords: config.style.targetWords.min,
      beforeHardGateViolations: beforeHardGates.count,
      candidateHardGateViolations: cleanedHardGates.count,
      candidateHardGateReason: cleanedHardGates.reason,
    });
    if (cleanedGuard.allow && cleanedLint.score > candidateLint.score) {
      candidateBody = cleaned.body;
      candidateWords = cleanedWords;
      candidateLint = cleanedLint;
    }
  }

  const guardCandidate = () => {
    const candidateHardGates = evaluateHardGates(candidateBody);
    return evaluateLineEditorGuard({
      beforeLint: lintReport,
      candidateLint,
      wordCountBefore: wordCountBeforePolish,
      wordCountAfter: candidateWords,
      maxSafeTrimRatio: config.style.antiRepetition.maxSafeTrimRatio,
      maxSafeExpandRatio: effectiveMaxSafeExpandRatio,
      maxScoreDrop,
      targetMinWords: config.style.targetWords.min,
      beforeHardGateViolations: beforeHardGates.count,
      candidateHardGateViolations: candidateHardGates.count,
      candidateHardGateReason: candidateHardGates.reason,
    });
  };
  let guard = guardCandidate();

  if (guard.allow) {
    try {
      const checked = await revertConflictingPolishEdits({
        gateway,
        chapterNumber,
        beforeBody: draftBody,
        afterBody: candidateBody,
      });
      if (checked.reverted.length > 0) {
        candidateBody = checked.body;
        candidateWords = countChineseWords(candidateBody);
        candidateLint = runLint(candidateBody);
        guard =
          diffPolish(draftBody, candidateBody).edits.length === 0
            ? { allow: false, reason: "精修改动均引入新矛盾" }
            : guardCandidate();
        const message = `第 ${chapterNumber} 章精修引入了新矛盾，已把相关段落退回精修前：${checked.reverted.map((r) => r.problem).join("；")}`;
        warnings.push(message);
        emit({ type: "warning", chapterNumber, message });
      }
    } catch (err) {
      // An off-format check must not discard the polish; budget, abort and network errors still propagate.
      if (!(err instanceof Error) || !err.message.startsWith("Structured generation failed")) throw err;
      const message = `第 ${chapterNumber} 章精修后的矛盾检查未能完成，建议人工核对精修差异`;
      warnings.push(message);
      emit({ type: "warning", chapterNumber, message });
    }
  }

  emit({
    type: "lint_completed",
    chapterNumber,
    phase: "post_polish",
    report: candidateLint,
  });

  if (!guard.allow) {
    lineEditorDecision = "reverted_guard";
    const reason = guard.reason ?? "精修未通过安全守门";
    const warnMsg = `第 ${chapterNumber} 章 LineEditor 触发安全守门并自动回退原稿：${reason}`;
    warnings.push(warnMsg);
    emit({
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
    await repo.writeTempFile(chapterNumber, "polished.md", finalBody);
    await repo.writeChapterDiff({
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
    emit({
      type: "polish_decision",
      chapterNumber,
      decision: "applied",
      beforeWords: wordCountBeforePolish,
      afterWords: candidateWords,
      reason: `定点精修生效（字数变化 ${Number(deltaPct) >= 0 ? "+" : ""}${deltaPct}%，Linter ${lintReport.score} → ${candidateLint.score}）`,
    });
  }

  return {
    finalBody,
    postPolishLint,
    lineEditorApplied,
    lineEditorDecision,
    wordCountBeforePolish,
    warnings,
  };
}
