import type {
  CanonicalFact,
  CharacterActivityState,
  CharacterState,
  ForeshadowingItem,
} from "../schemas/index.js";

function extractSearchTokens(texts: string[]): string[] {
  const tokenSet = new Set<string>();
  for (const raw of texts) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    // Split on punctuation & whitespace to get clean words/names/segments
    const segments = cleaned
      .split(/[\s,，。！？、；：（）()\[\]【】「」『』《》·•・\-—/|+]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const seg of segments) {
      if (seg.length <= 4) {
        tokenSet.add(seg.toLowerCase());
      } else {
        if (seg.length <= 12) {
          tokenSet.add(seg.toLowerCase());
        }
        // Extract overlapping CJK/word bigrams & trigrams so unpunctuated Chinese sentences match accurately
        for (let i = 0; i <= Math.min(seg.length - 2, 36); i++) {
          tokenSet.add(seg.slice(i, i + 2).toLowerCase());
          if (i + 3 <= seg.length) {
            tokenSet.add(seg.slice(i, i + 3).toLowerCase());
          }
        }
      }
    }
  }
  return Array.from(tokenSet);
}

function scoreTextOverlap(corpus: string, tokens: string[]): number {
  if (!corpus || tokens.length === 0) return 0;
  const lower = corpus.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (lower.includes(tok)) {
      score += tok.length >= 3 ? 3 : 1.5;
    }
  }
  return score;
}

export function resolveCharacterActivityState(
  character: CharacterState,
  currentChapter: number,
  dormancyWindowChapters = 40,
): CharacterActivityState {
  if (character.role === "protagonist") return "active";
  if (character.status === "dead") return "retired";
  if (character.antagonistLifecycle === "retired") return "retired";
  if (character.activityState === "retired") return "retired";
  if (currentChapter <= dormancyWindowChapters) return "active";
  const gap = currentChapter - character.lastAppearedChapter;
  if (gap > dormancyWindowChapters) return "dormant";
  return "active";
}

export function refreshCharactersActivityStates(
  characters: CharacterState[],
  currentChapter: number,
  dormancyWindowChapters = 40,
  reactivatedIdsOrNames: string[] = [],
): CharacterState[] {
  const reactivated = new Set(reactivatedIdsOrNames.map((s) => s.trim()).filter(Boolean));
  return characters.map((c) => {
    const isReactivated =
      reactivated.has(c.id) ||
      reactivated.has(c.name) ||
      c.aliases.some((a) => reactivated.has(a));
    if (
      isReactivated &&
      c.status !== "dead" &&
      c.antagonistLifecycle !== "retired"
    ) {
      return { ...c, activityState: "active" as const };
    }
    const nextState = resolveCharacterActivityState(c, currentChapter, dormancyWindowChapters);
    if (c.activityState === nextState) return c;
    return { ...c, activityState: nextState };
  });
}

export interface SelectCharactersInput {
  characters: CharacterState[];
  currentChapter: number;
  featuredNamesOrIds?: string[];
  queryTexts?: string[];
  dormancyWindowChapters?: number;
  maxDetailed?: number;
}

export function selectActiveCharactersForContext(input: SelectCharactersInput): {
  detailed: CharacterState[];
  dormantIndex: CharacterState[];
} {
  const maxDetailed = input.maxDetailed ?? 20;
  const dormancyWindow = input.dormancyWindowChapters ?? 40;
  const featuredSet = new Set((input.featuredNamesOrIds ?? []).map((s) => s.trim()));
  const rawQueryJoined = (input.queryTexts ?? []).join(" ").toLowerCase();
  const queryTokens = extractSearchTokens(input.queryTexts ?? []);

  const isFeatured = (c: CharacterState) =>
    featuredSet.has(c.id) ||
    featuredSet.has(c.name) ||
    c.aliases.some((a) => featuredSet.has(a));

  const roleWeight: Record<CharacterState["role"], number> = {
    protagonist: 1000,
    major: 160,
    antagonist: 150,
    supporting: 80,
    minor: 20,
  };

  const scored = input.characters.map((c) => {
    const activity = resolveCharacterActivityState(c, input.currentChapter, dormancyWindow);
    let score = roleWeight[c.role] ?? 10;
    if (isFeatured(c)) score += 2000;
    // Direct name/alias mention in current chapter sketch or context wakes up dormant characters immediately!
    if (
      rawQueryJoined &&
      ((c.name.length >= 2 && rawQueryJoined.includes(c.name.toLowerCase())) ||
        c.aliases.some((a) => a.length >= 2 && rawQueryJoined.includes(a.toLowerCase())))
    ) {
      score += 1500;
    }
    if (activity === "active") score += 120;
    if (activity === "dormant") score -= 80;
    if (activity === "retired") score -= 300;
    // Recency bonus (0..100)
    const gap = Math.max(0, input.currentChapter - c.lastAppearedChapter);
    score += Math.max(0, 100 - gap * 2);
    // Query relevance bonus (for faction/location/partial match)
    if (queryTokens.length > 0) {
      const charCorpus = [c.name, ...c.aliases, c.faction ?? "", c.location].join(" ");
      score += scoreTextOverlap(charCorpus, queryTokens) * 40;
    }
    return { char: c, activity, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const detailed = scored.slice(0, maxDetailed).map((x) => x.char);
  const detailedIds = new Set(detailed.map((c) => c.id));
  const dormantIndex = scored
    .filter((x) => !detailedIds.has(x.char.id))
    .slice(0, 60)
    .map((x) => x.char);

  return { detailed, dormantIndex };
}

export interface SelectCanonicalFactsInput {
  facts: CanonicalFact[];
  queryTexts?: string[];
  /** Exact entity names/aliases/locations/factions active in this chapter for high-precision recall. */
  entityRefs?: string[];
  maxPinned?: number;
  maxMatched?: number;
  maxRecent?: number;
  maxTotal?: number;
}

function normalizeEntityRefs(refs?: string[]): string[] {
  if (!refs || refs.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of refs) {
    const clean = raw.trim().toLowerCase();
    if (clean.length >= 2 && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function scoreExactEntityMatch(
  corpus: string,
  explicitEntities: string[] | undefined,
  entityRefs: string[],
): number {
  if (entityRefs.length === 0) return 0;
  const lowerCorpus = corpus.toLowerCase();
  const explicitSet = new Set(
    (explicitEntities ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean),
  );
  let score = 0;
  for (const ref of entityRefs) {
    if (explicitSet.has(ref)) {
      score += 16;
    } else if (lowerCorpus.includes(ref)) {
      score += 10;
    }
  }
  return score;
}

/**
 * Selects O(1)-bounded canonical facts for ultra-long serials (500-1000+ chapters):
 * 1. Pinned ironclad world/identity facts are ALWAYS retained (never evicted by recency).
 * 2. Relevance-matched non-pinned facts are dynamically recalled by character/location/keyword overlap.
 * 3. Most recent non-pinned facts ensure immediate short-range consistency.
 */
export function selectRelevantCanonicalFacts(
  input: SelectCanonicalFactsInput,
): CanonicalFact[] {
  const active = input.facts.filter((f) => f.status === "active");
  if (active.length === 0) return [];

  const maxPinned = input.maxPinned ?? 25;
  const maxMatched = input.maxMatched ?? 15;
  const maxRecent = input.maxRecent ?? 12;
  const maxTotal = input.maxTotal ?? 40;

  if (active.length <= maxTotal) {
    return active;
  }

  const chosen = new Map<string, CanonicalFact>();

  // 1. Pinned ironclad facts (oldest foundational first).
  // Cap pinned share to at most ~60% of `maxTotal` (unless `maxPinned` was explicitly passed smaller)
  // so tight role budgets (like Writer `maxTotal: 16`) always reserve room for chapter-matched & recent facts.
  const effectiveMaxPinned =
    input.maxPinned !== undefined
      ? Math.min(maxPinned, maxTotal)
      : Math.min(maxPinned, Math.max(1, Math.floor(maxTotal * 0.6)));
  const pinnedFacts = active
    .filter((f) => f.pinned === true)
    .sort((a, b) => a.sourceChapter - b.sourceChapter)
    .slice(0, effectiveMaxPinned);
  for (const f of pinnedFacts) {
    chosen.set(f.id, f);
  }

  // 2. Relevance-matched non-pinned facts (exact entity matches strongly prioritized over fuzzy bigrams)
  const tokens = extractSearchTokens(input.queryTexts ?? []);
  const entityRefs = normalizeEntityRefs(input.entityRefs);
  if (tokens.length > 0 || entityRefs.length > 0) {
    const scored = active
      .filter((f) => !chosen.has(f.id))
      .map((f) => {
        const corpus = `${f.fact} ${(f.entities ?? []).join(" ")}`;
        const entityBoost = scoreExactEntityMatch(corpus, f.entities, entityRefs);
        const tokenScore = scoreTextOverlap(corpus, tokens);
        const bonus = f.category === "rule" || f.category === "identity" ? 1 : 0;
        return { fact: f, score: entityBoost + tokenScore + bonus };
      })
      .filter((x) => x.score > 1)
      .sort((a, b) => b.score - a.score || b.fact.sourceChapter - a.fact.sourceChapter)
      .slice(0, maxMatched);

    for (const item of scored) {
      if (chosen.size >= maxTotal) break;
      chosen.set(item.fact.id, item.fact);
    }
  }

  // 3. Most recent non-pinned facts
  const recent = active
    .filter((f) => !chosen.has(f.id))
    .slice(-maxRecent);
  for (const f of recent) {
    if (chosen.size >= maxTotal) break;
    chosen.set(f.id, f);
  }

  return Array.from(chosen.values()).sort((a, b) => {
    const aPin = a.pinned ? 0 : 1;
    const bPin = b.pinned ? 0 : 1;
    if (aPin !== bPin) return aPin - bPin;
    return a.sourceChapter - b.sourceChapter;
  });
}

export interface SelectForeshadowingInput {
  foreshadowing: ForeshadowingItem[];
  currentVolume: number;
  queryTexts?: string[];
  /** Exact entity names/aliases/locations active in this chapter to pull back relevant long-range debts. */
  entityRefs?: string[];
  maxItems?: number;
}

/**
 * Selects prioritized open/hinted foreshadowing items without blowing up prompt budget at 500-1000 chapters.
 */
export function selectRelevantForeshadowing(
  input: SelectForeshadowingInput,
): ForeshadowingItem[] {
  const maxItems = input.maxItems ?? 18;
  const open = input.foreshadowing.filter(
    (f) => f.status === "open" || f.status === "hinted",
  );
  if (open.length <= maxItems) return open;

  const tokens = extractSearchTokens(input.queryTexts ?? []);
  const entityRefs = normalizeEntityRefs(input.entityRefs);
  const scored = open.map((f) => {
    let score = 0;
    if (f.targetResolveVolume !== undefined) {
      if (f.targetResolveVolume < input.currentVolume) score += 120; // overdue!
      else if (f.targetResolveVolume === input.currentVolume) score += 100; // due this volume!
      else if (f.targetResolveVolume === input.currentVolume + 1) score += 30;
    }
    if (f.status === "hinted") score += 20;
    const corpus = `${f.summary} ${f.clues.join(" ")}`;
    score += scoreExactEntityMatch(corpus, undefined, entityRefs) * 4;
    score += scoreTextOverlap(corpus, tokens) * 15;
    // Mild recency tie-breaker
    score += Math.min(25, f.plantedChapter * 0.05);
    return { item: f, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxItems).map((x) => x.item);
}
