import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  answerPick,
  buildStaticSystemPrefix,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  detectDraftSpoilerLeaks,
  extractLockedFutureSpoilerTerms,
  readPendingPick,
  stripLateRevealWorldBibleBlocks,
  type BookOutline,
  type EngineEvent,
  type LLMGateway,
  type VolumeOutline,
} from "../src/index.js";

const SAMPLE_WORLD_BIBLE = `# 九霄大陆

落星镇位于荒原边缘，猎户们守着半天脚程的老规矩。

**归墟之门**是荒原深处传说中的上古遗迹核心，传言那是离开这片天地的出口。但所有关于归墟的记载都残缺不全。中后期才会通过遗迹壁画与异族口述历史侧面揭示的深层真相是：九霄大陆的轮回规则本身就是一座牢笼，用以囚困被称为“灭世者”的存在，开启需要集齐九枚完整轮回符文。

<!-- unlock:vol=3 -->
第三卷专属终极秘密：铁之牢核心藏着灭世者真身。
<!-- /unlock -->`;

const SAMPLE_BOOK_OUTLINE: BookOutline = {
  premise: "死后能回溯的猎户在荒原寻找回家的路。",
  theme: "以凡人之躯叩问回家的门。",
  protagonistArc: "从普通猎户成长为步步为营的荒原老手。",
  endingAnchor: "陆沉在归墟深处得知牢笼困着“灭世者”，以自身为容器将其封印后回到时间线已变的现实世界。",
  volumes: [
    {
      volumeNumber: 1,
      title: "落星镇篇",
      chapterRange: [1, 25],
      goal: "在落星镇周边荒原探路，抢先找到陨星谷入口并甩开外来修士追踪。",
      climax: "在遗迹第二层连死七次引来轮回猎手，三方混战夺得第一枚完整符文。",
      keyTurningPoint: "陆沉拿到完整符文，符文浮现“九印归墟，万死归一”的讯息。",
    },
    {
      volumeNumber: 2,
      title: "荒原探索篇",
      chapterRange: [26, 50],
      goal: "深入荒原腹地与异族合作，反杀轮回猎手并追查“铁之牢”线索。",
      climax: "联合灰角设陷阱反杀猎手，从记忆碎片看到九槽石门。",
      keyTurningPoint: "发现轮回猎手是上古守卫，门上有九个凹槽。",
    },
  ],
};

const SAMPLE_VOLUME_OUTLINE: VolumeOutline = {
  volumeNumber: 1,
  title: "落星镇篇",
  mainConflict: "抢先找到陨星谷遗迹入口，同时控制轮回烙印数量。",
  milestones: [
    {
      targetChapter: 3,
      event: "拼合碎铁片得到残缺地图，确认陨星谷方位；石枭抵达落星镇。",
      mustResolveForeshadowing: [],
    },
    {
      targetChapter: 15,
      event: "在遗迹第二层连续死亡七次，烙印暴增至十道，引来第一只“轮回猎手”。",
      mustResolveForeshadowing: [],
    },
  ],
  chapterSketches: [
    {
      chapterNumber: 1,
      workingTitle: "死过一次才知道",
      summary: "陆昭被异兽叼走，陆沉追进禁地死两次后钻进石缝，手臂多出两道烙印。",
      conflictPattern: "绝境求生",
    },
    {
      chapterNumber: 2,
      workingTitle: "三道烙印与一块碎铁",
      summary: "陆沉摸清异兽弱点，回镇取猎叉设饵击杀异兽救出陆昭并摸出碎铁片。此番共死了两次，烙印从两道涨到三道。",
      conflictPattern: "以命换命",
    },
    {
      chapterNumber: 3,
      workingTitle: "陨星谷的地图",
      summary: "拼合碎铁片得到陨星谷残图，外来修士石枭入镇，陆沉装傻藏图，决定明早就去。",
      conflictPattern: "信息差博弈",
    },
    {
      chapterNumber: 4,
      workingTitle: "外来人",
      summary: "陆沉去镇上铁匠铺打新猎叉，发现石枭贴告示三倍工钱招向导，与赵大嘴喝酒套出“轮回烙印”一词。",
      conflictPattern: "情报套取",
    },
    {
      chapterNumber: 5,
      workingTitle: "荒原第一课",
      summary: "陆沉按照残图第一次单独深入荒原外围，智斗荒原狼群并刻下路线标记。",
      conflictPattern: "荒野生存",
    },
    {
      chapterNumber: 18,
      workingTitle: "九印归墟",
      summary: "符文在陆沉掌心浮出一行字：“九印归墟，万死归一。轮回不灭，门不开。”",
      conflictPattern: "真相揭示",
    },
  ],
};

async function acceptBeats(repo: FileSystemNovelRepository, ch: number): Promise<void> {
  const pending = await readPendingPick(repo);
  if (pending?.kind !== "beats") throw new Error(`expected beats, got ${pending?.kind}`);
  await answerPick(repo, ch, { kind: "beats", beats: pending.beats });
}

describe("Physical Spoiler Isolation & Inter-Chapter State Contracts", () => {
  it("physically strips late-game world bible secrets, endingAnchor, and volume twists from chapter-level static prefixes while preserving cross-role cache identity", () => {
    const cleanedBible = stripLateRevealWorldBibleBlocks(SAMPLE_WORLD_BIBLE, {
      currentVolumeNumber: 1,
      totalVolumes: 2,
      audience: "writer",
    });
    expect(cleanedBible).toContain("归墟之门");
    expect(cleanedBible).toContain("落星镇位于荒原边缘");
    expect(cleanedBible).not.toContain("灭世者");
    expect(cleanedBible).not.toContain("九枚完整轮回符文");
    expect(cleanedBible).not.toContain("铁之牢核心");

    const outlinerPrefix = buildStaticSystemPrefix({
      roleInstruction: "OUTLINER_ROLE",
      worldBible: SAMPLE_WORLD_BIBLE,
      styleGuide: "克制凝练",
      bookOutline: SAMPLE_BOOK_OUTLINE,
      audience: "outliner",
      currentVolumeNumber: 1,
    });
    const writerPrefix = buildStaticSystemPrefix({
      roleInstruction: "WRITER_ROLE",
      worldBible: SAMPLE_WORLD_BIBLE,
      styleGuide: "克制凝练",
      bookOutline: SAMPLE_BOOK_OUTLINE,
      audience: "writer",
      currentVolumeNumber: 1,
    });
    const criticPrefix = buildStaticSystemPrefix({
      roleInstruction: "CRITIC_ROLE",
      worldBible: SAMPLE_WORLD_BIBLE,
      styleGuide: "克制凝练",
      bookOutline: SAMPLE_BOOK_OUTLINE,
      audience: "critic",
      currentVolumeNumber: 1,
    });

    for (const prefix of [outlinerPrefix, writerPrefix, criticPrefix]) {
      expect(prefix).not.toContain("九印归墟");
      expect(prefix).not.toContain("万死归一");
      expect(prefix).not.toContain("灭世者");
      expect(prefix).not.toContain("铁之牢");
      expect(prefix).not.toContain("结局锚点：");
      expect(prefix).toContain("落星镇篇");
      expect(prefix).not.toContain("荒原探索篇");
    }

    // Shared prefix before roleInstruction MUST stay byte-identical across Outliner/Writer/Critic for DeepSeek cache hit!
    const marker = "================ 当前节点职责与纪律 ================";
    expect(outlinerPrefix.split(marker)[0]).toBe(writerPrefix.split(marker)[0]);
    expect(writerPrefix.split(marker)[0]).toBe(criticPrefix.split(marker)[0]);
  });

  it("extracts locked future spoiler terms and hard-blocks premature leaks in Ch2 while unlocking them at Ch18 or once committed", () => {
    const ch2Locked = extractLockedFutureSpoilerTerms({
      bookOutline: SAMPLE_BOOK_OUTLINE,
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 2,
    });
    const lockedTermSet = new Set(ch2Locked.map((t) => t.term));
    expect(lockedTermSet.has("九印归墟")).toBe(true);
    expect(lockedTermSet.has("万死归一")).toBe(true);
    expect(lockedTermSet.has("灭世者")).toBe(true);

    // Regression: scare quotes around everyday words locked "处理" for the whole book
    const withScareQuotes = extractLockedFutureSpoilerTerms({
      bookOutline: { ...SAMPLE_BOOK_OUTLINE, endingAnchor: "必须先“处理”掉“灭世者”的碎片，否则“门不开”。" },
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 2,
    }).map((t) => t.term);
    expect(withScareQuotes).toContain("灭世者");
    expect(withScareQuotes).not.toContain("处理");
    expect(withScareQuotes).not.toContain("门不开");

    // At Chapter 18 (or once established in canonicalFacts), "九印归墟" is unlocked!
    const ch18Locked = extractLockedFutureSpoilerTerms({
      bookOutline: SAMPLE_BOOK_OUTLINE,
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 18,
    });
    expect(ch18Locked.some((t) => t.term === "九印归墟")).toBe(false);

    // Draft-level 0-token leak detector catches leaked term in prose too
    const draftLeaks = detectDraftSpoilerLeaks("铁片背面刻着“九印归墟”四个古字。", ch2Locked);
    expect(draftLeaks.some((t) => t.term === "九印归墟")).toBe(true);
  });
});

describe("Tiered Autonomy Modes (L2 / L3 / L4)", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    closeAllNovelRepositories();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("enforces interactive step-by-step author checkpoints even for old configs that asked for one-click writing", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-autonomy-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);

    const config = createDefaultNovelConfig({
      slug: "autonomy-test",
      title: "统一边写边查测试",
      genre: "悬疑",
      premise: "测试去掉一键生成后统一走边写边选流程",
      targetTotalChapters: 6,
      chaptersPerVolume: 6,
    });
    config.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
    // Simulate a legacy novel.config.yaml still carrying classic/full_auto settings
    Object.assign(config.style.craft, { draftWorkflow: "classic", autonomyMode: "full_auto", outlinerBakeoff: "always" });

    const buildBody = (ch: number) =>
      [
        `“第${ch}章的雨下得太急了，”林远推开铁门，把浸湿的草帽扣在木桌上，“老陈，你说过今晚把账本交出来。”`,
        `老陈缩在柜台后头，手指敲着算盘珠子：“急什么，这铺子外头站着三拨人，你先告诉我谁派你来的。”`,
        `林远没绕弯子，把一枚带缺口的铜钥匙按在柜台上。铜面擦过油灯火光，照出老陈骤然发紧的眉梢。`,
        `“港口东仓的锁我昨天夜里撬过一次，”林远压低声音，“里头空了半排箱子，只剩你签过字的提货单。”`,
        `老陈脸色一白，伸手去够桌底的短棍，却被林远反手按住手腕。屋外巷口忽然传来急促的脚步声，雨棚被重物砸得闷响。`,
        `“来不及扯皮了，”林远把提货单折进内袋，转身拉灭油灯，“从后窗走，还是留在这儿等他们破门？”`,
      ]
        .join("\n\n")
        .repeat(4);

    let activeCh = 1;
    const mockGateway: LLMGateway = {
      setEventListener() {},
      getUsage: () => ({
        totalPromptTokens: 100,
        totalCacheHitTokens: 40,
        totalCompletionTokens: 80,
        estimatedCostUsd: 0.001,
      }),
      loadUsage() {},
      async complete(req: LLMCompletionRequest): Promise<LLMCompletionResult> {
        const label = req.label ?? "";
        const m = label.match(/ch-(\d+)/);
        if (m?.[1]) activeCh = Number.parseInt(m[1], 10);

        if (label.startsWith("directions:")) {
          return {
            content: JSON.stringify({
              directions: [1, 2, 3, 4].map((n) => ({
                title: `第${activeCh}章走向${n}`,
                summary: `林远与老陈第${activeCh}章展开第${n}种博弈。`,
                offstage: "",
                cast: ["林远", "老陈"],
                place: "老陈杂货铺",
                conflict: (["对峙", "潜入", "谈判", "抉择"] as const)[(activeCh + n) % 4],
                ending: (["reveal", "freeze_action", "hook_dialogue", "reversal"] as const)[(activeCh + n) % 4],
                changes: [],
              })),
            }),
            promptTokens: 10,
            cacheHitTokens: 0,
            completionTokens: 10,
            estimatedCostUsd: 0.0001,
            durationMs: 1,
          };
        }

        if (label.startsWith("frame:")) {
          return {
            content: JSON.stringify({
              title: `第${activeCh}章测试标题`,
              povCharacter: "林远",
              featuredCharacters: ["林远", "老陈"],
              emotionalBeat: "payoff",
              startLocation: "老陈杂货铺",
              start: "林远推门进铺拍出铜钥匙逼问账本",
              endLocation: "杂货铺后窗",
              end: "两人带提货单从后窗撤离",
              outlineStep: "往本卷目标推进一步",
              beats: [1, 2, 3].map((n) => ({ place: "老陈杂货铺", who: ["林远"], action: `林远做第${n}件事`, obstacle: "有人阻拦", result: `第${n}件事办成` })),
              mustHappen: ["拿到提货单"],
              facts: [],
              secrets: [],
            }),
            promptTokens: 10,
            cacheHitTokens: 0,
            completionTokens: 10,
            estimatedCostUsd: 0.0001,
            durationMs: 1,
          };
        }

        if (label.startsWith("writer:")) {
          return {
            content: buildBody(activeCh),
            promptTokens: 10,
            cacheHitTokens: 0,
            completionTokens: 10,
            estimatedCostUsd: 0.0001,
            durationMs: 1,
          };
        }

        if (label.startsWith("fact-check:")) {
          return {
            content: JSON.stringify({ uses: [], knows: [], conflicts: [] }),
            promptTokens: 10,
            cacheHitTokens: 0,
            completionTokens: 10,
            estimatedCostUsd: 0.0001,
            durationMs: 1,
          };
        }

        return {
          content: JSON.stringify({
            characterUpdates: [],
            newCharacters: [],
            newForeshadowing: [],
            foreshadowingUpdates: [],
            canonicalFactsAdd: [],
            canonicalFactsSupersede: [],
            timelineAdvance: {
              daysElapsed: 1,
              newTimeOfDay: "夜",
              eventSummary: `第${activeCh}章林远逼问老陈`,
            },
            chapterSummary: {
              summary: `第${activeCh}章林远逼问老陈并撤离。`,
              keyEvents: [`第${activeCh}章对质`],
              unresolvedThreads: [],
              endingState: "夜雨中撤出杂货铺",
            },
          }),
          promptTokens: 10,
          cacheHitTokens: 0,
          completionTokens: 10,
          estimatedCostUsd: 0.0001,
          durationMs: 1,
        };
      },
    };

    // Seed project cleanly at ch-000
    await repo.initStructure();
    await repo.writeConfig(config);
    await repo.writeWorldBible("雨港城是一个多雨的港口城市。");
    await repo.writeStyleGuide("对话干脆利落。");
    await repo.writeBookOutline({
      premise: "查清港口失窃案",
      theme: "真相与代价",
      protagonistArc: "步步逼近真相",
      endingAnchor: "抓获幕后黑手",
      volumes: [
        {
          volumeNumber: 1,
          title: "雨港暗涌",
          chapterRange: [1, 6],
          goal: "查清东仓提货单去向",
          climax: "夜袭东仓",
          keyTurningPoint: "发现内鬼身份",
        },
      ],
    });
    await repo.writeVolumeOutline({
      volumeNumber: 1,
      title: "雨港暗涌",
      mainConflict: "林远追查失窃提货单",
      milestones: [],
      chapterSketches: [],
    });
    await repo.writeCharacters([
      {
        id: "char_lin",
        name: "林远",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "老陈杂货铺",
        personalityCore: "冷静果断",
        speechStyle: "短句直给",
        voiceSamples: ["把账本交出来。"],
        currentGoal: "追查失窃货物",
        inventory: ["铜钥匙"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 0,
      },
      {
        id: "char_chen",
        name: "老陈",
        gender: "male",
        aliases: [],
        role: "supporting",
        status: "alive",
        location: "老陈杂货铺",
        personalityCore: "圆滑怕事",
        speechStyle: "爱绕弯子",
        voiceSamples: ["急什么，外头全是眼线。"],
        currentGoal: "自保",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 0,
      },
    ]);
    await repo.writeForeshadowing([]);
    await repo.writeCanonicalFacts([]);
    await repo.writeDirectorNotes([]);
    await repo.writeTimeline({
      currentDay: 1,
      timeOfDay: "夜",
      seasonOrDate: "秋雨",
      recentEvents: [],
    });
    await repo.writeVolumeSummaries([]);
    await repo.writeSagaSummaries([]);
    await repo.writeChapterSummaries([]);
    await repo.writeRunState({
      currentChapter: 1,
      currentStage: "OUTLINE",
      completedChapters: 0,
      usage: {
        totalPromptTokens: 0,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 0,
        estimatedCostUsd: 0,
      },
      updatedAt: new Date().toISOString(),
    });
    await repo.saveSnapshot(0);

    const events: EngineEvent[] = [];
    const orchestrator = new StoryOrchestrator(repo, mockGateway, (e) => events.push(e));

    // Even with legacy classic + full_auto, runChapters MUST pause at every author checkpoint!
    const step1 = await orchestrator.runChapters({ chapters: 3 });
    expect(step1.awaitingPick).toBe("directions");
    expect(step1.chaptersCompletedThisRun).toBe(0);
    expect((await readPendingPick(repo))?.kind).toBe("directions");

    await answerPick(repo, 1, { kind: "directions", indexes: [1], note: "", acceptFarPoints: false });
    expect((await orchestrator.runChapters({ chapters: 3, resume: true })).awaitingPick).toBe("beats");
    await acceptBeats(repo, 1);
    const step2 = await orchestrator.runChapters({ chapters: 3, resume: true });
    expect(step2.awaitingPick).toBe("drafts");
    expect(step2.chaptersCompletedThisRun).toBe(0);

    await answerPick(repo, 1, { kind: "drafts", index: 1 });
    const step3 = await orchestrator.runChapters({ chapters: 3, resume: true });
    expect(step3.awaitingPick).toBe("final");
    expect(step3.chaptersCompletedThisRun).toBe(0);

    const finalPick = await readPendingPick(repo);
    expect(finalPick?.kind).toBe("final");
    if (finalPick?.kind === "final") {
      await answerPick(repo, 1, { kind: "final", body: finalPick.body });
    }
    const step4 = await orchestrator.runChapters({ chapters: 2, resume: true });
    expect(step4.chaptersCompletedThisRun).toBe(1);
    expect(step4.awaitingPick).toBe("directions");
    expect(step4.plannedChapter).toBe(2);
    expect(events.some((e) => e.type === "awaiting_pick" && e.kind === "final")).toBe(true);
  });
});
