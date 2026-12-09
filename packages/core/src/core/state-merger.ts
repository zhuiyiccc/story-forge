import type {
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  ForeshadowingItem,
  StateExtractionDiff,
  TimelineState,
} from "../schemas/index.js";

export interface MergeStateInput {
  chapterNumber: number;
  volumeNumber: number;
  wordCount: number;
  beats: ChapterBeats;
  diff: StateExtractionDiff;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  timeline: TimelineState;
  forbidNewForeshadowing?: boolean;
}

export interface MergeStateOutput {
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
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

function classifyTimeSlot(timeOfDay: string): number | null {
  // Ordered progression within a calendar day: 0=凌晨, 1=早/晨, 2=上午, 3=中午, 4=下午, 5=傍晚/黄昏, 6=晚/夜/深夜
  if (/凌晨|半夜|午夜/.test(timeOfDay)) return 0;
  if (/清晨|早晨|早上|清早|拂晓|黎明/.test(timeOfDay)) return 1;
  if (/上午/.test(timeOfDay)) return 2;
  if (/中午|正午|午间/.test(timeOfDay)) return 3;
  if (/下午|午后/.test(timeOfDay)) return 4;
  if (/傍晚|黄昏|日落/.test(timeOfDay)) return 5;
  if (/深夜|夜里|夜晚|晚上|入夜|晚间|夜深/.test(timeOfDay)) return 6;
  return null;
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
  const prevSlot = classifyTimeSlot(prevTimeOfDay);
  const nextSlot = classifyTimeSlot(newTimeOfDay);
  // If time clearly rolled backward across midnight (e.g. 晚上/傍晚 -> 凌晨/清晨/上午, or 下午 -> 上午),
  // or chapter summary explicitly starts on 次日/第二天, auto-increment by 1 day.
  if (
    (prevSlot !== null && nextSlot !== null && prevSlot >= 4 && nextSlot <= 2) ||
    (prevSlot !== null && nextSlot !== null && prevSlot === 6 && nextSlot === 0) ||
    /次日|第二天一早|翌日|隔天/.test(summaryText)
  ) {
    return { daysElapsed: 1, autoRolledOver: true };
  }
  return { daysElapsed: 0, autoRolledOver: false };
}

export function mergeChapterStateDiff(input: MergeStateInput): MergeStateOutput {
  const warnings: string[] = [];
  const nextCharacters: CharacterState[] = input.characters.map((c) => ({
    ...c,
    aliases: [...c.aliases],
    voiceSamples: [...c.voiceSamples],
    inventory: [...c.inventory],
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
    if (upd.status) target.status = upd.status;
    if (upd.location) target.location = upd.location;
    if (upd.currentGoal) target.currentGoal = upd.currentGoal;
    if (upd.inventoryRemove.length > 0) {
      const removeSet = new Set(upd.inventoryRemove.map((s) => s.trim()));
      target.inventory = target.inventory.filter((item) => !removeSet.has(item.trim()));
    }
    if (upd.inventoryAdd.length > 0) {
      target.inventory = dedupeStrings([...target.inventory, ...upd.inventoryAdd]);
    }
    if (upd.knownFactsAdd.length > 0) {
      target.knownFacts = dedupeStrings([...target.knownFacts, ...upd.knownFactsAdd]).slice(-30);
    }
    for (const [otherId, relation] of Object.entries(upd.relationshipUpdates)) {
      if (relation.trim()) {
        target.relationships[otherId] = relation.trim();
      }
    }
    target.lastAppearedChapter = input.chapterNumber;
  }

  // Add newly introduced characters (avoiding duplicate IDs or exact duplicate names)
  for (const created of input.diff.newCharacters) {
    if (byId.has(created.id) || byName.has(created.name)) {
      warnings.push(
        `State merge warning (ch.${input.chapterNumber}): newCharacter "${created.name}" (${created.id}) already exists, skipped duplicate insert.`,
      );
      continue;
    }
    const added: CharacterState = {
      ...created,
      lastAppearedChapter: input.chapterNumber,
    };
    nextCharacters.push(added);
    byId.set(added.id, added);
    byName.set(added.name, added);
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
    const item: ForeshadowingItem = {
      id,
      plantedChapter: input.chapterNumber,
      summary: created.summary,
      clues: dedupeStrings(created.clues),
      status: "open",
      targetResolveVolume: created.targetResolveVolume,
    };
    nextForeshadowing.push(item);
    fsById.set(id, item);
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
  };

  return {
    characters: nextCharacters,
    foreshadowing: nextForeshadowing,
    timeline: nextTimeline,
    chapterSummary,
    warnings,
  };
}
