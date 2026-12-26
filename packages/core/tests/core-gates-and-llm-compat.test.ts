import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  FileSystemNovelRepository,
  ThinkBlockStreamFilter,
  UnsupportedToolsError,
  buildStaticSystemPrefix,
  checkChapterConsistency,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
  detectDraftQuantifiedDeliverableMismatch,
  evaluateLineEditorGuard,
  extractJsonText,
  formatChineseNumeralVariants,
  formatFeaturedCharacters,
  generateStructured,
  lintChapter,
  parseChineseOrArabicNumber,
  resolveConsistencyStateForChapter,
  runNovelChatTurn,
  selectRelevantCanonicalFacts,
  validateChapterContractGate,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type CharacterState,
  type ChatMessage,
  type ChatSession,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StyleLintReport,
  type VolumeOutline,
} from "../src/index.js";
import { shouldRunPolishLintCleanup } from "../src/core/orchestrator/polish-stage.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("Core gates, numerals, consistency & multi-model LLM compatibility", () => {
  it("resolves pre-chapter snapshot AND post-chapter ledgerAfterResources for latest committed chapter (N === completedChapters)", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-consistency-latest-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();
    const cfg = createDefaultNovelConfig({
      slug: "latest-snap",
      title: "快照边界测试",
      genre: "玄幻",
      premise: "测试最新已提交章的一致性快照与资源差值",
      targetTotalChapters: 10,
      chaptersPerVolume: 5,
    });
    await repo.writeConfig(cfg);

    const charBefore: CharacterState = {
      id: "char_hero",
      name: "陆沉",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "落星镇",
      personalityCore: "冷静",
      speechStyle: "简短",
      voiceSamples: ["走。"],
      currentGoal: "破局",
      inventory: ["青铜令牌"],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 0,
    };

    // Snapshot ch-0: protagonist holds 青铜令牌 and has 10 灵石
    await repo.writeCharacters([charBefore]);
    await repo.writeWorldLedger({
      ...createEmptyWorldLedger(),
      resources: [
        {
          key: "spirit_stone",
          label: "灵石",
          owner: "陆沉",
          unit: "枚",
          current: 10,
          lastUpdatedChapter: 0,
        },
      ],
    });
    await repo.writeCanonicalFacts([]);
    await repo.writeForeshadowing([]);
    await repo.writeTimeline({ currentDay: 1, timeOfDay: "晨", seasonOrDate: "秋", recentEvents: [] });
    await repo.saveSnapshot(0);

    // Chapter 1 commits: 青铜令牌 is handed over (archived) and 3 灵石 spent -> 7 灵石 left
    await repo.writeCharacters([
      {
        ...charBefore,
        inventory: [],
        archivedItems: ["青铜令牌（已交出）"],
        lastAppearedChapter: 1,
      },
    ]);
    await repo.writeWorldLedger({
      ...createEmptyWorldLedger(),
      resources: [
        {
          key: "spirit_stone",
          label: "灵石",
          owner: "陆沉",
          unit: "枚",
          current: 7,
          lastUpdatedChapter: 1,
        },
      ],
    });
    const ch1Body =
      "陆沉从怀里掏出青铜令牌拍在柜台上。\n\n付清三枚灵石定金后，钱袋里灵石还剩七枚。";
    await repo.writeChapterText(1, "定金交割", ch1Body);
    await repo.writeRunState({
      completedChapters: 1,
      currentChapter: 2,
      currentStage: "OUTLINE",
      rewriteAttempt: 0,
      usage: {
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      },
      updatedAt: new Date().toISOString(),
    });
    await repo.saveSnapshot(1);

    const resolvedLatest = await resolveConsistencyStateForChapter(repo, 1, 5);
    expect(resolvedLatest.usedHistoricalSnapshot).toBe(false);
    expect(resolvedLatest.stateAsOfChapter).toBe(1);
    expect(resolvedLatest.worldLedger.resources[0]?.current).toBe(10);
    expect(resolvedLatest.ledgerAfterResources?.[0]?.current).toBe(7);

    const reportLatest = checkChapterConsistency({
      chapterNumber: 1,
      body: ch1Body,
      characters: resolvedLatest.characters,
      worldLedger: resolvedLatest.worldLedger,
      ledgerAfterResources: resolvedLatest.ledgerAfterResources,
      canonicalFacts: resolvedLatest.canonicalFacts,
      foreshadowing: resolvedLatest.foreshadowing,
      stateAsOfChapter: resolvedLatest.stateAsOfChapter,
      chapterVolumeNumber: resolvedLatest.chapterVolumeNumber,
      usedHistoricalSnapshot: resolvedLatest.usedHistoricalSnapshot,
    });
    expect(reportLatest.issues).toEqual([]);
    expect(reportLatest.verdict).toBe("CLEAN");

    // Once Chapter 2 commits, Chapter 1 switches to historical snapshot ch-0 + post-ledger ch-1
    await repo.writeRunState({
      completedChapters: 2,
      currentChapter: 3,
      currentStage: "OUTLINE",
      rewriteAttempt: 0,
      usage: {
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      },
      updatedAt: new Date().toISOString(),
    });
    const resolvedHistorical = await resolveConsistencyStateForChapter(repo, 1, 5);
    expect(resolvedHistorical.usedHistoricalSnapshot).toBe(true);
    expect(resolvedHistorical.stateAsOfChapter).toBe(0);
    expect(resolvedHistorical.ledgerAfterResources?.[0]?.current).toBe(7);
  });

  it("parses Chinese 亿 & colloquial shorthand numbers and allows 【...】 bracket endings in StyleLinter", () => {
    expect(parseChineseOrArabicNumber("一百五")).toBe(150);
    expect(parseChineseOrArabicNumber("两千五")).toBe(2500);
    expect(parseChineseOrArabicNumber("两千零五")).toBe(2005);
    expect(parseChineseOrArabicNumber("一万五")).toBe(15000);
    expect(parseChineseOrArabicNumber("一万零五")).toBe(10005);
    expect(parseChineseOrArabicNumber("两亿五")).toBe(250_000_000);
    expect(parseChineseOrArabicNumber("三亿五千万")).toBe(350_000_000);

    const cfg = createDefaultNovelConfig({
      slug: "bracket-end",
      title: "系统结尾测试",
      genre: "都市异能",
      premise: "测试系统提示括号结尾",
    });
    cfg.style.targetWords = { min: 40, ideal: 80, max: 500 };
    cfg.style.antiDryness.minWordsPerBeat = 20;
    const body =
      "陈砚收起短刃，雨水顺着风衣下摆滴落。视网膜深处幽蓝微光一闪而逝——\n\n【当前潜行试炼已完成，暗影亲和度提升至二阶】";
    const lint = lintChapter({
      body,
      styleConfig: cfg.style,
      beatCount: 2,
    });
    expect(lint.issues.some((i) => i.code === "truncated_ending")).toBe(false);
  });

  it("supports 11..99 Chinese numerals, classifier synonyms, and cross-genre urban port handoff contracts", () => {
    expect(formatChineseNumeralVariants(12)).toContain("十二");
    expect(formatChineseNumeralVariants(23)).toContain("二十三");

    const mismatches = detectDraftQuantifiedDeliverableMismatch(
      "剑气纵横之间，石壁上赫然留下十二道剑痕，掌心只剩两片残玉仍在发烫。",
      {
        title: "十二道剑痕与两块残玉",
        chapterContract: {
          endLocation: "石室",
          allowsSceneJump: false,
          nextChapterHandoffStatus: "aligned",
          handoffNote: "原地调息",
          requiredDeliverables: ["石壁刻下十二道剑痕"],
        },
      },
    );
    expect(mismatches).toEqual([]);

    // Modern urban port volume outline (no rural "镇/铁匠铺" terms)
    const urbanVolume: VolumeOutline = {
      volumeNumber: 1,
      title: "雾港暗流",
      mainConflict: "查清冷链走私账册",
      milestones: [],
      chapterSketches: [
        {
          chapterNumber: 1,
          workingTitle: "三号冷链仓",
          summary: "陈砚在雾港冷链仓查获异常封条。",
          conflictPattern: "现场勘查",
        },
        {
          chapterNumber: 2,
          workingTitle: "档案室夜查",
          summary: "陈砚去局里档案室核对近三年雾港报关底单。",
          conflictPattern: "线索追查",
        },
      ],
    };

    const collidingBeats: ChapterBeats = {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "三号冷链仓",
      povCharacter: "陈砚",
      openingType: "action",
      endingType: "cliffhanger",
      emotionalBeat: "buildup",
      conflictPattern: "现场勘查",
      chapterHook: "陈砚决定今晚就走，连夜登船撤离雾港远走高飞。",
      forbiddenClosingMotifs: [],
      featuredCharacters: ["陈砚"],
      beats: [
        {
          order: 1,
          sceneLocation: "雾港三号冷链仓",
          characters: ["陈砚"],
          action: "查获封条后连夜离港",
          delta: "离开雾港",
        },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [2000, 3400],
      chapterContract: {
        endLocation: "外海货轮",
        allowsSceneJump: true,
        nextChapterHandoffStatus: "aligned",
        handoffNote: "连夜离港",
        requiredDeliverables: [],
      },
    };
    const errs = validateChapterContractGate({
      beats: collidingBeats,
      volumeOutline: urbanVolume,
      chapterNumber: 1,
    });
    expect(errs.length).toBeGreaterThan(0);
    expect(errs[0]).toContain("章间接口冲突");
  });

  it("prevents pinned canonical facts from starving Writer matched facts, resolves relationship IDs to names, and keeps final-volume static prefixes identical", () => {
    const facts: CanonicalFact[] = [
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `pin_${i + 1}`,
        category: "rule" as const,
        fact: `世界基础铁律第${i + 1}条`,
        sourceChapter: 1,
        status: "active" as const,
        pinned: true,
        entities: ["世界规则"],
      })),
      {
        id: "match_1",
        category: "item_custody" as const,
        fact: "苏青梧将半枚玄铁虎符交给陆沉保管",
        sourceChapter: 18,
        status: "active" as const,
        pinned: false,
        entities: ["苏青梧", "陆沉", "玄铁虎符"],
      },
    ];

    const selected = selectRelevantCanonicalFacts({
      facts,
      queryTexts: ["陆沉与苏青梧核对玄铁虎符"],
      entityRefs: ["苏青梧", "玄铁虎符"],
      maxTotal: 16,
    });
    expect(selected.length).toBeLessThanOrEqual(16);
    expect(selected.some((f) => f.id === "match_1")).toBe(true);

    const chars: CharacterState[] = [
      {
        id: "char_hero",
        name: "陆沉",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "雾港",
        personalityCore: "沉稳",
        speechStyle: "简练",
        voiceSamples: ["明白。"],
        currentGoal: "破案",
        inventory: [],
        knownFacts: [],
        relationships: {
          rel_old_1: "路人1",
          rel_old_2: "路人2",
          rel_old_3: "路人3",
          rel_old_4: "路人4",
          rel_old_5: "路人5",
          rel_old_6: "路人6",
          char_ally: "生死搭档",
        },
        lastAppearedChapter: 10,
      },
      {
        id: "char_ally",
        name: "苏青梧",
        gender: "female",
        aliases: [],
        role: "major",
        status: "alive",
        location: "雾港",
        personalityCore: "敏锐",
        speechStyle: "冷冽",
        voiceSamples: ["小心。"],
        currentGoal: "协助",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 10,
      },
    ];
    const rendered = formatFeaturedCharacters(chars, ["char_hero"], { audience: "writer" });
    expect(rendered).toContain("苏青梧=生死搭档");
    expect(rendered).not.toContain("char_ally=");
    expect(rendered).not.toContain("rel_old_1=");

    // Final-volume cross-role static prefix byte identity
    const singleVolOutline: BookOutline = {
      premise: "海港暗战",
      theme: "真相",
      protagonistArc: "蜕变",
      endingAnchor: "幕后主使伏法",
      volumes: [
        {
          volumeNumber: 1,
          title: "终局卷",
          chapterRange: [1, 15],
          goal: "查清暗账",
          climax: "码头决战",
          keyTurningPoint: "内鬼现身",
        },
      ],
    };
    const marker = "================ 当前节点职责与纪律 ================";
    const outlinerPfx = buildStaticSystemPrefix({
      roleInstruction: "OUTLINER",
      worldBible: "世界设定<!-- unlock:ch=12 -->终章秘闻<!-- /unlock -->",
      styleGuide: "写实",
      bookOutline: singleVolOutline,
      audience: "outliner",
      currentVolumeNumber: 1,
    });
    const writerPfx = buildStaticSystemPrefix({
      roleInstruction: "WRITER",
      worldBible: "世界设定<!-- unlock:ch=12 -->终章秘闻<!-- /unlock -->",
      styleGuide: "写实",
      bookOutline: singleVolOutline,
      audience: "writer",
      currentVolumeNumber: 1,
    });
    expect(outlinerPfx.split(marker)[0]).toBe(writerPfx.split(marker)[0]);
  });

  it("triggers polish cleanup on tier2_cliche_over_budget/ending_motif_repeat and blocks LineEditor hard-gate regressions", () => {
    const baseMetrics: StyleLintReport["metrics"] = {
      tier1Count: 0,
      tier2Count: 0,
      rollingBanHits: 0,
      intraRepeatPhrases: 0,
      crossChapterEchoCount: 0,
      tellingPer1kChars: 0,
      expositionWallCount: 0,
      telegraphicRuns: 0,
      lectureDialogueCount: 0,
      avgWordsPerBeat: 500,
      microTicCount: 0,
      endingMotifEchoCount: 0,
      sensoryWallCount: 0,
      ledgerMismatchCount: 0,
    };
    const beforeLint: StyleLintReport = {
      wordCount: 2500,
      score: 94,
      verdict: "CLEAN",
      metrics: baseMetrics,
      issues: [],
    };
    const candidateLint: StyleLintReport = {
      wordCount: 2500,
      score: 89,
      verdict: "WARN",
      metrics: { ...baseMetrics, tier2Count: 4, endingMotifEchoCount: 1 },
      issues: [
        {
          code: "tier2_cliche_over_budget",
          severity: "soft",
          channel: "lexical",
          snippet: "空气仿佛凝固",
          detail: "Tier-2 套话超预算",
        },
        {
          code: "ending_motif_repeat",
          severity: "soft",
          channel: "structural",
          snippet: "夜色如墨",
          detail: "章末意象复读",
        },
      ],
    };
    expect(shouldRunPolishLintCleanup(beforeLint, candidateLint)).toBe(true);

    const guard = evaluateLineEditorGuard({
      beforeLint,
      candidateLint: { ...beforeLint, score: 95 },
      wordCountBefore: 2500,
      wordCountAfter: 2480,
      maxSafeTrimRatio: 0.2,
      maxSafeExpandRatio: 0.15,
      maxScoreDrop: 8,
      beforeHardGateViolations: 0,
      candidateHardGateViolations: 1,
      candidateHardGateReason: "正文交付物数量被精修删漏",
    });
    expect(guard.allow).toBe(false);
    expect(guard.reason).toContain("硬门禁");
  });

  it("handles inline/prefilled <think> streaming, balanced JSON extraction, length-truncation token bump, and DeepSeek-Reasoner tool loops", async () => {
    // 1. ThinkBlockStreamFilter forwards inline reasoning & handles prefilled stray </think>
    const reasoningChunks: string[] = [];
    let strayReclassified = "";
    const filter = new ThinkBlockStreamFilter({
      onReasoning: (d) => reasoningChunks.push(d),
      onStrayCloseReset: (r) => {
        strayReclassified = r;
      },
    });
    expect(filter.push("<think>先构思伏笔")).toBe("");
    expect(filter.push("再安排反转</think>\n\n海风吹过泊位。")).toBe("海风吹过泊位。");
    expect(reasoningChunks.join("")).toBe("先构思伏笔再安排反转");

    const prefilledFilter = new ThinkBlockStreamFilter({
      onStrayCloseReset: (r) => {
        strayReclassified = r;
      },
    });
    prefilledFilter.push("这是预填标签模型的内部推理过程");
    const afterClose = prefilledFilter.push("推理结束</think>\n\n真正的正文第一句。");
    expect(strayReclassified).toContain("内部推理过程");
    expect(afterClose).toBe("真正的正文第一句。");

    // 2. extractJsonText handles top-level arrays and ignores trailing commentary braces
    const rawWithTrailingNote =
      '[{"id":"a","val":1},{"id":"b","val":2}]\n\n补充说明：如需扩展可传入 {extra: true}。';
    expect(JSON.parse(extractJsonText(rawWithTrailingNote))).toEqual([
      { id: "a", val: 1 },
      { id: "b", val: 2 },
    ]);

    // 3. generateStructured scales up maxTokensOverride by 1.5x when finishReason === "length"
    const seenMaxTokens: Array<number | undefined> = [];
    let structCalls = 0;
    const mockStructGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        structCalls += 1;
        seenMaxTokens.push(req.maxTokensOverride);
        if (structCalls === 1) {
          return {
            content: '{"title": "被截断的JSON',
            model: "mock",
            promptTokens: 50,
            cacheHitTokens: 0,
            completionTokens: 4000,
            estimatedCostUsd: 0.001,
            durationMs: 5,
            finishReason: "length",
          };
        }
        return {
          content: '{"title": "修复后完整JSON"}',
          model: "mock",
          promptTokens: 80,
          cacheHitTokens: 0,
          completionTokens: 120,
          estimatedCostUsd: 0.001,
          durationMs: 5,
          finishReason: "stop",
        };
      },
      getUsage: () => ({
        totalPromptTokens: 130,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 4120,
        estimatedCostUsd: 0.002,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };
    const resStruct = await generateStructured({
      gateway: mockStructGateway,
      role: "outliner",
      messages: [{ role: "user", content: "生成 JSON" }],
      schema: z.object({ title: z.string() }),
      schemaHint: '{ "title": "string" }',
      maxTokensOverride: 4000,
    });
    expect(resStruct.data.title).toBe("修复后完整JSON");
    expect(seenMaxTokens[0]).toBe(4000);
    expect(seenMaxTokens[1]).toBe(6000);

    // 4. runNovelChatTurn echoes reasoning_content on tool_calls AND swaps system prompt when degrading on UnsupportedToolsError
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-reasoner-chat-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();
    const cfg = createDefaultNovelConfig({
      slug: "reasoner-chat",
      title: "推理工具调用测试",
      genre: "悬疑",
      premise: "测试 deepseek-reasoner 多轮工具回传 reasoning_content",
    });
    await repo.writeConfig(cfg);
    await repo.writeWorldBible("雾港");
    await repo.writeStyleGuide("克制");
    await repo.writeCharacters([]);
    await repo.writeForeshadowing([]);
    await repo.writeCanonicalFacts([]);
    await repo.writeTimeline({ currentDay: 1, timeOfDay: "夜", seasonOrDate: "冬", recentEvents: [] });
    await repo.writeChapterText(1, "首章", "第一段正文。");

    let capturedRound2Messages: ChatMessage[] = [];
    let chatCall = 0;
    const reasonerGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        chatCall += 1;
        if (chatCall === 1) {
          return {
            content: "",
            reasoningContent: "我需要先调用 read_chapter 查看第一章原文。",
            toolCalls: [
              {
                id: "tc_r1",
                type: "function",
                function: { name: "read_chapter", arguments: '{"chapterNumber":1}' },
              },
            ],
            model: "deepseek-reasoner",
            promptTokens: 100,
            cacheHitTokens: 0,
            completionTokens: 40,
            estimatedCostUsd: 0.0002,
            durationMs: 5,
          };
        }
        capturedRound2Messages = [...req.messages];
        return {
          content: "已核对第一章原文。",
          reasoningContent: "核对完毕。",
          model: "deepseek-reasoner",
          promptTokens: 150,
          cacheHitTokens: 80,
          completionTokens: 20,
          estimatedCostUsd: 0.0001,
          durationMs: 5,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 250,
        totalCacheHitTokens: 80,
        totalCompletionTokens: 60,
        estimatedCostUsd: 0.0003,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const session: ChatSession = {
      id: "sess_reasoner",
      title: "新对话",
      mode: "edit",
      messages: [],
      proposals: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await runNovelChatTurn({
      repo,
      gateway: reasonerGateway,
      session,
      userText: "查看第1章",
      mode: "edit",
    });

    const assistantToolMsg = capturedRound2Messages.find(
      (m) => m.role === "assistant" && "tool_calls" in m && Boolean(m.tool_calls?.length),
    );
    expect(assistantToolMsg).toBeDefined();
    if (assistantToolMsg && assistantToolMsg.role === "assistant") {
      expect(assistantToolMsg.reasoning_content).toBe("我需要先调用 read_chapter 查看第一章原文。");
    }

    // Verify UnsupportedToolsError degradation swaps systemPrompt away from mandatory tool instructions
    let degradedSystemPrompt = "";
    let degCall = 0;
    const noToolsGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        degCall += 1;
        if (degCall === 1) {
          throw new UnsupportedToolsError("tools are not supported by this model");
        }
        degradedSystemPrompt = req.messages[0]?.role === "system" ? req.messages[0].content : "";
        return {
          content: "纯文本降级回复。",
          model: "legacy-model",
          promptTokens: 80,
          cacheHitTokens: 0,
          completionTokens: 20,
          estimatedCostUsd: 0.0001,
          durationMs: 5,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 80,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 20,
        estimatedCostUsd: 0.0001,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };
    await runNovelChatTurn({
      repo,
      gateway: noToolsGateway,
      session,
      userText: "帮我润色一下",
      mode: "edit",
    });
    expect(degradedSystemPrompt).toContain("不支持 Function Calling 工具调用");
    expect(degradedSystemPrompt).toContain("严禁在回复中伪造或输出任何 JSON / XML 工具调用");
  });
});
