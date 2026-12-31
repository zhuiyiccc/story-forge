import type {
  BookOutline,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  NarrativeMode,
  StyleReferenceProfile,
  WorldLedger,
} from "../schemas/index.js";
import { stripInlineThinkBlocks, type ChatMessage } from "../llm/gateway.js";
import { formatNarrativeModeSystemDirective } from "../core/narrative-mode.js";
import { formatOutlineAnchor } from "../core/outline-anchor.js";
import { formatProps } from "../core/prop-ledger.js";
import { stripLateRevealWorldBibleBlocks } from "../core/spoiler-guard.js";
import { formatStyleReferenceForPrompt } from "../core/style-reference.js";

export interface CandidatePromptInput {
  beats: ChapterBeats;
  worldBible: string;
  bookOutline: BookOutline;
  characters: CharacterState[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  worldLedger?: WorldLedger | null;
  styleGuide?: string;
  styleReference?: StyleReferenceProfile | null;
  narrativeMode?: NarrativeMode;
  pov?: "third_limited" | "first_person";
  closingDirective?: string | null;
  directorDirectivesText?: string;
  /** Key instructions supplied by the author when regenerating a fresh batch of drafts */
  rewriteGuidance?: string;
  /** The version being replaced, when an already committed chapter is rewritten */
  previousDraft?: string;
}

/** Different ways into the same chapter, so the drafts differ in more than wording. */
export const DRAFT_ANGLES = [
  "从开场局面写起，顺着时间走。",
  "从冲突已经开始的那一刻写起，前面的事在过程里带出来。",
  "先让另一个人的动作或一句话占住开头，视角人物随后才反应过来。",
  "从一段对话的中途写起。",
  "从一件具体的东西写起，让它牵出这一章的事。",
] as const;

/** Ways in the last chapters did not use come first. */
export function chooseAngles(count: number, recentlyUsed: readonly number[]): number[] {
  const all = DRAFT_ANGLES.map((_, i) => i);
  return [...all.filter((i) => !recentlyUsed.includes(i)), ...all.filter((i) => recentlyUsed.includes(i))].slice(0, count);
}

const formatBeat = (b: ChapterBeats["beats"][number]) =>
  `${b.order}.（${b.sceneLocation}｜${b.characters.join("、")}）${b.action}${b.obstacle ? `；阻力：${b.obstacle}` : ""}${b.turn ? `；转折：${b.turn}` : ""} → ${b.delta}`;

/** The outline and this chapter's beats, people and facts, plus the book's own style and mode. */
export function buildCandidateMessages(input: CandidatePromptInput, angle: number): ChatMessage[] {
  const { beats } = input;
  const refs = new Set([beats.povCharacter, ...beats.featuredCharacters]);
  const cast = input.characters.filter(
    (c) => refs.has(c.id) || refs.has(c.name) || c.aliases.some((a) => refs.has(a)),
  );
  const world = stripLateRevealWorldBibleBlocks(input.worldBible, {
    audience: "writer",
    currentVolumeNumber: beats.volumeNumber,
    totalVolumes: input.bookOutline.volumes.length,
  }).trim();
  const styleGuideExcerpt = input.styleGuide?.trim().slice(0, 1400) ?? "";
  const styleRefBlock = formatStyleReferenceForPrompt(input.styleReference);
  const modeSystem = input.narrativeMode
    ? formatNarrativeModeSystemDirective(input.narrativeMode)
    : "";
  const props = formatProps(input.worldLedger?.props);
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
  const deliverables = beats.chapterContract?.requiredDeliverables ?? [];
  const facts = beats.contextGrounding ?? [];
  const povText =
    input.pov === "first_person"
      ? `以${beats.povCharacter}的第一人称（「我」）视角`
      : `用${beats.povCharacter}的第三人称限知视角`;

  return [
    {
      role: "system",
      content: [
        // Kept short on purpose: every extra rule made the drafts more alike, not better.
        "你是中文小说作家。下面的资料读者看不到，他们只能看到你写的正文。写一场让人身临其境的戏：人物先有感受，再有动作，最后才轮到判断；他在乎的东西，要让读者也跟着在乎。情节照【本章细纲】走，按顺序写到每一个情节点，不漏、不改、不另加事件；你要发挥的是对话、动作、感受和细节。其他资料是背景，本章用不到的不必写。只输出正文，不加标题、粗体或说明。",
        `【大纲（只用来把握方向，以后的事不能提前写出来）】\n${formatOutlineAnchor(input.bookOutline, beats.volumeNumber, beats.chapterNumber)}`,
        ...(world ? [`【世界背景】\n${world}`] : []),
        ...(styleGuideExcerpt ? [`【本书文风参考】\n${styleGuideExcerpt}`] : []),
        ...(styleRefBlock ? [`【参考样章文风锚点】\n${styleRefBlock}`] : []),
        ...(modeSystem ? [modeSystem] : []),
      ].join("\n\n"),
    },
    {
      role: "user",
      content: [
        `【前情】\n${input.recentSummaries.slice(-3).map((s) => s.summary).join("\n") || "这是第一章"}`,
        ...(input.previousChapterTail ? [`【上一章结尾】\n${input.previousChapterTail}`] : []),
        `【人物（随身物件仅作防矛盾参考，用不到的不必写）】\n${cast
          .map((c) =>
            [
              `${c.name}：${c.personalityCore}。说话${c.speechStyle}。`,
              `当前想要：${c.currentGoal}。`,
              c.inventory.length > 0 ? `随身物件：${c.inventory.join("、")}。` : "",
              c.inner ? `心里：${c.inner}。` : "",
              c.growth?.length ? `最近${c.growth.at(-1)!.cause}，${c.growth.at(-1)!.change}。` : "",
              c.knownFacts.length > 0 ? `已知：${c.knownFacts.slice(-4).join("；")}。` : "",
            ]
              .filter(Boolean)
              .join(""),
          )
          .join("\n")}`,
        ...(props ? [`【关键物件去向】\n${props}`] : []),
        ...(facts.length > 0 ? [`【不能违背的前情约束】\n${list(facts)}`] : []),
        ...(beats.secretsDoNotRevealYet.length > 0
          ? [`【还不能揭开】\n${list(beats.secretsDoNotRevealYet)}`]
          : []),
        ...(input.closingDirective ? [input.closingDirective] : []),
        ...(input.directorDirectivesText?.trim()
          ? [`【作者要求，优先满足】\n${input.directorDirectivesText.trim()}`]
          : []),
        `【本章细纲：第 ${beats.chapterNumber} 章《${beats.title}》】\n${beats.outlineStep ? `这一章要推进的：${beats.outlineStep}\n` : ""}从这里开始：${beats.openingBridge ?? beats.beats[0]?.action}\n${beats.beats.map(formatBeat).join("\n")}\n到这里结束：${beats.chapterHook ?? beats.beats.at(-1)?.action}${deliverables.length > 0 ? `\n本章自然落到的结果：\n${list(deliverables)}` : ""}`,
        ...(input.previousDraft ? [`【要改写的旧稿】\n${input.previousDraft}`] : []),
        ...(input.rewriteGuidance?.trim()
          ? [
              `【作者对本次重写新稿的关键要求（最高优先级，若与上面框架细节有冲突，以这里为准）】\n${input.rewriteGuidance.trim()}`,
            ]
          : []),
        `${povText}写完这一章，${beats.targetWordRange[0]} 到 ${beats.targetWordRange[1]} 字，不能少于 ${beats.targetWordRange[0]} 字：把场面写足，别一笔带过。写法：${DRAFT_ANGLES[angle]}只输出正文，不写标题。`,
      ].join("\n\n"),
    },
  ];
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
