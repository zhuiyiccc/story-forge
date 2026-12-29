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
      "强主控代入、冲突与目标直给、极简功能化环境、阶段性对手干脆退场与明确突破/进展反馈，拒绝憋屈与谜语人",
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
      maxPureNarrationRunParagraphs: 10,
      maxPureNarrationRunWords: 1200,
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
      "【当前模式：网文爽文 · 强爽点快节奏（high_payoff｜高于旧版 Style Guide）】",
      "- 主角强主控、冲突与来龙去脉直白透明，绝不当谜语人。",
      "- 环境描写极简（单处 ≤ 1–2 句，仅服务动作与破局），把篇幅全给人物交锋、对手反应与直观战果。",
      "- 每 1–2 章必有明确破局、反制或成长跃升，拒绝憋屈拖延与已败对手反复纠缠。",
    ].join("\n");
  }

  if (resolved === "literary_suspense") {
    return [
      "【当前模式：悬疑质感 · 克制悬疑质感（literary_suspense｜高于旧版 Style Guide）】",
      "- 保留冷峻空间质感、器物细节与潜台词机锋，情绪与算计藏在动作细节中。",
      "- 慢热蓄压但时空因果清晰，每 2–3 章交付实质线索突破或拆招反制，深层真相侧面渐进显影。",
    ].join("\n");
  }

  return [
    "【当前模式：精品剧情 · 强剧情高追读（engaging_plot｜高于旧版 Style Guide）】",
    "- 目标、阻力与后果清晰直给，环境精炼服务动作与张力，不堆砌静态景物。",
    "- 蓄压与破局节奏分明，每 2 章内必有主角主动反制或实质进展，人物与悬念随正面冲突展开。",
  ].join("\n");
}

/**
 * Stage-specific behavioral deltas so each role applies mode-accurate criteria
 * without repeating the full system-level narrative mode directive.
 */
export function formatNarrativeModeRoleDirective(
  mode: NarrativeMode | undefined,
  role: NarrativeModeRoleTarget,
): string {
  const resolved = mode ?? "engaging_plot";

  switch (role) {
    case "proposal": {
      if (resolved === "high_payoff") {
        return "【选题模式：网文爽文（强爽点快节奏）】突出清晰正反馈、强主角主控与黄金三章高密度突破看点，忌慢热憋屈。";
      }
      if (resolved === "literary_suspense") {
        return "【选题模式：悬疑质感（冷峻留白风）】重独特氛围肌理、层层悬念与人性暗流，前三章以异常事件与高张力对峙立住引力。";
      }
      return "【选题模式：精品剧情（高追读）】兼顾鲜明卖点、清晰主线与鲜活人物碰撞，黄金三章切入危机并给出首次主动破局回报。";
    }

    case "architect": {
      if (resolved === "high_payoff") {
        return "【架构模式：网文爽文（强爽点快节奏）】黄金三章立住主角主控权与首次干脆破局；styleGuide 明确短段快切、极简环境（1–2 句即止）与高密交锋；阶段性对手达限即退场。";
      }
      if (resolved === "literary_suspense") {
        return "【架构模式：悬疑质感（冷峻留白风）】styleGuide 提炼标志性空间/声响/器物锚点与潜台词张力；分章简纲通过细节异常与认知翻转阶梯揭秘。";
      }
      return "【架构模式：精品剧情】styleGuide 兼顾利落动作与克制画面感，忌晦涩谜语与冗长静态铺陈；前 3 章完成首次漂亮破局。";
    }

    case "style_guide_reshape": {
      if (resolved === "high_payoff") {
        return "【重塑目标：网文爽文 · 强爽点快节奏】剔除冗长静态景物与过度留白条款；改写为主控明确、环境 ≤ 1–2 句、高密交锋与真爽点闭环；保留原书专有名词、角色声线与既有设定。";
      }
      if (resolved === "literary_suspense") {
        return "【重塑目标：悬疑质感 · 冷峻留白风】剔除喧闹喊口号条款；提炼贴合原书的感官/器物锚点与潜台词张力；保留专有名词、角色声线与因果清晰底线。";
      }
      return "【重塑目标：精品剧情 · 强剧情高追读】去极端化（既不堆砌阴冷景物/谜语，也不纯口水播报）；确立因果清晰、环境贴合动作、每 2 章有破局回报的规范；保留原书专有名词与角色声线。";
    }

    case "outliner": {
      if (resolved === "high_payoff") {
        return "【细纲模式：网文爽文（强爽点快节奏）】payoffPoint 须是真破局/反制/实质收获（拒狼狈躲藏充数）；subtext 仅写信息差优势，不写半截谜语；保障主角核心决策在场感。";
      }
      if (resolved === "literary_suspense") {
        return "【细纲模式：悬疑质感】善用 subtext 设计言外之意与物件/线索呼应，转折可落在异常发现或认知翻转。";
      }
      return "【细纲模式：精品剧情】payoffPoint 须体现主角主动破局或实质进展，subtext 服务人物动机而不制造阅读障碍。";
    }

    case "writer": {
      if (resolved === "high_payoff") {
        return "【执笔模式：网文爽文（强爽点快节奏）】环境 ≤ 1–2 句立刻进动作与交锋，把篇幅喂给正面碰撞、对手反应与清晰战果落地，扎实写满目标字数。";
      }
      if (resolved === "literary_suspense") {
        return "【执笔模式：悬疑质感】感官与器物细节融入动作，心理算计藏在停顿与潜台词里，忌直白喊口号戳破氛围。";
      }
      return "【执笔模式：精品剧情】环境精炼贴合动作，允许简洁有力的局势判断句，正面交锋与爽点回报扎实写透。";
    }

    case "critic": {
      if (resolved === "high_payoff") {
        return [
          "【审稿模式：网文爽文（强爽点快节奏）】",
          "1. 纯读者盲测抓没头没尾甩黑话/跳场（unexplained_jump）与谜语对白（riddle_speak），严重时压低 clarityScore < 75 判返工。",
          "2. 禁止使用 `missing_sensory_anchor` 强塞无关环境道具（>2 句静态景物标 `sensory_bloat`）；严禁误删必要前因/判断（勿误判为 `over_explaining`）。",
          "3. payoff 章缺实质破局/胜果时标 `missing_payoff`。",
        ].join("\n");
      }
      if (resolved === "literary_suspense") {
        return "【审稿模式：悬疑文学主编】守护冷峻质感与留白：重点排查说破潜台词的 `over_explaining` 与关键心理戏悬空的 `missing_sensory_anchor`，同时守住时空因果清晰。";
      }
      return "【审稿模式：精品网文主编】严禁误删目标/局势判断句；抓出刻意绕弯的 `riddle_speak` 与拖沓景物 `sensory_bloat`，仅在关键场面干瘪悬空时温和提示画面锚点。";
    }

    case "lineEditor": {
      if (resolved === "high_payoff") {
        return "【精修模式：网文爽文 · 强爽点快节奏（high_payoff）】删减 `sensory_wall`/`sensory_bloat` 静态景物累赘；绝对保护主角直白局势判断与战果推进句，勿改写为晦涩哑谜或硬塞景物。";
      }
      if (resolved === "literary_suspense") {
        return "【精修模式：悬疑质感（literary_suspense）】保持冷峻空间质感与潜台词张力，把过于直白的心理口号化作细微动作与器物交互。";
      }
      return "【精修模式：精品剧情（engaging_plot）】保持文字利落清晰，削减冗余静态景物与车轱辘话，完整保留目标、转折与爽点收获句。";
    }
  }
}
