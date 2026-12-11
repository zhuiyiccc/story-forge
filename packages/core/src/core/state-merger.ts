import type {
  CanonicalFact,
  ChapterBeats,
  ChapterSummary,
  CharacterGender,
  CharacterState,
  ForeshadowingItem,
  StateExtractionDiff,
  TimelineState,
} from "../schemas/index.js";
import { normalizeInventoryName } from "../quality/text-utils.js";
import { refreshCharactersActivityStates } from "./memory-selector.js";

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
  forbidNewForeshadowing?: boolean;
  dormancyWindowChapters?: number;
}

export interface MergeStateOutput {
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  timeline: TimelineState;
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

function inferGenderFromName(name: string, current: CharacterGender): CharacterGender {
  if (current !== "unknown") return current;
  if (/(?:（女）|\(女\)|女士|大姐|阿姨|太太|姑娘|小姐|女工|女法务)$/.test(name)) return "female";
  if (/(?:（男）|\(男\)|先生|大爷|老汉|老爷子|大叔)$/.test(name)) return "male";
  return "unknown";
}

const ITEM_ORDINAL_REGEX = /(?:第?[一二三四五六七八九十百零\d]+[号栋层室库仓门联份卷本箱袋把枚张]|[A-Za-z]\d*号?)/g;

function hasConflictingItemQualifier(na: string, nb: string): boolean {
  const qa = na.match(ITEM_ORDINAL_REGEX);
  const qb = nb.match(ITEM_ORDINAL_REGEX);
  if (!qa || !qb) return false;
  return qa[0] !== qb[0];
}

function matchesInventoryRemoval(item: string, removeTarget: string): boolean {
  const a = item.trim();
  const b = removeTarget.trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const na = normalizeInventoryName(a);
  const nb = normalizeInventoryName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (hasConflictingItemQualifier(na, nb)) return false;

  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length < 4 || !longer.includes(shorter)) return false;
  // Require either a specific >=6-char phrase or >=50% coverage so short 4-char generic nouns
  // (e.g. "备用钥匙") don't collaterally wipe distinct long items ("冷库顶层配电间备用钥匙与门禁卡")
  return shorter.length >= 6 || shorter.length / longer.length >= 0.5;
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
    if (upd.status) target.status = upd.status;
    if (upd.activityState) target.activityState = upd.activityState;
    if (upd.faction?.trim()) target.faction = upd.faction.trim();
    if (upd.location) target.location = upd.location;
    if (upd.currentGoal) target.currentGoal = upd.currentGoal;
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
        // Route verbose note-log sentences to knownFacts instead of bloating inventory
        if (NOTE_ENTRY_REGEX.test(trimmed) || trimmed.length > 36) {
          overflowFactsFromInventory.push(trimmed);
          continue;
        }
        // Deduplicate by normalized item name so updated descriptions replace stale entries
        const normNew = normalizeInventoryName(trimmed);
        const dupIdx = nextInv.findIndex(
          (x) => x.trim() === trimmed || (normNew.length >= 3 && normalizeInventoryName(x) === normNew),
        );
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
      target.coreFacts = dedupeStrings([...(target.coreFacts ?? []), ...upd.coreFactsAdd]).slice(-20);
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
      coreFacts: dedupeStrings(created.coreFacts ?? []),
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

  // Update canonical hard facts ledger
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
    nextCfNum += 1;
    const id = `cf_${String(nextCfNum).padStart(3, "0")}`;
    const item: CanonicalFact = {
      id,
      category: created.category ?? "number",
      fact: factText,
      sourceChapter: input.chapterNumber,
      status: "active",
      ...(created.pinned ? { pinned: true } : {}),
      ...(created.entities && created.entities.length > 0
        ? { entities: dedupeStrings(created.entities) }
        : {}),
    };
    nextCanonicalFacts.push(item);
    cfById.set(id, item);
    activeFactTexts.add(factText);
  }

  // Advance timeline with deterministic day-rollover safeguard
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

  const chapterSummary: ChapterSummary = {
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeNumber,
    title: input.beats.title,
    wordCount: input.wordCount,
    openingType: input.beats.openingType,
    endingType: input.beats.endingType,
    emotionalBeat: input.beats.emotionalBeat,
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
    chapterSummary,
    warnings,
  };
}
