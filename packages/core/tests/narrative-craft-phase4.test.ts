import { describe, expect, it } from "vitest";
import {
  StateExtractionDiffSchema,
  WorldLedgerSchema,
  analyzeReaderPromiseHealth,
  applyContextPinToWorldLedger,
  createDefaultContextPinConfig,
  createEmptyWorldLedger,
  formatReaderPromisesForPrompt,
  formatWorldLedgerForPrompt,
  mergeChapterStateDiff,
  mergeReaderPromises,
  mergeWorldLedgerUpdate,
  type BookOutline,
  type ChapterBeats,
  type CharacterState,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StateExtractionDiff,
  type TimelineState,
  type VolumeOutline,
  type WorldLedger,
} from "../src/index.js";
import { auditStoryArc } from "../src/agents/auditor.js";

describe("Narrative Craft Phase 4: Dynamic Reader Promises & Long-Serial Anti-Stagnation", () => {
  it("merges, deduplicates, advances, fulfills, and bounds active reader promises deterministically", () => {
    // Chapter 1: establish 2 promises
    const afterCh1 = mergeReaderPromises({
      existing: [],
      chapterNumber: 1,
      added: [
        { category: "mystery", promise: "解开失踪船员海图背面的水文坐标", targetWithinChapters: 5 },
        { category: "growth", promise: "林深完成首次关键能力突破并摆脱被动逃亡", targetWithinChapters: 4 },
      ],
    });
    expect(afterCh1).toHaveLength(2);
    expect(afterCh1[0]?.id).toBe("rp_001");
    expect(afterCh1[1]?.id).toBe("rp_002");

    // Chapter 3: near-duplicate refreshes lastAdvancedChapter without duplicating; advance rp_001; fulfill rp_002
    const afterCh3 = mergeReaderPromises({
      existing: afterCh1,
      chapterNumber: 3,
      added: [
        { category: "mystery", promise: "解开失踪船员海图背面的水文坐标！", targetWithinChapters: 5 },
      ],
      updated: [
        { id: "rp_001", status: "advanced", note: "在灯塔拿到了半张对照潮汐表" },
        { id: "rp_002", status: "fulfilled", note: "林深正面反制追踪队，彻底扭转被动局面" },
      ],
    });
    expect(afterCh3.filter((p) => p.status === "active")).toHaveLength(1);
    const rp1 = afterCh3.find((p) => p.id === "rp_001");
    const rp2 = afterCh3.find((p) => p.id === "rp_002");
    expect(rp1?.lastAdvancedChapter).toBe(3);
    expect(rp2?.status).toBe("fulfilled");
    expect(rp2?.fulfilledChapter).toBe(3);

    // Adding overflow beyond maxActive (4) retires the stalest active item automatically
    const afterBurst = mergeReaderPromises({
      existing: afterCh3,
      chapterNumber: 5,
      maxActive: 4,
      added: [
        { category: "relationship", promise: "林深与高冷领航员建立真正信任", targetWithinChapters: 5 },
        { category: "confrontation", promise: "正面拆穿港务长官的幕后勾结", targetWithinChapters: 6 },
        { category: "milestone", promise: "驶离旧船坞进入外海迷雾群岛新舞台", targetWithinChapters: 6 },
        { category: "mystery", promise: "查清沉船舱底那枚故乡铜扣的来历", targetWithinChapters: 7 },
      ],
    });
    expect(afterBurst.filter((p) => p.status === "active")).toHaveLength(4);
    expect(afterBurst.find((p) => p.id === "rp_001")?.status).toBe("retired");
  });

  it("detects overdue reader promises and emits anti-stagnation warnings when fulfillment stalls", () => {
    const promises = mergeReaderPromises({
      existing: [],
      chapterNumber: 1,
      added: [
        { category: "mystery", promise: "揭开旧船坞暗门后的真相", targetWithinChapters: 4 },
        { category: "confrontation", promise: "彻底击溃堵门的巡防头目", targetWithinChapters: 4 },
      ],
    });

    // At ch 3: healthy, not overdue
    const ch3Health = analyzeReaderPromiseHealth(promises, 3);
    expect(ch3Health.overdue).toHaveLength(0);
    expect(ch3Health.stagnationWarning).toBeUndefined();

    // At ch 7 (silent since ch 1, past due ch 5): both overdue -> stagnationWarning triggered
    const ch7Health = analyzeReaderPromiseHealth(promises, 7);
    expect(ch7Health.overdue).toHaveLength(2);
    expect(ch7Health.chaptersSinceLastFulfillment).toBe(6);
    expect(ch7Health.stagnationWarning).toContain("逾期未兑现");
    expect(ch7Health.stagnationWarning).toContain("rp_001");
  });

  it("integrates readerPromises into mergeChapterStateDiff, preserves across WorldLedger/ContextPin updates, and keeps Writer prompt clean", () => {
    const ledger = WorldLedgerSchema.parse(createEmptyWorldLedger());
    const characters: CharacterState[] = [
      {
        id: "char_lin",
        name: "林深",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "旧船坞",
        personalityCore: "冷静果决",
        speechStyle: "短句",
        voiceSamples: ["“走。”"],
        currentGoal: "寻找失踪船员",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 1,
      },
    ];
    const timeline: TimelineState = {
      currentDay: 1,
      timeOfDay: "深夜",
      seasonOrDate: "深秋",
      recentEvents: [],
    };
    const beats: ChapterBeats = {
      chapterNumber: 2,
      volumeNumber: 1,
      title: "潮汐暗门",
      povCharacter: "林深",
      openingType: "action",
      endingType: "reveal",
      emotionalBeat: "buildup",
      conflictPattern: "探秘",
      featuredCharacters: ["char_lin"],
      forbiddenClosingMotifs: [],
      beats: [
        {
          order: 1,
          sceneLocation: "旧船坞",
          characters: ["林深"],
          action: "撬开暗门发现异样海图",
          delta: "确立新线索方向",
        },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3200],
    };

    const diff: StateExtractionDiff = StateExtractionDiffSchema.parse({
      chapterSummary: {
        summary: "林深在旧船坞暗门后发现一份标着故乡水文的古海图。",
        keyEvents: ["发现古海图"],
        unresolvedThreads: ["海图坐标去向"],
      },
      readerPromisesAdd: [
        {
          category: "milestone",
          promise: "集齐海图残片并扬帆驶出旧船坞进入外海舞台",
          targetWithinChapters: 5,
        },
      ],
      timelineAdvance: { daysElapsed: 0, newTimeOfDay: "凌晨" },
    });

    const merged = mergeChapterStateDiff({
      chapterNumber: 2,
      volumeNumber: 1,
      wordCount: 2500,
      beats,
      diff,
      characters,
      foreshadowing: [],
      canonicalFacts: [],
      timeline,
      worldLedger: ledger,
    });

    expect(merged.worldLedger.readerPromises).toHaveLength(1);
    expect(merged.worldLedger.readerPromises?.[0]?.promise).toContain("驶出旧船坞");

    // Preserved across WorldLedger updates & ContextPin filtering
    const updatedLedger = mergeWorldLedgerUpdate(
      merged.worldLedger,
      { currentStage: "外海入口阶段" },
      1,
    );
    expect(updatedLedger.readerPromises).toHaveLength(1);

    const pinnedLedger = applyContextPinToWorldLedger(updatedLedger, createDefaultContextPinConfig());
    expect(pinnedLedger?.readerPromises).toHaveLength(1);

    // Must NOT clutter Writer's generic WorldLedger prompt block
    const writerWorldPrompt = formatWorldLedgerForPrompt(updatedLedger);
    expect(writerWorldPrompt).not.toContain("读者核心期待");
    expect(writerWorldPrompt).not.toContain("rp_001");

    // Outliner & Archivist get dedicated role-tailored views
    expect(formatReaderPromisesForPrompt(updatedLedger.readerPromises, 3, "outliner")).toContain(
      "当前读者核心期待清单",
    );
    expect(formatReaderPromisesForPrompt(updatedLedger.readerPromises, 3, "archivist")).toContain(
      "rp_001",
    );
  });

  it("injects reader-promise stagnation diagnostics into ArcAuditor prompt", async () => {
    let capturedPrompt = "";
    const mockGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        capturedPrompt = req.messages.map((m) => m.content).join("\n\n");
        return {
          content: JSON.stringify({
            auditedAtChapter: 8,
            driftAssessment: "minor_drift",
            summary: "剧情在旧船坞停留偏久，需尽快兑现出海期待并切换至新舞台。",
            overdueForeshadowingIds: [],
            foreshadowingIdsToClose: [],
            repeatedPatternsWarning: [],
            bannedConflictPatterns: [],
            pacingAdjustments: ["第8-9章内兑现 rp_001 并正式进入外海阶段"],
            updatedUpcomingSketches: [],
          }),
          model: "mock-reasoner",
          promptTokens: 500,
          completionTokens: 200,
          cacheHitTokens: 0,
          cacheMissTokens: 500,
          costUsd: 0.0005,
          latencyMs: 5,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 500,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 200,
        estimatedCostUsd: 0.0005,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const bookOutline: BookOutline = {
      premise: "远洋大副寻找失踪船员与返航坐标",
      theme: "信念",
      protagonistArc: "突破迷雾",
      endingAnchor: "抵达风暴眼真相",
      volumes: [
        {
          volumeNumber: 1,
          title: "潮汐迷航",
          chapterRange: [1, 20],
          goal: "查清海图源头并驶向外海",
          climax: "冲破封锁出海",
          keyTurningPoint: "揭开港务内幕",
        },
      ],
    };
    const volumeOutline: VolumeOutline = {
      volumeNumber: 1,
      title: "潮汐迷航",
      mainConflict: "林深冲破港务封锁寻找外海线索",
      milestones: [{ targetChapter: 10, event: "正式启航进入外海", mustResolveForeshadowing: [] }],
      chapterSketches: [
        { chapterNumber: 8, workingTitle: "码头僵局", summary: "继续排查码头", conflictPattern: "盘查" },
      ],
    };
    const worldLedger: WorldLedger = {
      ...createEmptyWorldLedger(),
      readerPromises: mergeReaderPromises({
        existing: [],
        chapterNumber: 1,
        added: [
          { category: "milestone", promise: "冲破封锁正式进入外海新舞台", targetWithinChapters: 5 },
          { category: "mystery", promise: "查清海图夹层铜扣的真正主人", targetWithinChapters: 5 },
        ],
      }),
    };

    await auditStoryArc({
      gateway: mockGateway,
      upcomingChapter: 8,
      bookOutline,
      volumeOutline,
      recentSummaries: [],
      foreshadowing: [],
      worldLedger,
    });

    expect(capturedPrompt).toContain("读者期待感与格局推进体检");
    expect(capturedPrompt).toContain("⚠已逾期");
    expect(capturedPrompt).toContain("停滞预警");
  });
});
