import {
  InitialProjectBundleSchema,
  StoryProposalBatchSchema,
  VolumeOutlineSchema,
  type BookOutline,
  type InitialProjectBundle,
  type NarrativeMode,
  type NovelConfig,
  type StoryProposal,
  type VolumeOutline,
  type VolumeSummary,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { formatNarrativeModeSystemDirective } from "../core/narrative-mode.js";
import {
  ARCHITECT_SYSTEM_PROMPT,
  PROPOSAL_SYSTEM_PROMPT,
} from "../prompts/role-prompts.js";

const PROPOSAL_BATCH_HINT = `{
  "proposals": [
    {
      "id": "proposal_1",
      "angleLabel": "切入类别/风味标签(4-10字，彼此风格明显不同)",
      "suggestedTitle": "有辨识度的书名",
      "suggestedGenre": "具体细分题材(如 乱世权谋西幻 / 暗黑成长奇幻 / 群像战火奇幻)",
      "recommendedNarrativeMode": "engaging_plot | high_payoff | literary_suspense",
      "hookPitch": "一句话核心卖点与追读钩子(30-70字)",
      "worldFlavor": "世界局势、核心势力冲突与氛围气质(80-160字)",
      "protagonistSetup": "主角开局处境、核心目标与主动破局风格(50-100字)",
      "conflictAndRevealStrategy": "主线矛盾如何推进、深层规则/秘密/代价如何在中后期侧面展开(60-120字)",
      "openingThreeChapters": [
        "第1章：开局危机与亮眼切口",
        "第2章：矛盾升级与主动应对",
        "第3章：首次痛快破局或反转收获"
      ],
      "volumeArcs": [
        "第一卷：阶段目标与高潮",
        "第二卷：格局升级与转折",
        "终卷：核心矛盾总清算"
      ],
      "toneKeywords": ["关键词1", "关键词2", "关键词3"]
    }
  ]
}`;

const INITIAL_BUNDLE_HINT = `{
  "worldMarkdown": "Markdown格式的世界观、主要势力与核心运行规则(不少于300字；若含特殊能力/隐秘限制，明确区分前期直观体验与中后期侧面显形的深层机制)",
  "styleGuideMarkdown": "Markdown格式的本书专属叙事人称、语感基调、场景质感与创作禁忌(不少于200字)",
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
      { "chapterNumber": 1, "workingTitle": "暂定章名", "summary": "80-150字核心事件简述", "conflictPattern": "冲突模式标签" }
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

function normalizeEscapedMarkdown(raw: string): string {
  if (!raw.includes("\n") && raw.includes("\\n")) {
    return raw.replace(/\\n/g, "\n");
  }
  return raw;
}

export interface GenerateProposalsInput {
  gateway: LLMGateway;
  idea: string;
  genre?: string;
  title?: string;
  targetTotalChapters?: number;
  chaptersPerVolume?: number;
  count?: number;
  refinementHint?: string;
  role?: "architect" | "outliner";
}

export async function generateStoryProposals(
  input: GenerateProposalsInput,
): Promise<{ proposals: StoryProposal[]; reasoning?: string }> {
  const count = Math.max(2, Math.min(4, input.count ?? 3));
  const totalChapters = input.targetTotalChapters ?? 60;
  const volSize = input.chaptersPerVolume ?? 15;
  const numVolumes = Math.max(1, Math.ceil(totalChapters / volSize));

  const userPrompt = [
    `请根据以下创作方向，生成 ${count} 个**切入类别、主线冲突与阅读风味明显不同**的小说大纲方案供作者挑选与微调：`,
    `- 创意方向：${input.idea.trim()}`,
    ...(input.genre?.trim() ? [`- 大致题材：${input.genre.trim()}`] : []),
    ...(input.title?.trim() ? [`- 备选书名参考：${input.title.trim()}（各方案也可给出更贴合各自风味的书名）`] : []),
    `- 预计篇幅：约 ${totalChapters} 章（分 ${numVolumes} 卷，每卷约 ${volSize} 章）`,
    ...(input.refinementHint?.trim()
      ? [`- 作者补充偏好（务必落实）：${input.refinementHint.trim()}`]
      : []),
    "",
    `要求：${count} 个方案必须在“切入视角/主角定位/势力冲突轴/叙事气质”上形成清晰区分，且每个方案都给出前三章直观走向与分卷蓝图。`,
    "严格输出以下 JSON 结构：",
    PROPOSAL_BATCH_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: input.role ?? "outliner",
    messages: [
      { role: "system", content: PROPOSAL_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: StoryProposalBatchSchema,
    schemaHint: PROPOSAL_BATCH_HINT,
    label: "architect:proposals",
  });

  return {
    proposals: result.data.proposals,
    reasoning: result.reasoningContent,
  };
}

export function formatSelectedProposalDirective(proposal: StoryProposal): string {
  return [
    "【作者选定并微调的大纲方向（最高优先级，必须严格落实）】",
    `- 选定类别风味：${proposal.angleLabel}（题材：${proposal.suggestedGenre}｜关键词：${proposal.toneKeywords.join("、")}）`,
    `- 核心卖点：${proposal.hookPitch}`,
    `- 世界局势与核心冲突：${proposal.worldFlavor}`,
    `- 主角设定：${proposal.protagonistSetup}`,
    `- 矛盾推进与信息/代价揭示节奏：${proposal.conflictAndRevealStrategy}`,
    `- 前三章既定走向：`,
    ...proposal.openingThreeChapters.map((ch) => `  * ${ch}`),
    `- 分卷大方向：`,
    ...proposal.volumeArcs.map((v) => `  * ${v}`),
  ].join("\n");
}

export async function generateInitialProjectBundle(
  gateway: LLMGateway,
  config: NovelConfig,
  options?: { selectedProposal?: StoryProposal },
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
    ...(options?.selectedProposal
      ? ["", formatSelectedProposalDirective(options.selectedProposal)]
      : []),
    "",
    formatNarrativeModeSystemDirective(config.style.narrativeMode),
    "",
    `要求：`,
    `1. 第一卷覆盖第 1 至第 ${vol1End} 章，生成全部 ${vol1End} 条 chapterSketches，相邻章因果紧咬、冲突模式多样，前 3 章内完成首次明确破局回报。`,
    `2. 创建 4–6 位初始核心角色，每人具备差异鲜明的 speechStyle 与 2 句活人示范台词 voiceSamples。`,
    `3. 为本书量身撰写 worldMarkdown 与 styleGuideMarkdown，贴合本题材本身的气质与读者体验。`,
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

  const normalizedBundle: InitialProjectBundle = {
    ...result.data,
    worldMarkdown: normalizeEscapedMarkdown(result.data.worldMarkdown),
    styleGuideMarkdown: normalizeEscapedMarkdown(result.data.styleGuideMarkdown),
  };

  return {
    bundle: normalizedBundle,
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
  narrativeMode?: NarrativeMode;
}): Promise<{ volumeOutline: VolumeOutline; reasoning?: string }> {
  const volMeta = input.bookOutline.volumes.find((v) => v.volumeNumber === input.volumeNumber);
  const userPrompt = [
    `请根据以下全书总纲与前卷演进，生成第 ${input.volumeNumber} 卷的详细分卷大纲（覆盖第 ${input.startChapter} 至第 ${input.endChapter} 章）：`,
    "",
    formatNarrativeModeSystemDirective(input.narrativeMode),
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
    `要求：为第 ${input.startChapter} 至第 ${input.endChapter} 章生成全部 chapterSketches，确保相邻章因果紧咬、冲突模式多样并包含清晰起伏与主角反制节点。`,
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
