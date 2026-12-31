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
  linter: NarrativeModeLinterProfile;
}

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
      "短段快切、意思直给、环境极简，读起来快；情节由大纲和细纲决定",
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
      "因果明朗好读、环境精炼不堆砌、张弛有度；情节由大纲和细纲决定",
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
      "冷峻空间质感、器物细节与潜台词，节奏偏慢但因果清晰；情节由大纲和细纲决定",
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
 * Shared system-level mode directive placed in static prefix of every step that writes prose.
 * It sets pace and texture only. Asking for comebacks and wins here made every book open on a bully
 * smashing the stall: 11 of 12 openings from one idea, against 0 of 6 without it.
 * Explicitly asserts runtime priority over stale tonal rules in an existing book's style-guide.md when a user
 * switches modes mid-book.
 */
export function formatNarrativeModeSystemDirective(mode?: NarrativeMode): string {
  const resolved = mode ?? "engaging_plot";

  if (resolved === "high_payoff") {
    return [
      "【当前模式：网文爽文 · 强爽点快节奏（high_payoff｜高于旧版 Style Guide）】",
      "- 来龙去脉写明白，读者随时知道人物想做什么、难在哪里，不当谜语人。",
      "- 短段快切，环境描写单处 ≤ 1–2 句，篇幅留给人物的行动和反应。",
    ].join("\n");
  }

  if (resolved === "literary_suspense") {
    return [
      "【当前模式：悬疑质感 · 克制悬疑质感（literary_suspense｜高于旧版 Style Guide）】",
      "- 保留冷峻空间质感与器物细节，情绪藏在动作和潜台词里。",
      "- 慢热，但时间、地点和因果始终清楚。",
    ].join("\n");
  }

  return [
    "【当前模式：精品剧情 · 强剧情高追读（engaging_plot｜高于旧版 Style Guide）】",
    "- 人物想要什么、难在哪里、后果如何，都让读者看得明白；环境精炼，不堆砌静态景物。",
    "- 张弛有度，紧要处放慢写足，过渡处一笔带过。",
  ].join("\n");
}

/** What the style guide should say for this mode. Wording and pace only: plot belongs to the outline. */
export function formatStyleGuideModeDirective(mode?: NarrativeMode): string {
  switch (mode ?? "engaging_plot") {
    case "high_payoff":
      return "【文风手册按这个质地写】短段快切，环境 1–2 句即止，意思直给不绕弯；只谈文字，不规定桥段。";
    case "literary_suspense":
      return "【文风手册按这个质地写】克制冷峻，用空间、声响和器物细节承载情绪，话留三分但因果清楚；只谈文字，不规定桥段。";
    default:
      return "【文风手册按这个质地写】利落清晰，画面感克制，不晦涩也不堆静态景物；只谈文字，不规定桥段。";
  }
}
