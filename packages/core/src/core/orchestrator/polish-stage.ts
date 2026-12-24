import type {
  ChapterBeats,
  ChapterReviewLog,
  CharacterState,
  CriticReview,
  EngineEvent,
  NovelConfig,
  NumericResourceEntry,
  RunStage,
  StyleLintReport,
  StyleReferenceProfile,
  WorldLedger,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { polishChapter } from "../../agents/line-editor.js";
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
  } = params;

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
  const initialNeedsCleanup =
    candidateLint.score < lintReport.score - 8 || candidateLint.verdict === "HARD_FAIL";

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
    const cleanedGuard = evaluateLineEditorGuard({
      beforeLint: lintReport,
      candidateLint: cleanedLint,
      wordCountBefore: wordCountBeforePolish,
      wordCountAfter: cleanedWords,
      maxSafeTrimRatio: config.style.antiRepetition.maxSafeTrimRatio,
      maxSafeExpandRatio: effectiveMaxSafeExpandRatio,
      maxScoreDrop,
      targetMinWords: config.style.targetWords.min,
    });
    if (cleanedGuard.allow && cleanedLint.score > candidateLint.score) {
      candidateBody = cleaned.body;
      candidateWords = cleanedWords;
      candidateLint = cleanedLint;
    }
  }

  emit({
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
    maxSafeExpandRatio: effectiveMaxSafeExpandRatio,
    maxScoreDrop,
    targetMinWords: config.style.targetWords.min,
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
