import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  buildVolumeContextMessage,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
  formatWorldLedgerForPrompt,
  mergeWorldLedgerUpdate,
  refreshCharactersActivityStates,
  resolveVolumeClosingContext,
  selectActiveCharactersForContext,
  selectRelevantCanonicalFacts,
  selectRelevantForeshadowing,
  type CanonicalFact,
  type CharacterState,
  type ForeshadowingItem,
  type LLMCompletionRequest,
  type LLMCompletionResponse,
  type LLMGateway,
  type UsageStats,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function createZeroUsage(): UsageStats {
  return {
    totalPromptTokens: 0,
    totalCacheHitTokens: 0,
    totalCacheMissTokens: 0,
    totalCompletionTokens: 0,
    estimatedCostUsd: 0,
    calls: 0,
  };
}

function makeChar(id: string, name: string, lastAppearedChapter: number, role: CharacterState["role"] = "supporting", status: CharacterState["status"] = "alive"): CharacterState {
  return {
    id,
    name,
    gender: "male",
    aliases: [],
    role,
    status,
    location: "边陲城",
    personalityCore: "谨慎果断",
    speechStyle: "短句克制",
    voiceSamples: ["走吧。"],
    currentGoal: "活下去",
    inventory: [],
    knownFacts: [],
    relationships: {},
    lastAppearedChapter,
  };
}

describe("Ultra-Long Serial Engine (500-2000 chapters)", () => {
  it("retains early pinned canonical facts and recalls keyword-relevant facts while keeping prompt bounded at chapter 800", () => {
    const facts: CanonicalFact[] = [
      {
        id: "cf_001",
        category: "rule",
        fact: "神赐烙印在日蚀夜会逆流反噬持有者心脏",
        sourceChapter: 3,
        status: "active",
        pinned: true,
        entities: ["神赐烙印", "日蚀夜"],
      },
      {
        id: "cf_002",
        category: "identity",
        fact: "主角罗兰实为前代失踪圣座的遗孤",
        sourceChapter: 8,
        status: "active",
        pinned: true,
        entities: ["罗兰", "圣座"],
      },
      {
        id: "cf_050",
        category: "item_custody",
        fact: "黑曜石密匙藏在灰塔地窖第三根石柱内",
        sourceChapter: 50,
        status: "active",
        entities: ["黑曜石密匙", "灰塔"],
      },
    ];

    for (let i = 3; i <= 120; i++) {
      if (i === 50) continue;
      facts.push({
        id: `cf_${String(i + 100).padStart(3, "0")}`,
        category: "number",
        fact: `第${i * 6}章临时城防税率为${i}枚银币`,
        sourceChapter: i * 6,
        status: "active",
      });
    }

    const selected = selectRelevantCanonicalFacts({
      facts,
      queryTexts: ["罗兰前往灰塔寻找黑曜石密匙"],
      maxTotal: 30,
    });

    expect(selected.length).toBeLessThanOrEqual(30);
    // Pinned ch.3 & ch.8 ironclad facts MUST survive even after 120+ newer facts!
    expect(selected.some((f) => f.id === "cf_001")).toBe(true);
    expect(selected.some((f) => f.id === "cf_002")).toBe(true);
    // Keyword-matched ch.50 fact MUST be recalled!
    expect(selected.some((f) => f.id === "cf_050")).toBe(true);
  });

  it("classifies inactive characters as dormant after dormancy window and reactivates returning characters without losing IDs", () => {
    const cast: CharacterState[] = [
      makeChar("char_protag", "罗兰", 498, "protagonist"),
      makeChar("char_old_mentor", "老铁匠赫尔", 12, "major"),
      makeChar("char_dead_boss", "黑甲骑士", 85, "antagonist", "dead"),
    ];
    for (let i = 1; i <= 40; i++) {
      cast.push(makeChar(`char_npc_${i}`, `人物${i}`, 460 + (i % 40), "supporting"));
    }

    const refreshed = refreshCharactersActivityStates(cast, 500, 40, ["char_protag"]);
    expect(refreshed.find((c) => c.id === "char_protag")?.activityState).toBe("active");
    expect(refreshed.find((c) => c.id === "char_old_mentor")?.activityState).toBe("dormant");
    expect(refreshed.find((c) => c.id === "char_dead_boss")?.activityState).toBe("retired");

    // Returning dormant mentor gets woken up in context when mentioned in chapter sketch!
    const { detailed, dormantIndex } = selectActiveCharactersForContext({
      characters: refreshed,
      currentChapter: 500,
      queryTexts: ["老铁匠赫尔重现王都铁匠铺"],
      maxDetailed: 15,
    });
    expect(detailed.length).toBe(15);
    expect(detailed.some((c) => c.id === "char_old_mentor")).toBe(true);
    expect(dormantIndex.length).toBeGreaterThan(0);

    // Explicit reactivation marks dormant character active again
    const woken = refreshCharactersActivityStates(refreshed, 501, 40, ["char_old_mentor"]);
    expect(woken.find((c) => c.id === "char_old_mentor")?.activityState).toBe("active");
  });

  it("prioritizes overdue & current-volume foreshadowing out of 50 open threads", () => {
    const fsList: ForeshadowingItem[] = [];
    for (let i = 1; i <= 50; i++) {
      fsList.push({
        id: `fs_${String(i).padStart(3, "0")}`,
        plantedChapter: i * 5,
        summary: i === 2 ? "教廷秘库封印松动" : `普通远期伏笔${i}`,
        clues: [`线索${i}`],
        status: "open",
        targetResolveVolume: i === 2 ? 4 : i === 7 ? 5 : 20,
      });
    }

    const selected = selectRelevantForeshadowing({
      foreshadowing: fsList,
      currentVolume: 5,
      queryTexts: ["探索教廷秘库"],
      maxItems: 10,
    });
    expect(selected.length).toBe(10);
    expect(selected[0]?.id).toBe("fs_002"); // overdue + keyword match
    expect(selected.some((f) => f.id === "fs_007")).toBe(true); // due this volume
  });

  it("evolves living WorldLedger across volumes and renders compressed Saga + recent volumes cleanly", () => {
    const initial = createEmptyWorldLedger();
    const afterVol1 = mergeWorldLedgerUpdate(
      initial,
      {
        currentStage: "北境边陲要塞",
        protagonistTier: "一阶烙印佣兵",
        powerLadderSummary: "一阶 → 三阶 → 圣座",
        factionsUpsert: [
          {
            id: "fac_iron",
            name: "铁棘男爵领",
            stance: "hostile",
            territory: "断桥堡",
            powerLevel: "地方领主",
            notes: "派税官围剿主角",
            lastUpdatedVolume: 1,
          },
        ],
        regionsUpsert: [
          {
            id: "reg_north",
            name: "北境边陲",
            controller: "铁棘男爵领",
            status: "割据混战",
            notes: "粮道紧张",
          },
        ],
      },
      1,
    );
    const afterVol2 = mergeWorldLedgerUpdate(
      afterVol1,
      {
        currentStage: "帝国王都议会",
        protagonistTier: "三阶裂空使",
        factionsUpsert: [
          {
            id: "fac_iron",
            name: "铁棘男爵领",
            stance: "fallen",
            territory: "已易主",
            powerLevel: "溃散",
            notes: "卷末决战被主角夺城",
            lastUpdatedVolume: 2,
          },
        ],
      },
      2,
    );

    expect(afterVol2.currentStage).toBe("帝国王都议会");
    expect(afterVol2.factions[0]?.stance).toBe("fallen");
    expect(formatWorldLedgerForPrompt(afterVol2)).toContain("帝国王都议会");

    const volMsg = buildVolumeContextMessage({
      volumeOutline: {
        volumeNumber: 6,
        title: "王都暗潮",
        mainConflict: "教廷与皇室决裂",
        milestones: [],
        chapterSketches: [
          { chapterNumber: 101, workingTitle: "入都", summary: "抵达王都", conflictPattern: "试探" },
        ],
      },
      sagaSummaries: [
        {
          sagaNumber: 1,
          title: "北境群雄起",
          volumeRange: [1, 4],
          chapterRange: [1, 80],
          summary: "主角自断桥堡起家统一北境",
          permanentWorldChanges: ["铁棘领覆灭"],
          keyCharacterArcs: ["罗兰晋升三阶"],
        },
      ],
      volumeSummaries: [
        { volumeNumber: 1, title: "一卷", chapterRange: [1, 20], summary: "旧卷1", majorConsequences: [] },
        { volumeNumber: 2, title: "二卷", chapterRange: [21, 40], summary: "旧卷2", majorConsequences: [] },
        { volumeNumber: 3, title: "三卷", chapterRange: [41, 60], summary: "旧卷3", majorConsequences: [] },
        { volumeNumber: 4, title: "四卷", chapterRange: [61, 80], summary: "旧卷4", majorConsequences: [] },
        { volumeNumber: 5, title: "五卷", chapterRange: [81, 100], summary: "近卷5进军王都", majorConsequences: [] },
      ],
      worldLedger: afterVol2,
    });

    expect(volMsg).toContain("历史大篇章大事纪");
    expect(volMsg).toContain("北境群雄起");
    expect(volMsg).toContain("近卷5进军王都");
    // Volume 1 & 2 were compressed into Saga 1 and are outside recent-2 window -> omitted to save tokens!
    expect(volMsg).not.toContain("旧卷1");
    expect(volMsg).not.toContain("旧卷2");
    expect(volMsg).toContain("当前世界局势与势力格局");
  });

  it("does not trigger premature book_finale in ongoing serialMode", () => {
    const config = createDefaultNovelConfig({
      slug: "ongoing-epic",
      title: "无尽史诗",
      genre: "西幻群像",
      premise: "长线史诗",
      targetTotalChapters: 100,
      chaptersPerVolume: 20,
      serialMode: "ongoing",
    });
    const ctx = resolveVolumeClosingContext({
      config,
      bookOutline: {
        premise: "p",
        theme: "t",
        protagonistArc: "a",
        endingAnchor: "e",
        volumes: [
          { volumeNumber: 5, title: "第五卷", chapterRange: [81, 100], goal: "g", climax: "c", keyTurningPoint: "k" },
        ],
      },
      chapterNumber: 100,
      volumeNumber: 5,
    });
    expect(ctx.isFinalVolume).toBe(false);
    expect(ctx.mode).toBe("volume_closing");
  });

  it("prunes tiered snapshots, upserts FTS5 incrementally, sorts 1000+ audits numerically, and supports dynamic extendNovel", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ultralong-"));
    tempDirs.push(dir);
    const repo = new FileSystemNovelRepository(dir);
    await repo.initStructure();

    const config = createDefaultNovelConfig({
      slug: "epic-1000",
      title: "千章测试",
      genre: "西幻群像",
      premise: "千章长篇架构验证",
      targetTotalChapters: 100,
      chaptersPerVolume: 15,
      serialMode: "fixed",
    });
    await repo.writeConfig(config);
    await repo.writeWorldBible("# 世界观\n北境与王都割据争锋，诸神赐予异能但从不亲自降临。");
    await repo.writeStyleGuide("# 文风\n明快克制，冲突紧凑，对话带锋芒。");
    await repo.writeBookOutline({
      premise: "千章长篇",
      theme: "逆命",
      protagonistArc: "从边陲到大陆之巅",
      endingAnchor: "重铸大陆秩序",
      volumes: [
        { volumeNumber: 1, title: "第一卷", chapterRange: [1, 15], goal: "立足", climax: "夺城", keyTurningPoint: "觉醒" },
        { volumeNumber: 2, title: "第二卷", chapterRange: [16, 30], goal: "扩张", climax: "破敌", keyTurningPoint: "结盟" },
      ],
    });
    await repo.writeCharacters([makeChar("char_1", "罗兰", 1, "protagonist")]);
    await repo.writeForeshadowing([]);
    await repo.writeCanonicalFacts([]);
    await repo.writeDirectorNotes([]);
    await repo.writeTimeline({ currentDay: 1, timeOfDay: "清晨", seasonOrDate: "秋", recentEvents: [] });
    await repo.writeVolumeSummaries([]);
    await repo.writeSagaSummaries([]);
    await repo.writeWorldLedger(createEmptyWorldLedger());
    await repo.writeChapterSummaries([]);
    await repo.writeRunState({
      currentChapter: 1,
      currentStage: "OUTLINE",
      completedChapters: 0,
      rewriteAttempt: 0,
      usage: createZeroUsage(),
      updatedAt: new Date().toISOString(),
    });

    // 1. Tiered snapshot pruning: 0..45 with retention=10 and volSize=15
    await repo.saveSnapshot(0);
    for (let ch = 1; ch <= 45; ch++) {
      await repo.saveSnapshot(ch);
    }
    const pruned = await repo.pruneOldSnapshots(45, 10, 15);
    expect(pruned).toBeGreaterThan(20);
    const remainingSnaps = await repo.listSnapshotChapters();
    expect(remainingSnaps).toContain(0);
    expect(remainingSnaps).toContain(15);
    expect(remainingSnaps).toContain(30);
    expect(remainingSnaps).toContain(45);
    expect(remainingSnaps).toContain(36);
    expect(remainingSnaps).not.toContain(14);
    expect(remainingSnaps).not.toContain(22);

    // 2. Numeric audit sorting past 1000 chapters
    for (const ch of [1000, 9, 105]) {
      await repo.writeAuditReport({
        auditedAtChapter: ch,
        driftAssessment: "on_track",
        summary: `审计${ch}`,
        overdueForeshadowingIds: [],
        foreshadowingIdsToClose: [],
        repeatedPatternsWarning: [],
        bannedConflictPatterns: [],
        pacingAdjustments: [],
        updatedUpcomingSketches: [],
      });
    }
    const audits = await repo.listAuditReports();
    expect(audits.map((a) => a.auditedAtChapter)).toEqual([9, 105, 1000]);

    // 3. Incremental FTS5 upsert + hybrid recall from ch 30 back to ch 2
    await repo.writeChapterText(2, "银狼徽记", "罗兰在断桥堡暗格里拾到半枚银狼徽记，刻着王都密令。");
    await repo.appendChapterSummary({
      chapterNumber: 2,
      volumeNumber: 1,
      title: "银狼徽记",
      wordCount: 2400,
      openingType: "action",
      endingType: "reveal",
      conflictPattern: "寻物遇伏",
      summary: "罗兰在断桥堡暗格找到半枚银狼徽记。",
      keyEvents: ["发现银狼徽记"],
      unresolvedThreads: ["银狼徽记另一半下落"],
    });
    await repo.upsertChapterSearchIndex(
      2,
      "银狼徽记",
      "罗兰在断桥堡暗格找到半枚银狼徽记。",
      "罗兰在断桥堡暗格里拾到半枚银狼徽记，刻着王都密令。",
    );
    const hits = await repo.searchHistory(["银狼徽记", "断桥堡"], 24, 3);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.chapterNumber).toBe(2);

    // 4. Dynamic extendNovel: instant target raise to 1000 + ongoing, then planNextSagaNow with mock LLM
    const usage = createZeroUsage();
    const mockGateway: LLMGateway = {
      getUsage: () => ({ ...usage }),
      loadUsage: () => {},
      setEventListener: () => {},
      complete: async (_req: LLMCompletionRequest): Promise<LLMCompletionResponse> => ({
        content: JSON.stringify({
          updatedProtagonistArc: "跨出北境角逐大陆圣座",
          newVolumes: [
            { volumeNumber: 3, title: "第三卷·南下王都", chapterRange: [31, 45], goal: "入主王都议会", climax: "议会反杀", keyTurningPoint: "揭露假圣座" },
            { volumeNumber: 4, title: "第四卷·神座裂隙", chapterRange: [46, 60], goal: "直面高阶神眷者", climax: "裂隙大战", keyTurningPoint: "夺取神骸" },
          ],
        }),
        promptTokens: 200,
        cacheHitTokens: 0,
        completionTokens: 200,
        estimatedCostUsd: 0.001,
        durationMs: 5,
      }),
    };
    const orchestrator = new StoryOrchestrator(repo, mockGateway);

    const instantRes = await orchestrator.extendNovel({
      newTargetTotalChapters: 1000,
      serialMode: "ongoing",
      planNextSagaNow: false,
    });
    expect(instantRes.targetTotalChapters).toBe(1000);
    expect(instantRes.serialMode).toBe("ongoing");
    expect(instantRes.addedPlannedVolumes).toBe(0);

    const plannedRes = await orchestrator.extendNovel({
      directionHint: "主角离开北境南下王都，与教廷高层正面交锋",
      planNextSagaNow: true,
    });
    expect(plannedRes.plannedVolumes).toBe(4);
    expect(plannedRes.addedPlannedVolumes).toBe(2);
    const updatedOutline = await repo.readBookOutline();
    expect(updatedOutline.volumes.map((v) => v.volumeNumber)).toEqual([1, 2, 3, 4]);
    expect(updatedOutline.protagonistArc).toBe("跨出北境角逐大陆圣座");
  });
});
