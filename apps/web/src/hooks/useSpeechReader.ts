import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import {
  resolveSegmentVoice,
  splitChapterParagraphsToSegments,
} from "../speech/dialogueSegments";
import type {
  GlobalTtsSettingsPayload,
  TtsVoiceOption,
  VoiceCastCharacterHint,
  VoiceCastConfigData,
} from "../types";

export type SpeechStatus = "idle" | "playing" | "paused";
export type SpeechEngine = "ai" | "browser";
export type BrowserVoiceQuality = "neural" | "enhanced" | "cloud" | "compact" | "unknown";

interface UseSpeechReaderOptions {
  bookTitle: string;
  chapterKey: string;
  chapterTitle: string;
  paragraphs: string[];
  hasNextChapter: boolean;
  voiceCast?: VoiceCastConfigData | null;
  characters?: VoiceCastCharacterHint[];
  onRequestNextChapter?: () => void;
}

const RATE_STORAGE_KEY = "sf_tts_rate";
const VOICE_STORAGE_KEY = "sf_tts_voice";
const AUTONEXT_STORAGE_KEY = "sf_tts_autonext";
const ENGINE_STORAGE_KEY = "sf_tts_engine";

// macOS / browser novelty & Eloquence synthesizer voices that sound bizarre for Chinese audiobooks
const NOVELTY_VOICE_KEYWORDS = [
  "eddy",
  "flo",
  "grandma",
  "grandpa",
  "reed",
  "rocko",
  "sandy",
  "shelley",
  "albert",
  "bad news",
  "bahh",
  "bells",
  "boing",
  "bubbles",
  "cellos",
  "good news",
  "jester",
  "organ",
  "superstar",
  "trinoids",
  "whisper",
  "wobble",
  "zarvox",
  "espeak",
  "eloquence",
];

const COMPACT_SYSTEM_VOICE_KEYWORDS = [
  "tingting",
  "ting-ting",
  "meijia",
  "mei-jia",
  "sinji",
  "sin-ji",
  "huihui",
  "yaoyao",
  "kangkang",
  "compact",
];

const ENHANCED_APPLE_VOICE_KEYWORDS = [
  "siri",
  "enhanced",
  "premium",
  "yue",
  "li-mu",
  "yu-shu",
  "lili",
];

export function normalizeSpeechText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[「『]/g, "“")
    .replace(/[」』]/g, "”")
    .replace(/——+/g, "，")
    .replace(/……+/g, "……")
    .replace(/\.{3,}/g, "……")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split long paragraphs into natural sentence chunks for Web Speech API.
 * Prevents Chromium's ~15s cutoff on cloud voices and improves intonation pacing.
 */
export function splitIntoSpeechChunks(text: string, maxLen = 85): string[] {
  const clean = normalizeSpeechText(text);
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentenceParts = clean
    .split(/(?<=[。！？；!?…][”’」』）】]*)/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buffer = "";

  const pushClauseSplit = (longSegment: string) => {
    const clauses = longSegment
      .split(/(?<=[，、：,:;][”’」』）】]*)/)
      .map((s) => s.trim())
      .filter(Boolean);
    let sub = "";
    for (const c of clauses) {
      if (sub && sub.length + c.length > maxLen) {
        chunks.push(sub);
        sub = c;
      } else {
        sub += c;
      }
    }
    if (sub) chunks.push(sub);
  };

  for (const part of sentenceParts) {
    if (part.length > maxLen + 30) {
      if (buffer) {
        chunks.push(buffer);
        buffer = "";
      }
      pushClauseSplit(part);
      continue;
    }
    if (buffer && buffer.length + part.length > maxLen) {
      chunks.push(buffer);
      buffer = part;
    } else {
      buffer += part;
    }
  }
  if (buffer) chunks.push(buffer);

  return chunks.length > 0 ? chunks : [clean];
}

export function isNoveltyVoice(v: SpeechSynthesisVoice): boolean {
  const hay = `${v.name} ${v.voiceURI}`.toLowerCase();
  return NOVELTY_VOICE_KEYWORDS.some((kw) => hay.includes(kw));
}

export function classifyBrowserVoice(v: SpeechSynthesisVoice | undefined): BrowserVoiceQuality {
  if (!v) return "unknown";
  const hay = `${v.name} ${v.voiceURI}`.toLowerCase();
  if (isNoveltyVoice(v)) return "compact";
  if (hay.includes("natural") || hay.includes("online") || hay.includes("neural")) {
    return "neural";
  }
  if (ENHANCED_APPLE_VOICE_KEYWORDS.some((kw) => hay.includes(kw))) {
    return "enhanced";
  }
  if (hay.includes("google") || !v.localService) {
    return "cloud";
  }
  if (COMPACT_SYSTEM_VOICE_KEYWORDS.some((kw) => hay.includes(kw))) {
    return "compact";
  }
  return v.localService ? "compact" : "unknown";
}

export function rankBrowserVoice(v: SpeechSynthesisVoice): number {
  const lang = (v.lang || "").toLowerCase().replace("_", "-");
  const hay = `${v.name} ${v.voiceURI}`.toLowerCase();
  let score = 0;

  if (lang === "zh-cn" || lang === "cmn-hans-cn" || lang === "zh-hans-cn") {
    score += 100;
  } else if (lang === "zh-tw" || lang === "zh-sg" || lang === "cmn-hant-tw") {
    score += 70;
  } else if (lang === "zh-hk" || lang === "yue-hk") {
    score += 45;
  } else if (lang.startsWith("zh")) {
    score += 65;
  }

  if (isNoveltyVoice(v)) {
    return score - 500;
  }

  if (hay.includes("natural") || hay.includes("online") || hay.includes("neural")) {
    score += 140;
  }
  if (hay.includes("xiaoxiao") || hay.includes("yunxi") || hay.includes("yunjian") || hay.includes("yunyang") || hay.includes("xiaoyi")) {
    score += 35;
  }
  if (ENHANCED_APPLE_VOICE_KEYWORDS.some((kw) => hay.includes(kw))) {
    score += 115;
  }
  if (hay.includes("google") && lang.startsWith("zh")) {
    score += 95;
  }
  if (COMPACT_SYSTEM_VOICE_KEYWORDS.some((kw) => hay.includes(kw))) {
    score += 15;
  }

  return score;
}

export function formatBrowserVoiceLabel(v: SpeechSynthesisVoice): string {
  const quality = classifyBrowserVoice(v);
  const tag =
    quality === "neural"
      ? "自然神经"
      : quality === "enhanced"
        ? "系统增强"
        : quality === "cloud"
          ? "云端朗读"
          : "系统基础";
  return `${v.name} (${v.lang} · ${tag})`;
}

function loadSavedNumber(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n >= 0.5 && n <= 2.5 ? n : fallback;
  } catch {
    return fallback;
  }
}

function loadSavedEngine(): SpeechEngine | null {
  try {
    const raw = localStorage.getItem(ENGINE_STORAGE_KEY);
    return raw === "ai" || raw === "browser" ? raw : null;
  } catch {
    return null;
  }
}

export function useSpeechReader({
  bookTitle,
  chapterKey,
  chapterTitle,
  paragraphs,
  hasNextChapter,
  voiceCast,
  characters = [],
  onRequestNextChapter,
}: UseSpeechReaderOptions) {
  const browserSpeechSupported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";
  const audioSupported = typeof window !== "undefined" && typeof Audio !== "undefined";
  const supported = browserSpeechSupported || audioSupported;

  const [engine, setEngineState] = useState<SpeechEngine>(() => loadSavedEngine() ?? "browser");
  const [ttsConfig, setTtsConfig] = useState<GlobalTtsSettingsPayload | null>(null);
  const [aiVoice, setAiVoiceState] = useState<string>("");
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [status, setStatus] = useState<SpeechStatus>("idle");
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [activeSpeaker, setActiveSpeaker] = useState<string | null>(null);
  const voiceCastRef = useRef<VoiceCastConfigData | null | undefined>(voiceCast);
  voiceCastRef.current = voiceCast;
  const chapterSegments = useMemo(
    () => splitChapterParagraphsToSegments(paragraphs, characters),
    [paragraphs, characters],
  );
  const chapterSegmentsRef = useRef(chapterSegments);
  chapterSegmentsRef.current = chapterSegments;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [rate, setRateState] = useState<number>(() => loadSavedNumber(RATE_STORAGE_KEY, 1.0));
  const [voiceURI, setVoiceURIState] = useState<string>(() => {
    try {
      return localStorage.getItem(VOICE_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [autoNextChapter, setAutoNextChapterState] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(AUTONEXT_STORAGE_KEY);
      return raw === null ? true : raw === "1";
    } catch {
      return true;
    }
  });

  // Generation counter cancels callbacks from outdated utterances / audio fetches.
  const tokenRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const activeFetchAbortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchCacheKeyRef = useRef<string | null>(null);
  const pendingNextIndexRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);
  const clipCacheRef = useRef<Map<string, string>>(new Map());
  const inflightClipsRef = useRef<Map<string, Promise<string>>>(new Map());

  const paragraphsRef = useRef(paragraphs);
  paragraphsRef.current = paragraphs;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const voiceURIRef = useRef(voiceURI);
  voiceURIRef.current = voiceURI;
  const voicesRef = useRef(voices);
  voicesRef.current = voices;
  const autoNextRef = useRef(autoNextChapter);
  autoNextRef.current = autoNextChapter;
  const hasNextRef = useRef(hasNextChapter);
  hasNextRef.current = hasNextChapter;
  const onNextChapterRef = useRef(onRequestNextChapter);
  onNextChapterRef.current = onRequestNextChapter;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const statusRef = useRef(status);
  statusRef.current = status;
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const ttsConfigRef = useRef(ttsConfig);
  ttsConfigRef.current = ttsConfig;
  const aiVoiceRef = useRef(aiVoice);
  aiVoiceRef.current = aiVoice;

  const pendingAutoPlayChapterRef = useRef<string | null>(null);
  const lastChapterKeyRef = useRef(chapterKey);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const ensureAudioElement = useCallback((): HTMLAudioElement | null => {
    if (!audioSupported) return null;
    if (!audioRef.current) {
      const el = new Audio();
      el.preload = "auto";
      audioRef.current = el;
    }
    return audioRef.current;
  }, [audioSupported]);

  const stopAudioElement = useCallback((keepPrefetchCacheKey?: string) => {
    activeFetchAbortRef.current?.abort();
    activeFetchAbortRef.current = null;
    if (!keepPrefetchCacheKey || prefetchCacheKeyRef.current !== keepPrefetchCacheKey) {
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
      prefetchCacheKeyRef.current = null;
    }
    const el = audioRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
    setLoadingAudio(false);
  }, []);

  const refreshTtsConfig = useCallback(async () => {
    try {
      const cfg = await api.getTtsSettings();
      setTtsConfig(cfg);
      ttsConfigRef.current = cfg;
      setAiVoiceState(cfg.settings.voice);
      aiVoiceRef.current = cfg.settings.voice;

      // Auto-select AI neural TTS on first run if the user already has a ready TTS key
      const savedEngine = loadSavedEngine();
      if (savedEngine === null && cfg.isConfigured && cfg.hasKey) {
        setEngineState("ai");
        engineRef.current = "ai";
      }
      return cfg;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshTtsConfig();
  }, [refreshTtsConfig]);

  // Load available browser/OS speech voices, filtering out robotic Eloquence novelty voices
  useEffect(() => {
    if (!browserSpeechSupported) return;
    const synth = window.speechSynthesis;
    const load = () => {
      const rawList = synth.getVoices();
      if (rawList.length === 0) return;

      const normalVoices = rawList.filter((v) => !isNoveltyVoice(v));
      const pool = normalVoices.length > 0 ? normalVoices : rawList;
      const sorted = [...pool].sort((a, b) => rankBrowserVoice(b) - rankBrowserVoice(a));

      // Keep Chinese voices first; include a handful of others only if needed
      const zhVoices = sorted.filter((v) => (v.lang || "").toLowerCase().startsWith("zh"));
      const curated =
        zhVoices.length > 0
          ? [...zhVoices, ...sorted.filter((v) => !(v.lang || "").toLowerCase().startsWith("zh")).slice(0, 6)]
          : sorted.slice(0, 24);

      setVoices(curated);
      voicesRef.current = curated;

      setVoiceURIState((prev) => {
        const matched = prev ? curated.find((v) => v.voiceURI === prev) : undefined;
        // Self-heal if user previously had a novelty voice saved
        if (matched && !isNoveltyVoice(matched)) {
          voiceURIRef.current = matched.voiceURI;
          return matched.voiceURI;
        }
        const best = curated[0];
        const nextURI = best ? best.voiceURI : "";
        voiceURIRef.current = nextURI;
        return nextURI;
      });
    };
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => {
      synth.removeEventListener?.("voiceschanged", load);
    };
  }, [browserSpeechSupported]);

  const stop = useCallback(() => {
    tokenRef.current += 1;
    pendingAutoPlayChapterRef.current = null;
    pendingNextIndexRef.current = null;
    utteranceRef.current = null;
    clearTimer();
    stopAudioElement();
    if (browserSpeechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setStatus("idle");
    setActiveIndex(-1);
  }, [browserSpeechSupported, clearTimer, stopAudioElement]);

  const makeClipCacheKey = useCallback((normalizedText: string, voice: string): string => {
    const s = ttsConfigRef.current?.settings;
    return [
      s?.protocol ?? "openai",
      s?.baseURL ?? "",
      s?.model ?? "",
      voice,
      s?.model?.toLowerCase().includes("gpt-4o-mini-tts") ? s.instructions : "",
      normalizedText,
    ].join("|");
  }, []);

  const fetchAiClipUrl = useCallback(
    async (rawText: string, voice: string, signal?: AbortSignal): Promise<string> => {
      const normalized = normalizeSpeechText(rawText);
      const cacheKey = makeClipCacheKey(normalized, voice);

      const cached = clipCacheRef.current.get(cacheKey);
      if (cached) {
        // Refresh LRU recency
        clipCacheRef.current.delete(cacheKey);
        clipCacheRef.current.set(cacheKey, cached);
        return cached;
      }

      const existingInflight = inflightClipsRef.current.get(cacheKey);
      if (existingInflight) {
        return existingInflight;
      }

      const promise = (async () => {
        // Synthesize at 1.0x and control speed client-side via HTMLAudioElement.playbackRate
        // so live speed changes are instantaneous without re-calling the TTS API.
        const blob = await api.synthesizeSpeech(
          { text: normalized, voice: voice || undefined, speed: 1.0 },
          signal,
        );
        const objectUrl = URL.createObjectURL(blob);
        if (unmountedRef.current) {
          URL.revokeObjectURL(objectUrl);
          return "";
        }
        clipCacheRef.current.set(cacheKey, objectUrl);
        while (clipCacheRef.current.size > 30) {
          const oldestKey = clipCacheRef.current.keys().next().value;
          if (!oldestKey) break;
          const oldestUrl = clipCacheRef.current.get(oldestKey);
          clipCacheRef.current.delete(oldestKey);
          if (oldestUrl && audioRef.current?.src !== oldestUrl) {
            URL.revokeObjectURL(oldestUrl);
          }
        }
        return objectUrl;
      })();

      inflightClipsRef.current.set(cacheKey, promise);
      try {
        return await promise;
      } finally {
        inflightClipsRef.current.delete(cacheKey);
      }
    },
    [makeClipCacheKey],
  );

  const resolveCuesForParagraph = useCallback(
    (paraIndex: number): Array<{ text: string; voice: string; speakerLabel: string }> => {
      const list = paragraphsRef.current;
      const rawText = list[paraIndex]?.trim() ?? "";
      const fallbackVoice = aiVoiceRef.current || ttsConfigRef.current?.settings.voice || "";
      const cast = voiceCastRef.current;
      if (cast?.enabled) {
        const segs = chapterSegmentsRef.current[paraIndex] ?? [];
        const resolved = segs
          .map((seg) => {
            const norm = normalizeSpeechText(seg.text);
            if (!norm) return null;
            const picked = resolveSegmentVoice(seg, cast, fallbackVoice);
            return { text: norm, voice: picked.voice, speakerLabel: picked.speakerLabel };
          })
          .filter((x): x is { text: string; voice: string; speakerLabel: string } => x !== null);
        if (resolved.length > 0) return resolved;
      }
      const norm = normalizeSpeechText(rawText);
      if (!norm) return [];
      const narrator = cast?.narratorVoice?.trim() || fallbackVoice;
      return [{ text: norm, voice: narrator, speakerLabel: "旁白" }];
    },
    [],
  );

  const prefetchAiCue = useCallback(
    (text: string, voice: string) => {
      const nextCacheKey = makeClipCacheKey(text, voice);
      if (clipCacheRef.current.has(nextCacheKey) || inflightClipsRef.current.has(nextCacheKey)) {
        return;
      }
      prefetchAbortRef.current?.abort();
      const ctrl = new AbortController();
      prefetchAbortRef.current = ctrl;
      prefetchCacheKeyRef.current = nextCacheKey;
      void fetchAiClipUrl(text, voice, ctrl.signal).catch(() => {
        // Prefetch errors are silently ignored; real errors surface if user plays that segment
      });
    },
    [fetchAiClipUrl, makeClipCacheKey],
  );

  const prefetchAiParagraph = useCallback(
    (nextIndex: number) => {
      const list = paragraphsRef.current;
      if (nextIndex < 0 || nextIndex >= list.length) return;
      const cues = resolveCuesForParagraph(nextIndex);
      if (cues[0]) {
        prefetchAiCue(cues[0].text, cues[0].voice);
      }
    },
    [prefetchAiCue, resolveCuesForParagraph],
  );

  const speakAt = useCallback(
    (index: number, options?: { fromNaturalAdvance?: boolean }) => {
      if (!supported) return;
      const list = paragraphsRef.current;
      if (list.length === 0) return;

      if (index < 0) index = 0;
      if (index >= list.length) {
        if (autoNextRef.current && hasNextRef.current && onNextChapterRef.current) {
          pendingAutoPlayChapterRef.current = lastChapterKeyRef.current;
          tokenRef.current += 1;
          clearTimer();
          stopAudioElement();
          if (browserSpeechSupported) {
            try {
              window.speechSynthesis.cancel();
            } catch {
              // ignore
            }
          }
          setStatus("playing");
          setActiveIndex(-1);
          onNextChapterRef.current();
          return;
        }
        stop();
        return;
      }

      const rawText = list[index]?.trim() ?? "";
      const cleanText = normalizeSpeechText(rawText);
      if (!cleanText) {
        speakAt(index + 1, { fromNaturalAdvance: true });
        return;
      }

      const token = ++tokenRef.current;
      pendingNextIndexRef.current = null;
      clearTimer();
      setError(null);

      // AI Neural TTS Engine (supports single-narrator and multi-voice dialogue casting)
      if (engineRef.current === "ai") {
        if (browserSpeechSupported) {
          try {
            window.speechSynthesis.cancel();
          } catch {
            // ignore
          }
        }
        const cues = resolveCuesForParagraph(index);
        if (cues.length === 0) {
          speakAt(index + 1, { fromNaturalAdvance: true });
          return;
        }

        const audioEl = ensureAudioElement();
        if (!audioEl) {
          setError("当前环境不支持音频播放");
          setStatus("idle");
          return;
        }

        setActiveIndex(index);
        setStatus("playing");
        statusRef.current = "playing";

        const playCue = (cueIdx: number) => {
          if (tokenRef.current !== token) return;
          const cue = cues[cueIdx];
          if (!cue) {
            pendingNextIndexRef.current = index + 1;
            const pauseMs = Math.round(300 / Math.max(0.8, rateRef.current));
            timerRef.current = window.setTimeout(() => {
              if (tokenRef.current !== token) return;
              pendingNextIndexRef.current = null;
              speakAt(index + 1, { fromNaturalAdvance: true });
            }, pauseMs);
            return;
          }

          const targetCacheKey = makeClipCacheKey(cue.text, cue.voice);
          stopAudioElement(targetCacheKey);

          const abortCtrl = new AbortController();
          activeFetchAbortRef.current = abortCtrl;
          setActiveSpeaker(voiceCastRef.current?.enabled ? cue.speakerLabel : null);
          setLoadingAudio(true);

          void fetchAiClipUrl(cue.text, cue.voice, abortCtrl.signal)
            .then((clipUrl) => {
              if (tokenRef.current !== token || !clipUrl) return;
              setLoadingAudio(false);

              // Prefetch next cue within paragraph, or first cue of next paragraph
              const nextCueInPara = cues[cueIdx + 1];
              if (nextCueInPara) {
                prefetchAiCue(nextCueInPara.text, nextCueInPara.voice);
              } else {
                prefetchAiParagraph(index + 1);
              }

              audioEl.src = clipUrl;
              audioEl.playbackRate = rateRef.current;
              const audioWithPitch = audioEl as HTMLAudioElement & {
                preservesPitch?: boolean;
                webkitPreservesPitch?: boolean;
              };
              if ("preservesPitch" in audioWithPitch) {
                audioWithPitch.preservesPitch = true;
              }
              if ("webkitPreservesPitch" in audioWithPitch) {
                audioWithPitch.webkitPreservesPitch = true;
              }

              audioEl.onended = () => {
                if (tokenRef.current !== token) return;
                if (cueIdx + 1 < cues.length) {
                  const turnPauseMs = Math.round(90 / Math.max(0.8, rateRef.current));
                  timerRef.current = window.setTimeout(() => {
                    playCue(cueIdx + 1);
                  }, turnPauseMs);
                } else {
                  pendingNextIndexRef.current = index + 1;
                  const pauseMs = Math.round(300 / Math.max(0.8, rateRef.current));
                  timerRef.current = window.setTimeout(() => {
                    if (tokenRef.current !== token) return;
                    pendingNextIndexRef.current = null;
                    speakAt(index + 1, { fromNaturalAdvance: true });
                  }, pauseMs);
                }
              };

              audioEl.onerror = () => {
                if (tokenRef.current !== token) return;
                setLoadingAudio(false);
                setError("音频解码播放失败，请尝试切换语音格式或检查接口返回。");
                setStatus("idle");
              };

              // If user paused while synthesis was in-flight, keep clip loaded without playing out loud!
              if (statusRef.current === "paused") {
                return;
              }

              const playPromise = audioEl.play();
              if (playPromise && typeof playPromise.catch === "function") {
                playPromise.catch((err) => {
                  if (tokenRef.current !== token) return;
                  setLoadingAudio(false);
                  const msg = err instanceof Error ? err.message : String(err);
                  setError(`浏览器阻止了自动播放或音频无法播放：${msg}`);
                  setStatus("idle");
                });
              }
            })
            .catch((err) => {
              if (tokenRef.current !== token) return;
              if (
                abortCtrl.signal.aborted ||
                (err instanceof Error && err.name === "AbortError")
              ) {
                return;
              }
              setLoadingAudio(false);
              const msg = err instanceof Error ? err.message : String(err);
              setError(msg);
              setStatus("idle");
            });
        };

        playCue(0);
        return;
      }

      // Browser / OS SpeechSynthesis Engine (chunked + clean pacing + race-free cancel)
      stopAudioElement();
      if (!browserSpeechSupported) {
        setError("当前浏览器不支持系统语音合成，请切换到 AI 语音模式。");
        setStatus("idle");
        return;
      }

      const chunks = splitIntoSpeechChunks(cleanText, 85);
      if (chunks.length === 0) {
        speakAt(index + 1, { fromNaturalAdvance: true });
        return;
      }

      const startChunk = (chunkIdx: number) => {
        if (tokenRef.current !== token) return;
        const chunkText = chunks[chunkIdx];
        if (!chunkText) {
          const paraPauseMs = Math.round(300 / Math.max(0.8, rateRef.current));
          timerRef.current = window.setTimeout(() => {
            if (tokenRef.current !== token) return;
            speakAt(index + 1, { fromNaturalAdvance: true });
          }, paraPauseMs);
          return;
        }

        const utter = new SpeechSynthesisUtterance(chunkText);
        utteranceRef.current = utter;
        utter.rate = rateRef.current;
        utter.pitch = 1.0;
        utter.lang = "zh-CN";
        const chosen = voicesRef.current.find((v) => v.voiceURI === voiceURIRef.current);
        if (chosen) {
          utter.voice = chosen;
          if (chosen.lang) utter.lang = chosen.lang;
        }

        utter.onstart = () => {
          if (tokenRef.current !== token) return;
          setActiveIndex(index);
          setStatus("playing");
        };

        utter.onend = () => {
          if (tokenRef.current !== token) return;
          if (chunkIdx + 1 < chunks.length) {
            const sentencePauseMs = Math.round(90 / Math.max(0.8, rateRef.current));
            timerRef.current = window.setTimeout(() => {
              startChunk(chunkIdx + 1);
            }, sentencePauseMs);
          } else {
            pendingNextIndexRef.current = index + 1;
            const paraPauseMs = Math.round(300 / Math.max(0.8, rateRef.current));
            timerRef.current = window.setTimeout(() => {
              if (tokenRef.current !== token) return;
              pendingNextIndexRef.current = null;
              speakAt(index + 1, { fromNaturalAdvance: true });
            }, paraPauseMs);
          }
        };

        utter.onerror = (ev) => {
          if (tokenRef.current !== token) return;
          if (ev.error === "interrupted" || ev.error === "canceled") return;
          setError(`系统语音播放出错 (${ev.error})，可尝试切换音色或启用 AI 语音。`);
          setStatus("idle");
        };

        window.speechSynthesis.speak(utter);
      };

      setActiveIndex(index);
      setStatus("playing");

      // Avoid calling cancel() unnecessarily on natural transitions; when interrupting,
      // wait 60ms after cancel() so macOS/Chromium doesn't clip or drop the next utterance.
      if (options?.fromNaturalAdvance) {
        startChunk(0);
      } else {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        timerRef.current = window.setTimeout(() => {
          startChunk(0);
        }, 60);
      }
    },
    [
      supported,
      browserSpeechSupported,
      clearTimer,
      stopAudioElement,
      stop,
      ensureAudioElement,
      fetchAiClipUrl,
      makeClipCacheKey,
      prefetchAiCue,
      prefetchAiParagraph,
      resolveCuesForParagraph,
    ],
  );

  const play = useCallback(
    (startIndex?: number) => {
      if (!supported || paragraphsRef.current.length === 0) return;
      if (startIndex !== undefined) {
        speakAt(startIndex);
        return;
      }
      if (statusRef.current === "paused") {
        if (pendingNextIndexRef.current !== null) {
          const nextIdx = pendingNextIndexRef.current;
          pendingNextIndexRef.current = null;
          speakAt(nextIdx, { fromNaturalAdvance: true });
          return;
        }
        if (
          engineRef.current === "ai" &&
          audioRef.current &&
          audioRef.current.src &&
          !audioRef.current.ended
        ) {
          audioRef.current.playbackRate = rateRef.current;
          void audioRef.current
            .play()
            .then(() => {
              setStatus("playing");
              statusRef.current = "playing";
            })
            .catch(() => speakAt(activeIndexRef.current >= 0 ? activeIndexRef.current : 0));
          return;
        }
        if (engineRef.current === "browser" && browserSpeechSupported) {
          try {
            if (window.speechSynthesis.paused) {
              window.speechSynthesis.resume();
              setStatus("playing");
              statusRef.current = "playing";
              return;
            }
          } catch {
            // fallback below
          }
        }
        speakAt(activeIndexRef.current >= 0 ? activeIndexRef.current : 0);
        return;
      }
      speakAt(activeIndexRef.current >= 0 ? activeIndexRef.current : 0);
    },
    [supported, browserSpeechSupported, speakAt],
  );

  const pause = useCallback(() => {
    if (!supported || statusRef.current !== "playing") return;
    clearTimer();
    if (engineRef.current === "ai") {
      if (audioRef.current) {
        audioRef.current.pause();
        setStatus("paused");
        statusRef.current = "paused";
        return;
      }
      stop();
      return;
    }
    if (browserSpeechSupported) {
      try {
        window.speechSynthesis.pause();
        setStatus("paused");
        statusRef.current = "paused";
      } catch {
        stop();
      }
    }
  }, [supported, browserSpeechSupported, clearTimer, stop]);

  const togglePlayPause = useCallback(() => {
    if (statusRef.current === "playing") {
      pause();
    } else {
      play();
    }
  }, [pause, play]);

  const prevParagraph = useCallback(() => {
    const target = Math.max(0, (activeIndexRef.current >= 0 ? activeIndexRef.current : 0) - 1);
    speakAt(target);
  }, [speakAt]);

  const nextParagraph = useCallback(() => {
    const maxIdx = Math.max(0, paragraphsRef.current.length - 1);
    const target = Math.min(maxIdx, (activeIndexRef.current >= 0 ? activeIndexRef.current : 0) + 1);
    speakAt(target);
  }, [speakAt]);

  const setRate = useCallback(
    (nextRate: number) => {
      const clamped = Math.max(0.6, Math.min(2.0, Math.round(nextRate * 100) / 100));
      setRateState(clamped);
      rateRef.current = clamped;
      try {
        localStorage.setItem(RATE_STORAGE_KEY, String(clamped));
      } catch {
        // ignore
      }
      if (engineRef.current === "ai") {
        if (audioRef.current) {
          audioRef.current.playbackRate = clamped;
        }
        return;
      }
      if (statusRef.current === "playing" && activeIndexRef.current >= 0) {
        speakAt(activeIndexRef.current);
      }
    },
    [speakAt],
  );

  const setVoiceURI = useCallback(
    (nextURI: string) => {
      setVoiceURIState(nextURI);
      voiceURIRef.current = nextURI;
      try {
        localStorage.setItem(VOICE_STORAGE_KEY, nextURI);
      } catch {
        // ignore
      }
      if (engineRef.current === "browser" && statusRef.current === "playing" && activeIndexRef.current >= 0) {
        speakAt(activeIndexRef.current);
      }
    },
    [speakAt],
  );

  const setAiVoice = useCallback(
    (nextVoice: string) => {
      setAiVoiceState(nextVoice);
      aiVoiceRef.current = nextVoice;
      void api
        .saveTtsSettings({ voice: nextVoice })
        .then((updated) => {
          setTtsConfig(updated);
          ttsConfigRef.current = updated;
        })
        .catch(() => {
          // Non-fatal: in-session voice still applies
        });
      if (engineRef.current === "ai" && statusRef.current === "playing" && activeIndexRef.current >= 0) {
        speakAt(activeIndexRef.current);
      }
    },
    [speakAt],
  );

  const setEngine = useCallback(
    (nextEngine: SpeechEngine) => {
      if (nextEngine === engineRef.current) return;
      const wasPlaying = statusRef.current === "playing";
      const resumeIdx = activeIndexRef.current >= 0 ? activeIndexRef.current : 0;

      tokenRef.current += 1;
      clearTimer();
      stopAudioElement();
      if (browserSpeechSupported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      setError(null);
      setEngineState(nextEngine);
      engineRef.current = nextEngine;
      try {
        localStorage.setItem(ENGINE_STORAGE_KEY, nextEngine);
      } catch {
        // ignore
      }

      if (wasPlaying) {
        speakAt(resumeIdx);
      } else {
        setStatus("idle");
      }
    },
    [browserSpeechSupported, clearTimer, stopAudioElement, speakAt],
  );

  const setAutoNextChapter = useCallback((val: boolean) => {
    setAutoNextChapterState(val);
    autoNextRef.current = val;
    try {
      localStorage.setItem(AUTONEXT_STORAGE_KEY, val ? "1" : "0");
    } catch {
      // ignore
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  // Handle chapter switch: stop previous speech, or auto-start if triggered by auto-next
  useEffect(() => {
    if (lastChapterKeyRef.current !== chapterKey) {
      const fromAutoNext = pendingAutoPlayChapterRef.current !== null;
      lastChapterKeyRef.current = chapterKey;
      tokenRef.current += 1;
      clearTimer();
      stopAudioElement();
      if (browserSpeechSupported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (!fromAutoNext) {
        setStatus("idle");
        setActiveIndex(-1);
      }
    }
  }, [chapterKey, browserSpeechSupported, clearTimer, stopAudioElement]);

  // Once the new chapter's paragraphs arrive after an auto-next transition, resume reading from paragraph 0
  useEffect(() => {
    if (
      pendingAutoPlayChapterRef.current !== null &&
      pendingAutoPlayChapterRef.current !== chapterKey &&
      paragraphs.length > 0
    ) {
      pendingAutoPlayChapterRef.current = null;
      const timer = window.setTimeout(() => {
        speakAt(0, { fromNaturalAdvance: true });
      }, 260);
      return () => window.clearTimeout(timer);
    }
  }, [chapterKey, paragraphs, speakAt]);

  // Update lockscreen / OS MediaSession metadata & controls
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (status === "idle") return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: chapterTitle,
        artist: `${bookTitle} · 墨工坊听书`,
        album: bookTitle,
      });
      navigator.mediaSession.playbackState = status === "playing" ? "playing" : "paused";
      navigator.mediaSession.setActionHandler("play", () => play());
      navigator.mediaSession.setActionHandler("pause", () => pause());
      navigator.mediaSession.setActionHandler("stop", () => stop());
      navigator.mediaSession.setActionHandler("previoustrack", () => prevParagraph());
      navigator.mediaSession.setActionHandler("nexttrack", () => nextParagraph());
    } catch {
      // ignore unsupported MediaSession actions
    }
  }, [status, bookTitle, chapterTitle, play, pause, stop, prevParagraph, nextParagraph]);

  // Cleanup on unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      tokenRef.current += 1;
      utteranceRef.current = null;
      clearTimer();
      stopAudioElement();
      if (browserSpeechSupported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      for (const url of clipCacheRef.current.values()) {
        URL.revokeObjectURL(url);
      }
      clipCacheRef.current.clear();
    };
  }, [browserSpeechSupported, clearTimer, stopAudioElement]);

  const activeBrowserVoice = useMemo(
    () => voices.find((v) => v.voiceURI === voiceURI),
    [voices, voiceURI],
  );
  const browserVoiceQuality = useMemo(
    () => classifyBrowserVoice(activeBrowserVoice),
    [activeBrowserVoice],
  );
  const isRoboticBrowserVoice =
    engine === "browser" &&
    (browserVoiceQuality === "compact" || (voices.length > 0 && browserVoiceQuality === "unknown"));

  const aiVoiceOptions: TtsVoiceOption[] = useMemo(() => {
    if (!ttsConfig) return [];
    const preset = ttsConfig.presets.find((p) => p.id === ttsConfig.settings.presetId);
    const list = preset ? [...preset.suggestedVoices] : [];
    const active = aiVoice || ttsConfig.settings.voice;
    if (active && !list.some((o) => o.id === active)) {
      list.unshift({ id: active, label: `${active}（当前自定义音色）` });
    }
    return list;
  }, [ttsConfig, aiVoice]);

  const aiReady = Boolean(ttsConfig?.hasKey);

  return {
    supported,
    browserSpeechSupported,
    engine,
    setEngine,
    ttsConfig,
    refreshTtsConfig,
    aiReady,
    aiVoice,
    setAiVoice,
    aiVoiceOptions,
    loadingAudio,
    error,
    clearError,
    status,
    activeIndex,
    activeSpeaker,
    voices,
    browserVoiceQuality,
    isRoboticBrowserVoice,
    rate,
    setRate,
    voiceURI,
    setVoiceURI,
    autoNextChapter,
    setAutoNextChapter,
    play,
    pause,
    togglePlayPause,
    stop,
    jumpTo: (idx: number) => speakAt(idx),
    prevParagraph,
    nextParagraph,
  };
}
