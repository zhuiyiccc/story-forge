import { z } from "zod";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  OutlineConflictSchema,
  type ChapterBeats,
  type CharacterState,
  type OutlineConflict,
  type PropTrack,
} from "../schemas/index.js";

/**
 * Catches contradictions in chapter beats before any prose is written. A contradictory outline
 * cannot be drafted consistently, and prose-level review can only patch the symptoms.
 */

/** Zero-token arithmetic check of the prop table declared by the Outliner. */
export function validatePropTracks(tracks: PropTrack[], beatCount: number): string[] {
  const errors: string[] = [];
  for (const track of tracks) {
    let previousTotal: number | undefined;
    let previousBeat = -1;
    for (const state of track.states) {
      const total = state.holdings.reduce((sum, h) => sum + h.count, 0);
      const at = state.afterBeat === 0 ? "开章时" : `第 ${state.afterBeat} 拍后`;
      if (state.afterBeat > beatCount) {
        errors.push(`道具「${track.item}」：${at}超出本章节拍数（共 ${beatCount} 拍）`);
      }
      if (state.afterBeat <= previousBeat) {
        errors.push(`道具「${track.item}」：states 必须按 afterBeat 从小到大排列且不重复`);
      }
      if (previousTotal === undefined) {
        if (state.afterBeat !== 0) {
          errors.push(`道具「${track.item}」：第一条 states 必须是 afterBeat=0（开章时）的分布`);
        }
      } else if (total !== previousTotal + state.totalChange) {
        errors.push(
          `道具「${track.item}」数量对不上：之前共 ${previousTotal}${track.unit}，新出现/损毁 ${state.totalChange}，应为 ${previousTotal + state.totalChange}${track.unit}，但${at}各处合计 ${total}${track.unit}。请同时改正 propTracks 与对应节拍的文字`,
        );
      }
      previousTotal = total;
      previousBeat = state.afterBeat;
    }
  }
  return errors;
}

export function formatPropTracksForPrompt(tracks?: PropTrack[]): string {
  if (!tracks || tracks.length === 0) return "";
  const lines = tracks.map((track) => {
    const states = track.states.map((state) => {
      const where = state.holdings
        .filter((h) => h.count > 0)
        .map((h) => `${h.place} ${h.count}${track.unit}`)
        .join("、");
      return `${state.afterBeat === 0 ? "开章" : `第${state.afterBeat}拍后`}：${where || "无"}`;
    });
    return `  - ${track.item}｜${states.join(" → ")}`;
  });
  return `【道具流转表（总数必须一致；正文若明确写出合理的位置转移，不算矛盾）】\n${lines.join("\n")}`;
}

const OutlineConflictReportSchema = z.object({
  // Required on purpose: an off-format answer must not read as "no conflicts".
  conflicts: z.array(OutlineConflictSchema),
});

const CHECK_HINT = `{
  "conflicts": [
    { "beatOrders": [<涉及的节拍序号>], "problem": "具体哪两处说法不能同时成立", "fix": "最小改法" }
  ]
}`;

const CHECK_SYSTEM_PROMPT = `你是小说细纲逻辑校对。正文还没写，你的任务是找出细纲里不可能同时成立的说法。

逐项核对：
1. 可计数道具：按节拍顺序逐拍重算数量与所在位置（交给别人的就不在自己手里），并核对道具流转表。
2. 人物位置与在场：不在场的人不能说话或目击，换地点要有过程。
3. 时间先后：伤势、天色、约定时间前后一致。
4. 认知边界：角色不能知道没见过、没听过的事。
5. 开章状态与上一章结尾、人物随身物品一致。

开章人物状态与上一章结尾是既定事实，fix 只能改本章细纲；与下一章计划是否衔接不在检查范围。
只报确定的矛盾，说明是哪两处冲突。节奏、文风、可以由正文自然补足的省略都不算矛盾。没有矛盾就返回空数组。严格输出合法纯 JSON。`;

export async function findOutlineConflicts(input: {
  gateway: LLMGateway;
  beats: ChapterBeats;
  characters: CharacterState[];
  previousChapterTail?: string;
}): Promise<OutlineConflict[]> {
  const { beats } = input;
  const featured = new Set([
    ...beats.featuredCharacters,
    ...beats.beats.flatMap((b) => b.characters),
  ]);
  const people = input.characters
    .filter((c) => featured.has(c.id) || featured.has(c.name) || c.aliases.some((a) => featured.has(a)))
    .map((c) => `- ${c.name}｜位置：${c.location}｜随身：${c.inventory.join("、") || "无"}`);

  const outline = {
    title: beats.title,
    openingBridge: beats.openingBridge,
    midChapterTurn: beats.midChapterTurn,
    payoffPoint: beats.payoffPoint,
    chapterHook: beats.chapterHook,
    chapterContract: beats.chapterContract,
    propTracks: beats.propTracks,
    beats: beats.beats,
  };

  const result = await generateStructured({
    gateway: input.gateway,
    // Routed to the Critic model: spotting contradictions needs reasoning.
    role: "critic",
    messages: [
      { role: "system", content: CHECK_SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          ...(people.length > 0 ? ["【开章时人物状态】", ...people, ""] : []),
          ...(input.previousChapterTail ? ["【上一章结尾】", input.previousChapterTail, ""] : []),
          `【第 ${beats.chapterNumber} 章细纲】`,
          JSON.stringify(outline, null, 1),
          "",
          "请按以下 JSON 结构输出：",
          CHECK_HINT,
        ].join("\n"),
      },
    ],
    schema: OutlineConflictReportSchema,
    schemaHint: CHECK_HINT,
    maxRepairAttempts: 1,
    label: `outline-check:ch-${beats.chapterNumber}`,
  });
  return result.data.conflicts;
}

export function formatOutlineConflicts(conflicts: OutlineConflict[]): string {
  return conflicts
    .map((c, i) => {
      const where = c.beatOrders.length > 0 ? `（第 ${c.beatOrders.join("、")} 拍）` : "";
      return `${i + 1}. ${c.problem}${where} → ${c.fix}`;
    })
    .join("\n");
}
