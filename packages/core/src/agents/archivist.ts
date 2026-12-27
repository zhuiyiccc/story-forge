import {
  SagaSummarySchema,
  StateExtractionDiffSchema,
  VolumeSummarySchema,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type SagaSummary,
  type StateExtractionDiff,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  formatClosingModeDirective,
  type VolumeClosingContext,
} from "../core/closing-mode.js";
import { formatResourceSnapshotLine } from "../core/numeric-ledger.js";
import { formatProps } from "../core/prop-ledger.js";
import { formatReaderPromisesForPrompt } from "../core/reader-promises.js";
import { formatWorldLedgerForPrompt } from "../core/world-ledger.js";
import {
  selectActiveCharactersForContext,
  selectRelevantCanonicalFacts,
  selectRelevantForeshadowing,
} from "../core/memory-selector.js";
import { ARCHIVIST_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

function buildStateDiffHint(currentVolumeNumber: number, living = false): string {
  return `{
  "chapterSummary": {
    "summary": "150-300字紧凑客观剧情摘要",
    "keyEvents": ["关键事件1", "关键事件2"],
    "unresolvedThreads": ["本章留下的未解悬念或待办"],
    "closingScenePattern": "10字内概括本章结尾空间与动作画面(贴合本书题材)",
    "endingState": "30-80字写清本章最后一幕具体位置、正在发生的未完动作/对话/悬念，以及明确约定的下一步时间地点，供下一章硬承接"
  },
  "characterUpdates": [
    {
      "id": "现有角色id",
      "gender": "male | female (仅当原档案为 unknown 且本章正文已明确性别时补充，否则省略)",
      "status": "alive | injured | missing | dead | captured (无变化可省略)",
      "antagonistTier": "minion | elite | boss (仅反派首次明确阶位或变更时填写)",
      "clashOutcome": "antagonist_won | stalemate | antagonist_defeated | antagonist_retired (仅当该反派/对手在本章发生正面交锋时填写：受挫退让填 antagonist_defeated；彻底出局/驱逐/收押/身死或永久退出主线舞台填 antagonist_retired)",
      "faction": "所属势力或阵营(仅变化或首次明确时填写，否则省略)",
      "location": "新地点(无变化可省略)",
      "currentGoal": "新目标(无变化可省略)",${
        living
          ? `
      "inner": "这个人此刻怕什么、误会了什么、瞒着谁(没有就省略)",
      "growth": { "cause": "本章发生的哪件事", "change": "让这个人变了什么", "personalityNow": "现在的性子", "speechNow": "说话方式也变了才填" },`
          : ""
      }
      "inventoryAdd": ["新获得的精炼实体道具短名(2-10字，仅限可携带实物；若已有带数量的道具/印记发生数量变化，如三道轮回烙印→四道轮回烙印，务必将最新数量条目写入此处以覆盖旧计数)"],
      "inventoryRemove": ["失去/交出/消耗/烧毁的物品名称(优先与已有物品列表同名)"],
      "knownFactsAdd": ["本章该角色亲眼/亲耳新得知的近期动态(精炼短句)"],
      "coreFactsAdd": ["仅填全书恒定不变的身世/底层铁律！勿填入临时变化的数量或短期计划"],
      "relationshipUpdates": { "char_xxx": "变化后的关系简述" }
    }
  ],
  "newCharacters": [
    {
      "id": "char_new_id",
      "name": "新出场重要角色姓名",
      "gender": "male | female | unknown (尽量根据正文称呼与描写明确 male 或 female)",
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
      "coreFacts": [],
      "relationships": {}
    }
  ],
  "newForeshadowing": [
    { "summary": "仅填真正全新的核心伏笔(每章最多0-2条，已有线索请用foreshadowingUpdates)", "clues": ["具体线索"], "targetResolveVolume": ${currentVolumeNumber} }
  ],
  "foreshadowingUpdates": [
    { "id": "现有伏笔id如fs_001", "status": "hinted | resolved | abandoned", "clueAdd": "新进展", "resolutionNote": "回收或关闭说明" }
  ],
  "canonicalFactsAdd": [
    { "category": "timeline | number | rule | identity | item_custody | location", "fact": "本章首次确立的全书硬事实(0-4条)", "pinned": false, "entities": ["关联人名或地名(可选)"] }
  ],
  "canonicalFactsSupersede": [
    { "id": "旧硬事实id如cf_001", "reason": "仅当原道具归属变更或旧信息被推翻时填写" }
  ],
  "ledgerUpdates": [
    {
      "key": "已有资源key或新追踪的关键资源key(如 clan_troops)",
      "label": "资源名称",
      "owner": "归属人(可选)",
      "unit": "人/件/枚/两等单位",
      "currentDelta": 0,
      "occupiedDelta": 0,
      "maxDelta": 0,
      "reason": "仅当本章正文明确发生了该关键资源数量增减时填写；常规剧情无量化变动留空数组 []"
    }
  ],
  "propReports": [
    { "item": "可以数的关键道具，已登记的沿用原名", "unit": "枚", "holdings": [{ "place": "章末谁拿着或放在哪", "count": 1 }], "gained": 0, "lost": 0 }
  ],
  "worldUpdates": {
    "currentStage": "仅当本章发生明显主舞台/地图切换时填写，否则省略",
    "protagonistTier": "仅当主角实力阶位/官方地位在本章明确晋升或变更时填写，否则省略",
    "factionsUpsert": [
      { "id": "已有势力id或新fac_xxx", "name": "势力名", "stance": "ally | hostile | neutral | fallen", "territory": "据点/管辖范围", "powerLevel": "实力评级", "notes": "本章势力格局新变化", "lastUpdatedVolume": ${currentVolumeNumber} }
    ],
    "regionsUpsert": [
      { "id": "已有地域id或新reg_xxx", "name": "地域/据点名", "controller": "当前控制方", "status": "当前状态", "notes": "本章变更说明" }
    ]
  },
  "readerPromisesAdd": [
    { "category": "mystery | growth | confrontation | relationship | milestone", "promise": "仅填本章新抛出的、让读者挂念未来3-8章的核心期待(0-2条，无新大期待留空 [])", "targetWithinChapters": 5 }
  ],
  "readerPromisesUpdate": [
    { "id": "已有期待id如rp_001", "status": "advanced | fulfilled | retired", "note": "本章实质推进/兑现/结束说明" }
  ],
  "timelineAdvance": {
    "daysElapsed": 0,
    "newTimeOfDay": "深夜(若跨天/次日/过午夜，daysElapsed必须>=1)",
    "majorEventNote": "若发生重大事件可记一句，否则省略"
  }
}
注：propReports 只报本章数量或去向有变化、或首次出现的关键道具，照正文如实写；holdings 列出章末全部存放处，gained 是本章从外面新得的总数，lost 是本章用掉、毁掉或流失的总数，换人保管两者都不算。
注：只有关乎全书长程核心铁律/主角身世/世界底层规则的硬事实才将 pinned 设为 true（常规临时信息保持 false 或省略）。`;
}

const VOLUME_SUMMARY_HINT = `{
  "volumeNumber": 1,
  "title": "卷名",
  "chapterRange": [1, 20],
  "summary": "300-500字本卷高度浓缩总结",
  "majorConsequences": ["改变全书格局的关键后果1", "关键后果2"],
  "worldProgression": {
    "currentStage": "本卷结束后故事所处主舞台/阶段(有切换则更新)",
    "protagonistTier": "本卷结束后主角最新阶位/实力/身份",
    "factionsUpsert": [{ "id": "fac_1", "name": "势力名", "stance": "ally | hostile | neutral | fallen", "territory": "据点", "powerLevel": "现状", "notes": "本卷变化", "lastUpdatedVolume": 1 }],
    "regionsUpsert": [{ "id": "reg_1", "name": "地域名", "controller": "控制方", "status": "当前局势", "notes": "关键变更" }]
  }
}`;

const SAGA_SUMMARY_HINT = `{
  "sagaNumber": 1,
  "title": "本大篇章总称(4-12字)",
  "volumeRange": [1, 4],
  "chapterRange": [1, 80],
  "summary": "350-600字跨卷大事纪，高度提炼主线演进、核心胜负与世界变化",
  "permanentWorldChanges": ["不可逆的格局/势力/规则变化1", "变化2"],
  "keyCharacterArcs": ["核心人物成长/阵亡/反目归宿1", "人物弧光2"]
}`;

export interface ExtractStateInput {
  gateway: LLMGateway;
  beats: ChapterBeats;
  finalBody: string;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFact[];
  timeline: TimelineState;
  worldLedger?: WorldLedger | null;
  closingContext?: VolumeClosingContext;
  /** Let what happened reshape the people it happened to */
  living?: boolean;
}

export async function extractChapterStateDiff(
  input: ExtractStateInput,
): Promise<{ diff: StateExtractionDiff; reasoning?: string }> {
  const stateDiffHint = buildStateDiffHint(input.beats.volumeNumber, input.living);
  const queryTexts = [
    input.beats.title,
    input.beats.coreConflict ?? "",
    ...input.beats.featuredCharacters,
    ...input.beats.beats.map((b) => `${b.sceneLocation} ${b.characters.join(" ")}`),
    input.finalBody.slice(0, 1200),
  ];
  const { detailed: activeChars, dormantIndex } = selectActiveCharactersForContext({
    characters: input.characters,
    currentChapter: input.beats.chapterNumber,
    featuredNamesOrIds: input.beats.featuredCharacters,
    queryTexts,
    maxDetailed: 24,
  });

  const existingChars = activeChars
    .map((c) => {
      const g = c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未知";
      const fac = c.faction ? ` | 势力:${c.faction}` : "";
      const antag =
        c.role === "antagonist"
          ? ` | 反派(${c.antagonistTier ?? "elite"},已败${c.defeatCount ?? 0}次,${c.antagonistLifecycle ?? "active"})`
          : "";
      return `- ${c.id} | ${c.name}(性别:${g}${antag}) | 状态:${c.status}${fac} | 位置:${c.location} | 物品:[${c.inventory.slice(-15).join("、")}]${input.living ? ` | 性子:${c.personalityCore} | 说话:${c.speechStyle}` : ""}`;
    })
    .join("\n");

  const dormantCharsSummary =
    dormantIndex.length > 0
      ? dormantIndex
          .map((c) => `${c.id}:${c.name}(${c.role}/${c.status}${c.faction ? `/${c.faction}` : ""})`)
          .join("，")
      : "";

  const openFs = selectRelevantForeshadowing({
    foreshadowing: input.foreshadowing,
    currentVolume: input.beats.volumeNumber,
    queryTexts,
    maxItems: 25,
  })
    .map((f) => `- ${f.id}（第${f.plantedChapter}章，${f.status}）：${f.summary}`)
    .join("\n");

  const activeCanonicalFacts = selectRelevantCanonicalFacts({
    facts: input.canonicalFacts ?? [],
    queryTexts,
    maxTotal: 45,
  })
    .map((f) => `- ${f.id}（${f.category}${f.pinned ? "/永驻" : ""}，第${f.sourceChapter}章）：${f.fact}`)
    .join("\n");

  const closingDirective = input.closingContext
    ? formatClosingModeDirective(input.closingContext, "archivist")
    : null;

  const existingLedgerResources =
    input.worldLedger?.resources && input.worldLedger.resources.length > 0
      ? input.worldLedger.resources.map((r) => `- ${formatResourceSnapshotLine(r)}`).join("\n")
      : "暂无已追踪的关键量化资源（仅当本章正文明确出现需要持续追踪的关键数量指标时再通过 ledgerUpdates 登记，常规剧情请保持空数组 []）";

  const existingWorldLedgerSummary = formatWorldLedgerForPrompt(input.worldLedger);
  const activePromisesBlock = formatReaderPromisesForPrompt(
    input.worldLedger?.readerPromises,
    input.beats.chapterNumber,
    "archivist",
  );

  const userPrompt = [
    `【当前时间线】第 ${input.timeline.currentDay} 天 · ${input.timeline.timeOfDay}（${input.timeline.seasonOrDate}）`,
    closingDirective ? `\n${closingDirective}` : "",
    "",
    "【当前势力格局与地域版图（若本章出现新势力、势力立场/地盘变化、地域易主或主角阶位晋升，请立即通过 worldUpdates 增量更新并复用已有 id；无变化可省略 worldUpdates）】",
    existingWorldLedgerSummary || "暂无已登记势力与地域（若本章正文首次明确重要势力格局或地盘归属，可在 worldUpdates 中登记）",
    "",
    "【当前活跃读者期待清单（若本章推进、兑现或结束了其中某项，请用 readerPromisesUpdate 复用精确 id 更新；若本章自然抛出新的中短期核心看点，可在 readerPromisesAdd 记录 0–2 条）】",
    activePromisesBlock,
    "",
    "【当前已追踪的关键量化资源（仅有明确变动时复用精确 key 填入 ledgerUpdates，无变动留空 []）】",
    existingLedgerResources,
    "",
    "【已登记的可数道具（上章末去向，有变化时用原名填入 propReports）】",
    formatProps(input.worldLedger?.props) || "暂无",
    "",
    "【当前活跃/关联角色清单（更新时请使用精确 id）】",
    existingChars || "无",
    ...(dormantCharsSummary
      ? [
          `【暂离/已退场老角色索引（若本章再度出场请复用其原 id，严禁重复新建）】：${dormantCharsSummary}`,
        ]
      : []),
    "",
    "【相关未回收伏笔清单（更新时请使用精确 id）】",
    openFs || "无",
    "",
    "【当前关键全书硬事实档案（勿重复新增，仅在变更/推翻时用 canonicalFactsSupersede）】",
    activeCanonicalFacts || "无",
    "",
    `================ 第 ${input.beats.chapterNumber} 章《${input.beats.title}》终稿正文 ================`,
    input.finalBody,
    "",
    ...(input.living
      ? ["growth 只在本章真的有件事改变了某个人时才填，多数章节没有；没有就省略。人物的过去只有正文写到了才记进 coreFactsAdd。"]
      : []),
    "请严格抽取本章增量状态变更包（仅输出纯 JSON）：",
    stateDiffHint,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "archivist",
    messages: [
      { role: "system", content: ARCHIVIST_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: StateExtractionDiffSchema,
    schemaHint: stateDiffHint,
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
  currentWorldLedger?: WorldLedger | null;
}): Promise<{ summary: VolumeSummary; reasoning?: string }> {
  const inVol = input.chapterSummaries.filter(
    (s) => s.volumeNumber === input.volumeOutline.volumeNumber,
  );
  const startCh = inVol[0]?.chapterNumber ?? 1;
  const endCh = inVol[inVol.length - 1]?.chapterNumber ?? startCh;
  const ledgerText = formatWorldLedgerForPrompt(input.currentWorldLedger);

  const userPrompt = [
    `请为已完结的第 ${input.volumeOutline.volumeNumber} 卷《${input.volumeOutline.title}》（第 ${startCh}-${endCh} 章）生成紧凑卷级总结，并同步提炼本卷引起的主舞台/主角阶位/势力与地域版图演进（worldProgression）：`,
    ...(ledgerText ? ["", "【本卷开始前的世界局势与势力格局】", ledgerText] : []),
    "",
    "【本卷各章摘要】",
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

export async function summarizeCompletedSaga(input: {
  gateway: LLMGateway;
  sagaNumber: number;
  volumes: VolumeSummary[];
  currentWorldLedger?: WorldLedger | null;
}): Promise<{ sagaSummary: SagaSummary; reasoning?: string }> {
  const sorted = [...input.volumes].sort((a, b) => a.volumeNumber - b.volumeNumber);
  const firstVol = sorted[0]?.volumeNumber ?? 1;
  const lastVol = sorted[sorted.length - 1]?.volumeNumber ?? firstVol;
  const firstCh = sorted[0]?.chapterRange[0] ?? 1;
  const lastCh = sorted[sorted.length - 1]?.chapterRange[1] ?? firstCh;
  const ledgerText = formatWorldLedgerForPrompt(input.currentWorldLedger);

  const userPrompt = [
    `请将已完结的第 ${firstVol} 至第 ${lastVol} 卷（第 ${firstCh}–${lastCh} 章）压缩归档为第 ${input.sagaNumber} 大篇章大事纪，供后续数百章长程记忆复用：`,
    ...(ledgerText ? ["", "【当前世界与势力版图】", ledgerText] : []),
    "",
    "【待压缩的各卷总结】",
    ...sorted.map(
      (v) =>
        `- 第${v.volumeNumber}卷《${v.title}》（${v.chapterRange[0]}-${v.chapterRange[1]}章）：${v.summary}｜关键后果：${v.majorConsequences.join("；") || "无"}`,
    ),
    "",
    "严格按以下 JSON 结构输出：",
    SAGA_SUMMARY_HINT,
  ].join("\n");

  const result = await generateStructured({
    gateway: input.gateway,
    role: "archivist",
    messages: [
      { role: "system", content: ARCHIVIST_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    schema: SagaSummarySchema,
    schemaHint: SAGA_SUMMARY_HINT,
    label: `archivist:saga-${input.sagaNumber}`,
  });

  return {
    sagaSummary: {
      ...result.data,
      sagaNumber: input.sagaNumber,
      volumeRange: [firstVol, lastVol],
      chapterRange: [firstCh, lastCh],
    },
    reasoning: result.reasoningContent,
  };
}
