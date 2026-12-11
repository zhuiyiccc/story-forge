import { FUNCTION_CHAR_SET } from "./default-cliches.js";
import { escapeRegex, splitNarrationAndDialogue, splitParagraphs } from "./text-utils.js";

function isFunctionDominated(phrase: string): boolean {
  let fnCount = 0;
  for (const ch of phrase) {
    if (FUNCTION_CHAR_SET.has(ch)) fnCount += 1;
  }
  return fnCount / phrase.length > 0.6;
}

function compileWhitelistPattern(whitelist: string[]): RegExp | null {
  const valid = Array.from(
    new Set(whitelist.map((e) => e.trim()).filter((e) => e.length >= 2)),
  ).sort((a, b) => b.length - a.length);
  if (valid.length === 0) return null;
  return new RegExp(valid.map(escapeRegex).join("|"), "g");
}

function maskWhitelistedEntities(text: string, pattern: RegExp | null): string {
  if (!pattern) return text;
  // Replace entity mentions with a boundary delimiter so partial name tails (e.g., "陈砚把手机" -> "砚把手机")
  // can never be sliced into false N-grams.
  return text.replace(pattern, "｜");
}

export function extractNarrationNgrams(
  chapterBody: string,
  whitelist: string[],
  minLen = 4,
  maxLen = 8,
  precompiledPattern?: RegExp | null,
): Map<string, number> {
  const counts = new Map<string, number>();
  const paragraphs = splitParagraphs(chapterBody);
  const pattern =
    precompiledPattern !== undefined ? precompiledPattern : compileWhitelistPattern(whitelist);

  for (const para of paragraphs) {
    const { narrationParts } = splitNarrationAndDialogue(para);
    for (const part of narrationParts) {
      const masked = maskWhitelistedEntities(part, pattern);
      // Break on Chinese/ASCII punctuation and entity boundaries so n-grams never cross clause or entity boundaries
      const clauses = masked.split(/[｜|，。！？、；：,.!?;:（）()——\s]+/).filter(Boolean);
      for (const clause of clauses) {
        const clean = clause.replace(/[^\u4e00-\u9fff]/g, "");
        if (clean.length < minLen) continue;
        const limit = Math.min(maxLen, clean.length);
        for (let len = minLen; len <= limit; len++) {
          for (let i = 0; i <= clean.length - len; i++) {
            const gram = clean.slice(i, i + len);
            if (isFunctionDominated(gram)) continue;
            counts.set(gram, (counts.get(gram) ?? 0) + 1);
          }
        }
      }
    }
  }

  return counts;
}

export function dedupeSuperstrings(
  candidates: Array<{ phrase: string; score: number; count: number }>,
): Array<{ phrase: string; score: number; count: number }> {
  // Prefer longer phrases when counts are similar; drop substrings covered by a longer kept phrase
  const sorted = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.phrase.length - a.phrase.length;
  });

  const kept: Array<{ phrase: string; score: number; count: number }> = [];
  for (const cand of sorted) {
    const redundant = kept.some(
      (k) =>
        (k.phrase.includes(cand.phrase) && k.count >= cand.count * 0.6) ||
        (cand.phrase.includes(k.phrase) && cand.count <= k.count),
    );
    if (!redundant) {
      // If a newly kept longer phrase subsumes an already kept shorter phrase with similar count, replace it
      for (let i = kept.length - 1; i >= 0; i--) {
        const existing = kept[i];
        if (existing && cand.phrase.includes(existing.phrase) && cand.count >= existing.count * 0.7) {
          kept.splice(i, 1);
        }
      }
      kept.push(cand);
    }
  }
  return kept;
}

/**
 * Extracts high-frequency narration phrases across the last N chapters
 * to inject as a dynamic rolling banlist for the next chapter.
 * Strictly ignores quoted dialogue (preserving character catchphrases) and whitelisted entities.
 */
export function buildDynamicRollingBanlist(
  recentChapterBodies: string[],
  whitelistEntities: string[],
  topK = 18,
  staticKnownCliches: readonly string[] = [],
): string[] {
  if (recentChapterBodies.length === 0 || topK <= 0) return [];

  const staticSet = new Set(staticKnownCliches);
  const chapterFreq = new Map<string, number>();
  const totalFreq = new Map<string, number>();
  const pattern = compileWhitelistPattern(whitelistEntities);

  for (const body of recentChapterBodies) {
    const perChapter = extractNarrationNgrams(body, whitelistEntities, 4, 8, pattern);
    for (const [gram, count] of perChapter.entries()) {
      if (staticSet.has(gram)) continue;
      chapterFreq.set(gram, (chapterFreq.get(gram) ?? 0) + 1);
      totalFreq.set(gram, (totalFreq.get(gram) ?? 0) + count);
    }
  }

  const candidates: Array<{ phrase: string; score: number; count: number }> = [];
  for (const [phrase, total] of totalFreq.entries()) {
    const chaptersHit = chapterFreq.get(phrase) ?? 0;
    // Trigger if repeated across >= 2 chapters (with total >= 3) OR heavily repeated (>= 4) in a single recent chapter
    if ((chaptersHit >= 2 && total >= 3) || total >= 4) {
      const score = chaptersHit * 3 + total + phrase.length * 0.35;
      candidates.push({ phrase, score, count: total });
    }
  }

  return dedupeSuperstrings(candidates)
    .slice(0, topK)
    .map((c) => c.phrase);
}
