import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  answerPick,
  applyLedgerDeltas,
  buildOutlinerGateSchema,
  closeAllNovelRepositories,
  computeCooldownLockedResolutionTypes,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
  evaluateLineEditorGuard,
  formatFeaturedCharacters,
  lintChapter,
  mergeChapterStateDiff,
  normalizeAlignedVolumes,
  parseChineseOrArabicNumber,
  readPendingPick,
  selectRelevantCanonicalFacts,
  type BookOutlineVolume,
  type ChapterBeats,
  type ChapterSummary,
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

    // 4. LineEditor safety guard blocks introducing a ledger math error, and allows fixing one!
    const guardRejectCorrupt = evaluateLineEditorGuard({
      beforeLint: cleanLint,
      candidateLint: badLint,
      wordCountBefore: 110,
      wordCountAfter: 110,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.15,
      maxScoreDrop: 12,
    });
    expect(guardRejectCorrupt.allow).toBe(false);
    expect(guardRejectCorrupt.reason).toContain("核心数值状态");

    const guardAllowFix = evaluateLineEditorGuard({
      beforeLint: badLint,
      candidateLint: cleanLint,
      wordCountBefore: 110,
      wordCountAfter: 112,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.15,
      maxScoreDrop: 12,
    });
    expect(guardAllowFix.allow).toBe(true);
  });

  it("enforces ResolutionType sliding-window cooldown lock, blocks label-spoofing, enforces antagonist must_retire exit, and respects DirectorNote override", () => {
    const recentSummaries: ChapterSummary[] = [
      {
        chapterNumber: 17,
        volumeNumber: 1,
        title: "伤患名册",
        wordCount: 2300,
        openingType: "dialogue",
        endingType: "hook_dialogue",
        emotionalBeat: "payoff",
        conflictPattern: "当众报伤患账挡门",
        summary: "米拉当众核验十七名伤患账目逼退周录事。",
        keyEvents: ["核验账目"],
        unresolvedThreads: [],
      },
      {
        chapterNumber: 18,
        volumeNumber: 1,
        title: "审讯室",
        wordCount: 2400,
        openingType: "action",
        endingType: "reversal",
        emotionalBeat: "payoff",
        resolutionType: "power_breakthrough",
        conflictPattern: "火种觉醒",
        summary: "米拉觉醒荆棘誓约挣断绳索。",
        keyEvents: ["觉醒一阶"],
        unresolvedThreads: [],
      },
      {
        chapterNumber: 19,
        volumeNumber: 1,
        title: "十七道疤",
        wordCount: 2600,
        openingType: "detail",
        endingType: "reveal",
        emotionalBeat: "payoff",
        conflictPattern: "公开验伤+教典条文对撞",
        summary: "米拉翻开教典当众核验并指出证物缺失，录事照录逼哈尔兰暂缓。",
        keyEvents: ["证物缺失判词存疑"],
        unresolvedThreads: [],
      },
    ];

    // Both explicit & legacy-inferred `evidence_rule_check` count toward the 4-chapter window (2 hits -> locked!)
    const locked = computeCooldownLockedResolutionTypes(recentSummaries, 4, 2);
    expect(locked).toContain("evidence_rule_check");

    const characters: CharacterState[] = [
      {
        id: "char_luka",
        name: "卢卡",
        gender: "male",
        aliases: [],
        role: "major",
        status: "alive",
        location: "灰炉镇",
        personalityCore: "硬朗",
        speechStyle: "短句",
        voiceSamples: ["动手。"],
        currentGoal: "进城",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 19,
      },
      {
        id: "char_harlan",
        name: "哈尔兰",
        gender: "male",
        aliases: ["哈尔兰执事"],
        role: "antagonist",
        status: "alive",
        antagonistTier: "elite",
        confrontationCount: 4,
        defeatCount: 3,
        antagonistLifecycle: "must_retire",
        location: "灰炉镇驻点",
        personalityCore: "傲慢教条",
        speechStyle: "慢条斯理引教典",
        voiceSamples: ["判词不可更易。"],
        currentGoal: "封炉抓人",
        inventory: ["圣徽"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 19,
      },
      {
        id: "char_hadar",
        name: "哈德尔",
        gender: "male",
        aliases: [],
        role: "antagonist",
        status: "captured",
        antagonistTier: "minion",
        defeatCount: 2,
        antagonistLifecycle: "retired",
        location: "驻点牢房",
        personalityCore: "贪婪",
        speechStyle: "蛮横",
        voiceSamples: ["交钱！"],
        currentGoal: "无",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 6,
      },
    ];

    const gateSchema = buildOutlinerGateSchema({
      cooldownLockedResolutionTypes: locked,
      characters,
      ledgerResources: [
        {
          key: "yise_essence",
          label: "太初源质",
          owner: "伊瑟",
          unit: "缕",
          max: 16,
          occupied: 3,
          current: 13,
          aliases: [],
          lastUpdatedChapter: 18,
        },
      ],
      hasDirectorOverride: false,
    });

    // 1. Direct cooldown violation -> rejected!
    const directCooldownFail = gateSchema.safeParse(
      makeBaseBeats({ resolutionType: "evidence_rule_check" }),
    );
    expect(directCooldownFail.success).toBe(false);

    // 2. Label-spoofing violation (labels `tactical_trap` while still writing ledger/statute filibuster) -> rejected!
    const spoofFail = gateSchema.safeParse(
      makeBaseBeats({
        resolutionType: "tactical_trap",
        coreConflict: "卢卡在门口翻开账册与差役对峙",
        payoffPoint: "当众念账并引教典第三序附则，让录事照录在案，封炉令暂缓执行",
      }),
    );
    expect(spoofFail.success).toBe(false);

    // 3. Featuring already-retired villain `char_hadar` -> rejected!
    const retiredVillainFail = gateSchema.safeParse(
      makeBaseBeats({
        featuredCharacters: ["char_luka", "char_hadar"],
      }),
    );
    expect(retiredVillainFail.success).toBe(false);

    // 4. Featuring `must_retire` villain `哈尔兰` with another rubber-band retreat -> rejected!
    const rubberBandVillainFail = gateSchema.safeParse(
      makeBaseBeats({
        featuredCharacters: ["char_luka", "char_harlan"],
        coreConflict: "哈尔兰再次带队来封炉",
        payoffPoint: "哈尔兰被迫退半步，丢下一句待大执事回执再定",
      }),
    );
    expect(rubberBandVillainFail.success).toBe(false);

    // 5. Featuring `哈尔兰` WITH permanent retirement/liquidation (`retiredAntagonistIds` + permanent exit) -> PASSES!
    const cleanLiquidationPass = gateSchema.safeParse(
      makeBaseBeats({
        resolutionType: "faction_leverage",
        featuredCharacters: ["char_luka", "char_harlan"],
        retiredAntagonistIds: ["char_harlan"],
        coreConflict: "大执事抵达镇口当场追责火刑失职与私提圣水，卢卡借势反戈一击",
        payoffPoint: "大执事当众剥夺哈尔兰圣徽将其废黜收押押回圣辉城，灰炉镇驻点彻底易主",
        beats: [
          {
            order: 1,
            sceneLocation: "镇口大路",
            characters: ["卢卡", "哈尔兰"],
            action: "大执事仪仗当街拦停哈尔兰",
            turn: "圣铸院外炉内应递出实证",
            delta: "哈尔兰配额亏空与失职彻底败露",
          },
          {
            order: 2,
            sceneLocation: "镇口大路",
            characters: ["卢卡", "哈尔兰"],
            action: "银甲骑士反手卸下哈尔兰圣徽",
            turn: "哈尔兰试图动用圣辉却被当场锁拿",
            delta: "哈尔兰被正式免职收押入囚车",
          },
          {
            order: 3,
            sceneLocation: "铁匠铺",
            characters: ["卢卡"],
            action: "接收圣铸院外包试铸令",
            delta: "拿到进军圣辉城外炉的正式通行凭证",
          },
        ],
      }),
    );
    expect(cleanLiquidationPass.success).toBe(true);

    // 5b. Prompt-suggested exit words (溃败 / 逐出 / 撤换 / 斩杀 / 落幕) & action-level exit all PASS!
    for (const exitPhrase of [
      "哈尔兰全线溃败",
      "哈尔兰被逐出灰炉镇",
      "哈尔兰被大执事当场撤换",
      "卢卡正面斩杀哈尔兰",
      "哈尔兰彻底落幕",
    ]) {
      const promptWordPass = gateSchema.safeParse(
        makeBaseBeats({
          resolutionType: "force_suppression",
          featuredCharacters: ["char_luka", "char_harlan"],
          retiredAntagonistIds: ["char_harlan"],
          payoffPoint: exitPhrase,
        }),
      );
      expect(promptWordPass.success, `should pass for "${exitPhrase}"`).toBe(true);
    }

    // 5c. Removing `must_retire` villain from featuredCharacters & beats[].characters passes even if mentioned as background context in coreConflict/action!
    const offstageMentionPass = gateSchema.safeParse(
      makeBaseBeats({
        resolutionType: "tactical_trap",
        featuredCharacters: ["char_luka"],
        coreConflict: "卢卡绕开哈尔兰留下的旧部眼线，直取城东新据点",
        beats: [
          {
            order: 1,
            sceneLocation: "城东旧巷",
            characters: ["卢卡"],
            action: "清点哈尔兰此前留下的暗哨布防图并转向新目标",
            delta: "拿到进入王都商会的线索",
          },
          {
            order: 2,
            sceneLocation: "商会外院",
            characters: ["卢卡"],
            action: "设局截停新任管事的马车",
            delta: "切入更高层级的新矛盾",
          },
          {
            order: 3,
            sceneLocation: "夜巷",
            characters: ["卢卡"],
            action: "与线人汇合确认下一步路线",
            delta: "据点转移完成",
          },
        ],
      }),
    );
    expect(offstageMentionPass.success).toBe(true);

    // 5d. Villain still listed in beats[].characters without retiredAntagonistIds -> rejected with pinpointed message!
    const beatCharLeakFail = gateSchema.safeParse(
      makeBaseBeats({
        resolutionType: "force_suppression",
        featuredCharacters: ["char_luka"],
        beats: [
          {
            order: 1,
            sceneLocation: "镇口大路",
            characters: ["卢卡", "哈尔兰"],
            action: "双方在镇口当街正面交锋",
            delta: "逼退对方夺回主动权",
          },
          {
            order: 2,
            sceneLocation: "镇口大路",
            characters: ["卢卡"],
            action: "迅速清扫战场并回收铁炉",
            delta: "夺回铁炉并稳住局势",
          },
          {
            order: 3,
            sceneLocation: "铁匠铺内",
            characters: ["卢卡"],
            action: "清点伤员并加固铁匠铺防线",
            delta: "稳住铁匠铺外围防线",
          },
        ],
      }),
    );
    expect(beatCharLeakFail.success).toBe(false);
    if (!beatCharLeakFail.success) {
      expect(beatCharLeakFail.error.issues[0]?.message).toContain("beats[].characters");
    }

    // 6. Explicit user DirectorNote override unlocks cooldown & villain retirement gate cleanly
    const overrideSchema = buildOutlinerGateSchema({
      cooldownLockedResolutionTypes: locked,
      characters,
      ledgerResources: [],
      hasDirectorOverride: true,
    });
    expect(
      overrideSchema.safeParse(makeBaseBeats({ resolutionType: "evidence_rule_check" })).success,
    ).toBe(true);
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
    cfg.style.antiRepetition.lineEditorMode = "off";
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
      rewriteAttempt: 0,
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
              offPlan: n === 4,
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
