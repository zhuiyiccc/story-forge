import { z } from "zod";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { countChineseWords } from "../quality/text-utils.js";
import type {
  StyleReferenceFingerprint,
  StyleReferenceMetrics,
  StyleReferenceProfile,
  StyleReferenceSample,
} from "../schemas/index.js";

export function createEmptyStyleReferenceProfile(): StyleReferenceProfile {
  return {
    enabled: false,
    intensity: "balanced",
    samples: [],
    updatedAt: new Date(0).toISOString(),
  };
}

/**
 * Computes objective 0-token stylistic telemetry on a Chinese novel excerpt.
 */
export function computeExcerptStyleMetrics(excerpt: string): StyleReferenceMetrics {
  const clean = excerpt.replace(/\r\n/g, "\n").trim();
  const wordCount = countChineseWords(clean);

  const paragraphs = clean
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const avgParagraphLength =
    paragraphs.length > 0 ? Math.round(wordCount / paragraphs.length) : 0;

  const sentences = clean
    .split(/[。！？!?…\n]+/)
    .map((s) => s.replace(/[“”「」『』"'（）()《》\s]+/g, "").trim())
    .filter((s) => s.length >= 2);
  const totalSentenceChars = sentences.reduce((acc, s) => acc + Array.from(s).length, 0);
  const avgSentenceLength =
    sentences.length > 0 ? Math.round((totalSentenceChars / sentences.length) * 10) / 10 : 0;
  const shortCount = sentences.filter((s) => Array.from(s).length <= 16).length;
  const shortSentenceRatio =
    sentences.length > 0 ? Math.round((shortCount / sentences.length) * 100) / 100 : 0;

  let quotedChars = 0;
  const quoteRegex = /[“「『]([^”」』\n]{1,400})[”」』]/g;
  for (const m of clean.matchAll(quoteRegex)) {
    quotedChars += countChineseWords(m[1] ?? "");
  }
  const dialogueRatio =
    wordCount > 0 ? Math.min(1, Math.round((quotedChars / wordCount) * 100) / 100) : 0;

  return {
    wordCount,
    avgSentenceLength,
    shortSentenceRatio,
    dialogueRatio,
    avgParagraphLength,
  };
}

export function enrichStyleReferenceSamples(
  samples: StyleReferenceSample[],
): StyleReferenceSample[] {
  return samples.slice(0, 3).map((s) => ({
    ...s,
    excerpt: s.excerpt.trim(),
    metrics: computeExcerptStyleMetrics(s.excerpt),
  }));
}

/**
 * Deterministic 0-token stylistic fingerprint extracted from 1-3 user reference excerpts.
 */
export function analyzeStyleSamplesDeterministic(
  samples: StyleReferenceSample[],
): StyleReferenceFingerprint {
  const enriched = enrichStyleReferenceSamples(samples);
  if (enriched.length === 0) {
    return {
      sentenceRhythm: "长短句交替，推进紧凑。",
      dictionTexture: "具体动作与感官细节优先。",
      dialogueStyle: "对白简短自然，带潜台词。",
      narrativeDistance: "紧贴角色行动视角，减少说教旁白。",
      doList: [],
      avoidList: [],
      source: "deterministic",
      analyzedAt: new Date().toISOString(),
    };
  }

  const avgSent =
    enriched.reduce((acc, s) => acc + (s.metrics?.avgSentenceLength ?? 20), 0) / enriched.length;
  const shortRatio =
    enriched.reduce((acc, s) => acc + (s.metrics?.shortSentenceRatio ?? 0.4), 0) / enriched.length;
  const dialRatio =
    enriched.reduce((acc, s) => acc + (s.metrics?.dialogueRatio ?? 0.3), 0) / enriched.length;
  const avgPara =
    enriched.reduce((acc, s) => acc + (s.metrics?.avgParagraphLength ?? 85), 0) / enriched.length;

  const sentenceRhythm =
    avgSent <= 17
      ? `偏利落短促（句均约 ${avgSent.toFixed(1)} 字，短句占比 ${Math.round(shortRatio * 100)}%），重干脆推进与节拍留白。`
      : avgSent >= 27
        ? `偏绵长舒展（句均约 ${avgSent.toFixed(1)} 字，段均约 ${Math.round(avgPara)} 字），重意境铺陈与从容叙事气口。`
        : `长短句均衡交错（句均约 ${avgSent.toFixed(1)} 字，段均约 ${Math.round(avgPara)} 字），叙事与情绪起伏错落有致。`;

  const dialogueStyle =
    dialRatio >= 0.42
      ? `高对白驱动（对白占比约 ${Math.round(dialRatio * 100)}%），靠人物交锋、打断与话里带话直接推剧情。`
      : dialRatio <= 0.18
        ? `重冷峻白描与行动流（对白占比约 ${Math.round(dialRatio * 100)}%），对白克制点睛，多以动作和处境交代情绪。`
        : `叙事与对白比例均衡（对白占比约 ${Math.round(dialRatio * 100)}%），动作穿插对话，避免大段纯站桩嘴炮。`;

  const dictionTexture =
    avgPara <= 65
      ? "段落轻快呼吸感强（多 1–3 句短段），信息落点直给、少堆砌修饰。"
      : "段落肌理厚实，善用环境器物与局部细节烘托气氛，同时保持因果清晰。";

  const narrativeDistance =
    "严格贴合样章的呼吸频率与叙述距离：学其句式节奏、用词质感与对话气口，严禁照抄样章中的人名、地名、设定或具体桥段。";

  const doList = [
    `控制单句平均长度贴近样章基线（约 ${Math.round(avgSent)} 字左右，并保留长短句错落）`,
    `控制对白密度贴近样章习惯（约 ${Math.round(dialRatio * 100)}% 上下）`,
    `段落篇幅参考样章呼吸感（段均约 ${Math.round(avgPara)} 字）`,
  ];
  const avoidList = [
    "严禁复制样章中的任何专有名词、人物姓名、特定比喻原句或剧情桥段",
    "避免用抽象心理总结替代样章风格的具象动作与对话气口",
  ];

  return {
    sentenceRhythm,
    dictionTexture,
    dialogueStyle,
    narrativeDistance,
    doList,
    avoidList,
    source: "deterministic",
    analyzedAt: new Date().toISOString(),
  };
}

const LLMStyleFingerprintResponseSchema = z.object({
  sentenceRhythm: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  dictionTexture: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  dialogueStyle: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  narrativeDistance: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  doList: z
    .array(z.string().min(1).transform((s) => s.trim().slice(0, 160)))
    .min(1)
    .transform((arr) => arr.slice(0, 6)),
  avoidList: z
    .array(z.string().min(1).transform((s) => s.trim().slice(0, 160)))
    .min(1)
    .transform((arr) => arr.slice(0, 6)),
});

/**
 * Uses the configured LLM (architect / critic route) to deeply distill an actionable,
 * plagiarism-free authorial style fingerprint from user-provided reference excerpts.
 */
export async function analyzeStyleSamplesWithLLM(input: {
  gateway: LLMGateway;
  samples: StyleReferenceSample[];
}): Promise<{ fingerprint: StyleReferenceFingerprint; reasoning?: string }> {
  const enriched = enrichStyleReferenceSamples(input.samples);
  if (enriched.length === 0) {
    return { fingerprint: analyzeStyleSamplesDeterministic([]) };
  }

  const statsSummary = enriched
    .map(
      (s, i) =>
        `【样章 ${i + 1}：${s.label}】（${s.metrics?.wordCount ?? 0}字 / 句均${s.metrics?.avgSentenceLength ?? 0}字 / 对白${Math.round((s.metrics?.dialogueRatio ?? 0) * 100)}% / 段均${s.metrics?.avgParagraphLength ?? 0}字）\n${s.excerpt.slice(0, 1600)}`,
    )
    .join("\n\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "outliner",
    schema: LLMStyleFingerprintResponseSchema,
    schemaHint: `{
  "sentenceRhythm": "句式长短与停顿节奏特点",
  "dictionTexture": "用词质感、动词密度与感官描写特点",
  "dialogueStyle": "人物对话气口、潜台词与留白习惯",
  "narrativeDistance": "叙述视角贴近度与情感克制程度",
  "doList": ["可直接执行的写作技法1", "写作技法2"],
  "avoidList": ["需避开的文风破坏项1", "避坑项2"]
}`,
    label: "style-reference-analyze",
    maxTokensOverride: 1600,
    messages: [
      {
        role: "system",
        content:
          "你是一位资深中文文学编辑与文体分析师。请从用户提供的参考样章中提炼可复用的「文风指纹」（句式节奏、用词质感、对白气口、叙事距离与正反操作清单）。必须完全剥离样章的具体题材、人名、地名与剧情，只输出可迁移到任意新故事的纯文体技法。严格返回 JSON。",
      },
      {
        role: "user",
        content: `请分析以下参考样章，输出 JSON 字段：{ sentenceRhythm, dictionTexture, dialogueStyle, narrativeDistance, doList, avoidList }：\n\n${statsSummary}`,
      },
    ],
  });

  return {
    fingerprint: {
      ...result.data,
      source: "llm",
      analyzedAt: new Date().toISOString(),
    },
    reasoning: result.reasoningContent,
  };
}

/**
 * Formats the Style Reference profile for injection into the static system prefix
 * (preserving cross-chapter prefix cache hits while anchoring prose voice).
 */
export function formatStyleReferenceForPrompt(
  profile: StyleReferenceProfile | null | undefined,
): string {
  if (!profile || !profile.enabled || profile.samples.length === 0) {
    return "";
  }

  const fp = profile.fingerprint ?? analyzeStyleSamplesDeterministic(profile.samples);
  const intensityText =
    profile.intensity === "strong"
      ? "深度贴近（严格对齐句式长短、段落呼吸、用词密度与对白语感）"
      : profile.intensity === "subtle"
        ? "轻度借鉴（吸收其语感气口与节奏倾向，保持本书自身题材自然表达）"
        : "均衡融合（在保留本书题材与剧情清晰度前提下，显著贴近样章叙事节奏与笔触）";

  const lines: string[] = [
    `文风模仿强度：${intensityText}`,
    "【铁律：学神不抄形】以下样章仅用于锚定「句式长短、段落节奏、白描颗粒度、对白气口与叙述距离」。严禁抄袭样章中的任何人物名、地名、设定词、特定比喻原句或剧情桥段！",
    `- 句式与节奏：${fp.sentenceRhythm}`,
    `- 用词与质感：${fp.dictionTexture}`,
    `- 对白风格：${fp.dialogueStyle}`,
    `- 叙事距离：${fp.narrativeDistance}`,
  ];
  if (fp.doList.length > 0) {
    lines.push(`- 推荐手法：${fp.doList.join("；")}`);
  }
  if (fp.avoidList.length > 0) {
    lines.push(`- 避坑纪律：${fp.avoidList.join("；")}`);
  }

  // Include compact curated reference excerpts (capped at ~1800 chars total to keep prefix cache tight)
  const perSampleBudget = Math.floor(1800 / Math.max(1, profile.samples.length));
  lines.push("【语感参照片段（仅作语调与呼吸锚点，切勿照搬内容）】");
  profile.samples.slice(0, 3).forEach((s, idx) => {
    const snippet = s.excerpt.trim().slice(0, perSampleBudget);
    lines.push(`--- 样章 ${idx + 1}（${s.label}） ---\n${snippet}`);
  });

  return lines.join("\n");
}
