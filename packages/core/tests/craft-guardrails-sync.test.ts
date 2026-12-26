import { describe, expect, it } from "vitest";
import {
  buildOutlinerGateSchema,
  buildSketchAndMilestoneGuard,
  createDefaultNovelConfig,
  detectTitleBeatsNumericConflict,
  extractQuantifiedInventoryStem,
  generateChapterBeats,
  mergeChapterStateDiff,
  shouldRunPolishLintCleanup,
  type BookOutline,
  type ChapterBeats,
  type CharacterState,
  type CriticReview,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StateExtractionDiff,
  type StyleLintReport,
  type TimelineState,
  type VolumeOutline,
} from "../src/index.js";
import { polishChapter } from "../src/agents/line-editor.js";
import { generateInitialProjectBundle } from "../src/agents/architect.js";

function makeLintReport(
  score: number,
  issues: StyleLintReport["issues"] = [],
  verdict: StyleLintReport["verdict"] = score >= 95 ? "CLEAN" : "NEEDS_POLISH",
): StyleLintReport {
  return {
    wordCount: 2600,
    score,
    verdict,
    metrics: {
      tier1Count: 0,
      tier2Count: 0,
      rollingBanHits: issues.filter((i) => i.code === "rolling_ban_hit").length,
      intraRepeatPhrases: issues.filter((i) => i.code === "intra_ngram_repeat").length,
      crossChapterEchoCount: 0,
      tellingPer1kChars: 0,
      expositionWallCount: 0,
      telegraphicRuns: 0,
      lectureDialogueCount: 0,
      avgWordsPerBeat: 520,
      microTicCount: 2,
      endingMotifEchoCount: 0,
      sensoryWallCount: 0,
      ledgerMismatchCount: 0,
    },
    issues,
  };
}

function makeBaseBeats(overrides: Partial<ChapterBeats> = {}): ChapterBeats {
  return {
    chapterNumber: 1,
    volumeNumber: 1,
    title: "死过一次才知道",
    povCharacter: "陆沉",
    openingType: "action",
    endingType: "freeze_action",
    emotionalBeat: "buildup",
    resolutionType: "intellect_breakthrough",
    conflictPattern: "绝境求生",
    openingBridge: "从断掉的套索切入荒原异兽袭击",
    coreConflict: "陆沉追入禁地救妹妹却被荒原异兽逼入绝境",
    protagonistGoal: "摸清异兽扑击前摇并钻入石缝保命",
    midChapterTurn: "第一次死亡后触发回溯，发现手臂多了一道暗红烙印",
    payoffPoint: "记住蓄力前摇险险钻进石缝活下来",
    chapterHook: "石缝外异兽刨宽石缝，陆沉盯着它左肋旧疤思索要不要再死一次",
    forbiddenClosingMotifs: [],
    featuredCharacters: ["char_luchen", "char_luzhao"],
    retiredAntagonistIds: [],
    beats: [
      {
        order: 1,
        weight: "brief",
        sceneLocation: "荒原边缘",
        characters: ["陆沉", "陆昭"],
        action: "陆沉发现套索被咬断，荒原异兽叼走陆昭冲入禁地",
        obstacle: "异兽速度远超常人",
        turn: "陆沉跨过半天脚程红线追进乱石坡",
        subtext: "绝不能丢下妹妹",
        delta: "两人被逼入禁地乱石坡，退路彻底断绝",
      },
      {
        order: 2,
        weight: "spotlight",
        sceneLocation: "禁地乱石坡",
        characters: ["陆沉", "陆昭"],
        action: "陆沉被拍碎胸口后回溯，再死一次摸清异兽左前爪蓄力前摇后钻进石缝，手臂留下两道暗红烙印",
        obstacle: "异兽连环扑击且堵死石缝口",
        turn: "两次死亡换来半息空隙挤进窄缝",
        subtext: "死亡回溯真实有效但代价未知",
        delta: "陆沉手臂增至两道烙印，被困石缝暂时保命",
      },
    ],
    contextGrounding: ["向读者说明落星镇半天脚程的禁地规矩"],
    doNotRecap: [],
    secretsDoNotRevealYet: ["归墟牢笼真相"],
    foreshadowingToPlant: ["轮回烙印增多会引来什么"],
    foreshadowingToAdvanceOrResolve: [],
    targetWordRange: [2000, 3400],
    ...overrides,
  };
}

describe("Outliner bake-off milestone embargo & title-count gate", () => {
  const volumeOutline: VolumeOutline = {
    volumeNumber: 1,
    title: "落星镇篇",
    mainConflict: "抢先在石枭之前取得陨星谷完整符文并控制烙印数量",
    milestones: [
      { targetChapter: 3, event: "拼合碎铁得到陨星谷地图", mustResolveForeshadowing: [] },
      { targetChapter: 10, event: "硬闯黑风峡到达谷口", mustResolveForeshadowing: [] },
      { targetChapter: 15, event: "烙印暴增至十道引来第一只轮回猎手", mustResolveForeshadowing: [] },
    ],
    chapterSketches: [
      {
        chapterNumber: 1,
        workingTitle: "死过一次才知道",
        summary: "异兽叼走妹妹，陆沉追入禁地连死两次后记住前摇钻进石缝，手臂留下两道烙印。",
        conflictPattern: "绝境求生",
      },
      {
        chapterNumber: 2,
        workingTitle: "三道烙印与一块碎铁",
        summary: "陆沉借老槐猎叉反杀异兽救出妹妹，从异兽腹中剖出碎铁片，烙印涨到三道。",
        conflictPattern: "智取反杀",
      },
    ],
  };

  it("buildSketchAndMilestoneGuard preserves current sketch deliverables and embargoes future milestones", () => {
    const guardCh1 = buildSketchAndMilestoneGuard(volumeOutline, 1);
    expect(guardCh1).toContain("本章卷纲核心战果底线");
    expect(guardCh1).toContain("死过一次才知道");
    expect(guardCh1).toContain("后续里程碑首秀禁越界");
    expect(guardCh1).toContain("第 3 章里程碑");
    expect(guardCh1).toContain("第 15 章里程碑");
    expect(guardCh1).toContain("轮回猎手");

    // At ch2, milestone ch3 is chapterNumber + 1 so it is unlocked, while ch10 and ch15 remain embargoed
    const guardCh2 = buildSketchAndMilestoneGuard(volumeOutline, 2);
    expect(guardCh2).not.toContain("第 3 章里程碑");
    expect(guardCh2).toContain("第 10 章里程碑");
    expect(guardCh2).toContain("第 15 章里程碑");
  });

  it("detectTitleBeatsNumericConflict rejects mismatched count titles and allows aligned or poetic titles", () => {
    const mismatchBeats = makeBaseBeats({
      title: "三道烙印",
      beats: [
        {
          order: 1,
          sceneLocation: "禁地石缝",
          characters: ["陆沉"],
          action: "陆沉连死两次后低头查看手臂，发现手臂上只有一道深黑烙印",
          delta: "手臂浮现一道烙印，石缝外危机逼近",
        },
      ],
    });
    const conflict = detectTitleBeatsNumericConflict(mismatchBeats);
    expect(conflict).not.toBeNull();
    expect(conflict).toContain("三道烙印");
    expect(conflict).toContain("1道烙印");

    const gateSchema = buildOutlinerGateSchema({
      cooldownLockedResolutionTypes: [],
      characters: [],
      ledgerResources: [],
      hasDirectorOverride: false,
    });
    const parsedMismatch = gateSchema.safeParse(mismatchBeats);
    expect(parsedMismatch.success).toBe(false);

    // Aligned title passes
    const alignedBeats = makeBaseBeats({
      title: "两道烙印",
    });
    expect(detectTitleBeatsNumericConflict(alignedBeats)).toBeNull();
    expect(gateSchema.safeParse(alignedBeats).success).toBe(true);

    // Non-quantified / poetic titles pass with zero false positives
    for (const safeTitle of ["七死一生", "三倍工钱与一个词", "死过一次才知道", "铁壁合围"]) {
      expect(detectTitleBeatsNumericConflict(makeBaseBeats({ title: safeTitle }))).toBeNull();
    }
  });

  it("generateChapterBeats injects sketch & future milestone guard into both bake-off and main prompts", async () => {
    const capturedPrompts: string[] = [];
    let callIdx = 0;
    const mockGateway: LLMGateway = {
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        if (req.label?.startsWith("outline-check:")) {
          return {
            content: '{"conflicts":[]}',
            model: "mock",
            promptTokens: 0,
            cacheHitTokens: 0,
            completionTokens: 0,
            estimatedCostUsd: 0,
            durationMs: 0,
          };
        }
        callIdx += 1;
        const userText = req.messages.map((m) => m.content).join("\n");
        capturedPrompts.push(userText);
        if (callIdx === 1) {
          return {
            content: JSON.stringify({
              options: [
                {
                  angleName: "稳健脱险",
                  coreHook: "试错活命",
                  spotlightIdea: "两次回溯钻入石缝",
                  emotionalShift: "惊慌→狠绝",
                  endingHookIdea: "石缝被刨宽一指",
                  strengthsAndRisks: "紧贴卷纲",
                },
                {
                  angleName: "反杀试探",
                  coreHook: "盯清旧疤弱点",
                  spotlightIdea: "死里看清左肋旧疤",
                  emotionalShift: "被动→主动算计",
                  endingHookIdea: "再死一次值不值",
                  strengthsAndRisks: "节奏更紧",
                },
              ],
              selectedIndex: 1,
              selectionReason: "不透支后期大敌且张力更强",
            }),
            usage: { promptTokens: 100, completionTokens: 50, cacheHitTokens: 0, cacheMissTokens: 100 },
            latencyMs: 5,
            model: "mock",
            provider: "deepseek",
          };
        }
        return {
          content: JSON.stringify(makeBaseBeats()),
          usage: { promptTokens: 100, completionTokens: 50, cacheHitTokens: 0, cacheMissTokens: 100 },
          latencyMs: 5,
          model: "mock",
          provider: "deepseek",
        };
      },
      getUsage: () => ({
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      }),
      setEventListener: () => {},
    };

    const config = createDefaultNovelConfig({
      slug: "test-guard",
      title: "归途尽头",
      genre: "东方仙侠",
      premise: "死后回溯找回家之路",
    });
    const bookOutline: BookOutline = {
      premise: "测试",
      theme: "测试",
      protagonistArc: "成长",
      endingAnchor: "回家",
      volumes: [
        {
          volumeNumber: 1,
          title: "落星镇篇",
          chapterRange: [1, 25],
          goal: "拿第一枚符文",
          climax: "轮回猎手首秀",
          keyTurningPoint: "九印归墟",
        },
      ],
    };
    const timeline: TimelineState = {
      currentDay: 1,
      timeOfDay: "日暮",
      seasonOrDate: "初秋",
      recentEvents: [],
    };
    const chars: CharacterState[] = [
      {
        id: "char_luchen",
        name: "陆沉",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "落星镇",
        personalityCore: "冷静",
        speechStyle: "简短",
        voiceSamples: ["换条路。"],
        currentGoal: "回家",
        inventory: ["猎叉"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 0,
      },
    ];

    await generateChapterBeats({
      gateway: mockGateway,
      config,
      worldBible: "世界观",
      styleGuide: "文风",
      bookOutline,
      volumeOutline,
      volumeSummaries: [],
      chapterNumber: 1,
      timeline,
      characters: chars,
      foreshadowing: [],
      recentSummaries: [],
    });

    expect(capturedPrompts).toHaveLength(2);
    // Both bake-off prompt (call 1) and formal L3 prompt (call 2) carry the guard
    expect(capturedPrompts[0]).toContain("后续里程碑首秀禁越界");
    expect(capturedPrompts[0]).toContain("本章卷纲核心战果底线");
    expect(capturedPrompts[1]).toContain("后续里程碑首秀禁越界");
    expect(capturedPrompts[1]).toContain("不提前透支后续里程碑大敌");
  });
});

describe("LineEditor anti-substitution trap & smart polish cleanup trigger", () => {
  it("shouldRunPolishLintCleanup catches residual multi-repeat chapters and newly introduced repeats", () => {
    // Case 1: Draft score 66 -> Polish 85, still left 3 intra-chapter repeats (like guitu-v0141 Ch.3)
    const beforeCh3 = makeLintReport(66, [
      {
        code: "intra_ngram_repeat",
        severity: "warn",
        channel: "narration",
        snippet: "瘦高修士",
        detail: "重复 7 次",
      },
    ]);
    const afterCh3 = makeLintReport(85, [
      {
        code: "intra_ngram_repeat",
        severity: "warn",
        channel: "narration",
        snippet: "瘦高个儿",
        detail: "重复 5 次",
      },
      {
        code: "intra_ngram_repeat",
        severity: "warn",
        channel: "narration",
        snippet: "两块碎片",
        detail: "重复 3 次",
      },
    ]);
    expect(shouldRunPolishLintCleanup(beforeCh3, afterCh3)).toBe(true);

    // Case 2: Draft score 90 -> Polish 90, introduced brand-new repeat snippets (like guitu-v0141 Ch.4)
    const beforeCh4 = makeLintReport(90, [
      {
        code: "intra_ngram_repeat",
        severity: "warn",
        channel: "narration",
        snippet: "那个高瘦修士",
        detail: "重复 3 次",
      },
    ]);
    const afterCh4 = makeLintReport(90, [
      {
        code: "intra_ngram_repeat",
        severity: "warn",
        channel: "narration",
        snippet: "把包袱往",
        detail: "重复 3 次",
      },
    ]);
    expect(shouldRunPolishLintCleanup(beforeCh4, afterCh4)).toBe(true);

    // Case 3: Clean polish (score 95 with 1 remaining minor repeat) does NOT waste an extra pass
    const afterClean = makeLintReport(
      95,
      [
        {
          code: "intra_ngram_repeat",
          severity: "warn",
          channel: "narration",
          snippet: "异兽的爪子",
          detail: "重复 3 次",
        },
      ],
      "NEEDS_POLISH",
    );
    expect(shouldRunPolishLintCleanup(beforeCh4, afterClean)).toBe(false);
  });

  it("polishChapter injects anti-single-substitution warning when intra_ngram_repeat is present", async () => {
    let capturedUserPrompt = "";
    const mockGateway: LLMGateway = {
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        capturedUserPrompt = req.messages.find((m) => m.role === "user")?.content ?? "";
        return {
          content: "精修后的正文内容。",
          usage: { promptTokens: 50, completionTokens: 20, cacheHitTokens: 0, cacheMissTokens: 50 },
          latencyMs: 5,
          model: "mock",
          provider: "deepseek",
        };
      },
      getUsage: () => ({
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      }),
      setEventListener: () => {},
    };

    const review: CriticReview = {
      pass: true,
      overallScore: 86,
      naturalnessScore: 85,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      engagementIssues: [],
      beatCoverage: { coveredCount: 2, missingBeats: [] },
      revisionInstructions: "",
    };

    await polishChapter({
      gateway: mockGateway,
      beats: makeBaseBeats(),
      characters: [],
      draftBody: "一段测试正文。",
      lintReport: makeLintReport(85, [
        {
          code: "intra_ngram_repeat",
          severity: "warn",
          channel: "narration",
          snippet: "瘦高修士",
          detail: "重复 7 次",
        },
      ]),
      criticReview: review,
      rollingBanlist: [],
    });

    expect(capturedUserPrompt).toContain("去复读操作警告");
    expect(capturedUserPrompt).toContain("严禁把原词全量替换成另一个单一短语");
  });
});

describe("Quantified inventory sync & Architect pre-Ch.1 character hygiene", () => {
  it("extractQuantifiedInventoryStem parses counted stacks while ignoring ordinal identifiers", () => {
    expect(extractQuantifiedInventoryStem("三道轮回烙印（手臂）")).toEqual({
      rawNum: "三",
      count: 3,
      unit: "道",
      stem: "轮回烙印",
    });
    expect(extractQuantifiedInventoryStem("5块碎铁片")).toEqual({
      rawNum: "5",
      count: 5,
      unit: "块",
      stem: "碎铁片",
    });
    expect(extractQuantifiedInventoryStem("1号钥匙")).toBeNull();
    expect(extractQuantifiedInventoryStem("第一层令牌")).toBeNull();
  });

  it("mergeChapterStateDiff replaces stale quantified inventory on inventoryAdd, canonicalFactsAdd, and ledgerUpdates", () => {
    const baseChar: CharacterState = {
      id: "char_luchen",
      name: "陆沉",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "落星镇",
      personalityCore: "冷静",
      speechStyle: "短句",
      voiceSamples: ["走。"],
      currentGoal: "回家",
      inventory: ["猎叉", "三道轮回烙印（手臂）", "1号仓库钥匙"],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 1,
    };

    const baseDiff: StateExtractionDiff = {
      chapterSummary: {
        summary: "陆沉脱险回到落星镇，左臂烙印增至四道。",
        keyEvents: ["烙印增至四道"],
        unresolvedThreads: [],
      },
      characterUpdates: [
        {
          id: "char_luchen",
          inventoryAdd: ["四道轮回烙印（左臂）", "2号仓库钥匙"],
          inventoryRemove: [],
          knownFactsAdd: [],
          relationshipUpdates: {},
        },
      ],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      canonicalFactsAdd: [],
      canonicalFactsSupersede: [],
      timelineAdvance: { daysElapsed: 0, newTimeOfDay: "夜晚" },
    };

    // 1. Direct inventoryAdd replaces stale "三道轮回烙印（手臂）" while keeping both "1号仓库钥匙" & "2号仓库钥匙"
    const res1 = mergeChapterStateDiff({
      chapterNumber: 2,
      volumeNumber: 1,
      wordCount: 2700,
      beats: makeBaseBeats({ chapterNumber: 2 }),
      diff: baseDiff,
      characters: [baseChar],
      foreshadowing: [],
      canonicalFacts: [],
      timeline: { currentDay: 1, timeOfDay: "日暮", seasonOrDate: "初秋", recentEvents: [] },
    });
    const inv1 = res1.characters[0]!.inventory;
    expect(inv1).toContain("四道轮回烙印（左臂）");
    expect(inv1).not.toContain("三道轮回烙印（手臂）");
    expect(inv1).toContain("1号仓库钥匙");
    expect(inv1).toContain("2号仓库钥匙");

    // 2. When Archivist forgets inventoryAdd/inventoryRemove but records canonicalFact ("增至四道"), inventory auto-syncs
    const res2 = mergeChapterStateDiff({
      chapterNumber: 2,
      volumeNumber: 1,
      wordCount: 2700,
      beats: makeBaseBeats({ chapterNumber: 2 }),
      diff: {
        ...baseDiff,
        characterUpdates: [],
        canonicalFactsAdd: [
          {
            category: "number",
            fact: "陆沉左臂轮回烙印从一道增至四道",
            pinned: false,
            entities: ["陆沉"],
          },
        ],
      },
      characters: [baseChar],
      foreshadowing: [],
      canonicalFacts: [
        {
          id: "cf_001",
          category: "number",
          fact: "陆沉左臂轮回烙印现为一道",
          sourceChapter: 1,
          status: "active",
        },
      ],
      timeline: { currentDay: 1, timeOfDay: "日暮", seasonOrDate: "初秋", recentEvents: [] },
    });
    expect(res2.characters[0]!.inventory).toContain("四道轮回烙印（手臂）");
    expect(res2.characters[0]!.inventory).not.toContain("三道轮回烙印（手臂）");
    // Older canonical fact for same metric slot ("陆沉左臂轮回烙印") was superseded
    expect(res2.canonicalFacts.find((f) => f.id === "cf_001")?.status).toBe("superseded");

    // 3. When Numeric Ledger updates "轮回烙印" to 5 道, inventory auto-syncs to "五道轮回烙印（手臂）"
    const res3 = mergeChapterStateDiff({
      chapterNumber: 10,
      volumeNumber: 1,
      wordCount: 2700,
      beats: makeBaseBeats({ chapterNumber: 10 }),
      diff: {
        ...baseDiff,
        characterUpdates: [],
        ledgerUpdates: [
          {
            key: "reincarnation_marks",
            label: "轮回烙印",
            owner: "陆沉",
            unit: "道",
            currentDelta: 2,
            reason: "黑风峡回溯两次",
          },
        ],
      },
      characters: [baseChar],
      foreshadowing: [],
      canonicalFacts: [],
      worldLedger: {
        factions: [],
        regions: [],
        resources: [
          {
            key: "reincarnation_marks",
            label: "轮回烙印",
            owner: "陆沉",
            unit: "道",
            current: 3,
            occupied: 0,
            lastUpdatedChapter: 2,
          },
        ],
        readerPromises: [],
      },
      timeline: { currentDay: 3, timeOfDay: "黄昏", seasonOrDate: "初秋", recentEvents: [] },
    });
    expect(res3.characters[0]!.inventory).toContain("五道轮回烙印（手臂）");
    expect(res3.characters[0]!.inventory).not.toContain("三道轮回烙印（手臂）");
  });

  it("generateInitialProjectBundle clamps all initialCharacters lastAppearedChapter to 0 and warns against Ch.1-3 spoilers", async () => {
    let capturedPrompt = "";
    const mockGateway: LLMGateway = {
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        capturedPrompt = req.messages.map((m) => m.content).join("\n");
        return {
          content: JSON.stringify({
            worldMarkdown: "九霄大陆是一个残缺的洪荒碎片世界，落星镇外是无尽荒原与上古遗迹。".repeat(12),
            styleGuideMarkdown: "第三人称限知视角，短句有力，动作与对话扎实推进，禁止空泛抒情。".repeat(10),
            bookOutline: {
              premise: "死后回溯找回家之路",
              theme: "执念与选择",
              protagonistArc: "猎户成长为破局者",
              endingAnchor: "打开归墟之门",
              volumes: [
                {
                  volumeNumber: 1,
                  title: "落星镇篇",
                  chapterRange: [1, 10],
                  goal: "夺得第一枚符文",
                  climax: "遗迹脱险",
                  keyTurningPoint: "发现九印归墟",
                },
              ],
            },
            firstVolumeOutline: {
              volumeNumber: 1,
              title: "落星镇篇",
              mainConflict: "与石枭争夺陨星谷遗迹",
              milestones: [{ targetChapter: 5, event: "拿到地图", mustResolveForeshadowing: [] }],
              chapterSketches: [
                {
                  chapterNumber: 1,
                  workingTitle: "荒原套索",
                  summary: "收套索遇异兽",
                  conflictPattern: "求生",
                },
              ],
            },
            initialCharacters: [
              {
                id: "char_luchen",
                name: "陆沉",
                gender: "male",
                aliases: [],
                role: "protagonist",
                status: "alive",
                location: "落星镇",
                personalityCore: "务实冷静",
                speechStyle: "话少直给",
                voiceSamples: ["换条路。", "试过了。"],
                currentGoal: "活着养活妹妹",
                inventory: ["猎叉", "绳索"],
                knownFacts: ["落星镇外荒原深处不能过半天脚程"],
                relationships: {},
                lastAppearedChapter: 2,
              },
              {
                id: "char_luzhao",
                name: "陆昭",
                gender: "female",
                aliases: [],
                role: "supporting",
                status: "alive",
                location: "落星镇",
                personalityCore: "倔强护短",
                speechStyle: "语速快带刺",
                voiceSamples: ["别一个人扛。", "我跟你去。"],
                currentGoal: "盯住哥哥别冒险",
                inventory: ["小猎刀"],
                knownFacts: ["荒原边缘最近很反常"],
                relationships: { char_luchen: "亲哥哥" },
                lastAppearedChapter: 1,
              },
            ],
            initialTimeline: { currentDay: 1, timeOfDay: "日暮", seasonOrDate: "初秋" },
            whitelistEntities: ["落星镇", "九霄大陆"],
          }),
          usage: { promptTokens: 100, completionTokens: 100, cacheHitTokens: 0, cacheMissTokens: 100 },
          latencyMs: 5,
          model: "mock",
          provider: "deepseek",
        };
      },
      getUsage: () => ({
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      }),
      setEventListener: () => {},
    };

    const config = createDefaultNovelConfig({
      slug: "hygiene-test",
      title: "归途尽头",
      genre: "东方仙侠",
      premise: "死后回溯找回家之路",
      targetTotalChapters: 10,
      chaptersPerVolume: 10,
    });

    const { bundle } = await generateInitialProjectBundle(mockGateway, config);
    expect(capturedPrompt).toContain("严禁把第 1–3 章才会发生的事件或获得的道具提前写进初始设定卡");
    expect(bundle.initialCharacters[0]!.lastAppearedChapter).toBe(0);
    expect(bundle.initialCharacters[1]!.lastAppearedChapter).toBe(0);
  });
});
