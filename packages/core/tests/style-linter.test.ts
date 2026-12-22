import { describe, expect, it } from "vitest";
import {
  StyleConfigSchema,
  buildDynamicRollingBanlist,
  extractEntityWhitelist,
  lintChapter,
  splitParagraphs,
} from "../src/index.js";

function makeCleanLivelyParagraphs(): string {
  // ~2300+ Chinese chars of varied, vivid, non-repetitive prose with natural dialogue
  const blocks = [
    "码头夜雾贴着水面漫上来，铁皮棚屋顶的锈钉滴着冷露。陈砚把帆布包往肩上一甩，抬脚踹开半掩的木门。屋里煤油灯芯跳了跳，柜台后那老头连眼皮都没抬，自顾自擦着一只缺口茶碗。",
    "“十点过一刻了，”老头拿抹布指了指墙上停摆的挂钟，“要货明天赶早，今儿闭市。”",
    "“不是来买货的。”陈砚从口袋摸出半截沾油的黄铜钥匙，啪地拍在柜台油布上，“昨天傍晚六点，穿灰呢大衣的人是不是来过这儿？”",
    "抹布停在碗沿。老头终于眯眼瞧过来，浑浊眼珠先落在钥匙缺口上，又慢吞吞移到陈砚沾着湿泥的裤脚。“穿灰大衣的多了去了。这片港区的船工、账房、跑腿的，十个里头六个穿灰。小伙子，你拿块破铜片想套话，找错地方了。”",
    "陈砚没急着接茬，顺手拉过条凳坐下，从桌面粗瓷壶里给自己倒了半杯凉茶。茶水发涩，带着陈年铁锈味。他啜了一口，把杯子往柜台边推回去两寸：“三号泊位昨晚少了一箱精密轴承，巡防队的汽艇半小时前刚封了北口。你柜台底下那只绿色铁皮箱，油漆味还没散干净呢。”",
    "棚外恰好响起一阵低沉的柴油机轰鸣，船灯扫过糊着旧报纸的玻璃窗，把屋里两道影子拉得忽长忽短。老头把茶碗扣回木架，喉结滚了滚，伸手拔掉柜台下的插销：“行吧，算你鼻子灵。可话先说死，东西只是寄存，姓周的没交代能给谁。”",
    "“周先生现在在仁济医院三楼，肋骨断了两根，自己说不了话。”陈砚起身绕过柜台，指节敲了敲铁皮箱锁扣，“这半截钥匙是他塞进急救车护士口袋里的。你要是不信，现在可以打医院总机问问，挂急诊外科。”",
    "老头哼了一声，弯腰把箱子拖出来。铁皮摩擦水泥地发出刺耳的刮擦声，箱体左侧果然印着模糊的船运编码。他摸出串发黑的钥匙试了两次才拧开挂锁，掀盖时顺带往门口瞥了一眼：“趁着巡逻车还没绕到南巷，拿完赶紧走。别把麻烦引到我这破棚子里。”",
    "箱里没有轴承，只整齐码着三本牛皮纸封面的手抄账册，最上面压着一张泛黄的合照。陈砚拿起照片借着灯光细看，背面用铅笔写着一串六位数字和半个模糊印章。他把账册塞进帆布包，拉链拉到一半忽然停住：“昨天送箱子来的人，左手虎口是不是有道旧烫疤？”",
    "“哪能看得那么仔细，天都黑透了。”老头重新点起烟袋锅，火柴划了三根才着，青烟呛得他咳了两声，“不过他付寄存费时用的左手，袖口卷得高，腕子上戴着块表盘裂了缝的老上海表。对了，临走前还问了句南码头渡轮几点停航。”",
    "陈砚记下细节，顺手把两张皱巴巴的纸币压在茶碗底下：“多谢。今晚巡防队要是过来盘查，你就说从来没见过这箱子。”",
    "推门走入夜雾，咸腥海风迎面灌进衣领。巷口路灯坏了一盏，远处高架桥上偶有夜班货车碾过接缝，发出闷雷似的回响。陈砚沿着砖墙阴影快步拐进窄巷，刚走过转角，身后铁皮棚那边却传出一声清脆的玻璃碎裂声，紧接着是重物倒地的闷响。",
    "他猛地贴住潮湿砖墙，手探进风衣内袋握住手电筒。巷子尽头亮起两道雪白车灯，一辆没有挂牌照的面包车正压低引擎声缓缓滑进窄道，车轮碾过积水潭，水花四溅。车窗降下一半，伸出一截沾着雨珠的黑色雨伞尖，直直朝棚屋门口点了一下。",
    "“人刚走，追南巷。”车厢里传出沙哑男声，带着浓重北方口音，“箱子必须留下来，别在港区闹出动静。”",
    "两名穿深蓝雨衣的汉子推门下车，脚步踩在碎石上又急又沉。陈砚没回头看棚屋，转身钻进左侧堆满废渔网的狭窄夹道。尼龙绳挂住袖扣，他用力一扯，布料撕开小口。前方十米就是货运铁路的铁丝网缺口，一列满载集装箱的慢车正鸣着长笛缓缓驶过弯道。",
    "身后手电光柱扫过渔网堆，脚步声已经逼近到不足二十步。陈砚压低身子加速冲刺，脚底踩滑在青苔上差点栽倒，左手撑住生锈油桶借力跃起，钻过铁丝网缺口，顺势抓住慢车末节平板车的铁梯栏杆。",
    "冷铁硌得掌心发疼，车厢随着铁轨接缝剧烈晃动。两名雨衣汉子追到铁丝网前，隔着滚动车轮举起手电乱晃，最终只能停步骂了一句，转身朝面包车方向折返。列车提速驶出港区灯火范围，陈砚翻上平板车背靠集装箱坐稳，抖开帆布包借着手机微光翻开第一本账册。",
    "扉页没有单位名称，只用红墨水工整抄着十几个港口仓库编号，其中三号泊位旁边画着个刺眼的叉，下面一行小字写着日期——正是明天凌晨三点。手机恰好在此时震动起来，屏幕跳出一条陌生号码发来的短信，只有六个字：别回仁济医院。",
  ];
  return blocks.join("\n\n");
}

describe("Bidirectional StyleLinter & Rolling Banlist", () => {
  const defaultStyle = StyleConfigSchema.parse({
    targetWords: { min: 1200, ideal: 1800, max: 3000 },
  });

  it("rates vivid, natural, non-repetitive prose as CLEAN", () => {
    const body = makeCleanLivelyParagraphs();
    const report = lintChapter({
      body,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
    });

    expect(report.verdict).toBe("CLEAN");
    expect(report.score).toBeGreaterThanOrEqual(88);
    expect(report.metrics.tier1Count).toBe(0);
    expect(report.metrics.telegraphicRuns).toBe(0);
    expect(report.metrics.lectureDialogueCount).toBe(0);
  });

  it("separates narration vs dialogue: dialogue catchphrases and whitelisted names are NOT flagged as narration repetition", () => {
    const base = makeCleanLivelyParagraphs();
    const withDialogue =
      base +
      "\n\n“空气仿佛凝固？别扯淡了，陈砚，你少跟我整这套。”老王把烟蒂按进烟灰缸，“老子说白了，陈砚，你小子就是嘴硬。陈砚，陈砚，听见没有？”";

    const report = lintChapter({
      body: withDialogue,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "老王", "三号泊位", "仁济医院"],
      rollingBanlist: ["别扯淡了"],
    });

    // "空气仿佛凝固" and "别扯淡了" are inside quotes -> narration scanner must ignore them
    expect(report.metrics.tier1Count).toBe(0);
    expect(report.metrics.rollingBanHits).toBe(0);
    expect(report.issues.some((i) => i.code === "intra_ngram_repeat")).toBe(false);
  });

  it("masks whitelisted entity names before N-gram slicing so partial name tails never false-trigger", () => {
    const body =
      makeCleanLivelyParagraphs() +
      "\n\n陈砚把手机揣回裤兜，陈砚把手机屏幕按灭，陈砚把手机贴近耳侧，陈砚把手机翻了个面。";
    const report = lintChapter({
      body,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
    });
    expect(report.issues.some((i) => i.snippet.includes("砚把手机"))).toBe(false);
  });

  it("deduplicates rolling_ban_hit per phrase and caps penalty so LineEditor fixes it instead of discarding draft", () => {
    const body =
      makeCleanLivelyParagraphs() +
      "\n\n他在副驾驶座坐了一会儿，把包放在副驾驶座，回头看了一眼后视镜里，又看了一眼挡风玻璃，再扫了一眼表盘。";
    const report = lintChapter({
      body,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
      rollingBanlist: ["在副驾驶座", "看了一眼", "后视镜里", "挡风玻璃", "扫了一眼"],
    });
    const rollingIssues = report.issues.filter((i) => i.code === "rolling_ban_hit");
    // 5 unique phrases even though "在副驾驶座" and "看了一眼" appeared twice each
    expect(rollingIssues).toHaveLength(5);
    // Capped at -18 penalty -> stays NEEDS_POLISH (score 82), NOT HARD_FAIL!
    expect(report.verdict).toBe("NEEDS_POLISH");
    expect(report.score).toBe(82);
  });

  it("catches Tier 1 clichés, intra-chapter narration repeats, exposition wall, and cliché endings", () => {
    const bloated = [
      "屋里空气仿佛凝固了，陈砚嘴角勾起一抹不易察觉的弧度，瞳孔骤缩。",
      "冷风吹过破败走廊，冷风吹过破败走廊，他脚步不停，冷风吹过破败走廊，冷风吹过破败走廊。",
      "这意味着整个计划从一开始就存在致命缺陷，换句话说，对手早已预判了他的每一步行动。归根结底，这场博弈拼的不是体力而是筹码，更重要的是他手里没有任何退路。不仅如此，他心里很清楚背后的势力错综复杂，要知道每走错一步都会万劫不复，说到底所有线索都指向同一个暗处操盘手，由此可见局势已经到了刻不容缓的地步，显而易见他必须立刻做出决断，事实证明妥协只会带来更惨痛的代价，他深知自己别无选择，他明白前方危机四伏却也只能硬着头皮走下去，不可否认这是一场豪赌，从某种意义上说他已经把所有底牌都压上了桌面，无论明天黎明之前会发生什么变故，他都必须亲自去把那份失踪已久的证据原件彻底追查清楚。",
      "窗外乌云压顶，他知道，这只是一个开始，一场更大的风暴正在酝酿，命运的齿轮悄然开始转动。",
    ].join("\n\n");

    const report = lintChapter({
      body: bloated,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚"],
    });

    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has("tier1_cliche")).toBe(true);
    expect(codes.has("intra_ngram_repeat")).toBe(true);
    expect(codes.has("exposition_wall")).toBe(true);
    expect(codes.has("telling_density_high")).toBe(true);
    expect(codes.has("cliche_ending_wrap")).toBe(true);
    expect(report.verdict).toBe("HARD_FAIL");
  });

  it("catches cross-chapter echo sentences via 4-gram Jaccard similarity", () => {
    const prevChapter =
      "港口深处的探照灯在潮湿海雾里缓慢旋转，把堆场铁皮屋顶照得发白。远方货轮拉响低沉汽笛，惊起码头铁架上栖息的海鸥。";
    const currentChapter =
      makeCleanLivelyParagraphs() +
      "\n\n港口深处的探照灯在潮湿海雾里缓慢旋转，将堆场铁皮屋顶照得发白。";

    const report = lintChapter({
      body: currentChapter,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
      recentChapters: [{ chapterNumber: 1, body: prevChapter }],
    });

    expect(report.metrics.crossChapterEchoCount).toBeGreaterThanOrEqual(1);
    expect(report.issues.some((i) => i.code === "cross_chapter_echo")).toBe(true);
  });

  it("catches anti-dryness problems: telegraphic choppy prose AND lecture/report dialogue", () => {
    const telegraphic = [
      "他推开门。他走进屋。他打开灯。他走到桌前。他拿起信封。他撕开封口。他抽出信纸。他看完内容。他皱起眉头。他转身出门。",
      "“首先我来向你汇报目前掌握的全部情报分析结果，第一点是仓库监控系统在昨晚十点零五分出现异常断线，其次是保安的值班记录被人用同款圆珠笔涂改过三处时间节点，换句话说内部一定存在接应人员帮忙消除了进出登记，这意味着我们之前锁定的外围嫌疑人只是用来吸引注意力的幌子，归根结底真正的货车是在凌晨一点半从南侧备用通道驶离港区的，此外我还比对了最近三个月港区所有冷链货车的进出磅单，发现其中有七次异常空载放行记录全都集中在同一个调度员班次里，综上所述因此我认为我们必须立刻调整侦查方向并封锁南侧出入口。”",
    ].join("\n\n");

    const report = lintChapter({
      body: telegraphic,
      styleConfig: defaultStyle,
      beatCount: 4,
    });

    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has("telegraphic_prose")).toBe(true);
    expect(codes.has("lecture_dialogue")).toBe(true);
    expect(codes.has("dry_summary_pacing")).toBe(true);
  });

  it("extracts dynamic rolling banlist strictly from narration across recent chapters", () => {
    const ch1 =
      "雨水敲打着斑驳窗棂。他盯着黑漆漆的巷口，指节攥得发白。“别动，铁皮箱归我。”雨水敲打着斑驳窗棂。";
    const ch2 =
      "雨水敲打着斑驳窗棂，老周没说话。“别动，铁皮箱归我。别动，铁皮箱归我。”林默推门进屋，雨水敲打着斑驳窗棂。";

    const banned = buildDynamicRollingBanlist([ch1, ch2], ["老周", "林默"], 10);
    expect(banned.some((p) => p.includes("雨水敲打") || p.includes("斑驳窗棂"))).toBe(true);
    // Quoted dialogue phrase must NOT be banned
    expect(banned.some((p) => p.includes("铁皮箱归我"))).toBe(false);
  });

  it("catches deadpan micro-action tic overuse and cross-chapter ending motif repeats", () => {
    const withTics =
      makeCleanLivelyParagraphs() +
      "\n\n他停了一下，看了一眼表盘，没接话。他又停了一下，扫了一眼门口，把手机折好塞进内袋。走廊里他停了一下，没说话，低头把手机按亮看了一眼。";
    const ticReport = lintChapter({
      body: withTics,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
    });
    expect(ticReport.metrics.microTicCount).toBeGreaterThan(5);
    expect(ticReport.issues.some((i) => i.code === "micro_tic_over_budget")).toBe(true);

    // Reproduces Fog Harbor ch.16 vs ch.18 verbatim ending motif echo
    const ch16Tail =
      "陈砚站在站台上把纸折好，夹回文件夹。文件夹脊背上“2019年卷”的标签翘起一个角，他用指甲按平，没按牢，又翘起来。";
    const ch18Body =
      makeCleanLivelyParagraphs() +
      "\n\n风从路口灌过来，文件夹脊背上贴的标签角又翘了。他伸手按平，没按牢，标签角弹回来，一翘一翘的。";
    const endReport = lintChapter({
      body: ch18Body,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
      recentChapterEndings: [{ chapterNumber: 16, tail: ch16Tail }],
    });
    expect(endReport.metrics.endingMotifEchoCount).toBe(1);
    expect(endReport.issues.some((i) => i.code === "ending_motif_repeat")).toBe(true);
  });

  it("auto-protects core plot documents and domain terms from rollingBanlist false positives", () => {
    const wl = extractEntityWhitelist(
      [
        {
          id: "char_chenyan",
          name: "陈砚",
          gender: "male",
          aliases: [],
          role: "protagonist",
          status: "alive",
          location: "雾港",
          personalityCore: "冷静",
          speechStyle: "短句",
          voiceSamples: ["看单子。"],
          currentGoal: "查账",
          inventory: [
            "红章放行单复印件（章号前六位与恒汐理赔案号一致，章沿有缺口）",
            "韩沐签发的《调取证据通知书》第一联（复写纸蓝印）",
          ],
          knownFacts: [],
          relationships: {},
          lastAppearedChapter: 10,
        },
      ],
      [],
      {
        bookOutline: {
          premise: "查暗账",
          theme: "底线",
          protagonistArc: "成长",
          endingAnchor: "提交《三账对照公估报告》，赔付结论栏写“不予赔付”。",
          volumes: [
            {
              volumeNumber: 1,
              title: "卷一",
              chapterRange: [1, 15],
              goal: "查案",
              climax: "对质",
              keyTurningPoint: "反转",
            },
          ],
        },
        foreshadowing: [
          {
            id: "fs_001",
            plantedChapter: 1,
            summary: "红章放行单章沿缺口与押品清单对码",
            clues: ["出库预排异常"],
            status: "open",
          },
        ],
      },
    );

    expect(wl).toContain("红章放行单");
    expect(wl).toContain("调取证据通知书");
    expect(wl).toContain("不予赔付");
    expect(wl).toContain("赔付结论");
  });

  it("catches deadpan silence avoidance tics (没吭声/没答/停了一拍/沉默了几秒) in narration", () => {
    const deadpan =
      makeCleanLivelyParagraphs() +
      "\n\n沈迟没吭声，停了一拍，又沉默了几秒，还是没答。对方问第二遍，他又顿了一拍，依然没吭声，最后只是没答。";
    const report = lintChapter({
      body: deadpan,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "沈迟", "三号泊位", "仁济医院"],
    });
    expect(report.metrics.microTicCount).toBeGreaterThan(6);
    expect(report.issues.some((i) => i.code === "micro_tic_over_budget")).toBe(true);
  });

  it("splits Western compound character names on middle-dots (e.g. 塞德里克·灰盾) into whitelist parts", () => {
    const wl = extractEntityWhitelist([
      {
        id: "char_sedric",
        name: "塞德里克·灰盾",
        gender: "male",
        aliases: ["灰盾"],
        role: "protagonist",
        status: "alive",
        location: "灰港·旧渠",
        personalityCore: "冷静",
        speechStyle: "短句",
        voiceSamples: ["我认账。"],
        currentGoal: "救妹妹",
        inventory: [],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 1,
      },
    ]);
    expect(wl).toContain("塞德里克·灰盾");
    expect(wl).toContain("塞德里克");
    expect(wl).toContain("灰盾");
    expect(wl).toContain("灰港");
    expect(wl).toContain("旧渠");

    const body =
      makeCleanLivelyParagraphs() +
      "\n\n塞德里克推开木门，塞德里克拔出旧剑，塞德里克盯住铁钩，塞德里克走上鱼市秤台，塞德里克举起右手。";
    const report = lintChapter({
      body,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: [...wl, "陈砚", "三号泊位", "仁济医院"],
    });
    expect(report.issues.some((i) => i.snippet.includes("塞德里克"))).toBe(false);
    expect(report.issues.some((i) => i.snippet.includes("德里克"))).toBe(false);
  });

  it("enforces tier1HardBanLimit > 0, preserves nested quotes inside dialogue, and strips H1-H6 headings", () => {
    expect(splitParagraphs("## 第1章 雾港\n\n### 节一\n\n正文第一段。")).toEqual([
      "正文第一段。",
    ]);

    const strictStyle = StyleConfigSchema.parse({
      targetWords: { min: 1200, ideal: 1800, max: 3000 },
      antiRepetition: { tier1HardBanLimit: 1 },
    });

    // Nested quotes inside dialogue must NOT leak into narration tier1 scanner
    const nestedDialogueBody =
      makeCleanLivelyParagraphs() +
      "\n\n“老王刚才还跟我说“空气仿佛凝固，嘴角勾起一抹不易察觉的弧度”，听得我直犯困。”陈砚把杯子推开。";
    const nestedReport = lintChapter({
      body: nestedDialogueBody,
      styleConfig: strictStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "老王", "三号泊位", "仁济医院"],
    });
    expect(nestedReport.metrics.tier1Count).toBe(0);
    expect(nestedReport.verdict).toBe("CLEAN");

    // 2 Tier-1 clichés in narration exceed tier1HardBanLimit = 1 -> escalates to HARD_FAIL
    const narrationTier1Body =
      makeCleanLivelyParagraphs() +
      "\n\n屋里空气仿佛凝固，他嘴角勾起一抹不易察觉的弧度。";
    const hardBanReport = lintChapter({
      body: narrationTier1Body,
      styleConfig: strictStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
    });
    expect(hardBanReport.metrics.tier1Count).toBeGreaterThanOrEqual(2);
    expect(
      hardBanReport.issues.some((i) => i.code === "tier1_cliche" && i.severity === "hard"),
    ).toBe(true);
    expect(hardBanReport.verdict).toBe("HARD_FAIL");
  });

  it("isolates StyleLinter rules by narrativeMode: high_payoff flags sensory_wall and allows direct stakes accounting, while literary_suspense preserves pure narration and enforces strict anti-telling", () => {
    const pureEnvAndStakesProse = [
      "灰蒙蒙的雾气沿着潮湿的青石路面一点点漫过排水铁栅，屋檐残破的瓦片缝隙里不断滴下混着煤烟气息的冷水，把巷口废弃木桶边缘浸出一圈深浅不一的暗痕。远处钟楼顶端的铜铃在北风里偶尔轻颤，细微的金属余响被层层叠叠的砖墙吞没，连路边灯笼纸罩里透出的昏黄光晕都显得格外凝滞而阴冷。",
      "墙角散落着昨夜铁马车碾碎的炉渣与生锈钉帽，积水潭表面浮着一层薄薄的灰白油膜，每当巷尾穿堂风掠过，水面便漾开几道极细的波纹，倒映出上方横错交织的铁索与晾衣竹竿。石阶第三级有一道寸许深的旧凿痕，边缘早已被经年累月的靴底磨得发亮，缝隙间嵌满了洗不净的暗黑泥垢。",
      "他贴着冰凉渗水的砖缝缓步向前挪动，左手按在腰侧磨得发乌的铜柄短刃上。他心里很清楚这一趟暗仓交易背后藏着两拨人的试探，这意味着只要对方敢在秤码上动手脚，他就能顺势拿住管事私吞税银的把柄；更重要的是东街巡逻队半个时辰内绝不会绕回这条死胡同。",
      "窖口上方悬挂的铁皮风灯随着气流左右摇摆，把断墙投下的锯齿状黑影一遍遍拉长又缩短。说到底今晚谁先沉不住气亮出底牌谁就输了一半，事实上他明白只要守住暗河闸口那把备用铁锁，接下来三天的主动权都会稳稳落回自己掌心，要知道城里已经没人能替对方补上这笔亏空。",
      "“账本带来了就搁在石台上，”阴影里终于传出沙哑的嗓音，“别在巷口耗着。”",
    ].join("\n\n");

    const highPayoffStyle = StyleConfigSchema.parse({
      narrativeMode: "high_payoff",
      targetWords: { min: 800, ideal: 1000, max: 1600 },
      antiDryness: { minWordsPerBeat: 180 },
    });

    const literaryStyle = StyleConfigSchema.parse({
      narrativeMode: "literary_suspense",
      targetWords: { min: 800, ideal: 1000, max: 1600 },
      antiDryness: { minWordsPerBeat: 180 },
    });

    const shuangwenReport = lintChapter({
      body: pureEnvAndStakesProse,
      styleConfig: highPayoffStyle,
      beatCount: 2,
    });
    // 4 consecutive dialogue-free paragraphs (>520 chars) trigger sensory_wall in high_payoff
    expect(shuangwenReport.metrics.sensoryWallCount).toBe(1);
    expect(shuangwenReport.issues.some((i) => i.code === "sensory_wall")).toBe(true);
    // Crisp protagonist stakes accounting ("他心里很清楚/这意味着/更重要的是/说到底/他明白") is exempted in high_payoff!
    expect(shuangwenReport.issues.some((i) => i.code === "telling_density_high")).toBe(false);

    const literaryReport = lintChapter({
      body: pureEnvAndStakesProse,
      styleConfig: literaryStyle,
      beatCount: 2,
    });
    // In literary_suspense, pure narration atmospheric runs are NEVER flagged as sensory_wall
    expect(literaryReport.metrics.sensoryWallCount).toBe(0);
    expect(literaryReport.issues.some((i) => i.code === "sensory_wall")).toBe(false);
    // Conversely, literary_suspense strictly flags direct telling / mental accounting connectors
    expect(literaryReport.issues.some((i) => i.code === "telling_density_high")).toBe(true);
  });

  it("relaxes engaging_plot pure narration run threshold for epic narration and drops urban-specific micro-tics", () => {
    const epicNarration = Array.from({ length: 8 }, (_, idx) =>
      `第${idx + 1}段远征队沿着霜雪覆盖的山脊缓步前行，寒风卷起旗帜边角，马蹄踏碎薄冰在空谷中回荡出清脆声响。`,
    ).join("\n\n");

    const engagingStyle = StyleConfigSchema.parse({
      narrativeMode: "engaging_plot",
      targetWords: { min: 800, ideal: 1000, max: 1600 },
      antiDryness: { minWordsPerBeat: 180 },
    });

    const engagingReport = lintChapter({
      body: epicNarration,
      styleConfig: engagingStyle,
      beatCount: 2,
    });
    // 8 consecutive dialogue-free epic paragraphs (< 10 paras / < 1200 chars) should NOT trigger sensory_wall
    expect(engagingReport.metrics.sensoryWallCount).toBe(0);
    expect(engagingReport.issues.some((i) => i.code === "sensory_wall")).toBe(false);

    // Modern-urban everyday actions ("把手机", "掏出手机", "塞进内袋") should NOT add any micro-tics
    const baselineReport = lintChapter({
      body: makeCleanLivelyParagraphs(),
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
    });
    const modernEveryday =
      makeCleanLivelyParagraphs() +
      "\n\n林川掏出手机回了一条工作消息，把手机放回桌面，又把会议纪要折好塞进内袋，转身推门进了电梯。";
    const modernReport = lintChapter({
      body: modernEveryday,
      styleConfig: defaultStyle,
      beatCount: 3,
      whitelistEntities: ["陈砚", "三号泊位", "仁济医院"],
    });
    expect(modernReport.metrics.microTicCount).toBe(baselineReport.metrics.microTicCount);
    expect(modernReport.issues.some((i) => i.code === "micro_tic_over_budget")).toBe(false);
  });
});
