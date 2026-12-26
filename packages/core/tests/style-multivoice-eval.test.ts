import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  analyzeStyleSamplesDeterministic,
  autoSuggestVoiceCast,
  buildStaticSystemPrefix,
  closeAllNovelRepositories,
  computeExcerptStyleMetrics,
  createDefaultNovelConfig,
  createDialogueContextState,
  evaluateNovelRepository,
  formatMultiNovelComparisonMarkdown,
  formatNovelEvalMarkdown,
  formatStyleReferenceForPrompt,
  resolveVoiceForSegment,
  splitParagraphToSpeechSegments,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("Style Reference Cloning", () => {
  it("computes excerpt metrics, deterministic fingerprint, and injects safely into static prefix", () => {
    const excerpt =
      "码头吊机在浓雾里嘎吱作响。林彻把提货单折成两半，塞进大衣内袋。\n\n“三号泊位的封条谁撕的？”温雨棠盯着集装箱锁扣，语气冷得像冰水。\n\n“除了冷链仓管，没人拿得到备用钥匙。”林彻没回头，脚步却加快了半拍。";
    const metrics = computeExcerptStyleMetrics(excerpt);
    expect(metrics.wordCount).toBeGreaterThan(60);
    expect(metrics.avgSentenceLength).toBeGreaterThan(5);
    expect(metrics.dialogueRatio).toBeGreaterThan(0.2);

    const sample = { id: "s1", label: "冷峻悬疑样段", excerpt };
    const fp = analyzeStyleSamplesDeterministic([sample]);
    expect(fp.source).toBe("deterministic");
    expect(fp.sentenceRhythm).toContain("句均");

    const profile = {
      enabled: true,
      intensity: "balanced" as const,
      samples: [sample],
      fingerprint: fp,
      updatedAt: new Date().toISOString(),
    };
    const formatted = formatStyleReferenceForPrompt(profile);
    expect(formatted).toContain("学神不抄形");
    expect(formatted).toContain("冷峻悬疑样段");

    const prefix = buildStaticSystemPrefix({
      roleInstruction: "Writer test",
      worldBible: "世界观测试",
      styleGuide: "文风规范测试",
      styleReference: profile,
      bookOutline: {
        premise: "测试核心卖点",
        theme: "测试主题",
        protagonistArc: "主角成长",
        endingAnchor: "结局锚点",
        volumes: [
          {
            volumeNumber: 1,
            title: "第一卷",
            chapterRange: [1, 15],
            goal: "破局",
            climax: "对峙",
            keyTurningPoint: "反制",
          },
        ],
      },
    });
    expect(prefix).toContain("参考样章文风锚点（Style Reference）");
    expect(prefix).toContain("学神不抄形");
  });
});

describe("Multi-Voice AI Audiobook Dialogue Splitter", () => {
  const characters = [
    { id: "c1", name: "林彻", aliases: ["阿彻"], gender: "male" as const, role: "protagonist" as const },
    { id: "c2", name: "温雨棠", aliases: ["温姐"], gender: "female" as const, role: "major" as const },
  ];

  it("splits narration & dialogue, attributes speakers across turns, and ignores short quoted terms", () => {
    const ctx = createDialogueContextState();

    // 1. Short term in quotes stays inside narration
    const segs0 = splitParagraphToSpeechSegments("他指着「三号泊位」的铁牌冷笑了一声。", characters, ctx);
    expect(segs0).toHaveLength(1);
    expect(segs0[0]?.kind).toBe("narration");

    // 2. Attribution before quote
    const segs1 = splitParagraphToSpeechSegments(
      "林彻把单据拍在桌上，冷声道：“这批货的冷链记录少了一整晚。”",
      characters,
      ctx,
    );
    expect(segs1.some((s) => s.kind === "narration")).toBe(true);
    const d1 = segs1.find((s) => s.kind === "dialogue");
    expect(d1?.speakerName).toBe("林彻");
    expect(d1?.speakerGender).toBe("male");

    // 3. Attribution after quote
    const segs2 = splitParagraphToSpeechSegments(
      "“你以为只有你在查那本暗账？”温雨棠抬起眼，指尖敲了敲杯壁。",
      characters,
      ctx,
    );
    const d2 = segs2.find((s) => s.kind === "dialogue");
    expect(d2?.speakerName).toBe("温雨棠");
    expect(d2?.speakerGender).toBe("female");

    // 4. Standalone alternating dialogue paragraph resolves back to 林彻
    const segs3 = splitParagraphToSpeechSegments("“那我们就比比谁先拿到原件。”", characters, ctx);
    expect(segs3).toHaveLength(1);
    expect(segs3[0]?.kind).toBe("dialogue");
    expect(segs3[0]?.speakerName).toBe("林彻");

    // 5. Auto-suggest voice cast and resolve distinct voices
    const cast = autoSuggestVoiceCast({
      characters,
      availableVoices: [
        { id: "v:alex", label: "Alex · 沉稳男声" },
        { id: "v:benjamin", label: "Benjamin · 低沉男声" },
        { id: "v:anna", label: "Anna · 温润女声" },
      ],
      defaultNarratorVoice: "v:alex",
    });
    expect(cast.enabled).toBe(true);
    expect(cast.characterVoices["林彻"]?.voice).toBe("v:benjamin");
    expect(cast.characterVoices["温雨棠"]?.voice).toBe("v:anna");
    expect(resolveVoiceForSegment(d1!, cast, "v:alex").voice).toBe("v:benjamin");
    expect(resolveVoiceForSegment(d2!, cast, "v:alex").voice).toBe("v:anna");
    expect(resolveVoiceForSegment(segs0[0]!, cast, "v:alex").voice).toBe("v:alex");
  });
});

describe("Automated Quality Eval Harness", () => {
  it("evaluates a novel repository and generates structured JSON + Markdown reports", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-eval-test-"));
    tempDirs.push(dir);
    const repo = new FileSystemNovelRepository(dir);
    await repo.initStructure();

    const cfg = createDefaultNovelConfig({
      slug: "eval-harbor",
      title: "评测雾港",
      genre: "都市悬疑",
      premise: "海港调查员追踪冷链暗账与码头黑幕",
      targetTotalChapters: 12,
      chaptersPerVolume: 6,
      baseURL: "https://api.deepseek.com",
      fastModel: "deepseek-chat",
      proModel: "deepseek-reasoner",
      maxBudgetUsd: 5,
    });
    await repo.writeConfig(cfg);
    await repo.writeWorldBible("雾港是一个终年被海雾笼罩的工业深水港。");
    await repo.writeStyleGuide("保持动作具体、节奏干脆、少废话。");
    await repo.writeBookOutline({
      premise: cfg.premise,
      theme: "真相与代价",
      protagonistArc: "从边缘调查员成长为掀翻黑幕的破局者",
      endingAnchor: "彻底公开冷链暗账并送幕后黑手入狱",
      volumes: [
        {
          volumeNumber: 1,
          title: "雾锁三号泊位",
          chapterRange: [1, 6],
          goal: "查清首批失踪冷链箱流向",
          climax: "夜袭冷库拿到红章底单",
          keyTurningPoint: "内线反水迫使主角孤身反制",
        },
      ],
    });
    await repo.writeCharacters([
      {
        id: "char_lin",
        name: "林彻",
        aliases: [],
        gender: "male",
        role: "protagonist",
        status: "alive",
        activityState: "active",
        personalityCore: "冷静果断",
        speechStyle: "短句直给",
        voiceSamples: ["把箱单拿出来。"],
        location: "三号泊位",
        currentGoal: "查明失窃真相",
        inventory: ["手电筒"],
        coreFacts: ["曾任港务稽查员"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 2,
      },
      {
        id: "char_wen",
        name: "温雨棠",
        aliases: ["温姐"],
        gender: "female",
        role: "major",
        status: "alive",
        activityState: "active",
        personalityCore: "敏锐善问",
        speechStyle: "多反问与长句推演",
        voiceSamples: ["你真以为断电十五分钟只是设备老化造成的巧合吗？"],
        location: "三号泊位",
        currentGoal: "核实冷链异常流向",
        inventory: ["温度记录仪"],
        coreFacts: ["港务冷链核查员"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 2,
      },
    ]);
    await repo.writeForeshadowing([
      {
        id: "fs_1",
        summary: "红章底单缺失的一角",
        plantedChapter: 1,
        clues: ["缺角印章"],
        status: "resolved",
        resolvedChapter: 2,
      },
    ]);
    await repo.writeCanonicalFacts([
      {
        id: "fact_1",
        category: "number",
        fact: "三号泊位失窃集装箱编号为 C-409",
        sourceChapter: 1,
        status: "active",
        pinned: true,
      },
    ]);
    await repo.writeRunState({
      currentChapter: 3,
      currentStage: "OUTLINE",
      completedChapters: 2,
      rewriteAttempt: 0,
      usage: {
        totalPromptTokens: 20000,
        totalCacheHitTokens: 12000,
        totalCompletionTokens: 5000,
        estimatedCostUsd: 0.12,
      },
      updatedAt: new Date().toISOString(),
    });
    await repo.writeChapterText(
      1,
      "雨夜封箱",
      "暴雨砸在三号泊位的铁皮屋顶上，林彻蹲在集装箱阴影里，手电光扫过被撬开的铜锁。\n\n林彻抬手扣住仓管员的手腕，冷声道：“箱单拿来。”\n\n温雨棠撑着黑伞走近，盯着湿透的铅封问：“你真以为这批冷链箱只是普通海鲜，连港务局值班表都被人悄悄改过吗？”\n\n林彻看了一眼编号：“少废话，先封库。”",
    );
    await repo.writeChapterText(
      2,
      "暗账底单",
      "清晨的码头弥漫着柴油与海腥味，林彻将缺角的红章底单平铺在铁桌上，逐行比对冷链温度曲线。\n\n温雨棠指着凌晨曲线追问：“昨晚十一点断电整整十五分钟，如果没有内线提前关掉备用电源，谁能把整柜货悄无声息换掉呢？”\n\n林彻合上文件夹：“足够抓人了！”",
    );
    await repo.writeChapterSummaries([
      {
        chapterNumber: 1,
        volumeNumber: 1,
        title: "雨夜封箱",
        wordCount: 95,
        openingType: "action",
        endingType: "reveal",
        emotionalBeat: "buildup",
        conflictPattern: "现场搜证",
        summary: "林彻夜探三号泊位发现被撬开的集装箱与异常箱单。",
        keyEvents: ["发现被撬铜锁"],
        unresolvedThreads: ["箱单去向"],
      },
      {
        chapterNumber: 2,
        volumeNumber: 1,
        title: "暗账底单",
        wordCount: 105,
        openingType: "detail",
        endingType: "hook_dialogue",
        emotionalBeat: "payoff",
        conflictPattern: "证据反杀",
        summary: "林彻比对温度曲线锁定掉包窗口并直接举报。",
        keyEvents: ["锁定断电十五分钟掉包"],
        unresolvedThreads: [],
      },
    ]);

    const report = await evaluateNovelRepository(repo);
    expect(report.slug).toBe("eval-harbor");
    expect(report.chaptersEvaluated).toBe(2);
    expect(report.consistency.canonicalFactsPinned).toBe(1);
    expect(report.consistency.foreshadowingResolutionRate).toBe(1);
    expect(report.pacing.maxConsecutiveBuildup).toBe(1);
    expect(report.cost.promptCacheHitRate).toBe(0.6);

    // Eval 2.0: voice distinctiveness & character presence
    expect(report.voiceDistinctiveness.totalDialogueLines).toBeGreaterThanOrEqual(5);
    expect(report.voiceDistinctiveness.attributedDialogueLines).toBeGreaterThanOrEqual(4);
    expect(report.voiceDistinctiveness.score).toBeGreaterThanOrEqual(65);
    const linVoice = report.voiceDistinctiveness.speakers.find((s) => s.name === "林彻");
    const wenVoice = report.voiceDistinctiveness.speakers.find((s) => s.name === "温雨棠");
    expect(linVoice?.dialogueLines).toBeGreaterThanOrEqual(2);
    expect(wenVoice?.dialogueLines).toBeGreaterThanOrEqual(2);
    expect((wenVoice?.avgUtteranceChars ?? 0)).toBeGreaterThan(linVoice?.avgUtteranceChars ?? 0);
    expect(wenVoice?.questionRatio).toBe(1);

    const linPresence = report.characterPresence.find((c) => c.name === "林彻");
    const wenPresence = report.characterPresence.find((c) => c.name === "温雨棠");
    expect(linPresence?.chaptersAppeared).toBe(2);
    expect(linPresence?.appearanceRate).toBe(1);
    expect(linPresence?.firstChapter).toBe(1);
    expect(linPresence?.lastChapter).toBe(2);
    expect(wenPresence?.chaptersAppeared).toBe(2);

    const md = formatNovelEvalMarkdown(report);
    expect(md).toContain("评测雾港");
    expect(md).toContain("缓存命中率 60%");
    expect(md).toContain("角色声线区分度与戏份分布（Eval 2.0）");
    expect(md).toContain("温雨棠");

    const cmp = formatMultiNovelComparisonMarkdown([report]);
    expect(cmp).toContain("多书横向质量评测对比");
    expect(cmp).toContain("eval-harbor");
  });
});
