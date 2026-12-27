import type {
  BookOutline,
  CanonicalFact,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  ContextPinConfig,
  ForeshadowingItem,
  NarrativeMode,
  SagaSummary,
  StyleReferenceProfile,
  TimelineState,
  VolumeOutline,
  VolumeSummary,
  WorldLedger,
} from "../schemas/index.js";
import { normalizeInventoryName } from "../quality/text-utils.js";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  formatDynamicChapterContext,
  formatFeaturedCharacters,
} from "./context-assembler.js";
import { selectRelevantCanonicalFacts, selectRelevantForeshadowing } from "./memory-selector.js";
import { formatNumericLedgerForPrompt, formatResourceSnapshotLine } from "./numeric-ledger.js";
import { formatStyleReferenceForPrompt } from "./style-reference.js";
import { createEmptyWorldLedger, formatWorldLedgerForPrompt } from "./world-ledger.js";

export function createDefaultContextPinConfig(): ContextPinConfig {
  return {
    pinnedFactionIds: [],
    excludedFactionIds: [],
    pinnedCharacterIds: [],
    excludedCharacterIds: [],
    pinnedFactIds: [],
    excludedFactIds: [],
    pinnedForeshadowingIds: [],
    pinnedHistoryChapters: [],
    includeWorldBible: true,
    includeStyleGuide: true,
    includeWorldLedger: true,
    includeNumericLedger: true,
    includePreviousChapterTail: true,
    recentSummariesCount: 6,
    customBriefingNote: "",
    updatedAt: "",
  };
}

/**
 * Deterministic token estimator calibrated for Chinese/English mixed prompts
 * (DeepSeek / GPT-4o / Claude BPE typical ratio: ~0.72 tokens per CJK char, ~1.3 per Latin word).
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ");
  const latinWords = nonCjk.match(/[A-Za-z0-9_]+/g)?.length ?? 0;
  const punctCount = nonCjk.replace(/[A-Za-z0-9_\s]+/g, "").length;
  return Math.max(1, Math.ceil(cjkCount * 0.75 + latinWords * 1.3 + punctCount * 0.45));
}

export interface ItemCustodyHolder {
  characterId: string;
  characterName: string;
  role: CharacterState["role"];
  status: CharacterState["status"];
  location: string;
  faction?: string;
  itemRawName: string;
  state: "active" | "archived";
}

export interface ItemCustodyEntry {
  normalizedKey: string;
  displayName: string;
  activeCount: number;
  archivedCount: number;
  holders: ItemCustodyHolder[];
  relatedFacts: Array<{ id: string; fact: string; sourceChapter: number }>;
}

/**
 * Aggregates every character's active & archived inventory into a unified book-wide
 * Item Custody Board so writers can instantly see who owns what and track item transfers.
 */
export function buildItemCustodyLedger(
  characters: CharacterState[],
  canonicalFacts: CanonicalFact[] = [],
): ItemCustodyEntry[] {
  const map = new Map<string, ItemCustodyEntry>();
  const activeFacts = canonicalFacts.filter((f) => f.status === "active");

  const registerItem = (
    char: CharacterState,
    rawName: string,
    state: "active" | "archived",
  ) => {
    const clean = rawName.trim();
    if (!clean) return;
    const norm = normalizeInventoryName(clean) || clean;
    let entry = map.get(norm);
    if (!entry) {
      const relatedFacts = activeFacts
        .filter((f) => {
          if (f.category === "item_custody" && (f.fact.includes(norm) || f.fact.includes(clean))) {
            return true;
          }
          return (f.entities ?? []).some((e) => e.includes(norm) || norm.includes(e));
        })
        .slice(0, 4)
        .map((f) => ({ id: f.id, fact: f.fact, sourceChapter: f.sourceChapter }));
      entry = {
        normalizedKey: norm,
        displayName: clean,
        activeCount: 0,
        archivedCount: 0,
        holders: [],
        relatedFacts,
      };
      map.set(norm, entry);
    }
    if (state === "active") {
      entry.activeCount += 1;
    } else {
      entry.archivedCount += 1;
    }
    entry.holders.push({
      characterId: char.id,
      characterName: char.name,
      role: char.role,
      status: char.status,
      location: char.location,
      faction: char.faction,
      itemRawName: clean,
      state,
    });
  };

  for (const char of characters) {
    for (const item of char.inventory ?? []) {
      registerItem(char, item, "active");
    }
    for (const item of char.archivedItems ?? []) {
      registerItem(char, item, "archived");
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.activeCount > 0 !== b.activeCount > 0) return a.activeCount > 0 ? -1 : 1;
    if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
    return a.displayName.localeCompare(b.displayName, "zh-CN");
  });
}

export function applyContextPinToWorldLedger(
  worldLedger: WorldLedger | null | undefined,
  pin?: ContextPinConfig | null,
): WorldLedger | null {
  if (!worldLedger) return null;
  if (!pin) return worldLedger;
  if (!pin.includeWorldLedger && !pin.includeNumericLedger) {
    return null;
  }

  const excludedFactions = new Set(pin.excludedFactionIds);
  const pinnedFactions = new Set(pin.pinnedFactionIds);

  const filteredFactions = pin.includeWorldLedger
    ? worldLedger.factions
        .filter((f) => !excludedFactions.has(f.id))
        .sort((a, b) => {
          const aPinned = pinnedFactions.has(a.id) ? 1 : 0;
          const bPinned = pinnedFactions.has(b.id) ? 1 : 0;
          if (aPinned !== bPinned) return bPinned - aPinned;
          return 0;
        })
    : [];

  return {
    currentStage: pin.includeWorldLedger ? worldLedger.currentStage : "",
    protagonistTier: pin.includeWorldLedger ? worldLedger.protagonistTier : "",
    powerLadderSummary: pin.includeWorldLedger ? worldLedger.powerLadderSummary : "",
    factions: filteredFactions,
    regions: pin.includeWorldLedger ? [...worldLedger.regions] : [],
    resources: pin.includeNumericLedger ? [...(worldLedger.resources ?? [])] : [],
    ...(pin.includeNumericLedger && worldLedger.props ? { props: worldLedger.props } : {}),
    ...(worldLedger.readerPromises
      ? { readerPromises: worldLedger.readerPromises.map((p) => ({ ...p })) }
      : {}),
    updatedAtVolume: worldLedger.updatedAtVolume,
  };
}

export function applyContextPinToCharacters(
  characters: CharacterState[],
  featuredNamesOrIds: string[],
  pin?: ContextPinConfig | null,
): { characters: CharacterState[]; featuredNamesOrIds: string[] } {
  if (!pin) {
    return { characters, featuredNamesOrIds };
  }
  const excluded = new Set(pin.excludedCharacterIds);
  const visibleChars = characters.filter((c) => !excluded.has(c.id));
  const mergedFeatured = Array.from(
    new Set([
      ...pin.pinnedCharacterIds.filter((id) => !excluded.has(id)),
      ...featuredNamesOrIds,
    ]),
  );
  return {
    characters: visibleChars,
    featuredNamesOrIds: mergedFeatured,
  };
}

export function applyContextPinToFacts(
  facts: CanonicalFact[],
  pin?: ContextPinConfig | null,
): CanonicalFact[] {
  if (!pin) return facts;
  const excluded = new Set(pin.excludedFactIds);
  const pinned = new Set(pin.pinnedFactIds);
  return facts
    .filter((f) => !excluded.has(f.id))
    .map((f) => (pinned.has(f.id) ? { ...f, pinned: true } : f));
}

export function applyContextPinToForeshadowing(
  allForeshadowing: ForeshadowingItem[],
  selectedForeshadowing: ForeshadowingItem[],
  pin?: ContextPinConfig | null,
): ForeshadowingItem[] {
  if (!pin || pin.pinnedForeshadowingIds.length === 0) {
    return selectedForeshadowing;
  }
  const byId = new Map(allForeshadowing.map((f) => [f.id, f]));
  const resultMap = new Map<string, ForeshadowingItem>();
  for (const id of pin.pinnedForeshadowingIds) {
    const item = byId.get(id);
    if (item) resultMap.set(item.id, item);
  }
  for (const item of selectedForeshadowing) {
    if (!resultMap.has(item.id)) {
      resultMap.set(item.id, item);
    }
  }
  return Array.from(resultMap.values());
}

export function selectSummariesWithPins(
  allSummaries: ChapterSummary[],
  pin?: ContextPinConfig | null,
  defaultCount = 6,
): ChapterSummary[] {
  const count = pin ? pin.recentSummariesCount : defaultCount;
  const recent = count > 0 ? allSummaries.slice(-count) : [];
  if (!pin || pin.pinnedHistoryChapters.length === 0) {
    return recent;
  }
  const pinnedSet = new Set(pin.pinnedHistoryChapters);
  const byNum = new Map<number, ChapterSummary>();
  for (const s of allSummaries) {
    if (pinnedSet.has(s.chapterNumber)) {
      byNum.set(s.chapterNumber, s);
    }
  }
  for (const s of recent) {
    byNum.set(s.chapterNumber, s);
  }
  return Array.from(byNum.values()).sort((a, b) => a.chapterNumber - b.chapterNumber);
}

export function mergeDirectorDirectivesWithPinNote(
  directorDirectivesText: string | undefined,
  pin?: ContextPinConfig | null,
): string | undefined {
  const parts: string[] = [];
  if (directorDirectivesText?.trim()) {
    parts.push(directorDirectivesText.trim());
  }
  if (pin?.customBriefingNote?.trim()) {
    parts.push(`【作家临时置顶上下文说明】\n${pin.customBriefingNote.trim()}`);
  }
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

export interface WriterBriefingInput {
  title: string;
  genre: string;
  completedChapters: number;
  targetTotalChapters: number;
  totalWords: number;
  timeline: TimelineState;
  worldLedger?: WorldLedger | null;
  characters: CharacterState[];
  canonicalFacts: CanonicalFact[];
  foreshadowing: ForeshadowingItem[];
  chapterSummaries: ChapterSummary[];
  volumeSummaries: VolumeSummary[];
}

const FACTION_STANCE_LABELS: Record<string, string> = {
  ally: "盟友",
  hostile: "敌对",
  neutral: "中立",
  fallen: "覆灭",
};

const ROLE_LABELS: Record<string, string> = {
  protagonist: "主角",
  major: "核心",
  supporting: "配角",
  antagonist: "反派",
  minor: "次要",
};

const STATUS_LABELS: Record<string, string> = {
  alive: "存活",
  injured: "受伤",
  missing: "失踪",
  dead: "已故",
  captured: "被俘",
};

/**
 * Generates a compact, structured Markdown snapshot of the story's current state
 * ("已有世界现状简报") that writers can review, export, or paste directly into any LLM.
 */
export function buildWriterBriefingMarkdown(input: WriterBriefingInput): string {
  const ledger = input.worldLedger ?? createEmptyWorldLedger();
  const lines: string[] = [];

  lines.push(`# 《${input.title}》当前创作态势简报（截至第 ${input.completedChapters} 章）`);
  lines.push("");
  lines.push(
    `- **题材**：${input.genre} ｜ **进度**：${input.completedChapters}/${input.targetTotalChapters} 章（约 ${(input.totalWords / 10000).toFixed(2)} 万字）`,
  );
  lines.push(
    `- **当前时间线**：第 ${input.timeline.currentDay} 天 · ${input.timeline.timeOfDay}（${input.timeline.seasonOrDate}）`,
  );
  if (ledger.currentStage) lines.push(`- **当前主舞台**：${ledger.currentStage}`);
  if (ledger.protagonistTier) lines.push(`- **主角当前阶位**：${ledger.protagonistTier}`);
  if (ledger.powerLadderSummary) lines.push(`- **力量/地位阶梯**：${ledger.powerLadderSummary}`);
  lines.push("");

  // 1. Factions & Regions
  lines.push("## 一、当前势力格局与地域版图");
  if (ledger.factions.length === 0 && ledger.regions.length === 0) {
    lines.push("- 暂未登记势力或地域（可在「设定与档案」手动补充或通过章节自动抽取）。");
  } else {
    if (ledger.factions.length > 0) {
      lines.push("### 势力格局");
      for (const f of ledger.factions) {
        const stance = FACTION_STANCE_LABELS[f.stance] ?? f.stance;
        const meta = [stance, f.territory, f.powerLevel].filter(Boolean).join(" / ");
        lines.push(`- **${f.name}** [${meta}]${f.notes ? `：${f.notes}` : ""}`);
      }
    }
    if (ledger.regions.length > 0) {
      lines.push("### 地域版图");
      for (const r of ledger.regions) {
        const meta = [r.controller ? `控制方:${r.controller}` : "", r.status]
          .filter(Boolean)
          .join(" / ");
        lines.push(`- **${r.name}**${meta ? ` [${meta}]` : ""}${r.notes ? `：${r.notes}` : ""}`);
      }
    }
  }
  lines.push("");

  // 2. Numeric Resources
  if (ledger.resources && ledger.resources.length > 0) {
    lines.push("## 二、关键资源与数值状态");
    for (const res of ledger.resources) {
      lines.push(`- ${formatResourceSnapshotLine(res)}`);
    }
    lines.push("");
  }

  // 3. Item Custody Board
  const itemLedger = buildItemCustodyLedger(input.characters, input.canonicalFacts);
  const activeItems = itemLedger.filter((i) => i.activeCount > 0);
  lines.push(`## 三、全书关键物品与归属总表（活跃 ${activeItems.length} 项）`);
  if (activeItems.length === 0) {
    lines.push("- 当前暂无记录在案的随身物品。");
  } else {
    for (const entry of activeItems.slice(0, 40)) {
      const holderDesc = entry.holders
        .filter((h) => h.state === "active")
        .map((h) => `${h.characterName}(${h.location})`)
        .join("、");
      lines.push(`- **${entry.displayName}** → 持有人：${holderDesc}`);
    }
  }
  lines.push("");

  // 4. Characters
  const activeChars = input.characters.filter(
    (c) => (c.activityState ?? (c.status === "dead" ? "retired" : "active")) !== "retired",
  );
  lines.push(`## 四、核心人物当前态势（活跃/暂离 ${activeChars.length} / 总计 ${input.characters.length}）`);
  for (const c of activeChars.slice(0, 24)) {
    const roleLabel = ROLE_LABELS[c.role] ?? c.role;
    const statusLabel = STATUS_LABELS[c.status] ?? c.status;
    const factionText = c.faction ? ` · 势力:${c.faction}` : "";
    lines.push(`- **${c.name}**（${roleLabel}｜${statusLabel}${factionText}｜位置：${c.location}）`);
    lines.push(`  - 目标：${c.currentGoal}`);
    if (c.inventory.length > 0) {
      lines.push(`  - 随身物：${c.inventory.join("、")}`);
    }
    if (c.coreFacts && c.coreFacts.length > 0) {
      lines.push(`  - 恒定事实：${c.coreFacts.join("；")}`);
    }
  }
  lines.push("");

  // 5. Canonical Facts
  const activeFacts = input.canonicalFacts.filter((f) => f.status === "active");
  if (activeFacts.length > 0) {
    lines.push(`## 五、全书活跃硬事实（${activeFacts.length} 条）`);
    for (const f of activeFacts.slice(0, 30)) {
      lines.push(`- [${f.id}/${f.category}${f.pinned ? "/永驻" : ""}]（第${f.sourceChapter}章）：${f.fact}`);
    }
    lines.push("");
  }

  // 6. Open Foreshadowing
  const openFs = input.foreshadowing.filter((f) => f.status === "open" || f.status === "hinted");
  lines.push(`## 六、未回收伏笔（${openFs.length} 条）`);
  if (openFs.length === 0) {
    lines.push("- 暂无未回收伏笔。");
  } else {
    for (const fs of openFs.slice(0, 20)) {
      lines.push(`- [${fs.id}/${fs.status}]（第${fs.plantedChapter}章）：${fs.summary}`);
    }
  }
  lines.push("");

  // 7. Story Progression ("Previously On")
  lines.push("## 七、前情脉络（近期已写章节）");
  if (input.volumeSummaries.length > 0) {
    for (const vs of input.volumeSummaries.slice(-3)) {
      lines.push(`- **第${vs.volumeNumber}卷《${vs.title}》**（${vs.chapterRange[0]}-${vs.chapterRange[1]}章）：${vs.summary}`);
    }
  }
  for (const s of input.chapterSummaries.slice(-8)) {
    const endHint = s.endingState ? `｜尾场：${s.endingState}` : "";
    lines.push(`- **第${s.chapterNumber}章《${s.title}》**：${s.summary}${endHint}`);
  }

  return lines.join("\n").trim() + "\n";
}

export interface ContextPreviewSection {
  id: string;
  group: "existing" | "upcoming";
  title: string;
  summary: string;
  content: string;
  charCount: number;
  estimatedTokens: number;
  enabled: boolean;
  itemCount: number;
}

export interface ContextPreviewResult {
  targetChapter: number;
  volumeNumber: number;
  existingSections: ContextPreviewSection[];
  upcomingSections: ContextPreviewSection[];
  totals: {
    existingChars: number;
    upcomingChars: number;
    totalChars: number;
    existingTokens: number;
    upcomingTokens: number;
    totalTokens: number;
    existingRatio: number;
  };
  pinConfig: ContextPinConfig;
  combinedPromptPreview: string;
}

export interface AssembleContextPreviewInput {
  targetChapter: number;
  volumeNumber: number;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline | null;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger | null;
  timeline: TimelineState;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  allChapterSummaries: ChapterSummary[];
  previousChapterTail?: string;
  beats?: ChapterBeats | null;
  directorDirectivesText?: string;
  narrativeMode?: NarrativeMode;
  pinConfig?: ContextPinConfig | null;
}

function makeSection(
  input: Omit<ContextPreviewSection, "charCount" | "estimatedTokens">,
): ContextPreviewSection {
  const text = input.enabled ? input.content : "";
  return {
    ...input,
    content: input.content,
    charCount: text.length,
    estimatedTokens: estimateTokens(text),
  };
}

/**
 * Produces a transparent, writer-inspectable breakdown of EVERYTHING the AI sees
 * before planning or writing a chapter, clearly split into:
 *   1) "已有内容" (world bible, factions/regions, numeric ledger, characters & items, hard facts, foreshadowing, previous story arc & tail)
 *   2) "接下来剧情" (book outline, volume outline, chapter beats/sketch, director directives)
 */
export function assembleTransparentContextPreview(
  input: AssembleContextPreviewInput,
): ContextPreviewResult {
  const pin = input.pinConfig ?? createDefaultContextPinConfig();
  const effectiveLedger = applyContextPinToWorldLedger(input.worldLedger, pin);

  const defaultFeatured = input.beats?.featuredCharacters?.length
    ? input.beats.featuredCharacters
    : input.characters
        .filter((c) => (c.activityState ?? "active") === "active")
        .sort((a, b) => {
          const rank = (r: CharacterState["role"]) =>
            r === "protagonist" ? 0 : r === "major" ? 1 : r === "antagonist" ? 2 : 3;
          const dr = rank(a.role) - rank(b.role);
          return dr !== 0 ? dr : b.lastAppearedChapter - a.lastAppearedChapter;
        })
        .slice(0, 8)
        .map((c) => c.id);

  const { characters: effectiveCharacters, featuredNamesOrIds } = applyContextPinToCharacters(
    input.characters,
    defaultFeatured,
    pin,
  );
  const effectiveFacts = applyContextPinToFacts(input.canonicalFacts, pin);

  const queryTexts = [
    ...featuredNamesOrIds,
    ...(input.beats ? [input.beats.title, input.beats.coreConflict ?? ""] : []),
    ...input.allChapterSummaries.slice(-2).map((s) => s.summary),
  ];
  const selectedFacts = selectRelevantCanonicalFacts({
    facts: effectiveFacts,
    queryTexts,
    maxTotal: 40,
  });
  const baseFs = selectRelevantForeshadowing({
    foreshadowing: input.foreshadowing,
    currentVolume: input.volumeNumber,
    queryTexts,
    maxItems: 18,
  });
  const effectiveFs = applyContextPinToForeshadowing(input.foreshadowing, baseFs, pin);
  const effectiveSummaries = selectSummariesWithPins(input.allChapterSummaries, pin, 6);
  const mergedDirectorText = mergeDirectorDirectivesWithPinNote(input.directorDirectivesText, pin);

  // --- EXISTING CONTENT SECTIONS ---
  const worldBibleText = input.worldBible.trim();
  const styleRefBlock = formatStyleReferenceForPrompt(input.styleReference);
  const styleGuideText = [
    input.styleGuide.trim(),
    ...(styleRefBlock ? ["", "【参考样章文风锚点】", styleRefBlock] : []),
  ]
    .filter(Boolean)
    .join("\n");

  const worldLedgerOnly: WorldLedger | null = effectiveLedger
    ? { ...effectiveLedger, resources: [] }
    : null;
  const worldLedgerText = formatWorldLedgerForPrompt(worldLedgerOnly);
  const numericLedgerText =
    pin.includeNumericLedger && effectiveLedger?.resources && effectiveLedger.resources.length > 0
      ? formatNumericLedgerForPrompt(
          effectiveLedger.resources,
          input.beats?.plannedLedgerDeltas,
          input.targetChapter,
        )
      : "";

  const charactersText = formatFeaturedCharacters(effectiveCharacters, featuredNamesOrIds);
  const factsText = selectedFacts
    .map(
      (f) => `- [${f.id}/${f.category}${f.pinned ? "/永驻" : ""}]（第${f.sourceChapter}章）：${f.fact}`,
    )
    .join("\n");
  const fsText = effectiveFs
    .map(
      (fs) =>
        `- [${fs.id}/${fs.status}]（第${fs.plantedChapter}章）：${fs.summary}｜线索：${fs.clues.join("；")}`,
    )
    .join("\n");

  const prevArcLines: string[] = [];
  prevArcLines.push(
    `当前时间线：第 ${input.timeline.currentDay} 天 · ${input.timeline.timeOfDay}（${input.timeline.seasonOrDate}）`,
  );
  if (input.sagaSummaries && input.sagaSummaries.length > 0) {
    prevArcLines.push("");
    prevArcLines.push("【历史大篇章大事纪】");
    for (const s of input.sagaSummaries) {
      prevArcLines.push(
        `- 第${s.sagaNumber}篇《${s.title}》（第${s.chapterRange[0]}-${s.chapterRange[1]}章）：${s.summary}`,
      );
    }
  }
  if (input.volumeSummaries.length > 0) {
    prevArcLines.push("");
    prevArcLines.push("【前卷滚动总结】");
    for (const vs of input.volumeSummaries.slice(-3)) {
      prevArcLines.push(
        `- 第${vs.volumeNumber}卷《${vs.title}》（${vs.chapterRange[0]}-${vs.chapterRange[1]}章）：${vs.summary}`,
      );
    }
  }
  if (effectiveSummaries.length > 0) {
    prevArcLines.push("");
    prevArcLines.push(
      `【前情章节摘要（近 ${pin.recentSummariesCount} 章${pin.pinnedHistoryChapters.length > 0 ? ` + 钉选 ${pin.pinnedHistoryChapters.length} 章` : ""}）】`,
    );
    for (const s of effectiveSummaries) {
      const pinnedTag = pin.pinnedHistoryChapters.includes(s.chapterNumber) ? "[钉选]" : "";
      const endState = s.endingState ? `｜章末现场：${s.endingState}` : "";
      prevArcLines.push(`- ${pinnedTag}第${s.chapterNumber}章《${s.title}》：${s.summary}${endState}`);
    }
  }
  const prevArcText = prevArcLines.join("\n");

  const prevTailText = input.previousChapterTail?.trim() ?? "";

  const existingSections: ContextPreviewSection[] = [
    makeSection({
      id: "world_ledger",
      group: "existing",
      title: "当前势力格局与地域版图",
      summary: `${effectiveLedger?.factions.length ?? 0} 个势力 · ${effectiveLedger?.regions.length ?? 0} 个地域`,
      content: worldLedgerText || "（当前暂无势力与地域记录）",
      enabled: pin.includeWorldLedger && Boolean(worldLedgerText),
      itemCount: (effectiveLedger?.factions.length ?? 0) + (effectiveLedger?.regions.length ?? 0),
    }),
    makeSection({
      id: "characters_and_items",
      group: "existing",
      title: "出场/钉选人物、随身物品与认知边界",
      summary: `${featuredNamesOrIds.length} 位核心/出场人物（已含随身道具与人际关系）`,
      content: charactersText || "（当前暂无人物档案）",
      enabled: Boolean(charactersText),
      itemCount: featuredNamesOrIds.length,
    }),
    makeSection({
      id: "numeric_ledger",
      group: "existing",
      title: "关键资源与数值状态",
      summary: `${effectiveLedger?.resources?.length ?? 0} 项结构化数值槽`,
      content: numericLedgerText || "（当前暂无数值资源槽）",
      enabled: pin.includeNumericLedger && Boolean(numericLedgerText),
      itemCount: effectiveLedger?.resources?.length ?? 0,
    }),
    makeSection({
      id: "canonical_facts",
      group: "existing",
      title: "不可变硬事实档案",
      summary: `${selectedFacts.length} 条生效硬事实`,
      content: factsText || "（暂无硬事实）",
      enabled: selectedFacts.length > 0,
      itemCount: selectedFacts.length,
    }),
    makeSection({
      id: "foreshadowing",
      group: "existing",
      title: "相关未回收伏笔",
      summary: `${effectiveFs.length} 条关联伏笔`,
      content: fsText || "（暂无未回收伏笔）",
      enabled: effectiveFs.length > 0,
      itemCount: effectiveFs.length,
    }),
    makeSection({
      id: "previous_story_arc",
      group: "existing",
      title: "时间线与前情脉络（卷总结 + 章节摘要）",
      summary: `${effectiveSummaries.length} 章前情摘要`,
      content: prevArcText,
      enabled: Boolean(prevArcText),
      itemCount: effectiveSummaries.length,
    }),
    makeSection({
      id: "previous_chapter_tail",
      group: "existing",
      title: "上一章结尾原文（硬承接锚点）",
      summary: prevTailText ? `约 ${prevTailText.length} 字` : "尚无上一章正文",
      content: prevTailText || "（首章或尚未生成上一章正文）",
      enabled: pin.includePreviousChapterTail && Boolean(prevTailText),
      itemCount: prevTailText ? 1 : 0,
    }),
    makeSection({
      id: "world_bible",
      group: "existing",
      title: "固定世界观设定（World Bible）",
      summary: `全局设定手册（前缀缓存共享）`,
      content: worldBibleText,
      enabled: pin.includeWorldBible && Boolean(worldBibleText),
      itemCount: 1,
    }),
    makeSection({
      id: "style_guide",
      group: "existing",
      title: "文风规范与样章锚点（Style Guide）",
      summary: styleRefBlock ? "文风规范 + 样章指纹" : "文风规范",
      content: styleGuideText,
      enabled: pin.includeStyleGuide && Boolean(styleGuideText),
      itemCount: styleRefBlock ? 2 : 1,
    }),
  ];

  // --- UPCOMING PLOT SECTIONS ---
  const bookOutlineLines = [
    `核心卖点：${input.bookOutline.premise}`,
    `核心主题：${input.bookOutline.theme}`,
    `主角弧线：${input.bookOutline.protagonistArc}`,
    `结局锚点：${input.bookOutline.endingAnchor}`,
    ...input.bookOutline.volumes.map(
      (v) =>
        `- 第${v.volumeNumber}卷《${v.title}》（${v.chapterRange[0]}-${v.chapterRange[1]}章）：${v.goal}`,
    ),
  ];
  const bookOutlineText = bookOutlineLines.join("\n");

  const volOutlineLines: string[] = [];
  if (input.volumeOutline) {
    volOutlineLines.push(
      `第${input.volumeOutline.volumeNumber}卷《${input.volumeOutline.title}》`,
      `核心矛盾：${input.volumeOutline.mainConflict}`,
    );
    const upcomingSketches = input.volumeOutline.chapterSketches.filter(
      (sk) => sk.chapterNumber >= input.targetChapter && sk.chapterNumber <= input.targetChapter + 4,
    );
    if (upcomingSketches.length > 0) {
      volOutlineLines.push("后续近章简纲：");
      for (const sk of upcomingSketches) {
        volOutlineLines.push(`- 第${sk.chapterNumber}章《${sk.workingTitle}》：${sk.summary}`);
      }
    }
  }
  const volOutlineText = volOutlineLines.join("\n");

  const beatsLines: string[] = [];
  if (input.beats) {
    beatsLines.push(`第${input.beats.chapterNumber}章《${input.beats.title}》`);
    if (input.beats.openingBridge) beatsLines.push(`承上衔接：${input.beats.openingBridge}`);
    if (input.beats.coreConflict) beatsLines.push(`核心矛盾：${input.beats.coreConflict}`);
    if (input.beats.protagonistGoal) beatsLines.push(`主角目标：${input.beats.protagonistGoal}`);
    if (input.beats.payoffPoint) beatsLines.push(`爽点兑现：${input.beats.payoffPoint}`);
    if (input.beats.chapterHook) beatsLines.push(`章末钩子：${input.beats.chapterHook}`);
    for (const b of input.beats.beats) {
      beatsLines.push(`${b.order}. [${b.sceneLocation}] ${b.characters.join("、")}：${b.action} → ${b.delta}`);
    }
  } else if (input.volumeOutline) {
    const sk = input.volumeOutline.chapterSketches.find(
      (s) => s.chapterNumber === input.targetChapter,
    );
    if (sk) {
      beatsLines.push(`（L3 细纲尚未生成，将基于卷纲第 ${sk.chapterNumber} 章简纲规划）`);
      beatsLines.push(`拟定章名：${sk.workingTitle}`);
      beatsLines.push(`简纲：${sk.summary}`);
    }
  }
  const beatsText = beatsLines.join("\n");

  const upcomingSections: ContextPreviewSection[] = [
    makeSection({
      id: "director_notes",
      group: "upcoming",
      title: "作家导演指令与置顶备注（最高优先级）",
      summary: mergedDirectorText ? "已激活" : "未填写",
      content: mergedDirectorText || "（当前无导演指令）",
      enabled: Boolean(mergedDirectorText),
      itemCount: mergedDirectorText ? 1 : 0,
    }),
    makeSection({
      id: "chapter_beats",
      group: "upcoming",
      title: input.beats
        ? `第 ${input.targetChapter} 章 L3 细纲节拍`
        : `第 ${input.targetChapter} 章待规划简纲`,
      summary: input.beats ? `${input.beats.beats.length} 个剧情节拍` : "待 Outliner 规划",
      content: beatsText || "（尚无细纲或卷纲简纲）",
      enabled: Boolean(beatsText),
      itemCount: input.beats ? input.beats.beats.length : beatsText ? 1 : 0,
    }),
    makeSection({
      id: "volume_outline",
      group: "upcoming",
      title: `当前分卷蓝图（第 ${input.volumeNumber} 卷）`,
      summary: input.volumeOutline ? `《${input.volumeOutline.title}》` : "未规划",
      content: volOutlineText || "（当前分卷大纲尚未生成）",
      enabled: Boolean(volOutlineText),
      itemCount: input.volumeOutline?.chapterSketches.length ?? 0,
    }),
    makeSection({
      id: "book_outline",
      group: "upcoming",
      title: "全书总纲与结局锚点（L1）",
      summary: `共 ${input.bookOutline.volumes.length} 卷`,
      content: bookOutlineText,
      enabled: Boolean(bookOutlineText),
      itemCount: input.bookOutline.volumes.length,
    }),
  ];

  const existingChars = existingSections.reduce((acc, s) => acc + s.charCount, 0);
  const upcomingChars = upcomingSections.reduce((acc, s) => acc + s.charCount, 0);
  const existingTokens = existingSections.reduce((acc, s) => acc + s.estimatedTokens, 0);
  const upcomingTokens = upcomingSections.reduce((acc, s) => acc + s.estimatedTokens, 0);
  const totalTokens = existingTokens + upcomingTokens;

  // Build realistic combined prompt preview matching what Writer/Outliner receives
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: "（此处按环节替换为 Outliner / Writer / Critic 职责指令）",
    worldBible: pin.includeWorldBible
      ? input.worldBible
      : "（作家已在上下文编排中关闭世界观全文注入）",
    styleGuide: pin.includeStyleGuide
      ? input.styleGuide
      : "（作家已在上下文编排中关闭文风手册全文注入）",
    styleReference: pin.includeStyleGuide ? input.styleReference : null,
    bookOutline: input.bookOutline,
    narrativeMode: input.narrativeMode,
  });

  const volumeMsg = input.volumeOutline
    ? buildVolumeContextMessage({
        volumeOutline: input.volumeOutline,
        volumeSummaries: input.volumeSummaries,
        sagaSummaries: input.sagaSummaries,
        focusChapterNumber: input.targetChapter,
        sketchWindowBefore: 1,
        sketchWindowAfter: 1,
      })
    : "";

  const dynamicMsg = formatDynamicChapterContext({
    chapterNumber: input.targetChapter,
    timeline: input.timeline,
    characters: effectiveCharacters,
    featuredNamesOrIds,
    relevantForeshadowing: effectiveFs,
    canonicalFacts: effectiveFacts,
    recentSummaries: effectiveSummaries,
    previousChapterTail: pin.includePreviousChapterTail ? input.previousChapterTail : undefined,
    beats: input.beats ?? undefined,
    worldLedger: effectiveLedger,
    directorDirectivesText: mergedDirectorText,
    audience: "writer",
  });

  const combinedPromptPreview = [staticPrefix, volumeMsg, dynamicMsg]
    .filter((block) => block.trim().length > 0)
    .join("\n\n────────────────────────────────────────\n\n");

  return {
    targetChapter: input.targetChapter,
    volumeNumber: input.volumeNumber,
    existingSections,
    upcomingSections,
    totals: {
      existingChars,
      upcomingChars,
      totalChars: existingChars + upcomingChars,
      existingTokens,
      upcomingTokens,
      totalTokens,
      existingRatio: totalTokens > 0 ? Math.round((existingTokens / totalTokens) * 100) : 0,
    },
    pinConfig: pin,
    combinedPromptPreview,
  };
}

export interface RoleContextBudgetReport {
  role: "outliner" | "writer" | "critic";
  softTokenCeiling: number;
  staticPrefixChars: number;
  volumeMsgChars: number;
  dynamicCtxChars: number;
  totalChars: number;
  estimatedTokens: number;
  withinSoftCeiling: boolean;
  warning?: string;
}

export interface MeasureRoleContextBudgetInput {
  chapterNumber: number;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger | null;
  timeline: TimelineState;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  beats?: ChapterBeats | null;
  draftChars?: number;
  narrativeMode?: NarrativeMode;
}

/**
 * Read-only observability helper measuring the exact writing-first context size & soft budget
 * compliance for Outliner, Writer, and Critic without mutating or truncating prose lifeblood.
 */
export function measureRoleContextBudget(
  input: MeasureRoleContextBudgetInput,
): Record<"outliner" | "writer" | "critic", RoleContextBudgetReport> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: "x".repeat(900),
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    styleReference: input.styleReference,
    bookOutline: input.bookOutline,
    narrativeMode: input.narrativeMode,
    audience: "writer",
    currentVolumeNumber: input.volumeOutline.volumeNumber,
  });

  const sketch = input.volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === input.chapterNumber,
  );
  const focusText = `${sketch?.workingTitle ?? ""} ${sketch?.summary ?? ""} ${input.previousChapterTail ?? ""}`;
  const outlinerCast = input.characters.slice(0, 12);
  const primaryRefs = outlinerCast
    .filter(
      (c) =>
        c.role === "protagonist" ||
        (c.name.length >= 2 && focusText.includes(c.name)) ||
        c.aliases.some((a) => a.length >= 2 && focusText.includes(a)),
    )
    .map((c) => c.id);
  const featured = input.beats?.featuredCharacters?.length
    ? input.beats.featuredCharacters
    : primaryRefs.length > 0
      ? primaryRefs
      : outlinerCast.slice(0, 5).map((c) => c.id);

  const volOutliner = buildVolumeContextMessage({
    volumeOutline: input.volumeOutline,
    volumeSummaries: input.volumeSummaries,
    sagaSummaries: input.sagaSummaries,
    focusChapterNumber: input.chapterNumber,
    sketchWindowBefore: 1,
    sketchWindowAfter: 3,
    keepAllMilestones: true,
  });
  const dynOutliner = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: outlinerCast.map((c) => c.id),
    primaryCharacterRefs: primaryRefs,
    relevantForeshadowing: input.foreshadowing.slice(0, 16),
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries.slice(-6),
    previousChapterTail: input.previousChapterTail,
    worldLedger: input.worldLedger,
    audience: "outliner",
  });

  const volWriter = buildVolumeContextMessage({
    volumeOutline: input.volumeOutline,
    volumeSummaries: input.volumeSummaries,
    sagaSummaries: input.sagaSummaries,
    focusChapterNumber: input.chapterNumber,
    sketchWindowBefore: 1,
    sketchWindowAfter: 1,
  });
  const dynWriter = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: featured,
    relevantForeshadowing: input.foreshadowing.slice(0, 10),
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries.slice(-5),
    previousChapterTail: input.previousChapterTail,
    beats: input.beats ?? undefined,
    worldLedger: input.worldLedger,
    audience: "writer",
  });

  const dynCritic = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: featured,
    relevantForeshadowing: input.foreshadowing.slice(0, 14),
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries.slice(-5),
    previousChapterTail: input.previousChapterTail,
    beats: input.beats ?? undefined,
    worldLedger: input.worldLedger,
    audience: "critic",
  });

  const buildReport = (
    role: "outliner" | "writer" | "critic",
    softTokenCeiling: number,
    volStr: string,
    dynStr: string,
    extraChars = 0,
  ): RoleContextBudgetReport => {
    const totalChars = staticPrefix.length + volStr.length + dynStr.length + extraChars;
    const estimatedTokens =
      estimateTokens(staticPrefix) +
      estimateTokens(volStr) +
      estimateTokens(dynStr) +
      Math.ceil(extraChars * 0.75);
    const withinSoftCeiling = estimatedTokens <= softTokenCeiling;
    return {
      role,
      softTokenCeiling,
      staticPrefixChars: staticPrefix.length,
      volumeMsgChars: volStr.length,
      dynamicCtxChars: dynStr.length + extraChars,
      totalChars,
      estimatedTokens,
      withinSoftCeiling,
      ...(!withinSoftCeiling
        ? {
            warning: `${role} 估算上下文约 ${estimatedTokens} tokens，超过推荐写作舒适上限 ${softTokenCeiling} tokens`,
          }
        : {}),
    };
  };

  return {
    outliner: buildReport("outliner", 12_000, volOutliner, dynOutliner),
    writer: buildReport("writer", 10_000, volWriter, dynWriter),
    critic: buildReport("critic", 14_000, volWriter, dynCritic, input.draftChars ?? 2800),
  };
}
