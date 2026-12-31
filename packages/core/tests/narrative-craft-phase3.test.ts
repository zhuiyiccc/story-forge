import { describe, expect, it } from "vitest";
import {
  NovelConfigSchema,
  classifyChapterTier,
  createDefaultNovelConfig,
  resolveWriterRouteForChapter,
  type BookOutline,
  type CharacterState,
  type TimelineState,
  type VolumeOutline,
} from "../src/index.js";

function makeFixtures() {
  const bookOutline: BookOutline = {
    premise: "远洋大副追查失踪船员与潮汐海图背后的秘密",
    theme: "信念与抉择",
    protagonistArc: "从独行求生到揭开真相",
    endingAnchor: "在风暴眼找到返航坐标",
    volumes: [
      {
        volumeNumber: 1,
        title: "潮汐迷航",
        chapterRange: [1, 20],
        goal: "锁定失踪船员下落",
        climax: "风暴夜灯塔对决",
        keyTurningPoint: "发现海图背面坐标",
      },
    ],
  };

  const volumeOutline: VolumeOutline = {
    volumeNumber: 1,
    title: "潮汐迷航",
    mainConflict: "林深追查船员失踪真相，遭遇幕后封锁",
    milestones: [
      { targetChapter: 10, event: "潜入沉船舱夺回真海图", mustResolveForeshadowing: [] },
    ],
    chapterSketches: [
      {
        chapterNumber: 1,
        workingTitle: "雾夜来客",
        summary: "旧船坞截住陌生来客并拿到破损海图",
        conflictPattern: "登门试探",
      },
      {
        chapterNumber: 7,
        workingTitle: "码头暗查",
        summary: "排查货运清单",
        conflictPattern: "暗中走访",
      },
      {
        chapterNumber: 10,
        workingTitle: "沉船秘舱",
        summary: "正面交锋夺回真海图",
        conflictPattern: "密室争夺",
      },
    ],
  };

  const characters: CharacterState[] = [
    {
      id: "char_lin",
      name: "林深",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "旧船坞",
      personalityCore: "外冷内韧",
      speechStyle: "短句直给",
      voiceSamples: ["“门关上再说话。”"],
      currentGoal: "查清船员下落",
      inventory: ["黄铜怀表"],
      coreFacts: ["曾在远洋货轮担任大副"],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 0,
    },
  ];

  const timeline: TimelineState = {
    currentDay: 1,
    timeOfDay: "深夜",
    seasonOrDate: "深秋",
    recentEvents: [],
  };

  return { bookOutline, volumeOutline, characters, timeline };
}

describe("Narrative Craft Phase 3: Chapter Tiering, Outliner Bake-Off & Key-Chapter Writer Routing", () => {
  it("classifies Golden 3, milestone, volume closing, and climax_closure chapters as key while keeping normal chapters standard", () => {
    const { volumeOutline } = makeFixtures();

    const ch1 = classifyChapterTier({ chapterNumber: 1, volumeOutline });
    expect(ch1.tier).toBe("key");
    expect(ch1.reasons[0]).toContain("黄金开篇");

    const ch7 = classifyChapterTier({ chapterNumber: 7, volumeOutline });
    expect(ch7.tier).toBe("standard");
    expect(ch7.reasons).toHaveLength(0);

    const ch10 = classifyChapterTier({ chapterNumber: 10, volumeOutline });
    expect(ch10.tier).toBe("key");
    expect(ch10.reasons).toContain("分卷核心里程碑章");

    const ch20 = classifyChapterTier({
      chapterNumber: 20,
      volumeOutline,
      closingContext: {
        mode: "volume_closing",
        volumeNumber: 1,
        volumeEndChapter: 20,
        chaptersRemainingInVolume: 1,
        isFinalVolume: false,
        openEnding: false,
      },
    });
    expect(ch20.tier).toBe("key");
    expect(ch20.reasons.some((r) => r.includes("高潮收官"))).toBe(true);
  });

  it("resolves key-chapter Writer routing safely across explicit_route, auto_pro, and off modes", () => {
    const baseCfg = createDefaultNovelConfig({
      slug: "tier-routing-demo",
      title: "潮汐迷航",
      genre: "悬疑冒险",
      premise: "测试关键章路由",
      fastModel: "deepseek-chat",
      writerModel: "deepseek-chat",
      proModel: "deepseek-reasoner",
    });

    // Legacy config without explicit craft block still parses cleanly with safe defaults
    const reparsed = NovelConfigSchema.parse(baseCfg);
    expect(reparsed.style.craft.keyChapterWriterUpgrade).toBe("explicit_route");

    // Default explicit_route without writerKeyChapter -> does NOT silently upgrade budget
    expect(resolveWriterRouteForChapter(reparsed, "key").upgraded).toBe(false);

    // Explicit writerKeyChapter configured -> upgrades key chapters only
    const withExplicit = {
      ...reparsed,
      models: {
        ...reparsed.models,
        writerKeyChapter: {
          provider: "deepseek",
          model: "claude-sonnet-4",
          thinking: false,
          temperature: 0.85,
          maxTokens: 8192,
        },
      },
    };
    const keyExplicit = resolveWriterRouteForChapter(withExplicit, "key");
    expect(keyExplicit.upgraded).toBe(true);
    expect(keyExplicit.source).toBe("writerKeyChapter");
    expect(keyExplicit.routeOverride?.model).toBe("claude-sonnet-4");
    expect(resolveWriterRouteForChapter(withExplicit, "standard").upgraded).toBe(false);

    // auto_pro -> upgrades key chapters to architect pro route automatically
    const withAutoPro = {
      ...reparsed,
      style: {
        ...reparsed.style,
        craft: {
          ...reparsed.style.craft,
          keyChapterWriterUpgrade: "auto_pro" as const,
        },
      },
    };
    const keyAuto = resolveWriterRouteForChapter(withAutoPro, "key");
    expect(keyAuto.upgraded).toBe(true);
    expect(keyAuto.source).toBe("architect_pro");
    expect(keyAuto.routeOverride?.model).toBe("deepseek-reasoner");

    // off -> never upgrades even when writerKeyChapter is present
    const withOff = {
      ...withExplicit,
      style: {
        ...withExplicit.style,
        craft: {
          ...withExplicit.style.craft,
          keyChapterWriterUpgrade: "off" as const,
        },
      },
    };
    expect(resolveWriterRouteForChapter(withOff, "key").upgraded).toBe(false);
  });
});
