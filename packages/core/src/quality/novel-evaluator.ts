import { buildDynamicRollingBanlist } from "./banlist-tracker.js";
import { DEFAULT_TIER1_CLICHES } from "./default-cliches.js";
import { lintChapter } from "./style-linter.js";
import { countChineseWords, extractEntityWhitelist } from "./text-utils.js";
import type { NovelRepository } from "../storage/novel-repository.js";

export interface ChapterEvalRow {
  chapterNumber: number;
  title: string;
  wordCount: number;
  freshLintScore: number;
  recordedFinalScore: number | null;
  criticOverallScore: number | null;
  naturalnessScore: number | null;
  clarityScore: number | null;
  engagementScore: number | null;
  tier1Count: number;
  tier2Count: number;
  microTicCount: number;
  crossChapterEchoCount: number;
  endingMotifEchoCount: number;
  expositionWallCount: number;
  telegraphicRuns: number;
  lectureDialogueCount: number;
  emotionalBeat: string;
  lineEditorApplied: boolean;
}

export interface NovelEvalReport {
  slug: string;
  title: string;
  genre: string;
  narrativeMode: string;
  serialMode: string;
  evaluatedAt: string;
  chaptersEvaluated: number;
  targetTotalChapters: number;
  totalWords: number;
  avgWordsPerChapter: number;
  quality: {
    avgFreshLintScore: number;
    minFreshLintScore: number;
    avgFinalScore: number | null;
    avgCriticOverall: number | null;
    avgNaturalness: number | null;
    avgClarity: number | null;
    avgEngagement: number | null;
    lineEditorAppliedRate: number;
    avgLineEditorLintGain: number | null;
    per10kWords: {
      tier1Cliches: number;
      tier2Cliches: number;
      microTics: number;
      crossChapterEchoes: number;
      endingMotifEchoes: number;
      expositionWalls: number;
      telegraphicRuns: number;
      lectureDialogues: number;
    };
  };
  consistency: {
    totalCharacters: number;
    activeCharacters: number;
    dormantCharacters: number;
    retiredCharacters: number;
    coreFactsCoverageRate: number;
    foreshadowingTotal: number;
    foreshadowingOpen: number;
    foreshadowingResolved: number;
    foreshadowingResolutionRate: number;
    canonicalFactsActive: number;
    canonicalFactsPinned: number;
    volumeSummariesCount: number;
    sagaSummariesCount: number;
    worldLedgerFactions: number;
    worldLedgerRegions: number;
    auditReportsCount: number;
    styleReferenceEnabled: boolean;
  };
  pacing: {
    emotionalBeatCounts: Record<string, number>;
    maxConsecutiveBuildup: number;
    payoffOrReversalRatio: number;
  };
  cost: {
    totalPromptTokens: number;
    totalCacheHitTokens: number;
    totalCompletionTokens: number;
    promptCacheHitRate: number;
    estimatedCostUsd: number;
    costPerChapterUsd: number;
    costPer10kWordsUsd: number;
  };
  weakestChapters: Array<{ chapterNumber: number; title: string; score: number; topIssue: string }>;
  findings: string[];
  chapters: ChapterEvalRow[];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function avgOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  return round1(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * Runs a comprehensive 0-token objective evaluation across all committed chapters,
 * review logs, memory ledgers, pacing curves, and token cost stats of a novel repository.
 */
export async function evaluateNovelRepository(repo: NovelRepository): Promise<NovelEvalReport> {
  const [
    config,
    runState,
    bookOutline,
    summaries,
    characters,
    foreshadowing,
    canonicalFacts,
    volumeSummaries,
    sagaSummaries,
    worldLedger,
    audits,
    styleReference,
    chapterNums,
  ] = await Promise.all([
    repo.readConfig(),
    repo.readRunState(),
    repo.readBookOutline(),
    repo.readChapterSummaries(),
    repo.readCharacters(),
    repo.readForeshadowing(),
    repo.readCanonicalFacts(),
    repo.readVolumeSummaries(),
    repo.readSagaSummaries(),
    repo.readWorldLedger(),
    repo.listAuditReports(),
    repo.readStyleReference(),
    repo.listChapterNumbers(),
  ]);

  const summaryMap = new Map(summaries.map((s) => [s.chapterNumber, s]));
  const whitelist = extractEntityWhitelist(
    characters,
    config.style.antiRepetition.customWhitelistEntities,
    { bookOutline, foreshadowing, canonicalFacts },
  );

  const banWindow = config.style.antiRepetition.rollingBanWindowChapters;
  const endingWindow = Math.max(banWindow, config.style.antiRepetition.endingEchoWindowChapters);
  const recentTexts: Array<{ chapterNumber: number; body: string }> = [];
  const recentEndings: Array<{ chapterNumber: number; tail: string }> = [];

  const chapterRows: ChapterEvalRow[] = [];
  const weakestCandidates: Array<{
    chapterNumber: number;
    title: string;
    score: number;
    topIssue: string;
  }> = [];

  let totalWords = 0;
  let totalTier1 = 0;
  let totalTier2 = 0;
  let totalMicroTics = 0;
  let totalEchoes = 0;
  let totalEndingEchoes = 0;
  let totalExpoWalls = 0;
  let totalTelegraphic = 0;
  let totalLecture = 0;

  const finalScores: number[] = [];
  const criticOveralls: number[] = [];
  const naturalnessScores: number[] = [];
  const clarityScores: number[] = [];
  const engagementScores: number[] = [];
  const polishGains: number[] = [];
  let lineEditorAppliedCount = 0;
  let reviewLogCount = 0;

  for (const chNum of chapterNums) {
    const body = await repo.readChapterText(chNum);
    if (!body) continue;
    const summary = summaryMap.get(chNum);
    const review = await repo.readReviewLog(chNum);
    const beats = await repo.readChapterBeats(chNum);

    const rollingBanlist = buildDynamicRollingBanlist(
      recentTexts.slice(-banWindow).map((r) => r.body),
      whitelist,
      config.style.antiRepetition.rollingBanTopK,
      [...DEFAULT_TIER1_CLICHES, ...config.style.antiRepetition.extraBannedPhrases],
    );
    const freshLint = lintChapter({
      body,
      styleConfig: config.style,
      beatCount: beats?.beats.length ?? 4,
      whitelistEntities: whitelist,
      rollingBanlist,
      recentChapters: recentTexts.slice(-banWindow),
      recentChapterEndings: recentEndings.slice(-endingWindow),
    });

    const words = countChineseWords(body);
    totalWords += words;
    totalTier1 += freshLint.metrics.tier1Count;
    totalTier2 += freshLint.metrics.tier2Count;
    totalMicroTics += freshLint.metrics.microTicCount ?? 0;
    totalEchoes += freshLint.metrics.crossChapterEchoCount;
    totalEndingEchoes += freshLint.metrics.endingMotifEchoCount ?? 0;
    totalExpoWalls += freshLint.metrics.expositionWallCount;
    totalTelegraphic += freshLint.metrics.telegraphicRuns;
    totalLecture += freshLint.metrics.lectureDialogueCount;

    if (review) {
      reviewLogCount += 1;
      finalScores.push(review.finalScore);
      criticOveralls.push(review.criticReview.overallScore);
      naturalnessScores.push(review.criticReview.naturalnessScore);
      if (typeof review.criticReview.clarityScore === "number") {
        clarityScores.push(review.criticReview.clarityScore);
      }
      if (typeof review.criticReview.engagementScore === "number") {
        engagementScores.push(review.criticReview.engagementScore);
      }
      if (review.lineEditorApplied) {
        lineEditorAppliedCount += 1;
        if (review.postPolishLint) {
          polishGains.push(review.postPolishLint.score - review.prePolishLint.score);
        }
      }
    }

    const title = summary?.title ?? review?.title ?? beats?.title ?? `第${chNum}章`;
    chapterRows.push({
      chapterNumber: chNum,
      title,
      wordCount: words,
      freshLintScore: freshLint.score,
      recordedFinalScore: review?.finalScore ?? null,
      criticOverallScore: review?.criticReview.overallScore ?? null,
      naturalnessScore: review?.criticReview.naturalnessScore ?? null,
      clarityScore: review?.criticReview.clarityScore ?? null,
      engagementScore: review?.criticReview.engagementScore ?? null,
      tier1Count: freshLint.metrics.tier1Count,
      tier2Count: freshLint.metrics.tier2Count,
      microTicCount: freshLint.metrics.microTicCount ?? 0,
      crossChapterEchoCount: freshLint.metrics.crossChapterEchoCount,
      endingMotifEchoCount: freshLint.metrics.endingMotifEchoCount ?? 0,
      expositionWallCount: freshLint.metrics.expositionWallCount,
      telegraphicRuns: freshLint.metrics.telegraphicRuns,
      lectureDialogueCount: freshLint.metrics.lectureDialogueCount,
      emotionalBeat: summary?.emotionalBeat ?? beats?.emotionalBeat ?? "unknown",
      lineEditorApplied: Boolean(review?.lineEditorApplied),
    });

    weakestCandidates.push({
      chapterNumber: chNum,
      title,
      score: review?.finalScore ?? freshLint.score,
      topIssue: freshLint.issues[0]?.detail ?? "无明显 Linter 硬伤",
    });

    recentTexts.push({ chapterNumber: chNum, body });
    recentEndings.push({ chapterNumber: chNum, tail: body.trim().slice(-200) });
  }

  const chaptersEvaluated = chapterRows.length;
  const per10kScale = totalWords > 0 ? 10000 / totalWords : 0;

  // Pacing analysis
  const emotionalBeatCounts: Record<string, number> = {};
  let maxConsecutiveBuildup = 0;
  let curBuildup = 0;
  let payoffOrReversalCount = 0;
  for (const row of chapterRows) {
    emotionalBeatCounts[row.emotionalBeat] = (emotionalBeatCounts[row.emotionalBeat] ?? 0) + 1;
    if (row.emotionalBeat === "buildup") {
      curBuildup += 1;
      maxConsecutiveBuildup = Math.max(maxConsecutiveBuildup, curBuildup);
    } else {
      curBuildup = 0;
    }
    if (
      row.emotionalBeat === "payoff" ||
      row.emotionalBeat === "reversal" ||
      row.emotionalBeat === "climax_closure"
    ) {
      payoffOrReversalCount += 1;
    }
  }

  // Consistency analysis
  const activeCharacters = characters.filter((c) => (c.activityState ?? "active") === "active").length;
  const dormantCharacters = characters.filter((c) => c.activityState === "dormant").length;
  const retiredCharacters = characters.filter((c) => c.activityState === "retired").length;
  const withCoreFacts = characters.filter((c) => (c.coreFacts?.length ?? 0) > 0).length;
  const fsOpen = foreshadowing.filter((f) => f.status === "open" || f.status === "hinted").length;
  const fsResolved = foreshadowing.filter((f) => f.status === "resolved").length;
  const activeFacts = canonicalFacts.filter((f) => f.status === "active");
  const pinnedFacts = activeFacts.filter((f) => f.pinned);

  // Cost analysis
  const promptTokens = runState.usage.totalPromptTokens;
  const cacheHitTokens = runState.usage.totalCacheHitTokens;
  const completionTokens = runState.usage.totalCompletionTokens;
  const totalCost = runState.usage.estimatedCostUsd;

  const avgFreshLint =
    chaptersEvaluated > 0
      ? round1(chapterRows.reduce((a, r) => a + r.freshLintScore, 0) / chaptersEvaluated)
      : 0;
  const minFreshLint =
    chaptersEvaluated > 0 ? Math.min(...chapterRows.map((r) => r.freshLintScore)) : 0;

  // Automated diagnostic findings
  const findings: string[] = [];
  if (chaptersEvaluated === 0) {
    findings.push("当前项目尚未生成任何章节。");
  } else {
    if (totalTier1 > 0) {
      findings.push(`检测到 ${totalTier1} 处 Tier-1 禁用 AI 套话，建议检查 Writer/LineEditor 路由或运行返工清理。`);
    }
    if (round2(totalMicroTics * per10kScale) > 6) {
      findings.push(
        `冷面微动作癖密度偏高（${round2(totalMicroTics * per10kScale)} 次/万字），可适当下调 microTicBudgetPerChapter。`,
      );
    }
    if (maxConsecutiveBuildup >= 3) {
      findings.push(`出现连续 ${maxConsecutiveBuildup} 章纯 buildup 铺垫，建议提高 payoff/reversal 频次防节奏疲软。`);
    }
    if (promptTokens > 0 && cacheHitTokens / promptTokens < 0.35) {
      findings.push(
        `前缀缓存命中率偏低（${round1((cacheHitTokens / promptTokens) * 100)}%），请确认未频繁改动静态设定或中转站支持前缀缓存。`,
      );
    }
    if (findings.length === 0) {
      findings.push("各项文风、去套话、节奏张弛与一致性指标整体健康。");
    }
  }

  return {
    slug: config.slug,
    title: config.title,
    genre: config.genre,
    narrativeMode: config.style.narrativeMode,
    serialMode: config.serialMode,
    evaluatedAt: new Date().toISOString(),
    chaptersEvaluated,
    targetTotalChapters: config.targetTotalChapters,
    totalWords,
    avgWordsPerChapter: chaptersEvaluated > 0 ? Math.round(totalWords / chaptersEvaluated) : 0,
    quality: {
      avgFreshLintScore: avgFreshLint,
      minFreshLintScore: minFreshLint,
      avgFinalScore: avgOrNull(finalScores),
      avgCriticOverall: avgOrNull(criticOveralls),
      avgNaturalness: avgOrNull(naturalnessScores),
      avgClarity: avgOrNull(clarityScores),
      avgEngagement: avgOrNull(engagementScores),
      lineEditorAppliedRate:
        reviewLogCount > 0 ? round2(lineEditorAppliedCount / reviewLogCount) : 0,
      avgLineEditorLintGain: avgOrNull(polishGains),
      per10kWords: {
        tier1Cliches: round2(totalTier1 * per10kScale),
        tier2Cliches: round2(totalTier2 * per10kScale),
        microTics: round2(totalMicroTics * per10kScale),
        crossChapterEchoes: round2(totalEchoes * per10kScale),
        endingMotifEchoes: round2(totalEndingEchoes * per10kScale),
        expositionWalls: round2(totalExpoWalls * per10kScale),
        telegraphicRuns: round2(totalTelegraphic * per10kScale),
        lectureDialogues: round2(totalLecture * per10kScale),
      },
    },
    consistency: {
      totalCharacters: characters.length,
      activeCharacters,
      dormantCharacters,
      retiredCharacters,
      coreFactsCoverageRate:
        characters.length > 0 ? round2(withCoreFacts / characters.length) : 0,
      foreshadowingTotal: foreshadowing.length,
      foreshadowingOpen: fsOpen,
      foreshadowingResolved: fsResolved,
      foreshadowingResolutionRate:
        foreshadowing.length > 0 ? round2(fsResolved / foreshadowing.length) : 0,
      canonicalFactsActive: activeFacts.length,
      canonicalFactsPinned: pinnedFacts.length,
      volumeSummariesCount: volumeSummaries.length,
      sagaSummariesCount: sagaSummaries.length,
      worldLedgerFactions: worldLedger.factions.length,
      worldLedgerRegions: worldLedger.regions.length,
      auditReportsCount: audits.length,
      styleReferenceEnabled: Boolean(styleReference.enabled && styleReference.samples.length > 0),
    },
    pacing: {
      emotionalBeatCounts,
      maxConsecutiveBuildup,
      payoffOrReversalRatio:
        chaptersEvaluated > 0 ? round2(payoffOrReversalCount / chaptersEvaluated) : 0,
    },
    cost: {
      totalPromptTokens: promptTokens,
      totalCacheHitTokens: cacheHitTokens,
      totalCompletionTokens: completionTokens,
      promptCacheHitRate: promptTokens > 0 ? round2(cacheHitTokens / promptTokens) : 0,
      estimatedCostUsd: round2(totalCost),
      costPerChapterUsd: chaptersEvaluated > 0 ? round2(totalCost / chaptersEvaluated) : 0,
      costPer10kWordsUsd: totalWords > 0 ? round2((totalCost * 10000) / totalWords) : 0,
    },
    weakestChapters: weakestCandidates.sort((a, b) => a.score - b.score).slice(0, 3),
    findings,
    chapters: chapterRows,
  };
}

export function formatNovelEvalMarkdown(report: NovelEvalReport): string {
  const p10 = report.quality.per10kWords;
  const lines: string[] = [
    `# 墨工坊质量评测报告：《${report.title}》(\`${report.slug}\`)`,
    "",
    `- **题材 / 模式**：${report.genre} · \`${report.narrativeMode}\` · \`${report.serialMode}\``,
    `- **章节进度**：${report.chaptersEvaluated} / ${report.targetTotalChapters} 章（总计 ${report.totalWords.toLocaleString()} 字，章均 ${report.avgWordsPerChapter} 字）`,
    `- **样章文风克隆**：${report.consistency.styleReferenceEnabled ? "已启用" : "未启用"}`,
    "",
    "## 1. 文风与追读质量",
    "",
    "| 指标 | 数值 |",
    "| --- | --- |",
    `| 实时 Linter 均分 / 最低 | ${report.quality.avgFreshLintScore} / ${report.quality.minFreshLintScore} |`,
    `| 综合得分均分 | ${report.quality.avgFinalScore ?? "-"} |`,
    `| Critic 综合 / 人味 | ${report.quality.avgCriticOverall ?? "-"} / ${report.quality.avgNaturalness ?? "-"} |`,
    `| 叙事清晰度 / 矛盾爽感 | ${report.quality.avgClarity ?? "-"} / ${report.quality.avgEngagement ?? "-"} |`,
    `| Tier-1 / Tier-2 套话 (每万字) | ${p10.tier1Cliches} / ${p10.tier2Cliches} |`,
    `| 微动作癖 / 跨章回声 / 章末复读 (每万字) | ${p10.microTics} / ${p10.crossChapterEchoes} / ${p10.endingMotifEchoes} |`,
    `| 解释墙 / 电报体 / 汇报对白 (每万字) | ${p10.expositionWalls} / ${p10.telegraphicRuns} / ${p10.lectureDialogues} |`,
    `| LineEditor 介入率 / 均增分 | ${Math.round(report.quality.lineEditorAppliedRate * 100)}% / ${report.quality.avgLineEditorLintGain ?? "-"} |`,
    "",
    "## 2. 长程记忆、节奏与成本",
    "",
    `- **角色档案**：共 ${report.consistency.totalCharacters} 人（活跃 ${report.consistency.activeCharacters} / 休眠 ${report.consistency.dormantCharacters} / 退场 ${report.consistency.retiredCharacters}，coreFacts 覆盖 ${Math.round(report.consistency.coreFactsCoverageRate * 100)}%）`,
    `- **伏笔与硬事实**：伏笔 ${report.consistency.foreshadowingResolved}/${report.consistency.foreshadowingTotal} 已回收（${Math.round(report.consistency.foreshadowingResolutionRate * 100)}%）；硬事实 ${report.consistency.canonicalFactsActive} 条（永驻 ${report.consistency.canonicalFactsPinned} 条）`,
    `- **超长篇归档**：卷总结 ${report.consistency.volumeSummariesCount} · 篇章大事纪 ${report.consistency.sagaSummariesCount} · 活世界势力 ${report.consistency.worldLedgerFactions} / 地域 ${report.consistency.worldLedgerRegions}`,
    `- **情绪节奏**：最长连续 buildup = ${report.pacing.maxConsecutiveBuildup} 章；爽点/反转/高潮占比 = ${Math.round(report.pacing.payoffOrReversalRatio * 100)}%`,
    `- **Token 与成本**：总花费 $${report.cost.estimatedCostUsd.toFixed(2)}（$${report.cost.costPerChapterUsd.toFixed(2)}/章，缓存命中率 ${Math.round(report.cost.promptCacheHitRate * 100)}%）`,
    "",
    "## 3. 诊断结论与薄弱章节",
    "",
    ...report.findings.map((f) => `- ${f}`),
  ];

  if (report.weakestChapters.length > 0) {
    lines.push("", "**需优先关注章节：**");
    for (const w of report.weakestChapters) {
      lines.push(`- 第 ${w.chapterNumber} 章《${w.title}》（${w.score} 分）：${w.topIssue}`);
    }
  }

  return lines.join("\n") + "\n";
}

export function formatMultiNovelComparisonMarkdown(reports: NovelEvalReport[]): string {
  const lines: string[] = [
    "# 墨工坊多书横向质量评测对比",
    "",
    "| 书名 (`slug`) | 章数 | 总字数 | Linter均分 | 综合分 | 人味 | 清晰/爽感 | Tier1(/万字) | 微动作(/万字) | 连续buildup | 缓存命中 | 单章成本 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const r of reports) {
    lines.push(
      `| 《${r.title}》(\`${r.slug}\`) | ${r.chaptersEvaluated} | ${r.totalWords.toLocaleString()} | ${r.quality.avgFreshLintScore} | ${r.quality.avgFinalScore ?? "-"} | ${r.quality.avgNaturalness ?? "-"} | ${r.quality.avgClarity ?? "-"}/${r.quality.avgEngagement ?? "-"} | ${r.quality.per10kWords.tier1Cliches} | ${r.quality.per10kWords.microTics} | ${r.pacing.maxConsecutiveBuildup} | ${Math.round(r.cost.promptCacheHitRate * 100)}% | $${r.cost.costPerChapterUsd.toFixed(2)} |`,
    );
  }
  return lines.join("\n") + "\n";
}
