import {
  StateExtractionDiffSchema,
  type ArcAuditReport,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterReviewLog,
  type CharacterState,
  type CriticReview,
  type DirectorNote,
  type EngineEvent,
  type ForeshadowingItem,
  type NovelConfig,
  type RunStage,
  type StateExtractionDiff,
  type StyleLintReport,
  type TimelineState,
  type WorldLedger,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { extractChapterStateDiff } from "../../agents/archivist.js";
import { countChineseWords } from "../../quality/text-utils.js";
import type { VolumeClosingContext } from "../closing-mode.js";
import { mergeChapterStateDiff } from "../state-merger.js";
import {
  STAGE_ORDER,
  applyAuditForeshadowingClosures,
  computeCompositeScore,
} from "./helpers.js";
import { archiveCompletedVolumeIfNeeded } from "./volume-planner.js";

export async function runExtractAndCommitStage(params: {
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
  volumeNumber: number;
  completedChapters: number;
  minStageOrder: number;
  beats: ChapterBeats;
  finalBody: string;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  timeline: TimelineState;
  worldLedger: WorldLedger | null | undefined;
  closingContext: VolumeClosingContext;
  shouldAudit: boolean;
  latestAudit?: ArcAuditReport;
  directorNotes: DirectorNote[];
  appliedChapterNoteIds: string[];
  attemptsUsed: number;
  lintReport: StyleLintReport;
  postPolishLint?: StyleLintReport;
  criticReview: CriticReview;
  lineEditorApplied: boolean;
  lineEditorDecision: ChapterReviewLog["lineEditorDecision"];
  wordCountBeforePolish: number;
  chapterWarnings: string[];
  draftPick?: ChapterReviewLog["draftPick"];
  /** Already read out of the final text by the fact check */
  stateDiff?: StateExtractionDiff;
}): Promise<void> {
  const {
    repo,
    gateway,
    emit,
    persistStage,
    config,
    chapterNumber,
    volumeNumber,
    completedChapters,
    minStageOrder,
    beats,
    finalBody,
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
    attemptsUsed,
    lintReport,
    postPolishLint,
    criticReview,
    lineEditorApplied,
    lineEditorDecision,
    wordCountBeforePolish,
    chapterWarnings,
  } = params;

  // 7. EXTRACT incremental state diff
  let stateDiff: StateExtractionDiff;
  const cachedDiff = await repo.readTempFile(chapterNumber, "diff.json");
  if (params.stateDiff) {
    stateDiff = params.stateDiff;
  } else if (cachedDiff && minStageOrder > STAGE_ORDER.EXTRACT) {
    stateDiff = StateExtractionDiffSchema.parse(JSON.parse(cachedDiff));
  } else {
    await persistStage(chapterNumber, "EXTRACT", completedChapters);
    emit({ type: "stage_started", chapterNumber, stage: "EXTRACT" });
    const extracted = await extractChapterStateDiff({
      gateway,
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
      await repo.writeReasoningLog(`archivist-ch-${chapterNumber}`, extracted.reasoning);
    }
    stateDiff = extracted.diff;
    await repo.writeTempFile(chapterNumber, "diff.json", JSON.stringify(stateDiff, null, 2));
    emit({
      type: "stage_completed",
      chapterNumber,
      stage: "EXTRACT",
      detail: `${stateDiff.characterUpdates.length} 角色更新, +${stateDiff.newForeshadowing.length} 伏笔, +${stateDiff.canonicalFactsAdd?.length ?? 0} 硬事实`,
    });
  }

  // 8. COMMIT atomically (idempotent against mid-commit crashes by loading baseline from snapshot N-1)
  await persistStage(chapterNumber, "COMMIT", completedChapters);
  emit({ type: "stage_started", chapterNumber, stage: "COMMIT" });

  const commitBaseSnapshot = await repo.readSnapshotState(chapterNumber - 1);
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
            readerPromises: snapLedger?.readerPromises ?? worldLedger.readerPromises,
            props: snapLedger ? snapLedger.props : worldLedger.props,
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
    forbidNewForeshadowing: closingContext.mode === "book_finale" && !closingContext.openEnding,
    dormancyWindowChapters: Math.max(30, config.chaptersPerVolume * 2),
  });
  chapterWarnings.push(...merged.warnings);

  const activeLint = postPolishLint ?? lintReport;
  const finalScore = computeCompositeScore(activeLint, criticReview);

  await repo.writeChapterText(chapterNumber, beats.title, finalBody);
  await repo.writeCharacters(merged.characters);
  await repo.writeForeshadowing(merged.foreshadowing);
  await repo.writeCanonicalFacts(merged.canonicalFacts);
  await repo.writeTimeline(merged.timeline);
  await repo.writeWorldLedger(merged.worldLedger);
  await repo.appendChapterSummary(merged.chapterSummary);

  // Immediately archive VolumeSummary + WorldLedger progression when committing the final chapter of a volume
  const naturalVolumeEnd = Math.min(
    config.targetTotalChapters,
    volumeNumber * config.chaptersPerVolume,
  );
  if (chapterNumber === closingContext.volumeEndChapter || chapterNumber === naturalVolumeEnd) {
    await archiveCompletedVolumeIfNeeded({ repo, gateway, emit }, config, volumeNumber);
  }

  // Mark any chapter-scoped director notes as consumed once committed.
  // Re-read from disk right before writing so notes added concurrently during generation are never lost.
  if (appliedChapterNoteIds.length > 0) {
    const consumedSet = new Set(appliedChapterNoteIds);
    const latestNotes = await repo.readDirectorNotes();
    const updatedNotes = latestNotes.map((n) =>
      consumedSet.has(n.id)
        ? { ...n, status: "consumed" as const, consumedAtChapter: chapterNumber }
        : n,
    );
    await repo.writeDirectorNotes(updatedNotes);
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
    ...(params.draftPick ? { draftPick: params.draftPick } : {}),
    warnings: chapterWarnings,
    recordedAt: new Date().toISOString(),
  };
  await repo.writeReviewLog(reviewLog);

  for (const w of chapterWarnings) {
    await repo.appendWarning(w);
  }

  await repo.saveSnapshot(chapterNumber);
  await repo.pruneOldSnapshots(
    chapterNumber,
    config.snapshotRetentionChapters ?? 25,
    config.chaptersPerVolume,
  );
  await repo.writeRunState({
    currentChapter: chapterNumber + 1,
    currentStage: "OUTLINE",
    completedChapters: chapterNumber,
    rewriteAttempt: 0,
    usage: gateway.getUsage(),
    updatedAt: new Date().toISOString(),
  });
  await repo.clearTempDir(chapterNumber);
  await repo.upsertChapterSearchIndex(
    chapterNumber,
    beats.title,
    `${merged.chapterSummary.summary}\n${merged.chapterSummary.keyEvents.join("；")}`,
    finalBody,
  );

  emit({
    type: "chapter_committed",
    chapterNumber,
    title: beats.title,
    wordCount: finalWordCount,
    finalScore,
  });
}
