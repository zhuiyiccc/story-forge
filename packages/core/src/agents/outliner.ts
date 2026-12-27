import { z } from "zod";
import {
  ChapterAngleBakeoffSchema,
  ChapterBeatsSchema,
  HOOK_TYPE_LABELS,
  RESOLUTION_TYPE_LABELS,
  ResolutionTypeSchema,
  type ArcAuditReport,
  type BookOutline,
  type CanonicalFact,
  type ChapterAngleBakeoff,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type HookType,
  type NarrativeMode,
  type NovelConfig,
  type NumericResourceEntry,
  type ResolutionType,
  type SagaSummary,
  type StyleReferenceProfile,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import type { HistorySearchHit } from "../storage/novel-repository.js";
import type { ChatMessage, LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  findOutlineConflicts,
  formatOutlineConflicts,
  validatePropTracks,
} from "./outline-checker.js";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  formatDynamicChapterContext,
} from "../core/context-assembler.js";
import {
  classifyChapterTier,
  shouldRunOutlinerBakeoff,
} from "../core/chapter-tier.js";
import {
  buildChapterContractDirective,
  validateChapterContractGate,
} from "../core/chapter-contract.js";
import {
  detectPrematureSpoilerLeak,
  extractLockedFutureSpoilerTerms,
  type LockedSpoilerTerm,
} from "../core/spoiler-guard.js";
import {
  formatClosingModeDirective,
  type VolumeClosingContext,
} from "../core/closing-mode.js";
import {
  formatNarrativeModeRoleDirective,
  getNarrativeModePreset,
} from "../core/narrative-mode.js";
import {
  parseChineseOrArabicNumber,
  validatePlannedLedgerDeltas,
} from "../core/numeric-ledger.js";
import { formatReaderPromisesForPrompt } from "../core/reader-promises.js";
import {
  selectActiveCharactersForContext,
  selectRelevantForeshadowing,
} from "../core/memory-selector.js";
import { OUTLINER_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

const ALL_RESOLUTION_TYPES = ResolutionTypeSchema.options;

export function inferResolutionTypeFromSummary(
  summary: Pick<ChapterSummary, "resolutionType" | "conflictPattern" | "summary">,
): ResolutionType | undefined {
  if (summary.resolutionType) return summary.resolutionType;
  const blob = `${summary.conflictPattern} ${summary.summary}`;
  if (
    /(?:当众念账|当众核验|翻开教典|引教典|附则|回执原文|署名|判词|录事照录|核账|对账|证物缺失|法条反扣|程序反将)/.test(
      blob,
    )
  ) {
    return "evidence_rule_check";
  }
  if (/(?:晋[一二三四五六七八九]阶|觉醒|播火|燃质|新机制|越阶)/.test(blob)) {
    return "power_breakthrough";
  }
  if (/(?:自尽|断后|咬断舌头|以命换|断腕)/.test(blob)) {
    return "cost_sacrifice";
  }
  if (/(?:分兵|借势|挑拨|内斗|借刀|选边)/.test(blob)) {
    return "faction_leverage";
  }
  if (/(?:潜入|夜潜|偷换|暗度陈仓|暗渠.*夺)/.test(blob)) {
    return "stealth_infiltration";
  }
  if (/(?:设局|诱敌|陷阱|伏击|反猎杀)/.test(blob)) {
    return "tactical_trap";
  }
  if (/(?:异象|神威|未知.*震慑|敬畏)/.test(blob)) {
    return "unseen_deterrence";
  }
  if (/(?:砸碎|硬撼|正面压制|一锤|砸翻|反杀)/.test(blob)) {
    return "force_suppression";
  }
  return undefined;
}

export function computeCooldownLockedResolutionTypes(
  recentSummaries: ChapterSummary[],
  windowSize = 4,
  maxCountInWindow = 2,
): ResolutionType[] {
  const windowSlice = recentSummaries.slice(-windowSize);
  const counts = new Map<ResolutionType, number>();
  for (const s of windowSlice) {
    const rt = inferResolutionTypeFromSummary(s);
    if (rt) {
      counts.set(rt, (counts.get(rt) ?? 0) + 1);
    }
  }
  return ALL_RESOLUTION_TYPES.filter((rt) => (counts.get(rt) ?? 0) >= maxCountInWindow);
}

export interface OutlinerGateOptions {
  cooldownLockedResolutionTypes: ResolutionType[];
  characters: CharacterState[];
  ledgerResources: NumericResourceEntry[];
  hasDirectorOverride: boolean;
  /** Optional volume outline + chapter number enabling deterministic state-contract validation */
  volumeOutline?: VolumeOutline;
  chapterNumber?: number;
  /** Optional locked future-chapter reveal terms blocked from premature leaking */
  lockedSpoilerTerms?: LockedSpoilerTerm[];
}

const PROCEDURAL_FILIBUSTER_MARKERS =
  /(?:当众念账|当众报账|翻开账册|核对账目|引教典[^。，]{0,8}附则|照录在案|回执措辞|证物缺失|判词存疑|暂缓采信|暂缓执行)/g;
const PERMANENT_RETIRE_OUTCOME_REGEX =
  /(?:击杀|斩杀|诛杀|灭杀|毙命|身死|陨落|伏诛|自尽|自裁|同归于尽|重残|废去|废黜|被废|免职|撤职|撤换|革职|罢免|卸任|开除|除名|收押|押走|押入|关押|羁押|入狱|逮捕|被捕|擒获|生擒|拿下|伏法|认罪|落网|驱逐|逐出|赶出|滚出|流放|放逐|调离|外放|逃亡|逃遁|逃窜|远遁|遁走|败逃|败走|溃败|溃逃|惨败|覆灭|瓦解|解散|失势|彻底下台|下台|倒台|交出权柄|换任|破产|封杀|解约|退学|辞职|投降|归降|臣服|落幕|出局|退场|下线|永久退出|退出舞台|永久离场)/;
const RUBBER_BAND_STALL_REGEX = /(?:退半步|暂缓执行|改日再核|待回执再定|待大执事回执|下次再算)/;

const TITLE_QUANTIFIED_ITEM_REGEX =
  /(?!第)([一二两三四五六七八九十\d]+)(道|枚|块|颗|把|件|重|层)([\u4e00-\u9fff]{2,5})/g;
const IGNORED_TITLE_NOUN_REGEX =
  /^(?:山河|江山|天地|人间|风云|沧海|霜雪|星辰|日月|风雨|重围|阴影|迷雾|门户|光影|身影|人影)$/;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Detects concrete numeric contradictions between a chapter's title (e.g. 《三道烙印》)
 * and the explicit counts stated in its beats/payoff/hook (e.g. only reaching "一道烙印").
 * Returns a Chinese diagnostic message on contradiction, or null when aligned / non-quantified.
 */
export function detectTitleBeatsNumericConflict(
  beats: Pick<ChapterBeats, "title" | "coreConflict" | "payoffPoint" | "chapterHook" | "beats">,
): string | null {
  const title = beats.title.trim();
  if (!title) return null;

  const beatsCorpus = [
    beats.coreConflict ?? "",
    beats.payoffPoint ?? "",
    beats.chapterHook ?? "",
    ...beats.beats.map((b) => `${b.action} ${b.obstacle ?? ""} ${b.turn ?? ""} ${b.delta}`),
  ].join("；");
  if (!beatsCorpus.trim()) return null;

  TITLE_QUANTIFIED_ITEM_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TITLE_QUANTIFIED_ITEM_REGEX.exec(title)) !== null) {
    const rawNum = match[1];
    const unit = match[2];
    const noun = match[3];
    if (!rawNum || !unit || !noun) continue;
    if (IGNORED_TITLE_NOUN_REGEX.test(noun)) continue;
    const titleCount = parseChineseOrArabicNumber(rawNum);
    if (titleCount === null || titleCount < 1 || titleCount > 20) continue;

    const unitEsc = escapeRegExp(unit);
    const nounEsc = escapeRegExp(noun);
    const directRe = new RegExp(
      `([一二两三四五六七八九十\\d]+)${unitEsc}[\\u4e00-\\u9fff]{0,4}${nounEsc}`,
      "g",
    );
    const reverseRe = new RegExp(
      `${nounEsc}[^。；\\n]{0,10}(?:增至|涨至|涨到|升至|降至|减至|只有|仅剩|变为|成了|达到|共有|已有|共计|累计)([一二两三四五六七八九十\\d]+)${unitEsc}`,
      "g",
    );

    const observedCounts = new Set<number>();
    let m: RegExpExecArray | null;
    while ((m = directRe.exec(beatsCorpus)) !== null) {
      const n = m[1] ? parseChineseOrArabicNumber(m[1]) : null;
      if (n !== null && n >= 1 && n <= 99) observedCounts.add(n);
    }
    while ((m = reverseRe.exec(beatsCorpus)) !== null) {
      const n = m[1] ? parseChineseOrArabicNumber(m[1]) : null;
      if (n !== null && n >= 1 && n <= 99) observedCounts.add(n);
    }

    if (observedCounts.size > 0 && !observedCounts.has(titleCount)) {
      const observedList = Array.from(observedCounts)
        .sort((a, b) => a - b)
        .map((n) => `${n}${unit}`)
        .join(" / ");
      return `章节标题《${title}》中的量化表述「${rawNum}${unit}${noun}」与本章细纲实际数量（${observedList}${noun}）不一致！请修改 title 使其严格对齐细纲实际进展，或核对细纲中的数量描写。`;
    }
  }
  return null;
}

/**
 * Builds deterministic guardrails that keep Outliner (and its two-angle bake-off)
 * from dropping the current sketch's core causal deliverables/props or prematurely
 * pulling future-milestone boss threats/reveals into an early chapter.
 */
export function buildSketchAndMilestoneGuard(
  volumeOutline: VolumeOutline,
  chapterNumber: number,
): string {
  const lines: string[] = [];
  const sketch = volumeOutline.chapterSketches.find((sk) => sk.chapterNumber === chapterNumber);
  if (sketch) {
    lines.push(
      `【本章卷纲核心战果底线】须落实《${sketch.workingTitle}》的核心因果与关键物件获取（${sketch.summary}），勿跳过应完成的击杀/破局/取物步骤。`,
    );
  }

  const futureMilestones = (volumeOutline.milestones ?? [])
    .filter((m) => m.targetChapter > chapterNumber + 1)
    .sort((a, b) => a.targetChapter - b.targetChapter)
    .slice(0, 4);
  if (futureMilestones.length > 0) {
    lines.push(
      `【后续里程碑首秀禁越界】以下节点留待后续章号，第 ${chapterNumber} 章禁止抢跑其大敌或核心揭示：`,
      ...futureMilestones.map((m) => `  - 第 ${m.targetChapter} 章里程碑：${m.event}`),
    );
  }

  return lines.join("\n");
}

export function buildOutlinerGateSchema(options: OutlinerGateOptions) {
  return ChapterBeatsSchema.superRefine((beats, ctx) => {
    // 0. Enforce concrete title-vs-beats numeric consistency
    const titleConflict = detectTitleBeatsNumericConflict(beats);
    if (titleConflict) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["title"],
        message: titleConflict,
      });
    }

    // 0.5 Enforce physical spoiler lock: block premature leak of locked future-chapter reveal terms
    if (!options.hasDirectorOverride && options.lockedSpoilerTerms && options.lockedSpoilerTerms.length > 0) {
      const leak = detectPrematureSpoilerLeak(beats, options.lockedSpoilerTerms);
      if (leak) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [leak.location.startsWith("beats[") ? "beats" : (leak.location as keyof ChapterBeats)],
          message: `远期剧透硬拦截：细纲（${leak.location}）提前泄露了尚未解锁的后期关键揭示词「${leak.term}」（原定解锁节点：${leak.source}，第 ${leak.unlockChapter} 章附近）！严禁在早期章节提前抖出该词或铭文，请删除该词并改用当前阶段已有的具体冲突或物理线索制造悬念。`,
        });
      }
    }

    // 0.6 Enforce inter-chapter state contract & core causal progression consistency
    if (options.volumeOutline && options.chapterNumber) {
      const contractErrors = validateChapterContractGate({
        beats,
        volumeOutline: options.volumeOutline,
        chapterNumber: options.chapterNumber,
        hasDirectorOverride: options.hasDirectorOverride,
      });
      for (const err of contractErrors) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["chapterContract"],
          message: err,
        });
      }
    }

    // 1. Always enforce Numeric Ledger arithmetic & non-negative pool invariants
    const ledgerErrors = validatePlannedLedgerDeltas(
      options.ledgerResources,
      beats.plannedLedgerDeltas ?? [],
    );
    for (const err of ledgerErrors) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plannedLedgerDeltas"],
        message: err,
      });
    }

    for (const err of validatePropTracks(beats.propTracks ?? [], beats.beats.length)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["propTracks"], message: err });
    }

    if (options.hasDirectorOverride) {
      return;
    }

    const effectiveResolution =
      beats.resolutionType ??
      inferResolutionTypeFromSummary({
        conflictPattern: beats.conflictPattern,
        summary: [
          beats.coreConflict ?? "",
          beats.payoffPoint ?? "",
          ...beats.beats.map((b) => `${b.action} ${b.turn ?? ""} ${b.delta}`),
        ].join(" "),
      });

    // 2. Enforce ResolutionType sliding-window cooldown lock + anti-label-spoofing check
    if (
      effectiveResolution &&
      options.cooldownLockedResolutionTypes.includes(effectiveResolution)
    ) {
      const allowedList = ALL_RESOLUTION_TYPES.filter(
        (t) => !options.cooldownLockedResolutionTypes.includes(t),
      )
        .map((t) => `${t}(${RESOLUTION_TYPE_LABELS[t]})`)
        .join(" / ");
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resolutionType"],
        message: `破局手段「${effectiveResolution}（${RESOLUTION_TYPE_LABELS[effectiveResolution]}）」在近 4 章已用满 2 次，处于代码冷却锁定状态！请改用：${allowedList}`,
      });
    } else if (options.cooldownLockedResolutionTypes.includes("evidence_rule_check")) {
      const combinedPlot = [
        beats.coreConflict ?? "",
        beats.payoffPoint ?? "",
        ...beats.beats.map((b) => `${b.action} ${b.turn ?? ""} ${b.delta}`),
      ].join(" ");
      const filibusterHits = combinedPlot.match(PROCEDURAL_FILIBUSTER_MARKERS) ?? [];
      if (filibusterHits.length >= 2 && (beats.retiredAntagonistIds ?? []).length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["payoffPoint"],
          message: `反套路换皮拦截：「evidence_rule_check（规则反制/程序举证）」已触发冷却锁！严禁仅换个枚举标签却在细纲里继续套用程序条文扯皮拖延（命中：${filibusterHits.slice(0, 3).join("、")}），必须实质切换为其他破局方式（如正面交锋、战术设局、势力博弈、智谋破解或谈判破局）！`,
        });
      }
    }

    // 3. Block permanently retired / dead / captured antagonists from returning as active street blockers
    const featuredSet = new Set(beats.featuredCharacters.map((s) => s.trim()));
    const beatCharacterSet = new Set(
      beats.beats.flatMap((b) => b.characters.map((s) => s.trim())),
    );
    for (const char of options.characters) {
      if (char.role !== "antagonist") continue;
      const inFeatured =
        featuredSet.has(char.id) ||
        featuredSet.has(char.name) ||
        char.aliases.some((a) => featuredSet.has(a));
      const inBeatChars =
        beatCharacterSet.has(char.id) ||
        beatCharacterSet.has(char.name) ||
        char.aliases.some((a) => beatCharacterSet.has(a));
      if (
        (inFeatured || inBeatChars) &&
        (char.antagonistLifecycle === "retired" ||
          char.status === "dead" ||
          char.status === "captured")
      ) {
        const where = [
          inFeatured ? "featuredCharacters" : "",
          inBeatChars ? "beats[].characters" : "",
        ]
          .filter(Boolean)
          .join(" 和 ");
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [inFeatured ? "featuredCharacters" : "beats"],
          message: `反派状态机硬拦截：反派「${char.name}」(${char.id}) 已退场下线（状态=${char.status}/${char.antagonistLifecycle}），当前仍出现在 ${where} 中，严禁再次安排出场反复跳脸！请将其从 featuredCharacters 与 beats[].characters 中移除并启用新对手。`,
        });
      }
    }

    // 4. Enforce forced retirement/liquidation on over-limit `must_retire` antagonists
    const retiredSet = new Set((beats.retiredAntagonistIds ?? []).map((s) => s.trim()));
    const outcomeText = [
      beats.payoffPoint ?? "",
      beats.midChapterTurn ?? "",
      beats.chapterHook ?? "",
      ...beats.beats.map((b) => `${b.action} ${b.turn ?? ""} ${b.delta}`),
    ].join(" ");

    for (const char of options.characters) {
      if (
        char.role !== "antagonist" ||
        char.antagonistLifecycle !== "must_retire" ||
        char.status === "dead" ||
        char.status === "captured"
      ) {
        continue;
      }
      const inFeatured =
        featuredSet.has(char.id) ||
        featuredSet.has(char.name) ||
        char.aliases.some((a) => featuredSet.has(a));
      const inBeatChars =
        beatCharacterSet.has(char.id) ||
        beatCharacterSet.has(char.name) ||
        char.aliases.some((a) => beatCharacterSet.has(a));
      const isOnstage = inFeatured || inBeatChars;

      if (!isOnstage) continue;

      const markedRetired =
        retiredSet.has(char.id) ||
        retiredSet.has(char.name) ||
        char.aliases.some((a) => retiredSet.has(a));
      const hasPermanentExit = PERMANENT_RETIRE_OUTCOME_REGEX.test(outcomeText);
      const hasRubberBandStall = RUBBER_BAND_STALL_REGEX.test(outcomeText) && !hasPermanentExit;
      const tier = char.antagonistTier ?? "elite";
      const defeats = char.defeatCount ?? 2;

      if (!markedRetired) {
        const where = [
          inFeatured ? "featuredCharacters" : "",
          inBeatChars ? "beats[].characters" : "",
        ]
          .filter(Boolean)
          .join(" 和 ");
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["retiredAntagonistIds"],
          message: `阶段性对手超限退场门禁：对手「${char.name}」(${char.id}，阶位=${tier}，累计已受挫 ${defeats} 次) 已触发 must_retire 退场阈值，当前仍出现在 ${where} 中但未填入 retiredAntagonistIds！请二选一：(1) 将 "${char.id}" 填入 retiredAntagonistIds 并在 payoffPoint 与节拍中明确写出其彻底落幕出局（如溃败、逐出、撤换、斩杀、收押、破产、倒台、逃亡、退场等）；(2) 若本章不解决他，请将「${char.name}」/「${char.id}」从 featuredCharacters 与所有 beats[].characters 中彻底移除。`,
        });
      } else if (hasRubberBandStall) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["payoffPoint"],
          message: `阶段性对手超限退场门禁：你已将「${char.name}」(${char.id}) 填入 retiredAntagonistIds，但细纲中仍出现退半步/暂缓类拖延表述且未落实彻底落幕结局！请删去暂缓表述，明确写出其永久出局结局（如溃败逃亡、逐出、撤换、击杀、收押、破产、倒台或彻底退场）。`,
        });
      } else if (!hasPermanentExit) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["payoffPoint"],
          message: `阶段性对手超限退场门禁：你已将「${char.name}」(${char.id}) 填入 retiredAntagonistIds，但在 payoffPoint 与节拍中未检测到明确的彻底落幕出局结果！请在 payoffPoint 或节拍 delta 中明确写出「${char.name}」的永久退场结局（如：溃败、逐出、撤换、击杀/斩杀/身死、收押/被捕、破产、倒台、流放、逃亡、落幕或出局）。`,
        });
      }
    }
  });
}

function buildChapterBeatsHint(
  mode?: NarrativeMode,
  allowedResolutionTypes: ResolutionType[] = ALL_RESOLUTION_TYPES,
  hasTrackedResources = false,
): string {
  const resolved = mode ?? "engaging_plot";
  const payoffDesc =
    resolved === "high_payoff"
      ? "本章真爽点与战果兑现（主动破局/反制解决阻碍 + 清晰预期反差或对手/旁观反馈 + 明确成长/局势/实质进展，严禁拿被动退缩或无进展扯皮充数）"
      : resolved === "literary_suspense"
        ? "本章阶段性线索突破、拆招反制或认知翻转（保持冷峻张力但必须有实质推进）"
        : "本章给读者的具体爽点或情绪回报（主角反制/破局/拿回主动权/关键进展）";
  const subtextDesc =
    resolved === "high_payoff"
      ? "主角掌握的信息差优势或反转铺垫（服务清晰反差，严禁写成双方打哑谜的谜语对白）"
      : resolved === "literary_suspense"
        ? "人物没说出口的算计、顾忌或情绪暗流（藏进动作停顿与言外之意）"
        : "人物未明说的盘算或顾忌（自然服务博弈，不遮蔽核心冲突与阅读理解）";
  const resolutionUnion = allowedResolutionTypes.join(" | ");
  const plannedLedgerField = hasTrackedResources
    ? `  "plannedLedgerDeltas": [
    {
      "key": "已有资源key(仅当本章实际发生该资源数量变动时填写，无变动留空 [])",
      "label": "资源名",
      "owner": "归属人",
      "unit": "单位",
      "currentDelta": 0,
      "occupiedDelta": 0,
      "maxDelta": 0,
      "reason": "变动原因"
    }
  ],
`
    : "";

  return `{
  "chapterNumber": 1,
  "volumeNumber": 1,
  "title": "精炼有画面感的章节名（若含具体数量词，必须与本章实际达成的计数严格一致）",
  "povCharacter": "本章唯一主视角人物姓名（默认单视角一气呵成）",
  "openingType": "action | dialogue | detail | consequence | tension",
  "endingType": "hook_dialogue | freeze_action | reveal | reversal | quiet_aftermath",
  "emotionalBeat": "buildup | payoff | reversal | breather | climax_closure",
  "emotionalArc": "可选：一句话勾勒本章人物的情绪流向与心理落差（如：侥幸松气→察觉异常的冷意→针锋相对→险胜后的隐忧）",
  "premiseEcho": "可选：仅当剧情自然触及时，轻点一笔呼应全书核心卖点或主角深层执念（切忌生硬喊口号；无自然切入点直接省略）",
  "hookType": "cognitive_twist | reward_tease | relational_shift | dilemma | escalation | lingering_aftermath（可选：章末追读钩子风味）",
  "resolutionType": "${resolutionUnion}",
  "conflictPattern": "本章核心冲突模式简述",
  "openingBridge": "第1拍如何直接承接上一章末尾的未完动作、对白、局面或约定（第1章写如何迅速切入核心卖点与眼前矛盾）",
  "coreConflict": "本章正面矛盾：谁想达成什么 vs 谁/什么阻拦 + 失败的直接后果",
  "protagonistGoal": "主角在本章必须主动推进的具体目标（拒绝被动旁观）",
  "midChapterTurn": "中段加速点（第2-3拍，约40%-60%处发生的正面碰撞、线索拼合或阶段性反转，严禁拖到最后10行）",
  "payoffPoint": "${payoffDesc}",
  "chapterHook": "本章章末具体的悬念落点或下章追读钩子(具象动作/信息差，严禁空泛标签)",
  "chapterContract": {
    "endLocation": "本章结束时主角/POV 所处的具体地点",
    "allowsSceneJump": false,
    "nextChapterHandoffStatus": "aligned | replan_next_sketch（与下章简纲前提兼容填 aligned；若本章反转必须提前跳地点/改道则显式填 replan_next_sketch 通知下章顺势适配）",
    "handoffNote": "一句说明本章收尾如何顺滑交接下一章（或为何需要下章改道适配）",
    "requiredDeliverables": ["本章必须落地的核心结果/物件/状态变化（1-3条）"]
  },
  "forbiddenClosingMotifs": ["本章避开的近期收尾空间与道具意象"],
  "featuredCharacters": ["出场人物姓名或id"],
  "retiredAntagonistIds": ["仅当本章让某个阶段性对手彻底落幕出局/永久退出当前主线时填入其id，否则留空 []"],
${plannedLedgerField}  "propTracks": [
    {
      "item": "本章数量或去向影响剧情的可计数道具（没有则整个数组留空）",
      "unit": "量词",
      "states": [
        { "afterBeat": 0, "holdings": [{ "place": "开章时在谁手里/放在哪", "count": <数量> }], "totalChange": 0 },
        { "afterBeat": <发生变动的节拍序号>, "holdings": [{ "place": "每一处都要列，包括已交给别人的", "count": <数量> }], "totalChange": <新获得为正、损毁为负，仅转移填 0> }
      ]
    }
  ],
  "beats": [
    {
      "order": 1,
      "weight": "brief | normal | spotlight（过渡快切标 brief，焦点名场面标 spotlight，其余 normal）",
      "sceneLocation": "具体地点（换场须交代过渡）",
      "characters": ["人物A", "人物B"],
      "action": "本拍戏剧目标与关键碰撞（简明写出核心事件，把微操与对白呼吸留给正文）",
      "obstacle": "阻力/反制",
      "turn": "拍内转折或信息差（全章至少 2 拍有清晰 turn）",
      "subtext": "${subtextDesc}",
      "delta": "实质变化（局势/关系/认知/物品，≥10字）"
    }
  ],
  "contextGrounding": ["本章首次抛给读者的前因/物件/机制（1-3条，供正文用白话点清）"],
  "doNotRecap": ["仅限前文正文已写过的旧情节"],
  "secretsDoNotRevealYet": ["留待中后期的大底牌"],
  "foreshadowingToPlant": ["本章埋设的具体远期悬念（0-2条）"],
  "foreshadowingToAdvanceOrResolve": ["计划推进/回收的既有伏笔ID及方式"],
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
      "【第 1 章开局原则】开篇迅速切入眼前冲突与本书核心看点，让主角主动行动，中段即有实质碰撞；深层规则或隐藏秘密留待后文侧面显形，不作开局说明书灌输。",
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

  // 4. Mid-chapter escalation & role mode delta
  directives.push(
    "【节拍数量】beats 共 3–6 拍，绝不超过 6 拍；内容多就合并次要节拍。",
    "【中段推进】须填写 midChapterTurn（中段碰撞或突破）与 payoffPoint，保持单章叙事连贯、换场交代过渡。",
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
  previousBeats?: ChapterBeats | null;
  historyHits?: HistorySearchHit[];
  latestAudit?: ArcAuditReport;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
}

const CHAPTER_ANGLE_BAKEOFF_HINT = `{
  "options": [
    {
      "angleName": "方案A名称（稳健正面推进）",
      "coreHook": "核心矛盾切入点与读者最挂念的悬念问题",
      "spotlightIdea": "本章最具记忆点的焦点名场面构想",
      "emotionalShift": "人物情绪流向与心理落差",
      "endingHookIdea": "章末令人想翻下一页的具体落点",
      "strengthsAndRisks": "优势与潜在平淡风险简评"
    },
    {
      "angleName": "方案B名称（另辟蹊径/意料之外的高张力切入）",
      "coreHook": "与方案A截然不同的矛盾角度、信息差或关系碰撞",
      "spotlightIdea": "更有反差感或情绪爆发力的焦点场面构想",
      "emotionalShift": "更具张力的人物情绪流向",
      "endingHookIdea": "不同于近章套路的章末钩子落点",
      "strengthsAndRisks": "优势与逻辑风险简评"
    }
  ],
  "selectedIndex": 0,
  "selectionReason": "站在普通读者视角，从新鲜感、焦点戏记忆点、情绪张力、章末翻页欲与前文连贯度说明为何选定该方案（0代表方案A，1代表方案B）"
}`;

export function formatSelectedBakeoffDirective(bakeoff: ChapterAngleBakeoff): string {
  const chosen = bakeoff.options[bakeoff.selectedIndex];
  const label = bakeoff.selectedIndex === 0 ? "方案A" : "方案B";
  return [
    `【双案构思竞优胜出方向（已选定 ${label}：《${chosen.angleName}》）】`,
    `- 胜出理由：${bakeoff.selectionReason}`,
    `- 核心悬念切入：${chosen.coreHook}`,
    `- 焦点名场面构想：${chosen.spotlightIdea}`,
    `- 情绪流向：${chosen.emotionalShift}`,
    `- 章末钩子落点：${chosen.endingHookIdea}`,
    "请以该胜出构思为主干展开本章正式 L3 细纲，同时严格落实本章卷纲核心战果/关键道具获取，不提前透支后续里程碑大敌，并遵守所有连续性、时间线、认知边界与门禁约束。",
  ].join("\n");
}

export async function generateChapterBeats(
  input: GenerateBeatsInput,
): Promise<{
  beats: ChapterBeats;
  reasoning?: string;
  bakeoff?: ChapterAngleBakeoff;
}> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: OUTLINER_SYSTEM_PROMPT,
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    styleReference: input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.config.style.narrativeMode,
    audience: "outliner",
    currentVolumeNumber: input.volumeOutline.volumeNumber,
  });

  const volumeMsg = buildVolumeContextMessage({
    volumeOutline: input.volumeOutline,
    volumeSummaries: input.volumeSummaries,
    sagaSummaries: input.sagaSummaries,
    focusChapterNumber: input.chapterNumber,
    sketchWindowBefore: 1,
    sketchWindowAfter: 3,
    keepAllMilestones: true,
  });

  const last5 = input.recentSummaries.slice(-5);
  const last3 = last5.slice(-3);
  const bannedOpenings = Array.from(new Set(last3.slice(-2).map((s) => s.openingType)));
  const bannedEndings = Array.from(new Set(last3.slice(-2).map((s) => s.endingType)));
  const recentPatterns = last5.map((s) => s.conflictPattern);
  const recentHookTypes = last3
    .map((s) => s.hookType)
    .filter((h): h is HookType => Boolean(h));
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
  const immediateFocusCorpus = [
    sketch?.workingTitle ?? "",
    sketch?.summary ?? "",
    input.previousChapterTail ?? "",
    input.directorDirectivesText ?? "",
  ].join(" ");
  const { detailed: activeCast } = selectActiveCharactersForContext({
    characters: input.characters,
    currentChapter: input.chapterNumber,
    queryTexts,
    dormancyWindowChapters: Math.max(30, input.config.chaptersPerVolume * 2),
    maxDetailed: 12,
  });
  const primaryCharacterRefs = activeCast
    .filter(
      (c) =>
        c.role === "protagonist" ||
        (c.name.length >= 2 && immediateFocusCorpus.includes(c.name)) ||
        c.aliases.some((a) => a.length >= 2 && immediateFocusCorpus.includes(a)),
    )
    .map((c) => c.id);
  const entityRefs = Array.from(
    new Set(
      activeCast
        .filter((c) => primaryCharacterRefs.includes(c.id))
        .flatMap((c) => [c.name, ...c.aliases, c.faction ?? "", c.location])
        .map((s) => s.trim())
        .filter((s) => s.length >= 2),
    ),
  );
  const openFs = selectRelevantForeshadowing({
    foreshadowing: input.foreshadowing,
    currentVolume: input.volumeOutline.volumeNumber,
    queryTexts,
    entityRefs,
    maxItems: 16,
  });
  const allActiveNames = activeCast.map((c) => c.id);

  const dynamicCtx = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: allActiveNames,
    primaryCharacterRefs,
    relevantForeshadowing: openFs,
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries.slice(-6),
    previousChapterTail: input.previousChapterTail,
    historyHits: input.historyHits,
    worldLedger: input.worldLedger,
    directorDirectivesText: input.directorDirectivesText,
    audience: "outliner",
  });

  const cooldownLockedResolutionTypes = computeCooldownLockedResolutionTypes(
    input.recentSummaries,
    4,
    2,
  );
  const allowedResolutionTypes = ALL_RESOLUTION_TYPES.filter(
    (rt) => !cooldownLockedResolutionTypes.includes(rt),
  );
  const mustRetireAntagonists = input.characters.filter(
    (c) =>
      c.role === "antagonist" &&
      c.antagonistLifecycle === "must_retire" &&
      c.status !== "dead" &&
      c.status !== "captured",
  );
  const retiredAntagonists = input.characters.filter(
    (c) =>
      c.role === "antagonist" &&
      (c.antagonistLifecycle === "retired" || c.status === "dead" || c.status === "captured"),
  );
  const hasDirectorOverride = Boolean(
    input.directorDirectivesText && input.directorDirectivesText.trim().length > 0,
  );

  const directives: string[] = [
    `请规划第 ${input.chapterNumber} 章（第 ${input.volumeOutline.volumeNumber} 卷）的 L3 结构化细纲。`,
    sketch
      ? `卷纲对应简纲：《${sketch.workingTitle}》[${sketch.conflictPattern}] — ${sketch.summary}`
      : `卷纲未精确列出本章简纲，请承接上一章自然推进本卷核心矛盾「${input.volumeOutline.mainConflict}」。`,
    `弹性字数范围请设为：[${input.config.style.targetWords.min}, ${input.config.style.targetWords.max}]。`,
  ];

  if (cooldownLockedResolutionTypes.length > 0 && !hasDirectorOverride) {
    directives.push(
      `【破局机制冷却锁（代码硬门禁）】近 4 章已高频使用并锁定的破局类型：${cooldownLockedResolutionTypes.map((t) => `${t}(${RESOLUTION_TYPE_LABELS[t]})`).join("、")}。本章 resolutionType 严禁选用上述锁定项（禁止换皮重复同类程序推诿或口舌拖延），必须从以下可用机制中实质破局：${allowedResolutionTypes.map((t) => `${t}(${RESOLUTION_TYPE_LABELS[t]})`).join(" / ")}。`,
    );
  }
  if (mustRetireAntagonists.length > 0 && !hasDirectorOverride) {
    directives.push(
      `【阶段性对手超限退场门禁（代码硬拦截）】以下对手受挫次数已达阶位上限（must_retire）：${mustRetireAntagonists.map((c) => `${c.name}(${c.id},已受挫${c.defeatCount ?? 2}次)`).join("、")}。若本章让其出场，必须将其 id 列入 retiredAntagonistIds 并在本章安排其彻底落幕出局（贴合本书题材：如溃败、驱逐、撤换、破产、收押、身死或永久退出当前舞台，严禁再写反复拉扯拖延）；若暂不解决他，请勿排其出场，直接推进至新阶段或更高层级矛盾！`,
    );
  }
  if (retiredAntagonists.length > 0 && !hasDirectorOverride) {
    directives.push(
      `【已退场反派封存禁令】以下反派已彻底退场/死亡/收押，严禁再排入 featuredCharacters：${retiredAntagonists.map((c) => `${c.name}(${c.id})`).join("、")}。`,
    );
  }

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
  if (recentHookTypes.length > 0) {
    const hookHistory = recentHookTypes
      .map((h) => `${h}(${HOOK_TYPE_LABELS[h]})`)
      .join(" → ");
    directives.push(
      `【章末钩子风味提示（弹性引导）】近 ${recentHookTypes.length} 章钩子类型：${hookHistory}。若剧情允许，可尝试换用不同的悬念来源（如认知反转、收获/破局临门一脚、人物关系异动、两难抉择、余韵留白等），避免连续多章仅靠同类套路收尾；若当前剧情确实需要顺延升级，也可自然延续。`,
    );
  }
  const readerPromisesCue = formatReaderPromisesForPrompt(
    input.worldLedger?.readerPromises,
    input.chapterNumber,
    "outliner",
  );
  if (readerPromisesCue) {
    directives.push("", readerPromisesCue);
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

  const sketchAndMilestoneGuard = buildSketchAndMilestoneGuard(
    input.volumeOutline,
    input.chapterNumber,
  );
  if (sketchAndMilestoneGuard) {
    directives.push("", sketchAndMilestoneGuard);
  }

  // Unlock current volume climax/keyTurningPoint only when entering the second half or closing window
  const currentVolMeta = input.bookOutline.volumes.find(
    (v) => v.volumeNumber === input.volumeOutline.volumeNumber,
  );
  if (currentVolMeta) {
    const [volStart, volEnd] = currentVolMeta.chapterRange;
    const climaxUnlockAt = volStart + Math.floor((volEnd - volStart + 1) * 0.5);
    const isClosing = Boolean(input.closingContext && input.closingContext.mode !== "normal");
    if (input.chapterNumber >= climaxUnlockAt || isClosing) {
      directives.push(
        "",
        `【本卷中后期高潮与核心转折蓝图（已解锁）】高潮=${currentVolMeta.climax}；关键转折=${currentVolMeta.keyTurningPoint}`,
      );
    }
  }

  const lockedSpoilerTerms = extractLockedFutureSpoilerTerms({
    bookOutline: input.bookOutline,
    volumeOutline: input.volumeOutline,
    chapterNumber: input.chapterNumber,
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries,
    directorDirectivesText: input.directorDirectivesText,
  });

  const chapterContractDirective = buildChapterContractDirective({
    volumeOutline: input.volumeOutline,
    chapterNumber: input.chapterNumber,
    previousBeats: input.previousBeats,
  });
  if (chapterContractDirective) {
    directives.push("", chapterContractDirective);
  }

  const hasTrackedResources = (input.worldLedger?.resources?.length ?? 0) > 0;

  // Low-cost two-angle plot bake-off (reuses identical staticPrefix + volumeMsg disk prefix cache)
  let bakeoff: ChapterAngleBakeoff | undefined;
  const tierInfo = classifyChapterTier({
    chapterNumber: input.chapterNumber,
    volumeOutline: input.volumeOutline,
    closingContext: input.closingContext,
  });
  if (shouldRunOutlinerBakeoff(input.config.style.craft?.outlinerBakeoff, tierInfo.tier)) {
    const bakeoffPrompt = [
      dynamicCtx,
      "",
      `【构思竞优预演：第 ${input.chapterNumber} 章（${tierInfo.reasons.join(" / ") || "常规推进"}）】`,
      sketch
        ? `卷纲参考简纲：《${sketch.workingTitle}》[${sketch.conflictPattern}] — ${sketch.summary}`
        : `承接上一章推进本卷核心矛盾「${input.volumeOutline.mainConflict}」。`,
      ...(sketchAndMilestoneGuard ? ["", sketchAndMilestoneGuard] : []),
      "",
      "在正式展开 L3 细纲前，请先构思 2 个**真正拉开戏剧差异**的本章推进方案（方案A：稳健扎实推进；方案B：出人意料却合情合理的高张力变奏、信息反差或人物关系碰撞），并站在普通读者视角择优选出追读拉力更强的一版。",
      "要求：两个方案都必须严格承接上一章结尾、既定人物设定与本章核心战果/物件来路，禁止为博眼球跳过本应完成的击杀/取物环节或提前拉入后续里程碑大敌。请严格按以下紧凑 JSON 输出：",
      CHAPTER_ANGLE_BAKEOFF_HINT,
    ].join("\n");

    try {
      const bakeoffRes = await generateStructured({
        gateway: input.gateway,
        role: "outliner",
        messages: [
          { role: "system", content: staticPrefix },
          { role: "user", content: volumeMsg },
          { role: "user", content: bakeoffPrompt },
        ],
        schema: ChapterAngleBakeoffSchema,
        schemaHint: CHAPTER_ANGLE_BAKEOFF_HINT,
        maxTokensOverride: 1400,
        maxRepairAttempts: 0,
        label: `outliner:bakeoff:ch-${input.chapterNumber}`,
      });
      bakeoff = bakeoffRes.data;
      directives.push("", formatSelectedBakeoffDirective(bakeoff));
    } catch {
      // Non-fatal: silently fall back to single-pass outlining so chapter generation is never blocked.
    }
  }

  const beatsHint = buildChapterBeatsHint(
    input.config.style.narrativeMode,
    hasDirectorOverride ? ALL_RESOLUTION_TYPES : allowedResolutionTypes,
    hasTrackedResources,
  );
  directives.push("", "严格按以下 JSON 结构输出：", beatsHint);

  const gateSchema = buildOutlinerGateSchema({
    cooldownLockedResolutionTypes,
    characters: input.characters,
    ledgerResources: input.worldLedger?.resources ?? [],
    hasDirectorOverride,
    volumeOutline: input.volumeOutline,
    chapterNumber: input.chapterNumber,
    lockedSpoilerTerms,
  });

  const outlineMessages: ChatMessage[] = [
    { role: "system", content: staticPrefix },
    { role: "user", content: volumeMsg },
    { role: "user", content: `${dynamicCtx}\n\n【本次策划任务】\n${directives.join("\n")}` },
  ];
  let result = await generateStructured({
    gateway: input.gateway,
    role: "outliner",
    messages: outlineMessages,
    schema: gateSchema,
    schemaHint: beatsHint,
    maxRepairAttempts: 3,
    label: `outliner:ch-${input.chapterNumber}`,
  });

  // Resolve contradictions while they are still cheap to fix: one check, one repair, and a re-check when there was more than one conflict.
  const checkConflicts = () =>
    findOutlineConflicts({
      gateway: input.gateway,
      beats: { ...result.data, chapterNumber: input.chapterNumber },
      characters: input.characters,
      previousChapterTail: input.previousChapterTail,
    });
  let unresolvedConflicts: Awaited<ReturnType<typeof findOutlineConflicts>> = [];
  try {
    unresolvedConflicts = await checkConflicts();
    if (unresolvedConflicts.length > 0) {
      result = await generateStructured({
        gateway: input.gateway,
        role: "outliner",
        messages: [
          ...outlineMessages,
          { role: "assistant", content: JSON.stringify(result.data) },
          {
            role: "user",
            content: `校对发现这份细纲自相矛盾，照着写正文必然出错。请逐条改正相关节拍、propTracks 与其他受影响字段，其余内容保持不变，并重新输出完整 JSON：\n${formatOutlineConflicts(unresolvedConflicts)}`,
          },
        ],
        schema: gateSchema,
        schemaHint: beatsHint,
        maxRepairAttempts: 2,
        label: `outliner:ch-${input.chapterNumber}:conflict-repair`,
      });
      // A lone conflict is a simple fix; re-checking it costs more than it finds.
      unresolvedConflicts = unresolvedConflicts.length > 1 ? await checkConflicts() : [];
    }
  } catch (err) {
    // A malformed check or repair must not block writing; budget, abort and network errors still propagate.
    if (!(err instanceof Error) || !err.message.startsWith("Structured generation failed")) throw err;
  }

  // Normalize exact chapter/volume numbers & enforce closing-mode invariants defensively
  const resolvedResolutionType =
    result.data.resolutionType ??
    inferResolutionTypeFromSummary({
      conflictPattern: result.data.conflictPattern,
      summary: [
        result.data.coreConflict ?? "",
        result.data.payoffPoint ?? "",
        ...result.data.beats.map((b) => `${b.action} ${b.turn ?? ""} ${b.delta}`),
      ].join(" "),
    });

  const normalized: ChapterBeats = {
    ...result.data,
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeOutline.volumeNumber,
    unresolvedConflicts: unresolvedConflicts.length > 0 ? unresolvedConflicts : undefined,
    ...(resolvedResolutionType ? { resolutionType: resolvedResolutionType } : {}),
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
    ...(bakeoff ? { bakeoff } : {}),
  };
}
