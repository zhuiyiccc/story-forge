import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  checkChapterConsistency,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
  mergeChapterStateDiff,
  resolveConsistencyStateForChapter,
  type ChapterBeats,
  type CharacterState,
  type StateExtractionDiff,
  type TimelineState,
  type WorldLedger,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("Consistency Checker Temporal Guards & Historical Snapshot Resolution", () => {
  it("records statusChangedAtChapter in mergeChapterStateDiff and prevents retroactive dead/captured flags without snapshots", () => {
    const aliveChars: CharacterState[] = [
      {
        id: "char_tall",
        name: "瘦高个",
        gender: "male",
        aliases: [],
        role: "antagonist",
        status: "alive",
        location: "陨星谷",
        personalityCore: "阴狠谨慎",
        speechStyle: "沙哑短句",
        voiceSamples: ["“你蹲那儿干什么？”"],
        currentGoal: "堵截主角",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 10,
      },
    ];
    const beats11: ChapterBeats = {
      chapterNumber: 11,
      volumeNumber: 1,
      title: "石柱阵里的活局",
      povCharacter: "陆沉",
      openingType: "action",
      endingType: "reversal",
      emotionalBeat: "payoff",
      conflictPattern: "阵法反杀",
      featuredCharacters: ["char_tall"],
      forbiddenClosingMotifs: [],
      beats: [
        {
          order: 1,
          sceneLocation: "石柱阵",
          characters: ["瘦高个"],
          action: "瘦高个中计陨落",
          delta: "瘦高个当场身死",
        },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3200],
    };
    const diff11: StateExtractionDiff = {
      chapterSummary: {
        summary: "瘦高个误触石柱阵反噬身死。",
        keyEvents: ["瘦高个阵亡"],
        unresolvedThreads: [],
      },
      characterUpdates: [
        {
          id: "char_tall",
          status: "dead",
          clashOutcome: "antagonist_retired",
          inventoryAdd: [],
          inventoryRemove: [],
          knownFactsAdd: [],
          relationshipUpdates: {},
        },
      ],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      timelineAdvance: { daysElapsed: 0, newTimeOfDay: "傍晚" },
    };
    const timeline: TimelineState = {
      currentDay: 5,
      timeOfDay: "下午",
      seasonOrDate: "深秋",
      recentEvents: [],
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 11,
      volumeNumber: 1,
      wordCount: 2500,
      beats: beats11,
      diff: diff11,
      characters: aliveChars,
      foreshadowing: [],
      canonicalFacts: [],
      timeline,
    });

    const deadTall = merged.characters.find((c) => c.id === "char_tall")!;
    expect(deadTall.status).toBe("dead");
    expect(deadTall.statusChangedAtChapter).toBe(11);

    const prose = "瘦高个冷笑一声，开口问道：“你小子跑得倒挺快。”";

    // Checking Ch.6 (before death) -> CLEAN
    const ch6Report = checkChapterConsistency({
      chapterNumber: 6,
      body: prose,
      characters: merged.characters,
      stateAsOfChapter: 12,
    });
    expect(ch6Report.verdict).toBe("CLEAN");
    expect(ch6Report.issues).toHaveLength(0);

    // Checking Ch.11 itself (chapter of death) -> CLEAN
    const ch11Report = checkChapterConsistency({
      chapterNumber: 11,
      body: prose,
      characters: merged.characters,
      stateAsOfChapter: 11,
    });
    expect(ch11Report.verdict).toBe("CLEAN");

    // Checking Ch.12 (after death) -> true CONFLICT caught!
    const ch12Report = checkChapterConsistency({
      chapterNumber: 12,
      body: prose,
      characters: merged.characters,
      stateAsOfChapter: 12,
    });
    expect(ch12Report.verdict).toBe("CONFLICT");
    expect(ch12Report.issues[0]?.code).toBe("dead_character_acting");
    expect(ch12Report.issues[0]?.suggestion).toContain("切勿将最新档案改回存活");
  });

  it("handles legacy characters without statusChangedAtChapter using lastAppearedChapter and stateAsOfChapter", () => {
    const legacyDeadChar: CharacterState = {
      id: "char_tall",
      name: "瘦高个",
      gender: "male",
      aliases: [],
      role: "antagonist",
      status: "dead",
      // No statusChangedAtChapter (legacy novel state)
      location: "石柱阵",
      personalityCore: "阴狠",
      speechStyle: "短句",
      voiceSamples: ["“站住。”"],
      currentGoal: "无",
      inventory: [],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 11,
    };

    const prose = "瘦高个冷笑道：“把地图交出来。”";

    // Ch.6 < lastAppearedChapter(11) -> CLEAN
    expect(
      checkChapterConsistency({
        chapterNumber: 6,
        body: prose,
        characters: [legacyDeadChar],
        stateAsOfChapter: 12,
      }).verdict,
    ).toBe("CLEAN");

    // Ch.11 === lastAppearedChapter(11) while auditing from newer Ch.12 ledger -> CLEAN
    expect(
      checkChapterConsistency({
        chapterNumber: 11,
        body: prose,
        characters: [legacyDeadChar],
        stateAsOfChapter: 12,
      }).verdict,
    ).toBe("CLEAN");

    // Ch.12 > lastAppearedChapter(11) -> true CONFLICT!
    const ch12 = checkChapterConsistency({
      chapterNumber: 12,
      body: prose,
      characters: [legacyDeadChar],
      stateAsOfChapter: 12,
    });
    expect(ch12.verdict).toBe("CONFLICT");
    expect(ch12.issues[0]?.code).toBe("dead_character_acting");
  });

  it("loads exact pre-chapter snapshot ch-(N-1) via resolveConsistencyStateForChapter for historical chapters", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-temporal-snap-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();

    const cfg = createDefaultNovelConfig({
      slug: "temporal-book",
      title: "时序测试",
      genre: "玄幻",
      premise: "测试历史快照一致性校验",
      targetTotalChapters: 20,
      chaptersPerVolume: 10,
    });
    await repo.writeConfig(cfg);
    await repo.writeTimeline({
      currentDay: 1,
      timeOfDay: "清晨",
      seasonOrDate: "深秋",
      recentEvents: [],
    });
    await repo.writeForeshadowing([]);
    await repo.writeCanonicalFacts([]);

    // Snapshot after Ch.5: 瘦高个 is alive
    await repo.writeCharacters([
      {
        id: "char_tall",
        name: "瘦高个",
        gender: "male",
        aliases: [],
        role: "antagonist",
        status: "alive",
        location: "黑风峡",
        personalityCore: "谨慎",
        speechStyle: "短句",
        voiceSamples: ["“跟紧。”"],
        currentGoal: "追踪",
        inventory: ["铁刀"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 5,
      },
    ]);
    await repo.writeWorldLedger(createEmptyWorldLedger());
    await repo.saveSnapshot(5);

    // Latest state at Ch.12: 瘦高个 is dead & 铁刀 archived
    await repo.writeCharacters([
      {
        id: "char_tall",
        name: "瘦高个",
        gender: "male",
        aliases: [],
        role: "antagonist",
        status: "dead",
        statusChangedAtChapter: 11,
        location: "石柱阵",
        personalityCore: "谨慎",
        speechStyle: "短句",
        voiceSamples: ["“跟紧。”"],
        currentGoal: "无",
        inventory: [],
        archivedItems: ["铁刀"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 11,
      },
    ]);
    await repo.writeRunState({
      currentChapter: 13,
      currentStage: "OUTLINE",
      completedChapters: 12,
      rewriteAttempt: 0,
      usage: {
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      },
      updatedAt: new Date().toISOString(),
    });
    await repo.saveSnapshot(12);

    // Auditing Ch.6 uses snapshot ch-005 (alive) -> CLEAN!
    const stateForCh6 = await resolveConsistencyStateForChapter(repo, 6, cfg.chaptersPerVolume);
    expect(stateForCh6.usedHistoricalSnapshot).toBe(true);
    expect(stateForCh6.stateAsOfChapter).toBe(5);
    const ch6Res = checkChapterConsistency({
      chapterNumber: 6,
      body: "瘦高个冷笑一声，掏出铁刀指向陆沉。",
      characters: stateForCh6.characters,
      worldLedger: stateForCh6.worldLedger,
      stateAsOfChapter: stateForCh6.stateAsOfChapter,
      chapterVolumeNumber: stateForCh6.chapterVolumeNumber,
      usedHistoricalSnapshot: stateForCh6.usedHistoricalSnapshot,
    });
    expect(ch6Res.verdict).toBe("CLEAN");

    // Auditing Ch.12 uses latest state (dead since Ch.11) -> CONFLICT!
    const stateForCh12 = await resolveConsistencyStateForChapter(repo, 12, cfg.chaptersPerVolume);
    expect(stateForCh12.usedHistoricalSnapshot).toBe(false);
    const ch12Res = checkChapterConsistency({
      chapterNumber: 12,
      body: "瘦高个冷笑一声，开口问道：“你还没走？”",
      characters: stateForCh12.characters,
      worldLedger: stateForCh12.worldLedger,
      stateAsOfChapter: stateForCh12.stateAsOfChapter,
      chapterVolumeNumber: stateForCh12.chapterVolumeNumber,
      usedHistoricalSnapshot: stateForCh12.usedHistoricalSnapshot,
    });
    expect(ch12Res.verdict).toBe("CONFLICT");
    expect(ch12Res.issues[0]?.code).toBe("dead_character_acting");
  });

  it("ignores future-volume fallen factions and future-chapter numeric resource balances", () => {
    const ledger: WorldLedger = {
      ...createEmptyWorldLedger(),
      factions: [
        {
          id: "fac_shadow",
          name: "黑风盟",
          stance: "fallen",
          territory: "黑风峡",
          powerLevel: "中阶",
          notes: "第2卷覆灭",
          lastUpdatedVolume: 2,
        },
      ],
      resources: [
        {
          key: "silver",
          label: "银两",
          owner: "主角",
          unit: "两",
          current: 500,
          aliases: [],
          lastUpdatedChapter: 12,
        },
      ],
      updatedAtVolume: 2,
    };

    const ch6Report = checkChapterConsistency({
      chapterNumber: 6,
      body: "黑风盟下令封锁峡口。主角盘点身上的银两，可用120两。",
      characters: [],
      worldLedger: ledger,
      stateAsOfChapter: 12,
      chapterVolumeNumber: 1,
    });
    expect(ch6Report.verdict).toBe("CLEAN");
  });
});
