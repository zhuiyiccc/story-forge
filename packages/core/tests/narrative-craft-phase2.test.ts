import { describe, expect, it } from "vitest";
import {
  CriticReviewSchema,
  computeCompositeScore,
  countElevationIssues,
  evaluateLineEditorGuard,
  hasElevationTargets,
  resolveEffectiveMaxExpandRatio,
  type ChapterBeats,
  type CharacterState,
  type CriticReview,
  type LLMCallResult,
  type LLMGateway,
  type StyleLintReport,
} from "../src/index.js";
import { polishChapter } from "../src/agents/line-editor.js";

function makeLint(score = 92, wordCount = 2400): StyleLintReport {
  return {
    wordCount,
    score,
    verdict: "CLEAN",
    metrics: {
      tier1Count: 0,
      tier2Count: 0,
      rollingBanHits: 0,
      intraRepeatPhrases: 0,
      crossChapterEchoCount: 0,
      tellingPer1kChars: 0.5,
      expositionWallCount: 0,
      telegraphicRuns: 0,
      lectureDialogueCount: 0,
      avgWordsPerBeat: 600,
      microTicCount: 1,
      endingMotifEchoCount: 0,
    },
    issues: [],
  };
}

describe("Narrative Craft Phase 2: Universal Hook-Pull Critic & Localized Dramatic Elevation", () => {
  it("parses hookPullScore and the 4 elevation engagement issue types while staying backwards compatible", () => {
    const legacy = CriticReviewSchema.parse({
      pass: true,
      overallScore: 86,
      naturalnessScore: 85,
      clarityScore: 88,
      engagementScore: 84,
      beatCoverage: { coveredCount: 4, missingBeats: [] },
    });
    expect(legacy.hookPullScore).toBeUndefined();
    expect(countElevationIssues(legacy)).toBe(0);
    expect(hasElevationTargets(legacy)).toBe(false);

    const enriched = CriticReviewSchema.parse({
      pass: true,
      overallScore: 84,
      naturalnessScore: 82,
      clarityScore: 88,
      engagementScore: 80,
      hookPullScore: 74,
      engagementIssues: [
        {
          paragraphIndex: 0,
          type: "weak_opening_hook",
          fixAdvice: "前两段铺垫偏平，建议直接切入人物当下的紧迫对峙",
        },
        {
          paragraphIndex: 8,
          type: "flat_spotlight",
          fixAdvice: "核心摊牌拍写得过于匆忙，放慢镜头写足对手震动与心理博弈",
        },
        {
          paragraphIndex: 14,
          type: "weak_chapter_hook",
          fixAdvice: "结尾止步于动作交代，建议落在更抓人的信息反差或悬念上",
        },
        {
          paragraphIndex: 5,
          type: "sensory_bloat",
          fixAdvice: "精简无关静态景物",
        },
      ],
      beatCoverage: { coveredCount: 4, missingBeats: [] },
    });

    expect(enriched.hookPullScore).toBe(74);
    expect(countElevationIssues(enriched)).toBe(3);
    expect(hasElevationTargets(enriched)).toBe(true);
  });

  it("incorporates hookPullScore into composite score smoothly and keeps legacy scoring unchanged", () => {
    const lint = makeLint(90);
    const legacyReview: CriticReview = {
      pass: true,
      overallScore: 86,
      naturalnessScore: 84,
      clarityScore: 88,
      engagementScore: 82,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      engagementIssues: [],
      beatCoverage: { coveredCount: 4, missingBeats: [] },
      revisionInstructions: "",
    };
    const legacyComposite = computeCompositeScore(lint, legacyReview);
    expect(legacyComposite).toBe(Math.round(90 * 0.25 + 86 * 0.25 + 84 * 0.15 + 88 * 0.175 + 82 * 0.175));

    const highHookComposite = computeCompositeScore(lint, {
      ...legacyReview,
      hookPullScore: 95,
    });
    const lowHookComposite = computeCompositeScore(lint, {
      ...legacyReview,
      hookPullScore: 55,
    });
    expect(highHookComposite).toBeGreaterThan(lowHookComposite);
    expect(highHookComposite - lowHookComposite).toBeGreaterThanOrEqual(5);
  });

  it("widens LineEditor safe expand ratio to 22% only when elevation targets exist", () => {
    const baseReview: CriticReview = {
      pass: true,
      overallScore: 85,
      naturalnessScore: 84,
      clarityScore: 88,
      engagementScore: 82,
      hookPullScore: 76,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      engagementIssues: [],
      beatCoverage: { coveredCount: 4, missingBeats: [] },
      revisionInstructions: "",
    };

    expect(resolveEffectiveMaxExpandRatio(0.12, baseReview)).toBe(0.12);

    const elevationReview: CriticReview = {
      ...baseReview,
      engagementIssues: [
        {
          paragraphIndex: 6,
          type: "flat_spotlight",
          fixAdvice: "放慢镜头把摊牌张力与情绪冲击写饱满",
        },
      ],
    };
    const widened = resolveEffectiveMaxExpandRatio(0.12, elevationReview);
    expect(widened).toBe(0.22);

    // +18% expansion (2400 -> 2832): blocked under default 12%, allowed under elevation 22%
    const blockedWithoutElevation = evaluateLineEditorGuard({
      beforeLint: makeLint(90, 2400),
      candidateLint: makeLint(90, 2832),
      wordCountBefore: 2400,
      wordCountAfter: 2832,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: resolveEffectiveMaxExpandRatio(0.12, baseReview),
      maxScoreDrop: 8,
    });
    expect(blockedWithoutElevation.allow).toBe(false);

    const allowedWithElevation = evaluateLineEditorGuard({
      beforeLint: makeLint(90, 2400),
      candidateLint: makeLint(90, 2832),
      wordCountBefore: 2400,
      wordCountAfter: 2832,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: widened,
      maxScoreDrop: 8,
    });
    expect(allowedWithElevation.allow).toBe(true);
  });

  it("tags elevation issues distinctly in LineEditor prompt and passes emotionalArc & chapterHook anchors", async () => {
    let capturedPrompt = "";
    const mockGateway: LLMGateway = {
      complete: async (req): Promise<LLMCallResult> => {
        capturedPrompt = req.messages.map((m) => m.content).join("\n\n");
        return {
          content: "林深把怀表扣在桌上，指节发白，抬眼盯着对面人的眼睛。",
          model: "mock-chat",
          promptTokens: 200,
          completionTokens: 40,
          cacheHitTokens: 0,
          cacheMissTokens: 200,
          costUsd: 0.0002,
          latencyMs: 3,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 200,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 40,
        estimatedCostUsd: 0.0002,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const beats: ChapterBeats = {
      chapterNumber: 3,
      volumeNumber: 1,
      title: "灯塔问询",
      povCharacter: "林深",
      openingType: "dialogue",
      endingType: "reveal",
      emotionalBeat: "payoff",
      emotionalArc: "压抑防备 → 当面戳破谎言的锋利 → 骤见旧物的震动",
      chapterHook: "对方摊开手掌，露出一枚只可能来自林深故乡的铜扣",
      conflictPattern: "正面摊牌",
      featuredCharacters: ["char_lin"],
      forbiddenClosingMotifs: [],
      beats: [
        {
          order: 1,
          weight: "spotlight",
          sceneLocation: "灯塔值班室",
          characters: ["林深"],
          action: "拆穿来客伪造的航海记录",
          delta: "迫使对方亮出真实来历",
        },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2200, 3200],
    };

    const characters: CharacterState[] = [
      {
        id: "char_lin",
        name: "林深",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "灯塔值班室",
        personalityCore: "外冷内韧",
        speechStyle: "简短带锋芒",
        voiceSamples: ["“记录上的潮汐时辰错了半个钟头。”"],
        currentGoal: "查出失踪船员下落",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 2,
      },
    ];

    const criticReview: CriticReview = {
      pass: true,
      overallScore: 83,
      naturalnessScore: 84,
      clarityScore: 88,
      engagementScore: 81,
      hookPullScore: 73,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      engagementIssues: [
        {
          paragraphIndex: 0,
          type: "missing_emotional_pulse",
          quote: "林深看了一眼记录，指出了错误。",
          fixAdvice: "补足林深识破谎言时的隐忍怒意与对手瞬间僵住的微反应",
        },
      ],
      beatCoverage: { coveredCount: 1, missingBeats: [] },
      revisionInstructions: "",
    };

    await polishChapter({
      gateway: mockGateway,
      beats,
      characters,
      draftBody: "林深看了一眼记录，指出了错误。",
      lintReport: makeLint(90, 2200),
      criticReview,
      rollingBanlist: [],
    });

    expect(capturedPrompt).toContain("[追读升华/missing_emotional_pulse]");
    expect(capturedPrompt).toContain("切勿简单删字敷衍");
    expect(capturedPrompt).toContain("本章情绪流向参考：压抑防备");
    expect(capturedPrompt).toContain("章末钩子落点参考：对方摊开手掌");
  });
});
