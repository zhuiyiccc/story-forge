import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildStaticSystemPrefix,
  createDefaultNovelConfig,
  extractEntityWhitelist,
  formatFeaturedCharacters,
  generateStructured,
  mergeChapterStateDiff,
  resolveVolumeClosingContext,
  type BookOutline,
  type ChapterBeats,
  type CharacterState,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StateExtractionDiff,
  type UsageStats,
} from "../src/index.js";

function createStubGateway(responses: string[]): LLMGateway {
  let idx = 0;
  let usage: UsageStats = {
    totalPromptTokens: 0,
    totalCacheHitTokens: 0,
    totalCompletionTokens: 0,
    estimatedCostUsd: 0,
  };
  return {
    async complete(_req: LLMCallRequest): Promise<LLMCallResult> {
      const content = responses[idx] ?? responses[responses.length - 1] ?? "{}";
      idx += 1;
      usage = {
        totalPromptTokens: usage.totalPromptTokens + 100,
        totalCacheHitTokens: usage.totalCacheHitTokens + 40,
        totalCompletionTokens: usage.totalCompletionTokens + 50,
        estimatedCostUsd: usage.estimatedCostUsd + 0.0001,
      };
      return {
        content,
        model: "mock-model",
        promptTokens: 100,
        cacheHitTokens: 40,
        completionTokens: 50,
        estimatedCostUsd: 0.0001,
        durationMs: 5,
      };
    },
    getUsage: () => ({ ...usage }),
    loadUsage: (u) => {
      usage = { ...u };
    },
    setEventListener: () => {},
  };
}

describe("generateStructured Zod auto-repair", () => {
  const SampleSchema = z.object({
    title: z.string().min(1),
    count: z.number().int().positive(),
  });

  it("repairs invalid JSON / failing Zod fields automatically on retry", async () => {
    const gateway = createStubGateway([
      '```json\n{"title": "测试", "count": "not-a-number"}\n```',
      '{"title": "测试", "count": 3}',
    ]);

    const res = await generateStructured({
      gateway,
      role: "outliner",
      messages: [{ role: "user", content: "hi" }],
      schema: SampleSchema,
      schemaHint: '{"title": "string", "count": 1}',
    });

    expect(res.data).toEqual({ title: "测试", count: 3 });
    expect(res.repairAttempts).toBe(1);
  });
});

describe("mergeChapterStateDiff incremental ledger updates", () => {
  it("merges character updates, new characters, foreshadowing, and timeline deterministically", () => {
    const initialChars: CharacterState[] = [
      {
        id: "char_chenyan",
        name: "陈砚",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "旧码头棚屋",
        personalityCore: "冷静多疑",
        speechStyle: "短句直给，偶尔反问",
        voiceSamples: ["钥匙给你，话先说清楚。"],
        currentGoal: "查清轴承失窃案",
        inventory: ["半截黄铜钥匙"],
        knownFacts: ["周先生住院"],
        relationships: {},
        lastAppearedChapter: 0,
      },
    ];

    const beats: ChapterBeats = {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "夜雾码头",
      povCharacter: "陈砚",
      openingType: "action",
      endingType: "reveal",
      emotionalBeat: "payoff",
      conflictPattern: "信息试探",
      featuredCharacters: ["char_chenyan"],
      beats: [
        { order: 1, sceneLocation: "棚屋", characters: ["陈砚"], action: "交出钥匙", delta: "拿回三本账册" },
        { order: 2, sceneLocation: "南巷", characters: ["陈砚"], action: "甩开追兵", delta: "逃上货运慢车" },
        { order: 3, sceneLocation: "车厢", characters: ["陈砚"], action: "查看短信", delta: "得知医院已被盯上" },
      ],
      doNotRecap: ["无需重复港口背景"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: ["陌生短信发送者身份"],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2200, 3200],
    };

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "陈砚凭半截钥匙从老头处取回三本账册，躲过无牌面包车追堵跳上货运列车，收到陌生警告短信。",
        keyEvents: ["取回三本账册", "跳上货运列车脱身", "收到别回医院的陌生短信"],
        unresolvedThreads: ["陌生发信人是谁"],
      },
      characterUpdates: [
        {
          id: "char_chenyan",
          location: "货运慢车平板车厢",
          inventoryAdd: ["三本手抄账册"],
          inventoryRemove: ["半截黄铜钥匙"],
          knownFactsAdd: ["明天凌晨三点三号泊位有异常动静", "仁济医院可能已被盯上"],
          relationshipUpdates: { char_laotou: "临时交易，彼此忌惮" },
        },
      ],
      newCharacters: [
        {
          id: "char_laotou",
          name: "老钱",
          gender: "male",
          aliases: ["棚屋老头"],
          role: "supporting",
          status: "alive",
          location: "旧码头棚屋",
          personalityCore: "贪生怕死但守规矩",
          speechStyle: "市井絮叨，爱打太极",
          voiceSamples: ["穿灰大衣的多了去了，找错地方了。"],
          currentGoal: "息事宁人保住棚屋",
          inventory: [],
          knownFacts: ["陈砚取走了周先生寄存的箱子"],
          relationships: {},
        },
      ],
      newForeshadowing: [
        {
          summary: "陌生号码发来警告短信“别回仁济医院”",
          clues: ["发信人知道陈砚刚拿到账册且原计划去医院"],
          targetResolveVolume: 1,
        },
      ],
      foreshadowingUpdates: [],
      timelineAdvance: {
        daysElapsed: 0,
        newTimeOfDay: "深夜",
        majorEventNote: "陈砚夺回账册并遭无牌车截杀",
      },
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 1,
      volumeNumber: 1,
      wordCount: 2450,
      beats,
      diff,
      characters: initialChars,
      foreshadowing: [],
      timeline: { currentDay: 1, timeOfDay: "傍晚", seasonOrDate: "深秋", recentEvents: [] },
    });

    expect(merged.warnings).toHaveLength(0);
    expect(merged.characters).toHaveLength(2);
    const protag = merged.characters.find((c) => c.id === "char_chenyan")!;
    expect(protag.location).toBe("货运慢车平板车厢");
    expect(protag.inventory).toEqual(["三本手抄账册"]);
    expect(protag.knownFacts).toContain("仁济医院可能已被盯上");
    expect(protag.lastAppearedChapter).toBe(1);
    expect(merged.foreshadowing).toHaveLength(1);
    expect(merged.foreshadowing[0]?.id).toBe("fs_001");
    expect(merged.timeline.timeOfDay).toBe("深夜");
    expect(merged.chapterSummary.title).toBe("夜雾码头");
  });

  it("auto-advances currentDay when timeOfDay rolls past midnight even if daysElapsed=0", () => {
    const beats: ChapterBeats = {
      chapterNumber: 3,
      volumeNumber: 1,
      title: "次日复命",
      povCharacter: "陈砚",
      openingType: "consequence",
      endingType: "reversal",
      emotionalBeat: "buildup",
      conflictPattern: "行政施压",
      featuredCharacters: ["char_chenyan"],
      beats: [
        { order: 1, sceneLocation: "办公室", characters: ["陈砚"], action: "交报告", delta: "遭遇投诉施压" },
        { order: 2, sceneLocation: "办公室", characters: ["陈砚"], action: "递延期", delta: "申请被茶杯压湿" },
        { order: 3, sceneLocation: "走廊", characters: ["陈砚"], action: "致电恒汐", delta: "确认只剩五天" },
      ],
      doNotRecap: ["不复述冻库细节"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3200],
    };

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "陈砚次日一早回公估行复命，遭孙潜施压。",
        keyEvents: ["回行复命"],
        unresolvedThreads: [],
        closingScenePattern: "楼梯间撕掉湿延期单",
      },
      characterUpdates: [],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      timelineAdvance: {
        daysElapsed: 0, // LLM forgot to increment day
        newTimeOfDay: "上午",
      },
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 3,
      volumeNumber: 1,
      wordCount: 2200,
      beats,
      diff,
      characters: [],
      foreshadowing: [],
      timeline: { currentDay: 1, timeOfDay: "深夜", seasonOrDate: "深秋", recentEvents: [] },
    });

    expect(merged.timeline.currentDay).toBe(2);
    expect(merged.chapterSummary.closingScenePattern).toBe("楼梯间撕掉湿延期单");
    expect(merged.warnings.some((w) => w.includes("Timeline safeguard"))).toBe(true);
  });

  it("shares identical leading DeepSeek prefix cache across roles and extracts brand shortnames", () => {
    const bookOutline: BookOutline = {
      premise: "测试卖点",
      theme: "底线",
      protagonistArc: "成长",
      endingAnchor: "结局",
      volumes: [{ volumeNumber: 1, title: "卷一", chapterRange: [1, 10], goal: "目标", climax: "高潮", keyTurningPoint: "转折" }],
    };

    const pOutliner = buildStaticSystemPrefix({
      roleInstruction: "ROLE A",
      worldBible: "WORLD BIBLE TEXT",
      styleGuide: "STYLE GUIDE TEXT",
      bookOutline,
    });
    const pWriter = buildStaticSystemPrefix({
      roleInstruction: "ROLE B",
      worldBible: "WORLD BIBLE TEXT",
      styleGuide: "STYLE GUIDE TEXT",
      bookOutline,
    });

    const sharedHeaderEnd = pOutliner.indexOf("================ 当前节点职责与纪律 ================");
    expect(sharedHeaderEnd).toBeGreaterThan(50);
    expect(pOutliner.slice(0, sharedHeaderEnd)).toBe(pWriter.slice(0, sharedHeaderEnd));

    const wl = extractEntityWhitelist([], ["恒汐保险", "鸿昇港务"]);
    expect(wl).toContain("恒汐");
    expect(wl).toContain("鸿昇");
  });

  it("activates Volume Closing Mode only within volumeClosingWindow (default 1) and enforces closed finale", () => {
    const config = createDefaultNovelConfig({
      slug: "test-closing",
      title: "测试书",
      genre: "悬疑",
      premise: "测试",
      targetTotalChapters: 30,
      chaptersPerVolume: 15,
    });
    const bookOutline: BookOutline = {
      premise: "测试",
      theme: "底线",
      protagonistArc: "成长",
      endingAnchor: "结局",
      volumes: [
        { volumeNumber: 1, title: "卷一", chapterRange: [1, 15], goal: "目标1", climax: "高潮1", keyTurningPoint: "转折1" },
        { volumeNumber: 2, title: "卷二", chapterRange: [16, 30], goal: "目标2", climax: "高潮2", keyTurningPoint: "转折2" },
      ],
    };

    expect(config.volumeClosingWindow).toBe(1);
    expect(
      resolveVolumeClosingContext({ config, bookOutline, chapterNumber: 14, volumeNumber: 1 }).mode,
    ).toBe("normal");
    expect(
      resolveVolumeClosingContext({ config, bookOutline, chapterNumber: 15, volumeNumber: 1 }).mode,
    ).toBe("volume_closing");
    expect(
      resolveVolumeClosingContext({ config, bookOutline, chapterNumber: 29, volumeNumber: 2 }).mode,
    ).toBe("normal");
    expect(
      resolveVolumeClosingContext({ config, bookOutline, chapterNumber: 30, volumeNumber: 2 }).mode,
    ).toBe("book_finale");

    // Test gender rendering in character context
    const rendered = formatFeaturedCharacters(
      [
        {
          id: "char_hanmu",
          name: "韩沐",
          gender: "female",
          aliases: ["韩队"],
          role: "major",
          status: "alive",
          location: "经侦支队",
          personalityCore: "务实程序派",
          speechStyle: "短句命令式",
          voiceSamples: ["说单号。"],
          currentGoal: "立案",
          inventory: [],
          knownFacts: [],
          relationships: {},
          lastAppearedChapter: 1,
        },
      ],
      ["char_hanmu"],
    );
    expect(rendered).toContain("性别: 女");
  });
});
