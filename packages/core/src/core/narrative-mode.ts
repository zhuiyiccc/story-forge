import type { NarrativeMode } from "../schemas/index.js";

export interface NarrativeModePreset {
  id: NarrativeMode;
  label: string;
  shortDesc: string;
  payoffMaxGapChapters: number;
}

export const NARRATIVE_MODE_PRESETS: Record<NarrativeMode, NarrativeModePreset> = {
  engaging_plot: {
    id: "engaging_plot",
    label: "强剧情高追读（推荐）",
    shortDesc: "因果清晰、冲突紧凑、每 2 章内必有主动破局与情绪兑现，兼顾质感与好读",
    payoffMaxGapChapters: 2,
  },
  high_payoff: {
    id: "high_payoff",
    label: "强爽点快节奏",
    shortDesc: "快切矛盾、高频反制与阶段性胜果、主角强主动性、极少慢热铺垫",
    payoffMaxGapChapters: 1,
  },
  literary_suspense: {
    id: "literary_suspense",
    label: "克制悬疑质感",
    shortDesc: "保留画面层次与潜台词留白，但依然严守剧情清晰、正面交锋与章间衔接",
    payoffMaxGapChapters: 3,
  },
};

export function getNarrativeModePreset(mode?: NarrativeMode): NarrativeModePreset {
  return NARRATIVE_MODE_PRESETS[mode ?? "engaging_plot"];
}

/**
 * Concise, genre-neutral pacing mode guidance placed inside the shared static system prefix.
 * Intentionally short so it shapes cadence without duplicating role prompts or polluting genre flavor.
 */
export function formatNarrativeModeSystemDirective(mode?: NarrativeMode): string {
  const resolved = mode ?? "engaging_plot";
  if (resolved === "high_payoff") {
    return [
      "【节奏模式：强爽点快节奏（high_payoff）】",
      "- 快节奏强推进：迅速切入核心冲突，少慢热铺垫，中段即爆发正面交锋。",
      "- 高频情绪兑现：每 1–2 章安排明确的主角反制、智斗破局或实打实胜果，避免长时间憋屈。",
      "- 深层秘密与代价靠事件侧面释放，不打断爽感节奏。",
    ].join("\n");
  }

  if (resolved === "literary_suspense") {
    return [
      "【节奏模式：克制悬疑质感（literary_suspense）】",
      "- 质感与清晰并重：保留画面层次、物件细节与人物潜台词，但剧情目标与因果始终清晰易懂。",
      "- 蓄压有度：允许更细腻的铺垫与悬念拉扯，但每 2–3 章仍须交付实质进展、拆招反制或阶段性情绪释放。",
      "- 阶梯式揭秘：深层真相与隐藏代价通过细节与后果逐步浮出，不直接宣讲。",
    ].join("\n");
  }

  return [
    "【节奏模式：强剧情高追读（engaging_plot）】",
    "- 清晰好读优先：当下目标、阻力与利害直白清晰，描写紧贴动作与冲突推进。",
    "- 稳健爽感循环：蓄压与破局交替，每 2 章内至少安排一次主角主动反制、破局或实质收获。",
    "- 悬念与代价自然递进：核心剧情透明易追，深层规则与隐藏后果随剧情展开从侧面浮现。",
  ].join("\n");
}
