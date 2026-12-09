import {
  InitialProjectBundleSchema,
  VolumeOutlineSchema,
  type BookOutline,
  type InitialProjectBundle,
  type NovelConfig,
  type VolumeOutline,
  type VolumeSummary,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { ARCHITECT_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

const INITIAL_BUNDLE_HINT = `{
  "worldMarkdown": "Markdown格式的世界观、核心规则、硬限制与主要势力(不少于300字)",
  "styleGuideMarkdown": "Markdown格式的叙事人称、语感基调、场景质感与忌讳(不少于200字)",
  "bookOutline": {
    "premise": "一句话核心卖点",
    "theme": "核心主题",
    "protagonistArc": "主角全书成长弧线",
    "endingAnchor": "明确的终局锚点",
    "volumes": [
      { "volumeNumber": 1, "title": "卷名", "chapterRange": [1, 20], "goal": "本卷目标", "climax": "本卷高潮", "keyTurningPoint": "关键转折" }
    ]
  },
  "firstVolumeOutline": {
    "volumeNumber": 1,
    "title": "第一卷卷名",
    "mainConflict": "核心矛盾",
    "milestones": [{ "targetChapter": 5, "event": "节点事件", "mustResolveForeshadowing": [] }],
    "chapterSketches": [
      { "chapterNumber": 1, "workingTitle": "暂定章名", "summary": "80-150字核心事件简述", "conflictPattern": "冲突模式标签(如信息试探/危机突围)" }
    ]
  },
  "initialCharacters": [
    {
      "id": "char_xxx",
      "name": "中文姓名",
      "gender": "male | female | unknown",
      "aliases": [],
      "role": "protagonist | major | supporting | antagonist | minor",
      "status": "alive",
      "location": "初始地点",
      "personalityCore": "核心性格与弱点",
      "speechStyle": "具体说话风格、句长与口吻特征",
      "voiceSamples": ["极有辨识度的示范台词1", "示范台词2"],
      "currentGoal": "初始目标",
      "inventory": ["关键随身物"],
      "knownFacts": ["开局已知的关键事实"],
      "relationships": { "char_yyy": "关系简述" },
      "lastAppearedChapter": 0
    }
  ],
  "initialTimeline": { "currentDay": 1, "timeOfDay": "清晨", "seasonOrDate": "深秋" },
  "whitelistEntities": ["专有地名", "势力名", "核心术语"]
}`;

const NEXT_VOLUME_HINT = `{
  "volumeNumber": 2,
  "title": "卷名",
  "mainConflict": "本卷核心矛盾",
  "milestones": [{ "targetChapter": 25, "event": "节点事件", "mustResolveForeshadowing": ["fs_001"] }],
  "chapterSketches": [
    { "chapterNumber": 21, "workingTitle": "暂定章名", "summary": "80-150字事件简述", "conflictPattern": "冲突模式标签" }
  ]
}`;

export async function generateInitialProjectBundle(
  gateway: LLMGateway,
  config: NovelConfig,
): Promise<{ bundle: InitialProjectBundle; reasoning?: string }> {
  const numVolumes = Math.max(1, Math.ceil(config.targetTotalChapters / config.chaptersPerVolume));
  const vol1End = Math.min(config.targetTotalChapters, config.chaptersPerVolume);

  const userPrompt = [
    `请为以下中长篇小说创建完整初始设定与第一卷大纲：`,
    `- 书名：《${config.title}》`,
    `- 题材：${config.genre}`,
    `- 创意种子：${config.premise}`,
    `- 叙事人称：${config.style.pov === "first_person" ? "第一人称" : "第三人称限知视角"}`,
    `- 预计总章数：${config.targetTotalChapters} 章（分 ${numVolumes} 卷，每卷约 ${config.chaptersPerVolume} 章）`,
    `- 第一卷覆盖第 1 至第 ${vol1End} 章，请为第一卷的每一章生成 chapterSketches（共 ${vol1End} 条），注意相邻章节的 conflictPattern 不要雷同。`,
    `- 请创建 4-6 个核心初始角色（包含主角、关键搭档/关联者、对手/暗线人物），务必为每人写清极具差异性的 speechStyle 和 2 句自然活人示范台词 voiceSamples。`,
    "",
    "请严格输出符合以下结构的纯 JSON：",
    INITIAL_BUNDLE_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway,
    role: "architect",
    messages: [
      { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: InitialProjectBundleSchema,
    schemaHint: INITIAL_BUNDLE_HINT,
    label: "architect:init",
  });

  return {
    bundle: result.data,
    reasoning: result.reasoningContent,
  };
}

export async function generateNextVolumeOutline(input: {
  gateway: LLMGateway;
  worldBible: string;
  bookOutline: BookOutline;
  volumeSummaries: VolumeSummary[];
  volumeNumber: number;
  startChapter: number;
  endChapter: number;
  openForeshadowingSummary: string;
}): Promise<{ volumeOutline: VolumeOutline; reasoning?: string }> {
  const volMeta = input.bookOutline.volumes.find((v) => v.volumeNumber === input.volumeNumber);
  const userPrompt = [
    `请根据以下全书总纲与前卷演进，生成第 ${input.volumeNumber} 卷的详细分卷大纲（覆盖第 ${input.startChapter} 至第 ${input.endChapter} 章）：`,
    "",
    "【世界观摘要】",
    input.worldBible.slice(0, 2500),
    "",
    "【本卷在全书总纲中的定位】",
    volMeta
      ? `卷名：《${volMeta.title}》｜目标：${volMeta.goal}｜高潮：${volMeta.climax}｜转折：${volMeta.keyTurningPoint}`
      : `第 ${input.volumeNumber} 卷，承接前卷向结局锚点「${input.bookOutline.endingAnchor}」推进。`,
    "",
    "【前卷总结】",
    input.volumeSummaries.map((v) => `- 第${v.volumeNumber}卷《${v.title}》：${v.summary}`).join("\n") || "无",
    "",
    "【当前尚未回收的伏笔】",
    input.openForeshadowingSummary || "无",
    "",
    `要求：为第 ${input.startChapter} 至第 ${input.endChapter} 章生成全部 chapterSketches，确保相邻章 conflictPattern 多样且有明显起伏节奏。`,
    "严格输出以下 JSON 结构：",
    NEXT_VOLUME_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "architect",
    messages: [
      { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: VolumeOutlineSchema,
    schemaHint: NEXT_VOLUME_HINT,
    label: `architect:vol-${input.volumeNumber}`,
  });

  return {
    volumeOutline: result.data,
    reasoning: result.reasoningContent,
  };
}
