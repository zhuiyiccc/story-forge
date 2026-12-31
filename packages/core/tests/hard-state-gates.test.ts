import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  answerPick,
  applyLedgerDeltas,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
  formatFeaturedCharacters,
  lintChapter,
  mergeChapterStateDiff,
  normalizeAlignedVolumes,
  parseChineseOrArabicNumber,
  readPendingPick,
  selectRelevantCanonicalFacts,
  type BookOutlineVolume,
  type ChapterBeats,
  type CharacterState,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type NumericResourceEntry,
  type StateExtractionDiff,
  type UsageStats,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function makeBaseBeats(overrides: Partial<ChapterBeats> = {}): ChapterBeats {
  return {
    chapterNumber: 19,
    volumeNumber: 1,
    title: "破局之夜",
    povCharacter: "卢卡·铁砧",
    openingType: "action",
    endingType: "reversal",
    emotionalBeat: "payoff",
    resolutionType: "force_suppression",
    conflictPattern: "正面破袭",
    coreConflict: "卢卡正面截击押运队夺回铁炉",
    protagonistGoal: "击溃押运护卫",
    payoffPoint: "卢卡以二阶燃质铁拳正面砸穿盾阵夺回铁炉",
    featuredCharacters: ["char_luka"],
    beats: [
      {
        order: 1,
        sceneLocation: "北街关口",
        characters: ["卢卡·铁砧"],
        action: "截停押运车队",
        obstacle: "护卫结阵阻拦",
        turn: "铁拳淬火破盾",
        delta: "正面击溃前排护卫夺回主炉",
      },
      {
        order: 2,
        sceneLocation: "北街关口",
        characters: ["卢卡·铁砧"],
        action: "重锤砸断锁链",
        turn: "主炉重新认主轰鸣",
        delta: "彻底拿回铁炉控制权",
      },
      {
        order: 3,
        sceneLocation: "铁匠铺后巷",
        characters: ["卢卡·铁砧"],
        action: "转移铁炉入暗渠",
        delta: "据点防线彻底稳固",
      },
    ],
    doNotRecap: ["不重复铁钳来历"],
    secretsDoNotRevealYet: [],
    foreshadowingToPlant: [],
    foreshadowingToAdvanceOrResolve: [],
    targetWordRange: [2000, 3200],
    ...overrides,
  };
}

describe("Hard Fact & State-Machine Gates", () => {
  it("partitions immutable coreFacts vs transient snapshots, normalizes physical inventory, and expires past-due timeline facts", () => {
    const chars: CharacterState[] = [
      {
        id: "char_yise",
        name: "伊瑟",
        gender: "unknown",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "无光之座",
        personalityCore: "冷静果决",
        speechStyle: "短句",
        voiceSamples: ["三缕。值。"],
        currentGoal: "培育受赐者",
        inventory: ["序列推演稿"],
        // Simulate legacy polluted coreFacts containing mutable balance snapshots
        coreFacts: [
          "伊瑟无肉身，不能亲自降临人间",
          "源质现为十三缕，仅余九缕可动",
          "伊瑟源质上限升至十六缕，可用十缕",
        ],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 18,
      },
      {
        id: "char_luka",
        name: "卢卡·铁砧",
        gender: "male",
        aliases: [],
        role: "major",
        status: "alive",
        location: "灰炉镇",
        personalityCore: "刚硬护短",
        speechStyle: "金铁短句",
        voiceSamples: ["炉没熄。"],
        currentGoal: "守炉",
        inventory: ["师父给的老铁钳", "纸角火漆印拓样", "半张发黄纸片"],
        coreFacts: ["自幼跟随加里克学艺"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 18,
      },
    ];

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "次日清晨卢卡用老铁钳烧毁发黄纸片并核对火漆印拓样。",
        keyEvents: ["烧毁纸片"],
        unresolvedThreads: [],
      },
      characterUpdates: [
        {
          id: "char_yise",
          inventoryAdd: ["卢卡待投账目", "圣辉配额情报"],
          inventoryRemove: [],
          coreFactsAdd: [
            "太初源质与碎神座同源互斥",
            "伊瑟可用源质降至十缕，三缕待投",
          ],
          knownFactsAdd: [],
          relationshipUpdates: {},
        },
        {
          id: "char_luka",
          inventoryAdd: ["老铁钳", "火漆印拓样"],
          inventoryRemove: ["发黄纸片"],
          knownFactsAdd: [],
          relationshipUpdates: {},
        },
      ],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      canonicalFactsAdd: [
        {
          category: "timeline",
          fact: "哈德尔约定明早来铁匠铺押人",
          pinned: true, // Should NOT stay permanently pinned for timeline!
        },
        {
          category: "number",
          fact: "伊瑟源质上限十六缕，可用十三缕",
        },
      ],
      timelineAdvance: {
        daysElapsed: 1,
        newTimeOfDay: "清晨",
      },
    };

    const merged1 = mergeChapterStateDiff({
      chapterNumber: 5,
      volumeNumber: 1,
      wordCount: 2400,
      beats: makeBaseBeats({ chapterNumber: 5, featuredCharacters: ["char_yise", "char_luka"] }),
      diff,
      characters: chars,
      foreshadowing: [],
      canonicalFacts: [
        {
          id: "cf_001",
          category: "number",
          fact: "伊瑟源质上限十四缕，可用十四缕",
          sourceChapter: 3,
          status: "active",
        },
      ],
      timeline: { currentDay: 2, timeOfDay: "深夜", seasonOrDate: "深秋", recentEvents: [] },
    });

    const yise = merged1.characters.find((c) => c.id === "char_yise")!;
    // Immutable coreFacts keeps true rules & strips all transient balance snapshots
    expect(yise.coreFacts).toEqual([
      "伊瑟无肉身，不能亲自降临人间",
      "太初源质与碎神座同源互斥",
    ]);
    // Abstract non-physical "账目/情报" routed out of physical inventory into knownFacts
    expect(yise.inventory).toEqual(["序列推演稿"]);
    expect(yise.knownFacts).toContain("卢卡待投账目");
    expect(yise.knownFacts).toContain("伊瑟可用源质降至十缕，三缕待投");
    expect(formatFeaturedCharacters([yise], ["char_yise"])).not.toContain("现为十三缕");

    const luka = merged1.characters.find((c) => c.id === "char_luka")!;
    // Suffix/possessive normalization deduplicates "师父给的老铁钳" <-> "老铁钳" & removes "半张发黄纸片" via "发黄纸片"
    expect(luka.inventory).toEqual(["老铁钳", "火漆印拓样"]);
    expect(luka.archivedItems).toContain("半张发黄纸片");

    // Older `number` fact cf_001 for same metric slot ("伊瑟源质上限") is automatically superseded!
    expect(merged1.canonicalFacts.find((f) => f.id === "cf_001")?.status).toBe("superseded");
    const timelineFact = merged1.canonicalFacts.find((f) => f.category === "timeline")!;
    expect(timelineFact.pinned).toBeUndefined();
    expect(timelineFact.expiresAtDay).toBeDefined();

    // Advance 4 days & 7 chapters -> short-term "明早来押人" auto-expires and stops polluting context!
    const merged2 = mergeChapterStateDiff({
      chapterNumber: 12,
      volumeNumber: 1,
      wordCount: 2400,
      beats: makeBaseBeats({ chapterNumber: 12 }),
      diff: {
        chapterSummary: { summary: "进入圣铸院外围。", keyEvents: ["抵达外城"], unresolvedThreads: [] },
        characterUpdates: [],
        newCharacters: [],
        newForeshadowing: [],
        foreshadowingUpdates: [],
        timelineAdvance: { daysElapsed: 4, newTimeOfDay: "正午" },
      },
      characters: merged1.characters,
      foreshadowing: [],
      canonicalFacts: merged1.canonicalFacts,
      timeline: merged1.timeline,
    });

    expect(merged2.canonicalFacts.find((f) => f.id === timelineFact.id)?.status).toBe("expired");
    const recalled = selectRelevantCanonicalFacts({
      facts: merged2.canonicalFacts,
      queryTexts: ["铁匠铺押人"],
    });
    expect(recalled.some((f) => f.id === timelineFact.id)).toBe(false);
  });

  it("enforces TypeScript NumericLedger conservation and catches Ch.19/20 prose math errors in 0-Token StyleLinter", () => {
    expect(parseChineseOrArabicNumber("十六")).toBe(16);
    expect(parseChineseOrArabicNumber("一百零八")).toBe(108);
    expect(parseChineseOrArabicNumber("两")).toBe(2);

    const initialPool: NumericResourceEntry[] = [
      {
        key: "yise_essence",
        label: "太初源质",
        owner: "伊瑟",
        unit: "缕",
        max: 16,
        occupied: 0,
        current: 16,
        aliases: ["源质"],
        lastUpdatedChapter: 15,
      },
      {
        key: "harlan_quota",
        label: "圣辉配额",
        owner: "哈尔兰",
        unit: "次",
        max: 10,
        current: 7,
        aliases: ["配额"],
        lastUpdatedChapter: 16,
      },
    ];

    // Even if LLM delta miscalculates currentDelta=-6 when occupiedDelta=+3, TypeScript enforces 16 - 3 = 13!
    const afterGrant = applyLedgerDeltas(
      initialPool,
      [
        {
          key: "yise_essence",
          label: "太初源质",
          owner: "伊瑟",
          unit: "缕",
          currentDelta: -6,
          occupiedDelta: 3,
          maxDelta: 0,
          reason: "向米拉投下第二枚火种占用3缕",
        },
      ],
      18,
    );
    const essence = afterGrant.resources.find((r) => r.key === "yise_essence")!;
    expect(essence.max).toBe(16);
    expect(essence.occupied).toBe(3);
    expect(essence.current).toBe(13);
    expect(afterGrant.warnings.length).toBeGreaterThan(0);

    const cfg = createDefaultNovelConfig({
      slug: "math-gate-test",
      title: "账本门禁测试",
      genre: "西幻",
      premise: "测试正文算术校验",
    });
    cfg.style.targetWords = { min: 60, ideal: 200, max: 1000 };
    cfg.style.antiDryness.minWordsPerBeat = 20;

    // 1. Exact Ch.19 arithmetic hallucination ("上限十六缕，占用四缕，可用十缕") -> HARD_FAIL!
    const wrongBodyCh19 = [
      "“先验完这十七名伤患再说，那三筐铁料和十七瓶圣水一笔笔都在现场摆着。”米拉按住桌沿开口。",
      "无光之座上，伊瑟把账册摊平。上限十六缕，占用四缕，可用十缕。米拉这一笔三缕压着没回流。",
    ].join("\n\n");

    const badLint = lintChapter({
      body: wrongBodyCh19,
      styleConfig: cfg.style,
      beatCount: 2,
      ledgerBeforeResources: afterGrant.resources,
      ledgerAfterResources: afterGrant.resources,
    });
    expect(badLint.verdict).toBe("HARD_FAIL");
    expect(badLint.issues.some((i) => i.code === "ledger_math_mismatch")).toBe(true);

    // 2. Exact Ch.20 invented deduction ("合共六缕，可用十缕") when truth is occupied=3, current=13 -> HARD_FAIL!
    const wrongBodyCh20 = [
      "“大执事的仪仗已经到镇口了，把十七名伤患的名册收好。”卢卡转身拎起铁锤。",
      "伊瑟在无光之座核对源质：上限十六缕，现占的是米拉火种三缕加人情合共六缕，可用十缕。",
    ].join("\n\n");
    const badLint20 = lintChapter({
      body: wrongBodyCh20,
      styleConfig: cfg.style,
      beatCount: 2,
      ledgerBeforeResources: afterGrant.resources,
      ledgerAfterResources: afterGrant.resources,
    });
    expect(badLint20.verdict).toBe("HARD_FAIL");
    expect(badLint20.issues.some((i) => i.code === "ledger_math_mismatch")).toBe(true);

    // 3. Accurate prose matching TypeScript ledger truth + unrelated numbers (17伤患, 3筐料) -> 0 mismatches!
    const cleanBody = [
      "“十七名伤患和三筐铁料都核清楚了，不用再翻旧纸。”卢卡扛起铁锤往城门走。",
      "无光之座上，伊瑟感知着太初源质的流转：上限十六缕，现占三缕，可用十三缕；哈尔兰本年度圣辉配额已用三次，余七次。",
    ].join("\n\n");
    const cleanLint = lintChapter({
      body: cleanBody,
      styleConfig: cfg.style,
      beatCount: 2,
      ledgerBeforeResources: afterGrant.resources,
      ledgerAfterResources: afterGrant.resources,
    });
    expect(cleanLint.issues.filter((i) => i.code === "ledger_math_mismatch")).toHaveLength(0);

  });

  it("normalizes drifted Architect volume chapterRanges to targetTotalChapters and archives VolumeSummary immediately upon volume-end COMMIT", async () => {
    const drifted: BookOutlineVolume[] = [
      { volumeNumber: 1, title: "卷一", chapterRange: [1, 20], goal: "g", climax: "c", keyTurningPoint: "k" },
      { volumeNumber: 2, title: "卷二", chapterRange: [21, 60], goal: "g", climax: "c", keyTurningPoint: "k" },
      { volumeNumber: 3, title: "卷三", chapterRange: [61, 110], goal: "g", climax: "c", keyTurningPoint: "k" },
      { volumeNumber: 4, title: "卷四", chapterRange: [111, 170], goal: "g", climax: "c", keyTurningPoint: "k" },
    ];
    const aligned = normalizeAlignedVolumes(drifted, 1, 4, 20, 120);
    expect(aligned.map((v) => v.chapterRange)).toEqual([
      [1, 20],
      [21, 40],
      [41, 60],
      [61, 80],
    ]);

    // Verify immediate volume-end archiving on Chapter 3 of a 3-chapter volume (without starting Chapter 4!)
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-vol-end-archive-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();

    const cfg = createDefaultNovelConfig({
      slug: "vol-archive-now",
      title: "卷末即时归档测试",
      genre: "西幻",
      premise: "测试卷末章提交当场生成卷总结",
      targetTotalChapters: 6,
      chaptersPerVolume: 3,
    });
    cfg.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
    cfg.style.antiDryness.minWordsPerBeat = 200;
    await repo.writeConfig(cfg);
    await repo.writeWorldBible("# 世界观\n双城争锋，超凡晋升。");
    await repo.writeStyleGuide("# 文风\n明快利落，直给冲突。");
    await repo.writeBookOutline({
      premise: cfg.premise,
      theme: "破局",
      protagonistArc: "崛起",
      endingAnchor: "登顶",
      volumes: [
        { volumeNumber: 1, title: "第一卷", chapterRange: [1, 3], goal: "破边城", climax: "斩敌", keyTurningPoint: "晋阶" },
        { volumeNumber: 2, title: "第二卷", chapterRange: [4, 6], goal: "入王都", climax: "决战", keyTurningPoint: "夺印" },
      ],
    });
    await repo.writeVolumeOutline({
      volumeNumber: 1,
      title: "第一卷",
      mainConflict: "突围边城封锁",
      milestones: [],
      chapterSketches: [
        { chapterNumber: 1, workingTitle: "断锁", summary: "击退追兵", conflictPattern: "反杀" },
        { chapterNumber: 2, workingTitle: "奇袭", summary: "夺取马队", conflictPattern: "设局" },
        { chapterNumber: 3, workingTitle: "出城", summary: "斩杀守将冲出北门", conflictPattern: "决战" },
      ],
    });
    await repo.writeCharacters([
      {
        id: "char_hero",
        name: "罗兰",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "边城",
        personalityCore: "果决",
        speechStyle: "短句",
        voiceSamples: ["走！"],
        currentGoal: "出城",
        inventory: ["铁剑"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 0,
      },
    ]);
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
      usage: { totalPromptTokens: 0, totalCacheHitTokens: 0, totalCompletionTokens: 0, estimatedCostUsd: 0 },
      updatedAt: new Date().toISOString(),
    });
    await repo.saveSnapshot(0);

    let usage: UsageStats = {
      totalPromptTokens: 0,
      totalCacheHitTokens: 0,
      totalCompletionTokens: 0,
      estimatedCostUsd: 0,
    };
    const mockGateway: LLMGateway = {
      getUsage: () => ({ ...usage }),
      loadUsage: (u) => {
        usage = { ...u };
      },
      setEventListener: () => {},
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        const label = req.label ?? req.role;
        let content = "{}";
        if (label.startsWith("directions:ch-")) {
          const ch = Number(label.match(/ch-(\d+)/)?.[1] ?? "1");
          content = JSON.stringify({
            directions: [1, 2, 3, 4].map((n) => ({
              title: `第${ch}章走向${n}`,
              summary: `罗兰第${ch}章展开第${n}路突围。`,
              offstage: "",
              cast: ["罗兰"],
              place: `北门山道${ch}`,
              conflict: (["追逐", "对峙", "潜入", "谈判", "欺骗", "抉择", "发现", "失去"] as const)[
                ((ch - 1) * 2 + n) % 8
              ],
              ending: (["reveal", "freeze_action", "hook_dialogue", "reversal", "quiet_aftermath"] as const)[
                (ch + n) % 5
              ],
              changes: [],
            })),
          });
        } else if (label.startsWith("frame:ch-")) {
          const ch = Number(label.match(/ch-(\d+)/)?.[1] ?? "1");
          content = JSON.stringify({
            title: `第${ch}章测试`,
            povCharacter: "罗兰",
            featuredCharacters: ["罗兰"],
            emotionalBeat: "payoff",
            startLocation: "边城",
            start: "罗兰站在北门阴影下准备行动",
            endLocation: "北门山道",
            end: "罗兰冲出边城防线踏上官道",
            outlineStep: "往本卷目标推进一步",
              beats: [1, 2, 3].map((n) => ({ place: "北门山道", who: ["罗兰"], action: `罗兰做第${n}件事`, obstacle: "有人阻拦", result: `第${n}件事办成` })),
              mustHappen: ["突围出城"],
            facts: [],
            secrets: [],
          });
        } else if (label.startsWith("fact-check:")) {
          content = JSON.stringify({ uses: [], knows: [], conflicts: [] });
        } else if (label.startsWith("writer:")) {
          const wCh = Number(label.match(/ch-(\d+)/)?.[1] ?? "1");
          const variants = [
            Array.from(
              { length: 12 },
              (_, idx) =>
                `“第${idx + 1}道城门锁死了，拿重锤过来！”罗兰一脚踹翻火盆，滚烫火星顺着油槽窜上木栅，守军头目刚拔出佩刀就被罗兰反手一剑挑飞刀锋，撞开北门侧栓直冲山道。`,
            ).join("\n\n"),
            Array.from(
              { length: 12 },
              (_, idx) =>
                `“马厩第${idx + 1}号西门只有两个哨兵，摸过去！”罗兰贴着石墙潜行三步，剑柄磕晕哨兵解开战马缰绳，副官闻声冲出营房却被绊马索凌空绊倒在粮棚外。`,
            ).join("\n\n"),
            Array.from(
              { length: 12 },
              (_, idx) =>
                `“第${idx + 1}队跟紧我，今天谁拦北门谁死！”罗兰催马狂奔，铁剑燃起烈焰正面劈碎守城校尉的长戟，吊索崩断吊桥轰然砸落护城河，率队踏上通往王都的大道。`,
            ).join("\n\n"),
          ];
          content = variants[(wCh - 1) % variants.length]!;
        } else if (label.startsWith("archivist:ch-")) {
          content = JSON.stringify({
            chapterSummary: {
              summary: "罗兰击溃城门守军突围出城。",
              keyEvents: ["突围出城"],
              unresolvedThreads: [],
            },
            characterUpdates: [],
            newCharacters: [],
            newForeshadowing: [],
            foreshadowingUpdates: [],
            timelineAdvance: { daysElapsed: 0, newTimeOfDay: "上午" },
          });
        } else if (req.role === "archivist") {
          content = JSON.stringify({
            volumeNumber: 1,
            title: "第一卷",
            chapterRange: [1, 3],
            summary: "罗兰在边城完成破局并斩将出城，正式踏上前往王都之路。",
            majorConsequences: ["冲破边城封锁"],
            worldProgression: {
              currentStage: "王都官道",
              protagonistTier: "二阶剑士",
            },
          });
        }
        return {
          content,
          model: "mock",
          promptTokens: 100,
          cacheHitTokens: 0,
          completionTokens: 80,
          estimatedCostUsd: 0.0001,
          durationMs: 2,
        };
      },
    };

    const orchestrator = new StoryOrchestrator(repo, mockGateway);
    for (let ch = 1; ch <= 3; ch++) {
      await orchestrator.runChapters({ chapters: 1, resume: true });
      await answerPick(repo, ch, { kind: "directions", indexes: [1], note: "", acceptFarPoints: false });
      await orchestrator.runChapters({ chapters: 1, resume: true });
      const outlined = await readPendingPick(repo);
      if (outlined?.kind !== "beats") throw new Error(`expected beats, got ${outlined?.kind}`);
      await answerPick(repo, ch, { kind: "beats", beats: outlined.beats });
      await orchestrator.runChapters({ chapters: 1, resume: true });
      await answerPick(repo, ch, { kind: "drafts", index: 1 });
      await orchestrator.runChapters({ chapters: 1, resume: true });
      const finalPick = await readPendingPick(repo);
      expect(finalPick?.kind).toBe("final");
      if (finalPick?.kind === "final") {
        await answerPick(repo, ch, { kind: "final", body: finalPick.body });
      }
      await orchestrator.runChapters({ chapters: 1, resume: true });
    }

    // Volume 1 summary & WorldLedger update MUST already be persisted right after Ch.3 COMMIT!
    const volSummaries = await repo.readVolumeSummaries();
    expect(volSummaries).toHaveLength(1);
    expect(volSummaries[0]?.volumeNumber).toBe(1);
    expect((await repo.readWorldLedger()).currentStage).toBe("王都官道");
    // Snapshot 3 also captured the archived volume summary!
    const snap3 = await repo.readSnapshotState(3);
    expect(snap3?.volumeSummaries).toHaveLength(1);
  });
});
