import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DRAFT_ANGLES,
  answerPick,
  chooseAngles,
  findDirectionFactIssues,
  findRepetition,
  type ChapterDirection,
  FileSystemNovelRepository,
  StoryOrchestrator,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  evaluateLineEditorGuard,
  generateStoryProposals,
  readPendingPick,
  reconcileProps,
  resolveVolumeClosingContext,
  type EngineEvent,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type StyleLintReport,
  type UsageStats,
} from "../src/index.js";
import { runDraftLintCriticStage } from "../src/core/orchestrator/draft-critic-loop.js";
import { runPolishStage } from "../src/core/orchestrator/polish-stage.js";
import { lintChapter } from "../src/quality/style-linter.js";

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
      } else if (label.startsWith("directions:ch-")) {
        const ch = Number.parseInt(label.replace("directions:ch-", ""), 10);
        const kinds = ["追逐", "对峙", "潜入", "谈判", "欺骗", "抉择", "发现", "失去"] as const;
        const shift = ch % 2 === 0 ? 4 : 0;
        content = JSON.stringify({
          directions: [1, 2, 3, 4].map((n) => ({
            title: `测试走向${ch}-${n}`,
            summary: `第${ch}章陈砚与林霜沿第${n}条线索推进调查。`,
            offstage: "",
            offPlan: n === 4,
            cast: ["陈砚", "林霜"],
            place: `冷库点位${ch}`,
            conflict: kinds[n - 1 + shift],
            ending: shift ? "reversal" : "reveal",
            changes: [],
          })),
        });
      } else if (label.startsWith("frame:ch-")) {
        const ch = Number.parseInt(label.replace("frame:ch-", ""), 10);
        content = JSON.stringify({
          title: `测试章节${ch}`,
          povCharacter: "陈砚",
          featuredCharacters: ["陈砚", "林霜"],
          emotionalBeat: "buildup",
          startLocation: "茶馆",
          start: `第${ch}章承接前文，陈砚与林霜核对线索`,
          endLocation: `冷库点位${ch}`,
          end: "发现新的关键物证并准备进一步核查",
          mustHappen: [`第${ch}章发现新证据`],
          facts: [],
          secrets: ["最终保护伞姓名"],
        });
      } else if (label.startsWith("fact-check:")) {
        content = JSON.stringify({ uses: [], knows: [], conflicts: [] });
      } else if (label.startsWith("fact-confirm:")) {
        content = JSON.stringify({ verdicts: [] });
      } else if (label.startsWith("writer:candidate-")) {
        const ch = Number.parseInt(label.match(/ch-(\d+)/)?.[1] ?? "1", 10);
        content = makeSolidBody(ch, false);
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
  const KINDS = ["追逐", "对峙", "潜入", "谈判", "欺骗", "抉择", "发现", "失去"] as const;
  const direction = (n: number, over: Partial<ChapterDirection> = {}): ChapterDirection => ({
    title: `走向${n}`,
    summary: `陈砚和林霜第${n}种碰撞`,
    offstage: n === 2 ? "老何正在销毁账本" : "",
    offPlan: n === 4,
    cast: ["陈砚", "林霜"],
    place: `地点${n}`,
    conflict: KINDS[n - 1]!,
    ending: "reveal",
    changes: [{ kind: "learn", who: "陈砚", what: "老何失踪" }],
    notes: [],
    ...over,
  });

  async function setupPickBook() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "story-forge-test-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    const { gateway } = createMockPipelineGateway();
    const inner = gateway.complete.bind(gateway);
    const requests: LLMCallRequest[] = [];
    const failing = new Set<string>();
    /** Answers for the next calls of a label prefix, used once each */
    const queued: Array<{ prefix: string; value: unknown }> = [];
    gateway.complete = async (req) => {
      requests.push(req);
      const label = req.label ?? "";
      if (failing.has(label)) throw new Error("network down");
      const ch = Number(label.match(/ch-(\d+)/)?.[1] ?? 0);
      const usage = { totalPromptTokens: 0, totalCacheHitTokens: 0, totalCompletionTokens: 0, estimatedCostUsd: 0 };
      const reply = (value: unknown) =>
        ({ content: typeof value === "string" ? value : JSON.stringify(value), usage }) as unknown as LLMCallResult;
      const q = queued.findIndex((x) => label.startsWith(x.prefix));
      const override = q >= 0 ? queued.splice(q, 1)[0]!.value : undefined;
      if (label.startsWith("archivist:ch-")) {
        const res = await inner(req);
        const diff = JSON.parse(res.content) as object;
        return { ...res, content: JSON.stringify({ ...diff, ...(override as object | undefined) }) };
      }
      if (override !== undefined) return reply(override);
      if (label.startsWith("directions:")) {
        // Two sets of conflicts and endings, so neighbouring chapters do not repeat
        const shift = ch % 2 === 0 ? 4 : 0;
        return reply({
          directions: [1, 2, 3, 4].map((n) =>
            direction(n, { conflict: KINDS[n - 1 + shift]!, ending: shift ? "reversal" : "reveal" }),
          ),
        });
      }
      if (label.startsWith("frame:")) {
        return reply({
          title: `第${ch}夜`,
          povCharacter: "陈砚",
          featuredCharacters: ["陈砚", "林霜"],
          startLocation: "报亭",
          start: "陈砚推门进来，林霜在等他",
          endLocation: `排水渠${ch}`,
          end: "陈砚看见刚被剪断的扎带",
          mustHappen: ["两人决定走水路"],
          facts: ["冷库钥匙只有一把"],
          secrets: ["老何还活着"],
        });
      }
      if (label.startsWith("fact-check:")) return reply({ conflicts: [] });
      if (label.startsWith("fact-confirm:")) return reply({ verdicts: [] });
      if (label.startsWith("fact-repair:")) return reply({ edits: [{ paragraph: 1, text: "改好的第一段。" }] });
      const candidate = label.match(/^writer:candidate-(\d)/)?.[1];
      if (candidate) return reply(`稿号${candidate}。\n\n${makeSolidBody(ch)}`);
      return inner(req);
    };
    const config = createDefaultNovelConfig({
      slug: "fog-harbor",
      title: "雾港暗账",
      genre: "都市悬疑",
      premise: "调查员陈砚追查港口失踪货箱与背后走私黑链。",
      targetTotalChapters: 20,
      chaptersPerVolume: 10,
    });
    config.style.targetWords = { min: 800, ideal: 1100, max: 2000 };
    config.style.craft.draftWorkflow = "pick";
    const orchestrator = new StoryOrchestrator(repo, gateway);
    await orchestrator.initProject(config);
    const initPrompt = requests[0]!.messages.at(-1)!.content;
    requests.length = 0;
    const labels = () => requests.map((r) => r.label);
    const promptOf = (label: string) =>
      requests.find((r) => r.label === label)!.messages.map((m) => m.content).join("\n");
    const resume = (chapters = 1) => orchestrator.runChapters({ chapters, resume: true });
    const direct = (ch: number, indexes = [1], note = "") =>
      answerPick(repo, ch, { kind: "directions", indexes, note, acceptFarPoints: false });
    const drafts = async (ch: number, index = 1) => {
      await direct(ch);
      await resume();
      await answerPick(repo, ch, { kind: "drafts", index });
    };
    /** The author's last look: archive as it stands, or with an edited text */
    const finish = async (chapters = 1, edit = (body: string) => body) => {
      const pending = await readPendingPick(repo);
      if (pending?.kind !== "final") throw new Error(`expected a final draft, got ${pending?.kind}`);
      await answerPick(repo, pending.chapterNumber, { kind: "final", body: edit(pending.body) });
      return resume(chapters);
    };
    return { repo, orchestrator, requests, labels, failing, queued, promptOf, resume, direct, drafts, finish, initPrompt };
  }

  it("lets the author choose the direction, then the draft, and plans no chapter ahead", async () => {
    const t = await setupPickBook();
    expect(t.initPrompt).toContain("每章怎么走等写到时再选");
    expect((await t.repo.readVolumeOutline(1))?.chapterSketches).toEqual([]);

    expect(await t.orchestrator.runChapters({ chapters: 1 })).toMatchObject({ awaitingPick: "directions", plannedChapter: 1 });
    expect(t.labels()).toEqual(["directions:ch-1"]);
    const first = await readPendingPick(t.repo);
    expect(first?.kind === "directions" && first.directions[0]?.changes).toEqual(["陈砚得知老何失踪"]);
    // Waiting costs nothing.
    expect((await t.resume()).awaitingPick).toBe("directions");
    expect(t.labels()).toHaveLength(1);

    await expect(t.direct(1, [])).rejects.toThrow("自己写一句");
    await expect(t.direct(1, [9])).rejects.toThrow("没有这个走向");
    await t.direct(1, [1, 2], "让林霜先开口");
    // The author's words correct the plan, for the writer and for the fact check alike.
    t.queued.push({
      prefix: "frame:",
      value: { title: "夜", povCharacter: "陈砚", featuredCharacters: ["陈砚"], startLocation: "报亭", start: "陈砚进门", endLocation: "报亭", end: "两人僵住", mustHappen: ["林霜先开口"], changes: ["林霜说出老何失踪"] },
    });
    expect((await t.resume()).awaitingPick).toBe("drafts");
    expect((await t.repo.readChapterBeats(1))?.agreedChanges).toEqual(["林霜说出老何失踪"]);
    const frame = t.promptOf("frame:ch-1");
    expect(frame).toContain("以这句为准】让林霜先开口");
    for (const text of ["第1种碰撞", "第2种碰撞", "让林霜先开口", "老何正在销毁账本"]) expect(frame).toContain(text);
    expect(t.labels().slice(1)).toEqual([
      "frame:ch-1",
      "writer:candidate-1:ch-1",
      "writer:candidate-2:ch-1",
      "writer:candidate-3:ch-1",
    ]);
    const ways = [1, 2, 3].map((n) =>
      DRAFT_ANGLES.findIndex((a) => t.promptOf(`writer:candidate-${n}:ch-1`).includes(a)),
    );
    expect(ways).toEqual([0, 1, 2]);
    // Drafts differ by their way in; raising the temperature produced gibberish on a real book.
    expect(t.requests.every((r) => r.temperatureOverride === undefined)).toBe(true);

    await answerPick(t.repo, 1, { kind: "drafts", index: 2 });
    // Nothing is archived behind the author's back, even when the check finds nothing.
    expect(await t.resume(2)).toMatchObject({ awaitingPick: "final", chaptersCompletedThisRun: 0 });
    expect(await t.repo.readChapterText(1)).toBeNull();
    t.requests.length = 0;
    expect((await t.resume()).awaitingPick).toBe("final");
    expect(t.labels()).toEqual([]);
    expect(await t.finish(2)).toMatchObject({ awaitingPick: "directions", plannedChapter: 2, chaptersCompletedThisRun: 1 });
    // An untouched text is archived without paying for a second reading.
    expect(t.labels()).toEqual(["directions:ch-2"]);
    expect(await t.repo.readChapterText(1)).toContain("稿号2。");
    expect((await t.repo.readReviewLog(1))?.draftPick).toEqual({ by: "user", index: 2, candidates: 3, angle: 1 });
    // What happened offstage reaches the next chapter's directions, and the used conflict is off the menu.
    const next = t.promptOf("directions:ch-2");
    expect(next).toContain("老何正在销毁账本");
    expect(next).not.toMatch(/"conflict": "[^"]*追逐/);
  });

  it("asks for other directions, and for new drafts or a new course after reading them", async () => {
    const t = await setupPickBook();
    const scripted = { title: "夜", povCharacter: "陈砚", featuredCharacters: ["陈砚"], startLocation: "报亭", start: "陈砚进门", endLocation: "排水渠", end: "林霜说：“谁先动手谁滚蛋。”", mustHappen: ["走水路"] };
    // A frame that scripts the last line is sent back.
    t.queued.push({ prefix: "frame:", value: scripted });
    await t.orchestrator.runChapters({ chapters: 1 });
    await answerPick(t.repo, 1, { kind: "redo", what: "directions" });
    t.requests.length = 0;
    await t.resume();
    expect(t.promptOf("directions:ch-1")).toContain("作者已经否掉的走向");
    await t.direct(1);

    // A failed sibling never costs a finished draft.
    t.failing.add("writer:candidate-2:ch-1");
    await expect(t.resume()).rejects.toThrow("network down");
    expect(t.labels().filter((l) => l?.startsWith("frame:"))).toHaveLength(2);
    expect(await readPendingPick(t.repo)).toBeNull();
    t.failing.clear();
    t.requests.length = 0;
    await t.resume();
    expect(t.labels()).toEqual(["writer:candidate-2:ch-1"]);

    await answerPick(t.repo, 1, { kind: "redo", what: "drafts" });
    t.requests.length = 0;
    await t.resume();
    expect(t.labels()).toHaveLength(3);
    await answerPick(t.repo, 1, { kind: "redo", what: "directions" });
    t.requests.length = 0;
    expect((await t.resume()).awaitingPick).toBe("directions");
    expect(t.labels()).toEqual(["directions:ch-1"]);
  });

  it("holds a chapter that contradicts the ledger until the author decides", async () => {
    const t = await setupPickBook();
    await t.repo.writeCanonicalFacts([
      { id: "cf_001", category: "rule", fact: "三号泊位早已封港", sourceChapter: 0, status: "active" },
      { id: "cf_002", category: "identity", fact: "林霜从不喝豆浆", sourceChapter: 0, status: "active" },
    ]);
    await t.repo.saveSnapshot(0);
    await t.orchestrator.runChapters({ chapters: 1 });
    await t.drafts(1);
    const recordId = async (fact: string) => {
      // The sheet is numbered the same way for the same text
      const probe = t.promptOf("fact-check:ch-1").match(new RegExp(`(F\\d+) ${fact}`));
      return probe![1]!;
    };
    // First read-through with no conflicts would commit, so learn the numbering from a failed call.
    t.failing.add("fact-check:ch-1");
    await expect(t.resume()).rejects.toThrow("network down");
    t.failing.clear();
    const berth = await recordId("三号泊位早已封港");
    const milk = await recordId("林霜从不喝豆浆");
    t.queued.push({
      prefix: "fact-check:",
      value: {
        conflicts: [
          { quote: "周明留下的三号箱单", record: berth, problem: "封港了不会有箱单" },
          { quote: "林霜把半冷的豆浆推到桌角", record: milk, problem: "林霜不喝豆浆" },
          { quote: "正文里根本没有这句话", record: berth, problem: "编的" },
          { quote: "林霜把半冷的豆浆推到桌角", record: "F999", problem: "编的" },
        ],
      },
    });
    expect((await t.resume()).awaitingPick).toBe("facts");
    expect(await t.repo.readChapterText(1)).toBeNull();
    const pending = await readPendingPick(t.repo);
    // Claims without a real quote or a real record are dropped by code.
    expect(pending?.kind === "facts" && pending.conflicts.map((c) => c.problem)).toEqual(["封港了不会有箱单", "林霜不喝豆浆"]);

    await expect(answerPick(t.repo, 1, { kind: "facts", decisions: ["fix"] })).rejects.toThrow("每一处");
    await answerPick(t.repo, 1, { kind: "facts", decisions: ["fix", "keep"] });
    // The kept one is reported again after the repair and must not come back to the author.
    t.queued.push({
      prefix: "fact-check:",
      value: { conflicts: [{ quote: "林霜把半冷的豆浆推到桌角", record: milk, problem: "林霜不喝豆浆" }] },
    });
    expect((await t.resume()).awaitingPick).toBe("final");
    const final = await readPendingPick(t.repo);
    expect(final?.kind === "final" && final.settled.map((s) => s.decision)).toEqual(["fix", "keep"]);
    await expect(answerPick(t.repo, 1, { kind: "final", body: "  " })).rejects.toThrow("不能为空");
    // Edited words are checked again before they are archived.
    t.requests.length = 0;
    t.queued.push({
      prefix: "fact-check:",
      value: { conflicts: [{ quote: "作者亲手加的一句", record: berth, problem: "新写的也对不上" }] },
    });
    expect((await t.finish(1, (body) => `${body}\n\n作者亲手加的一句。`)).awaitingPick).toBe("facts");
    expect(t.promptOf("archivist:ch-1")).toContain("作者亲手加的一句");
    await answerPick(t.repo, 1, { kind: "facts", decisions: ["ignore"] });
    expect((await t.resume()).chaptersCompletedThisRun).toBe(1);
    expect(await t.repo.readChapterText(1)).toContain("作者亲手加的一句。");
    const text = await t.repo.readChapterText(1);
    expect(text).toContain("改好的第一段。");
    expect(text).toContain("林霜把半冷的豆浆推到桌角");
    const facts = await t.repo.readCanonicalFacts();
    expect(facts.find((f) => f.id === "cf_002")?.status).toBe("superseded");
    expect(facts.find((f) => f.id === "cf_001")?.status).toBe("active");
  });

  it("leaves both the prose and the ledger alone when the author says nothing was wrong", async () => {
    const t = await setupPickBook();
    await t.repo.writeCanonicalFacts([
      { id: "cf_001", category: "rule", fact: "林霜从不喝豆浆", pinned: true, entities: ["林霜"], sourceChapter: 0, status: "active" },
    ]);
    await t.repo.saveSnapshot(0);
    await t.orchestrator.runChapters({ chapters: 1 });
    await answerPick(t.repo, 1, { kind: "directions", indexes: [1], note: "", acceptFarPoints: false });
    await t.resume();
    await answerPick(t.repo, 1, { kind: "drafts", index: 1 });
    t.failing.add("fact-check:ch-1");
    await expect(t.resume()).rejects.toThrow("network down");
    t.failing.clear();
    const record = t.promptOf("fact-check:ch-1").match(/(F\d+) 林霜从不喝豆浆/)![1]!;
    t.queued.push({ prefix: "fact-check:", value: { conflicts: [{ quote: "林霜把半冷的豆浆推到桌角", record, problem: "误报" }] } });
    expect((await t.resume()).awaitingPick).toBe("facts");
    await answerPick(t.repo, 1, { kind: "facts", decisions: ["ignore"] });
    expect((await t.resume()).awaitingPick).toBe("final");
    expect((await t.finish()).chaptersCompletedThisRun).toBe(1);
    expect((await t.repo.readCanonicalFacts()).find((f) => f.id === "cf_001")?.status).toBe("active");
  });

  it("counts props in code, and lets events reshape people", async () => {
    const t = await setupPickBook();
    const key = (count: number) => [{ item: "冷库钥匙", unit: "把", holdings: [{ place: "陈砚", count }] }];
    t.queued.push({
      prefix: "archivist:ch-1",
      value: {
        propReports: key(1),
        characterUpdates: [
          {
            id: "char_chenyan",
            inner: "怕林霜知道他早就见过老何",
            growth: { cause: "骗了林霜", change: "更不愿说实话", personalityNow: "习惯把话咽回去" },
          },
        ],
      },
    });
    await t.orchestrator.runChapters({ chapters: 1 });
    await t.drafts(1);
    await t.resume();
    await t.finish(2);
    const chen = (await t.repo.readCharacters()).find((c) => c.id === "char_chenyan");
    expect(chen).toMatchObject({
      personalityCore: "习惯把话咽回去",
      growth: [{ chapter: 1, cause: "骗了林霜", change: "更不愿说实话" }],
    });
    expect(t.promptOf("directions:ch-2")).toContain("怕林霜知道他早就见过老何");

    t.queued.push({ prefix: "archivist:ch-2", value: { propReports: key(2) } });
    await t.drafts(2);
    expect((await t.resume()).awaitingPick).toBe("facts");
    const pending = await readPendingPick(t.repo);
    expect(pending?.kind === "facts" && pending.conflicts[0]?.problem).toContain("一共 2把");
    expect(t.promptOf("writer:candidate-1:ch-2")).toContain("习惯把话咽回去");
    // Rebuilding the records after a manual edit asks for the same inner changes again.
    t.requests.length = 0;
    await t.orchestrator.resyncChapterState(1);
    expect(t.promptOf("archivist:ch-1")).toContain("此刻怕什么");
  });

  async function commitChapterViaPick(
    orchestrator: StoryOrchestrator,
    repo: FileSystemNovelRepository,
    ch: number,
  ): Promise<void> {
    let pending = await readPendingPick(repo);
    if (!pending || pending.chapterNumber !== ch) {
      await orchestrator.runChapters({ chapters: 1, resume: true });
      pending = await readPendingPick(repo);
    }
    if (pending?.kind === "directions") {
      await answerPick(repo, ch, { kind: "directions", indexes: [1], note: "", acceptFarPoints: false });
      await orchestrator.runChapters({ chapters: 1, resume: true });
      pending = await readPendingPick(repo);
    }
    if (pending?.kind === "drafts") {
      await answerPick(repo, ch, { kind: "drafts", index: 1 });
      await orchestrator.runChapters({ chapters: 1, resume: true });
      pending = await readPendingPick(repo);
    }
    if (pending?.kind === "final") {
      await answerPick(repo, ch, { kind: "final", body: pending.body });
      await orchestrator.runChapters({ chapters: 1, resume: true });
    }
  }

  it("supports stepping back to previous stages, guided redo with angle rotation, and explicit final recheck", async () => {
    const t = await setupPickBook();
    await t.orchestrator.runChapters({ chapters: 1 });
    await t.direct(1, [2], "先从林霜试探开始");
    await t.resume();

    // 1. At drafts: step back to directions (0 LLM calls, preserves directions + previousPick)
    const draftsBeforeBack = await readPendingPick(t.repo);
    expect(draftsBeforeBack?.kind === "drafts" && draftsBeforeBack.canBackToDirections).toBe(true);
    t.requests.length = 0;
    await answerPick(t.repo, 1, { kind: "back", to: "directions" });
    const backToDir = await readPendingPick(t.repo);
    expect(backToDir?.kind).toBe("directions");
    expect(backToDir?.kind === "directions" && backToDir.previousPick).toEqual({
      indexes: [2],
      note: "先从林霜试探开始",
      acceptFarPoints: false,
    });
    expect(t.labels()).toEqual([]);

    // 2. Guided redo of directions injects author guidance into direction-planner
    await answerPick(t.repo, 1, { kind: "redo", what: "directions", guidance: "让老何留下暗号，偏暗查线索" });
    await t.resume();
    expect(t.promptOf("directions:ch-1")).toContain("让老何留下暗号，偏暗查线索");
    await t.direct(1, [1], "");
    await t.resume();
    const batch1Angles = [1, 2, 3].map((n) =>
      DRAFT_ANGLES.findIndex((a) => t.promptOf(`writer:candidate-${n}:ch-1`).includes(a)),
    );
    expect(batch1Angles).toEqual([0, 1, 2]);

    // 3. Pick draft 1 -> fact check -> final; then step back from final to drafts (0 LLM calls!)
    await answerPick(t.repo, 1, { kind: "drafts", index: 1 });
    expect((await t.resume()).awaitingPick).toBe("final");
    const final1 = await readPendingPick(t.repo);
    expect(final1?.kind === "final" && final1.canBackToDrafts && final1.canBackToDirections).toBe(true);

    t.requests.length = 0;
    await answerPick(t.repo, 1, { kind: "back", to: "drafts" });
    const backToDrafts = await readPendingPick(t.repo);
    expect(backToDrafts?.kind).toBe("drafts");
    expect(backToDrafts?.kind === "drafts" && backToDrafts.candidates.length).toBe(3);
    expect(t.labels()).toEqual([]);

    // 4. Re-pick draft 2 -> final; then directly redo drafts from final WITH key guidance!
    await answerPick(t.repo, 1, { kind: "drafts", index: 2 });
    expect((await t.resume()).awaitingPick).toBe("final");
    t.requests.length = 0;
    await answerPick(t.repo, 1, {
      kind: "redo",
      what: "drafts",
      guidance: "开头直接进入对峙，不要铺垫心理，让陈砚先亮出铁证",
    });
    expect((await t.resume()).awaitingPick).toBe("drafts");
    const redrafted = await readPendingPick(t.repo);
    expect(redrafted?.kind === "drafts" && redrafted.guidance).toContain("开头直接进入对峙");
    expect(t.promptOf("writer:candidate-1:ch-1")).toContain("开头直接进入对峙，不要铺垫心理");
    // Rotates entry angles away from [0, 1, 2] so the new batch opens differently
    const batch2Angles = [1, 2, 3].map((n) =>
      DRAFT_ANGLES.findIndex((a) => t.promptOf(`writer:candidate-${n}:ch-1`).includes(a)),
    );
    expect(batch2Angles).toEqual([3, 4, 0]);

    // 5. Pick draft 1 -> final -> refine -> explicit recheck stays at final (clean) without archiving!
    await answerPick(t.repo, 1, { kind: "drafts", index: 1 });
    expect((await t.resume()).awaitingPick).toBe("final");
    const final2 = await readPendingPick(t.repo);
    expect(final2?.kind).toBe("final");
    t.requests.length = 0;
    const refinedText = `${final2?.kind === "final" ? final2.body : ""}\n\n陈砚收紧袖口，把箱单折进内袋。`;
    await answerPick(t.repo, 1, { kind: "recheck", body: refinedText });
    expect((await t.resume()).awaitingPick).toBe("final");
    expect(t.labels()).toEqual(["archivist:ch-1", "fact-check:ch-1"]);
    expect(await t.repo.readChapterText(1)).toBeNull();
    const afterRecheck = await readPendingPick(t.repo);
    expect(afterRecheck?.kind === "final" && afterRecheck.body).toContain("把箱单折进内袋");

    // 6. Confirming the now-audited text archives directly with 0 extra fact-check calls!
    t.requests.length = 0;
    expect((await t.finish(1)).chaptersCompletedThisRun).toBe(1);
    expect(t.labels()).toEqual([]);
    expect(await t.repo.readChapterText(1)).toContain("把箱单折进内袋");
  });

  it("reviews the far points every few chapters and changes them only with consent", async () => {
    const t = await setupPickBook();
    for (let ch = 1; ch <= 5; ch++) {
      await commitChapterViaPick(t.orchestrator, t.repo, ch);
    }
    expect((await t.repo.readRunState()).completedChapters).toBe(5);
    expect(t.labels().some((l) => l?.startsWith("auditor"))).toBe(false);
    expect((await t.repo.readReviewLog(1))?.draftPick?.by).toBe("user");
    const before = (await t.repo.readBookOutline()).endingAnchor;
    t.queued.push({
      prefix: "directions:ch-6",
      value: {
        directions: [5, 6, 7, 8].map((n) => direction(n, { ending: "freeze_action" })),
        farPoints: { reason: "老何比原先重要", ending: "老何才是账本的主人", volumes: [] },
      },
    });
    await t.resume();
    const pending = await readPendingPick(t.repo);
    expect(pending?.kind === "directions" && pending.farPoints?.currentEnding).toBe(before);
    expect((await t.repo.readBookOutline()).endingAnchor).toBe(before);
    await answerPick(t.repo, 6, { kind: "directions", indexes: [1], note: "", acceptFarPoints: true });
    expect((await t.repo.readBookOutline()).endingAnchor).toBe("老何才是账本的主人");
  });

  it("rejects impossible or repeated directions in code and asks once for replacements", async () => {
    const t = await setupPickBook();
    const chars = await t.repo.readCharacters();
    const dead = chars.map((c) => (c.name === "林霜" ? { ...c, status: "dead" as const } : c));
    expect(findDirectionFactIssues(direction(1), dead)).toEqual(["林霜已经死了，不能出场"]);
    const lose = (what: string) => direction(1, { changes: [{ kind: "lose", who: "陈砚", what }] });
    expect(findDirectionFactIssues(lose("手电"), chars)).toEqual([]);
    expect(findDirectionFactIssues(lose("手枪"), chars)).toEqual(["陈砚手里没有「手枪」"]);
    const past = [{ chapterNumber: 3, conflict: "追逐", ending: "reveal", place: "码头" }];
    expect(findRepetition(direction(1), past)).toHaveLength(2);
    expect(chooseAngles(3, [0, 1])).toEqual([2, 3, 4]);

    t.queued.push(
      { prefix: "directions:", value: { directions: [direction(1), direction(2, { changes: [{ kind: "lose", who: "陈砚", what: "手枪" }] })] } },
      { prefix: "directions:", value: { directions: [direction(3)] } },
    );
    await t.orchestrator.runChapters({ chapters: 1 });
    expect(t.labels()).toEqual(["directions:ch-1", "directions:ch-1:refill"]);
    expect(t.promptOf("directions:ch-1:refill")).toContain("陈砚手里没有「手枪」");
    const pending = await readPendingPick(t.repo);
    expect(pending?.kind === "directions" && pending.directions.map((d) => d.title)).toEqual(["走向1", "走向3"]);

    // A short batch is topped up even when nothing in it was wrong.
    const short = await setupPickBook();
    short.queued.push(
      { prefix: "directions:", value: { directions: [1, 2, 3].map((n) => direction(n)) } },
      { prefix: "directions:", value: { directions: [direction(4)] } },
    );
    await short.orchestrator.runChapters({ chapters: 1 });
    const full = await readPendingPick(short.repo);
    expect(full?.kind === "directions" && full.directions).toHaveLength(4);
  });

  it("keeps prop arithmetic in code", () => {
    const prev = [
      { item: "碎片", unit: "块", holdings: [{ place: "林远", count: 5 }], updatedAtChapter: 1 },
    ];
    const report = (holdings: Array<{ place: string; count: number }>, gained = 0, lost = 0) => [
      { item: "碎片", unit: "枚", holdings, gained, lost },
    ];
    const moved = reconcileProps(
      prev,
      report([{ place: "林远", count: 3 }, { place: "床下", count: 2 }]),
      2,
    );
    expect(moved.warnings).toEqual([]);
    expect(moved.props[0]).toMatchObject({ unit: "块", updatedAtChapter: 2 });
    expect(reconcileProps(prev, report([{ place: "林远", count: 4 }], 0, 1), 2).warnings).toEqual([]);
    expect(reconcileProps(prev, report([{ place: "林远", count: 4 }]), 2).warnings[0]).toContain("应剩 5块");
    expect(reconcileProps(prev, report([], 0, 5), 2)).toEqual({ props: [], warnings: [] });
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

    // 1. Verify surgical polish, skip-clean, and post-polish revert guard via runPolishStage
    const chars = await repo.readCharacters();
    const makeBeats = (ch: number) => ({
      chapterNumber: ch,
      volumeNumber: 1,
      title: `测试章节${ch}`,
      povCharacter: "陈砚",
      openingType: "action" as const,
      endingType: "reveal" as const,
      conflictPattern: `模式${ch}`,
      featuredCharacters: ["char_chenyan", "char_linshuang"],
      beats: [
        { order: 1, sceneLocation: "茶馆", characters: ["陈砚", "林霜"], action: "核对蓝图", delta: "确认货在冷库" },
        { order: 2, sceneLocation: "冷库", characters: ["陈砚", "林霜"], action: "发现扎带", delta: "锁定线索" },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [800, 2000] as [number, number],
    });
    const cleanCritic = {
      pass: true,
      overallScore: 90,
      naturalnessScore: 90,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      beatCoverage: { coveredCount: 2, missingBeats: [] },
      revisionInstructions: "",
    };
    const ch1Draft = makeSolidBody(1, true);
    const ch1Lint = lintChapter({ body: ch1Draft, styleConfig: config.style, beatCount: 2 });
    const polish1 = await runPolishStage({
      repo,
      gateway,
      emit: () => {},
      persistStage: async () => {},
      config,
      chapterNumber: 1,
      completedChapters: 0,
      minStageOrder: 0,
      beats: makeBeats(1),
      characters: chars,
      draftBody: ch1Draft,
      lintReport: ch1Lint,
      criticReview: {
        ...cleanCritic,
        bloatIssues: [
          { paragraphIndex: 9, type: "semantic_repeat", quote: "空气仿佛凝固", trimAdvice: "删套话" },
        ],
      },
      whitelist: ["陈砚", "林霜", "雾港"],
      rollingBanlist: [],
      recentChapterObjs: [],
      recentChapterEndings: [],
      ledgerBeforeResources: [],
      ledgerAfterResources: [],
      styleReference: null,
      worldLedger: null,
    });
    expect(polish1.lineEditorDecision).toBe("applied");
    expect(polish1.postPolishLint?.metrics.tier1Count).toBe(0);

    const ch2Draft = makeSolidBody(2, false);
    const ch2Lint = lintChapter({ body: ch2Draft, styleConfig: config.style, beatCount: 2 });
    const polish2 = await runPolishStage({
      repo,
      gateway,
      emit: () => {},
      persistStage: async () => {},
      config,
      chapterNumber: 2,
      completedChapters: 1,
      minStageOrder: 0,
      beats: makeBeats(2),
      characters: chars,
      draftBody: ch2Draft,
      lintReport: ch2Lint,
      criticReview: cleanCritic,
      whitelist: ["陈砚", "林霜", "雾港"],
      rollingBanlist: [],
      recentChapterObjs: [],
      recentChapterEndings: [],
      ledgerBeforeResources: [],
      ledgerAfterResources: [],
      styleReference: null,
      worldLedger: null,
    });
    expect(polish2.lineEditorDecision).toBe("skipped_clean");
    expect(polish2.lineEditorApplied).toBe(false);

    const ch3Draft = makeSolidBody(3, true);
    const ch3Lint = lintChapter({ body: ch3Draft, styleConfig: config.style, beatCount: 2 });
    const polish3 = await runPolishStage({
      repo,
      gateway,
      emit: () => {},
      persistStage: async () => {},
      config,
      chapterNumber: 3,
      completedChapters: 2,
      minStageOrder: 0,
      beats: makeBeats(3),
      characters: chars,
      draftBody: ch3Draft,
      lintReport: ch3Lint,
      criticReview: cleanCritic,
      whitelist: ["陈砚", "林霜", "雾港"],
      rollingBanlist: [],
      recentChapterObjs: [],
      recentChapterEndings: [],
      ledgerBeforeResources: [],
      ledgerAfterResources: [],
      styleReference: null,
      worldLedger: null,
    });
    expect(polish3.lineEditorDecision).toBe("reverted_guard");
    expect(polish3.lineEditorApplied).toBe(false);
    expect(polish3.warnings.length).toBeGreaterThanOrEqual(1);

    // 2. Commit 3 chapters via unified step-by-step workflow and verify search, export, rollback & restore
    for (let ch = 1; ch <= 3; ch++) {
      await commitChapterViaPick(orchestrator, repo, ch);
    }
    expect((await repo.readRunState()).completedChapters).toBe(3);

    // Verify searchHistory works
    const hits = await repo.searchHistory(["尼龙捆扎带"], 3, 3);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]?.chapterNumber).toBe(1);

    // Verify export
    const exported = await repo.exportManuscript("txt");
    expect(exported).toContain("《雾港暗账》");
    expect(exported).toContain("第3章 测试章节3");

    const protagBefore = (await repo.readCharacters()).find((c) => c.id === "char_chenyan");
    // Verify rollback to chapter 1 restores exact snapshot state
    await repo.rollbackToChapter(1);
    expect(await repo.listChapterNumbers()).toEqual([1]);
    const charsAfterRollback = await repo.readCharacters();
    const protag = charsAfterRollback.find((c) => c.id === "char_chenyan")!;
    expect(protag.location).toBe("冷库点位1");
    expect(protag.knownFacts).not.toContain("第3章现场异常细节");
    expect((await repo.readRunState()).completedChapters).toBe(1);
    expect((await repo.readRunState()).currentChapter).toBe(2);

    // What the rollback removed can be put back, without undoing edits to the chapter that stayed.
    const [deleted] = await repo.listDeletedChapters();
    expect(deleted).toMatchObject({ fromChapter: 2, toChapter: 3, titles: ["测试章节2", "测试章节3"] });
    await repo.writeChapterText(1, "改过的标题", "删除之后才改的第一章。");
    await repo.restoreDeletedChapters(deleted!.id);
    expect(await repo.listChapterNumbers()).toEqual([1, 2, 3]);
    expect(await repo.readChapterText(1)).toContain("删除之后才改的第一章。");
    expect((await repo.readCharacters()).find((c) => c.id === "char_chenyan")).toEqual(protagBefore);
    expect((await repo.readChapterSummaries()).map((s) => s.chapterNumber)).toEqual([1, 2, 3]);
    expect((await repo.readRunState()).currentChapter).toBe(4);
    expect(await repo.listSnapshotChapters()).toEqual([0, 1, 2, 3]);
    expect((await repo.searchHistory(["测试章节3"], 5, 5)).some((h) => h.chapterNumber === 3)).toBe(true);
    expect(await repo.listDeletedChapters()).toEqual([]);

    // Deletions come back in the order they stack, and never over a chapter written since.
    await repo.rollbackToChapter(2);
    await repo.rollbackToChapter(1);
    const [second, third] = await repo.listDeletedChapters();
    await expect(repo.restoreDeletedChapters(third!.id)).rejects.toThrow("先恢复第 2 章");
    await repo.restoreDeletedChapters(second!.id);
    await repo.writeChapterText(3, "新的", "新写的第三章。");
    await expect(repo.restoreDeletedChapters(third!.id)).rejects.toThrow("已经有新的第 3 章");
    await expect(repo.restoreDeletedChapters("../chapters")).rejects.toThrow("找不到");
    expect(await repo.readChapterText(3)).toContain("新写的第三章。");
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

    // 1. Direction pick receives chapter-scoped director note and consumes it upon commit
    const step1 = await orchestrator.runChapters({ chapters: 1 });
    expect(step1.awaitingPick).toBe("directions");
    expect(capturedPrompts["directions:ch-1"]).toContain("强化林霜的嘴硬抱怨");

    await answerPick(repo, 1, { kind: "directions", indexes: [1], note: "停电瞬间账册少了一页", acceptFarPoints: false });
    const step2 = await orchestrator.runChapters({ chapters: 1, resume: true });
    expect(step2.awaitingPick).toBe("drafts");
    expect(capturedPrompts["frame:ch-1"]).toContain("停电瞬间账册少了一页");

    await answerPick(repo, 1, { kind: "drafts", index: 1 });
    const step3 = await orchestrator.runChapters({ chapters: 1, resume: true });
    expect(step3.awaitingPick).toBe("final");
    const finalPick = await readPendingPick(repo);
    expect(finalPick?.kind).toBe("final");
    if (finalPick?.kind === "final") {
      await answerPick(repo, 1, { kind: "final", body: finalPick.body });
    }
    const step4 = await orchestrator.runChapters({ chapters: 1, resume: true });
    expect(step4.chaptersCompletedThisRun).toBe(1);

    const notesAfter = await repo.readDirectorNotes();
    expect(notesAfter[0]?.status).toBe("consumed");
    expect(notesAfter[0]?.consumedAtChapter).toBe(1);

    // 2. Targeted chapter revision (polish mode) + automatic resync from snapshot ch-000 (no double-counting!)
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
    const ch1Body = makeSolidBody(1, false);
    const ch2Beats = {
      chapterNumber: 2,
      volumeNumber: 1,
      title: "冷库通风井",
      povCharacter: "陈砚",
      openingType: "action" as const,
      endingType: "reveal" as const,
      emotionalBeat: "payoff" as const,
      conflictPattern: "潜入侦查",
      featuredCharacters: ["char_chenyan", "char_linshuang"],
      beats: [
        { order: 1, sceneLocation: "排水渠", characters: ["陈砚", "林霜"], action: "潜入暗渠", delta: "发现异响" },
        { order: 2, sceneLocation: "冷库", characters: ["陈砚", "林霜"], action: "查验箱单", delta: "拿到证据" },
        { order: 3, sceneLocation: "通道口", characters: ["陈砚", "林霜"], action: "撤离", delta: "留下悬念" },
      ],
      doNotRecap: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [800, 2500] as [number, number],
    };
    const chars = await repo.readCharacters();
    const bookOutline = await repo.readBookOutline();
    const volOutline = (await repo.readVolumeOutline(1))!;
    const draftStageRes = await runDraftLintCriticStage({
      repo,
      gateway,
      emit: () => {},
      persistStage: async () => {},
      config,
      chapterNumber: 2,
      completedChapters: 1,
      minStageOrder: 0,
      worldBible: await repo.readWorldBible(),
      styleGuide: await repo.readStyleGuide(),
      styleReference: null,
      bookOutline,
      volumeOutline: volOutline,
      volumeSummaries: [],
      sagaSummaries: [],
      worldLedger: null,
      beats: ch2Beats,
      timeline: await repo.readTimeline(),
      characters: chars,
      relevantForeshadowing: [],
      canonicalFacts: [],
      recentSummaries: [],
      previousChapterTail: ch1Body.slice(-800),
      historyHits: [],
      rollingBanlist: [],
      whitelist: ["陈砚", "林霜", "雾港"],
      recentChapterObjs: [{ chapterNumber: 1, body: ch1Body }],
      recentChapterEndings: [{ chapterNumber: 1, tail: ch1Body.slice(-200) }],
      ledgerBeforeResources: [],
      ledgerAfterResources: [],
      closingContext: {
        mode: "normal",
        chapterNumber: 2,
        volumeNumber: 1,
        volumeEndChapter: 5,
        isFinalVolume: true,
        openEnding: false,
        serialMode: "fixed",
        chaptersRemainingInVolume: 3,
      },
    });
    const polishStageRes = await runPolishStage({
      repo,
      gateway,
      emit: () => {},
      persistStage: async () => {},
      config,
      chapterNumber: 2,
      completedChapters: 1,
      minStageOrder: 0,
      beats: ch2Beats,
      characters: chars,
      draftBody: draftStageRes.draftBody,
      lintReport: draftStageRes.lintReport,
      criticReview: draftStageRes.criticReview,
      whitelist: ["陈砚", "林霜", "雾港"],
      rollingBanlist: [],
      recentChapterObjs: [{ chapterNumber: 1, body: ch1Body }],
      recentChapterEndings: [{ chapterNumber: 1, tail: ch1Body.slice(-200) }],
      ledgerBeforeResources: [],
      ledgerAfterResources: [],
      styleReference: null,
      worldLedger: null,
    });

    // 1. Narrative mode propagates cleanly AND universal prompts stay genre-neutral / unpolluted
    expect(capturedPrompts["architect:init"]).toContain("强爽点快节奏");
    for (const leakedTerm of ["账房", "债契", "领主征伐", "教廷猎巫", "折纸塞内袋", "红章放行单"]) {
      expect(capturedPrompts["architect:init"]).not.toContain(leakedTerm);
      expect(capturedPrompts["critic:ch-2"]).not.toContain(leakedTerm);
    }
    expect(capturedPrompts["critic:ch-2"]).toContain("强爽点快节奏");
    expect(capturedPrompts["lineEditor:ch-2"]).toContain("强爽点快节奏");

    // 2. Critic received Chapter 1's actual tail for seam continuity inspection!
    expect(capturedPrompts["critic:ch-2"]).toContain("尼龙捆扎带");

    // 3. broken_opening_seam / low clarity forced Writer revision with engagementIssues injected
    expect(ch2CriticCalls).toBe(2);
    expect(capturedPrompts["writer:revise:ch-2"]).toContain("broken_opening_seam");

    // 4. Surviving minor engagementIssue routed into LineEditor surgical list
    expect(capturedPrompts["lineEditor:ch-2"]).toContain("清晰度与爽感/sensory_bloat");

    // 5. Critic calibration & surgical polish applied cleanly
    expect(draftStageRes.criticReview.clarityScore).toBe(93);
    expect(draftStageRes.criticReview.engagementScore).toBe(96);
    expect(draftStageRes.criticReview.modelScores?.clarityScore).toBe(88);
    expect(polishStageRes.lineEditorDecision).toBe("applied");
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

    // Run Chapters 1..3 (completing Volume 1) via unified pick workflow
    for (let ch = 1; ch <= 3; ch++) {
      await commitChapterViaPick(orchestrator, repo, ch);
    }

    // 2. 2-char Chinese FTS5 recall ("林霜", "耳麦", "雨棚" appear ONLY in chapter bodies, NOT in summaries!)
    const twoCharHits = await repo.searchHistory(["雨棚"], 3, 5);
    expect(twoCharHits.some((h) => h.chapterNumber === 3)).toBe(true);
    const nameHits = await repo.searchHistory(["林霜"], 3, 5);
    expect(nameHits.length).toBeGreaterThanOrEqual(1);

    // 3. Pre-create vol-02.json BEFORE entering Volume 2, then start Ch 4 -> ensureVolumeOutline(2) MUST still summarize Vol 1!
    await repo.writeVolumeOutline({
      volumeNumber: 2,
      title: "第二卷·医院暗线",
      mainConflict: "顺着处方笺追查仁济医院内鬼",
      milestones: [],
      chapterSketches: [],
    });
    await orchestrator.runChapters({ chapters: 1, directorNote: "本章重点写药房窗口细节" });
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
    await repo.writeChapterText(4, "第四章", "第四章正文。");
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
    const [deletedCh4] = await repo.listDeletedChapters();
    expect(deletedCh4?.fromChapter).toBe(4);
    await repo.restoreDeletedChapters(deletedCh4!.id);
    expect((await repo.readMediaManifest()).chapterImages["4"]?.file).toBe("ch-004.png");
    expect(await repo.readAssetFile("ch-004.png")).not.toBeNull();
    expect((await repo.readDirectorNotes())[0]?.status).toBe("consumed");
    await repo.rollbackToChapter(3);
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
    await repo.writeTempFile(
      2,
      "candidate-1.json",
      JSON.stringify({ index: 1, angle: 0, body: ch2Body, words: 1200, notes: [] }),
    );
    await repo.writeTempFile(2, "pick.json", JSON.stringify({ index: 1, by: "user" }));
    await repo.writeTempFile(
      2,
      "facts.json",
      JSON.stringify({
        draftIndex: 1,
        body: ch2Body,
        conflicts: [],
        kept: [],
        repairs: 0,
        warnings: [],
        confirmed: true,
        diff: {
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
        },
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
