import { describe, expect, it } from "vitest";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  checkChapterConsistency,
  createDefaultNovelConfig,
  formatDynamicChapterContext,
  formatFeaturedCharacters,
  formatWorldLedgerForPrompt,
  generateChapterBeats,
  measureRoleContextBudget,
  selectRelevantCanonicalFacts,
  selectRelevantForeshadowing,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type SagaSummary,
  type StyleLintReport,
  type TimelineState,
  type VolumeOutline,
  type WorldLedger,
} from "../src/index.js";
import { reviewChapter } from "../src/agents/critic.js";
import { draftChapter } from "../src/agents/writer.js";

function makeLongSerialFixtures() {
  const volumes: BookOutline["volumes"] = Array.from({ length: 40 }, (_, i) => ({
    volumeNumber: i + 1,
    title: `第${i + 1}卷风云`,
    chapterRange: [i * 25 + 1, (i + 1) * 25] as [number, number],
    goal: `完成第${i + 1}卷核心势力角逐与疆域扩张，破解遗迹线索并推进主线目标`,
    climax: `第${i + 1}卷终极决战`,
    keyTurningPoint: `第${i + 1}卷格局反转`,
  }));

  const bookOutline: BookOutline = {
    premise: "穿越猎户死后回溯寻找回家之路",
    theme: "执念与代价",
    protagonistArc: "从普通猎户到破局者",
    endingAnchor: "在归墟核心封印灭世者碎片",
    volumes,
  };

  const chapterSketches: VolumeOutline["chapterSketches"] = Array.from({ length: 25 }, (_, i) => ({
    chapterNumber: i + 1,
    workingTitle: `第${i + 1}章标题`,
    summary: `第${i + 1}章剧情简纲：陆沉与石枭围绕第${i + 1}处线索展开博弈与探索。`.repeat(3),
    conflictPattern: "博弈试探",
  }));

  const volumeOutline: VolumeOutline = {
    volumeNumber: 1,
    title: "落星镇篇",
    mainConflict: "抢在石枭之前找到陨星谷完整符文并控制烙印数量",
    milestones: [
      { targetChapter: 3, event: "拼合碎铁得到陨星谷地图", mustResolveForeshadowing: [] },
      { targetChapter: 15, event: "轮回猎手首次现身遗迹二层", mustResolveForeshadowing: [] },
      { targetChapter: 25, event: "携第一枚完整符文撤离落星镇", mustResolveForeshadowing: [] },
    ],
    chapterSketches,
  };

  const sagaSummaries: SagaSummary[] = Array.from({ length: 10 }, (_, i) => ({
    sagaNumber: i + 1,
    title: `第${i + 1}大篇章`,
    volumeRange: [i * 4 + 1, (i + 1) * 4] as [number, number],
    chapterRange: [i * 100 + 1, (i + 1) * 100] as [number, number],
    summary: `第${i + 1}大篇章总结内容，记录跨卷大战、势力兴衰与主角成长脉络。`.repeat(8),
    permanentWorldChanges: [`第${i + 1}域格局剧变`, `第${i + 1}宗门覆灭`],
    keyCharacterArcs: [`核心人物第${i + 1}阶段蜕变`],
  }));

  const characters: CharacterState[] = Array.from({ length: 12 }, (_, i) => ({
    id: i === 0 ? "char_luchen" : `char_${i}`,
    name: i === 0 ? "陆沉" : i === 1 ? "石枭" : i === 2 ? "苏青梧" : `配角甲${i}`,
    gender: i === 2 ? "female" : "male",
    aliases: i === 2 ? ["青梧姑娘"] : [],
    role: i === 0 ? "protagonist" : i === 1 ? "antagonist" : i <= 3 ? "major" : "supporting",
    status: "alive",
    location: i <= 2 ? "陨星谷" : "落星镇",
    personalityCore: `角色${i}性格核心特征`,
    speechStyle: `角色${i}独特说话声线`,
    voiceSamples: [`“这是角色${i}的示范台词一。”`, `“这是角色${i}的示范台词二。”`],
    currentGoal: `角色${i}当前行动目标`,
    inventory: Array.from({ length: 16 }, (__, k) => `物品${i}_${k}`),
    coreFacts: [`角色${i}恒定身份铁律`],
    knownFacts: Array.from({ length: 14 }, (__, k) => `角色${i}已知旧事动态第${k + 1}条`),
    relationships: { char_luchen: "关键关系" },
    lastAppearedChapter: 12,
  }));

  const worldLedger: WorldLedger = {
    currentStage: "陨星谷争夺战",
    protagonistTier: "荒原老手",
    factions: Array.from({ length: 20 }, (_, i) => ({
      id: `fac_${i}`,
      name: i === 0 ? "鼎天阁" : `势力${i}`,
      stance: i % 2 === 0 ? "hostile" : "neutral",
      territory: `地域${i}`,
      powerLevel: "中阶",
      notes: `势力${i}动向说明`,
      lastUpdatedVolume: 1,
    })),
    regions: Array.from({ length: 15 }, (_, i) => ({
      id: `reg_${i}`,
      name: i === 0 ? "陨星谷" : `地域${i}`,
      controller: "无主",
      status: "紧张",
      notes: "禁地",
    })),
    resources: Array.from({ length: 30 }, (_, i) => ({
      key: `res_${i}`,
      label: i === 0 ? "轮回烙印" : `资源项${i}`,
      owner: i === 0 ? "陆沉" : `他人${i}`,
      unit: "道",
      current: i + 1,
      occupied: 0,
      lastUpdatedChapter: i === 0 ? 12 : Math.max(1, i % 5),
    })),
    readerPromises: [],
    updatedAtVolume: 1,
  };

  const canonicalFacts: CanonicalFact[] = Array.from({ length: 120 }, (_, i) => ({
    id: `cf_${String(i + 1).padStart(3, "0")}`,
    category: i % 3 === 0 ? "rule" : "number",
    fact:
      i === 5
        ? "青梧姑娘当年在落星镇外欠陆沉一条人命"
        : `第${i + 1}条普通历史记录与背景设定说明`,
    sourceChapter: i + 1,
    status: "active",
    pinned: i < 3,
    entities: i === 5 ? ["苏青梧", "青梧姑娘", "陆沉"] : [`路人${i}`],
  }));

  const foreshadowing: ForeshadowingItem[] = Array.from({ length: 40 }, (_, i) => ({
    id: `fs_${String(i + 1).padStart(3, "0")}`,
    plantedChapter: i + 1,
    summary:
      i === 3
        ? "青梧姑娘师门残卷记载的铁之牢秘密"
        : `第${i + 1}条远期悬念线索`,
    clues: Array.from({ length: 10 }, (__, k) => `旧线索第${k + 1}条`),
    status: "open",
    targetResolveVolume: i === 3 ? 4 : 6,
  }));

  const recentSummaries: ChapterSummary[] = Array.from({ length: 6 }, (_, i) => ({
    chapterNumber: 7 + i,
    volumeNumber: 1,
    title: `第${7 + i}章`,
    wordCount: 2700,
    openingType: "action",
    endingType: "reveal",
    conflictPattern: "交锋",
    summary: `第${7 + i}章摘要内容，推进了主线探索与反派博弈。`,
    keyEvents: ["事件"],
    unresolvedThreads: ["悬念"],
    endingState: `第${7 + i}章结尾现场锚点描述`,
  }));

  const beats: ChapterBeats = {
    chapterNumber: 12,
    volumeNumber: 1,
    title: "石门反制",
    povCharacter: "陆沉",
    openingType: "action",
    endingType: "reversal",
    emotionalBeat: "payoff",
    conflictPattern: "借刀破局",
    openingBridge: "紧接上章石门对峙",
    coreConflict: "陆沉借石门机关反制石枭人马",
    protagonistGoal: "打开石门并脱身",
    midChapterTurn: "诱敌触发机关",
    payoffPoint: "放倒追兵抢先入内",
    chapterHook: "苏青梧的脚步声在黑暗廊道响起",
    featuredCharacters: ["char_luchen", "char_1", "char_2"],
    forbiddenClosingMotifs: [],
    beats: [
      {
        order: 1,
        weight: "spotlight",
        sceneLocation: "陨星谷",
        characters: ["陆沉", "石枭"],
        action: "陆沉故意指错凹槽诱敌触发机关",
        delta: "石枭损失人手，陆沉冲入石门",
      },
      {
        order: 2,
        weight: "normal",
        sceneLocation: "石门后廊道",
        characters: ["陆沉", "苏青梧"],
        action: "陆沉在黑暗廊道中听见身后追来的脚步声",
        delta: "确认苏青梧也趁乱潜入遗迹第一层",
      },
    ],
    contextGrounding: ["讲清石门机关与铜盘感应规则"],
    doNotRecap: [],
    secretsDoNotRevealYet: [],
    foreshadowingToPlant: [],
    foreshadowingToAdvanceOrResolve: [],
    targetWordRange: [2000, 3400],
  };

  const timeline: TimelineState = {
    currentDay: 5,
    timeOfDay: "黄昏",
    seasonOrDate: "初秋",
    recentEvents: [],
  };

  return {
    bookOutline,
    volumeOutline,
    sagaSummaries,
    characters,
    worldLedger,
    canonicalFacts,
    foreshadowing,
    recentSummaries,
    beats,
    timeline,
  };
}

describe("Writing-first context purification & ultra-long serial O(1) caps", () => {
  it("caps 40-volume book outlines, 10 sagas, and 30 resources to O(1) while staying within role token budgets", () => {
    const fx = makeLongSerialFixtures();

    const staticPrefix = buildStaticSystemPrefix({
      roleInstruction: "Writer role instructions",
      worldBible: "九霄大陆世界观设定。".repeat(40),
      styleGuide: "第三人称限知视角文风规范。".repeat(30),
      bookOutline: fx.bookOutline,
    });
    // Volumes 1..30 folded into 1 compact line; latest 6 volumes kept in full
    expect(staticPrefix).toContain("早期已归档卷（第1-30卷）");
    expect(staticPrefix).toContain("第40卷《第40卷风云》");

    const volMsg = buildVolumeContextMessage({
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      sagaSummaries: fx.sagaSummaries,
      focusChapterNumber: 12,
      sketchWindowBefore: 1,
      sketchWindowAfter: 3,
      keepAllMilestones: true,
    });
    // Older 7 sagas folded to compact index; latest 3 sagas in full
    expect(volMsg).toContain("远古篇章极简索引");
    expect(volMsg).toContain("第10篇《第10大篇章》");
    // Outliner keeps all milestones (ch3, ch15, ch25) but only sketches 11..15
    expect(volMsg).toContain("约第25章");
    expect(volMsg).toContain("第11章《第11章标题》");
    expect(volMsg).toContain("第15章《第15章标题》");
    expect(volMsg).not.toContain("第1章《第1章标题》");
    expect(volMsg).not.toContain("第22章《第22章标题》");

    // WorldLedger resource cap prioritizes focused character resources
    const ledgerPrompt = formatWorldLedgerForPrompt(fx.worldLedger, {
      includeResources: true,
      maxResources: 5,
      focusNames: ["陆沉"],
    });
    expect(ledgerPrompt).toContain("轮回烙印");
    const ledgerNoRes = formatWorldLedgerForPrompt(fx.worldLedger, { includeResources: false });
    expect(ledgerNoRes).not.toContain("当前已确立的关键资源状态");

    // Role budget diagnostic confirms all 3 roles stay strictly under comfortable token ceilings even at 1000-chapter scale!
    const budgets = measureRoleContextBudget({
      chapterNumber: 12,
      worldBible: "九霄大陆世界观设定。".repeat(40),
      styleGuide: "第三人称限知视角文风规范。".repeat(30),
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      sagaSummaries: fx.sagaSummaries,
      worldLedger: fx.worldLedger,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: fx.foreshadowing,
      canonicalFacts: fx.canonicalFacts,
      recentSummaries: fx.recentSummaries,
      previousChapterTail: "上一章结尾原文现场锚点。".repeat(40),
      beats: fx.beats,
      draftChars: 2800,
    });
    expect(budgets.writer.withinSoftCeiling).toBe(true);
    expect(budgets.outliner.withinSoftCeiling).toBe(true);
    expect(budgets.critic.withinSoftCeiling).toBe(true);
  });

  it("removes repeated cognitive boilerplate, deduplicates resources, truncates long clues, and preserves Writer lifeblood", () => {
    const fx = makeLongSerialFixtures();

    const dynWriter = formatDynamicChapterContext({
      chapterNumber: 12,
      timeline: fx.timeline,
      characters: fx.characters,
      featuredNamesOrIds: ["char_luchen", "char_1", "char_2"],
      relevantForeshadowing: fx.foreshadowing.slice(0, 15),
      canonicalFacts: fx.canonicalFacts,
      recentSummaries: fx.recentSummaries,
      previousChapterTail: "石门缝隙透出一线暗红微光。",
      beats: {
        ...fx.beats,
        propTracks: [
          { item: "钥匙", unit: "把", states: [{ afterBeat: 0, holdings: [{ place: "怀中", count: 2 }], totalChange: 0 }] },
        ],
        unresolvedConflicts: [{ beatOrders: [1], problem: "钥匙去向不明", fix: "写明先交给老槐" }],
      },
      worldLedger: fx.worldLedger,
      audience: "writer",
    });
    expect(dynWriter).toContain("怀中 2把");
    expect(dynWriter).toContain("写明先交给老槐");

    // Cognitive boundary note appears ONCE at section header, not repeated per character
    expect(dynWriter.match(/未列入「已知近期动态」/g)?.length).toBe(1);
    expect(dynWriter).not.toContain("角色后台认知边界");
    // WorldLedger factions/regions rendered once WITHOUT duplicating resources section
    expect(dynWriter).toContain("【当前世界局势与势力格局】");
    expect(dynWriter.match(/轮回烙印/g)?.length).toBeLessThanOrEqual(2);
    // Clues truncated to latest 3
    expect(dynWriter).toContain("旧线索第10条");
    expect(dynWriter).not.toContain("旧线索第1条");
    // Writer keeps prose lifeblood intact: voiceSamples, previousChapterTail, full beats
    expect(dynWriter).toContain("这是角色0的示范台词一");
    expect(dynWriter).toContain("石门缝隙透出一线暗红微光");
    expect(dynWriter).toContain("陆沉故意指错凹槽诱敌触发机关");
    // Writer keeps only last 4 summaries (ch 9..12) and last 6 knownFacts per character
    expect(dynWriter).not.toContain("第7章《第7章》");
    expect(dynWriter).toContain("第12章《第12章》");
    expect(dynWriter).toContain("角色0已知旧事动态第14条");
    expect(dynWriter).not.toContain("角色0已知旧事动态第1条");

    // Outliner tiered cards: primary cast full card, secondary cast compact card
    const outlinerCastText = formatFeaturedCharacters(
      fx.characters,
      fx.characters.map((c) => c.id),
      { audience: "outliner", primaryRefs: ["char_luchen", "char_1"] },
    );
    expect(outlinerCastText).toContain("这是角色0的示范台词一");
    expect(outlinerCastText).toContain("这是角色1的示范台词一");
    expect(outlinerCastText).toContain("性格与声线：角色5性格核心特征");
    expect(outlinerCastText).not.toContain("角色5已知旧事动态");
  });

  it("prioritizes exact entity matches over noisy bigrams in long-range fact and foreshadowing recall", () => {
    const fx = makeLongSerialFixtures();

    const recalledFacts = selectRelevantCanonicalFacts({
      facts: fx.canonicalFacts,
      queryTexts: ["陨星谷入口"],
      entityRefs: ["青梧姑娘", "苏青梧"],
      maxTotal: 12,
    });
    expect(recalledFacts.some((f) => f.id === "cf_006")).toBe(true);

    const recalledFs = selectRelevantForeshadowing({
      foreshadowing: fx.foreshadowing,
      currentVolume: 1,
      queryTexts: ["陨星谷"],
      entityRefs: ["青梧姑娘"],
      maxItems: 8,
    });
    expect(recalledFs.some((f) => f.id === "fs_004")).toBe(true);
  });

  it("wires windowed volumeMsg without duplicate worldLedger across Outliner/Writer/Critic and feeds 0-token consistency cues to Critic", async () => {
    const fx = makeLongSerialFixtures();
    const capturedCriticMsgs: string[] = [];
    const capturedWriterMsgs: string[] = [];
    const capturedOutlinerMsgs: string[] = [];

    const makeMockGateway = (bucket: string[], content: string): LLMGateway => ({
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        bucket.push(...req.messages.map((m) => m.content));
        return {
          content,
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
    });

    // 1. Writer omits worldLedger from volumeMsg (message[1]) and renders it once in dynamicCtx (message[2])
    await draftChapter({
      gateway: makeMockGateway(capturedWriterMsgs, "正文段落一。\n\n正文段落二。"),
      worldBible: "世界观",
      styleGuide: "文风",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      worldLedger: fx.worldLedger,
      beats: fx.beats,
      timeline: fx.timeline,
      characters: fx.characters,
      relevantForeshadowing: fx.foreshadowing.slice(0, 6),
      canonicalFacts: fx.canonicalFacts,
      recentSummaries: fx.recentSummaries,
      rollingBanlist: [],
    });
    expect(capturedWriterMsgs[1]).not.toContain("当前世界局势与势力格局");
    expect(capturedWriterMsgs[2]).toContain("【当前世界局势与势力格局】");

    // 2. Critic receives windowed volumeMsg (no ch 22 sketch) AND 0-token consistency pre-check cues when issues exist
    const deadChar: CharacterState = {
      ...fx.characters[1]!,
      status: "dead",
      statusChangedAtChapter: 10,
    };
    const bodyWithDeadActing = "石枭冷笑道：“陆沉，今天你跑不掉。”他大步走进石门。";
    const consistencyReport = checkChapterConsistency({
      chapterNumber: 12,
      body: bodyWithDeadActing,
      characters: [fx.characters[0]!, deadChar],
      worldLedger: fx.worldLedger,
      stateAsOfChapter: 11,
      chapterVolumeNumber: 1,
      usedHistoricalSnapshot: true,
    });
    expect(consistencyReport.issues.length).toBeGreaterThan(0);

    const lintReport: StyleLintReport = {
      wordCount: 2500,
      score: 100,
      verdict: "CLEAN",
      metrics: {
        tier1Count: 0,
        tier2Count: 0,
        rollingBanHits: 0,
        intraRepeatPhrases: 0,
        crossChapterEchoCount: 0,
        tellingPer1kChars: 0,
        expositionWallCount: 0,
        telegraphicRuns: 0,
        lectureDialogueCount: 0,
        avgWordsPerBeat: 500,
        microTicCount: 1,
        endingMotifEchoCount: 0,
        sensoryWallCount: 0,
        ledgerMismatchCount: 0,
      },
      issues: [],
    };
    const mockCriticJson = JSON.stringify({
      pass: false,
      overallScore: 60,
      naturalnessScore: 80,
      clarityScore: 80,
      engagementScore: 80,
      hookPullScore: 80,
      continuityErrors: [
        { severity: "critical", paragraphIndex: 0, description: "石枭已死", fixSuggestion: "删除" },
      ],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      engagementIssues: [],
      beatCoverage: { coveredCount: 1, missingBeats: [] },
      revisionInstructions: "修正已故角色出场",
    });

    await reviewChapter({
      gateway: makeMockGateway(capturedCriticMsgs, mockCriticJson),
      worldBible: "世界观",
      styleGuide: "文风",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      worldLedger: fx.worldLedger,
      beats: fx.beats,
      timeline: fx.timeline,
      characters: [fx.characters[0]!, deadChar],
      relevantForeshadowing: [],
      canonicalFacts: [],
      recentSummaries: fx.recentSummaries,
      draftBody: bodyWithDeadActing,
      lintReport,
      consistencyReport,
    });
    expect(capturedCriticMsgs[1]).not.toContain("当前世界局势与势力格局");
    expect(capturedCriticMsgs[1]).not.toContain("第22章《第22章标题》");
    expect(capturedCriticMsgs[2]).toContain("0-Token 设定一致性预检线索");
    expect(capturedCriticMsgs[2]).toContain("石枭");

    // 3. Outliner uses windowed sketches (-1..+3) with all milestones preserved and no worldLedger in volumeMsg
    const config = createDefaultNovelConfig({
      slug: "o1-test",
      title: "归途尽头",
      genre: "东方仙侠",
      premise: "回家",
    });
    config.style.craft.outlinerBakeoff = "off";
    await generateChapterBeats({
      gateway: makeMockGateway(capturedOutlinerMsgs, JSON.stringify(fx.beats)),
      config,
      worldBible: "世界观",
      styleGuide: "文风",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      worldLedger: fx.worldLedger,
      chapterNumber: 12,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: fx.foreshadowing,
      canonicalFacts: fx.canonicalFacts,
      recentSummaries: fx.recentSummaries,
    });
    expect(capturedOutlinerMsgs[1]).not.toContain("当前世界局势与势力格局");
    expect(capturedOutlinerMsgs[1]).toContain("约第25章");
    expect(capturedOutlinerMsgs[1]).toContain("第15章《第15章标题》");
    expect(capturedOutlinerMsgs[1]).not.toContain("第22章《第22章标题》");
    expect(capturedOutlinerMsgs[2]).toContain("【当前世界局势与势力格局】");
  });
});
