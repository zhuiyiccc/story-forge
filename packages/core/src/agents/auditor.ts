import {
  ArcAuditReportSchema,
  type ArcAuditReport,
  type BookOutline,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type NarrativeMode,
  type VolumeOutline,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { formatNarrativeModeSystemDirective } from "../core/narrative-mode.js";
import {
  selectActiveCharactersForContext,
  selectRelevantForeshadowing,
} from "../core/memory-selector.js";
import { AUDITOR_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

const ARC_AUDIT_HINT = `{
  "auditedAtChapter": 6,
  "driftAssessment": "on_track | minor_drift | major_drift",
  "summary": "当前进度与本卷大纲偏差评估(100-250字)",
  "overdueForeshadowingIds": ["fs_001"],
  "foreshadowingIdsToClose": [
    { "id": "fs_011", "status": "abandoned | resolved", "reason": "与fs_010重复合并 / 已在前文证实" }
  ],
  "repeatedPatternsWarning": ["近期重复的桥段/节奏或章末收尾模板提示"],
  "bannedConflictPatterns": ["未来 3-5 章硬禁用的同质桥段/收尾套路短句(0-3条，供 Outliner 强约束避让)"],
  "pacingAdjustments": ["对接下来 3-5 章的节奏与变奏建议"],
  "updatedUpcomingSketches": [
    { "chapterNumber": 6, "workingTitle": "调整后章名", "summary": "调整后简纲", "conflictPattern": "新冲突模式" }
  ]
}`;

export interface AuditStoryArcInput {
  gateway: LLMGateway;
  upcomingChapter: number;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  recentSummaries: ChapterSummary[];
  foreshadowing: ForeshadowingItem[];
  characters?: CharacterState[];
  narrativeMode?: NarrativeMode;
}

export async function auditStoryArc(
  input: AuditStoryArcInput,
): Promise<{ report: ArcAuditReport; reasoning?: string }> {
  const upcomingSketches = input.volumeOutline.chapterSketches.filter(
    (sk) => sk.chapterNumber >= input.upcomingChapter && sk.chapterNumber < input.upcomingChapter + 5,
  );
  const queryTexts = [
    input.volumeOutline.mainConflict,
    ...upcomingSketches.map((sk) => `${sk.workingTitle} ${sk.summary}`),
    ...input.recentSummaries.slice(-4).map((s) => s.summary),
  ];
  const openFs = selectRelevantForeshadowing({
    foreshadowing: input.foreshadowing,
    currentVolume: input.volumeOutline.volumeNumber,
    queryTexts,
    maxItems: 25,
  });

  const selectedChars =
    input.characters && input.characters.length > 0
      ? selectActiveCharactersForContext({
          characters: input.characters,
          currentChapter: input.upcomingChapter,
          queryTexts,
          maxDetailed: 20,
        }).detailed
      : [];

  const charRoster =
    selectedChars.length > 0
      ? selectedChars
          .map((c) => {
            const g = c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未知";
            const fac = c.faction ? `，势力:${c.faction}` : "";
            return `- ${c.name}（${c.id}，性别:${g}，身份:${c.role}${fac}，状态:${c.status}）`;
          })
          .join("\n")
      : "";

  const userPrompt = [
    `即将进入第 ${input.upcomingChapter} 章（第 ${input.volumeOutline.volumeNumber} 卷《${input.volumeOutline.title}》），请执行周期性防漂移与爽感节奏复盘：`,
    "",
    formatNarrativeModeSystemDirective(input.narrativeMode),
    "",
    `【全书结局锚点】${input.bookOutline.endingAnchor}`,
    `【本卷核心矛盾】${input.volumeOutline.mainConflict}`,
    ...(charRoster ? ["", "【主要角色性别与状态表（撰写简纲时严格区分他/她与生死状态）】", charRoster] : []),
    "【本卷里程碑】",
    input.volumeOutline.milestones
      .map((m) => `- 约第${m.targetChapter}章：${m.event}（伏笔：${m.mustResolveForeshadowing.join(",") || "无"}）`)
      .join("\n"),
    "",
    "【近期实际已写章节摘要、情绪节拍与桥段标签（请重点核查是否连续缺少真正的主角破局 payoff 爽点、是否存在章节断层或谜语人拖沓）】",
    input.recentSummaries
      .slice(-8)
      .map(
        (s) =>
          `- 第${s.chapterNumber}章《${s.title}》[情绪:${s.emotionalBeat ?? "buildup"}/开篇:${s.openingType}/收尾:${s.endingType}/桥段:${s.conflictPattern}]：${s.summary}`,
      )
      .join("\n"),
    "",
    "【尚未回收的伏笔清单】",
    openFs.length > 0
      ? openFs
          .map(
            (f) =>
              `- ${f.id}（第${f.plantedChapter}章埋设，目标卷=${f.targetResolveVolume ?? "未定"}，状态=${f.status}）：${f.summary}`,
          )
          .join("\n")
      : "无",
    "",
    "【原计划未来 5 章简纲】",
    upcomingSketches
      .map((sk) => `- 第${sk.chapterNumber}章《${sk.workingTitle}》[${sk.conflictPattern}]：${sk.summary}`)
      .join("\n") || "无",
    "",
    "请严格按以下 JSON 结构输出复盘报告：",
    ARC_AUDIT_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "auditor",
    messages: [
      { role: "system", content: AUDITOR_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: ArcAuditReportSchema,
    schemaHint: ARC_AUDIT_HINT,
    label: `auditor:ch-${input.upcomingChapter}`,
  });

  return {
    report: {
      ...result.data,
      auditedAtChapter: input.upcomingChapter,
    },
    reasoning: result.reasoningContent,
  };
}
