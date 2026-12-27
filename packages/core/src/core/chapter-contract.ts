import type { ChapterBeats, VolumeOutline } from "../schemas/index.js";
import { parseChineseOrArabicNumber } from "./numeric-ledger.js";

// Cross-genre local base / settlement cues (ancient towns/sects, court/camp, modern ports/offices/campuses, sci-fi stations/ships)
const NEXT_SKETCH_IN_BASE_REGEX =
  /(?:去镇上|在镇上|镇上|铁匠铺|酒肆|酒馆|客栈|集市|城中|城内|府中|府内|宫中|宫内|宗门内|山门内|村中|村里|铺子里|学堂|衙门|港内|港区|码头上|局里|署里|司里|所里|院内|校内|校园里|公司里|大厦内|基地内|站内|营中|营地里|舰上|船上)/;

const NEXT_SKETCH_RETURN_TO_BASE_REGEX =
  /(?:回镇|摸回|赶回|返回|回到|重返|折返|潜回|退回)/;

const NAMED_BASE_TOKEN_REGEX =
  /([\u4e00-\u9fff]{1,6}(?:镇|城|港|岛|村|寨|堡|宫|府|院|校|局|署|宗|派|舰|站|基地))/g;

const IMMEDIATE_BASE_DEPARTURE_REGEX =
  /(?:连夜动身|连夜出走|连夜离开|连夜启程|连夜上路|连夜出逃|连夜逃离|连夜撤离|连夜离[镇城港京岛校院宫营舰站]|连夜登[机船车舰]|趁夜离[镇城港京岛校院宫营]|当夜离[镇城港京岛校院宫营]|当夜启程|趁夜出[镇城港宫营]|当晚离开|弃[镇城港营]而去|远走高飞|今晚就走[^。；\n]{0,24}(?:迈出门槛|推门而出|出了[镇城港门校院]|离开|登车|登船|登机)|迈出了门槛[^。；\n]{0,30}(?:北坡|荒原|郊外|城外|港外|动身|出走))/;

const SKETCH_DEATH_COST_REGEX =
  /(?:(?:死了|死亡|死过)[^。；\n]{0,12}(?:次|回)|死亡回溯|以命换命|连续死亡)/;

const SKETCH_MARK_INCREASE_REGEX =
  /(?:烙印|印记|纹路|代价|诅咒|侵蚀)[^。；\n]{0,16}(?:涨|增|多|到|成|变|暴增|升至|加深)/;

const NO_DEATH_YET_MARK_GREW_REGEX =
  /(?:(?:没死|并未死亡|没有死|未死|并未触发回溯|未触发死亡|未付代价)[^。；\n]{0,28}(?:烙印|印记|暗红纹路|纹路|侵蚀)[^。；\n]{0,16}(?:多|涨|增|亮|爬|浮|成了|变成|加深)|(?:烙印|印记|暗红纹路|纹路|侵蚀)[^。；\n]{0,18}(?:多出|涨到|增至|亮起|凭空多|凭空加深)[^。；\n]{0,28}(?:没死|并未死亡|没有死|未死|未付代价))/g;

/** Negated or steady marks (“未死，烙印保持五道”) are what the rule demands, not a violation of it. */
const MARK_UNCHANGED_REGEX = /保持|维持|不变|依旧|仍是|还是|(?:没有?|未|不)(?:再|继续|有)?(?:多|涨|增|亮|爬|浮|加深|变)/;

function claimsMarkGrewWithoutDeath(text: string): boolean {
  return Array.from(text.matchAll(NO_DEATH_YET_MARK_GREW_REGEX)).some(
    (m) => !MARK_UNCHANGED_REGEX.test(m[0]),
  );
}

const QUANTIFIED_TITLE_OUTCOME_REGEX =
  /(?!第)([一二两三四五六七八九十\d]+)(道|条|缕|枚|块|片|颗|把|柄|件|套|重|层|阶)([\u4e00-\u9fff]{2,5})/g;

const TRANSITION_TARGET_OUTCOME_REGEX =
  /([\u4e00-\u9fff]{2,5})?[^。；，\n]{0,10}(?:增至|涨至|涨到|升至|变为|达到|攒到|凑齐|凑到|共得|共有)([一二两三四五六七八九十\d]+)(道|条|缕|枚|块|片|颗|把|柄|件|套|重|层|阶)([\u4e00-\u9fff]{0,5})/g;

const IGNORED_QUANTIFIED_NOUN_REGEX =
  /^(?:山河|江山|天地|人间|风云|沧海|霜雪|星辰|日月|风雨|重围|阴影|迷雾|门户|光影|身影|人影|路口|方向|时候|地方)$/;

const CN_DIGIT_CHARS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"] as const;

const UNIT_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["块", "枚", "片", "颗"],
  ["道", "条", "缕"],
  ["把", "柄", "口"],
  ["件", "套"],
  ["重", "层", "阶"],
];

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Generates all natural Chinese and Arabic numeral representations for `1..99`
 * (e.g. `2` -> `["二", "两", "2"]`, `12` -> `["十二", "12"]`, `23` -> `["二十三", "廿三", "23"]`).
 */
export function formatChineseNumeralVariants(count: number): string[] {
  const variants = new Set<string>([String(count)]);
  if (!Number.isInteger(count) || count < 1 || count > 99) {
    return Array.from(variants);
  }
  if (count <= 9) {
    variants.add(CN_DIGIT_CHARS[count]!);
    if (count === 2) variants.add("两");
    return Array.from(variants);
  }
  if (count === 10) {
    variants.add("十");
    return Array.from(variants);
  }
  const tens = Math.floor(count / 10);
  const ones = count % 10;
  const onesChar = ones > 0 ? CN_DIGIT_CHARS[ones]! : "";
  if (tens === 1) {
    variants.add(`十${onesChar}`);
    variants.add(`一十${onesChar}`);
  } else {
    variants.add(`${CN_DIGIT_CHARS[tens]}十${onesChar}`);
    if (tens === 2) {
      variants.add(`廿${onesChar}`);
      if (ones === 0) variants.add("二十");
    } else if (tens === 3 && ones === 0) {
      variants.add("卅");
    }
  }
  return Array.from(variants);
}

function getInterchangeableUnits(unit: string): string[] {
  for (const group of UNIT_SYNONYM_GROUPS) {
    if (group.includes(unit)) {
      return [...group];
    }
  }
  return [unit];
}

function buildCountUnitRegex(count: number, unit: string, noun?: string): RegExp {
  const numAlt = formatChineseNumeralVariants(count).map(escapeRegexLiteral).join("|");
  const exactUnitEsc = escapeRegexLiteral(unit);
  if (!noun) {
    return new RegExp(`(?:第?(?:${numAlt}))${exactUnitEsc}`);
  }
  // Accept either exact unit anywhere, OR a natural synonym classifier when followed closely by the target noun
  const synUnitsAlt = getInterchangeableUnits(unit).map(escapeRegexLiteral).join("|");
  const nounTail = escapeRegexLiteral(noun.slice(-2));
  return new RegExp(
    `(?:(?:第?(?:${numAlt}))${exactUnitEsc}|(?:第?(?:${numAlt}))(?:${synUnitsAlt})[^。；，\n]{0,6}${nounTail})`,
  );
}

export interface ExpectedQuantifiedOutcome {
  count: number;
  unit: string;
  noun: string;
  source: string;
}

/**
 * Extracts concrete quantified target outcomes from chapter title and `chapterContract.requiredDeliverables`
 * (e.g. title "三道烙印与一块碎铁" or deliverable "烙印从两道增至三道" -> { count: 3, unit: "道", noun: "烙印" }).
 */
export function extractExpectedQuantifiedOutcomes(
  beats?: Pick<ChapterBeats, "title" | "chapterContract"> | null,
): ExpectedQuantifiedOutcome[] {
  if (!beats) return [];
  const byKey = new Map<string, ExpectedQuantifiedOutcome>();

  const register = (count: number, unit: string, noun: string, source: string) => {
    if (count < 2 || count > 20) return;
    const cleanNoun = noun.trim();
    if (cleanNoun && IGNORED_QUANTIFIED_NOUN_REGEX.test(cleanNoun)) return;
    const key = `${unit}:${cleanNoun || "generic"}`;
    const existing = byKey.get(key);
    if (!existing || count > existing.count) {
      byKey.set(key, { count, unit, noun: cleanNoun, source });
    }
  };

  // 1. Quantified items in title (e.g. "三道烙印与一块碎铁")
  if (beats.title?.trim()) {
    QUANTIFIED_TITLE_OUTCOME_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = QUANTIFIED_TITLE_OUTCOME_REGEX.exec(beats.title)) !== null) {
      const n = m[1] ? parseChineseOrArabicNumber(m[1]) : null;
      if (n !== null && m[2] && m[3]) {
        register(n, m[2], m[3], `标题《${beats.title.trim()}》`);
      }
    }
  }

  // 2. Explicit target states in chapterContract.requiredDeliverables (e.g. "烙印从两道增至三道")
  for (const item of beats.chapterContract?.requiredDeliverables ?? []) {
    TRANSITION_TARGET_OUTCOME_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TRANSITION_TARGET_OUTCOME_REGEX.exec(item)) !== null) {
      const n = m[2] ? parseChineseOrArabicNumber(m[2]) : null;
      const unit = m[3];
      const noun = (m[4] && m[4].trim().length >= 2 ? m[4] : m[1] ?? "").trim();
      if (n !== null && unit) {
        register(n, unit, noun, `必达交付物「${item.slice(0, 36)}」`);
      }
    }
  }

  return Array.from(byKey.values());
}

/**
 * Deterministic 0-token verification that drafted prose actually realizes quantified outcomes
 * promised by the chapter's title or `chapterContract.requiredDeliverables`.
 */
export function detectDraftQuantifiedDeliverableMismatch(
  body: string,
  beats?: Pick<ChapterBeats, "title" | "chapterContract"> | null,
): string[] {
  if (!body.trim() || !beats) return [];
  const expected = extractExpectedQuantifiedOutcomes(beats);
  const issues: string[] = [];

  for (const target of expected) {
    const matcher = buildCountUnitRegex(target.count, target.unit, target.noun);
    if (matcher.test(body)) {
      continue;
    }
    const label = `${target.count}${target.unit}${target.noun}`;
    issues.push(
      `[正文交付物缺失/数量未兑现] ${target.source} 明确要求达成「${label}」，但正文中未出现「${target.count}${target.unit}」及对应达成过程（疑被写漏），请补齐达成「${label}」的关键情节与结果，确保正文、标题与细纲严格一致。`,
    );
  }

  return issues;
}

export interface ChapterContractGateInput {
  beats: ChapterBeats;
  volumeOutline: VolumeOutline;
  chapterNumber: number;
  hasDirectorOverride?: boolean;
}

/**
 * Builds the concise inter-chapter interface contract directive for Outliner.
 * Ensures adjacent chapters align cleanly without forbidding legitimate scene/location jumps
 * or intentional re-plans (`nextChapterHandoffStatus: "replan_next_sketch"`).
 */
export function buildChapterContractDirective(input: {
  volumeOutline: VolumeOutline;
  chapterNumber: number;
  previousBeats?: ChapterBeats | null;
}): string {
  const { volumeOutline, chapterNumber, previousBeats } = input;
  const lines: string[] = [];

  const prevContract = previousBeats?.chapterContract;
  if (prevContract?.nextChapterHandoffStatus === "replan_next_sketch") {
    lines.push(
      `【上一章已显式改道交接（第 ${chapterNumber - 1} 章声明 replan_next_sketch，请顺势承接、严禁硬拗倒回）】`,
      `- 上章收尾位置：${prevContract.endLocation}`,
      `- 改道交接说明：${prevContract.handoffNote}`,
      "请直接从上章收尾局面自然推进本章，必要时顺势调整原卷纲简纲中的地点/切入方式（例如把镇内打探改为途中/哨卡/驿站打探），严禁第一段就找借口原地反悔退回旧位置。",
    );
  } else if (prevContract?.endLocation) {
    lines.push(
      `【上一章收尾状态接口】第 ${chapterNumber - 1} 章收尾位置：「${prevContract.endLocation}」；交接说明：${prevContract.handoffNote}`,
    );
  }

  const nextSketch = volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === chapterNumber + 1,
  );
  if (nextSketch) {
    lines.push(
      `【章间状态契约（相邻章节接口对齐）】下一章（第 ${nextSketch.chapterNumber} 章《${nextSketch.workingTitle}》）卷纲前提：${nextSketch.summary}`,
      "请在 `chapterContract` 中明确本章收尾接口：",
      "- 若本章收尾位置/局势与下一章前提兼容（包括按卷纲正常切换地点或跳时间），设 `nextChapterHandoffStatus: \"aligned\"`；严禁在声明 `aligned` 时却在章末擅自提前触发破坏下章前提的离场动作（如下章仍要在镇上办事，本章结尾却写成连夜迈出镇门跑路）。",
      "- 若本章剧情反转确实必须提前跳地点或打破下章卷纲前提，**允许改道**，但必须显式设 `nextChapterHandoffStatus: \"replan_next_sketch\"` 并在 `handoffNote` 写明理由，系统会自动通知下一章顺势适配，绝不硬拗圆谎。",
    );
  }

  return lines.join("\n");
}

/**
 * Deterministic 0-token gate checking:
 * 1. Next-chapter interface collision (only when `nextChapterHandoffStatus !== "replan_next_sketch"`).
 * 2. Causal progression integrity (e.g. death-gated mark increases cannot be contradicted by "未死却增").
 */
export function validateChapterContractGate(input: ChapterContractGateInput): string[] {
  const { beats, volumeOutline, chapterNumber, hasDirectorOverride } = input;
  const errors: string[] = [];
  if (hasDirectorOverride) return errors;

  const currentSketch = volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === chapterNumber,
  );
  const nextSketch = volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === chapterNumber + 1,
  );

  // 1. Causal progression consistency check against current sketch
  if (
    currentSketch &&
    SKETCH_DEATH_COST_REGEX.test(currentSketch.summary) &&
    SKETCH_MARK_INCREASE_REGEX.test(currentSketch.summary)
  ) {
    const beatsCorpus = [
      beats.coreConflict ?? "",
      beats.payoffPoint ?? "",
      beats.chapterHook ?? "",
      ...beats.beats.map((b) => `${b.action} ${b.obstacle ?? ""} ${b.turn ?? ""} ${b.delta}`),
      ...(beats.chapterContract?.requiredDeliverables ?? []),
    ].join("；");
    if (claimsMarkGrewWithoutDeath(beatsCorpus)) {
      errors.push(
        `章内因果契约冲突：本章卷纲简纲明确规定烙印增长源于死亡回溯代价（${currentSketch.workingTitle}），但细纲却写成了「未死却凭空新增烙印」，直接违背核心规则！请落实本应发生的死亡回溯代价，使烙印变化与规则严格一致。`,
      );
    }
  }

  // 2. Next-chapter interface collision check (only enforced when handoff is "aligned")
  const handoffStatus = beats.chapterContract?.nextChapterHandoffStatus ?? "aligned";
  if (nextSketch && handoffStatus !== "replan_next_sketch") {
    const extractNamedBases = (text: string): Set<string> => {
      const out = new Set<string>();
      NAMED_BASE_TOKEN_REGEX.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = NAMED_BASE_TOKEN_REGEX.exec(text)) !== null) {
        if (m[1]) out.add(m[1]);
      }
      return out;
    };
    const currentBases = extractNamedBases(
      `${currentSketch?.summary ?? ""} ${beats.beats[0]?.sceneLocation ?? ""}`,
    );
    const nextBases = extractNamedBases(nextSketch.summary);
    const sharesNamedBase = Array.from(nextBases).some((b) => currentBases.has(b));

    const nextRequiresInBase =
      (NEXT_SKETCH_IN_BASE_REGEX.test(nextSketch.summary) || sharesNamedBase) &&
      !NEXT_SKETCH_RETURN_TO_BASE_REGEX.test(nextSketch.summary);

    if (nextRequiresInBase) {
      const lastBeat = beats.beats[beats.beats.length - 1];
      const closingCorpus = [
        beats.chapterHook ?? "",
        lastBeat ? `${lastBeat.sceneLocation} ${lastBeat.action} ${lastBeat.delta}` : "",
        beats.chapterContract?.endLocation ?? "",
        beats.chapterContract?.handoffNote ?? "",
      ].join("；");

      if (IMMEDIATE_BASE_DEPARTURE_REGEX.test(closingCorpus)) {
        errors.push(
          `章间接口冲突：第 ${nextSketch.chapterNumber} 章《${nextSketch.workingTitle}》卷纲前提仍在当前驻地展开，但本章结尾却提前写成「连夜动身离场」，将迫使下一章开篇强行反悔退回！请二选一：(1) 保留紧张感但将启程留待次日/明早（保持 aligned）；或 (2) 若确需剧情改道提前离场，请显式设置 chapterContract.nextChapterHandoffStatus="replan_next_sketch" 并写明 handoffNote 让下一章顺势改道。`,
        );
      }
    }
  }

  return errors;
}

/**
 * Deterministic 0-token post-draft verification against causal progression rules
 * and quantified deliverables promised by title / chapterContract.
 * Returns concise issue lines to feed into Critic's consistency pre-check (empty when clean).
 */
export function checkDraftContractConsistency(input: {
  body: string;
  volumeOutline: VolumeOutline;
  chapterNumber: number;
  beats?: Pick<ChapterBeats, "title" | "chapterContract"> | null;
}): string[] {
  const { body, volumeOutline, chapterNumber, beats } = input;
  const issues: string[] = [];
  if (!body.trim()) return issues;

  const currentSketch = volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === chapterNumber,
  );
  if (
    currentSketch &&
    SKETCH_DEATH_COST_REGEX.test(currentSketch.summary) &&
    SKETCH_MARK_INCREASE_REGEX.test(currentSketch.summary) &&
    claimsMarkGrewWithoutDeath(body)
  ) {
    issues.push(
      `[章内因果契约冲突] 卷纲规定本章烙印增长源于死亡回溯，但正文出现「未死却新增烙印」的自相矛盾表述，请核查并修正。`,
    );
  }

  issues.push(...detectDraftQuantifiedDeliverableMismatch(body, beats));

  return issues;
}
