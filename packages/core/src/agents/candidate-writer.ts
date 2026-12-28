import type {
  BookOutline,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  WorldLedger,
} from "../schemas/index.js";
import type { ChatMessage } from "../llm/gateway.js";
import { formatProps } from "../core/prop-ledger.js";
import { stripLateRevealWorldBibleBlocks } from "../core/spoiler-guard.js";

export interface CandidatePromptInput {
  beats: ChapterBeats;
  worldBible: string;
  bookOutline: BookOutline;
  characters: CharacterState[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  worldLedger?: WorldLedger | null;
  closingDirective?: string | null;
  directorDirectivesText?: string;
  /** Key instructions supplied by the author when regenerating a fresh batch of drafts */
  rewriteGuidance?: string;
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

/** People, facts, start and end. No sample passages: imitating them makes chapters sound alike. */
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
  });
  const props = formatProps(input.worldLedger?.props);
  const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
  const deliverables = beats.chapterContract?.requiredDeliverables ?? [];
  const facts = beats.contextGrounding ?? [];

  return [
    {
      role: "system",
      content: [
        "你是小说作者。读者不知道下面这些资料，只能看到你写的正文。",
        world,
      ].join("\n\n"),
    },
    {
      role: "user",
      content: [
        `【前情】\n${input.recentSummaries.slice(-3).map((s) => s.summary).join("\n") || "这是第一章"}`,
        ...(input.previousChapterTail ? [`【上一章结尾】\n${input.previousChapterTail}`] : []),
        `【人物】\n${cast
          .map((c) =>
            [
              `${c.name}：${c.personalityCore}。说话${c.speechStyle}，比如「${c.voiceSamples[0] ?? ""}」。`,
              `想要：${c.currentGoal}。带着：${c.inventory.join("、") || "无"}。`,
              c.inner ? `心里：${c.inner}。` : "",
              c.growth?.length ? `最近${c.growth.at(-1)!.cause}，${c.growth.at(-1)!.change}。` : "",
              c.knownFacts.length > 0 ? `知道：${c.knownFacts.slice(-4).join("；")}。` : "",
            ].join(""),
          )
          .join("\n")}`,
        ...(props ? [`【道具现状】\n${props}`] : []),
        ...(facts.length > 0 ? [`【不能违背的事实】\n${list(facts)}`] : []),
        ...(beats.secretsDoNotRevealYet.length > 0
          ? [`【还不能揭开】\n${list(beats.secretsDoNotRevealYet)}`]
          : []),
        ...(input.closingDirective ? [input.closingDirective] : []),
        ...(input.directorDirectivesText?.trim()
          ? [`【作者要求，优先满足】\n${input.directorDirectivesText.trim()}`]
          : []),
        `【第 ${beats.chapterNumber} 章《${beats.title}》】\n从这里开始：${beats.openingBridge ?? beats.beats[0]?.action}\n到这里结束：${beats.chapterHook ?? beats.beats.at(-1)?.action}${deliverables.length > 0 ? `\n结束前要成真：\n${list(deliverables)}` : ""}`,
        ...(input.rewriteGuidance?.trim()
          ? [
              `【作者对本次重写新稿的关键要求（最高优先级，若与上面框架细节有冲突，以这里为准）】\n${input.rewriteGuidance.trim()}`,
            ]
          : []),
        `用${beats.povCharacter}的视角写完这一章，${beats.targetWordRange[0]} 到 ${beats.targetWordRange[1]} 字。写法：${DRAFT_ANGLES[angle]}中间怎么发生由你决定。只输出正文，不写标题。`,
      ].join("\n\n"),
    },
  ];
}
