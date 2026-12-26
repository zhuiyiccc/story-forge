import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  StoryOrchestrator,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  evaluateLineEditorGuard,
  generateStoryProposals,
  resolveVolumeClosingContext,
  type EngineEvent,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StyleLintReport,
  type UsageStats,
} from "../src/index.js";

function makeSolidBody(chapterNum: number, withCliche = false): string {
  const clicheLine = withCliche
    ? "\n\n屋里空气仿佛凝固，陈砚嘴角勾起一抹不易察觉的弧度，盯着桌上的名单。"
    : "";

  if (chapterNum === 1) {
    return [
      "铁轨震动传进脚底，陈砚把领口拉高两寸，盯着远方昏黄的信号灯。海港夜雾比先前更浓，港务局钟楼敲过十一下，远处集装箱吊臂的红灯在云层下若隐若现。",
      "“你来晚了七分钟。”林霜把半冷的豆浆推到桌角，没抬头看门，只拿铅笔在图纸边敲了敲，“巡防队刚换完岗，南门那边多加了一组探照灯。”",
      "“路上碰到辆没牌照的面包车，多绕了两道弯。”陈砚拉开木椅坐下，甩掉袖口雨水，“周明留下的三号箱单核对完了没有？”",
      "林霜把一页折过角的蓝图推过来，食指点在靠近码头的虚线方框上：“核对到一半就发现不对劲。报关单写的是农机零件，可毛重比正常标重沉了四成，而且接货人签字笔迹跟上个月报废的那批船用阀一模一样。”",
      "“也就是说，货从来没离过港。”陈砚端起豆浆抿了一口，已经彻底凉透，带着淡淡焦糊味，“对方借着转运名义，把东西倒进了自己租下的冷库。”",
      "窗外忽然掠过一束车灯，把墙上挂着的港区潮汐表照得惨白。林霜顺手拉严百叶窗，声音压低半拍：“更麻烦的是，冷库管理员老何今早请了病假，家里电话一直没人接。我托老同学查过医保记录，仁济医院压根没他的挂号单。”",
      "陈砚把图纸折成巴掌大小塞进内袋，从腰间摸出备用手电试了试开关：“今晚潮水两点退到最低，冷库西侧排水渠的铁栅栏去年台风冲松过两根。我们从水路绕过去，看看里面到底堆着什么。”",
      "“你疯了？西渠水深过腰，这天儿下去半小时腿就得抽筋。”林霜抓起椅背上的防水外套，动作却一点没慢，“行吧，算我倒霉。先说好，只拍照片不碰锁，真撞见巡夜的，各跑各的。”",
      `两人一前一后穿过堆满空塑料筐的后巷，湿冷风顺着墙缝灌进来，墙根野猫受惊窜上矮墙，碰翻了一只铁皮罐头，哐当滚出老远。陈砚抬手示意林霜停步，侧耳听了三秒，确认巷口没有脚步声跟来，才继续往排水渠暗门摸去。${clicheLine}`,
      "刚摸到铁栅栏外缘，手电微光扫过水面浮油，陈砚一眼瞥见栅栏底部绑着半截崭新的尼龙捆扎带，切口齐整，显然不到两小时前刚有人从里面剪断过原锁。",
    ].join("\n\n");
  }

  if (chapterNum === 2) {
    return [
      "“把绳扣挂紧了，下面石板全是油泥。”林霜蹲在水泥护栏边，指尖发白地拽着尼龙牵引绳，额前碎发被夜风吹得贴在眉骨上。",
      "陈砚踩着生锈爬梯一点点往下挪，胶底鞋蹭过湿滑砖壁发出闷响。渠底积水只淹到小腿肚，却冷得像刚化开的冰碴。他贴着拱形涵洞往前摸了二十多米，头顶忽然传来一阵低沉的压缩机启动震动，震得砖缝里的灰尘簌簌往下落。",
      "“上面就是二号冰库，”陈砚对着衣领里的微型耳麦低声报点，“通风井铁网拧着四颗新铆钉，不是旧件。”",
      "“别硬撬，听动静。”耳麦里夹杂着电流杂音，林霜语速很快，“北侧卸货台刚开进一台挂车，司机没熄火，驾驶室里坐着两个穿港务马甲的壮汉。我数过车牌尾号，跟上周报停的冷藏车队对上了。”",
      "陈砚收起扳手，顺着涵洞边缘的检修台阶往上爬到通风百叶后方。叶片缝隙透出冷白荧光灯，他眯眼往里扫了一圈，原本应该堆满海产纸箱的货架空了大半，中央空地上并排摆着六只涂满军绿防锈漆的铝合金密封箱，箱体侧边贴着鲜红的防潮封条。",
      "两名穿厚棉服的搬运工正拿撬棍起开最左侧箱盖，里面露出的并非鱼货，而是裹在黑色减震海绵里的精密光学镜头组件。穿黑皮夹克的工头站在一旁核对清单，手腕一翻露出半块破损表盘。",
      "“动作麻利点，三点半驳船靠岸，耽误了交货谁都兜不住。”工头把夹板往腋下一夹，吐了口白雾，“刚才南门那边说有个多事的条子在查老何，老板交代了，今晚卸完这批就撤掉二号库租赁合同。”",
      "陈砚屏住呼吸，把手机调成静音贴近百叶缝隙，连续拍下四张高清照片，重点对准密封箱侧面的序列号与工头手腕上那块裂纹表盘。刚准备收回手机，脚下湿滑铁梯忽然发出轻微嘎吱声。",
      "他立刻紧贴潮湿砖壁，把肩胛骨压进阴影死角，右手顺势扣住生锈扶手稳住重心。下方冷风机恰好发出一次沉闷的换气轰鸣，刚好压住了铁梯余震。",
      "“什么声音？”搬运工停下撬棍朝高处张望了两眼，“是不是野猫钻进通风道了？”",
      "“别瞎琢磨，赶紧封箱装车。”工头把清单拍回搬运工胸口，自己却仍抬着手电光柱直直扫过百叶缝隙，冷光擦着陈砚帽檐掠了过去。",
      "足足僵持了五秒，光柱才缓缓垂回地面。冰库铁门滑开的轰隆声再次响起，叉车倒车蜂鸣刺耳地回荡在空荡厂房里。陈砚趁机倒退两级台阶，把手机揣回贴身内袋，指尖沿着冰凉墙砖迅速滑回暗渠通道。",
    ].join("\n\n");
  }

  return [
    "配电间铁门没反锁，陈砚侧身闪进去顺手扣上门栓，靠着冰冷配电柜缓了两口呼吸。值班台电热水壶的指示灯还亮着保温红光，桌角摊开的交接本上停着半行没写完的钢笔字，墨迹边缘甚至还没完全干透。",
    "“我进配电间了，冰库里那帮人刚听见响动，正拿手电往西渠绕。”陈砚迅速翻拍交接本上的两页记录，指腹抹过旁边半凉的陶瓷杯，“工头戴着裂纹老表，跟棚屋老头形容的送箱人完全吻合。”",
    "“别恋战，东侧废品站门口有辆送奶三轮刚停下，我把巡夜保安引到地磅房那边了。”林霜在耳麦里压着嗓子，背景隐约能听见铁门哗啦响，“两分钟内从配电间后窗出来，过了三点巡逻车就要沿着主干道合拢。”",
    "陈砚刚合上交接本，眼角余光扫到废纸篓里揉成一团的粉色医院处方笺。他伸手捡起展平，抬头赫然印着仁济医院急诊药房，开药时间是昨天深夜十一点四十，患者签名栏写着一个陌生的假名，但医生签章编号却让他立刻顿住。",
    "那是周明主治医师的工号。",
    `走廊外急促的皮靴声由远及近，手电白光从门缝底下直直切进来，把水泥地照出一道刺眼亮线。陈砚将处方笺团进掌心塞入内袋，反手拉开墙角旧工具箱，顺手抄起一把沉甸甸的绝缘钳。${clicheLine}`,
    "门把手被人猛地往下拧了两下，撞在门栓上哐哐作响。门外传出工头压低的骂声，紧接着是钥匙串碰撞的清脆叮当声。",
    "陈砚没等锁芯转动，踩着配电柜顶沿撑开高窗插销，翻身滚上窗外斜坡铁皮雨棚。雨棚发出沉闷晃动，他借势滑落进半人高的荒草丛，头也不回朝东侧废品站亮着昏黄车灯的三轮车冲了过去。",
    "跳上后斗帆布篷的瞬间，林霜一拧电门拐进主路阴影，回头丢来一条干毛巾：“照片到手了？再晚十秒你就可以直接去跟老何作伴了。”",
  ].join("\n\n");
}

function createMockPipelineGateway(): { gateway: LLMGateway; calls: string[] } {
  const calls: string[] = [];
  let usage: UsageStats = {
    totalPromptTokens: 0,
    totalCacheHitTokens: 0,
    totalCompletionTokens: 0,
    estimatedCostUsd: 0,
  };
  let listener: ((e: EngineEvent) => void) | undefined;

  const gateway: LLMGateway = {
    setEventListener(l) {
      listener = l;
    },
    getUsage: () => ({ ...usage }),
    loadUsage: (u) => {
      usage = { ...u };
    },
    async complete(req: LLMCallRequest): Promise<LLMCallResult> {
      const label = req.label ?? req.role;
      calls.push(label);

      let content = "{}";
      if (label === "architect:init") {
        content = JSON.stringify({
          worldMarkdown: "# 雾港世界观\n\n一座终年潮湿多雾的工业海港城市，港区由巡防队与各大船运财团共同把持。任何私自潜入码头禁区的行为都会触发严密封锁与追查，所有证据和情报都必须付出真实风险、靠实地潜伏与交易换取，不存在任何无代价破局手段。",
          styleGuideMarkdown: "# 文风规范\n\n冷峻写实的现代都市悬疑质感，第三人称限知视角。旁白保持克制与具象感官细节，杜绝抽象心理翻译和说教总结；人物对白追求生活气、潜台词与鲜明的个人声线差异，严禁千人一面。",
          bookOutline: {
            premise: "调查员陈砚在工业海港追查失踪箱单背后的走私黑链。",
            theme: "利益与底线",
            protagonistArc: "从独行调查员成长为敢于正面掀桌的破局者",
            endingAnchor: "在台风夜公海货轮上截获核心账本并揭开幕后保护伞",
            volumes: [
              {
                volumeNumber: 1,
                title: "雾港暗账",
                chapterRange: [1, 5],
                goal: "查明三号泊位失窃箱单真相",
                climax: "冷库夜探遭遇围堵",
                keyTurningPoint: "发现老何失踪与医院内鬼有关",
              },
            ],
          },
          firstVolumeOutline: {
            volumeNumber: 1,
            title: "雾港暗账",
            mainConflict: "陈砚与林霜追踪假报关货箱，幕后势力步步封口",
            milestones: [{ targetChapter: 3, event: "潜入冷库拿到铁证", mustResolveForeshadowing: [] }],
            chapterSketches: [
              { chapterNumber: 1, workingTitle: "停摆的挂钟", summary: "核对箱单发现破绽", conflictPattern: "信息比对" },
              { chapterNumber: 2, workingTitle: "冷库通风井", summary: "夜探冷库闻到异常气味", conflictPattern: "潜入侦查" },
              { chapterNumber: 3, workingTitle: "保温红灯", summary: "配电间发现未写完的交接本", conflictPattern: "现场博弈" },
            ],
          },
          initialCharacters: [
            {
              id: "char_chenyan",
              name: "陈砚",
              aliases: [],
              role: "protagonist",
              status: "alive",
              location: "雾港南区",
              personalityCore: "冷静多疑，注重细节",
              speechStyle: "短句直给，习惯用反问压迫对方",
              voiceSamples: ["钥匙给你，话先说清楚。", "别绕弯子，货在哪？"],
              currentGoal: "查清假报关单去向",
              inventory: ["备用手电"],
              knownFacts: ["三号泊位账目异常"],
              relationships: { char_linshuang: "旧识搭档" },
              lastAppearedChapter: 0,
            },
            {
              id: "char_linshuang",
              name: "林霜",
              aliases: [],
              role: "major",
              status: "alive",
              location: "老茶馆二楼",
              personalityCore: "嘴硬心细，熟悉港口报关流程",
              speechStyle: "语速快，喜欢带一点自嘲和抱怨但手脚麻利",
              voiceSamples: ["你来晚了七分钟。", "先说好，只拍照片不碰锁。"],
              currentGoal: "核实老何失踪原因",
              inventory: ["港区蓝图"],
              knownFacts: ["老何没有医院挂号记录"],
              relationships: { char_chenyan: "合作调查" },
              lastAppearedChapter: 0,
            },
          ],
          initialTimeline: {
            currentDay: 1,
            timeOfDay: "深夜",
            seasonOrDate: "十一月雨季",
            recentEvents: [],
          },
          whitelistEntities: ["雾港", "三号泊位", "仁济医院", "巡防队"],
        });
      } else if (label.startsWith("outliner:ch-")) {
        const ch = Number.parseInt(label.replace("outliner:ch-", ""), 10);
        const openings = ["action", "dialogue", "detail"] as const;
        const endings = ["reveal", "freeze_action", "hook_dialogue"] as const;
        content = JSON.stringify({
          chapterNumber: ch,
          volumeNumber: 1,
          title: `测试章节${ch}`,
          povCharacter: "陈砚",
          openingType: openings[(ch - 1) % openings.length],
          endingType: endings[(ch - 1) % endings.length],
          conflictPattern: `模式${ch}`,
          featuredCharacters: ["char_chenyan", "char_linshuang"],
          beats: [
            { order: 1, sceneLocation: "茶馆", characters: ["陈砚", "林霜"], action: "核对蓝图", delta: "确认假报关货物仍在冷库" },
            { order: 2, sceneLocation: "后巷", characters: ["陈砚", "林霜"], action: "避开巡逻车", delta: "顺利抵达排水渠入口" },
            { order: 3, sceneLocation: "冷库外围", characters: ["陈砚", "林霜"], action: "发现异常痕迹", delta: "找到新线索指向内部接应者" },
          ],
          doNotRecap: ["不复述雾港工业背景"],
          secretsDoNotRevealYet: ["最终保护伞姓名"],
          foreshadowingToPlant: ch === 1 ? ["老何失踪去向"] : [],
          foreshadowingToAdvanceOrResolve: [],
          targetWordRange: [900, 2000],
        });
      } else if (label.startsWith("writer:draft:ch-")) {
        const ch = Number.parseInt(label.replace("writer:draft:ch-", ""), 10);
        // Chapter 1 intentionally contains a Tier 1 cliché so LineEditor runs surgically;
        // Chapter 2 is completely clean so Surgical LineEditor skips it;
        // Chapter 3 also triggers LineEditor, which will over-trim to test the safety guard!
        content = makeSolidBody(ch, ch === 1 || ch === 3);
      } else if (label.startsWith("critic:ch-")) {
        const ch = Number.parseInt(label.replace("critic:ch-", ""), 10);
        content = JSON.stringify({
          pass: true,
          overallScore: 88,
          naturalnessScore: 90,
          continuityErrors: [],
          oocIssues: [],
          bloatIssues:
            ch === 1
              ? [
                  {
                    paragraphIndex: 9,
                    type: "semantic_repeat",
                    quote: "屋里空气仿佛凝固，陈砚嘴角勾起一抹不易察觉的弧度",
                    trimAdvice: "删去套话，改为具体视线动作",
                  },
                ]
              : [],
          naturalnessIssues: [],
          beatCoverage: { coveredCount: 3, missingBeats: [] },
          revisionInstructions: "",
        });
      } else if (label.startsWith("lineEditor:ch-")) {
        const ch = Number.parseInt(label.replace("lineEditor:ch-", ""), 10);
        if (ch === 1) {
          // Surgical fix: removes cliché cleanly while keeping 98% of vivid prose intact
          content = makeSolidBody(1, false);
        } else {
          // Chapter 3 simulates an over-aggressive editor slashing > 50% of the text -> safety guard must revert!
          content = "陈砚和林霜核对了图纸，去了排水渠，发现配电间热水壶还亮着灯。";
        }
      } else if (label.startsWith("polish-check:ch-")) {
        content = JSON.stringify({ conflicts: [] });
      } else if (label.startsWith("archivist:ch-")) {
        const ch = Number.parseInt(label.replace("archivist:ch-", ""), 10);
        content = JSON.stringify({
          chapterSummary: {
            summary: `第${ch}章中陈砚与林霜推进调查并在冷库附近发现关键线索。`,
            keyEvents: [`第${ch}章发现新证据`],
            unresolvedThreads: ["冷库内部藏匿物品"],
          },
          characterUpdates: [
            {
              id: "char_chenyan",
              location: `冷库点位${ch}`,
              inventoryAdd: [],
              inventoryRemove: [],
              knownFactsAdd: [`第${ch}章现场异常细节`],
              relationshipUpdates: {},
            },
          ],
          newCharacters: [],
          newForeshadowing:
            ch === 1
              ? [{ summary: "冷库管理员老何失联", clues: ["仁济医院无挂号记录"], targetResolveVolume: 1 }]
              : [],
          foreshadowingUpdates: [],
          timelineAdvance: {
            daysElapsed: 0,
            newTimeOfDay: "凌晨",
            majorEventNote: `第${ch}章夜探推进`,
          },
        });
      }

      usage = {
        totalPromptTokens: usage.totalPromptTokens + 500,
        totalCacheHitTokens: usage.totalCacheHitTokens + 300,
        totalCompletionTokens: usage.totalCompletionTokens + 300,
        estimatedCostUsd: usage.estimatedCostUsd + 0.0005,
      };
      listener?.({
        type: "llm_call_completed",
        role: req.role,
        model: "mock-deepseek",
        promptTokens: 500,
        cacheHitTokens: 300,
        completionTokens: 300,
        estimatedCostUsd: 0.0005,
        durationMs: 10,
        totalUsage: { ...usage },
      });

      return {
        content,
        model: "mock-deepseek",
        promptTokens: 500,
        cacheHitTokens: 300,
        completionTokens: 300,
        estimatedCostUsd: 0.0005,
        durationMs: 10,
      };
    },
  };

  return { gateway, calls };
}

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const d of tempDirs.splice(0)) {
    await fs.rm(d, { recursive: true, force: true });
  }
});

describe("StoryOrchestrator end-to-end pipeline", () => {
  it("falls back to the reviewed draft when polishing introduces a contradiction", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-test-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    const { gateway } = createMockPipelineGateway();
    const complete = gateway.complete.bind(gateway);
    gateway.complete = async (req) => {
      const res = await complete(req);
      return req.label?.startsWith("polish-check:")
        ? { ...res, content: JSON.stringify({ conflicts: [{ editIds: [1], problem: "钥匙数量对不上" }] }) }
        : res;
    };
    const config = createDefaultNovelConfig({
      slug: "fog-harbor",
      title: "雾港暗账",
      genre: "都市悬疑",
      premise: "调查员陈砚追查港口失踪货箱与背后走私黑链。",
      targetTotalChapters: 5,
      chaptersPerVolume: 5,
    });
    config.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
    config.style.antiDryness.minWordsPerBeat = 200;
    const orchestrator = new StoryOrchestrator(repo, gateway);
    await orchestrator.initProject(config);
    await orchestrator.runChapters({ chapters: 1, autonomyMode: "full_auto" });
    expect((await repo.readReviewLog(1))?.lineEditorDecision).toBe("reverted_guard");
    expect(JSON.stringify(await repo.readWarnings())).toContain("钥匙数量对不上");
  });

  it("runs init, surgical polish, skip-clean, post-polish revert guard, search, export, and rollback", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-test-"));
    tempDirs.push(tmpDir);

    const repo = new FileSystemNovelRepository(tmpDir);
    const { gateway } = createMockPipelineGateway();
    const events: EngineEvent[] = [];

    const config = createDefaultNovelConfig({
      slug: "fog-harbor",
      title: "雾港暗账",
      genre: "都市悬疑",
      premise: "调查员陈砚追查港口失踪货箱与背后走私黑链。",
      targetTotalChapters: 5,
      chaptersPerVolume: 5,
    });
    // Adjust word bounds for concise mock fixture
    config.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
    config.style.antiDryness.minWordsPerBeat = 200;

    const orchestrator = new StoryOrchestrator(repo, gateway, (e) => events.push(e));
    await orchestrator.initProject(config);

    expect(await repo.exists()).toBe(true);
    expect((await repo.readCharacters()).length).toBe(2);

    const summary = await orchestrator.runChapters({ chapters: 3, autonomyMode: "full_auto" });
    expect(summary.chaptersCompletedThisRun).toBe(3);
    expect(summary.totalCompletedChapters).toBe(3);

    // Verify surgical LineEditor decisions across the 3 chapters:
    const review1 = await repo.readReviewLog(1);
    const review2 = await repo.readReviewLog(2);
    const review3 = await repo.readReviewLog(3);

    // Ch1 had cliché -> LineEditor applied surgical fix cleanly
    expect(review1?.lineEditorDecision).toBe("applied");
    expect(review1?.postPolishLint?.metrics.tier1Count).toBe(0);

    // Ch2 was clean & lively -> LineEditor skipped to preserve natural voice!
    expect(review2?.lineEditorDecision).toBe("skipped_clean");
    expect(review2?.lineEditorApplied).toBe(false);

    // Ch3 LineEditor over-trimmed > 50% -> Safety Guard reverted to protect prose from becoming a dry outline!
    expect(review3?.lineEditorDecision).toBe("reverted_guard");
    expect(review3?.lineEditorApplied).toBe(false);
    expect((await repo.readWarnings()).length).toBeGreaterThanOrEqual(1);

    // Verify searchHistory works
    const hits = await repo.searchHistory(["尼龙捆扎带"], 3, 3);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]?.chapterNumber).toBe(1);

    // Verify export
    const exported = await repo.exportManuscript("txt");
    expect(exported).toContain("《雾港暗账》");
    expect(exported).toContain("第3章 测试章节3");

    // Verify rollback to chapter 1 restores exact snapshot state
    await repo.rollbackToChapter(1);
    expect(await repo.listChapterNumbers()).toEqual([1]);
    const charsAfterRollback = await repo.readCharacters();
    const protag = charsAfterRollback.find((c) => c.id === "char_chenyan")!;
    expect(protag.location).toBe("冷库点位1");
    expect(protag.knownFacts).not.toContain("第3章现场异常细节");
    expect((await repo.readRunState()).completedChapters).toBe(1);
    expect((await repo.readRunState()).currentChapter).toBe(2);
  });

  it("supports Outline-Gate co-creation, layered director notes auto-consumption, OOC routing to LineEditor, and chapter revision/resync", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-cocreate-"));
    tempDirs.push(tmpDir);

    const repo = new FileSystemNovelRepository(tmpDir);
    const capturedPrompts: Record<string, string> = {};
    const { gateway: baseGateway } = createMockPipelineGateway();

    const inspectingGateway: LLMGateway = {
      setEventListener: (l) => baseGateway.setEventListener(l),
      getUsage: () => baseGateway.getUsage(),
      loadUsage: (u) => baseGateway.loadUsage(u),
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        const label = req.label ?? req.role;
        capturedPrompts[label] = req.messages.map((m) => m.content).join("\n---\n");
        if (label === "critic:ch-1") {
          return {
            content: JSON.stringify({
              pass: true,
              overallScore: 86,
              naturalnessScore: 85,
              continuityErrors: [],
              oocIssues: [
                {
                  character: "林霜",
                  description: "语气过于平淡，缺少她爱自嘲抱怨的活人口吻",
                },
              ],
              bloatIssues: [],
              naturalnessIssues: [],
              beatCoverage: { coveredCount: 3, missingBeats: [] },
              revisionInstructions: "",
            }),
            model: "mock-deepseek",
            promptTokens: 500,
            cacheHitTokens: 200,
            completionTokens: 200,
            estimatedCostUsd: 0.0004,
            durationMs: 5,
          };
        }
        return baseGateway.complete(req);
      },
    };

    const config = createDefaultNovelConfig({
      slug: "cocreate-test",
      title: "共创测试",
      genre: "都市悬疑",
      premise: "测试二段式共创与导演指令闭环。",
      targetTotalChapters: 5,
      chaptersPerVolume: 5,
    });
    config.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
    config.style.antiDryness.minWordsPerBeat = 200;

    const orchestrator = new StoryOrchestrator(repo, inspectingGateway);
    await orchestrator.initProject(config);

    // Add a chapter-scoped director note for ch.1
    await repo.writeDirectorNotes([
      {
        id: "dir_ch1",
        scope: "chapter",
        targetChapter: 1,
        content: "强化林霜的嘴硬抱怨，并在茶馆加一处突然停电的小转折",
        status: "active",
        createdAt: new Date().toISOString(),
      },
    ]);

    // 1. Two-stage Outline-Gate: pause right after OUTLINE
    const planned = await orchestrator.runChapters({ outlineOnly: true });
    expect(planned.pausedAfterOutline).toBe(true);
    expect(planned.plannedChapter).toBe(1);
    expect((await repo.readRunState()).currentStage).toBe("DRAFT");
    expect((await repo.readRunState()).completedChapters).toBe(0);
    expect(capturedPrompts["outliner:ch-1"]).toContain("强化林霜的嘴硬抱怨");

    // 2. Human director edits the planned beats title & turn before drafting
    const beats = (await repo.readChapterBeats(1))!;
    beats.title = "人工微调标题";
    beats.beats[0]!.turn = "停电瞬间账册少了一页";
    await repo.writeChapterBeats(beats);

    // 3. Resume from DRAFT -> uses human-edited beats, passes Critic OOC into LineEditor, consumes chapter note!
    const drafted = await orchestrator.runChapters({ chapters: 1, resume: true });
    expect(drafted.chaptersCompletedThisRun).toBe(1);
    expect((await repo.readChapterSummaries())[0]?.title).toBe("人工微调标题");
    expect(capturedPrompts["writer:draft:ch-1"]).toContain("停电瞬间账册少了一页");
    expect(capturedPrompts["lineEditor:ch-1"]).toContain("修正OOC/声线跑偏");
    expect(capturedPrompts["lineEditor:ch-1"]).toContain("林霜");

    const notesAfter = await repo.readDirectorNotes();
    expect(notesAfter[0]?.status).toBe("consumed");
    expect(notesAfter[0]?.consumedAtChapter).toBe(1);

    // 4. Targeted chapter revision (polish mode) + automatic resync from snapshot ch-000 (no double-counting!)
    const revised = await orchestrator.reviseCommittedChapter({
      chapterNumber: 1,
      instruction: "把结尾的悬念改得更干脆利落",
      mode: "polish",
      resyncState: true,
    });
    expect(revised.resynced).toBe(true);
    expect(capturedPrompts["lineEditor:ch-1"]).toContain("把结尾的悬念改得更干脆利落");
    // Because resync rebuilt from ch-000 snapshot, foreshadowing count stays 1 (not duplicated to 2!)
    expect((await repo.readForeshadowing())).toHaveLength(1);
  });

  it("evaluateLineEditorGuard allows HARD_FAIL score improvements and reports accurate revert reasons", () => {
    const makeLint = (
      score: number,
      verdict: StyleLintReport["verdict"],
      tier1Count = 0,
      truncated = false,
    ): StyleLintReport => ({
      wordCount: 3000,
      score,
      verdict,
      metrics: {
        tier1Count,
        tier2Count: 0,
        rollingBanHits: 0,
        intraRepeatPhrases: 0,
        crossChapterEchoCount: 0,
        tellingPer1kChars: 0,
        expositionWallCount: 0,
        telegraphicRuns: 0,
        lectureDialogueCount: 0,
        avgWordsPerBeat: 600,
        microTicCount: 2,
        endingMotifEchoCount: 0,
      },
      issues: truncated
        ? [
            {
              code: "truncated_ending",
              severity: "error",
              channel: "chapter",
              snippet: "截断",
              detail: "疑似截断",
            },
          ]
        : [],
    });

    // Regression case from Ch.11: pre-polish HARD_FAIL (52) improved to HARD_FAIL (58) must NOT revert!
    const improvedHardFail = evaluateLineEditorGuard({
      beforeLint: makeLint(52, "HARD_FAIL"),
      candidateLint: makeLint(58, "HARD_FAIL"),
      wordCountBefore: 4153,
      wordCountAfter: 3600,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.12,
      maxScoreDrop: 12,
    });
    expect(improvedHardFail.allow).toBe(true);

    // Newly degraded from NEEDS_POLISH (75) into HARD_FAIL (55) must revert with explicit reason
    const newlyHardFailed = evaluateLineEditorGuard({
      beforeLint: makeLint(75, "NEEDS_POLISH"),
      candidateLint: makeLint(55, "HARD_FAIL"),
      wordCountBefore: 3000,
      wordCountAfter: 2950,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.12,
      maxScoreDrop: 12,
    });
    expect(newlyHardFailed.allow).toBe(false);
    expect(newlyHardFailed.reason).toContain("降级为 HARD_FAIL (75 → 55)");

    // Introducing a Tier-1 cliché must revert even when score stayed high
    const tier1Regression = evaluateLineEditorGuard({
      beforeLint: makeLint(90, "CLEAN", 0),
      candidateLint: makeLint(85, "NEEDS_POLISH", 1),
      wordCountBefore: 3000,
      wordCountAfter: 3010,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.12,
      maxScoreDrop: 12,
    });
    expect(tier1Regression.allow).toBe(false);
    expect(tier1Regression.reason).toContain("Tier-1 AI 套话 (0 → 1)");

    // Moderate Linter dip within maxScoreDrop (e.g. high-value Critic OOC fix) is allowed
    const mildDipAllowed = evaluateLineEditorGuard({
      beforeLint: makeLint(88, "NEEDS_POLISH"),
      candidateLint: makeLint(79, "NEEDS_POLISH"),
      wordCountBefore: 3000,
      wordCountAfter: 2980,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.12,
      maxScoreDrop: 12,
    });
    expect(mildDipAllowed.allow).toBe(true);

    // Excessive score drop reverts with exact score delta
    const bigDropReverted = evaluateLineEditorGuard({
      beforeLint: makeLint(88, "NEEDS_POLISH"),
      candidateLint: makeLint(70, "NEEDS_POLISH"),
      wordCountBefore: 3000,
      wordCountAfter: 2980,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.12,
      maxScoreDrop: 12,
    });
    expect(bigDropReverted.allow).toBe(false);
    expect(bigDropReverted.reason).toContain("得分下降 (88 → 70)");

    // Under-length pre-polish draft (1228 < targetMinWords=2000) expanding toward targetMinWords (1630) is allowed
    const underMinRecovery = evaluateLineEditorGuard({
      beforeLint: makeLint(52, "HARD_FAIL"),
      candidateLint: makeLint(95, "NEEDS_POLISH"),
      wordCountBefore: 1228,
      wordCountAfter: 1630,
      maxSafeTrimRatio: 0.25,
      maxSafeExpandRatio: 0.12,
      maxScoreDrop: 12,
      targetMinWords: 2000,
    });
    expect(underMinRecovery.allow).toBe(true);
  });

  it("injects previousChapterTail into Critic, forces rewrite on broken_opening_seam/low clarity, and routes engagementIssues to LineEditor", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-clarity-"));
    tempDirs.push(dir);
    const repo = new FileSystemNovelRepository(dir);

    const capturedPrompts: Record<string, string> = {};
    let ch2CriticCalls = 0;
    const baseMock = createMockPipelineGateway();

    const gateway: LLMGateway = {
      ...baseMock.gateway,
      async complete(req) {
        const label = req.label ?? req.role;
        const fullPrompt = req.messages.map((m) => m.content).join("\n");
        capturedPrompts[label] = fullPrompt;

        if (label === "critic:ch-2") {
          ch2CriticCalls += 1;
          if (ch2CriticCalls === 1) {
            // Even if Critic mistakenly says pass=true, broken_opening_seam & low clarity MUST trigger Writer rewrite!
            return {
              content: JSON.stringify({
                pass: true,
                overallScore: 76,
                naturalnessScore: 82,
                clarityScore: 62,
                engagementScore: 65,
                continuityErrors: [],
                oocIssues: [],
                bloatIssues: [],
                naturalnessIssues: [],
                engagementIssues: [
                  {
                    paragraphIndex: 0,
                    type: "broken_opening_seam",
                    fixAdvice: "开篇直接无视了第1章末排水渠尼龙捆扎带的发现，必须承接该线索展开",
                  },
                ],
                beatCoverage: { coveredCount: 3, missingBeats: [] },
                revisionInstructions: "补上开篇承接并把中段潜入交锋写清晰",
              }),
              promptTokens: 500,
              cacheHitTokens: 300,
              completionTokens: 200,
              estimatedCostUsd: 0.001,
              durationMs: 10,
            };
          }
          // Second attempt passes with a minor sensory_bloat issue -> should trigger surgical LineEditor!
          return {
            content: JSON.stringify({
              pass: true,
              overallScore: 89,
              naturalnessScore: 88,
              clarityScore: 88,
              engagementScore: 90,
              continuityErrors: [],
              oocIssues: [],
              bloatIssues: [],
              naturalnessIssues: [],
              engagementIssues: [
                {
                  paragraphIndex: 1,
                  type: "sensory_bloat",
                  quote: "渠底积水只淹到小腿肚",
                  fixAdvice: "缩减环境铺垫，更快切入上方冷库压缩机异响与目标确认",
                },
              ],
              beatCoverage: { coveredCount: 3, missingBeats: [] },
              revisionInstructions: "",
            }),
            promptTokens: 500,
            cacheHitTokens: 300,
            completionTokens: 200,
            estimatedCostUsd: 0.001,
            durationMs: 10,
          };
        }

        if (label === "writer:revise:ch-2" || label === "lineEditor:ch-2") {
          return {
            content: makeSolidBody(2, false),
            promptTokens: 500,
            cacheHitTokens: 300,
            completionTokens: 400,
            estimatedCostUsd: 0.001,
            durationMs: 10,
          };
        }

        return baseMock.gateway.complete(req);
      },
    };

    const config = createDefaultNovelConfig({
      slug: "clarity-test",
      title: "清晰爽感测试",
      genre: "都市悬疑",
      premise: "调查员追查走私案",
      targetTotalChapters: 5,
      chaptersPerVolume: 5,
      narrativeMode: "high_payoff",
    });
    config.style.targetWords = { min: 800, ideal: 1200, max: 2500 };
    config.style.antiDryness.minWordsPerBeat = 200;

    const orchestrator = new StoryOrchestrator(repo, gateway);
    await orchestrator.initProject(config);
    await orchestrator.runChapters({ chapters: 2, autonomyMode: "full_auto" });

    // 1. Narrative mode propagates cleanly AND universal prompts stay genre-neutral / unpolluted
    expect(capturedPrompts["architect:init"]).toContain("强爽点快节奏");
    for (const leakedTerm of ["账房", "债契", "领主征伐", "教廷猎巫", "折纸塞内袋", "红章放行单"]) {
      expect(capturedPrompts["architect:init"]).not.toContain(leakedTerm);
      expect(capturedPrompts["outliner:ch-2"]).not.toContain(leakedTerm);
      expect(capturedPrompts["critic:ch-2"]).not.toContain(leakedTerm);
    }
    expect(capturedPrompts["outliner:ch-2"]).toContain("强爽点快节奏");
    expect(capturedPrompts["critic:ch-2"]).toContain("强爽点快节奏");
    expect(capturedPrompts["lineEditor:ch-2"]).toContain("强爽点快节奏");

    // 2. Critic received Chapter 1's actual tail for seam continuity inspection!
    expect(capturedPrompts["critic:ch-2"]).toContain("尼龙捆扎带");

    // 3. broken_opening_seam / low clarity forced Writer revision with engagementIssues injected
    expect(ch2CriticCalls).toBe(2);
    expect(capturedPrompts["writer:revise:ch-2"]).toContain("broken_opening_seam");

    // 4. Surviving minor engagementIssue routed into LineEditor surgical list
    expect(capturedPrompts["lineEditor:ch-2"]).toContain("清晰度与爽感/sensory_bloat");

    // 5. Final review log persists clarityScore & engagementScore and incorporates them into finalScore
    const rev2 = await repo.readReviewLog(2);
    expect(rev2?.criticReview.clarityScore).toBe(93);
    expect(rev2?.criticReview.engagementScore).toBe(96);
    expect(rev2?.criticReview.modelScores?.clarityScore).toBe(88);
    expect(rev2?.lineEditorDecision).toBe("applied");
  });

  it("generates distinct story proposals and injects a selected/tweaked proposal into architect:init", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-proposals-"));
    tempDirs.push(dir);
    const repo = new FileSystemNovelRepository(dir);

    const captured: Record<string, string> = {};
    const baseMock = createMockPipelineGateway();

    const gateway: LLMGateway = {
      ...baseMock.gateway,
      async complete(req) {
        const label = req.label ?? req.role;
        captured[label] = req.messages.map((m) => m.content).join("\n");
        if (label === "architect:proposals") {
          return {
            content: JSON.stringify({
              proposals: [
                {
                  id: "proposal_1",
                  angleLabel: "乱世群雄争霸",
                  suggestedTitle: "王座裂火",
                  suggestedGenre: "铁血西幻群像",
                  recommendedNarrativeMode: "engaging_plot",
                  hookPitch: "无神下场的崩坏大陆上，落魄边军统领用神赐焰印反夺要塞",
                  worldFlavor: "四大公国混战、教廷猎杀异端，战火烧穿边境",
                  protagonistSetup: "边军弃将，手握残兵与不讲规矩的奇招",
                  conflictAndRevealStrategy: "前卷打战场夺城爽感，中后期借老兵异变侧面揭开神赐反噬",
                  openingThreeChapters: ["第1章：断粮死城突围", "第2章：火烧叛军粮营", "第3章：反杀领主立旗"],
                  volumeArcs: ["第一卷：血火边城", "第二卷：教廷南下", "终卷：重铸王冠"],
                  toneKeywords: ["铁血", "群像", "强冲突"],
                },
                {
                  id: "proposal_2",
                  angleLabel: "暗黑异端逃亡",
                  suggestedTitle: "灰袍无名",
                  suggestedGenre: "暗黑成长西幻",
                  recommendedNarrativeMode: "high_payoff",
                  hookPitch: "死牢逃犯得赐影步异能，在猎巫骑士围剿下反杀上位",
                  worldFlavor: "教廷审判庭与地下法师会暗战不止",
                  protagonistSetup: "胆大狠辣的流民逃犯，谁挡路就先掀谁的桌子",
                  conflictAndRevealStrategy: "前期爽用异能连破围剿，中后期通过同类疯癫侧面浮现代价",
                  openingThreeChapters: ["第1章：刑场夺刀反杀", "第2章：黑林反猎骑士", "第3章：端掉审判所分部"],
                  volumeArcs: ["第一卷：逃出审判城", "第二卷：黑塔反攻", "终卷：弑神疑局"],
                  toneKeywords: ["暗黑", "反杀", "快节奏"],
                },
              ],
            }),
            promptTokens: 400,
            cacheHitTokens: 0,
            completionTokens: 350,
            estimatedCostUsd: 0.0005,
            durationMs: 12,
          };
        }
        return baseMock.gateway.complete(req);
      },
    };

    const { proposals } = await generateStoryProposals({
      gateway,
      idea: "西幻乱世，神明不下场但把超凡能力随机丢给各色凡人",
      genre: "西幻群像",
      count: 3,
      refinementHint: "不要账务设定，代价留到后期侧面揭晓",
    });
    expect(proposals).toHaveLength(2);
    expect(captured["architect:proposals"]).toContain("不要账务设定");

    const tweaked = {
      ...proposals[0]!,
      hookPitch: "微调后：弃将率残军在神赐战火中反杀篡位公爵",
    };
    const config = createDefaultNovelConfig({
      slug: "proposal-init-test",
      title: tweaked.suggestedTitle,
      genre: tweaked.suggestedGenre,
      premise: tweaked.hookPitch,
      targetTotalChapters: 5,
      chaptersPerVolume: 5,
      narrativeMode: tweaked.recommendedNarrativeMode,
    });
    const orchestrator = new StoryOrchestrator(repo, gateway);
    await orchestrator.initProject(config, undefined, { selectedProposal: tweaked });

    expect(captured["architect:init"]).toContain("作者选定并微调的大纲方向");
    expect(captured["architect:init"]).toContain("乱世群雄争霸");
    expect(captured["architect:init"]).toContain("反杀篡位公爵");
  });

  it("recalls 2-char Chinese names/terms via FTS5, cleans all future artifacts on cross-volume rollback, guarantees COMMIT crash-resume idempotency, and blocks truncated revisions", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-batch2-"));
    tempDirs.push(dir);
    const repo = new FileSystemNovelRepository(dir);

    let summarizeVolCalls = 0;
    let forceShortPolish = false;
    const baseMock = createMockPipelineGateway();
    const gateway: LLMGateway = {
      ...baseMock.gateway,
      async complete(req) {
        const label = req.label ?? req.role;
        if (label.startsWith("archivist:vol-")) {
          summarizeVolCalls += 1;
          return {
            content: JSON.stringify({
              volumeNumber: 1,
              title: "雾港暗账",
              chapterRange: [1, 3],
              summary: "陈砚与林霜查清二号冷库假报关黑幕并全身而退。",
              majorConsequences: ["拍下冷库密封箱序列号", "拿到仁济医院周明工号处方笺"],
              worldProgression: {
                currentStage: "雾港市区医院线",
                protagonistTier: "独立核心调查员",
              },
            }),
            model: "mock-fast",
            promptTokens: 200,
            cacheHitTokens: 0,
            completionTokens: 150,
            estimatedCostUsd: 0.0002,
            durationMs: 5,
          };
        }
        if (forceShortPolish && label.startsWith("lineEditor:ch-")) {
          return {
            content: "<think>思考中</think>太短的截断残句",
            model: "mock-fast",
            promptTokens: 100,
            cacheHitTokens: 0,
            completionTokens: 20,
            estimatedCostUsd: 0.0001,
            durationMs: 5,
          };
        }
        return baseMock.gateway.complete(req);
      },
    };

    const config = createDefaultNovelConfig({
      slug: "batch2-verify",
      title: "雾港核验",
      genre: "都市悬疑",
      premise: "调查员陈砚追查港口失窃箱单。",
      targetTotalChapters: 4,
      chaptersPerVolume: 3,
    });
    config.style.targetWords = { min: 800, ideal: 1200, max: 2500 };
    config.style.antiDryness.minWordsPerBeat = 200;

    const orchestrator = new StoryOrchestrator(repo, gateway);
    await orchestrator.initProject(config);

    // Normalize initial bookOutline to 3-chapter Vol 1 + capped Vol 2 [4, 4] to test extendNovel range unlock
    await repo.writeBookOutline({
      premise: config.premise,
      theme: "真相",
      protagonistArc: "成长",
      endingAnchor: "落幕",
      volumes: [
        { volumeNumber: 1, title: "第一卷", chapterRange: [1, 3], goal: "查港", climax: "突围", keyTurningPoint: "处方笺" },
        { volumeNumber: 2, title: "第二卷", chapterRange: [4, 4], goal: "查医院", climax: "对峙", keyTurningPoint: "内鬼" },
      ],
    });
    await repo.saveSnapshot(0);

    // 1. extendNovel unlocks truncated Vol 2 [4, 4] -> [4, 6] so Ch 4 is "normal" instead of premature "volume_closing"
    await orchestrator.extendNovel({ newTargetTotalChapters: 6 });
    const extendedOutline = await repo.readBookOutline();
    expect(extendedOutline.volumes.find((v) => v.volumeNumber === 2)?.chapterRange).toEqual([4, 6]);
    const updatedCfg = await repo.readConfig();
    expect(
      resolveVolumeClosingContext({
        config: updatedCfg,
        bookOutline: extendedOutline,
        chapterNumber: 4,
        volumeNumber: 2,
      }).mode,
    ).toBe("normal");

    // Run Chapters 1..3 (completing Volume 1)
    await orchestrator.runChapters({ chapters: 3, autonomyMode: "full_auto" });

    // 2. 2-char Chinese FTS5 recall ("林霜", "耳麦", "雨棚" appear ONLY in chapter bodies, NOT in summaries!)
    const twoCharHits = await repo.searchHistory(["雨棚"], 3, 5);
    expect(twoCharHits.some((h) => h.chapterNumber === 3)).toBe(true);
    const nameHits = await repo.searchHistory(["林霜"], 3, 5);
    expect(nameHits.length).toBeGreaterThanOrEqual(1);

    // 3. Pre-create vol-02.json BEFORE entering Volume 2, then run planNextChapter for Ch 4 -> ensureVolumeOutline(2) MUST still summarize Vol 1!
    await repo.writeVolumeOutline({
      volumeNumber: 2,
      title: "第二卷·医院暗线",
      mainConflict: "顺着处方笺追查仁济医院内鬼",
      milestones: [],
      chapterSketches: [
        { chapterNumber: 4, workingTitle: "急诊夜班", summary: "夜探药房核对签章", conflictPattern: "试探" },
      ],
    });
    await orchestrator.planNextChapter({ directorNote: "本章重点写药房窗口细节" });
    expect(summarizeVolCalls).toBe(1);
    expect((await repo.readVolumeSummaries()).some((v) => v.volumeNumber === 1)).toBe(true);

    // Plant future Ch 4 artifacts (audit, diff, media illustration, reading progress, consumed director note)
    await repo.writeAuditReport({
      auditedAtChapter: 4,
      driftAssessment: "on_track",
      summary: "第4章前复盘",
      overdueForeshadowingIds: [],
      foreshadowingIdsToClose: [],
      repeatedPatternsWarning: [],
      bannedConflictPatterns: [],
      pacingAdjustments: [],
      updatedUpcomingSketches: [],
    });
    await repo.writeChapterDiff({
      chapterNumber: 4,
      beforeBody: "a",
      afterBody: "b",
      source: "manual_edit",
      recordedAt: new Date().toISOString(),
    });
    await repo.writeAssetFile("ch-004.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await repo.writeMediaManifest({
      chapterImages: {
        "4": { file: "ch-004.png", mediaType: "image/png", createdAt: new Date().toISOString() },
      },
    });
    await fs.writeFile(
      path.join(dir, "state", "reading-progress.json"),
      JSON.stringify({ chapterNumber: 4, scrollPercent: 80, paragraphIndex: 9, maxChapterRead: 4 }),
      "utf8",
    );
    await repo.writeDirectorNotes([
      {
        id: "dn_ch4",
        scope: "chapter",
        targetChapter: 4,
        content: "第4章必须出现急诊药房老药师",
        status: "consumed",
        consumedAtChapter: 4,
        createdAt: new Date().toISOString(),
      },
    ]);

    // 4. Cross-volume rollback to Chapter 3 cleans ALL Ch 4 / Vol 2 artifacts, clamps progress, and reactivates consumed note!
    await repo.rollbackToChapter(3);
    expect(await repo.readVolumeOutline(2)).toBeNull();
    expect(await repo.readChapterBeats(4)).toBeNull();
    expect(await repo.readChapterDiff(4)).toBeNull();
    expect((await repo.listAuditReports()).some((a) => a.auditedAtChapter > 3)).toBe(false);
    expect((await repo.readMediaManifest()).chapterImages["4"]).toBeUndefined();
    expect(await repo.readAssetFile("ch-004.png")).toBeNull();
    const clampedProg = JSON.parse(
      await fs.readFile(path.join(dir, "state", "reading-progress.json"), "utf8"),
    ) as { chapterNumber: number; maxChapterRead: number; scrollPercent: number };
    expect(clampedProg.chapterNumber).toBe(3);
    expect(clampedProg.maxChapterRead).toBe(3);
    expect(clampedProg.scrollPercent).toBe(0);
    const notesAfterRb = await repo.readDirectorNotes();
    expect(notesAfterRb[0]?.status).toBe("active");
    expect(notesAfterRb[0]?.consumedAtChapter).toBeUndefined();

    // 5. Mid-COMMIT crash recovery idempotency: corrupt live characters/timeline as if COMMIT partially ran before crashing, then resume from COMMIT
    await repo.rollbackToChapter(1);
    const ch2Body = makeSolidBody(2, false);
    const ch2Beats = {
      chapterNumber: 2,
      volumeNumber: 1,
      title: "冷库通风井",
      povCharacter: "陈砚",
      openingType: "dialogue" as const,
      endingType: "freeze_action" as const,
      emotionalBeat: "buildup" as const,
      conflictPattern: "潜入侦查",
      featuredCharacters: ["char_chenyan", "char_linshuang"],
      beats: [
        { order: 1, sceneLocation: "涵洞", characters: ["陈砚"], action: "潜入暗渠", delta: "摸到二号冰库通风井下方" },
        { order: 2, sceneLocation: "百叶窗", characters: ["陈砚"], action: "偷拍密封箱", delta: "拍下光学组件与裂纹表盘铁证" },
        { order: 3, sceneLocation: "暗渠", characters: ["陈砚"], action: "屏息避险", delta: "躲过手电扫射全身撤回暗渠" },
      ],
      doNotRecap: ["不复述第1章图纸"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [800, 2200] as [number, number],
    };
    await repo.writeChapterBeats(ch2Beats);
    await repo.writeTempFile(2, "beats.json", JSON.stringify(ch2Beats));
    await repo.writeTempFile(2, "draft.md", ch2Body);
    await repo.writeTempFile(
      2,
      "critic.json",
      JSON.stringify({
        pass: true,
        overallScore: 90,
        naturalnessScore: 91,
        continuityErrors: [],
        oocIssues: [],
        bloatIssues: [],
        naturalnessIssues: [],
        beatCoverage: { coveredCount: 3, missingBeats: [] },
        revisionInstructions: "",
      }),
    );
    await repo.writeTempFile(
      2,
      "diff.json",
      JSON.stringify({
        chapterSummary: {
          summary: "陈砚潜入冷库通风井拍下走私光学组件照片。",
          keyEvents: ["拍下密封箱序列号"],
          unresolvedThreads: ["工头身份"],
        },
        characterUpdates: [
          {
            id: "char_chenyan",
            inventoryAdd: ["密封箱高清照片"],
            inventoryRemove: [],
            knownFactsAdd: ["二号库藏着光学镜头"],
            relationshipUpdates: {},
          },
        ],
        newCharacters: [],
        newForeshadowing: [],
        foreshadowingUpdates: [],
        timelineAdvance: { daysElapsed: 1, newTimeOfDay: "凌晨" },
      }),
    );
    // Simulate partial live state mutation from a crashed first COMMIT attempt:
    const dirtyChars = await repo.readCharacters();
    dirtyChars[0]!.inventory.push("密封箱高清照片", "脏写残留道具");
    await repo.writeCharacters(dirtyChars);
    await repo.writeTimeline({ currentDay: 50, timeOfDay: "凌晨", seasonOrDate: "十一月雨季", recentEvents: [] });
    await repo.writeRunState({
      currentChapter: 2,
      currentStage: "COMMIT",
      completedChapters: 1,
      rewriteAttempt: 0,
      usage: gateway.getUsage(),
      updatedAt: new Date().toISOString(),
    });

    await orchestrator.runChapters({ chapters: 1, resume: true });
    const cleanChars = await repo.readCharacters();
    const chen = cleanChars.find((c) => c.id === "char_chenyan")!;
    expect(chen.inventory.filter((x) => x === "密封箱高清照片")).toHaveLength(1);
    expect(chen.inventory).not.toContain("脏写残留道具");
    // Snapshot(1) had currentDay=2 (from深夜->凌晨 rollover), so +1 day yields 3 instead of dirty 50+1=51
    expect((await repo.readTimeline()).currentDay).toBe(3);

    // 6. reviseCommittedChapter blocks severely shrunk / truncated output without overwriting committed chapter
    const originalCh1 = await repo.readChapterText(1);
    forceShortPolish = true;
    await expect(
      orchestrator.reviseCommittedChapter({
        chapterNumber: 1,
        instruction: "润色一下结尾",
        mode: "polish",
      }),
    ).rejects.toThrow(/异常缩水/);
    expect(await repo.readChapterText(1)).toBe(originalCh1);
  });
});
