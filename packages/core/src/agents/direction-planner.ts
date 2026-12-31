import { z } from "zod";
import {
  EndingTypeSchema,
  type BookOutline,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type VolumeOutline,
  type WorldLedger,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { formatClosingModeDirective, type VolumeClosingContext } from "../core/closing-mode.js";
import { selectActiveCharactersForContext } from "../core/memory-selector.js";
import { formatOutlineAnchor } from "../core/outline-anchor.js";
import { formatProps } from "../core/prop-ledger.js";
import { stripLateRevealWorldBibleBlocks } from "../core/spoiler-guard.js";

export const CONFLICT_KINDS = [
  "追逐", "对峙", "潜入", "谈判", "欺骗", "抉择", "发现", "失去", "合作", "揭穿", "等待", "求助",
  "交手", "突围", "救援", "试探", "争执", "意外",
] as const;

const ENDING_LABELS: Record<z.infer<typeof EndingTypeSchema>, string> = {
  hook_dialogue: "停在一句话",
  freeze_action: "停在动作中途",
  reveal: "停在新发现",
  reversal: "停在局面翻转",
  quiet_aftermath: "停在事后的安静",
};

export const DirectionChangeSchema = z.object({
  kind: z.enum(["gain", "lose", "learn", "status", "move", "relation"]),
  who: z.string().min(1),
  what: z.string().min(1),
});
export type DirectionChange = z.infer<typeof DirectionChangeSchema>;

export const ChapterDirectionSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  /** What someone does where the protagonist cannot see it */
  offstage: z.string().default(""),
  cast: z.array(z.string().min(1)).min(1),
  place: z.string().min(1),
  conflict: z.enum(CONFLICT_KINDS),
  ending: EndingTypeSchema,
  changes: z.array(DirectionChangeSchema).default([]),
  /** Repetition code noticed and the refill did not cure; shown, not blocked */
  notes: z.array(z.string()).default([]),
});
export type ChapterDirection = z.infer<typeof ChapterDirectionSchema>;

export const FarPointsSchema = z.object({
  reason: z.string().min(1),
  ending: z.string().min(1),
  volumes: z
    .array(
      z.object({
        volumeNumber: z.number().int().positive(),
        goal: z.string().min(1),
        climax: z.string().min(1),
        keyTurningPoint: z.string().min(1),
      }),
    )
    .default([]),
});
export type FarPoints = z.infer<typeof FarPointsSchema>;

const DirectionBatchSchema = z.object({
  directions: z.array(ChapterDirectionSchema).min(1).transform((d) => d.slice(0, 4)),
  farPoints: FarPointsSchema.nullish(),
});

export interface RecentPattern {
  chapterNumber: number;
  conflict: string;
  ending: string;
  place: string;
}

const CHANGE_LABELS: Record<DirectionChange["kind"], string> = {
  gain: "得到",
  lose: "失去或用掉",
  learn: "得知",
  status: "处境变化：",
  move: "前往",
  relation: "人际关系变化：",
};
export const formatChange = (c: DirectionChange) => `${c.who}${CHANGE_LABELS[c.kind]}${c.what}`;

const mentions = (a: string, b: string) => a.includes(b) || b.includes(a);

/** Contradictions with the ledger. A direction with any of these is never shown. */
export function findDirectionFactIssues(
  d: ChapterDirection,
  characters: readonly CharacterState[],
  ledger?: WorldLedger | null,
): string[] {
  const find = (ref: string) =>
    characters.find((c) => c.id === ref || c.name === ref || c.aliases.includes(ref));
  const issues: string[] = [];
  for (const ref of new Set([...d.cast, ...d.changes.map((c) => c.who)])) {
    if (find(ref)?.status === "dead") issues.push(`${ref}已经死了，不能出场`);
  }
  for (const c of d.changes) {
    if (c.kind !== "lose") continue;
    const who = find(c.who);
    if (!who) continue;
    const names = [who.name, ...who.aliases];
    // Something gained in the same chapter can also be lost in it
    const held = [
      ...who.inventory,
      ...(ledger?.props ?? [])
        .filter((p) => p.holdings.some((h) => names.some((n) => h.place.includes(n))))
        .map((p) => p.item),
      ...d.changes.filter((g) => g.kind === "gain" && find(g.who) === who).map((g) => g.what),
    ];
    if (!held.some((h) => mentions(h, c.what))) issues.push(`${c.who}手里没有「${c.what}」`);
  }
  return issues;
}

/** Same kind of conflict, ending or place as recent chapters, compared as data. */
export function findRepetition(d: ChapterDirection, recent: readonly RecentPattern[]): string[] {
  const last = (n: number) => recent.slice(-n);
  const notes: string[] = [];
  const sameConflict = last(4).find((r) => r.conflict === d.conflict);
  if (sameConflict) notes.push(`第 ${sameConflict.chapterNumber} 章也是“${d.conflict}”`);
  const sameEnding = last(2).find((r) => r.ending === d.ending);
  if (sameEnding) notes.push(`第 ${sameEnding.chapterNumber} 章的结尾也是“${ENDING_LABELS[d.ending]}”`);
  if (last(3).length === 3 && last(3).every((r) => mentions(r.place, d.place))) {
    notes.push(`连续三章都在「${d.place}」收尾`);
  }
  return notes;
}

export interface ProposeDirectionsInput {
  gateway: LLMGateway;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  chapterNumber: number;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  recentSummaries: ChapterSummary[];
  recentBeats: ChapterBeats[];
  previousChapterTail?: string;
  worldLedger?: WorldLedger | null;
  worldBible?: string;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
  /** Titles and summaries the reader already turned down for this chapter */
  rejected: string[];
  /** Optional guidance provided by the author when asking for a new batch of directions */
  redoGuidance?: string;
  /** Also look at the ending and big turns again, in light of what was actually written */
  reviewFarPoints: boolean;
}

function buildHint(count: number, review: boolean, kinds: readonly string[], endings: readonly string[]): string {
  return `{
  "directions": [
    {
      "title": "十字以内",
      "summary": "两三句话：谁做了什么，撞上了什么，局面变成什么样，本卷目标因此往前走了哪一步",
      "offstage": "主角看不到的地方，谁在做什么；没有就留空",
      "cast": ["出场人物姓名"],
      "place": "本章结束的地点",
      "conflict": "${kinds.join(" | ")}",
      "ending": "${endings.join(" | ")}",
      "changes": [{ "kind": "gain | lose | learn | status | move | relation", "who": "姓名", "what": "什么东西、什么事或什么状态；物品沿用原名" }]
    }
  ]${
    review
      ? `,
  "farPoints": { "reason": "为什么要改", "ending": "结局", "volumes": [{ "volumeNumber": 1, "goal": "", "climax": "", "keyTurningPoint": "" }] }`
      : ""
  }
}
directions 给 ${count} 个。${review ? "farPoints 不需要改就填 null。" : ""}`;
}

export async function proposeDirections(
  input: ProposeDirectionsInput,
): Promise<{ directions: ChapterDirection[]; farPoints?: FarPoints; reasoning?: string }> {
  const { chapterNumber, volumeOutline, bookOutline } = input;
  const recent: RecentPattern[] = input.recentBeats.map((b) => ({
    chapterNumber: b.chapterNumber,
    conflict: b.conflictPattern,
    ending: b.endingType,
    place: b.chapterContract?.endLocation ?? b.beats.at(-1)?.sceneLocation ?? "",
  }));
  const kinds = CONFLICT_KINDS.filter((k) => !recent.slice(-4).some((r) => r.conflict === k));
  const endings = EndingTypeSchema.options.filter((e) => !recent.slice(-2).some((r) => r.ending === e));

  const { detailed } = selectActiveCharactersForContext({
    characters: input.characters,
    currentChapter: chapterNumber,
    queryTexts: input.recentSummaries.slice(-3).map((s) => s.summary),
    maxDetailed: 10,
  });
  const names = new Map(input.characters.map((c) => [c.id, c.name]));
  const people = detailed.map((c) =>
    [
      `- ${c.name}（${c.status}）在${c.location}${c.inventory.length ? `，随身要紧物：${c.inventory.join("、")}` : ""}`,
      `  想要：${c.currentGoal}｜目前的性子：${c.personalityCore}`,
      ...(c.inner ? [`  心里：${c.inner}`] : []),
      ...(c.growth?.length ? [`  变化：${c.growth.slice(-3).map((g) => `${g.cause}，${g.change}`).join("；")}`] : []),
      ...(c.knownFacts.length ? [`  知道：${c.knownFacts.slice(-5).join("；")}`] : []),
      ...(Object.keys(c.relationships).length
        ? [`  关系：${Object.entries(c.relationships).slice(-5).map(([k, v]) => `${names.get(k) ?? k}=${v}`).join("；")}`]
        : []),
    ].join("\n"),
  );
  const open = input.foreshadowing.filter((f) => f.status === "open" || f.status === "hinted").slice(-10);
  const offstage = input.recentBeats.filter((b) => b.offstage).slice(-5);
  const props = formatProps(input.worldLedger?.props);
  const worldSnippet = input.worldBible?.trim()
    ? stripLateRevealWorldBibleBlocks(input.worldBible, {
        audience: "outliner",
        currentVolumeNumber: volumeOutline.volumeNumber,
        totalVolumes: bookOutline.volumes.length,
      }).slice(0, 1200)
    : "";
  const closing = input.closingContext && formatClosingModeDirective(input.closingContext, "writer");

  const context = [
    `【大纲】\n${formatOutlineAnchor(bookOutline, volumeOutline.volumeNumber, chapterNumber)}`,
    ...(worldSnippet ? [`【世界氛围与舞台】\n${worldSnippet}`] : []),
    `【已经写到】\n${input.recentSummaries.slice(-6).map((s) => `第${s.chapterNumber}章：${s.summary}`).join("\n") || "还没开始，这是第一章"}`,
    ...(input.previousChapterTail ? [`【上一章结尾】\n${input.previousChapterTail.slice(-600)}`] : []),
    `【人物】\n${people.join("\n")}`,
    ...(offstage.length ? [`【主角还不知道的事】\n${offstage.map((b) => `- 第${b.chapterNumber}章：${b.offstage}`).join("\n")}`] : []),
    ...(props ? [`【关键物件去向】\n${props}`] : []),
    ...(open.length ? [`【没收的伏笔】\n${open.map((f) => `- ${f.summary}`).join("\n")}`] : []),
    ...(recent.length
      ? [`【最近几章的样子，换个花样】\n${recent.map((r) => `- 第${r.chapterNumber}章：${r.conflict}，在${r.place}收尾`).join("\n")}`]
      : []),
    ...(input.rejected.length ? [`【作者已经否掉的走向】\n${input.rejected.map((r) => `- ${r}`).join("\n")}`] : []),
    ...(input.redoGuidance?.trim()
      ? [`【作者希望这批新走向重点考虑（优先满足）】\n${input.redoGuidance.trim()}`]
      : []),
    ...(closing ? [closing] : []),
    ...(input.directorDirectivesText?.trim() ? [`【作者要求，优先满足】\n${input.directorDirectivesText.trim()}`] : []),
  ].join("\n\n");

  const ask = (count: number, review: boolean, extra: string) => {
    const hint = buildHint(count, review, kinds, endings);
    return generateStructured({
      gateway: input.gateway,
      role: "outliner",
      messages: [
        {
          role: "system",
          content:
            "你和作者一起构思小说的下一章。大纲定了这本书往哪里走，每个走向都要把本卷目标往前推一步，朝本卷高潮和全书结局靠近；走向之间不同的是怎么走，不是往哪走。只用大纲、人物现状和已经写出来的内容去想，各走向里施压和应对的方式不能相同。已经写出来的就是事实。只输出 JSON。",
        },
        { role: "user", content: context },
        {
          role: "user",
          content: `为第 ${chapterNumber} 章给出 ${count} 个走向，都沿着大纲，但走法要真的不同。每个走向顺带写明会改变哪些事实。${review ? "另外核对大纲：只有已经写出来的内容让原定的结局或转折走不通了，才在 farPoints 里提修改，否则填 null。" : ""}${extra}\n${hint}`,
        },
      ],
      schema: DirectionBatchSchema,
      schemaHint: hint,
      label: `directions:ch-${chapterNumber}${extra ? ":refill" : ""}`,
    });
  };

  const first = await ask(4, input.reviewFarPoints, "");
  const good: ChapterDirection[] = [];
  const repeated: ChapterDirection[] = [];
  const problems: string[] = [];
  const sort = (batch: ChapterDirection[]) => {
    for (const d of batch) {
      const facts = findDirectionFactIssues(d, input.characters, input.worldLedger);
      if (facts.length > 0) {
        problems.push(`《${d.title}》：${facts.join("；")}`);
        continue;
      }
      const notes = findRepetition(d, recent);
      if (notes.length > 0) {
        problems.push(`《${d.title}》：${notes.join("；")}`);
        repeated.push({ ...d, notes });
      } else good.push({ ...d, notes: [] });
    }
  };
  sort(first.data.directions);
  if (good.length < 4) {
    const taken = good.map((d) => `《${d.title}》`).join("、");
    const refill = await ask(
      4 - good.length,
      false,
      `\n还差 ${4 - good.length} 个。${problems.length ? `这些不能用：\n${problems.join("\n")}` : ""}${taken ? `\n已经有了${taken}，不要重复。` : ""}`,
    );
    sort(refill.data.directions);
  }
  const directions = [...good, ...repeated].slice(0, 4);
  if (directions.length === 0) {
    throw new Error(`第 ${chapterNumber} 章没有可用的走向，都和已写的事实冲突：${problems.join("；")}`);
  }
  return {
    directions,
    ...(first.data.farPoints ? { farPoints: first.data.farPoints } : {}),
    reasoning: first.reasoningContent,
  };
}
