import { z } from "zod";
import {
  EmotionalBeatSchema,
  type BookOutline,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type NovelConfig,
  type VolumeOutline,
  type WorldLedger,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { formatClosingModeDirective, type VolumeClosingContext } from "../core/closing-mode.js";
import { formatOutlineAnchor } from "../core/outline-anchor.js";
import { formatProps } from "../core/prop-ledger.js";
import { findMoneyTerms, isMoneyStory, rejectOnce } from "../quality/money-focus.js";
import type { BeatsRedo } from "../core/orchestrator/beats-stage.js";
import { formatChange, type ChapterDirection } from "./direction-planner.js";

/** A situation, not prose: handed finished sentences, every draft copies them word for word. */
const Situation = z
  .string()
  .min(1)
  .max(90, "只用一两句话说明局面，不超过 90 字")
  .refine((s) => !/[“”「」]/.test(s), "只写局面，不要写台词或引文");

const FrameBeatSchema = z.object({
  place: z.string().min(1),
  who: z.array(z.string().min(1)).min(1),
  action: Situation,
  obstacle: z.string().default(""),
  result: Situation,
});

/** The chapter's outline: what happens, in order. How it reads on the page is the Writer's job. */
export const ChapterFrameSchema = z.object({
  title: z.string().min(1),
  povCharacter: z.string().min(1),
  featuredCharacters: z.array(z.string().min(1)).min(1),
  emotionalBeat: EmotionalBeatSchema.default("buildup"),
  startLocation: z.string().min(1),
  start: Situation,
  endLocation: z.string().min(1),
  end: Situation,
  /** Which step of the volume goal this chapter takes */
  outlineStep: z.string().min(1),
  beats: z.array(FrameBeatSchema).min(3).max(6, "最多 6 个情节点，合并相邻的次要情节"),
  mustHappen: z.array(z.string().min(1)).min(1).transform((a) => a.slice(0, 3)),
  /** The agreed changes once the author's own words have corrected them */
  changes: z.array(z.string().min(1)).nullish(),
  facts: z.array(z.string().min(1)).default([]).transform((a) => a.slice(0, 6)),
  secrets: z.array(z.string().min(1)).default([]).transform((a) => a.slice(0, 4)),
});
export type ChapterFrame = z.infer<typeof ChapterFrameSchema>;

const FRAME_HINT = `{
  "title": "章节名",
  "povCharacter": "视角人物",
  "featuredCharacters": ["出场人物姓名"],
  "emotionalBeat": "buildup | payoff | reversal | breather | climax_closure",
  "startLocation": "开场地点",
  "start": "开场时的局面，一两句，承接上一章结尾；第一章从选定走向里最有戏的处境开场",
  "endLocation": "结束地点",
  "end": "结束时局面变成了什么样，一两句；不写台词，不写最后的画面",
  "outlineStep": "本章把本卷目标推进到哪一步，一句话",
  "beats": [
    { "place": "地点", "who": ["在场人物"], "action": "谁为了什么做了什么", "obstacle": "谁或什么事拦着，没有就留空", "result": "局面因此变成什么样" }
  ],
  "mustHappen": ["本章结束前在故事里自然落地的 1–3 个结果（用平实剧情话写，不要写成「状态变为」「关系变化：」这类系统术语）"],
  "facts": ["本章剧情直接用到的、前面已写过的少数关键前提（最多 4 条；第一章若无已写前情可直接留空数组 []，严禁把人物身上的随身物品清单照抄进来）"],
  "secrets": ["本章不能揭开的秘密"]
}`;

export interface PlanFrameInput {
  gateway: LLMGateway;
  config: NovelConfig;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  chapterNumber: number;
  characters: CharacterState[];
  /** What the author chose; several are to be combined, and the note may stand alone */
  directions: ChapterDirection[];
  note: string;
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  worldLedger?: WorldLedger | null;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
  /** The author asked for a different outline of the same direction */
  redo?: BeatsRedo | null;
}

export async function planChapterFrame(
  input: PlanFrameInput,
): Promise<{ beats: ChapterBeats; reasoning?: string }> {
  const { chapterNumber, volumeOutline } = input;
  const { directions, note } = input;
  const offstage = directions.map((d) => d.offstage).filter(Boolean).join("；");
  const planned = directions.flatMap((d) => d.changes.map(formatChange));
  const chosenText = [note, ...directions.flatMap((d) => [d.summary, d.offstage, ...d.cast])].join(" ");
  const named = input.characters.filter((c) => [c.name, ...c.aliases].some((n) => n && chosenText.includes(n)));
  const people = named.length > 0 ? named : input.characters.filter((c) => c.role === "protagonist" || c.role === "major");
  const props = formatProps(input.worldLedger?.props);
  const closing = input.closingContext && formatClosingModeDirective(input.closingContext, "writer");

  // Money is the subject only if the author said so, in the premise or by choosing such a direction.
  const aboutMoney =
    isMoneyStory(
      input.config.premise,
      input.config.genre,
      input.config.title,
      note,
      input.directorDirectivesText,
    ) || directions.some((d) => findMoneyTerms(`${d.title}${d.summary}`).length >= 2);

  const result = await generateStructured({
    gateway: input.gateway,
    role: "outliner",
    messages: [
      {
        role: "system",
        content:
          "你为小说的下一章写细纲。依据只有大纲、作者选定的走向和已经写过的内容：把走向拆成 4–6 个情节点，按发生顺序排列，前一个的结果引出后一个，从 start 走到 end，并把本卷目标往前推一步。只写发生什么，不写台词、画面和文字怎么写，也不要把随身物品抄成 facts 清单。只输出 JSON。",
      },
      {
        role: "user",
        content: [
          `【大纲（以后的卷和结局只用来定方向，本章不要提前揭开）】\n${formatOutlineAnchor(input.bookOutline, volumeOutline.volumeNumber, chapterNumber)}`,
          `【作者选定的走向${directions.length > 1 ? "，合成一章" : ""}】\n${directions.map((d) => d.summary).join("\n") || "作者只写了下面这句"}`,
          ...(planned.length ? [`【本章预计产生的剧情变化（写进 mustHappen 时请转成自然剧情结果，勿照抄系统标签）】\n${planned.map((c) => `- ${c}`).join("\n")}`] : []),
          // On its own and last: buried among the directions, a correction was only half obeyed.
          ...(note ? [`【作者补充，和上面任何一处不一样都以这句为准】${note}`] : []),
          ...(offstage ? [`【主角看不到，本章不能点破】${offstage}`] : []),
          `【前情】\n${input.recentSummaries.slice(-4).map((s) => `第${s.chapterNumber}章：${s.summary}`).join("\n") || "这是第一章"}`,
          ...(input.previousChapterTail ? [`【上一章结尾】\n${input.previousChapterTail}`] : []),
          `【人物现状（背景防错参考，不要把随身物品清单抄进 facts）】\n${people.map((c) => `- ${c.name}（${c.status}）｜在${c.location}${c.inventory.length ? `｜随身：${c.inventory.join("、")}` : ""}｜想要：${c.currentGoal}`).join("\n")}`,
          ...(props ? [`【关键物件去向】\n${props}`] : []),
          ...(closing ? [closing] : []),
          ...(input.directorDirectivesText?.trim()
            ? [`【作者要求，优先满足】\n${input.directorDirectivesText.trim()}`]
            : []),
          ...(note
            ? ["另外输出 \"changes\": 按作者补充改正后的【本章会改变】，字符串数组，不成立的删掉。start、end、beats、mustHappen、facts 也都不能和作者补充矛盾。"]
            : []),
          ...(input.redo
            ? [
                `【作者没要上一版细纲，换一种安排】\n${input.redo.previous.map((a) => `- ${a}`).join("\n")}${input.redo.guidance ? `\n作者的要求（优先满足）：${input.redo.guidance}` : ""}`,
              ]
            : []),
          `请为第 ${chapterNumber} 章输出：\n${FRAME_HINT}`,
        ].join("\n\n"),
      },
    ],
    schema: aboutMoney
      ? ChapterFrameSchema
      : rejectOnce(ChapterFrameSchema, (f) =>
          findMoneyTerms(f.start).length > 0
            ? ["start 落在钱上了：改从选定走向里的冲突或异常开场，不提欠款、催款和金额。"]
            : [],
        ),
    schemaHint: FRAME_HINT,
    label: `frame:ch-${chapterNumber}`,
  });

  // Before anything is written these can only be background from the character cards, not facts to
  // defend. Later chapters keep them: there a repaid debt is a real constraint.
  if (!aboutMoney && input.recentSummaries.length === 0) {
    result.data.facts = result.data.facts.filter((f) => findMoneyTerms(f).length === 0);
  }

  const agreedChanges = (note && result.data.changes) || planned;

  return {
    beats: {
      ...frameToBeats(result.data, {
        chapterNumber,
        volumeNumber: volumeOutline.volumeNumber,
        conflictPattern: directions[0]?.conflict ?? "自定",
        endingType: directions[0]?.ending ?? "reveal",
        targetWords: input.config.style.targetWords,
      }),
      ...(offstage ? { offstage } : {}),
      ...(agreedChanges.length ? { agreedChanges } : {}),
    },
    reasoning: result.reasoningContent,
  };
}

/** Stored as ChapterBeats so the editor, Archivist and exports need no second format. */
export function frameToBeats(
  frame: ChapterFrame,
  meta: {
    chapterNumber: number;
    volumeNumber: number;
    conflictPattern: string;
    endingType: ChapterBeats["endingType"];
    targetWords: { min: number; max: number };
  },
): ChapterBeats {
  return {
    chapterNumber: meta.chapterNumber,
    volumeNumber: meta.volumeNumber,
    title: frame.title,
    povCharacter: frame.povCharacter,
    // Required by the shared format; each draft takes its own way in.
    openingType: "action",
    endingType: meta.endingType,
    emotionalBeat: frame.emotionalBeat,
    conflictPattern: meta.conflictPattern,
    openingBridge: frame.start,
    chapterHook: frame.end,
    outlineStep: frame.outlineStep,
    chapterContract: {
      endLocation: frame.endLocation,
      allowsSceneJump: true,
      nextChapterHandoffStatus: "aligned",
      handoffNote: frame.end,
      requiredDeliverables: frame.mustHappen,
    },
    forbiddenClosingMotifs: [],
    featuredCharacters: frame.featuredCharacters,
    contextGrounding: frame.facts,
    beats: frame.beats.map((b, i) => ({
      order: i + 1,
      sceneLocation: b.place,
      characters: b.who,
      action: b.action,
      ...(b.obstacle ? { obstacle: b.obstacle } : {}),
      delta: b.result,
    })),
    doNotRecap: [],
    secretsDoNotRevealYet: frame.secrets,
    foreshadowingToPlant: [],
    foreshadowingToAdvanceOrResolve: [],
    targetWordRange: [meta.targetWords.min, meta.targetWords.max],
  };
}
