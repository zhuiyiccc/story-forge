import crypto from "node:crypto";
import { z } from "zod";
import type {
  ChapterBeats,
  ChapterEditHunk,
  ChapterSummary,
  CharacterState,
  ModelRoute,
  NarrativeMode,
  ProviderConfig,
  StyleReferenceProfile,
  WorldLedger,
} from "../schemas/index.js";
import type { ChatMessage, LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { formatFeaturedCharacters } from "../core/context-assembler.js";
import { formatNarrativeModeSystemDirective } from "../core/narrative-mode.js";
import { formatProps } from "../core/prop-ledger.js";
import { formatStyleReferenceForPrompt } from "../core/style-reference.js";
import { countChineseWords, splitParagraphs } from "../quality/text-utils.js";
import { applyChapterHunks } from "./chat-tools/proposal-builders.js";
import { locateSelectionSpan } from "./inline-editor.js";

export interface DraftRefineChatMessage {
  role: "user" | "assistant";
  content: string;
}

export type DraftRefineHunk = ChapterEditHunk;

export interface RefineDraftWithChatInput {
  gateway: LLMGateway;
  chapterNumber: number;
  chapterTitle: string;
  genre: string;
  pov: string;
  narrativeMode?: NarrativeMode;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  beats?: ChapterBeats | null;
  characters: CharacterState[];
  recentSummaries: ChapterSummary[];
  worldLedger?: WorldLedger | null;
  body: string;
  messages: DraftRefineChatMessage[];
  selectedText?: string;
  selectionStart?: number;
  selectionEnd?: number;
  routeOverride?: ModelRoute;
  providerOverride?: ProviderConfig;
}

export interface RefineDraftWithChatResult {
  reply: string;
  hunks: DraftRefineHunk[];
  previewBody: string;
  wordCountBefore: number;
  wordCountAfter: number;
  model: string;
  reasoning?: string;
}

const RawEditSchema = z.object({
  mode: z.enum(["replace", "insert_after", "delete"]).default("replace"),
  paragraphStart: z.number().int().positive(),
  paragraphEnd: z.number().int().positive().optional(),
  afterText: z.string().default(""),
  reason: z.string().default(""),
});

const DraftRefineOutputSchema = z.object({
  reply: z.string().min(1),
  edits: z.array(RawEditSchema).default([]),
});

const DRAFT_REFINE_HINT = `{
  "reply": "简明扼要的中文回复：解释改了哪些地方及原因；若作家只是讨论或提问，直接回答即可",
  "edits": [
    {
      "mode": "replace | insert_after | delete",
      "paragraphStart": 2,
      "paragraphEnd": 2,
      "afterText": "改写后的段落正文（可含多段，用空行分隔；delete 时留空字符串；严禁带 [P2] 编号或 Markdown 粗体符号）",
      "reason": "一句话说明这处修改意图"
    }
  ]
}`;

const SYSTEM_PROMPT = [
  "你是中文长篇小说资深文学编辑，正在「定稿精修」阶段通过多轮对话协助作者打磨当前章节草稿。",
  "工作原则：",
  "1. 如果作者只是提问、诊断、探讨节奏/人设/逻辑，不需要改正文，则 edits 返回空数组 []，在 reply 中直接给有洞察的务实建议。",
  "2. 如果作者提出修改要求（润色、删改、扩写、调语气、换视角细节、压节奏、改对话或改选中片段等），通过 edits 返回精确到段落编号（[P1], [P2]...，从 1 开始）的手术级修改，未涉及的段落不要放进 edits。",
  "3. 多个 edit 之间的段落区间（paragraphStart..paragraphEnd）严禁重叠；afterText 严禁带 [P1] 段落号、章节标题、Markdown 粗体（**）或解释文字。",
  "4. 严格尊重已写前情、角色声线、随身物品与硬事实，禁止擅自引入吃书或违背人物认知边界的新设定；保持自然活人笔触，避开陈旧 AI 套话。",
  "5. 只输出合法纯 JSON。",
].join("\n");

function cleanParagraphText(raw: string): string {
  return raw
    .replace(/^\[P\d+\]\s*/gm, "")
    .replace(/^\[\d+\]\s*/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .trim();
}

function locateSelectedParagraphRange(
  body: string,
  paragraphs: readonly string[],
  selectedText?: string,
  selectionStart?: number,
  selectionEnd?: number,
): { startPara: number; endPara: number; matchedText: string } | null {
  if (!selectedText?.trim()) return null;
  const span = locateSelectionSpan(body, selectedText, selectionStart, selectionEnd);
  if (!span) return null;

  let cursor = 0;
  let startPara = -1;
  let endPara = -1;
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i]!;
    const idx = body.indexOf(p, cursor);
    if (idx < 0) continue;
    const pEnd = idx + p.length;
    if (startPara === -1 && pEnd > span.startOffset) {
      startPara = i + 1;
    }
    if (idx < span.endOffset) {
      endPara = i + 1;
    }
    cursor = pEnd;
  }
  if (startPara === -1 || endPara === -1) return null;
  return { startPara, endPara, matchedText: span.matchedText };
}

function normalizeParagraphsForCompare(text: string): string {
  return splitParagraphs(text).join("\n\n");
}

export async function refineDraftWithChat(
  input: RefineDraftWithChatInput,
): Promise<RefineDraftWithChatResult> {
  const paragraphs = splitParagraphs(input.body);
  if (paragraphs.length === 0) {
    throw new Error("当前正文为空，无法进行对话精修");
  }
  const history = input.messages
    .map((m) => ({ role: m.role, content: m.content.trim() }))
    .filter((m) => m.content.length > 0);
  if (history.length === 0 || history[history.length - 1]?.role !== "user") {
    throw new Error("请先输入你的修改要求或问题");
  }

  const featuredIds =
    input.beats?.featuredCharacters && input.beats.featuredCharacters.length > 0
      ? input.beats.featuredCharacters
      : input.characters.slice(0, 6).map((c) => c.id);
  const voiceRef =
    input.characters.length > 0
      ? formatFeaturedCharacters(input.characters, featuredIds)
      : "暂无角色档案。";
  const styleRefCue = formatStyleReferenceForPrompt(input.styleReference);
  const propsText = formatProps(input.worldLedger?.props);
  const recentText =
    input.recentSummaries
      .slice(-3)
      .map((s) => `第${s.chapterNumber}章《${s.title}》：${s.summary}`)
      .join("\n") || "这是第一章。";

  const contextBlock = [
    `【作品信息】题材：${input.genre}｜视角：${input.pov}｜当前定稿章节：第 ${input.chapterNumber} 章《${input.chapterTitle}》`,
    formatNarrativeModeSystemDirective(input.narrativeMode),
    ...(styleRefCue ? ["", "【参考样章文风锚点】", styleRefCue] : []),
    ...(input.styleGuide.trim()
      ? ["", "【本书文风规范节选】", input.styleGuide.trim().slice(0, 1200)]
      : []),
    ...(input.worldBible.trim()
      ? ["", "【世界观要点节选】", input.worldBible.trim().slice(0, 1200)]
      : []),
    "",
    "【前情提要】",
    recentText,
    "",
    "【出场人物与声线】",
    voiceRef,
    ...(propsText ? ["", "【关键物件去向】", propsText] : []),
    ...(input.beats?.contextGrounding?.length
      ? ["", "【本章不能违背的硬事实】", ...input.beats.contextGrounding.map((f) => `- ${f}`)]
      : []),
    ...(input.beats?.secretsDoNotRevealYet?.length
      ? ["", "【本章还不能揭开的秘密】", ...input.beats.secretsDoNotRevealYet.map((s) => `- ${s}`)]
      : []),
  ].join("\n");

  const numberedDraft = paragraphs.map((p, i) => `[P${i + 1}] ${p}`).join("\n\n");
  const selectionRange = locateSelectedParagraphRange(
    input.body,
    paragraphs,
    input.selectedText,
    input.selectionStart,
    input.selectionEnd,
  );
  const selectionBlock = selectionRange
    ? [
        `【作者当前在编辑器中选中的片段（位于 P${selectionRange.startPara}${selectionRange.endPara !== selectionRange.startPara ? `–P${selectionRange.endPara}` : ""}）】`,
        selectionRange.matchedText,
      ].join("\n")
    : input.selectedText?.trim()
      ? `【作者当前重点关注的片段】\n${input.selectedText.trim()}`
      : "";

  const recentTurns = history.slice(-12);
  const priorTurns = recentTurns.slice(0, -1);
  const latestUser = recentTurns[recentTurns.length - 1]!;

  const llmMessages: ChatMessage[] = [
    {
      role: "system",
      content: `${SYSTEM_PROMPT}\n\n${contextBlock}`,
    },
    ...priorTurns.map((m) => ({ role: m.role, content: m.content })),
    {
      role: "user",
      content: [
        `【当前最新正文（共 ${paragraphs.length} 段，编辑均以此版本为基准）】`,
        numberedDraft,
        ...(selectionBlock ? ["", selectionBlock] : []),
        "",
        "【作者本轮消息】",
        latestUser.content,
        "",
        `请严格按以下 JSON 结构回复：\n${DRAFT_REFINE_HINT}`,
      ].join("\n"),
    },
  ];

  const result = await generateStructured({
    gateway: input.gateway,
    role: "lineEditor",
    messages: llmMessages,
    schema: DraftRefineOutputSchema,
    schemaHint: DRAFT_REFINE_HINT,
    routeOverride: input.routeOverride,
    providerOverride: input.providerOverride,
    label: `draft-refine-chat:ch-${input.chapterNumber}`,
  });

  // Convert 1-based model edits into validated, non-overlapping 0-based ChapterEditHunk objects
  const usedRanges: Array<{ start: number; end: number }> = [];
  const hunks: DraftRefineHunk[] = [];
  const maxIdx = paragraphs.length - 1;

  for (const raw of result.data.edits.slice(0, 12)) {
    const start0 = Math.max(0, Math.min(maxIdx, raw.paragraphStart - 1));
    const end0 = Math.max(start0, Math.min(maxIdx, (raw.paragraphEnd ?? raw.paragraphStart) - 1));
    const cleanedAfter = raw.mode === "delete" ? "" : cleanParagraphText(raw.afterText);

    if (raw.mode !== "delete" && !cleanedAfter) continue;

    // Skip overlapping replace/delete ranges to guarantee deterministic hunk splicing
    if (
      raw.mode !== "insert_after" &&
      usedRanges.some((r) => start0 <= r.end && end0 >= r.start)
    ) {
      continue;
    }

    const beforeText =
      raw.mode === "insert_after"
        ? paragraphs[end0]!
        : paragraphs.slice(start0, end0 + 1).join("\n\n");

    if (
      raw.mode === "replace" &&
      normalizeParagraphsForCompare(beforeText) === normalizeParagraphsForCompare(cleanedAfter)
    ) {
      continue;
    }

    if (raw.mode !== "insert_after") {
      usedRanges.push({ start: start0, end: end0 });
    }

    hunks.push({
      id: `hunk_${crypto.randomBytes(3).toString("hex")}`,
      mode: raw.mode,
      paragraphStart: start0,
      paragraphEnd: end0,
      beforeText,
      afterText: cleanedAfter,
      reason: raw.reason.trim() || (raw.mode === "delete" ? "删除冗余段落" : raw.mode === "insert_after" ? "补充段落" : "润色改写"),
    });
  }

  const previewBody = hunks.length > 0 ? applyChapterHunks(input.body, hunks) : input.body;

  return {
    reply: result.data.reply.trim(),
    hunks,
    previewBody,
    wordCountBefore: countChineseWords(input.body),
    wordCountAfter: countChineseWords(previewBody),
    model: result.lastCall.model,
    reasoning: result.reasoningContent,
  };
}
