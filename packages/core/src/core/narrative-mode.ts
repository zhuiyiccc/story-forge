import type { NarrativeMode } from "../schemas/index.js";

export interface NarrativeModeLinterProfile {
  /** Scales styleConfig.antiRepetition.maxTellingPer1kChars */
  tellingDensityMultiplier: number;
  /** Scales styleConfig.antiRepetition.maxExpositionWallChars */
  expositionWallMultiplier: number;
  /** Scales styleConfig.antiDryness.minWordsPerBeat */
  minWordsPerBeatMultiplier: number;
  /**
   * Phrases in TELLING_CONNECTORS that represent crisp protagonist stakes calculation
   * and are exempted when allowDirectStakesAccounting is true.
   */
  allowDirectStakesAccounting: boolean;
  /**
   * Consecutive dialogue-free pure-narration paragraphs/words threshold before emitting `sensory_wall`.
   * Set maxPureNarrationRunParagraphs = 0 to disable completely (e.g. in literary_suspense).
   */
  maxPureNarrationRunParagraphs: number;
  maxPureNarrationRunWords: number;
}

export interface NarrativeModePreset {
  id: NarrativeMode;
  badgeLabel: string;
  label: string;
  shortDesc: string;
  payoffMaxGapChapters: number;
  linter: NarrativeModeLinterProfile;
}

export type NarrativeModeRoleTarget =
  | "proposal"
  | "architect"
  | "style_guide_reshape"
  | "outliner"
  | "writer"
  | "critic"
  | "lineEditor";

export const DIRECT_STAKES_ACCOUNTING_CONNECTORS: ReadonlySet<string> = new Set([
  "他心里很清楚",
  "她心里很清楚",
  "他心里清楚",
  "她心里清楚",
  "他明白",
  "她明白",
  "他深知",
  "她深知",
  "更重要的是",
  "说到底",
  "要知道",
  "事实上",
  "这意味着",
]);

export const NARRATIVE_MODE_PRESETS: Record<NarrativeMode, NarrativeModePreset> = {
  high_payoff: {
    id: "high_payoff",
    badgeLabel: "网文爽文 · 强爽点快节奏",
    label: "网文爽文 · 强爽点快节奏（起点/番茄爽文风）",
    shortDesc:
      "强主控代入、冲突与利害权衡直给、极简功能化环境、反派干脆清算与明确实力/筹码收获兑现，拒绝憋屈与谜语人",
    payoffMaxGapChapters: 1,
    linter: {
      tellingDensityMultiplier: 2.4,
      expositionWallMultiplier: 1.4,
      minWordsPerBeatMultiplier: 0.75,
      allowDirectStakesAccounting: true,
      maxPureNarrationRunParagraphs: 4,
      maxPureNarrationRunWords: 440,
    },
  },
  engaging_plot: {
    id: "engaging_plot",
    badgeLabel: "精品剧情 · 强剧情高追读",
    label: "精品剧情 · 强剧情高追读（推荐）",
    shortDesc:
      "因果明朗好读、兼顾故事厚度与阶段破局爽感、环境服务动作不堆砌，每 2 章内必有主动反制与实质收获",
    payoffMaxGapChapters: 2,
    linter: {
      tellingDensityMultiplier: 1.0,
      expositionWallMultiplier: 1.0,
      minWordsPerBeatMultiplier: 1.0,
      allowDirectStakesAccounting: false,
      maxPureNarrationRunParagraphs: 6,
      maxPureNarrationRunWords: 800,
    },
  },
  literary_suspense: {
    id: "literary_suspense",
    badgeLabel: "悬疑质感 · 克制悬疑质感",
    label: "悬疑质感 · 克制悬疑质感（冷峻留白风）",
    shortDesc:
      "保留冷峻空间质感、器物感官锚点与人物潜台词机锋，慢热蓄压、草蛇灰线阶梯式揭秘，兼顾因果清晰",
    payoffMaxGapChapters: 3,
    linter: {
      tellingDensityMultiplier: 0.9,
      expositionWallMultiplier: 0.95,
      minWordsPerBeatMultiplier: 1.05,
      allowDirectStakesAccounting: false,
      maxPureNarrationRunParagraphs: 0,
      maxPureNarrationRunWords: 0,
    },
  },
};

export function getNarrativeModePreset(mode?: NarrativeMode): NarrativeModePreset {
  return NARRATIVE_MODE_PRESETS[mode ?? "engaging_plot"];
}

export function getNarrativeModeLinterProfile(mode?: NarrativeMode): NarrativeModeLinterProfile {
  return getNarrativeModePreset(mode).linter;
}

/**
 * Shared system-level mode directive placed in static prefix across Outliner / Writer / Critic / LineEditor.
 * Explicitly asserts runtime priority over stale tonal rules in an existing book's style-guide.md when a user
 * switches modes mid-book.
 */
export function formatNarrativeModeSystemDirective(mode?: NarrativeMode): string {
  const resolved = mode ?? "engaging_plot";

  if (resolved === "high_payoff") {
    return [
      "【当前激活创作模式：网文爽文 · 强爽点快节奏（high_payoff｜最高优先级实时覆盖：若上方旧版 Style Guide 含静态景物堆砌、过度克制留白或弱化主角在场感的要求，一律以本模式准则为准）】",
      "- 强主控锚点与具象看局：牢牢锁定主角的主动布局与实力/势力扩张主线；即使涉及幕后操盘或多阵营群像，也必须直接观测具体的真人真现场、直白交代因果与力量权柄跃升（严禁用“光点、细线、岔线变实线”等抽象棋盘黑话代叙，也严禁把“收益反馈”机械字面化成每章结尾翻账本报流水账！）。",
      "- 来龙去脉透明直给（真伏笔 ≠ 谜语人）：眼前冲突的起因（谁跟谁有什么旧怨、争什么利益、物证或威胁从何而来）与双方赌注必须 100% 白话讲透，绝不拿后台未公开设定当半截暗号甩出来；单章聚焦 1 个主现场一气呵成，伏笔只留远期大悬念钩子。",
      "- 极简功能化环境：环境与器物描写点到即止（单处不超过 1–2 句，仅写直接服务于出手、威压或破局的细节），严禁连续堆砌天气、泥水、尘灰等静态背景凑字数。",
      "- 真爽点高频闭环与手段变奏：每 1–2 章交付真正的正面压制、超凡破局、设局反杀或异象威慑（配齐对手失态/旁观震撼反差 + 明确实力/权柄/筹码收获）；严禁连续多章陷入口头对账或抠程序字眼扯皮，严禁留已击败的跳梁反派反复跳脸。",
    ].join("\n");
  }

  if (resolved === "literary_suspense") {
    return [
      "【当前激活创作模式：悬疑质感 · 克制悬疑质感（literary_suspense｜最高优先级实时覆盖：若上方旧版 Style Guide 与本模式冲突，以本模式冷峻留白准则为准）】",
      "- 质感与留白优先：保留细腻的空间光影、器物触感细节与人物潜台词机锋，用具象动作与现场物证承载暗流，不直白说破情绪与底牌。",
      "- 蓄压有度与因果清晰：允许更沉稳的悬念铺陈与多线草蛇灰线拉扯，但当下场景目标与时空因果仍须清楚可辨，每 2–3 章交付实质线索突破或拆招反制。",
      "- 阶梯式揭秘：深层规则、幕后黑手与隐藏代价通过事件余波与侧面细节逐层显影，严禁直白说明书式宣讲。",
    ].join("\n");
  }

  return [
    "【当前激活创作模式：精品剧情 · 强剧情高追读（engaging_plot｜最高优先级实时覆盖：若上方旧版 Style Guide 与本模式冲突，以本模式均衡高追读准则为准）】",
    "- 清晰好读与质感平衡：当下目标、阻力与输赢利害明朗直给，拒绝晦涩谜语对白；环境细节精炼服务于动作与戏剧张力，不堆砌停滞剧情的静态散文。",
    "- 稳健爽感循环：蓄压与破局节奏分明，每 2 章内至少安排一次主角主动反制、破局立威或实质收获落袋，避免连续多章被动受压。",
    "- 悬念自然递进：核心主线透明好追，人物关系与深层秘密随正面冲突自然展开。",
  ].join("\n");
}

/**
 * Stage-specific behavioral rules so Proposal, Architect, Outliner, Writer, Critic, and LineEditor
 * genuinely switch craft criteria per mode instead of sharing a single literary bias.
 */
export function formatNarrativeModeRoleDirective(
  mode: NarrativeMode | undefined,
  role: NarrativeModeRoleTarget,
): string {
  const resolved = mode ?? "engaging_plot";

  switch (role) {
    case "proposal": {
      if (resolved === "high_payoff") {
        return [
          "【目标受众模式：网文爽文（起点/番茄商业爽文风）】",
          "- 提案必须突出清晰的爽感正反馈机制（金手指/晋升途径/幕后收割/势力碾压闭环）、极强的主角主控代入感，以及黄金三章密集的反杀立威与收获到账看点。",
          "- 严禁设计成慢热憋屈、主角长期隐身旁观或门槛过高的晦涩悬疑方案。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【目标受众模式：悬疑质感（冷峻留白风）】",
          "- 提案重在独特的世界氛围肌理、层层剥笋的悬念钩子与多方人性暗流博弈，前三章通过异常事件与高张力对峙立住悬疑引力。",
        ].join("\n");
      }
      return [
        "【目标受众模式：精品剧情（均衡高追读网文风）】",
        "- 提案兼顾鲜明商业卖点、清晰主线矛盾与立体人物碰撞，黄金三章迅速切入危机并给出首次主动破局回报。",
      ].join("\n");
    }

    case "architect": {
      if (resolved === "high_payoff") {
        return [
          "【架构师模式铁律：网文爽文（high_payoff）】",
          "1. **主角主控感与高维爽感引擎**：黄金三章必须确立主角对核心机缘/布局的主导权；若为幕后流/造神流/群像流，**严禁在 styleGuideMarkdown 中禁止主角出场或禁止呈现实力跃升**，同时**严禁把“收益正反馈”机械字面化成让主角每章结尾翻账本记账或把主线写成村口查账扯皮**！应当紧扣题材最燃的核心爽点（如超凡神威碾压、跨阵营落子迪化震慑、序列晋升反哺、生死猎杀破局），并禁用『光点、细线、岔线』等抽象符号代叙。",
          "2. **主线因果聚焦、拒绝乱铺碎线**：第一卷前几章必须围绕**同一条前因后果完全透明的因果主线**稳步推进（单章严格锁定 1 个前台主现场 + 幕后切面，严禁单章跨多地无过渡乱切，也严禁天降毫无铺垫的怪物或跨城飞来的物证）；每个恩怨和阴谋的来龙去脉必须让普通读者一眼看懂，伏笔只留给远期大悬念。",
          "3. **文风去景物堆砌 & 反派干脆退场**：styleGuideMarkdown 明确要求“短段快切、对话与动作高占比、环境描写极简（1–2 句即止）、允许直白犀利的利害判断”；前 3 章完成干脆利落的正面压制/反杀与明确实力跃升，阶段反派吃瘪达限即彻底退场换更高阶舞台。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【架构师模式铁律：悬疑质感（literary_suspense）】",
          "1. **氛围与细节锚点**：styleGuideMarkdown 明确本书标志性的空间光影、声音与器物触感锚点，强调克制叙事、潜台词张力与冰山留白。",
          "2. **悬念阶梯推进**：分章简纲通过物证异常、认知错位与局势反转层层逼近核心秘密，保持叙事冷峻克制。",
        ].join("\n");
      }
      return [
        "【架构师模式铁律：精品剧情（engaging_plot）】",
        "1. **好读且有厚度**：styleGuideMarkdown 兼顾干净利落的动作推进与恰当的场景画面感，规定环境描写服务冲突、严禁晦涩谜语对白与冗长静态景物铺陈。",
        "2. **蓄压与破局交替**：分章简纲因果紧咬，前 3 章完成首次漂亮破局，既有扎实剧情博弈也有明确阶段胜果。",
      ].join("\n");
    }

    case "style_guide_reshape": {
      if (resolved === "high_payoff") {
        return [
          "【重塑目标：网文爽文 · 强爽点快节奏（起点/番茄爽文风）】",
          "1. 彻底剔除旧手册中任何“大量环境/尘灰/阴冷感官铺陈”、“压抑克制留白”、“禁止主角在场主控或禁止直观呈现实力/收益反馈”的束缚条款。",
          "2. 改写为纯正高追读商业爽文规范：",
          "   - **主控视角与收获显形**：确保主角（含幕后流主宰）具备清晰的决策存在感与每一次破局后的实力/权柄/筹码到账增长反馈（用直观高燃的画面或清晰量级跃升呈现，好懂解气）。",
          "   - **极简环境与高密交锋**：规定环境与道具描写每次不超过 1–2 句，绝不抢戏；提高正面动作碰撞与人物对白博弈占比，允许直白犀利的内心利害算账。",
          "   - **真爽点兑现铁律**：冲突摊牌直给，拒绝谜语人；反杀与压制干脆彻底（拒绝狼狈逃命充数、拒绝小反派反复跳脸），配齐预期反差与旁观震撼反馈。",
          "3. 保留原书的核心专有名词、角色鲜明声线差异（遮住名字能认出谁在说话）与基础世界设定，不窜改既有世界观事实。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【重塑目标：悬疑质感 · 克制悬疑质感（冷峻留白风）】",
          "1. 剔除旧手册中过于直白喧闹的爽文喊口号式条款，重塑为冷峻、克制、富有空间质感与潜台词张力的悬疑叙事规范。",
          "2. 提炼贴合原书舞台的标志性感官与器物细节锚点，要求情绪与算计藏进动作停顿、视线交锋与物证细节之中，深层秘密侧面渐进显影。",
          "3. 保留原书核心专有名词、角色差异化声线与时空因果清晰底线。",
        ].join("\n");
      }
      return [
        "【重塑目标：精品剧情 · 强剧情高追读（均衡精品网文风）】",
        "1. 修正旧手册中过于极端的倾向（既删去过度堆砌阴冷环境或晦涩打哑谜的要求，也避免纯口水化直白播报）。",
        "2. 确立“主线利害清晰直给、环境精炼贴合动作、人物博弈扎实鲜活、每 2 章内必有主动破局与正向回报”的均衡精品网文规范。",
        "3. 保留原书核心专有名词、角色鲜明声线差异与叙事连贯纪律。",
      ].join("\n");
    }

    case "outliner": {
      if (resolved === "high_payoff") {
        return [
          "【细纲策划模式准则：网文爽文（high_payoff）】",
          "- **拒绝伪爽点**：payoffPoint 严禁拿“狼狈逃进下水道/暗巷”、“悄悄藏起一块线索”或“打赢却放任小反派继续坐堂威胁”充数！真爽点必须包含：①正面压制/反杀/彻底拿捏清算 ②现场强弱预期差或旁人震惊失态反馈 ③明确落袋的实力/反哺/筹码/权限收益。",
          "- **明牌冲突禁哑谜**：beats 中的 subtext 仅填写“主角掌握的信息差优势或打脸铺垫”，严禁设计成双方说话藏半截的谜语机锋；protagonistGoal 与赌注必须一眼看懂。",
          "- **主角主控存在感**：若本书含幕后主角与前台群像，细纲须安排幕后主角的关键落子/注视或清晰可见的反哺到账增长节点，防止主角连续多章隐身。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【细纲策划模式准则：悬疑质感（literary_suspense）】",
          "- **暗流与物证驱动**：善用 beats 中的 subtext 设计言外之意、试探拉扯与物证细节呼应；转折可落在关键异常发现或认知翻转上，保持冷峻悬疑张力。",
        ].join("\n");
      }
      return [
        "【细纲策划模式准则：精品剧情（engaging_plot）】",
        "- **矛盾直给、破局扎实**：coreConflict 与赌注直白清楚，payoffPoint 须体现主角主动破局或拿到实质筹码（拒绝纯被动挨打逃跑），subtext 自然服务人物动机而不制造阅读障碍。",
      ].join("\n");
    }

    case "writer": {
      if (resolved === "high_payoff") {
        return [
          "【执笔模式纪律：网文爽文（high_payoff）】",
          "- **砍掉冗长景物，把篇幅喂给交锋与动作**：严禁开篇或转场连写三四句天气、泥水、煤灰、石砖、光影！环境最多 1–2 句定完方位立刻进人物动作与开口交锋；省下的篇幅必须全部用来写足正面搏杀拆招、高张力对白来回、对手失态/旁观震撼反应与幕后推演结算，确保把每个节拍饱满写透、扎实达到目标字数区间（严禁缩成千字提纲）！",
          "- **来龙去脉大白话讲透（严禁谜语人与抽象黑话）**：首次提到某桩旧怨、贪墨利益、特殊物件或新威胁时，顺手用 1–3 句大白话向读者交代清楚前因来路（别默认读者看过后台设定卡！）；幕后观测直接写看见的具体真人动作与阴谋实况，严禁写“光点拖出细线变实线”之类的抽象谜语；单章紧守主现场，人物换地点必写清怎么过去的。",
          "- **爽点与收获写满**：写到反制、破局、晋升或幕后反哺时，正面写足碾压过程、对手脸色骤变/旁人震动，以及主角实力/权柄/筹码实打实暴涨或落袋的爽快体感，绝不一笔带过。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【执笔模式纪律：悬疑质感（literary_suspense）】",
          "- **具象感官与克制叙事**：让空间光影、声响与器物细节自然融入人物动作，重要心理算计尽量藏在举止停顿与言外之意中，避免直白总结句戳破悬疑氛围。",
        ].join("\n");
      }
      return [
        "【执笔模式纪律：精品剧情（engaging_plot）】",
        "- **动静得当、清晰追读**：环境描写精炼克制、紧贴人物行动，不写与冲突无关的静态景物段落；允许简洁有力的局势判断句让读者秒懂利害，正面交锋与爽点回报扎实写透。",
      ].join("\n");
    }

    case "critic": {
      if (resolved === "high_payoff") {
        return [
          "【审稿主编模式切换：网文爽文资深责编（high_payoff）】",
          "1. **纯读者盲测抓“没头没尾”与“谜语黑话”（最高优先级）**：假装你完全没看过后台设定表与细纲！凡是角色突然甩出前文正文从未向读者解释过的旧怨/暗账/黑话、凭空冒出无铺垫怪物或跨城物证、人物没写过程就瞬移换地点、单章跨多地乱切（标 `unexplained_jump`），或者幕后用“细线、光点、岔线”等抽象符号打哑谜、对话故意藏半截对暗号（标 `riddle_speak`），必须压低 `clarityScore < 75` 判 `pass = false`，要求补上 1–3 句大白话来龙去脉或转场过渡！",
          "2. **严禁要求补环境道具 & 严禁误删必要前因/算账**：在本模式下，**禁止使用 `missing_sensory_anchor` 要求往段落里塞烛火、发针、尘灰等环境器物**（超过 2 句的静态景物直接标 `sensory_bloat` 砍掉）；同时**绝对保护向读者解释事件来龙去脉的前因短句以及主角直白利害/收益算账句**，严禁将其误判为 `over_explaining` 删成谜语！",
          "3. **重锤审视“伪爽点”**：若 payoff 章只有狼狈逃窜、没打服反派或缺乏明确的实力/筹码收获结算，必须标 `missing_payoff`（严重憋屈时判 `pass = false` 打回重写）。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【审稿主编模式切换：悬疑文学主编（literary_suspense）】",
          "1. **守护冷峻质感与留白**：重点排查直白说破潜台词的 `over_explaining`，以及关键心理戏悬在空白中缺乏具体空间/器物依托的 `missing_sensory_anchor`。",
          "2. **兼顾因果可追**：保留潜台词机锋的同时，确保基本时空逻辑与行动因果不至彻底断链。",
        ].join("\n");
      }
      return [
        "【审稿主编模式切换：精品网文主编（engaging_plot）】",
        "1. **清晰度优先**：严禁误删交代当前目标、利害判断与收获结论的清晰句；抓出刻意绕弯的 `riddle_speak` 与拖慢节奏的静态景物堆砌 `sensory_bloat`。",
        "2. **质感适度**：仅在关键场面完全干瘪悬空时温和提示画面锚点，切勿逼迫全文堆砌环境道具。",
      ].join("\n");
    }

    case "lineEditor": {
      if (resolved === "high_payoff") {
        return [
          "【定点精修模式铁律：网文爽文（high_payoff）】",
          "- 遇到 `sensory_wall` / `sensory_bloat` 时大刀阔斧删减静态环境与器物累赘，让段落节奏干脆利落。",
          "- **绝对保护主角直白利害算账、明确目标判断与实力/筹码收获结算句**，严禁把痛快直白的话改写成含蓄晦涩的文艺哑谜，也严禁额外往段落里塞无关景物道具。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return [
          "【定点精修模式铁律：悬疑质感（literary_suspense）】",
          "- 润色时保持冷峻克制的空间质感与人物潜台词张力，将过于直白的心理口号化作具体细微的动作与器物交互。",
        ].join("\n");
      }
      return [
        "【定点精修模式铁律：精品剧情（engaging_plot）】",
        "- 保持文字干净利落、因果清晰好读；削减冗余静态景物与车轱辘话，同时完整保留交代目标、转折与爽点收获的清晰句。",
      ].join("\n");
    }
  }
}
