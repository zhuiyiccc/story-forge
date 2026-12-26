import {
  CriticReviewSchema,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type CriticReview,
  type ForeshadowingItem,
  type NarrativeMode,
  type SagaSummary,
  type StyleLintReport,
  type StyleReferenceProfile,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import type { HistorySearchHit } from "../storage/novel-repository.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  formatDynamicChapterContext,
} from "../core/context-assembler.js";
import {
  formatClosingModeDirective,
  type VolumeClosingContext,
} from "../core/closing-mode.js";
import { formatNarrativeModeRoleDirective } from "../core/narrative-mode.js";
import { CRITIC_SYSTEM_PROMPT } from "../prompts/role-prompts.js";
import { scoreCriticReview } from "../quality/critic-scoring.js";
import type { ConsistencyCheckReport } from "../quality/consistency-checker.js";
import { splitParagraphs } from "../quality/text-utils.js";

function buildCriticReviewHint(mode?: NarrativeMode): string {
  const isHighPayoff = mode === "high_payoff";
  const naturalnessTypes = isHighPayoff
    ? "robotic_dialogue | telegraphic_summary | same_voice_characters"
    : "robotic_dialogue | telegraphic_summary | same_voice_characters | missing_sensory_anchor";
  const naturalnessAdvice = isHighPayoff
    ? "如何改成更像活人交锋或更干脆利落（禁止要求补充无关环境景物道具）"
    : "如何改成更像活人说的话或更有画面呼吸感";
  const trimAdvice = isHighPayoff
    ? "如何删改水分或冗余景物（严禁误删主角清晰的局势判断与战果推进句）"
    : "如何删改水分";

  return `{
  "continuityErrors": [
    { "severity": "critical | minor", "paragraphIndex": 0, "description": "问题描述", "fixSuggestion": "修改建议" }
  ],
  "oocIssues": [
    { "character": "角色名", "description": "OOC说明" }
  ],
  "bloatIssues": [
    {
      "paragraphIndex": 2,
      "type": "recap | semantic_repeat | over_explaining | filler_dialogue | preachy_ending",
      "quote": "原句摘录(20-50字)",
      "trimAdvice": "${trimAdvice}"
    }
  ],
  "naturalnessIssues": [
    {
      "paragraphIndex": 4,
      "type": "${naturalnessTypes}",
      "quote": "原句摘录(20-50字)",
      "polishAdvice": "${naturalnessAdvice}"
    }
  ],
  "engagementIssues": [
    {
      "paragraphIndex": 0,
      "type": "unclear_plot | unexplained_jump | riddle_speak | sensory_bloat | passive_protagonist | weak_conflict | missing_payoff | broken_opening_seam | late_payoff_drag | weak_opening_hook | flat_spotlight | missing_emotional_pulse | weak_chapter_hook",
      "quote": "问题句段摘录(可选)",
      "fixAdvice": "具体修复或追读升华建议：如补齐1-3句白话前因/转场、放慢镜头写透焦点冲突与人物心理情绪脉冲、或把章末落点改得更有翻页悬念"
    }
  ],
  "beatCoverage": { "coveredCount": <已落实节拍数>, "missingBeats": ["缺失节拍说明，无则空数组"] },
  "naturalnessScore": <0-100 整数>,
  "clarityScore": <0-100 整数>,
  "engagementScore": <0-100 整数>,
  "hookPullScore": <0-100 整数>,
  "overallScore": <0-100 整数>,
  "pass": <true 或 false>,
  "revisionInstructions": "若 pass=false，写给 Writer 的具体返工指令；若 pass=true 可留空"
}`;
}

export interface ReviewChapterInput {
  gateway: LLMGateway;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger | null;
  beats: ChapterBeats;
  timeline: TimelineState;
  characters: CharacterState[];
  featuredNamesOrIdsOverride?: string[];
  relevantForeshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFact[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  historyHits?: HistorySearchHit[];
  draftBody: string;
  lintReport: StyleLintReport;
  /** Optional 0-token deterministic consistency pre-check report; only injected when issues are detected. */
  consistencyReport?: ConsistencyCheckReport;
  narrativeMode?: NarrativeMode;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
}

export async function reviewChapter(
  input: ReviewChapterInput,
): Promise<{ review: CriticReview; reasoning?: string }> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: CRITIC_SYSTEM_PROMPT,
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    styleReference: input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.narrativeMode,
    audience: "critic",
    currentVolumeNumber: input.volumeOutline.volumeNumber,
  });

  const volumeMsg = buildVolumeContextMessage({
    volumeOutline: input.volumeOutline,
    volumeSummaries: input.volumeSummaries,
    sagaSummaries: input.sagaSummaries,
    focusChapterNumber: input.beats.chapterNumber,
    sketchWindowBefore: 1,
    sketchWindowAfter: 1,
  });

  const dynamicCtx = formatDynamicChapterContext({
    chapterNumber: input.beats.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: input.featuredNamesOrIdsOverride ?? input.beats.featuredCharacters,
    relevantForeshadowing: input.relevantForeshadowing,
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries,
    previousChapterTail: input.previousChapterTail,
    historyHits: input.historyHits,
    beats: input.beats,
    worldLedger: input.worldLedger,
    directorDirectivesText: input.directorDirectivesText,
    audience: "critic",
  });

  const numberedDraft = splitParagraphs(input.draftBody)
    .map((p, idx) => `[P${idx}] ${p}`)
    .join("\n\n");

  const lintSummary =
    input.lintReport.issues.length > 0
      ? input.lintReport.issues
          .slice(0, 15)
          .map(
            (i) =>
              `- [${i.severity}/${i.channel}/${i.code}]${i.paragraphIndex !== undefined ? ` P${i.paragraphIndex}` : ""} ${i.detail}`,
          )
          .join("\n")
      : "无自动 Linter 告警";

  const consistencyPrecheckBlock =
    input.consistencyReport && input.consistencyReport.issues.length > 0
      ? [
          "",
          `【0-Token 设定一致性预检线索（共检出 ${input.consistencyReport.issues.length} 条可疑冲突，请逐条核实；仍须独立通读全文盲测）】`,
          ...input.consistencyReport.issues
            .slice(0, 10)
            .map(
              (iss) =>
                `- [${iss.severity}/${iss.code}] P${iss.paragraphIndex} (${iss.entityName}) ${iss.detail}｜片段：「${iss.snippet}」`,
            ),
        ].join("\n")
      : "";

  const closingDirective = input.closingContext
    ? formatClosingModeDirective(input.closingContext, "critic")
    : null;

  const reviewHint = buildCriticReviewHint(input.narrativeMode);

  const deliverablesCheckLine =
    (input.beats.chapterContract?.requiredDeliverables?.length ?? 0) > 0
      ? "（硬验收：若【本章交付契约】中的必达交付物未在正文真正写到，须列入 beatCoverage.missingBeats 并判 pass = false）"
      : "";

  const result = await generateStructured({
    gateway: input.gateway,
    role: "critic",
    messages: [
      { role: "system", content: staticPrefix },
      { role: "user", content: volumeMsg },
      {
        role: "user",
        content: [
          dynamicCtx,
          closingDirective ? `\n${closingDirective}` : "",
          "",
          formatNarrativeModeRoleDirective(input.narrativeMode, "critic"),
          "",
          `【0 Token StyleLinter 扫描报告（得分 ${input.lintReport.score}/100，判定 ${input.lintReport.verdict}）】`,
          lintSummary,
          ...(consistencyPrecheckBlock ? [consistencyPrecheckBlock] : []),
          "",
          "================ 待审稿件（按段落号 [P0], [P1]... 标注） ================",
          numberedDraft,
          "",
          "请严格按以下 JSON 结构输出审校报告（paragraphIndex 请使用上面的 P 编号）：",
          ...(deliverablesCheckLine ? [deliverablesCheckLine] : []),
          reviewHint,
        ].join("\n"),
      },
    ],
    schema: CriticReviewSchema,
    schemaHint: reviewHint,
    label: `critic:ch-${input.beats.chapterNumber}`,
  });

  // Deterministic mode guard: in high_payoff shuangwen mode, never let LineEditor inject extra sensory/prop clutter
  const normalizedReview: CriticReview =
    input.narrativeMode === "high_payoff"
      ? {
          ...result.data,
          naturalnessIssues: result.data.naturalnessIssues.filter(
            (n) => n.type !== "missing_sensory_anchor",
          ),
        }
      : result.data;

  return {
    review: scoreCriticReview(normalizedReview),
    reasoning: result.reasoningContent,
  };
}
