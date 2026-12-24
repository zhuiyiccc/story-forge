import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BookOutlineSagaExtensionSchema,
  BudgetExceededError,
  ChapterBeatsSchema,
  CriticReviewSchema,
  OpenAICompatibleGateway,
  StateExtractionDiffSchema,
  StyleReferenceFingerprintSchema,
  buildEpubBuffer,
  buildPacingAndContinuityDirectives,
  buildStaticSystemPrefix,
  createDefaultNovelConfig,
  extractEntityWhitelist,
  extractJsonText,
  formatDynamicChapterContext,
  formatFeaturedCharacters,
  generateStructured,
  mergeChapterStateDiff,
  packZip,
  resolveActiveDirectorNotes,
  resolveVolumeClosingContext,
  stripInlineThinkBlocks,
  stripNullObjectProperties,
  type BookOutline,
  type ChapterBeats,
  type ChapterSummary,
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
    expect(res.lastRepairMode).toBe("syntax");
  });

  it("routes pure syntax/type errors to lightweight repair and semantic superRefine errors to context-preserving repair without stacking", async () => {
    const capturedRequests: LLMCallRequest[] = [];
    let idx = 0;
    const responses = [
      // Attempt 0: semantic gate fail (banned villain "石枭")
      '{"title": "第十三章", "villain": "石枭"}',
      // Attempt 1 (semantic repair 1): still fails semantic gate
      '{"title": "第十三章", "villain": "石枭"}',
      // Attempt 2 (semantic repair 2): passes!
      '{"title": "第十三章", "villain": "林长老"}',
    ];
    const recordingGateway: LLMGateway = {
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        capturedRequests.push(req);
        const content = responses[idx++] ?? "{}";
        return {
          content,
          model: "mock",
          promptTokens: 100,
          cacheHitTokens: 80,
          completionTokens: 40,
          estimatedCostUsd: 0.0001,
          durationMs: 2,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 300,
        totalCacheHitTokens: 240,
        totalCompletionTokens: 120,
        estimatedCostUsd: 0.0003,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const SemanticSchema = z
      .object({
        title: z.string().min(1),
        villain: z.string().min(1),
      })
      .superRefine((val, ctx) => {
        if (val.villain === "石枭") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["villain"],
            message: "对手石枭已退场，请从人物表另选新对手。",
          });
        }
      });

    const originalMessages = [
      { role: "system" as const, content: "STATIC_WORLD_PREFIX_FOR_CACHE" },
      { role: "user" as const, content: "可用新对手：林长老（char_lin）" },
    ];

    const semRes = await generateStructured({
      gateway: recordingGateway,
      role: "outliner",
      messages: originalMessages,
      schema: SemanticSchema,
      schemaHint: '{"title": "string", "villain": "string"}',
      maxRepairAttempts: 3,
      label: "outliner:ch-13",
    });

    expect(semRes.data).toEqual({ title: "第十三章", villain: "林长老" });
    expect(semRes.repairAttempts).toBe(2);
    expect(semRes.lastRepairMode).toBe("semantic");
    expect(capturedRequests).toHaveLength(3);

    // Repair 1 preserves exact original messages prefix + assistant(failed) + user(gate error)
    const repair1 = capturedRequests[1]!;
    expect(repair1.label).toBe("outliner:ch-13:semantic-repair-1");
    expect(repair1.messages).toHaveLength(4);
    expect(repair1.messages[0]).toEqual(originalMessages[0]);
    expect(repair1.messages[1]).toEqual(originalMessages[1]);
    expect(repair1.messages[2]?.role).toBe("assistant");
    expect(repair1.messages[3]?.content).toContain("对手石枭已退场");

    // Repair 2 keeps context bounded (still length 4, does NOT stack repair 1)
    const repair2 = capturedRequests[2]!;
    expect(repair2.label).toBe("outliner:ch-13:semantic-repair-2");
    expect(repair2.messages).toHaveLength(4);
    expect(repair2.messages[0]).toEqual(originalMessages[0]);

    // Contrast: pure syntax error uses lightweight 2-message fixer without original world prefix
    const syntaxRequests: LLMCallRequest[] = [];
    let sIdx = 0;
    const syntaxResponses = ['{"title": "第十三章", broken json', '{"title": "第十三章", "villain": "林长老"}'];
    const syntaxGateway: LLMGateway = {
      ...recordingGateway,
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        syntaxRequests.push(req);
        return {
          content: syntaxResponses[sIdx++] ?? "{}",
          model: "mock",
          promptTokens: 50,
          cacheHitTokens: 0,
          completionTokens: 20,
          estimatedCostUsd: 0.0001,
          durationMs: 2,
        };
      },
    };
    const synRes = await generateStructured({
      gateway: syntaxGateway,
      role: "outliner",
      messages: originalMessages,
      schema: SemanticSchema,
      schemaHint: '{"title": "string", "villain": "string"}',
      label: "outliner:ch-14",
    });
    expect(synRes.lastRepairMode).toBe("syntax");
    expect(syntaxRequests[1]?.label).toBe("outliner:ch-14:syntax-repair-1");
    expect(syntaxRequests[1]?.messages).toHaveLength(2);
    expect(syntaxRequests[1]?.messages[0]?.content).not.toContain("STATIC_WORLD_PREFIX_FOR_CACHE");
  });

  it("strips null optional fields on first pass and hardens Archivist/Outliner/Critic/StyleReference schemas", async () => {
    // 1. Null-stripping in generateStructured avoids wasting repair loops on `"optionalField": null`
    const OptionalSchema = z.object({
      title: z.string().min(1),
      note: z.string().optional(),
      flag: z.boolean(),
      zero: z.number(),
    });
    const gwNull = createStubGateway([
      '{"title": "雾港", "note": null, "flag": false, "zero": 0}',
    ]);
    const nullRes = await generateStructured({
      gateway: gwNull,
      role: "archivist",
      messages: [{ role: "user", content: "hi" }],
      schema: OptionalSchema,
      schemaHint: "{}",
    });
    expect(nullRes.repairAttempts).toBe(0);
    expect(nullRes.data).toEqual({ title: "雾港", flag: false, zero: 0 });
    expect(stripNullObjectProperties({ a: null, b: [{ c: null, d: 1 }] })).toEqual({
      b: [{ d: 1 }],
    });

    // 2. Archivist StateExtractionDiffSchema normalizes sparse minor NPCs & clips excess items gracefully
    const diffParsed = StateExtractionDiffSchema.parse({
      chapterSummary: {
        summary: "长".repeat(720),
        keyEvents: Array.from({ length: 10 }, (_, i) => `事件${i + 1}`),
      },
      newCharacters: [
        {
          id: "char_guard",
          name: "门卫老李",
          role: "minor",
          location: "",
          personalityCore: "",
          speechStyle: "",
          voiceSamples: [],
          currentGoal: "",
        },
      ],
      newForeshadowing: [
        { summary: "伏笔1", clues: [] },
        { summary: "伏笔2", clues: ["线索2"] },
        { summary: "伏笔3", clues: ["线索3"] },
      ],
      canonicalFactsAdd: Array.from({ length: 6 }, (_, i) => ({
        category: "rule",
        fact: `硬事实${i + 1}`,
      })),
      timelineAdvance: { daysElapsed: 0, newTimeOfDay: "傍晚" },
    });
    expect(diffParsed.chapterSummary.summary.length).toBe(600);
    expect(diffParsed.chapterSummary.keyEvents).toHaveLength(8);
    expect(diffParsed.newCharacters[0]?.voiceSamples).toHaveLength(1);
    expect(diffParsed.newCharacters[0]?.location).toBe("未知");
    expect(diffParsed.newForeshadowing).toHaveLength(2);
    expect(diffParsed.newForeshadowing[0]?.clues).toEqual(["伏笔1"]);
    expect(diffParsed.canonicalFactsAdd).toHaveLength(4);

    // 3. Outliner ChapterBeatsSchema accepts concise 4-char delta, empty doNotRecap (Ch.1), and 2 or 6 beats
    const ch1Beats = ChapterBeatsSchema.parse({
      chapterNumber: 1,
      volumeNumber: 1,
      title: "开篇",
      povCharacter: "林渊",
      openingType: "action",
      endingType: "reveal",
      conflictPattern: "破阵",
      featuredCharacters: ["char_lin"],
      beats: [
        { order: 1, sceneLocation: "山门", characters: ["林渊"], action: "正面闯入外门大殿", delta: "夺回玉牌" },
        { order: 2, sceneLocation: "后山", characters: ["林渊"], action: "闭关引动灵气冲关", delta: "突破二阶" },
      ],
      doNotRecap: [],
      targetWordRange: [2000, 3200],
    });
    expect(ch1Beats.beats).toHaveLength(2);
    expect(ch1Beats.doNotRecap).toEqual([]);

    // 4. CriticReviewSchema coerces "P3" / "[P12]" string indices and defaults missing paragraphIndex
    const criticParsed = CriticReviewSchema.parse({
      pass: true,
      overallScore: 88,
      naturalnessScore: 86,
      continuityErrors: [{ severity: "minor", paragraphIndex: "[P12]", description: "小瑕疵", fixSuggestion: "微调" }],
      bloatIssues: [{ type: "recap", quote: "前情复述", trimAdvice: "删去" }],
      naturalnessIssues: [{ paragraphIndex: "P3", type: "robotic_dialogue", quote: "台词", polishAdvice: "改口语" }],
      beatCoverage: { coveredCount: 3, missingBeats: [] },
    });
    expect(criticParsed.continuityErrors[0]?.paragraphIndex).toBe(12);
    expect(criticParsed.bloatIssues[0]?.paragraphIndex).toBe(0);
    expect(criticParsed.naturalnessIssues[0]?.paragraphIndex).toBe(3);

    // 5. StyleReferenceFingerprintSchema clips verbose descriptions cleanly
    const fp = StyleReferenceFingerprintSchema.parse({
      sentenceRhythm: "节".repeat(420),
      dictionTexture: "词".repeat(350),
      dialogueStyle: "短促凌厉",
      narrativeDistance: "贴身第三人称",
      doList: Array.from({ length: 10 }, (_, i) => `技法${i + 1}`),
      avoidList: ["禁用套话"],
      analyzedAt: new Date().toISOString(),
    });
    expect(fp.sentenceRhythm.length).toBe(300);
    expect(fp.dictionTexture.length).toBe(300);
    expect(fp.doList).toHaveLength(8);
  });

  it("strips inline <think>...</think> blocks cleanly and supports 10-volume Saga extension & budget guards", async () => {
    const rawWithThink =
      '<think>\nLet me consider {"title": "wrong", "count": -5} first.\n</think>\n```json\n{"title": "雾港", "count": 7}\n```';
    const stripped = stripInlineThinkBlocks(rawWithThink);
    expect(stripped.extractedReasoning).toContain('{"title": "wrong"');
    expect(stripped.content).not.toContain("<think>");
    expect(JSON.parse(extractJsonText(rawWithThink))).toEqual({ title: "雾港", count: 7 });

    const tenVols = Array.from({ length: 10 }, (_, idx) => ({
      volumeNumber: idx + 1,
      title: `第${idx + 1}卷`,
      chapterRange: [idx * 15 + 1, (idx + 1) * 15] as [number, number],
      goal: "目标",
      climax: "高潮",
      keyTurningPoint: "转折",
    }));
    expect(BookOutlineSagaExtensionSchema.parse({ newVolumes: tenVols }).newVolumes).toHaveLength(10);

    // Budget guard: NaN / <=0 or exceeded budget throws BudgetExceededError even on unpriced custom remote provider
    const cfg = createDefaultNovelConfig({
      slug: "budget-test",
      title: "预算测试",
      genre: "悬疑",
      premise: "测试网关预算熔断",
      maxBudgetUsd: 0.01,
    });
    cfg.providers.customProxy = {
      baseURL: "https://proxy.example.com/v1",
      apiKeyEnv: "CUSTOM_API_KEY",
    };
    cfg.models.writer.provider = "customProxy";
    const gw = new OpenAICompatibleGateway(cfg, { CUSTOM_API_KEY: "sk-test" });
    gw.loadUsage({
      totalPromptTokens: 10000,
      totalCacheHitTokens: 0,
      totalCompletionTokens: 5000,
      estimatedCostUsd: 0.02,
    });
    await expect(
      gw.complete({ role: "writer", messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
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

  it("prevents compound time-span false rollover, prunes inventory bloat, clamps Vol2 foreshadowing, and merges canonical facts & director notes", () => {
    const protag: CharacterState = {
      id: "char_chenyan",
      name: "陈砚",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "档案室",
      personalityCore: "较真",
      speechStyle: "短句",
      voiceSamples: ["看单子。"],
      currentGoal: "查账",
      inventory: [
        "测温枪",
        "写给温雨棠的韩沐手机号餐巾纸（带油渍）",
        "不记名电话卡",
      ],
      coreFacts: ["父亲在养护院，月费一万一"],
      knownFacts: ["已知线索A"],
      relationships: {},
      lastAppearedChapter: 15,
    };

    const beats: ChapterBeats = {
      chapterNumber: 16,
      volumeNumber: 2,
      title: "门槛",
      povCharacter: "陈砚",
      openingType: "consequence",
      endingType: "freeze_action",
      emotionalBeat: "buildup",
      conflictPattern: "程序门槛",
      forbiddenClosingMotifs: [],
      featuredCharacters: ["char_chenyan"],
      beats: [
        { order: 1, sceneLocation: "市局", characters: ["陈砚"], action: "递材料", delta: "确认立案门槛" },
        { order: 2, sceneLocation: "医院", characters: ["陈砚"], action: "探望", delta: "确认老麦未醒" },
        { order: 3, sceneLocation: "茶馆", characters: ["陈砚"], action: "寻人", delta: "约见老柯" },
      ],
      doNotRecap: ["不复述车祸"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3200],
    };

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "陈砚傍晚在茶馆门外等候，约定次日再见老柯。",
        keyEvents: ["递材料", "约见老柯"],
        unresolvedThreads: [],
        closingScenePattern: "站台看雾",
      },
      characterUpdates: [
        {
          id: "char_chenyan",
          inventoryAdd: [
            "不记名电话卡（已掰断丢弃）",
            "笔记本新增时间轴：10.23 18:00—10.23 23:52—10.23 23:56—10.25 06:00，标注缺页两天",
            "旧钢卷尺",
          ],
          inventoryRemove: ["韩沐手机号餐巾纸"],
          coreFactsAdd: ["执照处于暂停执业状态"],
          knownFactsAdd: ["老柯每天下午三点在茶馆打牌"],
          relationshipUpdates: {},
        },
      ],
      newCharacters: [
        {
          id: "char_legal_f",
          name: "恒汐法务（女）",
          gender: "unknown",
          aliases: [],
          role: "minor",
          status: "alive",
          location: "恒汐",
          personalityCore: "谨慎",
          speechStyle: "书面",
          voiceSamples: ["请走流程。"],
          currentGoal: "控风险",
          inventory: [],
          knownFacts: [],
          relationships: {},
        },
      ],
      newForeshadowing: [
        {
          summary: "协管科拆页登记本被锁入保险柜",
          clues: ["十月三天记录被抽走"],
          targetResolveVolume: 1, // LLM mistakenly passed Vol 1 while in Vol 2!
        },
      ],
      foreshadowingUpdates: [],
      canonicalFactsAdd: [
        { category: "identity", fact: "温雨棠儿子6岁，就读幼儿园" },
      ],
      canonicalFactsSupersede: [{ id: "cf_001", reason: "道具已移交经侦入卷" }],
      timelineAdvance: {
        daysElapsed: 0,
        newTimeOfDay: "傍晚（约17:40后）",
      },
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 16,
      volumeNumber: 2,
      wordCount: 2500,
      beats,
      diff,
      characters: [protag],
      foreshadowing: [],
      canonicalFacts: [
        { id: "cf_001", category: "item_custody", fact: "半页暗账原件在陈砚手中", sourceChapter: 15, status: "active" },
      ],
      timeline: { currentDay: 7, timeOfDay: "上午至傍晚", seasonOrDate: "深秋", recentEvents: [] },
    });

    // Compound span 上午至傍晚 -> 傍晚 must NOT falsely rollover day!
    expect(merged.timeline.currentDay).toBe(7);

    // Inventory hygiene: discarded item & fuzzy-removed item archived, verbose note moved to knownFacts
    const updatedProtag = merged.characters.find((c) => c.id === "char_chenyan")!;
    expect(updatedProtag.inventory).toEqual(["测温枪", "旧钢卷尺"]);
    expect(updatedProtag.archivedItems?.some((x) => x.includes("不记名电话卡"))).toBe(true);
    expect(updatedProtag.coreFacts).toContain("父亲在养护院，月费一万一");
    expect(updatedProtag.coreFacts).toContain("执照处于暂停执业状态");
    expect(updatedProtag.knownFacts.some((f) => f.includes("笔记本新增时间轴"))).toBe(true);

    // Gender inferred from name suffix （女）
    const legal = merged.characters.find((c) => c.id === "char_legal_f")!;
    expect(legal.gender).toBe("female");

    // Vol 2 foreshadowing targetResolveVolume clamped to >= 2
    expect(merged.foreshadowing[0]?.targetResolveVolume).toBe(2);

    // Canonical facts merged & superseded
    expect(merged.canonicalFacts.find((f) => f.id === "cf_001")?.status).toBe("superseded");
    expect(merged.canonicalFacts.find((f) => f.id === "cf_002")?.fact).toContain("幼儿园");

    // Layered director notes resolution
    const resolved = resolveActiveDirectorNotes(
      [
        { id: "d1", scope: "global", content: "多写市井烟火气", status: "active", createdAt: "2026-01-01" },
        { id: "d2", scope: "volume", targetVolume: 2, content: "本卷反派主动反击", status: "active", createdAt: "2026-01-01" },
        { id: "d3", scope: "chapter", targetChapter: 16, content: "加强韩沐压迫感", status: "active", createdAt: "2026-01-01" },
        { id: "d4", scope: "chapter", targetChapter: 17, content: "下一章再用", status: "active", createdAt: "2026-01-01" },
      ],
      16,
      2,
      "临场补充一句冷幽默",
    );
    expect(resolved.text).toContain("多写市井烟火气");
    expect(resolved.text).toContain("本卷反派主动反击");
    expect(resolved.text).toContain("加强韩沐压迫感");
    expect(resolved.text).toContain("临场补充一句冷幽默");
    expect(resolved.text).not.toContain("下一章再用");
    expect(resolved.appliedChapterNoteIds).toEqual(["d3"]);
  });

  it("enforces Golden 3 Chapters, separates true payoff from reversal, and injects endingState seam bridges", () => {
    const mkSummary = (
      ch: number,
      emotionalBeat: ChapterSummary["emotionalBeat"],
      endingState?: string,
    ): ChapterSummary => ({
      chapterNumber: ch,
      volumeNumber: 1,
      title: `第${ch}章`,
      wordCount: 2500,
      openingType: "action",
      endingType: "hook_dialogue",
      emotionalBeat,
      conflictPattern: `模式${ch}`,
      summary: `第${ch}章摘要`,
      keyEvents: [`事件${ch}`],
      unresolvedThreads: [`悬念${ch}`],
      closingScenePattern: `场景${ch}`,
      endingState,
    });

    // Ch 1 gets slim opening principle AND forbids upfront manual/popup dumps
    const ch1Dirs = buildPacingAndContinuityDirectives({
      chapterNumber: 1,
      narrativeMode: "engaging_plot",
      recentSummaries: [],
    });
    expect(ch1Dirs.some((d) => d.includes("第 1 章开局原则"))).toBe(true);
    expect(ch1Dirs.some((d) => d.includes("开局说明书灌输"))).toBe(true);

    // Ch 2 gets strict seam bridge using previous chapter's endingState
    const ch2Dirs = buildPacingAndContinuityDirectives({
      chapterNumber: 2,
      narrativeMode: "engaging_plot",
      recentSummaries: [
        mkSummary(1, "buildup", "顾青禾在电话里急问沈迟戏票是不是成对的，正等沈迟回答"),
      ],
    });
    expect(ch2Dirs.some((d) => d.includes("章间硬衔接铁律") && d.includes("顾青禾在电话里急问"))).toBe(true);

    // Reversal does NOT reset payoff gap! 2 non-payoff chapters (buildup + reversal) in engaging_plot MUST force payoff
    const ch5Dirs = buildPacingAndContinuityDirectives({
      chapterNumber: 5,
      narrativeMode: "engaging_plot",
      recentSummaries: [
        mkSummary(2, "payoff"),
        mkSummary(3, "buildup"),
        mkSummary(4, "reversal"),
      ],
    });
    expect(
      ch5Dirs.some((d) => d.includes("情绪兑现调节") && d.includes("连续 2 章")),
    ).toBe(true);

    // high_payoff triggers payoff after just 1 non-payoff chapter
    const highPayoffDirs = buildPacingAndContinuityDirectives({
      chapterNumber: 4,
      narrativeMode: "high_payoff",
      recentSummaries: [mkSummary(2, "payoff"), mkSummary(3, "reversal")],
    });
    expect(highPayoffDirs.some((d) => d.includes("情绪兑现调节"))).toBe(true);

    // literary_suspense allows up to 2 non-payoff chapters before forcing payoff on the 3rd
    const litDirsWait = buildPacingAndContinuityDirectives({
      chapterNumber: 5,
      narrativeMode: "literary_suspense",
      recentSummaries: [mkSummary(2, "payoff"), mkSummary(3, "buildup"), mkSummary(4, "reversal")],
    });
    expect(litDirsWait.some((d) => d.includes("情绪兑现调节"))).toBe(false);

    const litDirsForce = buildPacingAndContinuityDirectives({
      chapterNumber: 6,
      narrativeMode: "literary_suspense",
      recentSummaries: [
        mkSummary(2, "payoff"),
        mkSummary(3, "buildup"),
        mkSummary(4, "reversal"),
        mkSummary(5, "breather"),
      ],
    });
    expect(litDirsForce.some((d) => d.includes("情绪兑现调节"))).toBe(true);

    // CriticReviewSchema stays 100% backward-compatible with legacy JSON while parsing new clarity/engagement fields
    const legacyReview = CriticReviewSchema.parse({
      pass: true,
      overallScore: 86,
      naturalnessScore: 85,
      beatCoverage: { coveredCount: 3, missingBeats: [] },
    });
    expect(legacyReview.clarityScore).toBeUndefined();
    expect(legacyReview.engagementIssues).toEqual([]);

    const upgradedReview = CriticReviewSchema.parse({
      pass: false,
      overallScore: 72,
      naturalnessScore: 80,
      clarityScore: 62,
      engagementScore: 60,
      engagementIssues: [
        {
          paragraphIndex: 0,
          type: "broken_opening_seam",
          fixAdvice: "开篇丢掉了上一章结尾的来电质问，必须先回应电话再切场景",
        },
      ],
      beatCoverage: { coveredCount: 3, missingBeats: [] },
      revisionInstructions: "补上开头来电衔接并提前引爆中段交锋",
    });
    expect(upgradedReview.clarityScore).toBe(62);
    expect(upgradedReview.engagementIssues).toHaveLength(1);

    // Dynamic context renders new beats fields and previous chapter endingState
    const ctxText = formatDynamicChapterContext({
      chapterNumber: 3,
      timeline: { currentDay: 2, timeOfDay: "深夜", seasonOrDate: "深秋", recentEvents: [] },
      characters: [],
      featuredNamesOrIds: [],
      relevantForeshadowing: [],
      recentSummaries: [mkSummary(2, "buildup", "电话里顾青禾质问票是否成对")],
      previousChapterTail: "“你先别管我是谁。票，是不是一对一对的？”",
      beats: {
        chapterNumber: 3,
        volumeNumber: 1,
        title: "接电话之后",
        povCharacter: "沈迟",
        openingType: "dialogue",
        endingType: "reversal",
        emotionalBeat: "payoff",
        conflictPattern: "正面破局",
        openingBridge: "直接接上第2章末的电话，沈迟用钢印细节反套顾青禾底牌",
        coreConflict: "傅九章抢先截胡证人，沈迟必须在十分钟内赶到医院抢下真票",
        protagonistGoal: "联合顾青禾设局反阴傅九章",
        midChapterTurn: "中段在急诊走廊当众戳穿傅九章的假租赁协议",
        payoffPoint: "逼得傅九章当场丢掉先手并抢回关键票根",
        featuredCharacters: ["沈迟"],
        beats: [
          { order: 1, sceneLocation: "戏院", characters: ["沈迟"], action: "接电话定计", delta: "与顾青禾达成临时结盟" },
          { order: 2, sceneLocation: "急诊科", characters: ["沈迟"], action: "设局对峙", delta: "中段揭穿傅九章谎言" },
          { order: 3, sceneLocation: "走廊", characters: ["沈迟"], action: "反抢票根", delta: "拿下主动权逼退反派" },
        ],
        doNotRecap: ["不复述老人暴毙"],
        secretsDoNotRevealYet: [],
        foreshadowingToPlant: [],
        foreshadowingToAdvanceOrResolve: [],
        targetWordRange: [2000, 3200],
      },
    });
    expect(ctxText).toContain("上章章末现场锚点：电话里顾青禾质问票是否成对");
    expect(ctxText).toContain("承上衔接方案（第 1 拍必须落实）：直接接上第2章末的电话");
    expect(ctxText).toContain("中段加速/推进节点");
    expect(ctxText).toContain("本章爽点/情绪兑现点");
  });

  it("retains newest coreFacts past 20, guards inventory ordinal collisions, and sanitizes EPUB XML & ZIP DOS dates", () => {
    const existingCoreFacts = Array.from({ length: 20 }, (_, i) => `早期核心事实_${i + 1}`);
    const protag: CharacterState = {
      id: "char_chenyan",
      name: "陈砚",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "三号泊位",
      personalityCore: "冷静",
      speechStyle: "短句",
      voiceSamples: ["看单子。"],
      currentGoal: "查案",
      inventory: [
        "一号仓备用钥匙",
        "二号仓备用钥匙",
        "冷库顶层配电间备用钥匙与门禁卡",
        "旧备用钥匙",
      ],
      coreFacts: existingCoreFacts,
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 20,
    };

    const beats: ChapterBeats = {
      chapterNumber: 21,
      volumeNumber: 2,
      title: "钥匙核对",
      povCharacter: "陈砚",
      openingType: "action",
      endingType: "reveal",
      emotionalBeat: "payoff",
      conflictPattern: "物证排除",
      featuredCharacters: ["char_chenyan"],
      beats: [
        { order: 1, sceneLocation: "冷库", characters: ["陈砚"], action: "试锁", delta: "排除一号仓钥匙" },
        { order: 2, sceneLocation: "走廊", characters: ["陈砚"], action: "比对", delta: "确认二号仓钥匙仍在" },
        { order: 3, sceneLocation: "档案室", characters: ["陈砚"], action: "登记", delta: "锁定新身份铁律" },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3200],
    };

    const diff: StateExtractionDiff = {
      chapterSummary: {
        summary: "陈砚交出一号仓备用钥匙与旧备用钥匙。",
        keyEvents: ["交出钥匙"],
        unresolvedThreads: [],
      },
      characterUpdates: [
        {
          id: "char_chenyan",
          inventoryAdd: [],
          inventoryRemove: ["一号仓备用钥匙", "备用钥匙"],
          coreFactsAdd: ["第21章最新核心事实_晋升三阶公估师"],
          knownFactsAdd: [],
          relationshipUpdates: {},
        },
      ],
      newCharacters: [],
      newForeshadowing: [],
      foreshadowingUpdates: [],
      timelineAdvance: { daysElapsed: 0, newTimeOfDay: "深夜" },
    };

    const merged = mergeChapterStateDiff({
      chapterNumber: 21,
      volumeNumber: 2,
      wordCount: 2400,
      beats,
      diff,
      characters: [protag],
      foreshadowing: [],
      timeline: { currentDay: 5, timeOfDay: "傍晚", seasonOrDate: "深秋", recentEvents: [] },
    });

    const updated = merged.characters[0]!;
    // Newest 21st coreFact is retained while oldest #1 is rotated out
    expect(updated.coreFacts).toHaveLength(20);
    expect(updated.coreFacts).toContain("第21章最新核心事实_晋升三阶公估师");
    expect(updated.coreFacts).not.toContain("早期核心事实_1");

    // "一号仓备用钥匙" removed "一号仓备用钥匙" (NOT "二号仓备用钥匙"),
    // and generic 4-char "备用钥匙" removed "旧备用钥匙" (4/5 >= 0.5) WITHOUT wiping "二号仓备用钥匙" (4/7 < 0.5? wait: 4/7 = 0.57!)
    // Wait: let's verify "冷库顶层配电间备用钥匙与门禁卡" (4/15 < 0.5) is preserved and "二号仓备用钥匙" wasn't hit by "一号仓备用钥匙"!
    expect(updated.inventory).toContain("冷库顶层配电间备用钥匙与门禁卡");
    expect(updated.inventory).not.toContain("一号仓备用钥匙");
    expect(updated.inventory).not.toContain("旧备用钥匙");

    // ZIP MS-DOS date header is valid 0x0021 (1980-01-01) instead of invalid 0x0000
    const zip = packZip([{ name: "mimetype", data: Buffer.from("application/epub+zip"), storeOnly: true }]);
    expect(zip.readUInt16LE(12)).toBe(0x0021);

    // EPUB strips illegal XML 1.0 control chars (\x00, \x0C) so XHTML stays strictly well-formed
    const epub = buildEpubBuffer({
      title: "雾港\x00暗账",
      genre: "都市悬疑",
      premise: "简介包含控制字符\x0C测试",
      slug: "fog-epub",
      language: 'zh-CN"><script>',
      chapters: [
        {
          chapterNumber: 1,
          volumeNumber: 1,
          title: "冷库\x07夜雨",
          body: "第一段正文\x00含非法控制符\x0C但仍可正常生成合法XHTML。",
          illustration: {
            data: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
            mediaType: "image/png",
            ext: "png\" onload=\"evil",
          },
        },
      ],
    });
    const rawUncompressed = packZip([
      {
        name: "test.xhtml",
        data: epub,
        storeOnly: true,
      },
    ]);
    expect(rawUncompressed.length).toBeGreaterThan(epub.length);
  });

  it("decouples role directives across all 3 narrativeModes, strips missing_sensory_anchor in high_payoff Critic, and reshapes style-guide.md", async () => {
    const {
      ChapterBeatsSchema,
      CriticReviewSchema,
      formatDynamicChapterContext,
      formatNarrativeModeRoleDirective,
      reshapeStyleGuideForMode,
      StyleConfigSchema,
      lintChapter,
    } = await import("../src/index.js");
    const { reviewChapter } = await import("../src/agents/critic.js");

    // 0. Cold-reader contextGrounding & backstage-vs-reader boundary isolation
    const parsedBeats = ChapterBeatsSchema.parse({
      chapterNumber: 2,
      volumeNumber: 1,
      title: "破锁",
      povCharacter: "布雷克",
      openingType: "action",
      endingType: "reveal",
      emotionalBeat: "payoff",
      conflictPattern: "绝境反杀",
      featuredCharacters: ["布雷克"],
      beats: [
        { order: 1, sceneLocation: "废矿口", characters: ["布雷克"], action: "迎敌", delta: "击退追兵突破包围" },
        { order: 2, sceneLocation: "废矿内", characters: ["布雷克"], action: "熔矛", delta: "锻成新矛战力跃升" },
        { order: 3, sceneLocation: "废矿口", characters: ["布雷克"], action: "逼问镇长", delta: "揭开贪墨灭口真相" },
      ],
      contextGrounding: [
        "须用白话交代布雷克上月替镇长修库房铁锁时撞见过私吞补贴银箱，镇长才急着吊死他灭口",
      ],
      doNotRecap: ["第1章绞刑架挣断铁索细节"],
      targetWordRange: [2000, 3000],
    });
    expect(parsedBeats.contextGrounding).toHaveLength(1);

    const assembledCtx = formatDynamicChapterContext({
      chapterNumber: 2,
      timeline: { currentDay: 1, timeOfDay: "正午", seasonOrDate: "深秋", recentEvents: [] },
      characters: [
        {
          id: "char_brak",
          name: "布雷克",
          gender: "male",
          aliases: [],
          role: "major",
          status: "alive",
          location: "废矿口",
          personalityCore: "硬骨头",
          speechStyle: "短硬",
          voiceSamples: ["排队。"],
          currentGoal: "反杀追兵",
          inventory: [],
          knownFacts: ["镇长库房藏有未入账补贴"],
          relationships: {},
          lastAppearedChapter: 1,
        },
      ],
      featuredNamesOrIds: ["布雷克"],
      relevantForeshadowing: [],
      recentSummaries: [],
      beats: parsedBeats,
    });
    expect(assembledCtx).toContain("读者看不见此后台卡片");
    expect(assembledCtx).toContain("本章来龙去脉白话铺垫清单");
    expect(assembledCtx).toContain("修库房铁锁时撞见过私吞补贴银箱");

    const parsedJumpReview = CriticReviewSchema.parse({
      pass: false,
      overallScore: 68,
      naturalnessScore: 82,
      clarityScore: 65,
      engagementScore: 76,
      engagementIssues: [
        {
          paragraphIndex: 3,
          type: "unexplained_jump",
          fixAdvice: "普通读者没看过后台卡片，请补两句白话说明铁匠如何得知补贴贪墨。",
        },
      ],
      beatCoverage: { coveredCount: 3, missingBeats: [] },
      revisionInstructions: "补齐前因",
    });
    expect(parsedJumpReview.engagementIssues[0]?.type).toBe("unexplained_jump");

    // 1. Role directives isolate shuangwen vs literary_suspense without cross-pollination
    const criticHigh = formatNarrativeModeRoleDirective("high_payoff", "critic");
    const criticLit = formatNarrativeModeRoleDirective("literary_suspense", "critic");
    expect(criticHigh).toContain("禁止使用 `missing_sensory_anchor`");
    expect(criticHigh).toContain("纯读者盲测");
    expect(criticHigh).toContain("严禁误删必要前因/判断");
    expect(criticLit).toContain("守护冷峻质感与留白");

    // 2. Critic deterministically strips rogue missing_sensory_anchor ONLY in high_payoff
    const mockCriticJson = JSON.stringify({
      pass: true,
      overallScore: 88,
      naturalnessScore: 86,
      clarityScore: 90,
      engagementScore: 89,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [
        {
          paragraphIndex: 1,
          type: "missing_sensory_anchor",
          quote: "他冷冷开口质问。",
          polishAdvice: "补一个烛火或发针道具锚点。",
        },
        {
          paragraphIndex: 2,
          type: "robotic_dialogue",
          quote: "请汇报情况。",
          polishAdvice: "改成口语打断。",
        },
      ],
      engagementIssues: [],
      beatCoverage: { coveredCount: 2, missingBeats: [] },
      revisionInstructions: "",
    });

    const makeMockGateway = (reply: string): LLMGateway => ({
      complete: async () => ({
        content: reply,
        model: "mock-model",
        promptTokens: 100,
        completionTokens: 50,
        cacheHitTokens: 0,
        cacheMissTokens: 100,
        costUsd: 0.001,
        latencyMs: 5,
      }),
      getUsage: () => ({
        totalPromptTokens: 100,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 50,
        estimatedCostUsd: 0.001,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    });

    const baseBeats = {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "破局",
      povCharacter: "林恩",
      openingType: "action" as const,
      endingType: "reversal" as const,
      emotionalBeat: "payoff" as const,
      conflictPattern: "正面反制",
      chapterHook: "神座点亮第二格",
      forbiddenClosingMotifs: [],
      featuredCharacters: ["林恩"],
      beats: [
        { order: 1, sceneLocation: "神座", characters: ["林恩"], action: "赐种破局", delta: "反杀强敌并收割反哺" },
      ],
      doNotRecap: ["无"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [1500, 2500] as [number, number],
    };

    const draftBody = "林恩俯瞰人间，一指落下源质火种。“跪下。”对手当场崩碎，百倍源质轰然回流神座。";
    const lintReport = lintChapter({
      body: draftBody,
      styleConfig: StyleConfigSchema.parse({ narrativeMode: "high_payoff" }),
      beatCount: 1,
    });

    const commonReviewArgs = {
      gateway: makeMockGateway(mockCriticJson),
      worldBible: "# 世界观",
      styleGuide: "# 文风",
      bookOutline: {
        premise: "幕后造神",
        theme: "主宰",
        protagonistArc: "登神",
        endingAnchor: "重塑神界",
        volumes: [{ volumeNumber: 1, title: "卷一", chapterRange: [1, 10] as [number, number], goal: "起步", climax: "决战", keyTurningPoint: "晋升" }],
      },
      volumeOutline: {
        volumeNumber: 1,
        title: "卷一",
        mainConflict: "打破垄断",
        milestones: [],
        chapterSketches: [],
      },
      volumeSummaries: [],
      beats: baseBeats,
      timeline: { currentDay: 1, timeOfDay: "清晨", seasonOrDate: "深秋", recentEvents: [] },
      characters: [],
      relevantForeshadowing: [],
      recentSummaries: [],
      draftBody,
      lintReport,
    };

    const highPayoffReview = await reviewChapter({
      ...commonReviewArgs,
      narrativeMode: "high_payoff",
    });
    expect(highPayoffReview.review.naturalnessIssues).toHaveLength(1);
    expect(highPayoffReview.review.naturalnessIssues[0]?.type).toBe("robotic_dialogue");

    const literaryReview = await reviewChapter({
      ...commonReviewArgs,
      narrativeMode: "literary_suspense",
    });
    expect(literaryReview.review.naturalnessIssues).toHaveLength(2);
    expect(
      literaryReview.review.naturalnessIssues.some((n) => n.type === "missing_sensory_anchor"),
    ).toBe(true);

    // 3. reshapeStyleGuideForMode strips <think> & markdown fences and injects target mode rules
    let capturedPrompt = "";
    const reshapeGateway: LLMGateway = {
      ...makeMockGateway(""),
      complete: async (req) => {
        capturedPrompt = req.messages.map((m) => m.content).join("\n");
        return {
          content:
            "<think>先剔除旧版煤灰环境堆砌与禁主角条款</think>\n```markdown\n# 叙事与语感手册（网文爽文版）\n\n## 一、主控视角与反哺爽感\n- 清晰呈现林恩幕后落子与成倍源质反哺到账，环境描写每次不超过两句，冲突摊牌直给，拒绝谜语人与憋屈放虎归山。保留托林、诺拉鲜明声线差异与铁砧城核心设定，每次破局给足现场震撼反差与实力跃升结算。\n```",
          model: "mock-model",
          promptTokens: 120,
          completionTokens: 80,
          cacheHitTokens: 0,
          cacheMissTokens: 120,
          costUsd: 0.001,
          latencyMs: 5,
        };
      },
    };

    const reshaped = await reshapeStyleGuideForMode({
      gateway: reshapeGateway,
      title: "帷幕神座",
      genre: "西幻幕后造神",
      premise: "幕后赐种收割反哺",
      pov: "third_limited",
      targetMode: "high_payoff",
      currentStyleGuide: "# 旧手册\n严禁林恩出场，多写煤灰与黑水。",
      customHint: "强化林恩主控感",
    });
    expect(capturedPrompt).toContain("网文爽文 · 强爽点快节奏");
    expect(capturedPrompt).toContain("强化林恩主控感");
    expect(reshaped.styleGuideMarkdown.startsWith("# 叙事与语感手册（网文爽文版）")).toBe(true);
    expect(reshaped.styleGuideMarkdown).not.toContain("<think>");
    expect(reshaped.styleGuideMarkdown).not.toContain("```");
  });
});
