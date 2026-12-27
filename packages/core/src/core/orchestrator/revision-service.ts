import type {
  ChapterBeats,
  CriticReview,
  EngineEvent,
  NovelConfig,
  VolumeOutline,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { reviseChapter } from "../../agents/writer.js";
import { reviewChapter } from "../../agents/critic.js";
import { polishChapter } from "../../agents/line-editor.js";
import { extractChapterStateDiff } from "../../agents/archivist.js";
import { buildDynamicRollingBanlist } from "../../quality/banlist-tracker.js";
import { DEFAULT_TIER1_CLICHES } from "../../quality/default-cliches.js";
import { lintChapter } from "../../quality/style-linter.js";
import { countChineseWords, extractEntityWhitelist } from "../../quality/text-utils.js";
import { mergeChapterStateDiff } from "../state-merger.js";
import { applyLedgerDeltas } from "../numeric-ledger.js";
import { classifyChapterTier, resolveWriterRouteForChapter } from "../chapter-tier.js";
import { resolveVolumeClosingContext } from "../closing-mode.js";
import {
  buildResolvedSearchKeywords,
  computeCompositeScore,
  syncRunStateUsageOnly,
  type ResyncChapterStateResult,
  type ReviseCommittedChapterOptions,
  type ReviseCommittedChapterResult,
} from "./helpers.js";

export interface RevisionServiceDeps {
  repo: NovelRepository;
  gateway: LLMGateway;
  emit: (event: EngineEvent) => void;
  ensureVolumeOutline: (config: NovelConfig, volumeNumber: number) => Promise<VolumeOutline>;
}

/**
 * Re-runs Archivist on an existing chapter after manual human edits or targeted revision.
 * For the latest committed chapter (when snapshot N-1 exists), cleanly rebuilds state from snapshot N-1
 * so there is zero double-counting of items, facts, or days. For older chapters, refreshes the summary & FTS index.
 */
export async function executeResyncChapterState(
  deps: RevisionServiceDeps,
  chapterNumber: number,
): Promise<ResyncChapterStateResult> {
  const { repo, gateway, emit } = deps;
  const config = await repo.readConfig();
  const runState = await repo.readRunState();
  gateway.loadUsage(runState.usage);

  const body = await repo.readChapterText(chapterNumber);
  if (!body) {
    throw new Error(`第 ${chapterNumber} 章不存在，无法重同步设定档案。`);
  }

  const volumeNumber = Math.floor((chapterNumber - 1) / config.chaptersPerVolume) + 1;
  const bookOutline = await repo.readBookOutline();
  const closingContext = resolveVolumeClosingContext({
    config,
    bookOutline,
    chapterNumber,
    volumeNumber,
  });

  const summaries = await repo.readChapterSummaries();
  const existingSummary = summaries.find((s) => s.chapterNumber === chapterNumber);
  const existingBeats = await repo.readChapterBeats(chapterNumber);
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
    featuredCharacters: (await repo.readCharacters()).slice(0, 4).map((c) => c.id),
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
    ? await repo.readSnapshotState(chapterNumber - 1)
    : null;

  emit({ type: "stage_started", chapterNumber, stage: "EXTRACT" });

  try {
    if (isLatestChapter && prevSnapshot) {
      const baseWorldLedger = prevSnapshot.worldLedger ?? (await repo.readWorldLedger());
      const extracted = await extractChapterStateDiff({
        gateway,
        beats,
        finalBody: body,
        characters: prevSnapshot.characters,
        foreshadowing: prevSnapshot.foreshadowing,
        canonicalFacts: prevSnapshot.canonicalFacts,
        timeline: prevSnapshot.timeline,
        worldLedger: baseWorldLedger,
        closingContext,
        // Rebuilding from the previous snapshot must not lose how this chapter changed people
        living: config.style.craft.draftWorkflow === "pick",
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
        worldLedger: baseWorldLedger,
        forbidNewForeshadowing:
          closingContext.mode === "book_finale" && !closingContext.openEnding,
        dormancyWindowChapters: Math.max(30, config.chaptersPerVolume * 2),
      });

      await repo.writeCharacters(merged.characters);
      await repo.writeForeshadowing(merged.foreshadowing);
      await repo.writeCanonicalFacts(merged.canonicalFacts);
      await repo.writeTimeline(merged.timeline);
      await repo.writeWorldLedger(merged.worldLedger);
      await repo.appendChapterSummary(merged.chapterSummary);
      await repo.saveSnapshot(chapterNumber);
      await repo.writeRunState({
        ...runState,
        usage: gateway.getUsage(),
        updatedAt: new Date().toISOString(),
      });
      await repo.upsertChapterSearchIndex(
        chapterNumber,
        merged.chapterSummary.title,
        `${merged.chapterSummary.summary}\n${merged.chapterSummary.keyEvents.join("；")}`,
        body,
      );

      const detail = `已基于第 ${chapterNumber - 1} 章快照完整重建设定档案（${merged.characters.length} 角色 / ${merged.foreshadowing.length} 伏笔 / ${merged.canonicalFacts.length} 硬事实）`;
      emit({ type: "chapter_resynced", chapterNumber, detail });
      return { chapterNumber, mode: "full_state", warnings: merged.warnings };
    }

    // Historical chapter (< completedChapters): refresh chapter summary & FTS index safely
    const characters = await repo.readCharacters();
    const foreshadowing = await repo.readForeshadowing();
    const canonicalFacts = await repo.readCanonicalFacts();
    const timeline = await repo.readTimeline();
    const extracted = await extractChapterStateDiff({
      gateway,
      beats,
      finalBody: body,
      characters,
      foreshadowing,
      canonicalFacts,
      timeline,
      closingContext,
    });
    const wordCount = countChineseWords(body);
    await repo.appendChapterSummary({
      chapterNumber,
      volumeNumber,
      title: existingSummary?.title ?? beats.title,
      wordCount,
      openingType: beats.openingType,
      endingType: beats.endingType,
      emotionalBeat: beats.emotionalBeat,
      ...(beats.hookType ?? existingSummary?.hookType
        ? { hookType: beats.hookType ?? existingSummary?.hookType }
        : {}),
      ...(beats.resolutionType ?? existingSummary?.resolutionType
        ? { resolutionType: beats.resolutionType ?? existingSummary?.resolutionType }
        : {}),
      conflictPattern: beats.conflictPattern,
      summary: extracted.diff.chapterSummary.summary,
      keyEvents: extracted.diff.chapterSummary.keyEvents,
      unresolvedThreads: extracted.diff.chapterSummary.unresolvedThreads,
      closingScenePattern: extracted.diff.chapterSummary.closingScenePattern,
      endingState: extracted.diff.chapterSummary.endingState,
    });
    if (isLatestChapter) {
      await repo.saveSnapshot(chapterNumber);
    }
    await repo.writeRunState({
      ...runState,
      usage: gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    });
    await repo.upsertChapterSearchIndex(
      chapterNumber,
      existingSummary?.title ?? beats.title,
      `${extracted.diff.chapterSummary.summary}\n${extracted.diff.chapterSummary.keyEvents.join("；")}`,
      body,
    );

    const warn = isLatestChapter
      ? `第 ${chapterNumber - 1} 章前置快照已按长篇分层保留策略归档清理，已安全刷新第 ${chapterNumber} 章摘要、当前卷点快照与全文索引。`
      : `第 ${chapterNumber} 章非最新已提交章（当前已写至第 ${runState.completedChapters} 章），已安全刷新本章摘要与全文索引；若修改影响了后续章节设定，请手动微调记忆档案或回滚重跑。`;
    emit({ type: "chapter_resynced", chapterNumber, detail: warn });
    return { chapterNumber, mode: "summary_only", warnings: [warn] };
  } finally {
    await syncRunStateUsageOnly(repo, gateway);
  }
}

/**
 * Revises an already committed chapter with explicit human director feedback,
 * either via targeted LineEditor polish ("polish") or Writer rewrite + Critic check ("rewrite").
 */
export async function executeReviseCommittedChapter(
  deps: RevisionServiceDeps,
  options: ReviseCommittedChapterOptions,
): Promise<ReviseCommittedChapterResult> {
  const { repo, gateway, emit, ensureVolumeOutline } = deps;
  const mode = options.mode ?? "polish";
  const { chapterNumber, instruction } = options;
  const config = await repo.readConfig();
  const runState = await repo.readRunState();
  gateway.loadUsage(runState.usage);

  const existingBody = await repo.readChapterText(chapterNumber);
  if (!existingBody) {
    throw new Error(`第 ${chapterNumber} 章不存在，无法返工修订。`);
  }

  const volumeNumber = Math.floor((chapterNumber - 1) / config.chaptersPerVolume) + 1;
  const volumeOutline = await ensureVolumeOutline(config, volumeNumber);
  const worldBible = await repo.readWorldBible();
  const styleGuide = await repo.readStyleGuide();
  const styleReference = await repo.readStyleReference();
  const bookOutline = await repo.readBookOutline();
  const volumeSummaries = await repo.readVolumeSummaries();
  const sagaSummaries = await repo.readSagaSummaries();
  const prevSnapshot = await repo.readSnapshotState(chapterNumber - 1);
  const worldLedger = prevSnapshot?.worldLedger ?? (await repo.readWorldLedger());
  const characters = prevSnapshot?.characters ?? (await repo.readCharacters());
  const foreshadowing = prevSnapshot?.foreshadowing ?? (await repo.readForeshadowing());
  const canonicalFacts = prevSnapshot?.canonicalFacts ?? (await repo.readCanonicalFacts());
  const timeline = prevSnapshot?.timeline ?? (await repo.readTimeline());
  const fullSummaries = await repo.readChapterSummaries();
  const allSummaries = fullSummaries.filter((s) => s.chapterNumber < chapterNumber);
  const existingReview = await repo.readReviewLog(chapterNumber);
  const existingSummary = fullSummaries.find((s) => s.chapterNumber === chapterNumber);
  const existingBeats = await repo.readChapterBeats(chapterNumber);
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
    const text = await repo.readChapterText(ch);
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

  const ledgerBeforeResources = worldLedger?.resources ?? [];
  const ledgerAfterResources = applyLedgerDeltas(
    ledgerBeforeResources,
    beats.plannedLedgerDeltas ?? [],
    chapterNumber,
  ).resources;

  const beatWeights = beats.beats.map((b) => b.weight ?? "normal");

  const preLint = lintChapter({
    body: existingBody,
    styleConfig: config.style,
    beatCount: beats.beats.length,
    beatWeights,
    whitelistEntities: whitelist,
    rollingBanlist,
    recentChapters: recentChapterObjs,
    recentChapterEndings,
    ledgerBeforeResources,
    ledgerAfterResources,
  });

  const existingWordCount = countChineseWords(existingBody);
  let updatedBody = existingBody;
  let updatedCritic: CriticReview | undefined = existingReview?.criticReview;

  try {
    if (mode === "polish") {
      emit({ type: "stage_started", chapterNumber, stage: "POLISH" });
      const baseCritic: CriticReview = existingReview?.criticReview ?? {
        pass: true,
        scoreBasis: "fallback",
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
      let polishStreamChars = 0;
      emit({
        type: "text_stream_start",
        chapterNumber,
        stage: "POLISH",
        label: `第 ${chapterNumber} 章《${beats.title}》导演定点精修中`,
      });
      try {
        const polished = await polishChapter({
          gateway,
          beats,
          characters,
          draftBody: existingBody,
          lintReport: preLint,
          criticReview: baseCritic,
          rollingBanlist,
          narrativeMode: config.style.narrativeMode,
          styleReference,
          worldLedger,
          directorInstruction: instruction,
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
        updatedBody = polished.body;
      } finally {
        emit({
          type: "text_stream_end",
          chapterNumber,
          stage: "POLISH",
          totalChars: polishStreamChars,
        });
      }
    } else {
      emit({ type: "stage_started", chapterNumber, stage: "DRAFT" });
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
          ? await repo.searchHistory(reviseKeywords, chapterNumber - 6, 3)
          : [];
      const chapterTier = classifyChapterTier({
        chapterNumber,
        volumeOutline,
        closingContext,
        beats,
      });
      const writerRoute = resolveWriterRouteForChapter(config, chapterTier.tier);
      let rewriteStreamChars = 0;
      emit({
        type: "text_stream_start",
        chapterNumber,
        stage: "DRAFT",
        label: `第 ${chapterNumber} 章《${beats.title}》导演批注重写中`,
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
          routeOverride: writerRoute.routeOverride,
          onStreamDelta: (delta, accumulated) => {
            rewriteStreamChars = accumulated.length;
            emit({
              type: "text_stream_delta",
              chapterNumber,
              stage: "DRAFT",
              delta,
              accumulatedChars: accumulated.length,
            });
          },
        });
        updatedBody = revised.body;
      } finally {
        emit({
          type: "text_stream_end",
          chapterNumber,
          stage: "DRAFT",
          totalChars: rewriteStreamChars,
        });
      }

      const draftLint = lintChapter({
        body: updatedBody,
        styleConfig: config.style,
        beatCount: beats.beats.length,
        beatWeights,
        whitelistEntities: whitelist,
        rollingBanlist,
        recentChapters: recentChapterObjs,
        recentChapterEndings,
        ledgerBeforeResources,
        ledgerAfterResources,
      });
      emit({ type: "stage_started", chapterNumber, stage: "CRITIC" });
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
      emit({ type: "critic_completed", chapterNumber, review: updatedCritic });
    }
  } finally {
    await syncRunStateUsageOnly(repo, gateway);
  }

  const postLint = lintChapter({
    body: updatedBody,
    styleConfig: config.style,
    beatCount: beats.beats.length,
    beatWeights,
    whitelistEntities: whitelist,
    rollingBanlist,
    recentChapters: recentChapterObjs,
    recentChapterEndings,
    ledgerBeforeResources,
    ledgerAfterResources,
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

  await repo.writeChapterText(chapterNumber, beats.title, updatedBody);
  await repo.writeChapterDiff({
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
    await repo.writeReviewLog({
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

  await repo.writeRunState({
    ...runState,
    usage: gateway.getUsage(),
    updatedAt: new Date().toISOString(),
  });
  await repo.upsertChapterSearchIndex(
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
    await executeResyncChapterState(deps, chapterNumber);
  }

  emit({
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
