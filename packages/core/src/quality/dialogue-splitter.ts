import type { CharacterGender, CharacterState, VoiceCastConfig } from "../schemas/index.js";

export interface SpeechCharacterHint {
  id: string;
  name: string;
  aliases?: string[];
  gender?: CharacterGender;
  role?: string;
}

export interface SpeechSegment {
  text: string;
  kind: "narration" | "dialogue";
  speakerName: string | null;
  speakerGender?: CharacterGender;
}

const QUOTE_REGEX = /([“「『])([^”」』\n]{1,600})([”」』])/g;
const SPEECH_VERBS =
  "(?:说道|说|道|问|问道|冷笑|轻笑|笑|笑道|低声|沉声|哼|冷声|开口|接话|插嘴|补充|回道|回答|反问|追问|轻声|叹道|叹了口气|喊|喊道|叫|叫道|嚷|嘟囔|呢喃|嘀咕|骂|喝道|呵斥|应了一声|应道|答道|喃喃|低语|厉声|淡淡道|微笑道|提醒|打断)";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildNameLookup(characters: SpeechCharacterHint[]): Array<{
  token: string;
  canonicalName: string;
  gender?: CharacterGender;
}> {
  const entries: Array<{ token: string; canonicalName: string; gender?: CharacterGender }> = [];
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
  // Longer names match first so "林彻之" beats "林彻"
  return entries.sort((a, b) => b.token.length - a.token.length);
}

function findLastMentionedCharacter(
  text: string,
  lookup: Array<{ token: string; canonicalName: string; gender?: CharacterGender }>,
): { name: string; gender?: CharacterGender } | null {
  let bestIdx = -1;
  let best: { name: string; gender?: CharacterGender } | null = null;
  for (const item of lookup) {
    const idx = text.lastIndexOf(item.token);
    if (idx > bestIdx) {
      bestIdx = idx;
      best = { name: item.canonicalName, gender: item.gender };
    }
  }
  return best;
}

function findFirstMentionedCharacter(
  text: string,
  lookup: Array<{ token: string; canonicalName: string; gender?: CharacterGender }>,
): { name: string; gender?: CharacterGender } | null {
  let bestIdx = Number.POSITIVE_INFINITY;
  let best: { name: string; gender?: CharacterGender } | null = null;
  for (const item of lookup) {
    const idx = text.indexOf(item.token);
    if (idx !== -1 && idx < bestIdx) {
      bestIdx = idx;
      best = { name: item.canonicalName, gender: item.gender };
    }
  }
  return best;
}

function inferSpeakerFromAttribution(
  beforeQuote: string,
  afterQuote: string,
  lookup: Array<{ token: string; canonicalName: string; gender?: CharacterGender }>,
  context: {
    lastSpeaker?: { name: string; gender?: CharacterGender } | null;
    secondLastSpeaker?: { name: string; gender?: CharacterGender } | null;
    lastMentionedMale?: { name: string; gender?: CharacterGender } | null;
    lastMentionedFemale?: { name: string; gender?: CharacterGender } | null;
  },
): { name: string; gender?: CharacterGender } | null {
  // 1. Explicit speech cue immediately before quote (e.g. "林彻冷声道：")
  const trimmedBefore = beforeQuote.trim();
  if (trimmedBefore) {
    const tailWindow = trimmedBefore.slice(-36);
    const charBefore = findLastMentionedCharacter(tailWindow, lookup);
    if (charBefore) return charBefore;

    // Pronoun right before speech verb: "她冷声道：" / "他低声说："
    if (new RegExp(`她[^。！？]{0,12}${SPEECH_VERBS}?[：:，,]?$`).test(tailWindow)) {
      if (context.lastMentionedFemale) return context.lastMentionedFemale;
      return { name: "女声角色", gender: "female" };
    }
    if (new RegExp(`他[^。！？]{0,12}${SPEECH_VERBS}?[：:，,]?$`).test(tailWindow)) {
      if (context.lastMentionedMale) return context.lastMentionedMale;
      return { name: "男声角色", gender: "male" };
    }
  }

  // 2. Explicit speech cue immediately after quote (e.g. "“……”温雨棠抬起眼说。")
  const trimmedAfter = afterQuote.trim();
  if (trimmedAfter) {
    const headWindow = trimmedAfter.slice(0, 28);
    const charAfter = findFirstMentionedCharacter(headWindow, lookup);
    if (charAfter) return charAfter;

    if (new RegExp(`^她[^。！？]{0,12}${SPEECH_VERBS}?`).test(headWindow)) {
      if (context.lastMentionedFemale) return context.lastMentionedFemale;
      return { name: "女声角色", gender: "female" };
    }
    if (new RegExp(`^他[^。！？]{0,12}${SPEECH_VERBS}?`).test(headWindow)) {
      if (context.lastMentionedMale) return context.lastMentionedMale;
      return { name: "男声角色", gender: "male" };
    }
  }

  // 3. Fallback: if entire paragraph is standalone dialogue during a 2-person exchange, alternate speaker
  if (!trimmedBefore && !trimmedAfter && context.secondLastSpeaker && context.lastSpeaker) {
    if (context.secondLastSpeaker.name !== context.lastSpeaker.name) {
      return context.secondLastSpeaker;
    }
  }

  // 4. Fallback: wider beforeQuote search or lastSpeaker
  if (trimmedBefore) {
    const wider = findLastMentionedCharacter(trimmedBefore, lookup);
    if (wider) return wider;
  }

  return context.lastSpeaker ?? null;
}

export interface DialogueContextState {
  lastSpeaker: { name: string; gender?: CharacterGender } | null;
  secondLastSpeaker: { name: string; gender?: CharacterGender } | null;
  lastMentionedMale: { name: string; gender?: CharacterGender } | null;
  lastMentionedFemale: { name: string; gender?: CharacterGender } | null;
}

export function createDialogueContextState(): DialogueContextState {
  return {
    lastSpeaker: null,
    secondLastSpeaker: null,
    lastMentionedMale: null,
    lastMentionedFemale: null,
  };
}

/**
 * Splits a single paragraph into alternating narration and attributed dialogue segments
 * suitable for multi-voice AI TTS audiobook synthesis.
 */
export function splitParagraphToSpeechSegments(
  paragraph: string,
  characters: SpeechCharacterHint[],
  context: DialogueContextState = createDialogueContextState(),
): SpeechSegment[] {
  const clean = paragraph.trim();
  if (!clean) return [];

  const lookup = buildNameLookup(characters);
  const matches = Array.from(clean.matchAll(QUOTE_REGEX));

  // Update recent gender mentions from narration
  const updateGenderMentions = (text: string) => {
    for (const item of lookup) {
      if (text.includes(item.token)) {
        if (item.gender === "male") {
          context.lastMentionedMale = { name: item.canonicalName, gender: "male" };
        } else if (item.gender === "female") {
          context.lastMentionedFemale = { name: item.canonicalName, gender: "female" };
        }
      }
    }
  };

  if (matches.length === 0) {
    updateGenderMentions(clean);
    return [{ text: clean, kind: "narration", speakerName: null }];
  }

  const segments: SpeechSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    const start = m.index ?? 0;
    const fullMatch = m[0];
    const innerText = (m[2] ?? "").trim();
    const end = start + fullMatch.length;

    const beforeChunk = clean.slice(cursor, start).trim();
    const nextQuoteStart = matches[i + 1]?.index ?? clean.length;
    const afterChunk = clean.slice(end, nextQuoteStart).trim();

    if (beforeChunk) {
      updateGenderMentions(beforeChunk);
      segments.push({
        text: beforeChunk,
        kind: "narration",
        speakerName: null,
      });
    }

    // Ignore very short quoted terms like 「三号泊位」 or “红章” inside narration unless clearly spoken dialogue
    const isModifierQuote = /^的/.test(afterChunk);
    const isShortTermQuote =
      innerText.length <= 4 &&
      !/[？！?!，。]/.test(innerText) &&
      (isModifierQuote ||
        (!new RegExp(`${SPEECH_VERBS}[：:，,]?$`).test(beforeChunk) &&
          !new RegExp(`^[^。！？]{0,8}${SPEECH_VERBS}`).test(afterChunk)));

    if (isShortTermQuote) {
      // Merge short quoted term back into narration seamlessly
      if (segments.length > 0 && segments[segments.length - 1]!.kind === "narration") {
        segments[segments.length - 1]!.text += fullMatch;
      } else {
        segments.push({ text: fullMatch, kind: "narration", speakerName: null });
      }
      cursor = end;
      continue;
    }

    const speaker = inferSpeakerFromAttribution(beforeChunk, afterChunk, lookup, context);
    if (speaker) {
      if (context.lastSpeaker?.name !== speaker.name) {
        context.secondLastSpeaker = context.lastSpeaker;
      }
      context.lastSpeaker = speaker;
      if (speaker.gender === "male") context.lastMentionedMale = speaker;
      if (speaker.gender === "female") context.lastMentionedFemale = speaker;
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
    updateGenderMentions(tail);
    // Avoid standalone punctuation segment
    if (tail.replace(/[，。！？、；：…—\s]/g, "").length > 0) {
      if (segments.length > 0 && segments[segments.length - 1]!.kind === "narration") {
        segments[segments.length - 1]!.text += tail;
      } else {
        segments.push({ text: tail, kind: "narration", speakerName: null });
      }
    }
  }

  return segments;
}

/**
 * Resolves the concrete TTS voice ID for a speech segment given a novel's VoiceCastConfig.
 */
export function resolveVoiceForSegment(
  segment: SpeechSegment,
  cast: VoiceCastConfig | null | undefined,
  fallbackNarratorVoice: string,
): { voice: string; speed?: number; instructions?: string } {
  const narrator = cast?.narratorVoice?.trim() || fallbackNarratorVoice;
  if (!cast || !cast.enabled || segment.kind === "narration") {
    return { voice: narrator };
  }

  if (segment.speakerName && cast.characterVoices[segment.speakerName]?.voice) {
    const entry = cast.characterVoices[segment.speakerName]!;
    return {
      voice: entry.voice,
      speed: entry.speed,
      instructions: entry.instructions,
    };
  }

  if (segment.speakerGender === "female" && cast.defaultFemaleVoice?.trim()) {
    return { voice: cast.defaultFemaleVoice.trim() };
  }
  if (segment.speakerGender === "male" && cast.defaultMaleVoice?.trim()) {
    return { voice: cast.defaultMaleVoice.trim() };
  }

  return { voice: narrator };
}

/**
 * Auto-generates a smart initial VoiceCastConfig for a novel based on its character roster
 * and available AI TTS voices (distributing distinct male/female voices cleanly).
 */
export function autoSuggestVoiceCast(input: {
  characters: Array<Pick<CharacterState, "name" | "gender" | "role">>;
  availableVoices: Array<{ id: string; label: string }>;
  defaultNarratorVoice: string;
}): VoiceCastConfig {
  const voices = input.availableVoices;
  const femaleVoices = voices.filter((v) => /女|anna|bella|claire|diana|cherry|nova|shimmer|xiaoxiao|xiaoyi/i.test(`${v.id} ${v.label}`));
  const maleVoices = voices.filter((v) => /男|alex|benjamin|charles|david|ethan|onyx|echo|yunxi|yunjian/i.test(`${v.id} ${v.label}`));

  const narrator = input.defaultNarratorVoice || maleVoices[0]?.id || voices[0]?.id || "";
  const malePool = maleVoices.filter((v) => v.id !== narrator).concat(maleVoices);
  const femalePool = femaleVoices.filter((v) => v.id !== narrator).concat(femaleVoices);

  const defaultMaleVoice = malePool[0]?.id || narrator;
  const defaultFemaleVoice = femalePool[0]?.id || voices.find((v) => v.id !== narrator)?.id || narrator;

  const characterVoices: VoiceCastConfig["characterVoices"] = {};
  let maleIdx = 0;
  let femaleIdx = 0;

  const sortedChars = [...input.characters].sort((a, b) => {
    const rank = (r: string) => (r === "protagonist" ? 0 : r === "major" ? 1 : 2);
    return rank(a.role) - rank(b.role);
  });

  for (const ch of sortedChars.slice(0, 12)) {
    if (ch.gender === "female" && femalePool.length > 0) {
      const picked = femalePool[femaleIdx % femalePool.length]!;
      femaleIdx += 1;
      characterVoices[ch.name] = { voice: picked.id };
    } else if (ch.gender === "male" && malePool.length > 0) {
      const picked = malePool[maleIdx % malePool.length]!;
      maleIdx += 1;
      characterVoices[ch.name] = { voice: picked.id };
    } else if (voices.length > 0) {
      const picked = voices[(maleIdx + femaleIdx) % voices.length]!;
      maleIdx += 1;
      characterVoices[ch.name] = { voice: picked.id };
    }
  }

  // Keep regex helper imported usage clean
  void escapeRegExp;

  return {
    enabled: true,
    narratorVoice: narrator,
    defaultMaleVoice,
    defaultFemaleVoice,
    characterVoices,
    updatedAt: new Date().toISOString(),
  };
}
