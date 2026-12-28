import type {
  BookOutline,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  NarrativeMode,
  StyleReferenceProfile,
  WorldLedger,
} from "../schemas/index.js";
import type { ChatMessage } from "../llm/gateway.js";
import {
  formatNarrativeModeRoleDirective,
  formatNarrativeModeSystemDirective,
} from "../core/narrative-mode.js";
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

/** People, facts, start and end, paired with narrative craft & mode guidance. */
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
  const modeWriter = input.narrativeMode
    ? formatNarrativeModeRoleDirective(input.narrativeMode, "writer")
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
        [
          "你是中文小说执笔作家。读者看不到下面这些后台资料，只能看到你写的正文。",
          "写作原则：",
          "1. 用具体动作、神态反应、环境呼吸与有来有往的活人对话推开场面，详略变速，把笔墨留给冲突碰撞与情绪波动的瞬间。",
          "2. 拒绝清单式报数、逐件盘点人物身上的杂物、报告式总结或反复复读同一句口头禅；随身物件仅作防矛盾参考，本章剧情用不到的不必硬写出来。",
          "3. 人物资料里的示范台词仅作语气、句长与口吻参考，严禁一字不差照抄进正文。",
          "4. 直接输出纯正文（不写章节标题、不用 ** 粗体、不加说明）。",
        ].join("\n"),
        ...(world ? [`【世界背景】\n${world}`] : []),
        ...(styleGuideExcerpt ? [`【本书文风参考】\n${styleGuideExcerpt}`] : []),
        ...(styleRefBlock ? [`【参考样章文风锚点】\n${styleRefBlock}`] : []),
        ...(modeSystem ? [modeSystem] : []),
        ...(modeWriter ? [modeWriter] : []),
      ].join("\n\n"),
    },
    {
      role: "user",
      content: [
        `【前情】\n${input.recentSummaries.slice(-3).map((s) => s.summary).join("\n") || "这是第一章"}`,
        ...(input.previousChapterTail ? [`【上一章结尾】\n${input.previousChapterTail}`] : []),
        `【人物（随身物件与示范句仅作防矛盾与语感参考，用不到的不必写，严禁照抄示范原句）】\n${cast
          .map((c) =>
            [
              `${c.name}：${c.personalityCore}。说话${c.speechStyle}。`,
              c.voiceSamples[0] ? `语感参考（勿照抄）：「${c.voiceSamples[0]}」。` : "",
              `当前想要：${c.currentGoal}。`,
              c.inventory.length > 0 ? `随身物件（仅防矛盾参考）：${c.inventory.join("、")}。` : "",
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
        `【第 ${beats.chapterNumber} 章《${beats.title}》】\n从这里开始：${beats.openingBridge ?? beats.beats[0]?.action}\n到这里结束：${beats.chapterHook ?? beats.beats.at(-1)?.action}${deliverables.length > 0 ? `\n本章自然落到的结果：\n${list(deliverables)}` : ""}`,
        ...(input.rewriteGuidance?.trim()
          ? [
              `【作者对本次重写新稿的关键要求（最高优先级，若与上面框架细节有冲突，以这里为准）】\n${input.rewriteGuidance.trim()}`,
            ]
          : []),
        `${povText}写完这一章，${beats.targetWordRange[0]} 到 ${beats.targetWordRange[1]} 字。写法：${DRAFT_ANGLES[angle]}中间怎么发生由你决定。只输出正文，不写标题。`,
      ].join("\n\n"),
    },
  ];
}
