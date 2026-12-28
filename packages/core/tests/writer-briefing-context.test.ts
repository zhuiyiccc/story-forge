import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  assembleTransparentContextPreview,
  buildItemCustodyLedger,
  buildOutlinerGateSchema,
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  buildWriterBriefingMarkdown,
  checkChapterConsistency,
  closeAllNovelRepositories,
  continueWritingWithContext,
  createDefaultContextPinConfig,
  createDefaultNovelConfig,
  formatClosingModeDirective,
  formatNarrativeModeRoleDirective,
  formatNarrativeModeSystemDirective,
  mergeChapterStateDiff,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type LLMCallResult,
  type LLMGateway,
  type StateExtractionDiff,
  type TimelineState,
  type VolumeOutline,
  type WorldLedger,
} from "../src/index.js";
import {
  ARCHIVIST_SYSTEM_PROMPT,
  ARCHITECT_SYSTEM_PROMPT,
  AUDITOR_SYSTEM_PROMPT,
  CRITIC_SYSTEM_PROMPT,
  LINE_EDITOR_SYSTEM_PROMPT,
  OUTLINER_SYSTEM_PROMPT,
  PROPOSAL_SYSTEM_PROMPT,
  WRITER_SYSTEM_PROMPT,
} from "../src/prompts/role-prompts.js";
import {
  INITIAL_BUNDLE_HINT,
  PROPOSAL_BATCH_HINT,
  formatSelectedProposalDirective,
} from "../src/agents/architect.js";
import { buildCandidateMessages } from "../src/agents/candidate-writer.js";
import { getChatToolDefinitions } from "../src/agents/chat-tools.js";
import { CONFLICT_KINDS, proposeDirections } from "../src/agents/direction-planner.js";
import { refineDraftWithChat } from "../src/agents/draft-refiner.js";
import { buildFactSheet, findFactConflicts } from "../src/agents/fact-checker.js";
import { planChapterFrame } from "../src/agents/frame-planner.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function makeFixtureData() {
  const characters: CharacterState[] = [
    {
      id: "char_chen",
      name: "陈砚",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      faction: "海港调查署",
      location: "三号泊位冷库",
      personalityCore: "冷静克制、重证据链",
      speechStyle: "短句直截了当",
      voiceSamples: ["“先把箱单和封条对上。”"],
      currentGoal: "查清冷链暗账与幕后保护伞",
      inventory: ["三号泊位原始箱单", "便携强光手电"],
      archivedItems: ["临时通行证"],
      coreFacts: ["父亲曾任雾港老舵手"],
      knownFacts: ["邵家栋暗中拖延理赔"],
      relationships: { 邵家栋: "表面配合实则防备" },
      lastAppearedChapter: 3,
    },
    {
      id: "char_shao",
      name: "邵家栋",
      gender: "male",
      aliases: [],
      role: "antagonist",
      status: "alive",
      faction: "翡翠航运",
      location: "港口办公楼",
      personalityCore: "笑面虎、老谋深算",
      speechStyle: "官腔客套带软钉子",
      voiceSamples: ["“流程没走完，谁也开不了库门。”"],
      currentGoal: "拖延调查直到货船离港",
      inventory: ["翡翠航运秘钥"],
      archivedItems: [],
      coreFacts: [],
      knownFacts: ["三号泊位昨晚停电四十分钟"],
      relationships: { 陈砚: "眼中钉" },
      lastAppearedChapter: 3,
    },
  ];

  const worldLedger: WorldLedger = {
    currentStage: "雾港三号码头调查阶段",
    protagonistTier: "海港调查署高级调查员",
    powerLadderSummary: "基层调查员 → 署长 → 省港总署",
    factions: [
      {
        id: "fac_bureau",
        name: "海港调查署",
        stance: "ally",
        territory: "雾港北区",
        powerLevel: "地方执法机构",
        notes: "内部存在信息泄露隐患",
        lastUpdatedVolume: 1,
      },
      {
        id: "fac_jade",
        name: "翡翠航运",
        stance: "hostile",
        territory: "三号泊位及冷链仓",
        powerLevel: "垄断航运巨头",
        notes: "疑似涉入冷链走私",
        lastUpdatedVolume: 1,
      },
    ],
    regions: [
      {
        id: "reg_berth3",
        name: "三号泊位冷库",
        controller: "翡翠航运",
        status: "封控核查中",
        notes: "停电期间监控缺失",
      },
    ],
    resources: [
      {
        key: "invest_budget",
        label: "暗访经费",
        owner: "陈砚",
        unit: "万元",
        current: 12,
        occupied: 3,
        max: 15,
        aliases: ["经费"],
        notes: "需凭票核销",
        lastUpdatedChapter: 3,
      },
    ],
    updatedAtVolume: 1,
  };

  const canonicalFacts: CanonicalFact[] = [
    {
      id: "cf_001",
      category: "item_custody",
      fact: "三号泊位原始箱单目前由陈砚贴身保管",
      sourceChapter: 1,
      status: "active",
      pinned: true,
      entities: ["陈砚", "三号泊位原始箱单"],
    },
    {
      id: "cf_002",
      category: "timeline",
      fact: "货船将在第三天午夜前离港",
      sourceChapter: 2,
      status: "active",
      entities: ["货船"],
    },
  ];

  const foreshadowing: ForeshadowingItem[] = [
    {
      id: "fs_001",
      plantedChapter: 1,
      summary: "失踪的第四箱轴承去向不明",
      clues: ["箱单显示共四箱，冷库实点仅三箱"],
      status: "open",
      targetResolveVolume: 1,
    },
  ];

  const timeline: TimelineState = {
    currentDay: 2,
    timeOfDay: "深夜",
    seasonOrDate: "深秋",
    recentEvents: [{ chapter: 2, day: 2, event: "三号泊位停电四十分钟" }],
  };

  const summaries: ChapterSummary[] = [
    {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "三箱轴承",
      wordCount: 3000,
      openingType: "action",
      endingType: "hook",
      conflictPattern: "现场核验",
      summary: "陈砚在三号泊位查出少了一箱轴承，拿到原始箱单。",
      keyEvents: ["发现箱单异常"],
      unresolvedThreads: ["第四箱去向"],
    },
    {
      chapterNumber: 2,
      volumeNumber: 1,
      title: "停电四十分钟",
      wordCount: 3200,
      openingType: "dialogue",
      endingType: "reveal",
      conflictPattern: "停电交锋",
      summary: "冷库突发停电，陈砚察觉邵家栋故意拖延。",
      keyEvents: ["冷库停电"],
      unresolvedThreads: ["监控缺口"],
    },
    {
      chapterNumber: 3,
      volumeNumber: 1,
      title: "暗账底单",
      wordCount: 3100,
      openingType: "detail",
      endingType: "hook",
      conflictPattern: "暗账对质",
      summary: "陈砚锁定翡翠航运秘钥线索，准备夜探档案室。",
      keyEvents: ["锁定秘钥线索"],
      unresolvedThreads: ["夜探档案室"],
      endingState: "陈砚站在档案室外走廊，听见门内传来脚步声。",
    },
  ];

  const bookOutline: BookOutline = {
    premise: "海港调查员追查冷链暗账",
    theme: "真相与代价",
    protagonistArc: "从独行调查员成长为掀翻保护伞的执灯者",
    endingAnchor: "彻底捣毁走私网络并公之于众",
    volumes: [
      {
        volumeNumber: 1,
        title: "雾港暗流",
        chapterRange: [1, 15],
        goal: "查清三号泊位走私链",
        climax: "夜袭货轮截取底账",
        keyTurningPoint: "发现总署内鬼",
      },
    ],
  };

  const volumeOutline: VolumeOutline = {
    volumeNumber: 1,
    title: "雾港暗流",
    mainConflict: "陈砚与翡翠航运的生死博弈",
    milestones: [
      { targetChapter: 5, event: "夺取秘钥打开暗账", mustResolveForeshadowing: ["fs_001"] },
    ],
    chapterSketches: [
      {
        chapterNumber: 4,
        workingTitle: "档案室门后",
        summary: "陈砚潜入档案室与内应碰头，截获出货清单。",
        conflictPattern: "潜入截获",
      },
    ],
  };

  return {
    characters,
    worldLedger,
    canonicalFacts,
    foreshadowing,
    timeline,
    summaries,
    bookOutline,
    volumeOutline,
  };
}

describe("Writer Briefing, Per-Chapter World Updates & Transparent Context Composer", () => {
  it("updates factions, regions and protagonist tier per chapter via mergeChapterStateDiff", () => {
    const fx = makeFixtureData();
    const beats: ChapterBeats = {
      chapterNumber: 4,
      volumeNumber: 1,
      title: "档案室门后",
      povCharacter: "陈砚",
      openingType: "action",
      endingType: "hook",
      emotionalBeat: "payoff",
      conflictPattern: "潜入截获",
      featuredCharacters: ["char_chen", "char_shao"],
      beats: [
        {
          order: 1,
          sceneLocation: "档案室",
          characters: ["陈砚"],
          action: "截获账册并揭露港口巡防队倒戈",
          delta: "势力格局改写",
        },
      ],
      doNotRecap: ["不重复前文背景"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2800, 3500],
    };

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "陈砚在档案室拿到新账册，港口巡防队表态转向支持调查署。",
        keyEvents: ["巡防队转盟"],
        unresolvedThreads: [],
      },
      characterUpdates: [],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      worldUpdates: {
        currentStage: "雾港全港清查阶段",
        protagonistTier: "专案组负责人",
        factionsUpsert: [
          {
            id: "fac_patrol",
            name: "港口巡防队",
            stance: "ally",
            territory: "外港防波堤",
            powerLevel: "武装巡逻队",
            notes: "第4章正式倒向调查署",
            lastUpdatedVolume: 1,
          },
          {
            id: "fac_jade",
            name: "翡翠航运",
            stance: "hostile",
            territory: "三号泊位及冷链仓",
            powerLevel: "垄断航运巨头",
            notes: "已失去巡防队掩护",
            lastUpdatedVolume: 1,
          },
        ],
        regionsUpsert: [
          {
            id: "reg_berth3",
            name: "三号泊位冷库",
            controller: "海港调查署联合巡防队",
            status: "已接管",
            notes: "完成封存",
          },
        ],
      },
      timelineAdvance: {
        daysElapsed: 0,
        newTimeOfDay: "凌晨",
      },
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 4,
      volumeNumber: 1,
      wordCount: 3100,
      beats,
      diff,
      characters: fx.characters,
      foreshadowing: fx.foreshadowing,
      canonicalFacts: fx.canonicalFacts,
      timeline: fx.timeline,
      worldLedger: fx.worldLedger,
    });

    expect(merged.worldLedger.currentStage).toBe("雾港全港清查阶段");
    expect(merged.worldLedger.protagonistTier).toBe("专案组负责人");
    expect(merged.worldLedger.factions.find((f) => f.id === "fac_patrol")?.stance).toBe("ally");
    expect(merged.worldLedger.factions.find((f) => f.id === "fac_jade")?.notes).toContain(
      "失去巡防队掩护",
    );
    expect(merged.worldLedger.regions.find((r) => r.id === "reg_berth3")?.controller).toBe(
      "海港调查署联合巡防队",
    );
  });

  it("aggregates book-wide item custody and generates compact Writer Briefing Markdown", () => {
    const fx = makeFixtureData();
    const itemLedger = buildItemCustodyLedger(fx.characters, fx.canonicalFacts);

    const manifestItem = itemLedger.find((i) => i.displayName === "三号泊位原始箱单");
    expect(manifestItem).toBeDefined();
    expect(manifestItem?.activeCount).toBe(1);
    expect(manifestItem?.holders[0]?.characterName).toBe("陈砚");
    expect(manifestItem?.relatedFacts.length).toBeGreaterThan(0);

    const archivedPass = itemLedger.find((i) => i.displayName === "临时通行证");
    expect(archivedPass?.activeCount).toBe(0);
    expect(archivedPass?.archivedCount).toBe(1);

    const md = buildWriterBriefingMarkdown({
      title: "雾港暗账",
      genre: "都市悬疑",
      completedChapters: 3,
      targetTotalChapters: 30,
      totalWords: 9300,
      timeline: fx.timeline,
      worldLedger: fx.worldLedger,
      characters: fx.characters,
      canonicalFacts: fx.canonicalFacts,
      foreshadowing: fx.foreshadowing,
      chapterSummaries: fx.summaries,
      volumeSummaries: [],
    });

    expect(md).toContain("当前势力格局与地域版图");
    expect(md).toContain("翡翠航运");
    expect(md).toContain("暗访经费");
    expect(md).toContain("三号泊位原始箱单");
    expect(md).toContain("陈砚");
    expect(md).toContain("失踪的第四箱轴承去向不明");
  });

  it("assembles transparent context preview respecting pins, exclusions & token accounting", () => {
    const fx = makeFixtureData();
    const pin = {
      ...createDefaultContextPinConfig(),
      excludedFactionIds: ["fac_bureau"],
      pinnedCharacterIds: ["char_shao"],
      pinnedHistoryChapters: [1],
      recentSummariesCount: 1,
      includeWorldBible: false,
      customBriefingNote: "本章必须交代第四箱轴承的去向线索。",
    };

    const preview = assembleTransparentContextPreview({
      targetChapter: 4,
      volumeNumber: 1,
      worldBible: "# 世界观\n雾港是北方不冻港。",
      styleGuide: "# 文风\n克制冷峻。",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      worldLedger: fx.worldLedger,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: fx.foreshadowing,
      canonicalFacts: fx.canonicalFacts,
      allChapterSummaries: fx.summaries,
      previousChapterTail: "走廊尽头的灯闪烁了一下，门锁发出轻响。",
      pinConfig: pin,
    });

    expect(preview.totals.totalTokens).toBeGreaterThan(0);
    expect(preview.totals.existingTokens).toBeGreaterThan(0);
    expect(preview.totals.upcomingTokens).toBeGreaterThan(0);

    const worldBibleSec = preview.existingSections.find((s) => s.id === "world_bible");
    expect(worldBibleSec?.enabled).toBe(false);
    expect(worldBibleSec?.estimatedTokens).toBe(0);

    const worldLedgerSec = preview.existingSections.find((s) => s.id === "world_ledger");
    expect(worldLedgerSec?.content).toContain("- 翡翠航运");
    expect(worldLedgerSec?.content).not.toContain("- 海港调查署");

    const prevArcSec = preview.existingSections.find((s) => s.id === "previous_story_arc");
    expect(prevArcSec?.content).toContain("[钉选]第1章《三箱轴承》");
    expect(prevArcSec?.content).toContain("第3章《暗账底单》");
    expect(prevArcSec?.content).not.toContain("第2章《停电四十分钟》");

    const directorSec = preview.upcomingSections.find((s) => s.id === "director_notes");
    expect(directorSec?.content).toContain("本章必须交代第四箱轴承的去向线索");
  });

  it("persists ContextPinConfig via FileSystemNovelRepository", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ctx-pin-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();

    const defaultPin = await repo.readContextPinConfig();
    expect(defaultPin.includeWorldLedger).toBe(true);
    expect(defaultPin.recentSummariesCount).toBe(6);

    await repo.writeContextPinConfig({
      ...defaultPin,
      pinnedFactionIds: ["fac_jade"],
      pinnedHistoryChapters: [1, 3],
      recentSummariesCount: 4,
      customBriefingNote: "聚焦冷库走私线",
    });

    const reloaded = await repo.readContextPinConfig();
    expect(reloaded.pinnedFactionIds).toEqual(["fac_jade"]);
    expect(reloaded.pinnedHistoryChapters).toEqual([1, 3]);
    expect(reloaded.recentSummariesCount).toBe(4);
    expect(reloaded.customBriefingNote).toBe("聚焦冷库走私线");
    expect(reloaded.updatedAt).toBeTruthy();
  });

  it("ingests existing chapters incrementally to extract factions, characters, items & summaries", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ingest-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();

    const cfg = createDefaultNovelConfig({
      slug: "ingest-demo",
      title: "雾港旧稿",
      genre: "都市悬疑",
      premise: "导入的两章存量旧稿，需要自动沉淀势力、人物与物品账本。",
      targetTotalChapters: 12,
      chaptersPerVolume: 6,
    });
    await repo.writeConfig(cfg);
    await repo.writeWorldBible("# 世界观\n雾港是北方深水港。");
    await repo.writeStyleGuide("# 文风\n冷峻干脆。");
    await repo.writeBookOutline({
      premise: cfg.premise,
      theme: "真相",
      protagonistArc: "成长",
      endingAnchor: "落定",
      volumes: [
        {
          volumeNumber: 1,
          title: "第一卷",
          chapterRange: [1, 12],
          goal: "查案",
          climax: "对峙",
          keyTurningPoint: "揭露",
        },
      ],
    });
    await repo.writeCharacters([]);
    await repo.writeForeshadowing([]);
    await repo.writeCanonicalFacts([]);
    await repo.writeDirectorNotes([]);
    await repo.writeTimeline({
      currentDay: 1,
      timeOfDay: "清晨",
      seasonOrDate: "深秋",
      recentEvents: [],
    });
    await repo.writeChapterSummaries([]);
    await repo.writeVolumeSummaries([]);
    await repo.writeRunState({
      currentChapter: 3,
      currentStage: "OUTLINE",
      completedChapters: 2,
      rewriteAttempt: 0,
      usage: {
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      },
      updatedAt: new Date().toISOString(),
    });
    await repo.writeChapterText(1, "冷库初查", "陈砚拿着原始箱单走进三号泊位冷库，查出翡翠航运少了一箱轴承。");
    await repo.writeChapterText(2, "港务对峙", "邵家栋带着港口保安堵住大门，陈砚亮出调查署搜查令压场。");
    await repo.saveSnapshot(0);

    let callIdx = 0;
    const mockGateway: LLMGateway = {
      complete: async (): Promise<LLMCallResult> => {
        callIdx += 1;
        const diff: StateExtractionDiff =
          callIdx === 1
            ? {
                chapterSummary: {
                  summary: "陈砚核验三号泊位冷库箱单，发现翡翠航运少了一箱轴承。",
                  keyEvents: ["陈砚拿到原始箱单"],
                  unresolvedThreads: ["失踪轴承去向"],
                  endingState: "陈砚守在冷库门口等待封条核查。",
                },
                characterUpdates: [],
                newCharacters: [
                  {
                    id: "char_chen",
                    name: "陈砚",
                    gender: "male",
                    aliases: [],
                    role: "protagonist",
                    status: "alive",
                    faction: "海港调查署",
                    location: "三号泊位冷库",
                    personalityCore: "冷静重证",
                    speechStyle: "短句直给",
                    voiceSamples: ["“箱单少了一箱。”"],
                    currentGoal: "查清冷库缺货真相",
                    inventory: ["原始箱单"],
                    knownFacts: ["冷库少了一箱轴承"],
                    coreFacts: [],
                    relationships: {},
                  },
                ],
                newForeshadowing: [
                  { summary: "失踪轴承的真正流向", clues: ["箱单与实盘差一箱"], targetResolveVolume: 1 },
                ],
                foreshadowingUpdates: [],
                worldUpdates: {
                  currentStage: "三号泊位封查阶段",
                  factionsUpsert: [
                    {
                      id: "fac_jade",
                      name: "翡翠航运",
                      stance: "hostile",
                      territory: "三号泊位",
                      powerLevel: "垄断航运商",
                      notes: "冷库账目异常",
                      lastUpdatedVolume: 1,
                    },
                  ],
                },
                timelineAdvance: { daysElapsed: 0, newTimeOfDay: "上午" },
              }
            : {
                chapterSummary: {
                  summary: "邵家栋带人阻挠调查，陈砚亮出搜查令反压。",
                  keyEvents: ["陈砚亮出搜查令"],
                  unresolvedThreads: [],
                  endingState: "邵家栋被迫让开冷库通道。",
                },
                characterUpdates: [
                  {
                    id: "char_chen",
                    inventoryAdd: ["调查署搜查令"],
                    inventoryRemove: [],
                    knownFactsAdd: ["邵家栋试图阻挠开库"],
                    relationshipUpdates: { 邵家栋: "正面交锋" },
                  },
                ],
                newCharacters: [],
                newForeshadowing: [],
                foreshadowingUpdates: [],
                timelineAdvance: { daysElapsed: 0, newTimeOfDay: "中午" },
              };
        return {
          content: JSON.stringify(diff),
          model: "mock-chat",
          promptTokens: 300,
          completionTokens: 150,
          cacheHitTokens: 0,
          cacheMissTokens: 300,
          costUsd: 0.0005,
          latencyMs: 5,
        };
      },
      getUsage: () => ({
        totalPromptTokens: callIdx * 300,
        totalCacheHitTokens: 0,
        totalCompletionTokens: callIdx * 150,
        estimatedCostUsd: callIdx * 0.0005,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const orchestrator = new StoryOrchestrator(repo, mockGateway);
    const result = await orchestrator.ingestExistingChapters({
      fromChapter: 1,
      toChapter: 2,
      resetLedgerBeforeIngest: true,
    });

    expect(result.processedChapters).toBe(2);
    expect(result.totalFactions).toBe(1);
    expect(result.totalCharacters).toBe(1);
    expect(result.totalItems).toBe(2);

    const savedChars = await repo.readCharacters();
    expect(savedChars[0]?.inventory).toEqual(expect.arrayContaining(["原始箱单", "调查署搜查令"]));
    const savedLedger = await repo.readWorldLedger();
    expect(savedLedger.factions[0]?.name).toBe("翡翠航运");
    const savedSummaries = await repo.readChapterSummaries();
    expect(savedSummaries).toHaveLength(2);
    expect(savedSummaries[0]?.summary).toContain("翡翠航运少了一箱轴承");
  });

  it("continues writing with existing world state & saved ContextPinConfig", async () => {
    const fx = makeFixtureData();
    let capturedPrompt = "";
    const mockGateway: LLMGateway = {
      complete: async (req): Promise<LLMCallResult> => {
        capturedPrompt = req.messages.map((m) => m.content).join("\n");
        return {
          content:
            "<think>先核对箱单与人物持有物</think>\n# 第4章 档案室门后\n\n陈砚没有退，反手扣开便携强光手电，光柱直刺门缝后那道黑影。",
          model: "mock-chat",
          promptTokens: 400,
          completionTokens: 80,
          cacheHitTokens: 0,
          cacheMissTokens: 400,
          costUsd: 0.0006,
          latencyMs: 5,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 400,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 80,
        estimatedCostUsd: 0.0006,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const res = await continueWritingWithContext({
      gateway: mockGateway,
      chapterNumber: 4,
      volumeNumber: 1,
      chapterTitle: "档案室门后",
      currentBody: "走廊尽头的白炽灯闪了一下，门锁发出咔哒轻响。",
      mode: "paragraph",
      writerIntent: "让陈砚用随身强光手电照向门后黑影",
      worldBible: "# 世界观\n雾港暗账。",
      styleGuide: "# 文风\n冷峻干脆。",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      worldLedger: fx.worldLedger,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: fx.foreshadowing,
      canonicalFacts: fx.canonicalFacts,
      allChapterSummaries: fx.summaries,
      previousChapterTail: "陈砚站在档案室外走廊。",
      pinConfig: {
        ...createDefaultContextPinConfig(),
        excludedFactionIds: ["fac_bureau"],
        customBriefingNote: "注意强光手电一直在陈砚右袋里。",
      },
    });

    expect(res.continuation).not.toContain("<think>");
    expect(res.continuation).not.toContain("# 第4章");
    expect(res.continuation).toContain("便携强光手电");
    expect(res.contextTokensEstimate).toBeGreaterThan(0);
    expect(capturedPrompt).toContain("翡翠航运");
    expect(capturedPrompt).toContain("注意强光手电一直在陈砚右袋里");
    expect(capturedPrompt).toContain("让陈砚用随身强光手电照向门后黑影");
  });

  it("audits prose with 0-Token consistency checker (dead actor, archived item, wrong holder, fallen faction, numeric mismatch & memory exemption)", () => {
    const fx = makeFixtureData();
    fx.characters.push({
      id: "char_oldzhou",
      name: "老周",
      gender: "male",
      aliases: [],
      role: "supporting",
      status: "dead",
      location: "雾港公墓",
      personalityCore: "稳重",
      speechStyle: "慢条斯理",
      voiceSamples: ["“账对不上就别签。”"],
      currentGoal: "无",
      inventory: [],
      archivedItems: [],
      coreFacts: [],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 1,
    });
    fx.worldLedger.factions.push({
      id: "fac_oldguild",
      name: "黑潮帮",
      stance: "fallen",
      territory: "旧码头",
      powerLevel: "已瓦解",
      notes: "已被彻底剿灭",
      lastUpdatedVolume: 1,
    });

    // Clean prose mentioning dead character only in memory context -> CLEAN
    const cleanReport = checkChapterConsistency({
      chapterNumber: 4,
      body: "陈砚想起已故的老周当年说过的话，低头翻开手里的三号泊位原始箱单，决定今晚核查暗访经费（剩余12万元，上限15万元）。",
      characters: fx.characters,
      worldLedger: fx.worldLedger,
    });
    expect(cleanReport.verdict).toBe("CLEAN");
    expect(cleanReport.issues).toHaveLength(0);

    // Prose containing multiple real ledger conflicts
    const conflictBody = [
      "老周冷笑一声说道：“今晚谁也别想走。”",
      "陈砚伸手从兜里掏出临时通行证晃了晃。",
      "邵家栋冷着脸掏出便携强光手电照向墙壁。",
      "黑潮帮下令封锁整个外港码头。",
      "陈砚算了一笔暗访经费：上限15万元，占用3万元，可用9万元。",
    ].join("\n\n");

    const conflictReport = checkChapterConsistency({
      chapterNumber: 4,
      body: conflictBody,
      characters: fx.characters,
      worldLedger: fx.worldLedger,
    });

    expect(conflictReport.verdict).toBe("CONFLICT");
    expect(conflictReport.score).toBeLessThan(60);
    const codes = conflictReport.issues.map((i) => i.code);
    expect(codes).toContain("dead_character_acting");
    expect(codes).toContain("archived_item_used");
    expect(codes).toContain("wrong_item_holder");
    expect(codes).toContain("fallen_faction_active");
    expect(codes).toContain("numeric_ledger_mismatch");
  });

  it("keeps LLM-facing story prompts free of ledger/accounting & single-genre/old-book priming terms", () => {
    const fx = makeFixtureData();
    const modes = ["engaging_plot", "high_payoff", "literary_suspense"] as const;
    const roles = [
      "proposal",
      "architect",
      "style_guide_reshape",
      "outliner",
      "writer",
      "critic",
      "lineEditor",
    ] as const;

    const biasRegex =
      /(?:Ledger|ledger|账本|账目|暗账|算账|查账|对账|念账|报账|收获结算|到账|总清算|高潮清算|隐藏代价|信息\/代价|yise_essence|几缕源质|光点|细线|岔线|怪物|物证|办公室撕单|车内收短信|下水道|煤灰|发针|烛火|泥水|边陲裂地|乱世权谋西幻|幕后流|造神流|迪化|金手指|数字密码|暗码|具体利益|隐藏利益|利益纠葛|输赢赌注|赌注|直白利害|利害权衡|利害判断|实质筹码|收获落袋|进展落袋|超凡武力|异象威慑)/;

    for (const rolePrompt of [
      PROPOSAL_SYSTEM_PROMPT,
      ARCHITECT_SYSTEM_PROMPT,
      OUTLINER_SYSTEM_PROMPT,
      WRITER_SYSTEM_PROMPT,
      CRITIC_SYSTEM_PROMPT,
      LINE_EDITOR_SYSTEM_PROMPT,
      ARCHIVIST_SYSTEM_PROMPT,
      AUDITOR_SYSTEM_PROMPT,
      PROPOSAL_BATCH_HINT,
      INITIAL_BUNDLE_HINT,
      formatSelectedProposalDirective({
        id: "p1",
        angleLabel: "洪荒探索",
        suggestedTitle: "归途尽头",
        suggestedGenre: "东方仙侠",
        recommendedNarrativeMode: "engaging_plot",
        hookPitch: "异界求归",
        worldFlavor: "上古碎片大陆",
        protagonistSetup: "普通猎户",
        conflictAndRevealStrategy: "探索遗迹逐步揭开真相",
        openingThreeChapters: ["第1章", "第2章", "第3章"],
        volumeArcs: ["第一卷"],
        toneKeywords: ["苍凉"],
      }),
      ...getChatToolDefinitions("agent").map((t) => t.function.description),
    ]) {
      expect(rolePrompt).not.toMatch(biasRegex);
    }

    for (const mode of modes) {
      expect(formatNarrativeModeSystemDirective(mode)).not.toMatch(biasRegex);
      for (const role of roles) {
        expect(formatNarrativeModeRoleDirective(mode, role)).not.toMatch(biasRegex);
      }
      const prefix = buildStaticSystemPrefix({
        roleInstruction: "请自然推进剧情。",
        worldBible: "# 世界观\n双城争锋。",
        styleGuide: "# 文风\n明快自然。",
        bookOutline: {
          ...fx.bookOutline,
          premise: "双城少年突围成长",
        },
        narrativeMode: mode,
      });
      expect(prefix).not.toMatch(biasRegex);
    }

    for (const closingRole of ["outliner", "writer", "critic", "archivist"] as const) {
      const volClose = formatClosingModeDirective(
        {
          mode: "volume_closing",
          volumeNumber: 1,
          volumeEndChapter: 15,
          chaptersRemainingInVolume: 1,
          isFinalVolume: false,
          openEnding: false,
        },
        closingRole,
      );
      const bookClose = formatClosingModeDirective(
        {
          mode: "book_finale",
          volumeNumber: 3,
          volumeEndChapter: 45,
          chaptersRemainingInVolume: 1,
          isFinalVolume: true,
          openEnding: false,
        },
        closingRole,
      );
      expect(volClose ?? "").not.toMatch(biasRegex);
      expect(bookClose ?? "").not.toMatch(biasRegex);
    }

    const volMsg = buildVolumeContextMessage({
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      worldLedger: fx.worldLedger,
    });
    expect(volMsg).toContain("当前世界局势与势力格局");
    expect(volMsg).not.toContain("账本");

    // Verify non-violent permanent exit ("破产出局") & genre-neutral ResolutionTypes pass Outliner gate
    const gateSchema = buildOutlinerGateSchema({
      cooldownLockedResolutionTypes: [],
      characters: [
        {
          ...fx.characters[1]!,
          antagonistLifecycle: "must_retire",
          defeatCount: 2,
        },
      ],
      ledgerResources: [],
      hasDirectorOverride: false,
    });
    const nonViolentExit = gateSchema.safeParse({
      chapterNumber: 4,
      volumeNumber: 1,
      title: "竞标翻盘",
      povCharacter: "陈砚",
      openingType: "dialogue",
      endingType: "reveal",
      emotionalBeat: "payoff",
      resolutionType: "negotiation_deal",
      conflictPattern: "联合竞标破局",
      coreConflict: "邵家栋联合资本压价逼宫",
      protagonistGoal: "签下新合作伙伴逆转竞标",
      payoffPoint: "新方案当场中标，邵家栋资金链断裂宣布破产彻底出局",
      featuredCharacters: ["char_chen", "char_shao"],
      retiredAntagonistIds: ["char_shao"],
      beats: [
        {
          order: 1,
          sceneLocation: "会议厅",
          characters: ["陈砚", "邵家栋"],
          action: "邵家栋抛出低价条款试图逼陈砚退场",
          obstacle: "评标组暂时倾向低价方案",
          turn: "陈砚亮出联合供应保障协议",
          delta: "评标组重新审视履约风险",
        },
        {
          order: 2,
          sceneLocation: "会议厅",
          characters: ["陈砚", "邵家栋"],
          action: "陈砚当场完成谈判签约锁定核心份额",
          turn: "邵家栋合作银行撤资",
          delta: "邵家栋竞标惨败破产彻底出局",
        },
        {
          order: 3,
          sceneLocation: "走廊",
          characters: ["陈砚"],
          action: "陈砚收好签约文件望向窗外新航道",
          delta: "新阶段合作正式启动",
        },
      ],
      doNotRecap: ["不重复前文背景"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3200],
    });
    expect(nonViolentExit.success).toBe(true);
  });

  it("keeps the unified step-by-step workflow prompts (directions/frame/candidate/fact-check/refine-chat) free of ledger bias and checklist priming", async () => {
    const biasRegex =
      /(?:Ledger|ledger|账本|账目|暗账|算账|查账|对账|念账|报账|台账|收获结算|到账|总清算|高潮清算|隐藏代价|谈判交易|具体利益|隐藏利益|利益纠葛|输赢赌注|赌注|实质筹码)/;

    const cleanOutline: BookOutline = {
      premise: "林野穿越到北方雪原，在暴雪和失踪商队的谜团中找寻活路",
      theme: "逆境求生与同伴信任",
      protagonistArc: "从迷茫求生的外乡人成长为能护住同伴的向导",
      endingAnchor: "穿越冰脊找到通往南境的山口",
      volumes: [
        {
          volumeNumber: 1,
          title: "风雪哨站",
          chapterRange: [1, 20],
          goal: "在暴雪封山前活下来并找到失踪猎队线索",
          climax: "在冰谷绝境反击雪狼群救出失踪向导",
          keyTurningPoint: "发现哨站老钟下刻着陌生星图",
        },
      ],
    };
    const cleanVol: VolumeOutline = {
      volumeNumber: 1,
      title: "风雪哨站",
      mainConflict: "暴雪封山前的生存危机",
      milestones: [],
      chapterSketches: [],
    };
    const cleanChars: CharacterState[] = [
      {
        id: "char_linye",
        name: "林野",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "风雪哨站木屋",
        personalityCore: "遇事沉着、动手快，不爱空谈",
        speechStyle: "简短直白",
        voiceSamples: ["先点起火，活过今晚再说。"],
        currentGoal: "在入夜前修好挡风板",
        inventory: ["铁猎刀"],
        knownFacts: ["暴雪还有两个时辰就到"],
        relationships: {},
        lastAppearedChapter: 0,
      },
      {
        id: "char_asha",
        name: "阿莎",
        gender: "female",
        aliases: [],
        role: "major",
        status: "alive",
        location: "风雪哨站外围",
        personalityCore: "警觉果断，认准方向不回头",
        speechStyle: "干净利落",
        voiceSamples: ["雪线压下来了，别磨蹭。"],
        currentGoal: "找回失散的雪橇犬",
        inventory: ["骨哨"],
        knownFacts: ["北坡昨夜出现过狼群踪迹"],
        relationships: { char_linye: "同行的临时搭档" },
        lastAppearedChapter: 0,
      },
    ];
    const cleanWorld = "# 北境雪原\n\n群山终年积雪，驿站彼此相隔数十里，旅人靠经验、火种与同伴守望活过寒冬。";
    const cleanStyle = "# 文风\n\n节奏干脆、画面清冽，用具体动作与对话推进冲突。";

    // 1. Direction planner receives world atmosphere + narrative mode, offers action conflict kinds, and stays clean
    expect(CONFLICT_KINDS).toEqual(expect.arrayContaining(["交手", "突围", "救援", "意外"]));
    const capturedPrompts: string[] = [];
    const mockGateway = {
      complete: async (req: { label?: string; messages: Array<{ role: string; content: string }> }): Promise<LLMCallResult> => {
        const joined = req.messages.map((m) => m.content).join("\n");
        capturedPrompts.push(joined);
        if (req.label?.startsWith("directions:")) {
          return {
            content: JSON.stringify({
              directions: [
                {
                  title: "雪线寻犬",
                  summary: "林野和阿莎顶着渐起的风雪冲出哨站寻回雪橇犬，在松林边撞见失踪商队的翻车残骸。",
                  offstage: "",
                  offPlan: false,
                  cast: ["林野", "阿莎"],
                  place: "北坡松林",
                  conflict: "救援",
                  ending: "reveal",
                  changes: [{ kind: "learn", who: "林野", what: "商队并非遇雪崩而是遭人伏击" }],
                },
                {
                  title: "狼群围屋",
                  summary: "暴雪提前降临，饿狼趁夜撞门，林野与阿莎联手守住火塘并意外逼退头狼。",
                  offstage: "",
                  offPlan: false,
                  cast: ["林野", "阿莎"],
                  place: "风雪哨站木屋",
                  conflict: "交手",
                  ending: "freeze_action",
                  changes: [{ kind: "status", who: "林野", what: "左臂划伤但赢得阿莎信任" }],
                },
                {
                  title: "陌生来客",
                  summary: "一名满身冰霜的伤员砸开哨站木门求助，他怀里护着半截冻裂的铜管。",
                  offstage: "",
                  offPlan: true,
                  cast: ["林野", "阿莎"],
                  place: "风雪哨站木屋",
                  conflict: "意外",
                  ending: "hook_dialogue",
                  changes: [{ kind: "move", who: "阿莎", what: "封锁木屋后窗警戒" }],
                },
                {
                  title: "抢修雪橇",
                  summary: "两人争分夺秒抢修破损雪橇试图趁封山前突围，却在山口听见远处的号角声。",
                  offstage: "",
                  offPlan: false,
                  cast: ["林野", "阿莎"],
                  place: "北山口",
                  conflict: "突围",
                  ending: "reversal",
                  changes: [{ kind: "relation", who: "阿莎", what: "决定把林野当正式向导搭档" }],
                },
              ],
            }),
            model: "mock",
            usage: { inputTokens: 100, outputTokens: 100, cachedInputTokens: 0 },
            costUsd: 0,
            durationMs: 10,
          };
        }
        if (req.label?.startsWith("frame:")) {
          return {
            content: JSON.stringify({
              title: "雪线寻犬",
              povCharacter: "林野",
              featuredCharacters: ["林野", "阿莎"],
              emotionalBeat: "buildup",
              startLocation: "风雪哨站木屋",
              start: "北风卷起第一阵暴雪，林野正钉紧门板，阿莎冲进来喊雪橇犬跑丢了。",
              endLocation: "北坡松林",
              end: "两人在倾覆的雪橇旁发现带箭痕的木箱，四周林影开始晃动。",
              mustHappen: ["林野和阿莎在北坡松林找到翻倒的商队雪橇", "两人察觉商队遭遇人为伏击"],
              facts: [],
              secrets: ["星图背后的古老遗址"],
            }),
            model: "mock",
            usage: { inputTokens: 100, outputTokens: 100, cachedInputTokens: 0 },
            costUsd: 0,
            durationMs: 10,
          };
        }
        if (req.label?.startsWith("fact-check:")) {
          return {
            content: JSON.stringify({
              uses: [
                {
                  who: "林野",
                  what: "长弓",
                  quote: "林野顺手拉满长弓瞄准松林暗影。",
                  from: "无",
                  how: "",
                },
              ],
              knows: [],
              opening: { quote: "北风灌进门缝。", order: "later" },
              conflicts: [],
            }),
            model: "mock",
            usage: { inputTokens: 100, outputTokens: 100, cachedInputTokens: 0 },
            costUsd: 0,
            durationMs: 10,
          };
        }
        if (req.label?.startsWith("fact-confirm:")) {
          return {
            content: JSON.stringify({ verdicts: [{ n: 1, bothTrue: false }] }),
            model: "mock",
            usage: { inputTokens: 100, outputTokens: 100, cachedInputTokens: 0 },
            costUsd: 0,
            durationMs: 10,
          };
        }
        return {
          content: JSON.stringify({ reply: "这段雪地氛围很稳，先不改动。", edits: [] }),
          model: "mock",
          usage: { inputTokens: 100, outputTokens: 100, cachedInputTokens: 0 },
          costUsd: 0,
          durationMs: 10,
        };
      },
    } as unknown as LLMGateway;

    const dirRes = await proposeDirections({
      gateway: mockGateway,
      bookOutline: cleanOutline,
      volumeOutline: cleanVol,
      chapterNumber: 1,
      characters: cleanChars,
      foreshadowing: [],
      recentSummaries: [],
      recentBeats: [],
      worldBible: cleanWorld,
      narrativeMode: "engaging_plot",
      rejected: [],
      reviewFarPoints: false,
    });
    expect(capturedPrompts[0]).toContain("北境雪原");
    expect(capturedPrompts[0]).toContain("engaging_plot");
    expect(capturedPrompts[0]).not.toMatch(biasRegex);

    // 2. Frame planner warns against copying inventories into facts or system-log labels into mustHappen
    const frameRes = await planChapterFrame({
      gateway: mockGateway,
      config: createDefaultNovelConfig({
        slug: "snow-test",
        title: "风雪归途",
        genre: "西幻冒险",
        premise: cleanOutline.premise,
        targetTotalChapters: 20,
        chaptersPerVolume: 20,
      }),
      bookOutline: cleanOutline,
      volumeOutline: cleanVol,
      chapterNumber: 1,
      characters: cleanChars,
      directions: [dirRes.directions[0]!],
      note: "",
      recentSummaries: [],
    });
    const framePrompt = capturedPrompts[1]!;
    expect(framePrompt).toContain("严禁把人物身上的随身物品清单照抄进来");
    expect(framePrompt).not.toMatch(biasRegex);

    // 3. Candidate writer includes styleGuide, narrativeMode, POV, and explicit anti-copy / anti-checklist rules
    const candMsgsThird = buildCandidateMessages(
      {
        beats: frameRes.beats,
        worldBible: cleanWorld,
        bookOutline: cleanOutline,
        characters: cleanChars,
        recentSummaries: [],
        styleGuide: cleanStyle,
        narrativeMode: "high_payoff",
        pov: "third_limited",
      },
      0,
    );
    const candTextThird = candMsgsThird.map((m) => m.content).join("\n");
    expect(candTextThird).toContain("画面清冽");
    expect(candTextThird).toContain("high_payoff");
    expect(candTextThird).toContain("第三人称限知视角");
    expect(candTextThird).toContain("严禁一字不差照抄进正文");
    expect(candTextThird).toContain("用不到的不必");
    expect(candTextThird).not.toMatch(biasRegex);

    const candMsgsFirst = buildCandidateMessages(
      {
        beats: frameRes.beats,
        worldBible: cleanWorld,
        bookOutline: cleanOutline,
        characters: cleanChars,
        recentSummaries: [],
        pov: "first_person",
      },
      1,
    );
    expect(candMsgsFirst[1]?.content).toContain("第一人称（「我」）视角");

    // 4. Fact checker + confirmConflicts never leak "账本" into LLM prompts or returned conflict records
    const records = buildFactSheet({
      body: "北风灌进门缝。\n\n林野顺手拉满长弓瞄准松林暗影。",
      beats: frameRes.beats,
      characters: cleanChars,
      canonicalFacts: [],
      timeline: { currentDay: 1, timeOfDay: "傍晚", seasonOrDate: "冬初", recentEvents: [] },
    });
    const conflicts = await findFactConflicts({
      gateway: mockGateway,
      chapterNumber: 1,
      body: "北风灌进门缝。\n\n林野顺手拉满长弓瞄准松林暗影。",
      records,
      agreedChanges: [],
      leads: ["林野", "阿莎"],
      people: ["林野", "阿莎"],
    });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.record).not.toMatch(biasRegex);
    expect(capturedPrompts[2]).not.toMatch(biasRegex);
    expect(capturedPrompts[3]).not.toMatch(biasRegex);

    // 5. Draft refine chat stays clean
    await refineDraftWithChat({
      gateway: mockGateway,
      chapterNumber: 1,
      chapterTitle: "雪线寻犬",
      genre: "西幻冒险",
      pov: "third_limited",
      narrativeMode: "engaging_plot",
      worldBible: cleanWorld,
      styleGuide: cleanStyle,
      beats: frameRes.beats,
      characters: cleanChars,
      recentSummaries: [],
      body: "北风灌进门缝，阿莎按住腰间的骨哨望向北坡。",
      messages: [{ role: "user", content: "开头气氛怎么样？" }],
    });
    expect(capturedPrompts[4]).not.toMatch(biasRegex);
  });
});
