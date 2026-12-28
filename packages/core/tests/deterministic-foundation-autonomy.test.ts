import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  answerPick,
  buildChapterContractDirective,
  buildOutlinerGateSchema,
  buildStaticSystemPrefix,
  checkDraftContractConsistency,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  detectDraftQuantifiedDeliverableMismatch,
  detectDraftSpoilerLeaks,
  detectPrematureSpoilerLeak,
  extractExpectedQuantifiedOutcomes,
  extractLockedFutureSpoilerTerms,
  readPendingPick,
  shouldPauseAfterOutline,
  stripLateRevealWorldBibleBlocks,
  validateChapterContractGate,
  type BookOutline,
  type ChapterBeats,
  type EngineEvent,
  type LLMCompletionRequest,
  type LLMCompletionResult,
  type LLMGateway,
  type VolumeOutline,
} from "../src/index.js";
import { runDraftLintCriticStage } from "../src/core/orchestrator/draft-critic-loop.js";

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

function makeBaseBeats(overrides: Partial<ChapterBeats> = {}): ChapterBeats {
  return {
    chapterNumber: 2,
    volumeNumber: 1,
    title: "三道烙印与一块碎铁",
    povCharacter: "陆沉",
    openingType: "tension",
    endingType: "reveal",
    emotionalBeat: "buildup",
    conflictPattern: "以命换命",
    coreConflict: "陆沉必须杀掉异兽救出陆昭",
    protagonistGoal: "取猎叉设饵击杀异兽",
    midChapterTurn: "利用旧伤疤半息僵直反杀",
    payoffPoint: "击杀异兽救出陆昭并摸出碎铁片",
    chapterHook: "碎铁片背面有残缺地图线，明早要再探巢穴。",
    forbiddenClosingMotifs: [],
    featuredCharacters: ["陆沉", "陆昭"],
    beats: [
      {
        order: 1,
        sceneLocation: "禁地石缝",
        characters: ["陆沉", "陆昭"],
        action: "陆沉观察异兽扑击规律，回镇取猎叉绳索。",
        obstacle: "异兽堵在石缝外",
        turn: "找到侧缝绕行回镇",
        delta: "拿到猎叉与绳索并确认异兽弱点",
      },
      {
        order: 2,
        sceneLocation: "石缝外乱石坡",
        characters: ["陆沉", "陆昭"],
        action: "以身为饵试探，触发死亡回溯后卡准半息僵直两叉捅穿旧疤，烙印涨到三道，剖腹取出碎铁片。",
        obstacle: "异兽速度极快反扑致命",
        turn: "借回溯记忆避开致命一爪完成反杀",
        delta: "异兽毙命，陆昭脱险，获得碎铁片且烙印增至三道",
      },
    ],
    doNotRecap: [],
    secretsDoNotRevealYet: [],
    foreshadowingToPlant: [],
    foreshadowingToAdvanceOrResolve: [],
    targetWordRange: [2000, 3400],
    ...overrides,
  };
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

    const leakyBeats = makeBaseBeats({
      chapterHook: "陆沉翻过铁片背面，看见一行歪扭刻字：“陨星谷，九印归墟。”",
    });
    const leak = detectPrematureSpoilerLeak(leakyBeats, ch2Locked);
    expect(leak?.term).toBe("九印归墟");

    // Outliner hard Zod gate MUST reject the leaky Ch2 outline
    const gateSchema = buildOutlinerGateSchema({
      cooldownLockedResolutionTypes: [],
      characters: [],
      ledgerResources: [],
      hasDirectorOverride: false,
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 2,
      lockedSpoilerTerms: ch2Locked,
    });
    const parsedLeaky = gateSchema.safeParse(leakyBeats);
    expect(parsedLeaky.success).toBe(false);
    if (!parsedLeaky.success) {
      expect(parsedLeaky.error.issues.some((i) => i.message.includes("九印归墟"))).toBe(true);
    }

    // Mentioning a locked secret ONLY inside secretsDoNotRevealYet MUST NOT trigger a false positive
    const cleanBeats = makeBaseBeats({
      secretsDoNotRevealYet: ["九印归墟的完整含义留待后期揭示"],
    });
    expect(gateSchema.safeParse(cleanBeats).success).toBe(true);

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

  it("enforces inter-chapter state contracts without blocking intentional replan or legitimate location jumps", () => {
    // 1. Ch3 silently fleeing town tonight while claiming aligned collides with Ch4 in-town blacksmith/tavern sketch
    const ch3SilentCollision = makeBaseBeats({
      chapterNumber: 3,
      title: "陨星谷的地图",
      chapterHook: "陆沉决定今晚就走，背起包袱连夜动身，第一个迈出了门槛冲向北坡。",
      chapterContract: {
        endLocation: "北坡荒原入口",
        allowsSceneJump: true,
        nextChapterHandoffStatus: "aligned",
        handoffNote: "连夜出发进荒原",
        requiredDeliverables: ["拼合陨星谷残图"],
      },
    });
    const collisionErrors = validateChapterContractGate({
      beats: ch3SilentCollision,
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 3,
    });
    expect(collisionErrors.length).toBeGreaterThan(0);
    expect(collisionErrors[0]).toContain("章间接口冲突");

    // 2. Explicit replan (`nextChapterHandoffStatus: "replan_next_sketch"`) IS ALLOWED so plot can diverge freely!
    const ch3ExplicitReplan = makeBaseBeats({
      chapterNumber: 3,
      title: "陨星谷的地图",
      chapterHook: "陆沉背起包袱连夜动身，抢在石枭封锁前潜出落星镇。",
      chapterContract: {
        endLocation: "镇北外围沟谷",
        allowsSceneJump: true,
        nextChapterHandoffStatus: "replan_next_sketch",
        handoffNote: "主角提前连夜离镇，下一章将铁匠铺与赵大嘴套话改在镇外荒原驿站/哨卡自然展开",
        requiredDeliverables: ["拼合陨星谷残图"],
      },
    });
    expect(
      validateChapterContractGate({
        beats: ch3ExplicitReplan,
        volumeOutline: SAMPLE_VOLUME_OUTLINE,
        chapterNumber: 3,
      }),
    ).toEqual([]);

    // And Ch4 automatically receives the explicit replan handoff directive!
    const ch4Directive = buildChapterContractDirective({
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 4,
      previousBeats: ch3ExplicitReplan,
    });
    expect(ch4Directive).toContain("上一章已显式改道交接");
    expect(ch4Directive).toContain("镇外荒原驿站/哨卡");

    // 3. Normal location jump from Ch4 (in town) to Ch5 (wilderness) is 100% allowed even in aligned mode!
    const ch4NormalJump = makeBaseBeats({
      chapterNumber: 4,
      title: "外来人",
      chapterHook: "天色未明，陆沉背着新猎叉连夜动身，步入镇北荒原。",
      chapterContract: {
        endLocation: "荒原边缘小径",
        allowsSceneJump: true,
        nextChapterHandoffStatus: "aligned",
        handoffNote: "天亮前离镇，自然衔接第5章荒原遇狼",
        requiredDeliverables: ["套出轮回烙印一词", "安置陆昭到老槐家"],
      },
    });
    expect(
      validateChapterContractGate({
        beats: ch4NormalJump,
        volumeOutline: SAMPLE_VOLUME_OUTLINE,
        chapterNumber: 4,
      }),
    ).toEqual([]);

    // 4. Causal contradiction in Ch2 ("未死却凭空多出第三道烙印") is hard-rejected in both Outliner gate & draft pre-check!
    const ch2BrokenCausal = makeBaseBeats({
      chapterNumber: 2,
      chapterHook: "他低头看手臂——三道烙印。可这回他没死，烙印却凭空多出一道。",
    });
    const causalErrors = validateChapterContractGate({
      beats: ch2BrokenCausal,
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 2,
    });
    expect(causalErrors.some((e) => e.includes("章内因果契约冲突"))).toBe(true);

    // Regression: surviving with an unchanged mark count was rejected as "grew without dying"
    for (const chapterHook of ["他重伤但未死，烙印保持五道。", "这回他没死，烙印没有增加。", "他没死，手臂上三道烙印还在发烫。"]) {
      expect(
        validateChapterContractGate({
          beats: makeBaseBeats({ chapterNumber: 2, chapterHook }),
          volumeOutline: SAMPLE_VOLUME_OUTLINE,
          chapterNumber: 2,
        }),
      ).toEqual([]);
    }

    const draftCausalIssues = checkDraftContractConsistency({
      body: "这回他没死，可手臂上的暗红纹路却凭空多出一道，变成三道。",
      volumeOutline: SAMPLE_VOLUME_OUTLINE,
      chapterNumber: 2,
    });
    expect(draftCausalIssues.length).toBeGreaterThan(0);
  });

  it("0-token detects when Writer draft drops a quantified deliverable or title outcome (e.g. 三道烙印)", () => {
    const ch2Beats = makeBaseBeats({
      chapterNumber: 2,
      title: "三道烙印与一块碎铁",
      chapterContract: {
        endLocation: "荒原禁地石缝口",
        allowsSceneJump: false,
        nextChapterHandoffStatus: "aligned",
        handoffNote: "击杀异兽后返回落星镇",
        requiredDeliverables: ["本章新增死亡回溯一次，烙印从两道增至三道", "剖腹取出碎铁片"],
      },
    });

    const expected = extractExpectedQuantifiedOutcomes(ch2Beats);
    expect(expected.some((e) => e.count === 3 && e.unit === "道")).toBe(true);

    // Draft forgets the 3rd mark ("死两回换一条命", never mentions 三道/第三道) -> MUST catch!
    const missingDraft =
      "陆沉双手握死短刀猛捅，异兽瘫倒在地。“死两回换一条命，”他抹了把血，从兽腹摸出一块碎铁片，袖口底下那道暗红纹路微微发烫。";
    const mismatches = detectDraftQuantifiedDeliverableMismatch(missingDraft, ch2Beats);
    expect(mismatches.length).toBeGreaterThan(0);
    expect(mismatches[0]).toContain("3道");

    // Draft fulfills "第三道" / "三道" -> MUST pass cleanly!
    const fulfilledDraft =
      "回溯再睁眼，陆沉卡准半息僵直反杀异兽。他撩起袖子，小臂上已是三道暗红烙印，最新那道边缘还在渗血。";
    expect(detectDraftQuantifiedDeliverableMismatch(fulfilledDraft, ch2Beats)).toEqual([]);

    // Non-quantified/non-deliverable units like "三倍工钱与四个字" MUST NOT false-positive!
    const ch4Beats = makeBaseBeats({
      chapterNumber: 4,
      title: "三倍工钱与四个字",
      chapterContract: {
        endLocation: "落星镇陆沉家",
        allowsSceneJump: false,
        nextChapterHandoffStatus: "aligned",
        handoffNote: "准备明早出发",
        requiredDeliverables: ["套出轮回烙印一词"],
      },
    });
    expect(
      detectDraftQuantifiedDeliverableMismatch("赵大嘴压低声音吐出轮回烙印一词。", ch4Beats),
    ).toEqual([]);
  });

  it("forces a targeted Writer rewrite even if Critic returns pass=true when 0-token deliverable gate fires", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-deliverable-gate-"));
    try {
      const repo = new FileSystemNovelRepository(tmpDir);
      const config = createDefaultNovelConfig({
        slug: "deliverable-gate-test",
        title: "交付硬门禁测试",
        genre: "玄幻",
        premise: "测试正文交付物硬门禁",
        targetTotalChapters: 3,
        chaptersPerVolume: 3,
      });
      config.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
      config.style.antiDryness.minWordsPerBeat = 150;
      config.style.craft.outlinerBakeoff = "off";
      config.style.antiRepetition.lineEditorMode = "off";

      let writerCalls = 0;
      let secondDraftPrompt = "";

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
          if (label.startsWith("outliner:")) {
            const beats = makeBaseBeats({
              chapterNumber: 1,
              title: "三道烙印与一块碎铁",
              povCharacter: "陆沉",
              featuredCharacters: ["陆沉", "陆昭"],
              targetWordRange: [800, 2000],
              chapterContract: {
                endLocation: "荒原石缝口",
                allowsSceneJump: false,
                nextChapterHandoffStatus: "aligned",
                handoffNote: "杀兽后返镇",
                requiredDeliverables: ["烙印从两道增至三道", "取得碎铁片"],
              },
            });
            return {
              content: JSON.stringify(beats),
              promptTokens: 10,
              cacheHitTokens: 0,
              completionTokens: 10,
              estimatedCostUsd: 0.0001,
              durationMs: 1,
            };
          }
          if (label.startsWith("writer:")) {
            writerCalls += 1;
            const userMsg = req.messages.map((m) => m.content).join("\n");
            if (writerCalls === 2) {
              secondDraftPrompt = userMsg;
            }
            const coreLine =
              writerCalls === 1
                ? "“死两回换一条命，”陆沉拔出猎叉，从异兽腹中摸出一块碎铁片，手臂上的纹路隐隐发烫。"
                : "回溯后再睁眼，陆沉卡准半息僵直捅穿旧疤，小臂上已清晰浮现三道暗红烙印，他从异兽腹中摸出碎铁片。";
            const prose = [
              "“哥，别冲过去！”陆昭背靠石壁喊了一声，碎石顺着岩棱哗啦滚落，砸在她脚边溅起一层灰尘，风卷着野草碎屑扑在两人脸上。",
              coreLine,
              "“你疯了吗？刚才那一爪差点拍碎你的胸口。”陆昭攥紧旧皮袄袖口，眼眶发红地盯着他，声音发抖，后腰撕裂的布条还在滴血。",
              "“猜对了它的破绽，就不算疯。”陆沉收起碎铁片，顺着石缝望向暮色沉沉的北坡路口，风里带着草根腥气和一股淡淡的焦炭味。",
              "两人沿着窄沟边缘往外挪，石缝外头的野草被狂风压倒一片，远处的歪脖子松树在灰白残阳里拉出长影，沟底碎石踩上去咔嚓作响。",
              "“你手臂底下藏着什么？刚才袖子裂开我都看见了。”陆昭停下步子堵住窄口，伸手想去掀他的布条，指尖擦过渗血的旧麻衣。",
              "“回去再说，天彻底黑透前得赶回镇子。”陆沉侧身绕开她的手指，把猎叉横在肩头加快了脚程，眼神始终留意北边那条土路。",
              "“每次都这一句！”陆昭气得跺脚，却还是快步跟上，顺手替他把背后渗血的破布角掖紧了些，嘴里嘟囔着今晚非得问个明白。",
              "快到镇西土坡时，老槐树下的灯笼已经亮了，风里飘来一阵铁匠铺炉火混着糙米酒的焦香味道，几个晚归的猎户正背着兽皮进巷。",
              "陆沉放慢脚步，先观察巷口动静，确认街角无人盯梢，才推开自家吱呀作响的旧木门，让陆昭先进院里歇气，自己则把柴堆往门边挪了半尺。",
              "他反手插上门闩，背靠门板喘了口气，掌心那块带豁口的碎铁片凉得发沉，断茬边缘蹭得指腹生疼，上头歪扭的纹路在昏暗屋里泛着哑光。",
              "“明早天不亮我得去趟老周那儿打副新叉头。”陆沉把包袱搁在木桌上，低声交代妹妹先去烧锅热水，自己坐到油灯旁把断齿猎叉摆开细看。",
              "陆昭端着半瓢冷水从灶房出来，往他肩头按了一块干净湿布，力道不轻不重，嘴上依旧不饶人：“你要是明天再敢瞒着我一个人钻禁地，我就把你这套索全剪断。”",
              "陆沉没接茬，只把湿布往伤口上压实了些，听着窗外北风刮过土墙的呜咽声。院墙外头远处酒肆传来的喧哗渐渐低下去，镇东方向隐约亮起两盏高挑的灯笼。",
              "他把碎铁片贴肉收进内袋，起身拨亮灯芯，心里算着明早卯时前得先去老槐叔屋里打听清楚那帮灰袍外来人的来头，免得还没摸到谷口就被人先堵在镇子里。",
            ].join("\n\n");
            return {
              content: prose,
              promptTokens: 10,
              cacheHitTokens: 0,
              completionTokens: 10,
              estimatedCostUsd: 0.0001,
              durationMs: 1,
            };
          }
          if (label.startsWith("critic:")) {
            // Deliberately simulate an overly lenient Critic that returns pass=true on attempt 1!
            return {
              content: JSON.stringify({
                pass: true,
                overallScore: 88,
                naturalnessScore: 86,
                clarityScore: 88,
                engagementScore: 87,
                hookPullScore: 85,
                continuityErrors: [],
                oocIssues: [],
                bloatIssues: [],
                naturalnessIssues: [],
                engagementIssues: [],
                beatCoverage: { coveredCount: 2, missingBeats: [] },
                revisionInstructions: "",
              }),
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
              timelineAdvance: { daysElapsed: 0, newTimeOfDay: "日暮", eventSummary: "杀兽得铁片" },
              chapterSummary: {
                chapterNumber: 1,
                title: "三道烙印与一块碎铁",
                openingType: "tension",
                endingType: "reveal",
                emotionalBeat: "payoff",
                conflictPattern: "以命换命",
                summary: "陆沉反杀异兽，手臂增至三道烙印并取得碎铁片。",
                keyEvents: ["反杀异兽", "烙印增至三道"],
                unresolvedThreads: [],
                endingState: "石缝口准备返镇",
                wordCount: 900,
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

      await repo.initStructure();
      await repo.writeConfig(config);
      await repo.writeWorldBible("落星镇外是荒原。");
      await repo.writeStyleGuide("短句克制。");
      await repo.writeBookOutline(SAMPLE_BOOK_OUTLINE);
      await repo.writeVolumeOutline(SAMPLE_VOLUME_OUTLINE);
      await repo.writeCharacters([
        {
          id: "char_luchen",
          name: "陆沉",
          gender: "male",
          aliases: [],
          role: "protagonist",
          status: "alive",
          location: "荒原石缝",
          personalityCore: "冷静",
          speechStyle: "短句",
          voiceSamples: ["猜对了。"],
          currentGoal: "救妹妹",
          inventory: ["猎叉"],
          knownFacts: [],
          relationships: {},
          lastAppearedChapter: 0,
        },
        {
          id: "char_luzhao",
          name: "陆昭",
          gender: "female",
          aliases: [],
          role: "supporting",
          status: "alive",
          location: "荒原石缝",
          personalityCore: "倔强",
          speechStyle: "语速快",
          voiceSamples: ["你疯了！"],
          currentGoal: "护着哥",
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
        timeOfDay: "日暮",
        seasonOrDate: "初秋",
        recentEvents: [],
      });
      await repo.writeVolumeSummaries([]);
      await repo.writeSagaSummaries([]);
      await repo.writeChapterSummaries([]);
      await repo.writeRunState({
        currentChapter: 1,
        currentStage: "OUTLINE",
        completedChapters: 0,
        rewriteAttempt: 0,
        usage: {
          totalPromptTokens: 0,
          totalCacheHitTokens: 0,
          totalCompletionTokens: 0,
          estimatedCostUsd: 0,
        },
        updatedAt: new Date().toISOString(),
      });
      await repo.saveSnapshot(0);

      const beats: ChapterBeats = {
        chapterNumber: 1,
        volumeNumber: 1,
        title: "三道烙印与一块碎铁",
        povCharacter: "陆沉",
        openingType: "tension",
        endingType: "reveal",
        emotionalBeat: "payoff",
        conflictPattern: "以命换命",
        openingBridge: "寒夜荒原石缝，陆沉紧握生锈猎叉迎战异兽",
        coreConflict: "异兽破口扑杀",
        protagonistGoal: "杀兽护妹并夺下铁片",
        midChapterTurn: "猎叉折断，陆沉以臂引兽反杀",
        payoffPoint: "斩杀异兽，小臂烙印增至三道，捡获碎铁片",
        chapterHook: "铁片背面浮现模糊徽记",
        featuredCharacters: ["char_luchen", "char_luzhao"],
        chapterContract: {
          endLocation: "荒原石缝口",
          allowsSceneJump: false,
          nextChapterHandoffStatus: "aligned",
          handoffNote: "兄妹带着碎铁片准备返回落星镇",
          requiredDeliverables: ["陆沉斩杀异兽并拿到铁片", "陆沉小臂烙印变成3道"],
        },
        beats: [
          {
            order: 1,
            weight: "normal",
            sceneLocation: "荒原石缝",
            characters: ["陆沉", "陆昭"],
            action: "异兽猛扑石缝，陆沉架叉硬抗",
            delta: "石缝崩塌一角",
          },
          {
            order: 2,
            weight: "spotlight",
            sceneLocation: "荒原石缝口",
            characters: ["陆沉", "陆昭"],
            action: "陆沉借断叉反刺异兽咽喉，小臂浮现三道烙印并捡起碎铁片",
            delta: "斩杀异兽，烙印增至三道",
          },
        ],
        doNotRecap: [],
        secretsDoNotRevealYet: [],
        foreshadowingToPlant: [],
        foreshadowingToAdvanceOrResolve: [],
        targetWordRange: [600, 1800],
      };

      const chars = await repo.readCharacters();
      const draftRes = await runDraftLintCriticStage({
        repo,
        gateway: mockGateway,
        emit: () => {},
        persistStage: async () => {},
        config,
        chapterNumber: 1,
        completedChapters: 0,
        minStageOrder: 0,
        worldBible: "落星镇外是荒原。",
        styleGuide: "短句克制。",
        styleReference: null,
        bookOutline: SAMPLE_BOOK_OUTLINE,
        volumeOutline: SAMPLE_VOLUME_OUTLINE,
        volumeSummaries: [],
        sagaSummaries: [],
        worldLedger: null,
        beats,
        timeline: {
          currentDay: 1,
          timeOfDay: "日暮",
          seasonOrDate: "初秋",
          recentEvents: [],
        },
        characters: chars,
        featuredNamesOrIdsOverride: beats.featuredCharacters,
        relevantForeshadowing: [],
        canonicalFacts: [],
        recentSummaries: [],
        historyHits: [],
        rollingBanlist: [],
        whitelist: ["陆沉", "陆昭"],
        recentChapterObjs: [],
        recentChapterEndings: [],
        ledgerBeforeResources: [],
        ledgerAfterResources: [],
        closingContext: {
          mode: "normal",
          chapterNumber: 1,
          volumeNumber: 1,
          volumeEndChapter: 15,
          isFinalVolume: false,
          openEnding: false,
          serialMode: "fixed",
          chaptersRemainingInVolume: 14,
        },
      });
      // Attempt 1 dropped "三道" even though Critic returned pass=true -> 0-token gate MUST have forced attempt 2!
      expect(writerCalls).toBe(2);
      expect(secondDraftPrompt).toContain("0-Token 硬门禁必改项");
      expect(secondDraftPrompt).toContain("3道");
      expect(draftRes.draftBody).toContain("三道暗红烙印");
    } finally {
      closeAllNovelRepositories(tmpDir);
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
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

  it("evaluates pause decisions accurately across L2, L3, and L4", () => {
    expect(
      shouldPauseAfterOutline({ autonomyMode: "director_every_chapter", tier: "standard" }).pause,
    ).toBe(true);
    expect(
      shouldPauseAfterOutline({
        autonomyMode: "director_key_chapters",
        tier: "key",
        tierReasons: ["黄金开篇第1章"],
      }),
    ).toMatchObject({ pause: true });
    expect(
      shouldPauseAfterOutline({ autonomyMode: "director_key_chapters", tier: "standard" }).pause,
    ).toBe(false);
    expect(shouldPauseAfterOutline({ autonomyMode: "full_auto", tier: "key" }).pause).toBe(false);
    expect(
      shouldPauseAfterOutline({ autonomyMode: "full_auto", tier: "standard", outlineOnly: true })
        .pause,
    ).toBe(true);
  });

  it("enforces interactive step-by-step author checkpoints even for legacy classic/full_auto configs", async () => {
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
    config.style.craft.draftWorkflow = "classic";
    config.style.craft.autonomyMode = "full_auto";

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
                offPlan: n === 4,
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
      rewriteAttempt: 0,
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
    const step1 = await orchestrator.runChapters({ chapters: 3, autonomyMode: "full_auto" });
    expect(step1.awaitingPick).toBe("directions");
    expect(step1.chaptersCompletedThisRun).toBe(0);
    expect((await readPendingPick(repo))?.kind).toBe("directions");

    await answerPick(repo, 1, { kind: "directions", indexes: [1], note: "", acceptFarPoints: false });
    const step2 = await orchestrator.runChapters({ chapters: 3, resume: true, autonomyMode: "full_auto" });
    expect(step2.awaitingPick).toBe("drafts");
    expect(step2.chaptersCompletedThisRun).toBe(0);

    await answerPick(repo, 1, { kind: "drafts", index: 1 });
    const step3 = await orchestrator.runChapters({ chapters: 3, resume: true, autonomyMode: "full_auto" });
    expect(step3.awaitingPick).toBe("final");
    expect(step3.chaptersCompletedThisRun).toBe(0);

    const finalPick = await readPendingPick(repo);
    expect(finalPick?.kind).toBe("final");
    if (finalPick?.kind === "final") {
      await answerPick(repo, 1, { kind: "final", body: finalPick.body });
    }
    const step4 = await orchestrator.runChapters({ chapters: 2, resume: true, autonomyMode: "full_auto" });
    expect(step4.chaptersCompletedThisRun).toBe(1);
    expect(step4.awaitingPick).toBe("directions");
    expect(step4.plannedChapter).toBe(2);
    expect(events.some((e) => e.type === "awaiting_pick" && e.kind === "final")).toBe(true);
  });
});
