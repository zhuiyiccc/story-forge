import { describe, expect, it } from "vitest";
import {
  ChapterBeatsSchema,
  ChapterSummarySchema,
  buildVolumeContextMessage,
  createDefaultNovelConfig,
  formatDynamicChapterContext,
  lintChapter,
  mergeChapterStateDiff,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type StateExtractionDiff,
  type TimelineState,
  type VolumeOutline,
} from "../src/index.js";

function makeSampleCharacters(): CharacterState[] {
  return [
    {
      id: "char_lin",
      name: "林深",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "旧船坞",
      personalityCore: "外冷内韧、极重承诺",
      speechStyle: "言简意赅，关键处带锋芒",
      voiceSamples: ["“先把门关上，再谈条件。”"],
      currentGoal: "查清失踪船员的下落",
      inventory: ["黄铜怀表"],
      coreFacts: ["曾在远洋货轮担任大副"],
      knownFacts: ["旧船坞昨晚进过不明快艇"],
      relationships: {},
      lastAppearedChapter: 4,
    },
  ];
}

function makeSampleTimeline(): TimelineState {
  return {
    currentDay: 3,
    timeOfDay: "黄昏",
    seasonOrDate: "深秋",
    recentEvents: [],
  };
}

describe("Narrative Craft Phase 1: Soft Pacing Weights, Hook Variety & Writer Context De-crowding", () => {
  it("supports optional beat weights, emotionalArc, premiseEcho, and hookType while remaining backwards compatible", () => {
    const legacyParsed = ChapterBeatsSchema.parse({
      chapterNumber: 1,
      volumeNumber: 1,
      title: "旧船坞来客",
      povCharacter: "林深",
      openingType: "action",
      endingType: "reveal",
      conflictPattern: "登门试探",
      featuredCharacters: ["char_lin"],
      beats: [
        {
          order: 1,
          sceneLocation: "旧船坞",
          characters: ["林深"],
          action: "拦住陌生来客问明来意",
          delta: "得知船员失踪线索",
        },
        {
          order: 2,
          sceneLocation: "旧船坞",
          characters: ["林深"],
          action: "查看对方留下的破损海图",
          delta: "锁定下一处海域坐标",
        },
      ],
      targetWordRange: [2000, 3200],
    });
    expect(legacyParsed.emotionalArc).toBeUndefined();
    expect(legacyParsed.hookType).toBeUndefined();
    expect(legacyParsed.beats[0]?.weight).toBeUndefined();

    const enrichedParsed = ChapterBeatsSchema.parse({
      ...legacyParsed,
      emotionalArc: "警惕压抑 → 试探交锋的紧绷 → 发现海图真相后的骤然心沉",
      premiseEcho: "破损海图背面印着家乡港口特有的水文标记",
      hookType: "cognitive_twist",
      beats: [
        { ...legacyParsed.beats[0]!, weight: "brief" },
        { ...legacyParsed.beats[1]!, weight: "spotlight" },
      ],
    });
    expect(enrichedParsed.emotionalArc).toContain("警惕压抑");
    expect(enrichedParsed.premiseEcho).toContain("水文标记");
    expect(enrichedParsed.hookType).toBe("cognitive_twist");
    expect(enrichedParsed.beats[0]?.weight).toBe("brief");
    expect(enrichedParsed.beats[1]?.weight).toBe("spotlight");

    const summaryParsed = ChapterSummarySchema.parse({
      chapterNumber: 1,
      volumeNumber: 1,
      title: "旧船坞来客",
      wordCount: 2500,
      openingType: "action",
      endingType: "reveal",
      hookType: "cognitive_twist",
      conflictPattern: "登门试探",
      summary: "林深在旧船坞截住来客并拿到破损海图。",
      keyEvents: ["拿到破损海图"],
      unresolvedThreads: ["海图坐标的秘密"],
    });
    expect(summaryParsed.hookType).toBe("cognitive_twist");
  });

  it("propagates beats.hookType into merged ChapterSummary with zero extra LLM tokens", () => {
    const beats: ChapterBeats = {
      chapterNumber: 5,
      volumeNumber: 1,
      title: "潮声尽头",
      povCharacter: "林深",
      openingType: "dialogue",
      endingType: "reversal",
      emotionalBeat: "payoff",
      hookType: "relational_shift",
      conflictPattern: "当面摊牌",
      featuredCharacters: ["char_lin"],
      forbiddenClosingMotifs: [],
      beats: [
        {
          order: 1,
          weight: "spotlight",
          sceneLocation: "码头灯塔",
          characters: ["林深"],
          action: "揭穿接头人的真实来历",
          delta: "双方立场彻底改写",
        },
        {
          order: 2,
          weight: "brief",
          sceneLocation: "灯塔外阶",
          characters: ["林深"],
          action: "目送快艇消失在雾线之外",
          delta: "确立新的同行关系",
        },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2200, 3200],
    };

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "林深在灯塔揭穿接头人的身份，意外达成脆弱同盟。",
        keyEvents: ["灯塔摊牌"],
        unresolvedThreads: ["雾线外的快艇去向"],
      },
      characterUpdates: [],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      timelineAdvance: { daysElapsed: 0, newTimeOfDay: "深夜" },
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 5,
      volumeNumber: 1,
      wordCount: 2600,
      beats,
      diff,
      characters: makeSampleCharacters(),
      foreshadowing: [],
      canonicalFacts: [],
      timeline: makeSampleTimeline(),
    });

    expect(merged.chapterSummary.hookType).toBe("relational_shift");
  });

  it("trims distant volume sketches and milestones when buildVolumeContextMessage is focused for Writer", () => {
    const volumeOutline: VolumeOutline = {
      volumeNumber: 1,
      title: "潮汐迷航",
      mainConflict: "林深追寻失踪船员与海图源头",
      milestones: [
        { targetChapter: 2, event: "旧船坞初探", mustResolveForeshadowing: [] },
        { targetChapter: 6, event: "灯塔截获海图", mustResolveForeshadowing: [] },
        { targetChapter: 20, event: "远海总决战", mustResolveForeshadowing: [] },
      ],
      chapterSketches: Array.from({ length: 15 }, (_, idx) => ({
        chapterNumber: idx + 1,
        workingTitle: `第${idx + 1}章标题`,
        summary: `第${idx + 1}章推进内容`,
        conflictPattern: `模式${idx + 1}`,
      })),
    };

    const fullMsg = buildVolumeContextMessage({
      volumeOutline,
      volumeSummaries: [],
    });
    expect(fullMsg).toContain("第15章标题");
    expect(fullMsg).toContain("远海总决战");

    const writerMsg = buildVolumeContextMessage({
      volumeOutline,
      volumeSummaries: [],
      focusChapterNumber: 5,
    });
    expect(writerMsg).toContain("第4章标题");
    expect(writerMsg).toContain("第5章标题");
    expect(writerMsg).toContain("第6章标题");
    expect(writerMsg).not.toContain("第1章标题");
    expect(writerMsg).not.toContain("第15章标题");
    expect(writerMsg).toContain("灯塔截获海图");
    expect(writerMsg).not.toContain("远海总决战");
  });

  it("de-crowds dynamic chapter context for Writer while surfacing emotionalArc, premiseEcho, hookType, and beat weights", () => {
    const canonicalFacts: CanonicalFact[] = Array.from({ length: 30 }, (_, i) => ({
      id: `cf_${String(i + 1).padStart(3, "0")}`,
      category: "rule",
      fact: `港口规矩第${i + 1}条：旧船坞林深需遵守潮汐时刻`,
      sourceChapter: 1,
      status: "active",
      entities: ["林深", "旧船坞"],
    }));

    const recentSummaries: ChapterSummary[] = [
      {
        chapterNumber: 4,
        volumeNumber: 1,
        title: "雾中快艇",
        wordCount: 2600,
        openingType: "action",
        endingType: "reveal",
        emotionalBeat: "buildup",
        hookType: "escalation",
        conflictPattern: "码头追踪",
        summary: "林深在雾夜目击陌生快艇驶入旧船坞。",
        keyEvents: ["目击快艇"],
        unresolvedThreads: ["船上货物去向"],
        endingState: "林深握紧怀表推开旧船坞铁门。",
      },
    ];

    const beats: ChapterBeats = {
      chapterNumber: 5,
      volumeNumber: 1,
      title: "灯塔摊牌",
      povCharacter: "林深",
      openingType: "dialogue",
      endingType: "reversal",
      emotionalBeat: "payoff",
      emotionalArc: "压抑防备 → 试探僵持 → 意外反转的震惊",
      premiseEcho: "怀表夹层里的旧合照再次勾起他回返故土的执念",
      hookType: "dilemma",
      resolutionType: "intellect_breakthrough",
      conflictPattern: "灯塔智力交锋",
      chapterHook: "对方递来两把钥匙，一把通向失踪船员，一把通向返航线索",
      featuredCharacters: ["char_lin"],
      forbiddenClosingMotifs: [],
      beats: [
        {
          order: 1,
          weight: "brief",
          sceneLocation: "旧船坞门廊",
          characters: ["林深"],
          action: "迅速穿过空荡门廊直奔灯塔楼梯",
          delta: "抵达灯塔二层现场",
        },
        {
          order: 2,
          weight: "spotlight",
          sceneLocation: "灯塔值班室",
          characters: ["林深"],
          action: "与神秘来客正面交锋并识破假海图",
          obstacle: "对方借机试探林深底细",
          turn: "林深指出潮汐时间差拆穿伪造",
          delta: "逼出对方真实合作条件",
        },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2200, 3200],
    };

    const writerCtx = formatDynamicChapterContext({
      chapterNumber: 5,
      timeline: makeSampleTimeline(),
      characters: makeSampleCharacters(),
      featuredNamesOrIds: ["char_lin"],
      relevantForeshadowing: [],
      canonicalFacts,
      recentSummaries,
      beats,
      audience: "writer",
    });

    const outlinerCtx = formatDynamicChapterContext({
      chapterNumber: 5,
      timeline: makeSampleTimeline(),
      characters: makeSampleCharacters(),
      featuredNamesOrIds: ["char_lin"],
      relevantForeshadowing: [],
      canonicalFacts,
      recentSummaries,
      beats,
      audience: "outliner",
    });

    // Writer receives <= 18 canonical facts vs up to 30 for Outliner
    const writerFactCount = (writerCtx.match(/^- \[cf_/gm) ?? []).length;
    const outlinerFactCount = (outlinerCtx.match(/^- \[cf_/gm) ?? []).length;
    expect(writerFactCount).toBeLessThanOrEqual(18);
    expect(outlinerFactCount).toBe(30);

    // Writer drops scheduler tags from recentSummaries & enum codes from beats header
    expect(writerCtx).not.toContain("[开篇:action/收尾:reveal");
    expect(writerCtx).not.toContain("(intellect_breakthrough)");
    expect(outlinerCtx).toContain("[开篇:action/收尾:reveal");
    expect(outlinerCtx).toContain("/钩子:escalation");

    // Both surface the new soft-guidance craft cues
    expect(writerCtx).toContain("本章情绪流向");
    expect(writerCtx).toContain("主线母题自然呼应");
    expect(writerCtx).toContain("两难抉择/进退取舍");
    expect(writerCtx).toContain("[快切过渡]");
    expect(writerCtx).toContain("[重点特写]");
  });

  it("accounts for brief/spotlight beatWeights in StyleLinter so crisp transitions don't falsely trigger dry_summary_pacing", () => {
    const cfg = createDefaultNovelConfig({
      slug: "weight-lint-test",
      title: "测试",
      genre: "悬疑",
      premise: "测试节奏权重",
      targetTotalChapters: 10,
      chaptersPerVolume: 10,
    });
    // Build a ~1650-word body (< targetWords.min=2000 so dry_summary_pacing check activates)
    const unitPara =
      "林深推开铁门走进值班室，海风顺着破窗灌进来，桌上的煤油灯晃了两下，影子拉长到墙角。他把破损海图摊在桌上，指尖停在潮汐标记上，低声问道：“这艘船昨晚根本没按航线进港，你到底把人藏去了哪里？”对面的人沉默着把钥匙推过桌面。\n\n";
    const body = unitPara.repeat(15).trim();

    // Without beatWeights: 5 beats -> avgWordsPerBeat ~330 < 380 -> triggers dry_summary_pacing
    const unweighted = lintChapter({
      body,
      styleConfig: cfg.style,
      beatCount: 5,
    });
    expect(unweighted.issues.some((i) => i.code === "dry_summary_pacing")).toBe(true);

    // With 3 brief transitions + 1 normal + 1 spotlight -> effective units = 3.75 -> avg > 420 -> passes!
    const weighted = lintChapter({
      body,
      styleConfig: cfg.style,
      beatCount: 5,
      beatWeights: ["brief", "brief", "normal", "spotlight", "brief"],
    });
    expect(weighted.issues.some((i) => i.code === "dry_summary_pacing")).toBe(false);
    expect(weighted.metrics.avgWordsPerBeat).toBeGreaterThan(unweighted.metrics.avgWordsPerBeat);
  });
});
