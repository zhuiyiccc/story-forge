import { describe, expect, it } from "vitest";
import {
  NovelConfigSchema,
  classifyChapterTier,
  createDefaultNovelConfig,
  generateChapterBeats,
  resolveWriterRouteForChapter,
  shouldRunOutlinerBakeoff,
  type BookOutline,
  type CharacterState,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type TimelineState,
  type VolumeOutline,
} from "../src/index.js";
import { draftChapter } from "../src/agents/writer.js";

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

    expect(shouldRunOutlinerBakeoff("off", "key")).toBe(false);
    expect(shouldRunOutlinerBakeoff("key_chapters", "key")).toBe(true);
    expect(shouldRunOutlinerBakeoff("key_chapters", "standard")).toBe(false);
    expect(shouldRunOutlinerBakeoff("always", "standard")).toBe(true);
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
    expect(reparsed.style.craft.outlinerBakeoff).toBe("key_chapters");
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

  it("runs two-angle Outliner bake-off on key chapters, injects winning angle, skips standard chapters, and falls back gracefully on bake-off failure", async () => {
    const fx = makeFixtures();
    const cfg = createDefaultNovelConfig({
      slug: "bakeoff-test",
      title: "潮汐迷航",
      genre: "悬疑冒险",
      premise: fx.bookOutline.premise,
    });

    const validBeatsJson = (ch: number) =>
      JSON.stringify({
        chapterNumber: ch,
        volumeNumber: 1,
        title: `第${ch}章`,
        povCharacter: "林深",
        openingType: "action",
        endingType: "reveal",
        emotionalBeat: "buildup",
        conflictPattern: "正面试探",
        featuredCharacters: ["char_lin"],
        beats: [
          {
            order: 1,
            weight: "brief",
            sceneLocation: "旧船坞",
            characters: ["林深"],
            action: "截住陌生来客",
            delta: "逼对方亮明来意",
          },
          {
            order: 2,
            weight: "spotlight",
            sceneLocation: "旧船坞",
            characters: ["林深"],
            action: "拆穿破损海图背后的陷阱",
            delta: "拿到真实潮汐坐标",
          },
        ],
        doNotRecap: [],
        secretsDoNotRevealYet: [],
        foreshadowingToPlant: [],
        foreshadowingToAdvanceOrResolve: [],
        targetWordRange: [2000, 3200],
      });

    // 1. Key chapter (ch 1) runs bake-off and injects winning option B into final Outliner prompt
    const labelsRun: string[] = [];
    let finalOutlinerPrompt = "";
    const bakeoffGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        const label = req.label ?? req.role;
        labelsRun.push(label);
        if (label.startsWith("outliner:bakeoff:")) {
          return {
            content: JSON.stringify({
              options: [
                {
                  angleName: "常规盘问",
                  coreHook: "直接搜身盘问来客",
                  spotlightIdea: "船坞口简单对峙",
                  emotionalShift: "警惕到平静",
                  endingHookIdea: "来客逃走",
                  strengthsAndRisks: "稳妥但套路常见",
                },
                {
                  angleName: "借图设局反客为主",
                  coreHook: "来客以为自己占上风，却不知林深一眼看出海图少了一段暗礁线",
                  spotlightIdea: "林深不动声色故意报出假潮汐时辰，反把对方底牌炸出来",
                  emotionalShift: "隐忍防备 → 锋利反制 → 骤见旧物标记的震动",
                  endingHookIdea: "翻开海图夹层竟露出失踪大副的私章",
                  strengthsAndRisks: "反差强、记忆点足、追读拉力明显更高",
                },
              ],
              selectedIndex: 1,
              selectionReason: "方案B人物博弈更有锋芒，焦点戏记忆点与章末反转都远强于常规盘问。",
            }),
            model: "mock-chat",
            promptTokens: 300,
            completionTokens: 200,
            cacheHitTokens: 250,
            cacheMissTokens: 50,
            costUsd: 0.0003,
            latencyMs: 5,
          };
        }
        if (!label.startsWith("outline-check:")) {
          finalOutlinerPrompt = req.messages.map((m) => m.content).join("\n");
        }
        return {
          content: label.startsWith("outline-check:") ? '{"conflicts":[]}' : validBeatsJson(1),
          model: "mock-chat",
          promptTokens: 400,
          completionTokens: 300,
          cacheHitTokens: 300,
          cacheMissTokens: 100,
          costUsd: 0.0004,
          latencyMs: 5,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 700,
        totalCacheHitTokens: 550,
        totalCompletionTokens: 500,
        estimatedCostUsd: 0.0007,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const keyRes = await generateChapterBeats({
      gateway: bakeoffGateway,
      config: cfg,
      worldBible: "# 世界观\n雾海孤港。",
      styleGuide: "# 文风\n干脆有张力。",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      chapterNumber: 1,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: [],
      recentSummaries: [],
    });

    expect(labelsRun).toEqual(["outliner:bakeoff:ch-1", "outliner:ch-1", "outline-check:ch-1"]);
    expect(keyRes.bakeoff?.selectedIndex).toBe(1);
    expect(finalOutlinerPrompt).toContain("借图设局反客为主");
    expect(finalOutlinerPrompt).toContain("失踪大副的私章");

    // 2. Standard chapter (ch 7) under default `key_chapters` skips bake-off completely
    labelsRun.length = 0;
    const stdRes = await generateChapterBeats({
      gateway: bakeoffGateway,
      config: cfg,
      worldBible: "# 世界观\n雾海孤港。",
      styleGuide: "# 文风\n干脆有张力。",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      chapterNumber: 7,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: [],
      recentSummaries: [],
    });
    expect(labelsRun).toEqual(["outliner:ch-7", "outline-check:ch-7"]);
    expect(stdRes.bakeoff).toBeUndefined();

    // 3. Failed bake-off falls back cleanly without blocking chapter beats generation
    const fallbackGateway: LLMGateway = {
      ...bakeoffGateway,
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        if ((req.label ?? "").startsWith("outliner:bakeoff:")) {
          return {
            content: "not-valid-json",
            model: "mock-chat",
            promptTokens: 100,
            completionTokens: 10,
            cacheHitTokens: 0,
            cacheMissTokens: 100,
            costUsd: 0.0001,
            latencyMs: 2,
          };
        }
        return {
          content: validBeatsJson(1),
          model: "mock-chat",
          promptTokens: 400,
          completionTokens: 300,
          cacheHitTokens: 0,
          cacheMissTokens: 400,
          costUsd: 0.0004,
          latencyMs: 5,
        };
      },
    };
    const fallbackRes = await generateChapterBeats({
      gateway: fallbackGateway,
      config: cfg,
      worldBible: "# 世界观\n雾海孤港。",
      styleGuide: "# 文风\n干脆有张力。",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      chapterNumber: 1,
      timeline: fx.timeline,
      characters: fx.characters,
      foreshadowing: [],
      recentSummaries: [],
    });
    expect(fallbackRes.beats.chapterNumber).toBe(1);
    expect(fallbackRes.bakeoff).toBeUndefined();
  });

  it("forwards routeOverride from draftChapter to LLMGateway.complete", async () => {
    const fx = makeFixtures();
    let capturedRouteModel: string | undefined;
    const mockGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        capturedRouteModel = req.routeOverride?.model;
        return {
          content: "林深推开旧船坞铁门，海风卷着咸涩水汽扑面而来。",
          model: req.routeOverride?.model ?? "deepseek-chat",
          promptTokens: 200,
          completionTokens: 40,
          cacheHitTokens: 0,
          cacheMissTokens: 200,
          costUsd: 0.0002,
          latencyMs: 3,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 200,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 40,
        estimatedCostUsd: 0.0002,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    await draftChapter({
      gateway: mockGateway,
      worldBible: "# 世界观\n雾海孤港。",
      styleGuide: "# 文风\n干脆有张力。",
      bookOutline: fx.bookOutline,
      volumeOutline: fx.volumeOutline,
      volumeSummaries: [],
      beats: {
        chapterNumber: 1,
        volumeNumber: 1,
        title: "雾夜来客",
        povCharacter: "林深",
        openingType: "action",
        endingType: "reveal",
        emotionalBeat: "buildup",
        conflictPattern: "登门试探",
        featuredCharacters: ["char_lin"],
        forbiddenClosingMotifs: [],
        beats: [
          {
            order: 1,
            weight: "spotlight",
            sceneLocation: "旧船坞",
            characters: ["林深"],
            action: "截住来客",
            delta: "拿到破损海图",
          },
        ],
        doNotRecap: [],
        secretsDoNotRevealYet: [],
        foreshadowingToPlant: [],
        foreshadowingToAdvanceOrResolve: [],
        targetWordRange: [2000, 3200],
      },
      timeline: fx.timeline,
      characters: fx.characters,
      relevantForeshadowing: [],
      recentSummaries: [],
      rollingBanlist: [],
      routeOverride: {
        provider: "deepseek",
        model: "deepseek-reasoner",
        thinking: true,
        maxTokens: 16384,
      },
    });

    expect(capturedRouteModel).toBe("deepseek-reasoner");
  });
});
