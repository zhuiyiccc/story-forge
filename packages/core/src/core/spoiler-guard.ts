import type {
  BookOutline,
  CanonicalFact,
  ChapterBeats,
  ChapterSummary,
  VolumeOutline,
} from "../schemas/index.js";

export type StaticPrefixAudience =
  | "architect"
  | "outliner"
  | "writer"
  | "critic"
  | "co_writer";

export interface LockedSpoilerTerm {
  term: string;
  unlockChapter: number;
  source: string;
}

export interface SpoilerLeakHit {
  term: string;
  unlockChapter: number;
  source: string;
  location: string;
}

const LATE_REVEAL_SENTENCE_MARKER =
  /(?:中后期才会|后期才会|终局才会|大结局才会|全书终局|最终真相是|真正的大结局|终极真相是|【剧透隔离】|【中后期真相】|【终局底牌】)/;

const EXPLICIT_UNLOCK_BLOCK_REGEX =
  /<!--\s*unlock:(vol|ch)=(\d+)\s*-->[\s\S]*?<!--\s*\/unlock\s*-->/gi;

const QUOTED_PHRASE_REGEX = /[“「『]([^”」』\n]{2,36})[”」』]/g;

// Linguistic filters that reject everyday conversational quotes, generic location nouns,
// action clauses, and numeric counts so only genuine proper lore/secret terms are locked.
const GENERIC_COLLOQUIAL_TERM_REGEX =
  /^(?:不知道|没错了|变天了|死得其所|另一个世界|筛选数据|(?:[一二两三四五六七八九十百千万]+)(?:次|回|个|人|天|年|步|句|声|眼)[\u4e00-\u9fff]*|(?:去|往|向|从|在|到|把|被|让|给|替|跟|和|同|朝)[\u4e00-\u9fff]{1,9}|(?:里面|外面|上面|下面|前面|后面|这里|那里|放在|留在)[\u4e00-\u9fff]{1,8}|[\u4e00-\u9fff]{1,4}(?:喝茶|喝酒|吃饭|打猎|睡觉|干活|看病|算账|歇脚)|野生[\u4e00-\u9fff]{1,4}|[\u4e00-\u9fff]{1,3}(?:室|房|间|厅|铺|店|馆|院|屋))$/;

function isDistinctiveLoreTerm(raw: string): boolean {
  const s = raw.trim();
  // Two-character quotes are mostly scare quotes around everyday words (“处理”), and locking one
  // hard-blocks every chapter that uses the word.
  if (!/^[\u4e00-\u9fff]{3,10}$/.test(s)) return false;
  // Everyday negated verb phrases such as “门不开”
  if (/^[\u4e00-\u9fff][不没][\u4e00-\u9fff]$/.test(s)) return false;
  // Filter everyday conversational / verb-heavy fragments that are not proper lore terms
  if (/[的了呢吗吧啊嘛呀我你他她它这那怎啥谁哪]/.test(s)) return false;
  if (
    /^(?:如果|但是|可是|因为|所以|然后|不过|其实|已经|正在|不能|不会|没有|不要|必须|只能|可以|可能|肯定|应该|离开|回来|回去|出来|进去)/.test(
      s,
    )
  ) {
    return false;
  }
  if (GENERIC_COLLOQUIAL_TERM_REGEX.test(s)) return false;
  return true;
}

function extractQuotedLoreTerms(text: string): string[] {
  const results: string[] = [];
  QUOTED_PHRASE_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = QUOTED_PHRASE_REGEX.exec(text)) !== null) {
    const inner = (m[1] ?? "").trim();
    if (!inner) continue;
    const segments = inner
      .split(/[，。；、！？,.!?;:\s]+/)
      .map((seg) => seg.trim())
      .filter(Boolean);
    for (const seg of segments) {
      if (isDistinctiveLoreTerm(seg)) {
        results.push(seg);
      }
    }
  }
  return results;
}

/**
 * Deterministically strips late-game / end-of-book reveal blocks from the World Bible
 * so Writer / Critic / early-volume Outliner physically cannot see unrevealed end-game twists.
 * Strictly depends only on volume number + audience (never chapter number) so DeepSeek
 * disk prefix caching stays intact across every chapter within a volume.
 */
export function stripLateRevealWorldBibleBlocks(
  worldBible: string,
  options: {
    currentVolumeNumber?: number;
    totalVolumes?: number;
    audience?: StaticPrefixAudience;
  },
): string {
  const audience = options.audience ?? "architect";
  if (audience === "architect") {
    return worldBible.trim();
  }

  const currentVol = Math.max(1, options.currentVolumeNumber ?? 1);
  const totalVols = Math.max(currentVol, options.totalVolumes ?? 1);
  const isChapterScopedRole =
    audience === "outliner" ||
    audience === "writer" ||
    audience === "critic" ||
    audience === "co_writer";
  const isBeforeFinalVolume = totalVols > 1 && currentVol < totalVols;

  // 1. Honor explicit <!-- unlock:vol=N --> or <!-- unlock:ch=N --> blocks
  // Keep chapter-scoped roles (outliner/writer/critic/co_writer) identical in EVERY volume for prefix cache sharing.
  let sanitized = worldBible.replace(
    EXPLICIT_UNLOCK_BLOCK_REGEX,
    (full, kind: string, numRaw: string) => {
      const unlockNum = Number.parseInt(numRaw, 10);
      if (!Number.isFinite(unlockNum)) return full;
      if (kind.toLowerCase() === "vol") {
        return currentVol >= unlockNum ? full : "";
      }
      if (isChapterScopedRole || isBeforeFinalVolume) {
        return "";
      }
      return full;
    },
  );

  // 2. Strip explicit "中后期才会...揭示 / 终局真相" disclosures from chapter-scoped static prefixes
  if (isChapterScopedRole || isBeforeFinalVolume) {
    const paragraphs = sanitized.split(/\n{2,}/);
    const cleanedParagraphs: string[] = [];
    for (const rawPara of paragraphs) {
      const para = rawPara.trim();
      if (!para) continue;
      const markerMatch = para.match(LATE_REVEAL_SENTENCE_MARKER);
      if (!markerMatch || markerMatch.index === undefined) {
        cleanedParagraphs.push(para);
        continue;
      }
      // Keep any surface-level lore sentences before the late-reveal disclosure sentence
      const beforeMarker = para.slice(0, markerMatch.index);
      const lastBoundary = Math.max(
        beforeMarker.lastIndexOf("。"),
        beforeMarker.lastIndexOf("！"),
        beforeMarker.lastIndexOf("？"),
        beforeMarker.lastIndexOf("\n"),
      );
      const safePrefix = lastBoundary >= 0 ? beforeMarker.slice(0, lastBoundary + 1).trim() : "";
      if (safePrefix) {
        cleanedParagraphs.push(safePrefix);
      }
    }
    sanitized = cleanedParagraphs.join("\n\n");
  }

  return sanitized.trim();
}

/**
 * Extracts concrete future-chapter reveal terms (e.g. "九印归墟", "万死归一", "铁之牢", "灭世者")
 * that have NOT yet been unlocked by current/past sketches, committed facts, or recent summaries.
 * Used as a deterministic hard code gate in Outliner & pre-check in Critic.
 */
export function extractLockedFutureSpoilerTerms(input: {
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  chapterNumber: number;
  canonicalFacts?: CanonicalFact[];
  recentSummaries?: ChapterSummary[];
  directorDirectivesText?: string;
}): LockedSpoilerTerm[] {
  const { bookOutline, volumeOutline, chapterNumber } = input;
  const volMeta = bookOutline.volumes.find(
    (v) => v.volumeNumber === volumeOutline.volumeNumber,
  );
  const volStart = volMeta?.chapterRange[0] ?? 1;
  const volEnd =
    volMeta?.chapterRange[1] ??
    Math.max(
      chapterNumber,
      ...volumeOutline.chapterSketches.map((sk) => sk.chapterNumber),
    );

  // Build corpus of everything already legitimately unlocked at or before chapterNumber (+1 bridge)
  const unlockedParts: string[] = [];
  for (const sk of volumeOutline.chapterSketches) {
    if (sk.chapterNumber <= chapterNumber + 1) {
      unlockedParts.push(sk.workingTitle, sk.summary);
    }
  }
  for (const m of volumeOutline.milestones ?? []) {
    if (m.targetChapter <= chapterNumber + 1) {
      unlockedParts.push(m.event, ...(m.mustResolveForeshadowing ?? []));
    }
  }
  for (const fact of input.canonicalFacts ?? []) {
    if (fact.status === "active") {
      unlockedParts.push(fact.fact, ...(fact.entities ?? []));
    }
  }
  for (const s of input.recentSummaries ?? []) {
    unlockedParts.push(s.title, s.summary, ...(s.keyEvents ?? []), ...(s.unresolvedThreads ?? []));
  }
  if (input.directorDirectivesText) {
    unlockedParts.push(input.directorDirectivesText);
  }
  const unlockedCorpus = unlockedParts.join("\n");

  const lockedMap = new Map<string, LockedSpoilerTerm>();
  const register = (term: string, unlockChapter: number, source: string) => {
    if (!isDistinctiveLoreTerm(term)) return;
    if (unlockedCorpus.includes(term)) return;
    const existing = lockedMap.get(term);
    if (!existing || unlockChapter < existing.unlockChapter) {
      lockedMap.set(term, { term, unlockChapter, source });
    }
  };

  // 1. Future sketches within current volume (> chapterNumber + 2)
  for (const sk of volumeOutline.chapterSketches) {
    if (sk.chapterNumber <= chapterNumber + 2) continue;
    const quoted = extractQuotedLoreTerms(sk.summary);
    for (const q of quoted) {
      register(q, sk.chapterNumber, `第${sk.chapterNumber}章《${sk.workingTitle}》`);
    }
    // If a future workingTitle is itself a distinctive 4-char lore inscription echoed in summary
    if (
      isDistinctiveLoreTerm(sk.workingTitle) &&
      sk.workingTitle.length >= 4 &&
      sk.summary.includes(sk.workingTitle)
    ) {
      register(
        sk.workingTitle,
        sk.chapterNumber,
        `第${sk.chapterNumber}章标题《${sk.workingTitle}》`,
      );
    }
  }

  // 2. Future milestones within current volume (> chapterNumber + 1)
  for (const m of volumeOutline.milestones ?? []) {
    if (m.targetChapter <= chapterNumber + 1) continue;
    for (const q of extractQuotedLoreTerms(m.event)) {
      register(q, m.targetChapter, `第${m.targetChapter}章里程碑`);
    }
  }

  // 3. Current volume turning point / climax quoted reveals (locked while still in early volume)
  const turningUnlockChapter = Math.max(volStart + 3, volEnd - 7);
  if (volMeta && chapterNumber < turningUnlockChapter) {
    for (const q of extractQuotedLoreTerms(`${volMeta.climax} ${volMeta.keyTurningPoint}`)) {
      register(q, turningUnlockChapter, `第${volMeta.volumeNumber}卷后期转折`);
    }
  }

  // 4. Future volumes & ending anchor quoted reveals
  for (const v of bookOutline.volumes) {
    if (v.volumeNumber <= volumeOutline.volumeNumber) continue;
    const futureText = `${v.goal} ${v.climax} ${v.keyTurningPoint}`;
    for (const q of extractQuotedLoreTerms(futureText)) {
      register(q, v.chapterRange[0], `第${v.volumeNumber}卷《${v.title}》`);
    }
  }
  const finalVolEnd =
    bookOutline.volumes[bookOutline.volumes.length - 1]?.chapterRange[1] ?? volEnd + 25;
  if (chapterNumber < finalVolEnd - 5) {
    for (const q of extractQuotedLoreTerms(bookOutline.endingAnchor)) {
      register(q, finalVolEnd, "全书终局锚点");
    }
  }

  return Array.from(lockedMap.values()).sort((a, b) => a.unlockChapter - b.unlockChapter);
}

/**
 * Deterministic check verifying that planned ChapterBeats do not leak any locked
 * future-chapter reveal terms (deliberately ignoring `secretsDoNotRevealYet`).
 */
export function detectPrematureSpoilerLeak(
  beats: Pick<
    ChapterBeats,
    "title" | "coreConflict" | "payoffPoint" | "chapterHook" | "beats" | "foreshadowingToPlant"
  >,
  lockedTerms: LockedSpoilerTerm[],
): SpoilerLeakHit | null {
  if (lockedTerms.length === 0) return null;

  const inspectFields: Array<{ location: string; text: string }> = [
    { location: "title", text: beats.title ?? "" },
    { location: "coreConflict", text: beats.coreConflict ?? "" },
    { location: "payoffPoint", text: beats.payoffPoint ?? "" },
    { location: "chapterHook", text: beats.chapterHook ?? "" },
    { location: "foreshadowingToPlant", text: (beats.foreshadowingToPlant ?? []).join("；") },
    ...beats.beats.map((b, idx) => ({
      location: `beats[${idx}]`,
      text: `${b.action} ${b.obstacle ?? ""} ${b.turn ?? ""} ${b.delta}`,
    })),
  ];

  for (const locked of lockedTerms) {
    for (const field of inspectFields) {
      if (field.text.includes(locked.term)) {
        return {
          ...locked,
          location: field.location,
        };
      }
    }
  }
  return null;
}

/**
 * Deterministic 0-token check verifying that a drafted chapter body does not leak
 * any locked future-chapter reveal terms.
 */
export function detectDraftSpoilerLeaks(
  body: string,
  lockedTerms: LockedSpoilerTerm[],
): LockedSpoilerTerm[] {
  if (!body.trim() || lockedTerms.length === 0) return [];
  return lockedTerms.filter((item) => body.includes(item.term));
}
