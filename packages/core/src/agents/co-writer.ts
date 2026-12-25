import { z } from "zod";
import type {
  BookOutline,
  CanonicalFact,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  ContextPinConfig,
  ForeshadowingItem,
  NarrativeMode,
  SagaSummary,
  StyleReferenceProfile,
  TimelineState,
  VolumeOutline,
  VolumeSummary,
  WorldLedger,
} from "../schemas/index.js";
import { stripInlineThinkBlocks, type LLMGateway } from "../llm/gateway.js";
import { countChineseWords } from "../quality/text-utils.js";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  formatDynamicChapterContext,
} from "../core/context-assembler.js";
import {
  applyContextPinToCharacters,
  applyContextPinToFacts,
  applyContextPinToForeshadowing,
  applyContextPinToWorldLedger,
  estimateTokens,
  mergeDirectorDirectivesWithPinNote,
  selectSummariesWithPins,
} from "../core/context-composer.js";
import { selectRelevantForeshadowing } from "../core/memory-selector.js";
import { formatNarrativeModeRoleDirective } from "../core/narrative-mode.js";

export const ContinueWritingModeSchema = z.enum(["paragraph", "scene", "finish_chapter"]);
export type ContinueWritingMode = z.infer<typeof ContinueWritingModeSchema>;

const CONTINUE_MODE_GUIDE: Record<
  ContinueWritingMode,
  { label: string; wordRange: [number, number]; instruction: string }
> = {
  paragraph: {
    label: "续写下一段",
    wordRange: [250, 550],
    instruction:
      "紧接当前正文最后一句自然往下写 2–4 段（约 250–550 字），推进眼前的动作、对话或情绪转折，不要强行完结本章。",
  },
  scene: {
    label: "续写下一小节",
    wordRange: [700, 1300],
    instruction:
      "紧接当前正文自然展开接下来一整个场景/小节（约 700–1300 字），写出清晰的阻力、对手反应与局势变化。",
  },
  finish_chapter: {
    label: "续写至本章收尾",
    wordRange: [1200, 2400],
    instruction:
      "紧接当前正文推进完剩余剧情并自然收束本章（约 1200–2400 字），落实爽点/阶段性结果并在末尾留下吸引追读的钩子。",
  },
};

const CO_WRITER_SYSTEM_PROMPT = `你是中文长篇小说的资深共创执笔助手，正在与人类作家并肩合写同一章正文。

铁律：
1. 【严格尊重已有内容】：你看到的势力格局、人物状态/位置/随身物品、资源状态、硬事实与前情摘要都是小说已经确立的客观事实！严禁凭空编造未发生的前文剧情、严禁让角色拿出他背包里没有的关键道具、严禁违背已有势力立场或人物认知边界。
2. 【无缝衔接作家当前文稿】：直接从作家已写正文的最后一句话接着往下写，保持完全一致的人称、语气、时态与文风质感。
3. 【零废话纯正文输出】：只输出新增的续写正文！严禁重复作家已经写过的段落，严禁输出章节标题、说明、前言、后记或 Markdown 粗体符号（**）。`;

export interface ContinueWritingInput {
  gateway: LLMGateway;
  chapterNumber: number;
  volumeNumber: number;
  chapterTitle: string;
  currentBody: string;
  mode: ContinueWritingMode;
  writerIntent?: string;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline | null;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger | null;
  timeline: TimelineState;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  allChapterSummaries: ChapterSummary[];
  previousChapterTail?: string;
  beats?: ChapterBeats | null;
  directorDirectivesText?: string;
  narrativeMode?: NarrativeMode;
  pinConfig?: ContextPinConfig | null;
  onStreamDelta?: (delta: string, accumulated: string) => void;
}

export interface ContinueWritingResult {
  continuation: string;
  wordCount: number;
  contextTokensEstimate: number;
  usedExistingSummary: {
    factionsCount: number;
    charactersCount: number;
    factsCount: number;
    summariesCount: number;
  };
  reasoning?: string;
}

function cleanContinuationOutput(raw: string, currentBody: string): string {
  let text = stripInlineThinkBlocks(raw).content.trim();
  const fenced = text.match(/^```(?:markdown|md|txt)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  const lines = text.split("\n");
  if (lines[0] && /^(?:#\s*)?第\s*\d+\s*章/.test(lines[0].trim())) {
    text = lines.slice(1).join("\n").trim();
  }
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1").trim();

  // If the model accidentally echoed the last paragraph of currentBody, strip that overlap
  const existingTail = currentBody.trim().split(/\n+/).pop()?.trim() ?? "";
  if (existingTail.length >= 16 && text.startsWith(existingTail)) {
    text = text.slice(existingTail.length).trim();
  }
  return text;
}

export async function continueWritingWithContext(
  input: ContinueWritingInput,
): Promise<ContinueWritingResult> {
  const pin = input.pinConfig;
  const effectiveLedger = applyContextPinToWorldLedger(input.worldLedger, pin);

  const defaultFeatured = input.beats?.featuredCharacters?.length
    ? input.beats.featuredCharacters
    : input.characters
        .filter((c) => (c.activityState ?? "active") === "active")
        .slice(0, 8)
        .map((c) => c.id);

  const { characters: effectiveChars, featuredNamesOrIds } = applyContextPinToCharacters(
    input.characters,
    defaultFeatured,
    pin,
  );
  const effectiveFacts = applyContextPinToFacts(input.canonicalFacts, pin);

  const queryTexts = [
    input.chapterTitle,
    input.writerIntent ?? "",
    input.currentBody.slice(-800),
    ...featuredNamesOrIds,
  ];
  const baseFs = selectRelevantForeshadowing({
    foreshadowing: input.foreshadowing,
    currentVolume: input.volumeNumber,
    queryTexts,
    maxItems: 15,
  });
  const effectiveFs = applyContextPinToForeshadowing(input.foreshadowing, baseFs, pin);
  const effectiveSummaries = selectSummariesWithPins(input.allChapterSummaries, pin, 6);
  const mergedDirector = mergeDirectorDirectivesWithPinNote(input.directorDirectivesText, pin);

  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: CO_WRITER_SYSTEM_PROMPT,
    worldBible:
      pin?.includeWorldBible === false
        ? "（作家已在上下文编排中精简世界观全文，请严格遵循势力格局、人物档案与硬事实。）"
        : input.worldBible,
    styleGuide:
      pin?.includeStyleGuide === false
        ? "（请直接沿用作家当前正文的叙事质感与对白风格。）"
        : input.styleGuide,
    styleReference: pin?.includeStyleGuide === false ? null : input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.narrativeMode,
    audience: "co_writer",
    currentVolumeNumber: input.volumeNumber,
  });

  const volumeMsg = input.volumeOutline
    ? buildVolumeContextMessage({
        volumeOutline: input.volumeOutline,
        volumeSummaries: input.volumeSummaries,
        sagaSummaries: input.sagaSummaries,
        focusChapterNumber: input.chapterNumber,
        sketchWindowBefore: 1,
        sketchWindowAfter: 1,
      })
    : "";

  const dynamicCtx = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: effectiveChars,
    featuredNamesOrIds,
    relevantForeshadowing: effectiveFs,
    canonicalFacts: effectiveFacts,
    recentSummaries: effectiveSummaries,
    previousChapterTail:
      pin?.includePreviousChapterTail === false ? undefined : input.previousChapterTail,
    beats: input.beats ?? undefined,
    worldLedger: effectiveLedger,
    directorDirectivesText: mergedDirector,
    audience: "writer",
  });

  const modeSpec = CONTINUE_MODE_GUIDE[input.mode];
  const currentTrimmed = input.currentBody.trim();
  const visibleDraft =
    currentTrimmed.length > 4800
      ? `（本章前段已省略 ${currentTrimmed.length - 4800} 字，以下为紧邻续写位置的当前正文）\n\n${currentTrimmed.slice(-4800)}`
      : currentTrimmed;

  const taskPrompt = [
    dynamicCtx,
    "",
    `================ 作家当前正在撰写的第 ${input.chapterNumber} 章《${input.chapterTitle}》正文 ================`,
    visibleDraft || "（作家尚未落笔本章第一句，请直接从本章开篇第一段写起。）",
    "",
    "================ 本次共创续写任务 ================",
    `续写模式：${modeSpec.label}（建议 ${modeSpec.wordRange[0]}–${modeSpec.wordRange[1]} 字）`,
    modeSpec.instruction,
    input.writerIntent?.trim()
      ? `作家本段剧情意图（最高优先级，必须落实）：${input.writerIntent.trim()}`
      : "作家未指定额外细节，请顺着当前正文与既有世界状态自然推进剧情。",
    formatNarrativeModeRoleDirective(input.narrativeMode, "writer"),
    "",
    "请直接输出新增的续写正文（不要重复已有文字，不要加章节标题或说明）：",
  ].join("\n");

  const messages = [
    { role: "system" as const, content: staticPrefix },
    ...(volumeMsg ? [{ role: "user" as const, content: volumeMsg }] : []),
    { role: "user" as const, content: taskPrompt },
  ];

  const contextTokensEstimate = estimateTokens(messages.map((m) => m.content).join("\n"));

  const res = await input.gateway.complete({
    role: "writer",
    messages,
    label: `cowriter:${input.mode}:ch-${input.chapterNumber}`,
    ...(input.onStreamDelta ? { stream: true, onDelta: input.onStreamDelta } : {}),
  });

  const continuation = cleanContinuationOutput(res.content, input.currentBody);

  return {
    continuation,
    wordCount: countChineseWords(continuation),
    contextTokensEstimate,
    usedExistingSummary: {
      factionsCount: effectiveLedger?.factions.length ?? 0,
      charactersCount: featuredNamesOrIds.length,
      factsCount: effectiveFacts.filter((f) => f.status === "active").length,
      summariesCount: effectiveSummaries.length,
    },
    reasoning: res.reasoningContent,
  };
}
