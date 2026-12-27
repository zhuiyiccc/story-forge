import type {
  AntagonistTier,
  CanonicalFact,
  ChapterBeats,
  ChapterSummary,
  CharacterGender,
  CharacterState,
  ForeshadowingItem,
  LedgerDelta,
  StateExtractionDiff,
  TimelineState,
  WorldLedger,
} from "../schemas/index.js";
import { normalizeInventoryName } from "../quality/text-utils.js";
import { refreshCharactersActivityStates } from "./memory-selector.js";
import { applyLedgerDeltas, parseChineseOrArabicNumber } from "./numeric-ledger.js";
import { mergeReaderPromises } from "./reader-promises.js";
import { dropPassedOnProps, reconcileProps } from "./prop-ledger.js";
import { createEmptyWorldLedger, mergeWorldLedgerUpdate } from "./world-ledger.js";

export interface MergeStateInput {
  chapterNumber: number;
  volumeNumber: number;
  wordCount: number;
  beats: ChapterBeats;
  diff: StateExtractionDiff;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFact[];
  timeline: TimelineState;
  worldLedger?: WorldLedger | null;
  forbidNewForeshadowing?: boolean;
  dormancyWindowChapters?: number;
}

export interface MergeStateOutput {
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  timeline: TimelineState;
  worldLedger: WorldLedger;
  chapterSummary: ChapterSummary;
  warnings: string[];
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function classifySingleTimeSlot(segment: string): number | null {
  // Ordered progression within a calendar day: 0=凌晨, 1=早/晨, 2=上午, 3=中午, 4=下午, 5=傍晚/黄昏, 6=晚/夜/深夜
  if (/凌晨|半夜|午夜/.test(segment)) return 0;
  if (/清晨|早晨|早上|清早|拂晓|黎明/.test(segment)) return 1;
  if (/上午/.test(segment)) return 2;
  if (/中午|正午|午间/.test(segment)) return 3;
  if (/下午|午后/.test(segment)) return 4;
  if (/傍晚|黄昏|日落/.test(segment)) return 5;
  if (/深夜|夜里|夜晚|晚上|入夜|晚间|夜深/.test(segment)) return 6;
  return null;
}

function splitTimeSpan(timeOfDay: string): { startSlot: number | null; endSlot: number | null } {
  const parts = timeOfDay
    .split(/[至到—\-～~→]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return { startSlot: null, endSlot: null };
  const slots = parts
    .map((p) => classifySingleTimeSlot(p))
    .filter((s): s is number => s !== null);
  if (slots.length === 0) return { startSlot: null, endSlot: null };
  return {
    startSlot: slots[0] ?? null,
    endSlot: slots[slots.length - 1] ?? null,
  };
}

function resolveDaysElapsed(
  prevTimeOfDay: string,
  newTimeOfDay: string,
  reportedDaysElapsed: number,
  summaryText: string,
): { daysElapsed: number; autoRolledOver: boolean } {
  if (reportedDaysElapsed > 0) {
    return { daysElapsed: reportedDaysElapsed, autoRolledOver: false };
  }
  const prevSpan = splitTimeSpan(prevTimeOfDay);
  const nextSpan = splitTimeSpan(newTimeOfDay);
  const prevEnd = prevSpan.endSlot;
  const nextStart = nextSpan.startSlot;

  // Roll over day when the new chapter clearly starts in an earlier time slot after midnight
  // (e.g. prev ends at 傍晚/深夜 [5-6], next starts at 凌晨/清晨/上午 [0-2]),
  // OR summary explicitly opens on 次日/第二天一早/翌日 when time slot didn't strictly advance same-day.
  const crossedMidnight =
    (prevEnd !== null && nextStart !== null && prevEnd >= 4 && nextStart <= 2) ||
    (prevEnd !== null && nextStart !== null && prevEnd === 6 && nextStart === 0);
  const summaryIndicatesNextDay =
    /(?<!约定|定于|将于|打算|准备|计划|决定|要求|改到|延至|推至)(?:次日(?:一早|清晨|早上|上午|清晨|中午|下午|傍晚|凌晨)|第二天(?:一早|清晨|早上|上午)|翌日(?:一早|清晨|早上|上午)?|隔天(?:一早|清晨|早上|上午)?)/.test(
      summaryText.trim().slice(0, 32),
    ) && !(prevEnd !== null && nextStart !== null && nextStart > prevEnd);

  if (crossedMidnight || summaryIndicatesNextDay) {
    return { daysElapsed: 1, autoRolledOver: true };
  }
  return { daysElapsed: 0, autoRolledOver: false };
}

const MAX_ACTIVE_INVENTORY = 18;
const MAX_ARCHIVED_ITEMS = 40;
const DISCARDED_ITEM_REGEX = /(?:已交出|已丢弃|已掰断|已销毁|已归档|已上交|已退还|已注销|已遗失|已损坏丢弃)/;
const NOTE_ENTRY_REGEX = /^(?:笔记本新增|清单背面手写|作废.*笔记|A4纸手写|手机相册新建)/;
const ABSTRACT_INVENTORY_REGEX =
  /(?:情报$|线索$|念头$|计划$|打算$|承诺$|人情债$|人情$|账目$|待办$|嫌疑$)/;
const TRANSIENT_CORE_FACT_REGEX =
  /(?:现为|升至|降至|增至|减至|目前|当前|如今|眼下|尚余|仅余|还剩|剩余|可用(?:源质)?(?:降至|升至|为)?|现占|占用清零|占用落账|待投|拟向|首记亏|首次净赚|净得|明早|明日|明天|今晚|今夜|次日|三日后|三天后|半炷香)/;
const TRANSIENT_POOL_BALANCE_REGEX =
  /(?:上限|可用|占用|配额|余额)[^。；\n]{0,16}[零〇一二两三四五六七八九十百千万\d]+\s*(?:缕|次|回|枚|瓶|文|两|颗|点)/;
const POSSESSIVE_ITEM_PREFIX_REGEX =
  /^(?:师父|老师|父亲|母亲|家里|旧日|当年|刚|新|贴身)?(?:给的|留下的|送的|传下的|夺来的|捡来的|新锻的|贴身藏的|随身带的)+/;

export function isTransientStateFact(fact: string): boolean {
  const t = fact.trim();
  if (!t) return true;
  return TRANSIENT_CORE_FACT_REGEX.test(t) || TRANSIENT_POOL_BALANCE_REGEX.test(t);
}

export function isAbstractNonPhysicalInventoryItem(item: string): boolean {
  const t = item.trim();
  if (!t) return true;
  return ABSTRACT_INVENTORY_REGEX.test(t);
}

export function getAntagonistDefeatCap(tier: AntagonistTier): number {
  switch (tier) {
    case "minion":
      return 1;
    case "elite":
      return 2;
    case "boss":
      return 4;
  }
}

export function inferAntagonistTier(
  char: Pick<CharacterState, "name" | "personalityCore" | "currentGoal" | "antagonistTier">,
): AntagonistTier {
  if (char.antagonistTier) return char.antagonistTier;
  const blob = `${char.name} ${char.personalityCore} ${char.currentGoal}`;
  if (
    /(?:大执事|主教|枢机|城主|总督|宗主|国君|统帅|首脑|教皇|董事长|总裁|会长|掌门|首领|司令|局长|院长|幕后黑手)/.test(
      blob,
    )
  ) {
    return "boss";
  }
  if (/(?:头目|管事|差役|打手|混混|跟班|学徒|小队长|爪牙|小弟|保安|跑腿|杂役)/.test(blob)) {
    return "minion";
  }
  return "elite";
}

function stripItemPossessivePrefix(normalized: string): string {
  const stripped = normalized.replace(POSSESSIVE_ITEM_PREFIX_REGEX, "").trim();
  return stripped.length >= 2 ? stripped : normalized;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function inferGenderFromName(name: string, current: CharacterGender): CharacterGender {
  if (current !== "unknown") return current;
  if (/(?:（女）|\(女\)|女士|大姐|阿姨|太太|姑娘|小姐|女工|女法务)$/.test(name)) return "female";
  if (/(?:（男）|\(男\)|先生|大爷|老汉|老爷子|大叔)$/.test(name)) return "male";
  return "unknown";
}

const ITEM_ORDINAL_REGEX = /(?:第?[一二三四五六七八九十百零\d]+[号栋层室库仓门联份卷本箱袋把枚张]|[A-Za-z]\d*号?)/g;
const QUANTIFIED_STACK_ITEM_REGEX =
  /^(?!第)([一二两三四五六七八九十百零\d]+)(道|枚|块|颗|根|条|张|把|件|副|份|瓶|两|斤|串|层|重)([\u4e00-\u9fff]{2,12})$/;

export interface QuantifiedInventoryStem {
  rawNum: string;
  count: number;
  unit: string;
  stem: string;
}

/**
 * Extracts a countable stack identity (e.g. "三道轮回烙印（手臂）" -> { count: 3, unit: "道", stem: "轮回烙印" })
 * while deliberately excluding ordinal/identifier items like "1号钥匙" or "第一层令牌".
 */
export function extractQuantifiedInventoryStem(raw: string): QuantifiedInventoryStem | null {
  const normalized = stripItemPossessivePrefix(normalizeInventoryName(raw));
  const m = normalized.match(QUANTIFIED_STACK_ITEM_REGEX);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const count = parseChineseOrArabicNumber(m[1]);
  if (count === null || count < 0 || count > 999) return null;
  return {
    rawNum: m[1],
    count,
    unit: m[2],
    stem: m[3],
  };
}

function replaceLeadingInventoryCount(rawItem: string, newNumText: string, unit: string): string {
  const re = new RegExp(`^([一二两三四五六七八九十百零\\d]+)(${escapeRegExp(unit)})`);
  if (re.test(rawItem.trim())) {
    return rawItem.trim().replace(re, `${newNumText}$2`);
  }
  return rawItem;
}

function extractFactUpdatedCountForStem(
  factText: string,
  unit: string,
  stem: string,
): { rawNum: string; count: number } | null {
  const unitEsc = escapeRegExp(unit);
  const stemEsc = escapeRegExp(stem);
  const stateVerb =
    "(?:增至|涨至|涨到|升至|降至|减至|变为|变成|成了|达到|现为|现有|已有|共有|共计|累计(?:达|至|为)?|仅剩|只剩|只有|剩余|还剩)";

  // Pattern A: "...轮回烙印从一道增至四道" / "...轮回烙印现为四道"
  const afterStemRe = new RegExp(
    `${stemEsc}[^。；\\n]{0,16}${stateVerb}\\s*([一二两三四五六七八九十\\d]+)\\s*${unitEsc}`,
  );
  const mAfter = factText.match(afterStemRe);
  if (mAfter?.[1]) {
    const n = parseChineseOrArabicNumber(mAfter[1]);
    if (n !== null && n >= 1 && n <= 99) return { rawNum: mAfter[1], count: n };
  }

  // Pattern B: "...共有四道轮回烙印" / "...已有四道暗红轮回烙印"
  const beforeStemRe = new RegExp(
    `${stateVerb}\\s*([一二两三四五六七八九十\\d]+)\\s*${unitEsc}[\\u4e00-\\u9fff]{0,4}${stemEsc}`,
  );
  const mBefore = factText.match(beforeStemRe);
  if (mBefore?.[1]) {
    const n = parseChineseOrArabicNumber(mBefore[1]);
    if (n !== null && n >= 1 && n <= 99) return { rawNum: mBefore[1], count: n };
  }

  return null;
}

function formatCountInStyle(rawOldNum: string, newCount: number): string {
  if (/^\d+$/.test(rawOldNum)) return String(newCount);
  const cnDigits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  if (newCount === 2 && rawOldNum === "两") return "两";
  if (newCount >= 0 && newCount <= 10) return cnDigits[newCount] ?? String(newCount);
  if (newCount > 10 && newCount < 20) return `十${cnDigits[newCount - 10] ?? ""}`;
  return String(newCount);
}

function hasConflictingItemQualifier(na: string, nb: string): boolean {
  const qa = na.match(ITEM_ORDINAL_REGEX);
  const qb = nb.match(ITEM_ORDINAL_REGEX);
  if (!qa || !qb) return false;
  return qa[0] !== qb[0];
}

export function matchesInventoryRemoval(item: string, removeTarget: string): boolean {
  const a = item.trim();
  const b = removeTarget.trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const na = stripItemPossessivePrefix(normalizeInventoryName(a));
  const nb = stripItemPossessivePrefix(normalizeInventoryName(b));
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (hasConflictingItemQualifier(na, nb)) return false;

  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 3 && longer.endsWith(shorter)) {
    return true;
  }
  if (shorter.length < 4 || !longer.includes(shorter)) return false;
  // Require either a specific >=6-char phrase or >=50% coverage so short 4-char generic nouns
  // (e.g. "备用钥匙") don't collaterally wipe distinct long items ("冷库顶层配电间备用钥匙与门禁卡")
  return shorter.length >= 6 || shorter.length / longer.length >= 0.5;
}

function computeTimelineFactExpiry(
  factText: string,
  chapterNumber: number,
  currentDay: number,
  explicitChapters?: number,
  explicitDays?: number,
): { expiresAtChapter?: number; expiresAtDay?: number } {
  if (explicitChapters || explicitDays) {
    return {
      ...(explicitChapters ? { expiresAtChapter: chapterNumber + explicitChapters } : {}),
      ...(explicitDays ? { expiresAtDay: currentDay + explicitDays } : {}),
    };
  }
  const nDaysMatch = factText.match(/([两二三四五六七八九十\d]+)\s*[日天](?:内|后|之内|之后)/);
  if (nDaysMatch?.[1]) {
    const n = parseChineseOrArabicNumber(nDaysMatch[1]) ?? 3;
    const clampedDays = Math.max(1, Math.min(30, n));
    return {
      expiresAtDay: currentDay + clampedDays + 1,
      expiresAtChapter: chapterNumber + Math.max(6, clampedDays * 3),
    };
  }
  if (/(?:明早|明日|明天|次日|翌日|今晚|今夜|晌午前|今日|当天|半炷香)/.test(factText)) {
    return {
      expiresAtDay: currentDay + 2,
      expiresAtChapter: chapterNumber + 5,
    };
  }
  return {
    expiresAtChapter: chapterNumber + 8,
  };
}

function extractMetricSlotPrefix(factText: string): string | null {
  const m = factText.match(
    /^([\u4e00-\u9fff·]{2,12}?(?:源质上限|源质|圣辉配额|配额|轮回烙印|烙印|印记|符文|碎片|令牌|灵石|兵力|资金|积分|寿命|好感度|理智值|精神力|气血|真气|法力|魔力|魂力|灵力|声望|功勋|贡献度|弹药|电量|耐久|经验|修为|战力))/,
  );
  return m?.[1] ?? null;
}

export function mergeChapterStateDiff(input: MergeStateInput): MergeStateOutput {
  const warnings: string[] = [];
  const nextCharacters: CharacterState[] = input.characters.map((c) => ({
    ...c,
    aliases: [...c.aliases],
    voiceSamples: [...c.voiceSamples],
    inventory: [...c.inventory],
    archivedItems: [...(c.archivedItems ?? [])],
    coreFacts: [...(c.coreFacts ?? [])],
    knownFacts: [...c.knownFacts],
    relationships: { ...c.relationships },
  }));

  const byId = new Map<string, CharacterState>();
  const byName = new Map<string, CharacterState>();
  for (const char of nextCharacters) {
    byId.set(char.id, char);
    byName.set(char.name, char);
    for (const alias of char.aliases) {
      byName.set(alias, char);
    }
  }

  // Mark featured characters as having appeared in this chapter
  for (const featured of input.beats.featuredCharacters) {
    const match = byId.get(featured) ?? byName.get(featured);
    if (match) {
      match.lastAppearedChapter = input.chapterNumber;
    }
  }

  // Apply incremental character updates
  for (const upd of input.diff.characterUpdates) {
    const target = byId.get(upd.id) ?? byName.get(upd.id);
    if (!target) {
      warnings.push(
        `State merge warning (ch.${input.chapterNumber}): character update referenced unknown id "${upd.id}", skipped.`,
      );
      continue;
    }
    if (upd.gender && upd.gender !== "unknown" && target.gender === "unknown") {
      target.gender = upd.gender;
    }
    if (upd.status) {
      if (upd.status !== target.status) {
        target.statusChangedAtChapter = input.chapterNumber;
      }
      target.status = upd.status;
    }
    if (upd.activityState) target.activityState = upd.activityState;
    if (upd.faction?.trim()) target.faction = upd.faction.trim();
    if (upd.location) target.location = upd.location;
    if (upd.currentGoal) target.currentGoal = upd.currentGoal;
    if (upd.inner?.trim()) target.inner = upd.inner.trim();
    if (upd.growth) {
      const { cause, change, personalityNow, speechNow } = upd.growth;
      target.growth = [...(target.growth ?? []), { chapter: input.chapterNumber, cause, change }].slice(-20);
      if (personalityNow?.trim()) target.personalityCore = personalityNow.trim();
      if (speechNow?.trim()) target.speechStyle = speechNow.trim();
    }
    if (upd.coreFactsRemove?.length) {
      target.coreFacts = (target.coreFacts ?? []).filter((f) => !upd.coreFactsRemove!.includes(f));
    }
    const archived = [...(target.archivedItems ?? [])];
    if (upd.inventoryRemove.length > 0) {
      const kept: string[] = [];
      for (const item of target.inventory) {
        if (upd.inventoryRemove.some((rem) => matchesInventoryRemoval(item, rem))) {
          archived.push(item);
        } else {
          kept.push(item);
        }
      }
      target.inventory = kept;
    }
    const overflowFactsFromInventory: string[] = [];
    if (upd.inventoryAdd.length > 0) {
      const nextInv = [...target.inventory];
      for (const rawItem of upd.inventoryAdd) {
        const trimmed = rawItem.trim();
        if (!trimmed) continue;
        // Route explicitly surrendered/discarded entries to archivedItems and remove matching active item
        if (DISCARDED_ITEM_REGEX.test(trimmed)) {
          const base = normalizeInventoryName(trimmed);
          for (let i = nextInv.length - 1; i >= 0; i--) {
            const existing = nextInv[i];
            if (existing && base.length >= 2 && matchesInventoryRemoval(existing, base)) {
              nextInv.splice(i, 1);
            }
          }
          archived.push(trimmed);
          continue;
        }
        // Route verbose note-log sentences or abstract mental/ledger concepts to knownFacts instead of physical inventory
        if (
          NOTE_ENTRY_REGEX.test(trimmed) ||
          trimmed.length > 36 ||
          isAbstractNonPhysicalInventoryItem(trimmed)
        ) {
          overflowFactsFromInventory.push(trimmed);
          continue;
        }
        // Deduplicate by normalized item identity OR same quantified stack (e.g. "三道轮回烙印" -> "四道轮回烙印")
        const addedQuant = extractQuantifiedInventoryStem(trimmed);
        const dupIdx = nextInv.findIndex((x) => {
          if (matchesInventoryRemoval(x, trimmed)) return true;
          if (!addedQuant) return false;
          const existingQuant = extractQuantifiedInventoryStem(x);
          return (
            existingQuant !== null &&
            existingQuant.unit === addedQuant.unit &&
            existingQuant.stem === addedQuant.stem
          );
        });
        if (dupIdx >= 0) {
          nextInv[dupIdx] = trimmed;
        } else {
          nextInv.push(trimmed);
        }
      }
      target.inventory = dedupeStrings(nextInv);
    }
    // Keep active inventory compact: migrate oldest overflow items into archivedItems
    if (target.inventory.length > MAX_ACTIVE_INVENTORY) {
      const overflow = target.inventory.slice(0, target.inventory.length - MAX_ACTIVE_INVENTORY);
      archived.push(...overflow);
      target.inventory = target.inventory.slice(-MAX_ACTIVE_INVENTORY);
    }
    if (archived.length > 0) {
      target.archivedItems = dedupeStrings(archived).slice(-MAX_ARCHIVED_ITEMS);
    }
    if (upd.coreFactsAdd && upd.coreFactsAdd.length > 0) {
      const immutableCoreAdds: string[] = [];
      for (const candidate of upd.coreFactsAdd) {
        const trimmed = candidate.trim();
        if (!trimmed) continue;
        if (isTransientStateFact(trimmed)) {
          overflowFactsFromInventory.push(trimmed);
          warnings.push(
            `State merge safeguard (ch.${input.chapterNumber}): routed transient snapshot "${trimmed.slice(0, 28)}..." out of immutable coreFacts into rolling knownFacts.`,
          );
        } else {
          immutableCoreAdds.push(trimmed);
        }
      }
      const existingImmutable = (target.coreFacts ?? []).filter((f) => !isTransientStateFact(f));
      target.coreFacts = dedupeStrings([...existingImmutable, ...immutableCoreAdds]).slice(-20);
    }
    if (upd.antagonistTier && target.role === "antagonist") {
      target.antagonistTier = upd.antagonistTier;
    }
    if (target.role === "antagonist") {
      const tier = inferAntagonistTier(target);
      target.antagonistTier = tier;
      const explicitlyRetiredByBeats = (input.beats.retiredAntagonistIds ?? []).some(
        (ref) =>
          ref.trim() === target.id ||
          ref.trim() === target.name ||
          target.aliases.includes(ref.trim()),
      );
      if (
        target.status === "dead" ||
        target.status === "captured" ||
        upd.activityState === "retired" ||
        upd.clashOutcome === "antagonist_retired" ||
        explicitlyRetiredByBeats
      ) {
        target.antagonistLifecycle = "retired";
        target.activityState = "retired";
      } else if (upd.clashOutcome === "antagonist_defeated") {
        target.confrontationCount = (target.confrontationCount ?? 0) + 1;
        target.defeatCount = (target.defeatCount ?? 0) + 1;
      } else if (
        upd.clashOutcome === "antagonist_won" ||
        upd.clashOutcome === "stalemate"
      ) {
        target.confrontationCount = (target.confrontationCount ?? 0) + 1;
      }
      if (
        target.antagonistLifecycle !== "retired" &&
        (target.defeatCount ?? 0) >= getAntagonistDefeatCap(tier)
      ) {
        target.antagonistLifecycle = "must_retire";
      } else if (!target.antagonistLifecycle) {
        target.antagonistLifecycle = "active";
      }
    }
    if (upd.knownFactsAdd.length > 0 || overflowFactsFromInventory.length > 0) {
      target.knownFacts = dedupeStrings([
        ...target.knownFacts,
        ...upd.knownFactsAdd,
        ...overflowFactsFromInventory,
      ]).slice(-30);
    }
    for (const [otherId, relation] of Object.entries(upd.relationshipUpdates)) {
      if (relation.trim()) {
        target.relationships[otherId] = relation.trim();
      }
    }
    target.lastAppearedChapter = input.chapterNumber;
  }

  // Add newly introduced characters (avoiding duplicate IDs, exact duplicate names, or colliding aliases)
  for (const created of input.diff.newCharacters) {
    const aliasCollision = created.aliases.find((a) => byName.has(a.trim()));
    if (byId.has(created.id) || byName.has(created.name) || aliasCollision) {
      warnings.push(
        `State merge warning (ch.${input.chapterNumber}): newCharacter "${created.name}" (${created.id}) already exists${aliasCollision ? ` via alias "${aliasCollision}"` : ""}, skipped duplicate insert.`,
      );
      continue;
    }
    const added: CharacterState = {
      ...created,
      gender: inferGenderFromName(created.name, created.gender),
      activityState: created.status === "dead" ? "retired" : (created.activityState ?? "active"),
      ...(created.role === "antagonist"
        ? {
            antagonistTier: inferAntagonistTier(created),
            confrontationCount: created.confrontationCount ?? 0,
            defeatCount: created.defeatCount ?? 0,
            antagonistLifecycle:
              created.status === "dead" || created.status === "captured"
                ? ("retired" as const)
                : (created.antagonistLifecycle ?? ("active" as const)),
          }
        : {}),
      inventory: dedupeStrings(
        (created.inventory ?? []).filter((x) => !isAbstractNonPhysicalInventoryItem(x)),
      ),
      coreFacts: dedupeStrings((created.coreFacts ?? []).filter((f) => !isTransientStateFact(f))),
      archivedItems: dedupeStrings(created.archivedItems ?? []),
      lastAppearedChapter: input.chapterNumber,
    };
    nextCharacters.push(added);
    byId.set(added.id, added);
    byName.set(added.name, added);
    for (const alias of added.aliases) {
      byName.set(alias, added);
    }
  }

  // Update foreshadowing ledger
  const nextForeshadowing: ForeshadowingItem[] = input.foreshadowing.map((item) => ({
    ...item,
    clues: [...item.clues],
  }));
  const fsById = new Map(nextForeshadowing.map((f) => [f.id, f]));

  for (const upd of input.diff.foreshadowingUpdates) {
    const target = fsById.get(upd.id);
    if (!target) {
      warnings.push(
        `State merge warning (ch.${input.chapterNumber}): foreshadowing update referenced unknown id "${upd.id}", skipped.`,
      );
      continue;
    }
    target.status = upd.status;
    if (upd.clueAdd?.trim()) {
      target.clues = dedupeStrings([...target.clues, upd.clueAdd]);
    }
    if (upd.status === "resolved") {
      target.resolvedChapter = input.chapterNumber;
    }
    if (upd.resolutionNote?.trim()) {
      target.resolutionNote = upd.resolutionNote.trim();
    }
  }

  let nextFsNum = nextForeshadowing.reduce((max, item) => {
    const match = item.id.match(/(\d+)$/);
    const n = match?.[1] ? Number.parseInt(match[1], 10) : 0;
    return Math.max(max, n);
  }, 0);

  const newForeshadowingToApply = input.forbidNewForeshadowing
    ? []
    : input.diff.newForeshadowing;
  for (const created of newForeshadowingToApply) {
    nextFsNum += 1;
    const id = `fs_${String(nextFsNum).padStart(3, "0")}`;
    const resolvedTargetVol =
      created.targetResolveVolume !== undefined
        ? Math.max(input.volumeNumber, created.targetResolveVolume)
        : input.volumeNumber;
    const item: ForeshadowingItem = {
      id,
      plantedChapter: input.chapterNumber,
      summary: created.summary,
      clues: dedupeStrings(created.clues),
      status: "open",
      targetResolveVolume: resolvedTargetVol,
    };
    nextForeshadowing.push(item);
    fsById.set(id, item);
  }

  // Fallback deterministic antagonist clash/retirement tracking even when Archivist omits clashOutcome
  const updatedIdsWithClash = new Set(
    input.diff.characterUpdates
      .filter((u) => u.clashOutcome !== undefined)
      .map((u) => byId.get(u.id)?.id ?? byName.get(u.id)?.id)
      .filter((x): x is string => Boolean(x)),
  );
  const summaryTextForClash = [
    input.diff.chapterSummary.summary,
    ...input.diff.chapterSummary.keyEvents,
  ].join("；");
  for (const char of nextCharacters) {
    if (char.role !== "antagonist") continue;
    const tier = inferAntagonistTier(char);
    char.antagonistTier = tier;
    const retiredInBeats = (input.beats.retiredAntagonistIds ?? []).some(
      (ref) =>
        ref.trim() === char.id ||
        ref.trim() === char.name ||
        char.aliases.includes(ref.trim()),
    );
    if (char.status === "dead" || char.status === "captured" || retiredInBeats) {
      char.antagonistLifecycle = "retired";
      char.activityState = "retired";
      continue;
    }
    if (updatedIdsWithClash.has(char.id)) continue;

    const wasFeatured = input.beats.featuredCharacters.some(
      (ref) =>
        ref.trim() === char.id ||
        ref.trim() === char.name ||
        char.aliases.includes(ref.trim()),
    );
    if (wasFeatured) {
      const defeatRe = new RegExp(
        `${escapeRegExp(char.name)}[^。；]{0,24}(?:退走|退半步|被迫|僵在脸上|脸色铁青|灰溜溜|被押走|跪倒|败退|失据|吃瘪|落败|受挫)`,
      );
      const deathOrCaptureRe = new RegExp(
        `${escapeRegExp(char.name)}[^。；]{0,20}(?:毙命|身死|被杀|伏诛|被废|收押|押走|撤职|免职)`,
      );
      if (deathOrCaptureRe.test(summaryTextForClash)) {
        char.antagonistLifecycle = "retired";
        char.activityState = "retired";
      } else if (
        (input.beats.emotionalBeat === "payoff" ||
          input.beats.emotionalBeat === "climax_closure") &&
        defeatRe.test(summaryTextForClash)
      ) {
        char.confrontationCount = (char.confrontationCount ?? 0) + 1;
        char.defeatCount = (char.defeatCount ?? 0) + 1;
      }
      if (
        char.antagonistLifecycle !== "retired" &&
        (char.defeatCount ?? 0) >= getAntagonistDefeatCap(tier)
      ) {
        char.antagonistLifecycle = "must_retire";
      } else if (!char.antagonistLifecycle) {
        char.antagonistLifecycle = "active";
      }
    }
  }

  // Advance timeline early so canonical fact TTL checks can compare against nextDay
  const { daysElapsed, autoRolledOver } = resolveDaysElapsed(
    input.timeline.timeOfDay,
    input.diff.timelineAdvance.newTimeOfDay,
    input.diff.timelineAdvance.daysElapsed,
    input.diff.chapterSummary.summary,
  );
  if (autoRolledOver) {
    warnings.push(
      `Timeline safeguard (ch.${input.chapterNumber}): auto-advanced day +1 (${input.timeline.timeOfDay} → ${input.diff.timelineAdvance.newTimeOfDay}).`,
    );
  }
  const nextDay = input.timeline.currentDay + daysElapsed;
  const recentEvents = [...input.timeline.recentEvents];
  if (input.diff.timelineAdvance.majorEventNote?.trim()) {
    recentEvents.push({
      chapter: input.chapterNumber,
      day: nextDay,
      event: input.diff.timelineAdvance.majorEventNote.trim(),
    });
  }
  const nextTimeline: TimelineState = {
    currentDay: nextDay,
    timeOfDay: input.diff.timelineAdvance.newTimeOfDay,
    seasonOrDate: input.timeline.seasonOrDate,
    recentEvents: recentEvents.slice(-30),
  };

  // Merge per-chapter WorldLedger updates (factions, regions, stage/tier) + Numeric Resource Ledger deltas
  const initialLedger: WorldLedger = input.worldLedger
    ? {
        ...input.worldLedger,
        factions: input.worldLedger.factions.map((f) => ({ ...f })),
        regions: input.worldLedger.regions.map((r) => ({ ...r })),
        resources: (input.worldLedger.resources ?? []).map((r) => ({
          ...r,
          aliases: [...(r.aliases ?? [])],
        })),
        readerPromises: (input.worldLedger.readerPromises ?? []).map((p) => ({ ...p })),
      }
    : createEmptyWorldLedger();
  const baseLedger: WorldLedger = input.diff.worldUpdates
    ? mergeWorldLedgerUpdate(initialLedger, input.diff.worldUpdates, input.volumeNumber)
    : initialLedger;
  if (
    (input.diff.readerPromisesAdd && input.diff.readerPromisesAdd.length > 0) ||
    (input.diff.readerPromisesUpdate && input.diff.readerPromisesUpdate.length > 0)
  ) {
    baseLedger.readerPromises = mergeReaderPromises({
      existing: baseLedger.readerPromises,
      chapterNumber: input.chapterNumber,
      added: input.diff.readerPromisesAdd,
      updated: input.diff.readerPromisesUpdate,
    });
  }
  const extractedDeltas = input.diff.ledgerUpdates ?? [];
  const extractedKeys = new Set(extractedDeltas.map((d) => d.key.trim()));
  const fallbackPlannedDeltas = (input.beats.plannedLedgerDeltas ?? []).filter(
    (d) => !extractedKeys.has(d.key.trim()),
  );
  const combinedDeltas: LedgerDelta[] = [...extractedDeltas, ...fallbackPlannedDeltas];
  if (combinedDeltas.length > 0) {
    const ledgerApplied = applyLedgerDeltas(
      baseLedger.resources ?? [],
      combinedDeltas,
      input.chapterNumber,
    );
    baseLedger.resources = ledgerApplied.resources;
    warnings.push(...ledgerApplied.warnings);
  }
  if (input.diff.propReports && input.diff.propReports.length > 0) {
    const reconciled = reconcileProps(
      baseLedger.props ?? [],
      input.diff.propReports,
      input.chapterNumber,
    );
    baseLedger.props = reconciled.props;
    dropPassedOnProps(nextCharacters, reconciled.props);
    warnings.push(...reconciled.warnings);
  }

  // Update canonical hard facts ledger (with TTL auto-expiration & duplicate metric superseding)
  const nextCanonicalFacts: CanonicalFact[] = (input.canonicalFacts ?? []).map((f) => ({ ...f }));
  const cfById = new Map(nextCanonicalFacts.map((f) => [f.id, f]));
  for (const sup of input.diff.canonicalFactsSupersede ?? []) {
    const target = cfById.get(sup.id);
    if (!target) {
      warnings.push(
        `State merge warning (ch.${input.chapterNumber}): canonicalFact supersede referenced unknown id "${sup.id}", skipped.`,
      );
      continue;
    }
    target.status = "superseded";
    target.supersededNote = sup.reason.trim();
  }

  // Auto-expire past-due timeline appointments
  for (const f of nextCanonicalFacts) {
    if (f.status !== "active") continue;
    if (f.pinned && (f.category === "rule" || f.category === "identity")) continue;
    const expiredByChapter =
      typeof f.expiresAtChapter === "number" && input.chapterNumber > f.expiresAtChapter;
    const expiredByDay =
      typeof f.expiresAtDay === "number" && nextDay > f.expiresAtDay;
    if (expiredByChapter || expiredByDay) {
      f.status = "expired";
      f.supersededNote = `时效约定已跨期自动归档 (ch.${input.chapterNumber}, day.${nextDay})`;
    }
  }

  let nextCfNum = nextCanonicalFacts.reduce((max, item) => {
    const match = item.id.match(/(\d+)$/);
    const n = match?.[1] ? Number.parseInt(match[1], 10) : 0;
    return Math.max(max, n);
  }, 0);
  const activeFactTexts = new Set(
    nextCanonicalFacts.filter((f) => f.status === "active").map((f) => f.fact.trim()),
  );
  for (const created of input.diff.canonicalFactsAdd ?? []) {
    const factText = created.fact.trim();
    if (!factText || activeFactTexts.has(factText)) continue;
    const category = created.category ?? "number";

    // Auto-supersede older active `number` snapshots sharing the same metric slot prefix (e.g. "伊瑟源质上限...")
    if (category === "number") {
      const slotPrefix = extractMetricSlotPrefix(factText);
      if (slotPrefix) {
        for (const existing of nextCanonicalFacts) {
          if (
            existing.status === "active" &&
            existing.category === "number" &&
            extractMetricSlotPrefix(existing.fact) === slotPrefix
          ) {
            existing.status = "superseded";
            existing.supersededNote = `已被第 ${input.chapterNumber} 章最新数值快照覆写`;
            activeFactTexts.delete(existing.fact.trim());
          }
        }
      }
    }

    const expiry =
      category === "timeline" || created.expiresInChapters || created.expiresInDays
        ? computeTimelineFactExpiry(
            factText,
            input.chapterNumber,
            nextDay,
            created.expiresInChapters,
            created.expiresInDays,
          )
        : {};

    nextCfNum += 1;
    const id = `cf_${String(nextCfNum).padStart(3, "0")}`;
    const item: CanonicalFact = {
      id,
      category,
      fact: factText,
      sourceChapter: input.chapterNumber,
      status: "active",
      // Never allow mutable `timeline` or `number` snapshots to be permanently `pinned`!
      ...(created.pinned && category !== "timeline" && category !== "number"
        ? { pinned: true }
        : {}),
      ...(created.entities && created.entities.length > 0
        ? { entities: dedupeStrings(created.entities) }
        : {}),
      ...expiry,
    };
    nextCanonicalFacts.push(item);
    cfById.set(id, item);
    activeFactTexts.add(factText);
  }

  // Sync stale quantified inventory tallies (e.g. "三道轮回烙印（手臂）") when this chapter's
  // Numeric Ledger or newly recorded canonical facts establish an updated count ("四道").
  const newlyAddedFacts = (input.diff.canonicalFactsAdd ?? []).filter(
    (f) => f.category === "number" || f.category === "item_custody",
  );
  for (const char of nextCharacters) {
    if (char.inventory.length === 0) continue;
    const charNames = [char.name, ...char.aliases].filter(Boolean);
    for (let idx = 0; idx < char.inventory.length; idx++) {
      const rawItem = char.inventory[idx];
      if (!rawItem) continue;
      const quant = extractQuantifiedInventoryStem(rawItem);
      if (!quant) continue;

      // 1. Prefer exact Numeric Ledger resource match for this character
      const matchingRes = (baseLedger.resources ?? []).find((r) => {
        if (r.lastUpdatedChapter !== input.chapterNumber) return false;
        if (r.unit !== quant.unit) return false;
        if (r.owner && !charNames.some((n) => r.owner === n)) return false;
        return (
          r.label === quant.stem ||
          r.label.endsWith(quant.stem) ||
          quant.stem.endsWith(r.label) ||
          (r.aliases ?? []).some((a) => a === quant.stem)
        );
      });
      if (matchingRes && matchingRes.current >= 1 && matchingRes.current !== quant.count) {
        const nextNumText = formatCountInStyle(quant.rawNum, matchingRes.current);
        const updatedItem = replaceLeadingInventoryCount(rawItem, nextNumText, quant.unit);
        if (updatedItem !== rawItem) {
          char.inventory[idx] = updatedItem;
          warnings.push(
            `Inventory numeric sync (ch.${input.chapterNumber}): ${char.name} "${rawItem}" → "${updatedItem}" (from ledger ${matchingRes.key}).`,
          );
          continue;
        }
      }

      // 2. Fallback to newly extracted number/item_custody canonical facts naming this character
      for (const cf of newlyAddedFacts) {
        const factText = cf.fact.trim();
        const mentionsChar =
          charNames.some((n) => factText.includes(n)) ||
          (cf.entities ?? []).some((e) => charNames.includes(e));
        if (!mentionsChar) continue;
        const parsed = extractFactUpdatedCountForStem(factText, quant.unit, quant.stem);
        if (parsed && parsed.count !== quant.count) {
          const updatedItem = replaceLeadingInventoryCount(rawItem, parsed.rawNum, quant.unit);
          if (updatedItem !== rawItem) {
            char.inventory[idx] = updatedItem;
            warnings.push(
              `Inventory numeric sync (ch.${input.chapterNumber}): ${char.name} "${rawItem}" → "${updatedItem}" (from canonicalFact).`,
            );
            break;
          }
        }
      }
    }
  }

  // Also supersede stale free-text `number` canonicalFacts when NumericLedger updated that resource
  if (combinedDeltas.length > 0) {
    for (const delta of combinedDeltas) {
      const prefixCandidates = [
        delta.owner && delta.label ? `${delta.owner}${delta.label}` : "",
        delta.label,
      ].filter((s) => s.length >= 2);
      for (const existing of nextCanonicalFacts) {
        if (
          existing.status === "active" &&
          existing.category === "number" &&
          existing.sourceChapter < input.chapterNumber &&
          prefixCandidates.some((p) => existing.fact.includes(p))
        ) {
          existing.status = "superseded";
          existing.supersededNote = `已归入结构化资源状态 (${delta.key}) 统一追踪`;
        }
      }
    }
  }

  const chapterSummary: ChapterSummary = {
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeNumber,
    title: input.beats.title,
    wordCount: input.wordCount,
    openingType: input.beats.openingType,
    endingType: input.beats.endingType,
    emotionalBeat: input.beats.emotionalBeat,
    ...(input.beats.hookType ? { hookType: input.beats.hookType } : {}),
    ...(input.beats.resolutionType ? { resolutionType: input.beats.resolutionType } : {}),
    conflictPattern: input.beats.conflictPattern,
    summary: input.diff.chapterSummary.summary,
    keyEvents: input.diff.chapterSummary.keyEvents,
    unresolvedThreads: input.diff.chapterSummary.unresolvedThreads,
    closingScenePattern: input.diff.chapterSummary.closingScenePattern,
    endingState: input.diff.chapterSummary.endingState,
  };

  const finalCharacters = refreshCharactersActivityStates(
    nextCharacters,
    input.chapterNumber,
    input.dormancyWindowChapters ?? 40,
    [
      ...input.beats.featuredCharacters,
      ...input.diff.characterUpdates.map((u) => u.id),
      ...input.diff.newCharacters.map((c) => c.id),
    ],
  );

  return {
    characters: finalCharacters,
    foreshadowing: nextForeshadowing,
    canonicalFacts: nextCanonicalFacts,
    timeline: nextTimeline,
    worldLedger: baseLedger,
    chapterSummary,
    warnings,
  };
}
