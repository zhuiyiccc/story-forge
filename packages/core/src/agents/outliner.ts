import {
  ChapterBeatsSchema,
  type ArcAuditReport,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type NarrativeMode,
  type NovelConfig,
  type SagaSummary,
  type StyleReferenceProfile,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import type { HistorySearchHit } from "../storage/novel-repository.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  formatDynamicChapterContext,
} from "../core/context-assembler.js";
import {
  formatClosingModeDirective,
  type VolumeClosingContext,
} from "../core/closing-mode.js";
import {
  formatNarrativeModeRoleDirective,
  getNarrativeModePreset,
} from "../core/narrative-mode.js";
import {
  selectActiveCharactersForContext,
  selectRelevantForeshadowing,
} from "../core/memory-selector.js";
import { OUTLINER_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

function buildChapterBeatsHint(mode?: NarrativeMode): string {
  const resolved = mode ?? "engaging_plot";
  const payoffDesc =
    resolved === "high_payoff"
      ? "本章真爽点与收获兑现（正面压制/反杀清算 + 对手失态或旁观震撼反差 + 明确实力/反哺/筹码落袋结算，严禁拿狼狈逃命充数）"
      : resolved === "literary_suspense"
        ? "本章阶段性线索突破、拆招反制或认知翻转（保持冷峻张力但必须有实质推进）"
        : "本章给读者的具体爽点或情绪回报（主角反制/打脸/巧用规则破局/拿回主动权/关键收获）";
  const subtextDesc =
    resolved === "high_payoff"
      ? "主角掌握的信息差优势或打脸铺垫（服务正面反差，严禁写成双方打哑谜的谜语对白）"
      : resolved === "literary_suspense"
        ? "人物没说出口的算计、顾忌或情绪暗流（藏进动作停顿与言外之意）"
        : "人物未明说的盘算或顾忌（自然服务博弈，不遮蔽核心冲突与阅读理解）";

  return `{
  "chapterNumber": 1,
  "volumeNumber": 1,
  "title": "精炼有画面感的章节名",
  "povCharacter": "本章唯一主视角人物姓名（默认单视角一气呵成）",
  "openingType": "action | dialogue | detail | consequence | tension",
  "endingType": "hook_dialogue | freeze_action | reveal | reversal | quiet_aftermath",
  "emotionalBeat": "buildup | payoff | reversal | breather | climax_closure",
  "conflictPattern": "本章核心冲突模式简述",
  "openingBridge": "第1拍如何直接承接上一章末尾的未完动作/电话/对峙/约定（第1章写如何300字内切入核心卖点与即时危机）",
  "coreConflict": "本章正面矛盾：谁想达成什么 vs 谁/什么拼死阻拦 + 失败的直接后果/赌注",
  "protagonistGoal": "主角在本章必须主动推进的具体目标（拒绝被动旁观）",
  "midChapterTurn": "中段加速点（第2-3拍，约40%-60%处发生的正面碰撞、线索拼合或阶段性反转，严禁拖到最后10行）",
  "payoffPoint": "${payoffDesc}",
  "chapterHook": "本章章末具体的悬念落点或下章追读钩子(具象动作/信息差，严禁空泛标签)",
  "forbiddenClosingMotifs": ["本章避开的近期收尾空间与道具意象"],
  "featuredCharacters": ["出场人物姓名或id"],
  "beats": [
    {
      "order": 1,
      "sceneLocation": "具体地点（单章聚焦1个前台主战场一气呵成，严禁单章跨多城无过渡碎切；若人物较上章换了地点，必须交代怎么过来的）",
      "characters": ["人物A", "人物B"],
      "action": "本节拍发生的具体动作或交锋（首次提及后台旧怨/新物证/新威胁时，顺带向读者讲清来路）",
      "obstacle": "对手反制、环境限制或人情阻力(至少核心节拍必须填写)",
      "turn": "本节拍内的意外转折、反杀或信息差揭露(全章至少2拍要有清晰turn)",
      "subtext": "${subtextDesc}",
      "delta": "必须达成的实质变化（局势/关系/认知/物品，不少于10字）"
    }
  ],
  "contextGrounding": [
    "【来龙去脉白话铺垫（必写1-3条）】本章首次抛给读者的新旧怨/暗账/新机制/新怪物/人物换地图过渡，必须在正文用1-3句大白话向没看过后台设定表的纯读者讲清前因与来路，严禁当暗号直接甩黑话"
  ],
  "doNotRecap": ["仅限【前文正文已经向读者明确写过】的旧情节禁重复啰嗦（后台设定卡里有但正文尚未向读者讲过的前因严禁放此处，必须放进 contextGrounding 讲清楚！）"],
  "secretsDoNotRevealYet": ["仅放真正留待中后期的大底牌与终极真相（严禁锁住本章眼前冲突的来龙去脉与人物当下动机）"],
  "foreshadowingToPlant": ["本章埋设的远期真伏笔（必须是读者看得懂的具象异常或明确远期疑问，严禁把眼前正在发生的剧情写成半截谜语充当伏笔）"],
  "foreshadowingToAdvanceOrResolve": ["计划推进或回收的既有伏笔ID及方式"],
  "targetWordRange": [2200, 3200]
}`;
}

export interface PacingRegulationInput {
  chapterNumber: number;
  narrativeMode?: NarrativeMode;
  recentSummaries: ChapterSummary[];
  closingMode?: VolumeClosingContext["mode"];
}

/**
 * Pure deterministic pacing & payoff regulator for Outliner.
 * Enforces Golden 3 Chapters hooks, strict separation between true `payoff` (catharsis/protagonist win)
 * and `reversal` (crisis escalation), and chapter-to-chapter seam bridging.
 */
export function buildPacingAndContinuityDirectives(input: PacingRegulationInput): string[] {
  const directives: string[] = [];
  const mode = input.narrativeMode ?? "engaging_plot";
  const preset = getNarrativeModePreset(mode);
  const recent = input.recentSummaries;
  const lastSummary = recent[recent.length - 1];

  // 1. Opening seam handoff directive (Ch 2+)
  if (input.chapterNumber > 1 && lastSummary) {
    const seamParts: string[] = [];
    if (lastSummary.endingState?.trim()) {
      seamParts.push(`章末现场：${lastSummary.endingState.trim()}`);
    }
    if (lastSummary.closingScenePattern?.trim()) {
      seamParts.push(`收尾画面：${lastSummary.closingScenePattern.trim()}`);
    }
    if (lastSummary.unresolvedThreads.length > 0) {
      seamParts.push(`待接悬念：${lastSummary.unresolvedThreads.slice(0, 2).join("；")}`);
    }
    directives.push(
      `【章间硬衔接铁律】上一章（第 ${lastSummary.chapterNumber} 章《${lastSummary.title}》）${seamParts.join("｜") || "刚落下悬念"}。本章 openingBridge 必须明确写出 Beat 1 如何直接承接、回答或桥接上章末尾的未完动作/对话/时间约定，严禁视而不见直接硬切无关人物的日常！`,
    );
  }

  // 2. Golden 3 Chapters front-loaded hook & early payoff guarantee
  if (input.chapterNumber === 1) {
    directives.push(
      "【第 1 章开局原则】开篇迅速切入眼前冲突与本书核心看点，让主角主动行动，中段即有实质碰撞；深层规则或隐藏代价留待后文侧面显形，不作开局说明书灌输。",
    );
  } else if (input.chapterNumber === 2) {
    directives.push(
      "【第 2 章推进原则】紧接第 1 章钩子升级正面矛盾，中段给主角一次亮眼的判断或反制行动。",
    );
  } else if (input.chapterNumber === 3) {
    const hasEarlyPayoff = recent.some(
      (s) => s.emotionalBeat === "payoff" || s.emotionalBeat === "climax_closure",
    );
    if (!hasEarlyPayoff) {
      directives.push(
        "【第 3 章首轮兑现】前 2 章尚未出现明确的主角胜果，本章 emotionalBeat 须选 payoff，安排主角主动破局或反制对手，给读者明确的正向回报。",
      );
    }
  }

  // 3. Rolling payoff guarantee (strictly separating true `payoff` from `reversal`!)
  const isNormalMode = !input.closingMode || input.closingMode === "normal";
  if (isNormalMode && recent.length >= 1 && input.chapterNumber >= 3) {
    let chaptersSinceLastPayoff = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      const emo = recent[i]?.emotionalBeat ?? "buildup";
      if (emo === "payoff" || emo === "climax_closure") {
        break;
      }
      chaptersSinceLastPayoff += 1;
    }

    const recentEmotions = recent.slice(-5).map((s) => s.emotionalBeat ?? "buildup");
    const tail2 = recentEmotions.slice(-2);
    const hasRecentBreather = recentEmotions.some((e) => e === "breather");

    if (chaptersSinceLastPayoff >= preset.payoffMaxGapChapters) {
      directives.push(
        `【情绪兑现调节】最近已连续 ${chaptersSinceLastPayoff} 章未出现真正的主角破局/反制（reversal 只算危机升级，不算 payoff）。本章 emotionalBeat 须选 payoff，在 payoffPoint 安排主角主动反制、抢回主动权或让对手吃瘪的明确胜果。`,
      );
    } else if (tail2.length >= 2 && tail2.every((e) => e === "buildup")) {
      directives.push(
        "【情绪波浪调节】最近已连续 2 章处于蓄压（buildup），本章不再选 buildup，请切换为 payoff 或带反击契机的 reversal。",
      );
    } else if (
      mode !== "high_payoff" &&
      recentEmotions.length >= 4 &&
      !hasRecentBreather
    ) {
      directives.push(
        "【张弛调节】近 4+ 章全程紧绷，本章可在推进冲突的同时融入 1 拍人物关系或情绪温度。",
      );
    }
  }

  // 4. Mid-chapter escalation + single-arena lens order + cold-reader context grounding
  directives.push(
    "【中段推进与单主线镜头秩序】请填写 midChapterTurn（中段碰撞或突破，避免把全部推进拖到结尾）与 payoffPoint；单章严格锚定 1 个前台主现场围绕 povCharacter 一气呵成（严禁单章在三四个地点/支线间来回乱切；人物若较上章换了位置，第 1 拍必须写清转移过渡）。",
    "【来龙去脉与真伏笔铁律（防后台设定透支）】普通读者看不见后台 World Bible、卷纲与角色初始 knownFacts！凡是本章首次向读者抛出的旧怨、暗账、专有机制、新物证/新怪物，必须列入 contextGrounding 并在正文中用 1–3 句白话讲清来龙去脉；伏笔 = 眼前这一仗的前因后果 100% 透明清楚 + 远处留一个具体未解大钩子，严禁把当前对线写成对暗号或谜语人！",
    formatNarrativeModeRoleDirective(mode, "outliner"),
  );

  return directives;
}

export interface GenerateBeatsInput {
  gateway: LLMGateway;
  config: NovelConfig;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger | null;
  chapterNumber: number;
  timeline: TimelineState;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFact[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  historyHits?: HistorySearchHit[];
  latestAudit?: ArcAuditReport;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
}

export async function generateChapterBeats(
  input: GenerateBeatsInput,
): Promise<{ beats: ChapterBeats; reasoning?: string }> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: OUTLINER_SYSTEM_PROMPT,
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    styleReference: input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.config.style.narrativeMode,
  });

  const volumeMsg = buildVolumeContextMessage({
    volumeOutline: input.volumeOutline,
    volumeSummaries: input.volumeSummaries,
    sagaSummaries: input.sagaSummaries,
    worldLedger: input.worldLedger,
  });

  const last5 = input.recentSummaries.slice(-5);
  const last3 = last5.slice(-3);
  const bannedOpenings = Array.from(new Set(last3.slice(-2).map((s) => s.openingType)));
  const bannedEndings = Array.from(new Set(last3.slice(-2).map((s) => s.endingType)));
  const recentPatterns = last5.map((s) => s.conflictPattern);
  const recentClosingMotifs = input.recentSummaries
    .slice(-6)
    .map((s) => s.closingScenePattern)
    .filter((x): x is string => Boolean(x && x.trim()));

  const sketch = input.volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === input.chapterNumber,
  );

  const queryTexts = [
    ...(sketch ? [sketch.workingTitle, sketch.summary, sketch.conflictPattern] : []),
    ...input.recentSummaries.slice(-3).map((s) => s.summary),
    input.directorDirectivesText ?? "",
  ];
  const openFs = selectRelevantForeshadowing({
    foreshadowing: input.foreshadowing,
    currentVolume: input.volumeOutline.volumeNumber,
    queryTexts,
    maxItems: 16,
  });
  const { detailed: activeCast } = selectActiveCharactersForContext({
    characters: input.characters,
    currentChapter: input.chapterNumber,
    queryTexts,
    dormancyWindowChapters: Math.max(30, input.config.chaptersPerVolume * 2),
    maxDetailed: 12,
  });
  const allActiveNames = activeCast.map((c) => c.id);

  const dynamicCtx = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: allActiveNames,
    relevantForeshadowing: openFs,
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries.slice(-6),
    previousChapterTail: input.previousChapterTail,
    historyHits: input.historyHits,
    directorDirectivesText: input.directorDirectivesText,
  });

  const directives: string[] = [
    `请规划第 ${input.chapterNumber} 章（第 ${input.volumeOutline.volumeNumber} 卷）的 L3 结构化细纲。`,
    sketch
      ? `卷纲对应简纲：《${sketch.workingTitle}》[${sketch.conflictPattern}] — ${sketch.summary}`
      : `卷纲未精确列出本章简纲，请承接上一章自然推进本卷核心矛盾「${input.volumeOutline.mainConflict}」。`,
    `弹性字数范围请设为：[${input.config.style.targetWords.min}, ${input.config.style.targetWords.max}]。`,
  ];

  if (bannedOpenings.length > 0) {
    directives.push(`【开篇轮换硬禁令】本章 openingType 严禁选用：${bannedOpenings.join("、")}`);
  }
  if (bannedEndings.length > 0) {
    directives.push(`【收尾轮换硬禁令】本章 endingType 严禁选用：${bannedEndings.join("、")}`);
  }
  if (recentPatterns.length > 0) {
    directives.push(`【桥段多样性】近 ${recentPatterns.length} 章已用冲突模式：${recentPatterns.join(" → ")}，本章必须主动变奏，禁止换皮重复相同流程。`);
  }
  if (recentClosingMotifs.length > 0) {
    directives.push(
      `【收尾意象硬避让】近 6 章收尾空间/动作已使用：${recentClosingMotifs.join(" ｜ ")}。请在 forbiddenClosingMotifs 中列出须避开的意象，并为本章设计完全不同空间与动作落点的 chapterHook。`,
    );
  }

  directives.push(
    ...buildPacingAndContinuityDirectives({
      chapterNumber: input.chapterNumber,
      narrativeMode: input.config.style.narrativeMode,
      recentSummaries: input.recentSummaries,
      closingMode: input.closingContext?.mode,
    }),
  );

  if (input.closingContext) {
    const closingDirective = formatClosingModeDirective(input.closingContext, "outliner");
    if (closingDirective) {
      directives.push("", closingDirective);
    }
  }
  if (input.latestAudit) {
    const openIds = new Set(openFs.map((f) => f.id));
    const stillOverdue = input.latestAudit.overdueForeshadowingIds.filter((id) => openIds.has(id));
    if (stillOverdue.length > 0) {
      directives.push(
        `【周期校准催收（源自第 ${input.latestAudit.auditedAtChapter} 章复盘）】请优先在本章安排推进/回收以下仍未解决的临期伏笔：${stillOverdue.join("、")}`,
      );
    }
    if (input.latestAudit.bannedConflictPatterns && input.latestAudit.bannedConflictPatterns.length > 0) {
      directives.push(
        `【周期复盘桥段硬禁令】严禁再次使用以下同质化桥段模板：${input.latestAudit.bannedConflictPatterns.join("；")}`,
      );
    }
    if (input.latestAudit.repeatedPatternsWarning.length > 0) {
      directives.push(
        `【重复套路警示】${input.latestAudit.repeatedPatternsWarning.slice(0, 3).join("；")}`,
      );
    }
    if (input.latestAudit.pacingAdjustments.length > 0) {
      directives.push(`【节奏校准建议】${input.latestAudit.pacingAdjustments.join("；")}`);
    }
  }

  const beatsHint = buildChapterBeatsHint(input.config.style.narrativeMode);
  directives.push("", "严格按以下 JSON 结构输出：", beatsHint);

  const result = await generateStructured({
    gateway: input.gateway,
    role: "outliner",
    messages: [
      { role: "system", content: staticPrefix },
      { role: "user", content: volumeMsg },
      { role: "user", content: `${dynamicCtx}\n\n【本次策划任务】\n${directives.join("\n")}` },
    ],
    schema: ChapterBeatsSchema,
    schemaHint: beatsHint,
    label: `outliner:ch-${input.chapterNumber}`,
  });

  // Normalize exact chapter/volume numbers & enforce closing-mode invariants defensively
  const normalized: ChapterBeats = {
    ...result.data,
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeOutline.volumeNumber,
    emotionalBeat:
      input.closingContext && input.closingContext.mode !== "normal"
        ? "climax_closure"
        : result.data.emotionalBeat,
    foreshadowingToPlant:
      input.closingContext?.mode === "book_finale" && !input.closingContext.openEnding
        ? []
        : result.data.foreshadowingToPlant,
    forbiddenClosingMotifs: Array.from(
      new Set([...(result.data.forbiddenClosingMotifs ?? []), ...recentClosingMotifs]),
    ),
  };

  return {
    beats: normalized,
    reasoning: result.reasoningContent,
  };
}
