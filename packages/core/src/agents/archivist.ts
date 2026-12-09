import {
  StateExtractionDiffSchema,
  VolumeSummarySchema,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type StateExtractionDiff,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  formatClosingModeDirective,
  type VolumeClosingContext,
} from "../core/closing-mode.js";
import { ARCHIVIST_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

const STATE_DIFF_HINT = `{
  "chapterSummary": {
    "summary": "150-300字紧凑客观剧情摘要",
    "keyEvents": ["关键事件1", "关键事件2"],
    "unresolvedThreads": ["本章留下的未解悬念或待办"],
    "closingScenePattern": "10字内概括本章结尾空间与动作道具(如: 办公室撕单/巷口目送/车内收短信)"
  },
  "characterUpdates": [
    {
      "id": "现有角色id",
      "status": "alive | injured | missing | dead | captured (无变化可省略)",
      "location": "新地点(无变化可省略)",
      "currentGoal": "新目标(无变化可省略)",
      "inventoryAdd": ["新获得物品"],
      "inventoryRemove": ["失去/消耗物品"],
      "knownFactsAdd": ["本章该角色亲眼/亲耳新得知的情报"],
      "relationshipUpdates": { "char_xxx": "变化后的关系简述" }
    }
  ],
  "newCharacters": [
    {
      "id": "char_new_id",
      "name": "新出场重要角色姓名",
      "gender": "male | female | unknown",
      "aliases": [],
      "role": "supporting | minor | antagonist | major",
      "status": "alive",
      "location": "地点",
      "personalityCore": "性格核心",
      "speechStyle": "说话风格",
      "voiceSamples": ["本章原句或典型台词"],
      "currentGoal": "当前目标",
      "inventory": [],
      "knownFacts": [],
      "relationships": {}
    }
  ],
  "newForeshadowing": [
    { "summary": "仅填真正全新的核心伏笔(每章最多0-2条，已有线索请用foreshadowingUpdates)", "clues": ["具体线索"], "targetResolveVolume": 1 }
  ],
  "foreshadowingUpdates": [
    { "id": "现有伏笔id如fs_001", "status": "hinted | resolved | abandoned", "clueAdd": "新进展", "resolutionNote": "回收或关闭说明" }
  ],
  "timelineAdvance": {
    "daysElapsed": 0,
    "newTimeOfDay": "深夜(若跨天/次日/过午夜，daysElapsed必须>=1)",
    "majorEventNote": "若发生重大事件可记一句，否则省略"
  }
}`;

const VOLUME_SUMMARY_HINT = `{
  "volumeNumber": 1,
  "title": "卷名",
  "chapterRange": [1, 20],
  "summary": "300-500字本卷高度浓缩总结",
  "majorConsequences": ["改变全书格局的关键后果1", "关键后果2"]
}`;

export interface ExtractStateInput {
  gateway: LLMGateway;
  beats: ChapterBeats;
  finalBody: string;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  timeline: TimelineState;
  closingContext?: VolumeClosingContext;
}

export async function extractChapterStateDiff(
  input: ExtractStateInput,
): Promise<{ diff: StateExtractionDiff; reasoning?: string }> {
  const existingChars = input.characters
    .map(
      (c) =>
        `- ${c.id} | ${c.name} | 状态:${c.status} | 位置:${c.location} | 物品:[${c.inventory.join("、")}]`,
    )
    .join("\n");

  const openFs = input.foreshadowing
    .filter((f) => f.status === "open" || f.status === "hinted")
    .map((f) => `- ${f.id}（第${f.plantedChapter}章，${f.status}）：${f.summary}`)
    .join("\n");

  const closingDirective = input.closingContext
    ? formatClosingModeDirective(input.closingContext, "archivist")
    : null;

  const userPrompt = [
    `【当前时间线】第 ${input.timeline.currentDay} 天 · ${input.timeline.timeOfDay}（${input.timeline.seasonOrDate}）`,
    closingDirective ? `\n${closingDirective}` : "",
    "",
    "【现有角色清单（更新时请使用精确 id）】",
    existingChars || "无",
    "",
    "【当前未回收伏笔清单（更新时请使用精确 id）】",
    openFs || "无",
    "",
    `================ 第 ${input.beats.chapterNumber} 章《${input.beats.title}》终稿正文 ================`,
    input.finalBody,
    "",
    "请严格抽取本章增量状态变更包（仅输出纯 JSON）：",
    STATE_DIFF_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "archivist",
    messages: [
      { role: "system", content: ARCHIVIST_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: StateExtractionDiffSchema,
    schemaHint: STATE_DIFF_HINT,
    label: `archivist:ch-${input.beats.chapterNumber}`,
  });

  return {
    diff: result.data,
    reasoning: result.reasoningContent,
  };
}

export async function summarizeCompletedVolume(input: {
  gateway: LLMGateway;
  volumeOutline: VolumeOutline;
  chapterSummaries: ChapterSummary[];
}): Promise<{ summary: VolumeSummary; reasoning?: string }> {
  const inVol = input.chapterSummaries.filter(
    (s) => s.volumeNumber === input.volumeOutline.volumeNumber,
  );
  const startCh = inVol[0]?.chapterNumber ?? 1;
  const endCh = inVol[inVol.length - 1]?.chapterNumber ?? startCh;

  const userPrompt = [
    `请为已完结的第 ${input.volumeOutline.volumeNumber} 卷《${input.volumeOutline.title}》（第 ${startCh}-${endCh} 章）生成紧凑卷级总结：`,
    "",
    inVol.map((s) => `- 第${s.chapterNumber}章《${s.title}》：${s.summary}`).join("\n"),
    "",
    "严格按以下 JSON 结构输出：",
    VOLUME_SUMMARY_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "archivist",
    messages: [
      { role: "system", content: ARCHIVIST_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: VolumeSummarySchema,
    schemaHint: VOLUME_SUMMARY_HINT,
    label: `archivist:vol-${input.volumeOutline.volumeNumber}`,
  });

  return {
    summary: result.data,
    reasoning: result.reasoningContent,
  };
}
