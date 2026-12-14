import type { VoiceCastCharacterHint, VoiceCastConfigData } from "../types";

export interface BrowserSpeechSegment {
  text: string;
  kind: "narration" | "dialogue";
  speakerName: string | null;
  speakerGender?: "male" | "female" | "other" | "unknown";
}

const QUOTE_REGEX = /([“「『])([^”」』\n]{1,600})([”」』])/g;
const SPEECH_VERBS =
  "(?:说道|说|道|问|问道|冷笑|轻笑|笑|笑道|低声|沉声|哼|冷声|开口|接话|插嘴|补充|回道|回答|反问|追问|轻声|叹道|叹了口气|喊|喊道|叫|叫道|嚷|嘟囔|呢喃|嘀咕|骂|喝道|呵斥|应了一声|应道|答道|喃喃|低语|厉声|淡淡道|微笑道|提醒|打断)";

interface NameEntry {
  token: string;
  canonicalName: string;
  gender?: "male" | "female" | "other" | "unknown";
}

interface DialogueCtx {
  lastSpeaker: { name: string; gender?: "male" | "female" | "other" | "unknown" } | null;
  secondLastSpeaker: { name: string; gender?: "male" | "female" | "other" | "unknown" } | null;
  lastMentionedMale: { name: string; gender?: "male" | "female" | "other" | "unknown" } | null;
  lastMentionedFemale: { name: string; gender?: "male" | "female" | "other" | "unknown" } | null;
}

function buildLookup(characters: VoiceCastCharacterHint[]): NameEntry[] {
  const entries: NameEntry[] = [];
  for (const c of characters) {
    const cleanName = c.name.trim();
    if (cleanName.length >= 2) {
      entries.push({ token: cleanName, canonicalName: cleanName, gender: c.gender });
    }
    for (const alias of c.aliases ?? []) {
      const a = alias.trim();
      if (a.length >= 2 && a !== cleanName) {
        entries.push({ token: a, canonicalName: cleanName, gender: c.gender });
      }
    }
  }
  return entries.sort((a, b) => b.token.length - a.token.length);
}

function findLastMention(text: string, lookup: NameEntry[]) {
  let bestIdx = -1;
  let best: { name: string; gender?: "male" | "female" | "other" | "unknown" } | null = null;
  for (const item of lookup) {
    const idx = text.lastIndexOf(item.token);
    if (idx > bestIdx) {
      bestIdx = idx;
      best = { name: item.canonicalName, gender: item.gender };
    }
  }
  return best;
}

function findFirstMention(text: string, lookup: NameEntry[]) {
  let bestIdx = Number.POSITIVE_INFINITY;
  let best: { name: string; gender?: "male" | "female" | "other" | "unknown" } | null = null;
  for (const item of lookup) {
    const idx = text.indexOf(item.token);
    if (idx !== -1 && idx < bestIdx) {
      bestIdx = idx;
      best = { name: item.canonicalName, gender: item.gender };
    }
  }
  return best;
}

function inferSpeaker(
  beforeQuote: string,
  afterQuote: string,
  lookup: NameEntry[],
  ctx: DialogueCtx,
): { name: string; gender?: "male" | "female" | "other" | "unknown" } | null {
  const trimmedBefore = beforeQuote.trim();
  if (trimmedBefore) {
    const tail = trimmedBefore.slice(-36);
    const charBefore = findLastMention(tail, lookup);
    if (charBefore) return charBefore;
    if (new RegExp(`她[^。！？]{0,12}${SPEECH_VERBS}?[：:，,]?$`).test(tail)) {
      return ctx.lastMentionedFemale ?? { name: "女声角色", gender: "female" };
    }
    if (new RegExp(`他[^。！？]{0,12}${SPEECH_VERBS}?[：:，,]?$`).test(tail)) {
      return ctx.lastMentionedMale ?? { name: "男声角色", gender: "male" };
    }
  }

  const trimmedAfter = afterQuote.trim();
  if (trimmedAfter) {
    const head = trimmedAfter.slice(0, 28);
    const charAfter = findFirstMention(head, lookup);
    if (charAfter) return charAfter;
    if (new RegExp(`^她[^。！？]{0,12}${SPEECH_VERBS}?`).test(head)) {
      return ctx.lastMentionedFemale ?? { name: "女声角色", gender: "female" };
    }
    if (new RegExp(`^他[^。！？]{0,12}${SPEECH_VERBS}?`).test(head)) {
      return ctx.lastMentionedMale ?? { name: "男声角色", gender: "male" };
    }
  }

  if (!trimmedBefore && !trimmedAfter && ctx.secondLastSpeaker && ctx.lastSpeaker) {
    if (ctx.secondLastSpeaker.name !== ctx.lastSpeaker.name) {
      return ctx.secondLastSpeaker;
    }
  }

  if (trimmedBefore) {
    const wider = findLastMention(trimmedBefore, lookup);
    if (wider) return wider;
  }

  return ctx.lastSpeaker;
}

export function splitChapterParagraphsToSegments(
  paragraphs: string[],
  characters: VoiceCastCharacterHint[],
): BrowserSpeechSegment[][] {
  const lookup = buildLookup(characters);
  const ctx: DialogueCtx = {
    lastSpeaker: null,
    secondLastSpeaker: null,
    lastMentionedMale: null,
    lastMentionedFemale: null,
  };

  const updateMentions = (text: string) => {
    for (const item of lookup) {
      if (text.includes(item.token)) {
        if (item.gender === "male") {
          ctx.lastMentionedMale = { name: item.canonicalName, gender: "male" };
        } else if (item.gender === "female") {
          ctx.lastMentionedFemale = { name: item.canonicalName, gender: "female" };
        }
      }
    }
  };

  return paragraphs.map((raw) => {
    const clean = raw.trim();
    if (!clean) return [];
    const matches = Array.from(clean.matchAll(QUOTE_REGEX));
    if (matches.length === 0) {
      updateMentions(clean);
      return [{ text: clean, kind: "narration", speakerName: null }];
    }

    const segments: BrowserSpeechSegment[] = [];
    let cursor = 0;

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i]!;
      const start = m.index ?? 0;
      const fullMatch = m[0];
      const innerText = (m[2] ?? "").trim();
      const end = start + fullMatch.length;

      const beforeChunk = clean.slice(cursor, start).trim();
      const nextStart = matches[i + 1]?.index ?? clean.length;
      const afterChunk = clean.slice(end, nextStart).trim();

      if (beforeChunk) {
        updateMentions(beforeChunk);
        segments.push({ text: beforeChunk, kind: "narration", speakerName: null });
      }

      const isModifierQuote = /^的/.test(afterChunk);
      const isShortTermQuote =
        innerText.length <= 4 &&
        !/[？！?!，。]/.test(innerText) &&
        (isModifierQuote ||
          (!new RegExp(`${SPEECH_VERBS}[：:，,]?$`).test(beforeChunk) &&
            !new RegExp(`^[^。！？]{0,8}${SPEECH_VERBS}`).test(afterChunk)));

      if (isShortTermQuote) {
        if (segments.length > 0 && segments[segments.length - 1]!.kind === "narration") {
          segments[segments.length - 1]!.text += fullMatch;
        } else {
          segments.push({ text: fullMatch, kind: "narration", speakerName: null });
        }
        cursor = end;
        continue;
      }

      const speaker = inferSpeaker(beforeChunk, afterChunk, lookup, ctx);
      if (speaker) {
        if (ctx.lastSpeaker?.name !== speaker.name) {
          ctx.secondLastSpeaker = ctx.lastSpeaker;
        }
        ctx.lastSpeaker = speaker;
        if (speaker.gender === "male") ctx.lastMentionedMale = speaker;
        if (speaker.gender === "female") ctx.lastMentionedFemale = speaker;
      }

      if (innerText) {
        segments.push({
          text: innerText,
          kind: "dialogue",
          speakerName: speaker?.name ?? null,
          speakerGender: speaker?.gender,
        });
      }

      cursor = end;
    }

    const tail = clean.slice(cursor).trim();
    if (tail) {
      updateMentions(tail);
      if (tail.replace(/[，。！？、；：…—\s]/g, "").length > 0) {
        if (segments.length > 0 && segments[segments.length - 1]!.kind === "narration") {
          segments[segments.length - 1]!.text += tail;
        } else {
          segments.push({ text: tail, kind: "narration", speakerName: null });
        }
      }
    }

    return segments;
  });
}

export function resolveSegmentVoice(
  segment: BrowserSpeechSegment,
  cast: VoiceCastConfigData | null | undefined,
  fallbackNarratorVoice: string,
): { voice: string; speakerLabel: string } {
  const narrator = cast?.narratorVoice?.trim() || fallbackNarratorVoice;
  if (!cast || !cast.enabled || segment.kind === "narration") {
    return { voice: narrator, speakerLabel: "旁白" };
  }
  if (segment.speakerName && cast.characterVoices[segment.speakerName]?.voice) {
    return {
      voice: cast.characterVoices[segment.speakerName]!.voice,
      speakerLabel: segment.speakerName,
    };
  }
  if (segment.speakerGender === "female" && cast.defaultFemaleVoice?.trim()) {
    return {
      voice: cast.defaultFemaleVoice.trim(),
      speakerLabel: segment.speakerName || "女声对白",
    };
  }
  if (segment.speakerGender === "male" && cast.defaultMaleVoice?.trim()) {
    return {
      voice: cast.defaultMaleVoice.trim(),
      speakerLabel: segment.speakerName || "男声对白",
    };
  }
  return {
    voice: narrator,
    speakerLabel: segment.speakerName || "旁白",
  };
}
