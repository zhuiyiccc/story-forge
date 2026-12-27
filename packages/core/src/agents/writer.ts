import type {
  BookOutline,
  CanonicalFact,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  CriticReview,
  ForeshadowingItem,
  ModelRoute,
  NarrativeMode,
  SagaSummary,
  StyleLintReport,
  StyleReferenceProfile,
  TimelineState,
  VolumeOutline,
  VolumeSummary,
  WorldLedger,
} from "../schemas/index.js";
import { stripInlineThinkBlocks, type LLMGateway } from "../llm/gateway.js";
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
import type { HistorySearchHit } from "../storage/novel-repository.js";
import { WRITER_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

export interface DraftChapterInput {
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
  rollingBanlist: string[];
  narrativeMode?: NarrativeMode;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
  /** Optional upgraded model route (e.g. for key chapters like Golden 3, milestones, or volume climax) */
  routeOverride?: ModelRoute;
  onStreamDelta?: (delta: string, accumulated: string) => void;
}

export interface ReviseChapterInput extends DraftChapterInput {
  previousDraft: string;
  lintReport: StyleLintReport;
  criticReview?: CriticReview;
  customRevisionFeedback?: string;
}

export function cleanChapterOutput(raw: string): string {
  let text = stripInlineThinkBlocks(raw).content;
  // Strip accidental code fences
  const fenced = text.match(/^```(?:markdown|md|txt)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  // Strip leading "# 第X章 ..." heading if writer emitted it anyway
  const lines = text.split("\n");
  if (lines[0] && /^(?:#\s*)?第\s*\d+\s*章/.test(lines[0].trim())) {
    text = lines.slice(1).join("\n").trim();
  }
  // Strip accidental Markdown bold/italic emphasis markers (**text** or __text__)
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1");
  return text;
}

export async function draftChapter(
  input: DraftChapterInput,
): Promise<{ body: string; reasoning?: string }> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: WRITER_SYSTEM_PROMPT,
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    styleReference: input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.narrativeMode,
    audience: "writer",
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
    rollingBanlist: input.rollingBanlist,
    directorDirectivesText: input.directorDirectivesText,
    audience: "writer",
  });

  const closingDirective = input.closingContext
    ? formatClosingModeDirective(input.closingContext, "writer")
    : null;

  const result = await input.gateway.complete({
    role: "writer",
    messages: [
      { role: "system", content: staticPrefix },
      { role: "user", content: volumeMsg },
      {
        role: "user",
        content: [
          dynamicCtx,
          closingDirective ? `\n${closingDirective}` : "",
          `\n${formatNarrativeModeRoleDirective(input.narrativeMode, "writer")}`,
          `\n请现在开始撰写第 ${input.beats.chapterNumber} 章《${input.beats.title}》的完整正文。直接从正文第一段开始，不要写章节标题，不要使用 Markdown 粗体符号（**）。`,
        ].join("\n"),
      },
    ],
    label: `writer:draft:ch-${input.beats.chapterNumber}`,
    ...(input.routeOverride ? { routeOverride: input.routeOverride } : {}),
    ...(input.onStreamDelta ? { stream: true, onDelta: input.onStreamDelta } : {}),
  });

  return {
    body: cleanChapterOutput(result.content),
    reasoning: result.reasoningContent,
  };
}

export async function reviseChapter(
  input: ReviseChapterInput,
): Promise<{ body: string; reasoning?: string }> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: WRITER_SYSTEM_PROMPT,
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    styleReference: input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.narrativeMode,
    audience: "writer",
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
    rollingBanlist: input.rollingBanlist,
    directorDirectivesText: input.directorDirectivesText,
    audience: "writer",
  });

  const problemLines: string[] = [];
  if (input.lintReport.issues.length > 0) {
    problemLines.push("【自动化检测发现的问题】");
    for (const iss of input.lintReport.issues.slice(0, 15)) {
      const pLoc = iss.paragraphIndex !== undefined ? `[第${iss.paragraphIndex + 1}段]` : "";
      problemLines.push(`- (${iss.severity}/${iss.code})${pLoc} ${iss.detail}（命中：「${iss.snippet}」）`);
    }
  }
  if (input.criticReview) {
    if (input.criticReview.continuityErrors.length > 0) {
      problemLines.push("【审稿编辑指出的逻辑/连续性错误】");
      for (const err of input.criticReview.continuityErrors) {
        problemLines.push(`- [${err.severity}] ${err.description} → 修改建议：${err.fixSuggestion}`);
      }
    }
    if (input.criticReview.oocIssues.length > 0) {
      problemLines.push("【人物 OOC 问题】");
      for (const ooc of input.criticReview.oocIssues) {
        problemLines.push(`- ${ooc.character}：${ooc.description}`);
      }
    }
    if (input.criticReview.beatCoverage.missingBeats.length > 0) {
      problemLines.push(`【遗漏的细纲节拍】${input.criticReview.beatCoverage.missingBeats.join("；")}`);
    }
    if (input.criticReview.naturalnessIssues.length > 0) {
      problemLines.push("【机械感/不够活人的段落】");
      for (const nat of input.criticReview.naturalnessIssues) {
        problemLines.push(`- [第${nat.paragraphIndex + 1}段/${nat.type}] ${nat.polishAdvice}`);
      }
    }
    if (input.criticReview.engagementIssues && input.criticReview.engagementIssues.length > 0) {
      problemLines.push("【剧情清晰度 / 矛盾爽点 / 承上衔接硬问题（高优先级修复）】");
      for (const eng of input.criticReview.engagementIssues) {
        const pLoc = eng.paragraphIndex !== undefined ? `[第${eng.paragraphIndex + 1}段]` : "[全章]";
        problemLines.push(`- ${pLoc}[${eng.type}] ${eng.fixAdvice}`);
      }
    }
    if (input.criticReview.revisionInstructions.trim()) {
      problemLines.push(`【综合返工指令】\n${input.criticReview.revisionInstructions}`);
    }
  }

  if (input.customRevisionFeedback?.trim()) {
    problemLines.unshift(`【人类导演定点返工意见（最高优先级）】\n${input.customRevisionFeedback.trim()}`);
  }

  const closingDirective = input.closingContext
    ? formatClosingModeDirective(input.closingContext, "writer")
    : null;

  const result = await input.gateway.complete({
    role: "writer",
    messages: [
      { role: "system", content: staticPrefix },
      { role: "user", content: volumeMsg },
      {
        role: "user",
        content: [
          dynamicCtx,
          closingDirective ? `\n${closingDirective}` : "",
          "",
          "================ 待返工修改的上一版初稿 ================",
          input.previousDraft,
          "",
          "================ 必须修正的问题清单 ================",
          problemLines.join("\n"),
          "",
          formatNarrativeModeRoleDirective(input.narrativeMode, "writer"),
          "",
          "请针对以上问题重写/修订本章，保留原本写得自然鲜活的对话与画面细节，彻底修复逻辑漏洞、套话复读与机械感，直接输出完整章节正文（不加章节标题，不使用 ** 粗体符号）。",
        ].join("\n"),
      },
    ],
    label: `writer:revise:ch-${input.beats.chapterNumber}`,
    ...(input.routeOverride ? { routeOverride: input.routeOverride } : {}),
    ...(input.onStreamDelta ? { stream: true, onDelta: input.onStreamDelta } : {}),
  });

  return {
    body: cleanChapterOutput(result.content),
    reasoning: result.reasoningContent,
  };
}
