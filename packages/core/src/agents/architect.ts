import { z } from "zod";
import {
  BookOutlineSagaExtensionSchema,
  InitialProjectBundleSchema,
  StoryProposalBatchSchema,
  VolumeOutlineSchema,
  requireChapterSketches,
  type BookOutline,
  type BookOutlineSagaExtension,
  type BookOutlineVolume,
  type InitialProjectBundle,
  type NarrativeMode,
  type NovelConfig,
  type SagaSummary,
  type StoryProposal,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import { stripInlineThinkBlocks, type LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  formatNarrativeModeRoleDirective,
  formatNarrativeModeSystemDirective,
  getNarrativeModePreset,
} from "../core/narrative-mode.js";
import { formatWorldLedgerForPrompt } from "../core/world-ledger.js";
import {
  ARCHITECT_SYSTEM_PROMPT,
  PROPOSAL_SYSTEM_PROMPT,
} from "../prompts/role-prompts.js";

export const PROPOSAL_BATCH_HINT = `{
  "proposals": [
    {
      "id": "proposal_1",
      "angleLabel": "切入类别/风味标签(4-10字，彼此风格明显不同)",
      "suggestedTitle": "有辨识度的书名",
      "suggestedGenre": "具体细分题材(严格贴合用户创意，如 都市行业博弈 / 历史权谋 / 科幻探索 / 东方仙侠 / 情感成长 等)",
      "recommendedNarrativeMode": "engaging_plot | high_payoff | literary_suspense",
      "hookPitch": "一句话核心卖点与追读钩子(30-70字)",
      "worldFlavor": "世界局势、核心势力冲突与氛围气质(80-160字)",
      "protagonistSetup": "主角开局处境、核心目标与主动破局风格(50-100字)",
      "conflictAndRevealStrategy": "主线矛盾如何推进、深层规则或隐藏秘密如何在中后期侧面展开(60-120字)",
      "openingThreeChapters": [
        "第1章：开局危机与亮眼切口",
        "第2章：矛盾升级与主动应对",
        "第3章：首次痛快破局或反转收获"
      ],
      "volumeArcs": [
        "第一卷：阶段目标与高潮",
        "第二卷：格局升级与转折",
        "终卷：核心矛盾终局收束"
      ],
      "toneKeywords": ["关键词1", "关键词2", "关键词3"]
    }
  ]
}`;

export const INITIAL_BUNDLE_HINT = `{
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
      "inventory": ["仅填第1章开篇前已随身携带的初始物品（严禁提前写入第1-3章才会获得的新道具或觉醒后数量）"],
      "knownFacts": ["仅填第1章第一句开篇前该角色已知的事实（严禁提前写入第1-3章才发生的剧情结果）"],
      "relationships": { "char_yyy": "关系简述" },
      "lastAppearedChapter": 0
    }
  ],
  "initialTimeline": { "currentDay": 1, "timeOfDay": "贴合开篇场景的时段(如 上午/黄昏/深夜)", "seasonOrDate": "贴合本书设定的季节、年份或纪元" },
  "initialWorldState": {
    "currentStage": "开局主舞台名称与当前局面(贴合本书世界观)",
    "protagonistTier": "主角开局身份、处境或能力层级",
    "powerLadderSummary": "世界实力、职级或地位阶梯概览(可选)",
    "factions": [{ "id": "fac_1", "name": "势力名", "stance": "neutral | hostile | ally", "territory": "据点", "powerLevel": "实力描述", "notes": "当前动向", "lastUpdatedVolume": 1 }],
    "regions": [{ "id": "reg_1", "name": "地域名", "controller": "控制方", "status": "局势", "notes": "特征" }],
    "updatedAtVolume": 1
  },
  "whitelistEntities": ["专有地名", "势力名", "核心术语"]
}`;

const SAGA_EXTENSION_HINT = `{
  "updatedProtagonistArc": "结合前期演变更新后的主角长线弧光(可选，无需改动可省略)",
  "updatedEndingAnchor": "结合格局升级微调后的终局锚点(可选，无需改动可省略)",
  "newVolumes": [
    { "volumeNumber": 5, "title": "新卷名", "chapterRange": [81, 100], "goal": "本卷升级后的核心目标与新舞台", "climax": "本卷正面大高潮", "keyTurningPoint": "改变格局的关键转折" }
  ]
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

export function computeExpectedVolumeRange(
  volumeNumber: number,
  chaptersPerVolume: number,
  targetTotalChapters: number,
): [number, number] {
  const start = (volumeNumber - 1) * chaptersPerVolume + 1;
  const end = Math.min(targetTotalChapters, volumeNumber * chaptersPerVolume);
  return [start, Math.max(start, end)];
}

export function normalizeAlignedVolumes(
  volumes: BookOutlineVolume[],
  fromVolume: number,
  maxVolumesCount: number,
  chaptersPerVolume: number,
  targetTotalChapters: number,
): BookOutlineVolume[] {
  const totalPossibleVols = Math.max(1, Math.ceil(targetTotalChapters / chaptersPerVolume));
  const remainingVols = Math.max(1, totalPossibleVols - fromVolume + 1);
  const cap = Math.min(maxVolumesCount, remainingVols);
  return volumes.slice(0, cap).map((v, idx) => {
    const volNum = fromVolume + idx;
    return {
      ...v,
      volumeNumber: volNum,
      chapterRange: computeExpectedVolumeRange(volNum, chaptersPerVolume, targetTotalChapters),
    };
  });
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
  preferredNarrativeMode?: NarrativeMode;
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
    ...(input.preferredNarrativeMode
      ? ["", formatNarrativeModeRoleDirective(input.preferredNarrativeMode, "proposal")]
      : []),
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
    `- 矛盾推进与深层信息揭示节奏：${proposal.conflictAndRevealStrategy}`,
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
  const totalVolumes = Math.max(1, Math.ceil(config.targetTotalChapters / config.chaptersPerVolume));
  const sagaHorizon = Math.max(2, config.sagaHorizonVolumes ?? 4);
  const initialPlannedVolumes =
    totalVolumes > sagaHorizon + 1 ? Math.min(totalVolumes, sagaHorizon) : totalVolumes;
  const vol1End = Math.min(config.targetTotalChapters, config.chaptersPerVolume);
  const isRollingLongSerial = totalVolumes > initialPlannedVolumes;

  const volumeRangeSpecLines = Array.from({ length: initialPlannedVolumes }, (_, idx) => {
    const vNum = idx + 1;
    const [s, e] = computeExpectedVolumeRange(
      vNum,
      config.chaptersPerVolume,
      config.targetTotalChapters,
    );
    return `  - 第 ${vNum} 卷：chapterRange 必须严格为 [${s}, ${e}]`;
  });

  const openPlan = config.style.craft.draftWorkflow === "pick";
  const userPrompt = [
    `请为以下中长篇小说创建完整初始设定与第一卷大纲：`,
    `- 书名：《${config.title}》`,
    `- 题材：${config.genre}`,
    `- 创意种子：${config.premise}`,
    `- 叙事人称：${config.style.pov === "first_person" ? "第一人称" : "第三人称限知视角"}`,
    `- 预计总章数：${config.targetTotalChapters} 章（预计共 ${totalVolumes} 卷，每卷严格 ${config.chaptersPerVolume} 章${config.serialMode === "ongoing" ? "，开放式长连载模式" : ""}）`,
    `- 本次 bookOutline.volumes 必须包含第 1 至第 ${initialPlannedVolumes} 卷，各卷起止章号严格如下（代码校验，越界将打回）：`,
    ...volumeRangeSpecLines,
    ...(isRollingLongSerial
      ? [
          `- 【超长篇滚动篇章规划】本书体量较大（共 ${totalVolumes} 卷），本次只需精细规划第一大篇章（第 1–${initialPlannedVolumes} 卷），后续卷将在跨卷时结合剧情演进滚动规划。`,
        ]
      : []),
    ...(options?.selectedProposal
      ? ["", formatSelectedProposalDirective(options.selectedProposal)]
      : []),
    "",
    formatNarrativeModeSystemDirective(config.style.narrativeMode),
    "",
    formatNarrativeModeRoleDirective(config.style.narrativeMode, "architect"),
    "",
    `要求：`,
    openPlan
      ? "1. 只定远处：结局的大致方向、每卷的目标和一个大转折，都允许以后改。chapterSketches 和 milestones 一律留空数组，每章怎么走等写到时再选。"
      : `1. 第一卷覆盖第 1 至第 ${vol1End} 章，生成全部 ${vol1End} 条 chapterSketches，相邻章因果紧咬、冲突模式多样，前 3 章内完成首次明确破局回报。`,
    `2. 创建 4–6 位初始核心角色，每人具备差异鲜明的 speechStyle 与 2 句活人示范台词 voiceSamples；所有初始角色的 inventory、knownFacts 与 location 必须严格定格在第 1 章开篇之前（lastAppearedChapter 统一为 0），严禁把第 1–3 章才会发生的事件或获得的道具提前写进初始设定卡。`,
    ...(openPlan
      ? ["   personalityCore 只写眼前看得出的一两个倾向，不下定论；coreFacts 留空，人物的过去等正文写到再定。"]
      : []),
    `3. 为本书量身撰写 worldMarkdown、styleGuideMarkdown 及 initialWorldState（初始主舞台、主角初始阶位、2–4 个关键势力与地域），贴合本题材本身的气质与读者体验。`,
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
    schema: openPlan
      ? InitialProjectBundleSchema
      : InitialProjectBundleSchema.superRefine((b, ctx) =>
          requireChapterSketches(b.firstVolumeOutline, ctx, ["firstVolumeOutline"]),
        ),
    schemaHint: INITIAL_BUNDLE_HINT,
    label: "architect:init",
  });

  const alignedVolumes = normalizeAlignedVolumes(
    result.data.bookOutline.volumes,
    1,
    initialPlannedVolumes,
    config.chaptersPerVolume,
    config.targetTotalChapters,
  );
  const clampedVol1Sketches = result.data.firstVolumeOutline.chapterSketches.filter(
    (s) => s.chapterNumber >= 1 && s.chapterNumber <= vol1End,
  );

  const normalizedBundle: InitialProjectBundle = {
    ...result.data,
    worldMarkdown: normalizeEscapedMarkdown(result.data.worldMarkdown),
    styleGuideMarkdown: normalizeEscapedMarkdown(result.data.styleGuideMarkdown),
    bookOutline: {
      ...result.data.bookOutline,
      volumes: alignedVolumes,
    },
    firstVolumeOutline: {
      ...result.data.firstVolumeOutline,
      volumeNumber: 1,
      ...(openPlan ? { milestones: [] } : {}),
      chapterSketches: openPlan
        ? []
        : clampedVol1Sketches.length > 0
          ? clampedVol1Sketches
          : result.data.firstVolumeOutline.chapterSketches.slice(0, vol1End).map((s, idx) => ({
              ...s,
              chapterNumber: idx + 1,
            })),
    },
    initialCharacters: result.data.initialCharacters.map((c) => ({
      ...c,
      lastAppearedChapter: 0,
    })),
  };

  return {
    bundle: normalizedBundle,
    reasoning: result.reasoningContent,
  };
}

export async function extendBookOutlineSaga(input: {
  gateway: LLMGateway;
  worldBible: string;
  bookOutline: BookOutline;
  sagaSummaries: SagaSummary[];
  recentVolumeSummaries: VolumeSummary[];
  worldLedger?: WorldLedger | null;
  openForeshadowingSummary: string;
  fromVolume: number;
  toVolume: number;
  chaptersPerVolume: number;
  targetTotalChapters: number;
  serialMode?: "fixed" | "ongoing";
  userDirectionHint?: string;
  narrativeMode?: NarrativeMode;
}): Promise<{ extension: BookOutlineSagaExtension; reasoning?: string }> {
  const worldLedgerText = formatWorldLedgerForPrompt(input.worldLedger);
  const volumePlanSpec: string[] = [];
  for (let v = input.fromVolume; v <= input.toVolume; v++) {
    const s = (v - 1) * input.chaptersPerVolume + 1;
    const e = Math.min(input.targetTotalChapters, v * input.chaptersPerVolume);
    volumePlanSpec.push(`- 第 ${v} 卷：第 ${s}–${e} 章`);
  }

  const userPrompt = [
    `本书进入超长篇滚动篇章规划，请为接下来的 **第 ${input.fromVolume} 至第 ${input.toVolume} 卷** 规划新一轮大篇章卷纲：`,
    ...volumePlanSpec,
    `全书目标总章数：${input.targetTotalChapters} 章${input.serialMode === "ongoing" ? "（开放式连载，本阶段结束后仍可继续拓展新篇章）" : ""}`,
    ...(input.userDirectionHint?.trim()
      ? ["", `【作者指定的新篇章走向（最高优先级）】${input.userDirectionHint.trim()}`]
      : []),
    "",
    formatNarrativeModeSystemDirective(input.narrativeMode),
    "",
    formatNarrativeModeRoleDirective(input.narrativeMode, "architect"),
    "",
    "【世界观摘要】",
    input.worldBible.slice(0, 2200),
    "",
    `【原总纲主轴】核心卖点：${input.bookOutline.premise}｜主角弧线：${input.bookOutline.protagonistArc}｜终局锚点：${input.bookOutline.endingAnchor}`,
    ...(worldLedgerText ? ["", "【当前世界局势与势力格局】", worldLedgerText] : []),
    ...(input.sagaSummaries.length > 0
      ? [
          "",
          "【历史大篇章大事纪】",
          ...input.sagaSummaries.map(
            (s) =>
              `- 第${s.sagaNumber}篇《${s.title}》（第${s.volumeRange[0]}-${s.volumeRange[1]}卷）：${s.summary}｜永久格局变化：${s.permanentWorldChanges.join("；") || "无"}`,
          ),
        ]
      : []),
    "",
    "【近期已完结卷总结】",
    input.recentVolumeSummaries
      .slice(-4)
      .map((v) => `- 第${v.volumeNumber}卷《${v.title}》：${v.summary}`)
      .join("\n") || "无",
    "",
    "【当前未回收的核心伏笔】",
    input.openForeshadowingSummary || "无",
    "",
    "要求：",
    "1. 新篇章必须实现**格局升级、换舞台或引入更高层级的势力/规则矛盾**，严禁重复前几卷打过的同类对手与套路。",
    "2. 合理分配长线伏笔的推进与回收窗口，确保每卷都有独立鲜明的高潮收束。",
    "严格输出以下 JSON 结构：",
    SAGA_EXTENSION_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "architect",
    messages: [
      { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: BookOutlineSagaExtensionSchema,
    schemaHint: SAGA_EXTENSION_HINT,
    label: `architect:saga-v${input.fromVolume}-${input.toVolume}`,
  });

  return {
    extension: {
      ...result.data,
      newVolumes: normalizeAlignedVolumes(
        result.data.newVolumes,
        input.fromVolume,
        Math.max(1, input.toVolume - input.fromVolume + 1),
        input.chaptersPerVolume,
        input.targetTotalChapters,
      ),
    },
    reasoning: result.reasoningContent,
  };
}

export async function generateNextVolumeOutline(input: {
  gateway: LLMGateway;
  worldBible: string;
  bookOutline: BookOutline;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger | null;
  volumeNumber: number;
  startChapter: number;
  endChapter: number;
  openForeshadowingSummary: string;
  narrativeMode?: NarrativeMode;
}): Promise<{ volumeOutline: VolumeOutline; reasoning?: string }> {
  const volMeta = input.bookOutline.volumes.find((v) => v.volumeNumber === input.volumeNumber);
  const worldLedgerText = formatWorldLedgerForPrompt(input.worldLedger);
  const sagaCoveredEnd = (input.sagaSummaries ?? []).reduce(
    (max, s) => Math.max(max, s.volumeRange[1]),
    0,
  );
  const recentVolSummaries = input.volumeSummaries.filter(
    (v) => v.volumeNumber > sagaCoveredEnd || v.volumeNumber >= input.volumeNumber - 3,
  );

  const userPrompt = [
    `请根据以下全书总纲与前卷演进，生成第 ${input.volumeNumber} 卷的详细分卷大纲（覆盖第 ${input.startChapter} 至第 ${input.endChapter} 章）：`,
    "",
    formatNarrativeModeSystemDirective(input.narrativeMode),
    "",
    formatNarrativeModeRoleDirective(input.narrativeMode, "architect"),
    "",
    "【世界观摘要】",
    input.worldBible.slice(0, 2500),
    "",
    "【本卷在全书总纲中的定位】",
    volMeta
      ? `卷名：《${volMeta.title}》｜目标：${volMeta.goal}｜高潮：${volMeta.climax}｜转折：${volMeta.keyTurningPoint}`
      : `第 ${input.volumeNumber} 卷，承接前卷向结局锚点「${input.bookOutline.endingAnchor}」推进。`,
    ...(worldLedgerText ? ["", "【当前活世界与势力版图（换地图/阶位演进基准）】", worldLedgerText] : []),
    ...(input.sagaSummaries && input.sagaSummaries.length > 0
      ? [
          "",
          "【历史篇章大事纪（压缩记忆）】",
          ...input.sagaSummaries.map(
            (s) =>
              `- 第${s.sagaNumber}篇《${s.title}》（第${s.volumeRange[0]}-${s.volumeRange[1]}卷）：${s.summary}`,
          ),
        ]
      : []),
    "",
    "【近期前卷总结】",
    recentVolSummaries.map((v) => `- 第${v.volumeNumber}卷《${v.title}》：${v.summary}`).join("\n") || "无",
    "",
    "【当前尚未回收的伏笔】",
    input.openForeshadowingSummary || "无",
    "",
    `要求：为第 ${input.startChapter} 至第 ${input.endChapter} 章生成全部 chapterSketches，确保相邻章因果紧咬、冲突模式多样、推动舞台/对手层级升级并包含清晰起伏与主角反制节点。`,
    "严格输出以下 JSON 结构：",
    NEXT_VOLUME_HINT,
  ].join("\n");

  const nextVolGateSchema = VolumeOutlineSchema.superRefine((vol, ctx) => {
    requireChapterSketches(vol, ctx);
    const outOfBounds = vol.chapterSketches
      .map((s) => s.chapterNumber)
      .filter((ch) => ch < input.startChapter || ch > input.endChapter);
    if (outOfBounds.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chapterSketches"],
        message: `第 ${input.volumeNumber} 卷 chapterSketches 存在超出本卷范围 [${input.startChapter}, ${input.endChapter}] 的章号：${outOfBounds.join("、")}。请将所有 chapterSketches 的 chapterNumber 严格重编号为 ${input.startChapter} 至 ${input.endChapter}，并删除超出范围的多余章节。`,
      });
    }
  });

  const result = await generateStructured({
    gateway: input.gateway,
    role: "architect",
    messages: [
      { role: "system", content: ARCHITECT_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: nextVolGateSchema,
    schemaHint: NEXT_VOLUME_HINT,
    maxRepairAttempts: 3,
    label: `architect:vol-${input.volumeNumber}`,
  });

  return {
    volumeOutline: {
      ...result.data,
      volumeNumber: input.volumeNumber,
    },
    reasoning: result.reasoningContent,
  };
}

export interface ReshapeStyleGuideInput {
  gateway: LLMGateway;
  title: string;
  genre: string;
  premise: string;
  pov: "third_limited" | "first_person";
  targetMode: NarrativeMode;
  currentStyleGuide: string;
  worldBible?: string;
  characterSummary?: string;
  customHint?: string;
  role?: "architect" | "outliner";
}

function cleanMarkdownResponse(raw: string): string {
  let text = stripInlineThinkBlocks(raw).content.trim();
  const fenced = text.match(/^```(?:markdown|md|txt)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  return normalizeEscapedMarkdown(text).trim();
}

export async function reshapeStyleGuideForMode(
  input: ReshapeStyleGuideInput,
): Promise<{ styleGuideMarkdown: string; reasoning?: string }> {
  const preset = getNarrativeModePreset(input.targetMode);
  const systemPrompt = [
    "你是资深中文长篇小说总编与文风架构师。",
    "你的任务是在**不破坏原书世界观硬设定与角色核心辨识度**的前提下，将一本已建小说的《叙事与文风手册（style-guide.md）》彻底重塑适配为作者新选定的目标创作模式。",
    "直接输出完整、条理清晰的 Markdown 正文（以 `# ` 一级标题开头，不少于 220 字），严禁输出代码块围栏以外的多余寒暄或解释。",
  ].join("\n");

  const userPrompt = [
    `请将《${input.title}》（题材：${input.genre}｜叙事人称：${input.pov === "first_person" ? "第一人称" : "第三人称限知视角"}）的《文风手册》重塑为：**${preset.label}**`,
    `- 全书核心卖点：${input.premise}`,
    "",
    formatNarrativeModeSystemDirective(input.targetMode),
    "",
    formatNarrativeModeRoleDirective(input.targetMode, "style_guide_reshape"),
    ...(input.customHint?.trim()
      ? ["", `【作者额外微调要求（最高优先级）】\n${input.customHint.trim()}`]
      : []),
    ...(input.characterSummary?.trim()
      ? ["", "【现有主要角色与声线锚点（保留其差异化说话习惯）】", input.characterSummary.trim()]
      : []),
    ...(input.worldBible?.trim()
      ? ["", "【世界观摘要（仅作专有名词与舞台对齐参考）】", input.worldBible.trim().slice(0, 1400)]
      : []),
    "",
    "================ 旧版《文风手册》（请彻底清理其中与新模式冲突的旧惯性条款） ================",
    input.currentStyleGuide.trim() || "（当前为空）",
    "",
    "请直接输出重塑后的新版 Markdown《叙事与语感手册》：",
  ].join("\n");

  const result = await input.gateway.complete({
    role: input.role ?? "outliner",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    label: `architect:reshape-style:${input.targetMode}`,
  });

  const cleaned = cleanMarkdownResponse(result.content);
  if (cleaned.length < 80) {
    throw new Error("重塑后的文风手册内容过短，请重试");
  }

  return {
    styleGuideMarkdown: cleaned,
    reasoning: result.reasoningContent,
  };
}
