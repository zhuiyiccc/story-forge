import type { BookOutline, CharacterState, ForeshadowingItem } from "../schemas/index.js";

export interface SplitChannels {
  narrationParts: string[];
  dialogueParts: string[];
  narrationText: string;
  dialogueText: string;
}

const DIALOGUE_REGEX = /(?:“([^”\n]+)”|「([^」\n]+)」|『([^』\n]+)』|"([^"\n]+)")/g;

export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.startsWith("# "));
}

export function splitNarrationAndDialogue(paragraph: string): SplitChannels {
  const narrationParts: string[] = [];
  const dialogueParts: string[] = [];

  let lastIndex = 0;
  for (const match of paragraph.matchAll(DIALOGUE_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      const narr = paragraph.slice(lastIndex, idx).trim();
      if (narr) narrationParts.push(narr);
    }
    const inner = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (inner) dialogueParts.push(inner);
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < paragraph.length) {
    const tail = paragraph.slice(lastIndex).trim();
    if (tail) narrationParts.push(tail);
  }

  return {
    narrationParts,
    dialogueParts,
    narrationText: narrationParts.join(" "),
    dialogueText: dialogueParts.join(" "),
  };
}

export function countChineseWords(text: string): number {
  const cjkMatches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  const latinMatches = text.match(/[A-Za-z0-9]+/g);
  return (cjkMatches?.length ?? 0) + (latinMatches?.length ?? 0);
}

export function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?…\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function stripNonCjk(text: string): string {
  return text.replace(/[^\u4e00-\u9fff]/g, "");
}

export function buildCharShingles(text: string, k = 4): Set<string> {
  const clean = stripNonCjk(text);
  const shingles = new Set<string>();
  if (clean.length < k) {
    if (clean.length > 0) shingles.add(clean);
    return shingles;
  }
  for (let i = 0; i <= clean.length - k; i++) {
    shingles.add(clean.slice(i, i + k));
  }
  return shingles;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (large.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

const ORG_SUFFIX_REGEX = /(?:保险|港务|公司|集团|医院|支队|公估行|协管科|冷链仓|泊位|养护院)$/;
const DOMAIN_TERM_REGEX =
  /[\u4e00-\u9fff]{1,6}(?:放行单|通知书|登记簿|登记本|复印件|公估报告|回执单|缴费单|担保书|裁定书|委托函|起诉状|笔录|清单|底账|暗账|账本|班表|封条|门禁卡|副卡|结论|裁定|回执|报告|存根|凭证|合同|契约|债契|活契|印契|令牌|印章|家徽|烙印|骰骨|密钥|法阵|飞船)/g;
const DOMAIN_TERM_SHORT_REGEX =
  /[\u4e00-\u9fff]{2}(?:放行单|通知书|登记簿|登记本|复印件|公估报告|回执单|缴费单|担保书|裁定书|委托函|起诉状|清单|底账|暗账|封条|门禁卡|结论)/g;
const QUOTED_TERM_REGEX = /(?:《([^》\n]{2,14})》|“([^”\n]{2,10})”|「([^」\n]{2,10})」)/g;

export interface WhitelistExtraSources {
  bookOutline?: BookOutline;
  foreshadowing?: ForeshadowingItem[];
  canonicalFacts?: Array<{ fact: string }>;
}

export function normalizeInventoryName(raw: string): string {
  return raw
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[《》“”「」]/g, "")
    .trim();
}

export function extractEntityWhitelist(
  characters: CharacterState[],
  extraWhitelist: string[] = [],
  extraSources?: WhitelistExtraSources,
): string[] {
  const set = new Set<string>();
  const addWithShortBrand = (raw: string) => {
    const t = raw.trim();
    if (t.length < 2) return;
    set.add(t);
    // Split Western/translated compound names & titled locations (e.g. "塞德里克·灰盾" -> "塞德里克", "灰盾")
    if (/[·•・\-\s]/.test(t)) {
      for (const part of t.split(/[·•・\-\s]+/)) {
        const cleanPart = part.trim();
        if (cleanPart.length >= 2) {
          set.add(cleanPart);
        }
      }
    }
    // e.g. "恒汐保险" -> also protect "恒汐" so "恒汐对接人" never enters rolling banlist
    const stripped = t.replace(ORG_SUFFIX_REGEX, "");
    if (stripped.length >= 2 && stripped !== t) {
      set.add(stripped);
    }
  };

  const extractDomainTermsFromText = (text: string) => {
    if (!text) return;
    for (const m of text.matchAll(DOMAIN_TERM_REGEX)) {
      const term = m[0]?.trim();
      if (term && term.length >= 3 && term.length <= 10) {
        set.add(term);
      }
    }
    for (const m of text.matchAll(DOMAIN_TERM_SHORT_REGEX)) {
      const term = m[0]?.trim();
      if (term && term.length >= 4 && term.length <= 8) {
        set.add(term);
      }
    }
    for (const m of text.matchAll(QUOTED_TERM_REGEX)) {
      const inner = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      // Only protect compact proper terms/phrases (no punctuation inside)
      if (
        inner.length >= 2 &&
        inner.length <= 10 &&
        !/[，。！？、；：,.!?;:\s]/.test(inner)
      ) {
        set.add(inner);
      }
    }
  };

  for (const char of characters) {
    addWithShortBrand(char.name);
    for (const alias of char.aliases) {
      addWithShortBrand(alias);
    }
    addWithShortBrand(char.location);
    for (const item of char.inventory) {
      const trimmed = item.trim();
      if (trimmed.length >= 2 && trimmed.length <= 12) {
        set.add(trimmed);
      }
      const norm = normalizeInventoryName(trimmed);
      if (norm.length >= 2 && norm.length <= 12) {
        set.add(norm);
      }
      extractDomainTermsFromText(trimmed);
    }
  }
  for (const term of extraWhitelist) {
    addWithShortBrand(term);
  }
  if (extraSources?.bookOutline) {
    const bo = extraSources.bookOutline;
    extractDomainTermsFromText(bo.premise);
    extractDomainTermsFromText(bo.endingAnchor);
    for (const vol of bo.volumes) {
      extractDomainTermsFromText(vol.title);
      extractDomainTermsFromText(vol.goal);
      extractDomainTermsFromText(vol.climax);
      extractDomainTermsFromText(vol.keyTurningPoint);
    }
  }
  if (extraSources?.foreshadowing) {
    for (const fs of extraSources.foreshadowing) {
      extractDomainTermsFromText(fs.summary);
      for (const clue of fs.clues.slice(0, 3)) {
        extractDomainTermsFromText(clue);
      }
    }
  }
  if (extraSources?.canonicalFacts) {
    for (const cf of extraSources.canonicalFacts) {
      extractDomainTermsFromText(cf.fact);
    }
  }
  return Array.from(set).sort((a, b) => b.length - a.length);
}

export function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}
