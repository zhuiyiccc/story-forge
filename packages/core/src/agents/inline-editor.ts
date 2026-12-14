import { z } from "zod";
import type {
  CharacterState,
  NarrativeMode,
  StyleReferenceProfile,
} from "../schemas/index.js";
import { stripInlineThinkBlocks, type LLMGateway } from "../llm/gateway.js";
import { formatFeaturedCharacters } from "../core/context-assembler.js";
import { formatNarrativeModeSystemDirective } from "../core/narrative-mode.js";
import { formatStyleReferenceForPrompt } from "../core/style-reference.js";
import { countChineseWords } from "../quality/text-utils.js";

export const InlineRewriteActionSchema = z.enum([
  "expand",
  "tighten",
  "dialogue",
  "sensory",
  "custom",
]);
export type InlineRewriteAction = z.infer<typeof InlineRewriteActionSchema>;

export const INLINE_REWRITE_PRESETS: Record<
  InlineRewriteAction,
  { label: string; directive: string }
> = {
  expand: {
    label: "扩写细节",
    directive:
      "在保持原事件与人称视角不变的前提下，把概括性描写展开为可感的具体动作、微表情、环境互动与心理潜台词，字数适度扩充约 40%–90%，绝不注水复读或偏离主线。",
  },
  tighten: {
    label: "压精去水",
    directive:
      "删去多余副词、解释性废话、套话与重复铺垫，保留全部关键事实与核心爽点/张力，让句式更干脆有力、信息密度更高（字数适度精简约 20%–45%）。",
  },
  dialogue: {
    label: "打磨对白",
    directive:
      "重点打磨选中片段中的人物对白与交互：去除书面翻译腔和端着讲道理，让每句台词贴合说话人性格、身份与潜台词，穿插克制自然的动作停顿。",
  },
  sensory: {
    label: "增强画面",
    directive:
      "强化感官与电影镜头感：用具体的光影、声音、气味、温度、材质与物件动作呈现氛围，替代抽象形容词与空洞情绪宣告。",
  },
  custom: {
    label: "自定义精修",
    directive: "严格按照下方人类作者的定向修改指令改写选中片段，保持上下文衔接自然。",
  },
};

export interface InlineRewriteInput {
  gateway: LLMGateway;
  chapterNumber: number;
  chapterTitle: string;
  genre: string;
  pov: string;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  narrativeMode?: NarrativeMode;
  characters: CharacterState[];
  featuredCharacters?: string[];
  contextBefore: string;
  selectedText: string;
  contextAfter: string;
  action: InlineRewriteAction;
  instruction?: string;
  rollingBanlist?: string[];
}

export interface InlineRewriteResult {
  rewrittenText: string;
  reasoning?: string;
  wordCountBefore: number;
  wordCountAfter: number;
}

export interface LocatedSelectionSpan {
  startOffset: number;
  endOffset: number;
  matchedText: string;
}

export function locateSelectionSpan(
  body: string,
  selectedText: string,
  startOffset?: number,
  endOffset?: number,
): LocatedSelectionSpan | null {
  if (!selectedText) return null;

  if (
    typeof startOffset === "number" &&
    typeof endOffset === "number" &&
    Number.isInteger(startOffset) &&
    Number.isInteger(endOffset) &&
    startOffset >= 0 &&
    endOffset > startOffset &&
    endOffset <= body.length &&
    body.slice(startOffset, endOffset) === selectedText
  ) {
    return {
      startOffset,
      endOffset,
      matchedText: selectedText,
    };
  }

  const exactIdx = body.indexOf(selectedText);
  if (exactIdx !== -1) {
    return {
      startOffset: exactIdx,
      endOffset: exactIdx + selectedText.length,
      matchedText: selectedText,
    };
  }

  const trimmed = selectedText.trim();
  if (trimmed.length >= 4) {
    const trimmedIdx = body.indexOf(trimmed);
    if (trimmedIdx !== -1) {
      return {
        startOffset: trimmedIdx,
        endOffset: trimmedIdx + trimmed.length,
        matchedText: trimmed,
      };
    }
  }

  return null;
}

const INLINE_EDITOR_SYSTEM_PROMPT = [
  "你是一位中文长篇小说资深特约文字编辑，正在协助人类作者在阅读器中对选中片段做「划词局部精修」。",
  "硬性输出约束：",
  "1. 只输出「替换选中片段」的改写正文，严禁复写上下文、严禁输出章节标题、段落编号、解释说明、修改理由或任何前后缀标签。",
  "2. 严禁使用 Markdown 粗体/斜体符号（** 或 __）或代码块包裹。",
  "3. 严格保持原有叙事人称、时态、核心硬事实、人物性格声线与前后文无缝衔接，不可擅自篡改既定剧情结果。",
  "4. 保持自然活人笔触，禁止堆砌 AI 套话（如“空气仿佛凝固”“瞳孔骤缩”“一丝不易察觉的”等）。",
].join("\n");

export function cleanInlineRewriteOutput(raw: string, selectedText: string): string {
  let text = stripInlineThinkBlocks(raw).content.trim();
  const fenced = text.match(/^```(?:markdown|md|txt)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  // Strip accidental label prefixes like "改写后：" or "【改写结果】"
  text = text
    .replace(/^(?:【?(?:改写结果|改写后|精修后|修改后|替换正文)】?\s*[:：]?\s*\n?)/, "")
    .replace(/^\[P\d+\]\s*/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .trim();

  // If the model wrapped the entire passage in quotes even though original wasn't wrapped
  const origTrimmed = selectedText.trim();
  const wrappedInCornerQuotes =
    text.startsWith("「") &&
    text.endsWith("」") &&
    !origTrimmed.startsWith("「") &&
    !origTrimmed.endsWith("」");
  const wrappedInCurlyQuotes =
    text.startsWith("“") &&
    text.endsWith("”") &&
    !origTrimmed.startsWith("“") &&
    !origTrimmed.endsWith("”");
  if (wrappedInCornerQuotes || wrappedInCurlyQuotes) {
    const inner = text.slice(1, -1).trim();
    if (inner.length > 0 && !inner.includes(text[0]!)) {
      text = inner;
    }
  }

  return text;
}

export async function rewriteParagraphSelection(
  input: InlineRewriteInput,
): Promise<InlineRewriteResult> {
  const preset = INLINE_REWRITE_PRESETS[input.action];
  const featuredIds =
    input.featuredCharacters && input.featuredCharacters.length > 0
      ? input.featuredCharacters
      : input.characters.slice(0, 5).map((c) => c.id);
  const voiceRef =
    input.characters.length > 0
      ? formatFeaturedCharacters(input.characters, featuredIds)
      : "无特殊角色档案，保持当前段落人物自然口吻。";
  const styleRefCue = formatStyleReferenceForPrompt(input.styleReference);

  const customNote = input.instruction?.trim();
  const taskLines = [
    `操作类型：${preset.label} (${input.action})`,
    `基本要求：${preset.directive}`,
    ...(customNote ? [`作者补充指令（最高优先级）：${customNote}`] : []),
  ];

  const userPrompt = [
    `【作品信息】题材：${input.genre}｜视角：${input.pov}｜当前章节：第 ${input.chapterNumber} 章《${input.chapterTitle}》`,
    formatNarrativeModeSystemDirective(input.narrativeMode),
    ...(styleRefCue ? ["", "【参考样章文风锚点】", styleRefCue] : []),
    ...(input.styleGuide.trim()
      ? ["", "【本书文风规范节选】", input.styleGuide.trim().slice(0, 1200)]
      : []),
    ...(input.worldBible.trim()
      ? ["", "【世界观要点节选】", input.worldBible.trim().slice(0, 1000)]
      : []),
    "",
    "【相关角色声线参考】",
    voiceRef,
    ...(input.rollingBanlist && input.rollingBanlist.length > 0
      ? ["", `【近期避用套话词】${input.rollingBanlist.join("、")}`]
      : []),
    "",
    "【本次局部精修任务】",
    ...taskLines,
    "",
    "【上文衔接（仅供参考，切勿复写）】",
    input.contextBefore.trim() || "（此片段位于章首）",
    "",
    "================ 待局部精修的选中片段 ================",
    input.selectedText,
    "====================================================",
    "",
    "【下文衔接（仅供参考，切勿复写）】",
    input.contextAfter.trim() || "（此片段位于章末）",
    "",
    "请直接输出用于原位替换上述选中片段的精修正文（只输出替换片段本身，不附带上下文与任何说明）：",
  ].join("\n");

  const result = await input.gateway.complete({
    role: "lineEditor",
    messages: [
      { role: "system", content: INLINE_EDITOR_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    label: `inlineEditor:${input.action}:ch-${input.chapterNumber}`,
  });

  const rewrittenText = cleanInlineRewriteOutput(result.content, input.selectedText);
  return {
    rewrittenText,
    reasoning: result.reasoningContent,
    wordCountBefore: countChineseWords(input.selectedText),
    wordCountAfter: countChineseWords(rewrittenText),
  };
}
