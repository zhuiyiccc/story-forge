import { describe, expect, it } from "vitest";
import {
  createDefaultNovelConfig,
  extractQuantifiedInventoryStem,
  mergeChapterStateDiff,
  type ChapterBeats,
  type CharacterState,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StateExtractionDiff,
} from "../src/index.js";
import { generateInitialProjectBundle } from "../src/agents/architect.js";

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
