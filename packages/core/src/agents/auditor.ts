import {
  ArcAuditReportSchema,
  RESOLUTION_TYPE_LABELS,
  type ArcAuditReport,
  type BookOutline,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type NarrativeMode,
  type VolumeOutline,
  type WorldLedger,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { formatNarrativeModeSystemDirective } from "../core/narrative-mode.js";
import { formatReaderPromisesForPrompt } from "../core/reader-promises.js";
import {
  selectActiveCharactersForContext,
  selectRelevantForeshadowing,
} from "../core/memory-selector.js";
import { AUDITOR_SYSTEM_PROMPT } from "../prompts/role-prompts.js";
import {
  computeCooldownLockedResolutionTypes,
  inferResolutionTypeFromSummary,
} from "./outliner.js";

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
  worldLedger?: WorldLedger | null;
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
            const antag =
              c.role === "antagonist"
                ? `，反派阶位:${c.antagonistTier ?? "elite"}，已败:${c.defeatCount ?? 0}次，退场状态:${c.antagonistLifecycle ?? "active"}`
                : "";
            return `- ${c.name}（${c.id}，性别:${g}，身份:${c.role}${fac}${antag}，状态:${c.status}）`;
          })
          .join("\n")
      : "";

  const lockedResTypes = computeCooldownLockedResolutionTypes(input.recentSummaries, 4, 2);
  const mustRetireChars = (input.characters ?? []).filter(
    (c) =>
      c.role === "antagonist" &&
      c.antagonistLifecycle === "must_retire" &&
      c.status !== "dead" &&
      c.status !== "captured",
  );
  const promiseAuditBlock = formatReaderPromisesForPrompt(
    input.worldLedger?.readerPromises,
    input.upcomingChapter,
    "auditor",
  );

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
    "【近期实际已写章节摘要、情绪节拍与破局机制（重点核查破局手段是否陷入单一套路复读、超限反派是否该强制下线、格局是否迟迟不推进）】",
    input.recentSummaries
      .slice(-8)
      .map((s) => {
        const rt = inferResolutionTypeFromSummary(s);
        const rtTag = rt ? `/破局:${rt}(${RESOLUTION_TYPE_LABELS[rt]})` : "";
        return `- 第${s.chapterNumber}章《${s.title}》[情绪:${s.emotionalBeat ?? "buildup"}${rtTag}/开篇:${s.openingType}/收尾:${s.endingType}/桥段:${s.conflictPattern}]：${s.summary}`;
      })
      .join("\n"),
    ...(lockedResTypes.length > 0
      ? [
          `【破局机制过热预警】近 4 章已连续高频复用：${lockedResTypes.map((t) => `${t}(${RESOLUTION_TYPE_LABELS[t]})`).join("、")}。若改写未来简纲 updatedUpcomingSketches，必须换用贴合本书题材的其他破局方式（如智谋破解、谈判交易、阵营借势、战术设局或正面突破等），并将其写入 bannedConflictPatterns！`,
        ]
      : []),
    ...(mustRetireChars.length > 0
      ? [
          `【阶段性对手清退硬要求】以下对手受挫已达上限（must_retire）：${mustRetireChars.map((c) => `${c.name}(已受挫${c.defeatCount}次)`).join("、")}。接下来简纲必须安排其彻底落幕出局（贴合题材的退场方式，并切入新阶段或更高层级的矛盾），严禁再写反复拉扯暂缓！`,
        ]
      : []),
    ...(promiseAuditBlock ? ["", promiseAuditBlock] : []),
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
