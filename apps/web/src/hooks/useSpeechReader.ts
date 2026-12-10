import { useCallback, useEffect, useRef, useState } from "react";

export type SpeechStatus = "idle" | "playing" | "paused";

interface UseSpeechReaderOptions {
  bookTitle: string;
  chapterKey: string;
  chapterTitle: string;
  paragraphs: string[];
  hasNextChapter: boolean;
  onRequestNextChapter?: () => void;
}

const RATE_STORAGE_KEY = "sf_tts_rate";
const VOICE_STORAGE_KEY = "sf_tts_voice";
const AUTONEXT_STORAGE_KEY = "sf_tts_autonext";

function rankVoice(v: SpeechSynthesisVoice): number {
  const lang = (v.lang || "").toLowerCase();
  const name = (v.name || "").toLowerCase();
  let score = 0;
  if (lang === "zh-cn" || lang === "zh_cn") score += 100;
  else if (lang.startsWith("zh")) score += 70;
  if (name.includes("natural") || name.includes("online") || name.includes("enhanced") || name.includes("premium")) {
    score += 30;
  }
  if (name.includes("xiaoxiao") || name.includes("yunxi") || name.includes("tingting") || name.includes("meijia")) {
    score += 20;
  }
  if (v.localService) score += 5;
  return score;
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

export function useSpeechReader({
  bookTitle,
  chapterKey,
  chapterTitle,
  paragraphs,
  hasNextChapter,
  onRequestNextChapter,
}: UseSpeechReaderOptions) {
  const supported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";

  const [status, setStatus] = useState<SpeechStatus>("idle");
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [rate, setRateState] = useState<number>(() => loadSavedNumber(RATE_STORAGE_KEY, 1.1));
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

  // Generation counter cancels callbacks from outdated utterances.
  const tokenRef = useRef(0);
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

  const pendingAutoPlayChapterRef = useRef<string | null>(null);
  const lastChapterKeyRef = useRef(chapterKey);

  // Load available browser/OS speech voices
  useEffect(() => {
    if (!supported) return;
    const synth = window.speechSynthesis;
    const load = () => {
      const list = synth.getVoices();
      if (list.length === 0) return;
      const sorted = [...list].sort((a, b) => rankVoice(b) - rankVoice(a));
      setVoices(sorted);
      setVoiceURIState((prev) => {
        if (prev && sorted.some((v) => v.voiceURI === prev)) return prev;
        const best = sorted[0];
        return best ? best.voiceURI : "";
      });
    };
    load();
    synth.addEventListener?.("voiceschanged", load);
    return () => {
      synth.removeEventListener?.("voiceschanged", load);
    };
  }, [supported]);

  const stop = useCallback(() => {
    tokenRef.current += 1;
    pendingAutoPlayChapterRef.current = null;
    if (supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setStatus("idle");
    setActiveIndex(-1);
  }, [supported]);

  const speakAt = useCallback(
    (index: number) => {
      if (!supported) return;
      const list = paragraphsRef.current;
      if (list.length === 0) return;

      if (index < 0) index = 0;
      if (index >= list.length) {
        if (autoNextRef.current && hasNextRef.current && onNextChapterRef.current) {
          pendingAutoPlayChapterRef.current = lastChapterKeyRef.current;
          tokenRef.current += 1;
          window.speechSynthesis.cancel();
          setStatus("playing");
          setActiveIndex(-1);
          onNextChapterRef.current();
          return;
        }
        stop();
        return;
      }

      const text = list[index]?.trim() ?? "";
      if (!text) {
        speakAt(index + 1);
        return;
      }

      const token = ++tokenRef.current;
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }

      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = rateRef.current;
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
        speakAt(index + 1);
      };

      utter.onerror = (ev) => {
        if (tokenRef.current !== token) return;
        // "interrupted" / "canceled" are normal when skipping paragraphs
        if (ev.error === "interrupted" || ev.error === "canceled") return;
        setStatus("idle");
      };

      setActiveIndex(index);
      setStatus("playing");
      window.speechSynthesis.speak(utter);
    },
    [supported, stop],
  );

  const play = useCallback(
    (startIndex?: number) => {
      if (!supported || paragraphsRef.current.length === 0) return;
      if (startIndex !== undefined) {
        speakAt(startIndex);
        return;
      }
      if (statusRef.current === "paused") {
        try {
          if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
            setStatus("playing");
            return;
          }
        } catch {
          // fallback below
        }
        speakAt(activeIndexRef.current >= 0 ? activeIndexRef.current : 0);
        return;
      }
      speakAt(activeIndexRef.current >= 0 ? activeIndexRef.current : 0);
    },
    [supported, speakAt],
  );

  const pause = useCallback(() => {
    if (!supported || statusRef.current !== "playing") return;
    try {
      window.speechSynthesis.pause();
      setStatus("paused");
    } catch {
      stop();
    }
  }, [supported, stop]);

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
      const clamped = Math.max(0.6, Math.min(2.0, Math.round(nextRate * 10) / 10));
      setRateState(clamped);
      rateRef.current = clamped;
      try {
        localStorage.setItem(RATE_STORAGE_KEY, String(clamped));
      } catch {
        // ignore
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
      if (statusRef.current === "playing" && activeIndexRef.current >= 0) {
        speakAt(activeIndexRef.current);
      }
    },
    [speakAt],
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

  // Handle chapter switch: stop previous speech, or auto-start if triggered by auto-next
  useEffect(() => {
    if (lastChapterKeyRef.current !== chapterKey) {
      const fromAutoNext = pendingAutoPlayChapterRef.current !== null;
      lastChapterKeyRef.current = chapterKey;
      tokenRef.current += 1;
      if (supported) {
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
  }, [chapterKey, supported]);

  // Once the new chapter's paragraphs arrive after an auto-next transition, resume reading from paragraph 0
  useEffect(() => {
    if (
      pendingAutoPlayChapterRef.current !== null &&
      pendingAutoPlayChapterRef.current !== chapterKey &&
      paragraphs.length > 0
    ) {
      pendingAutoPlayChapterRef.current = null;
      const timer = window.setTimeout(() => {
        speakAt(0);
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
    return () => {
      tokenRef.current += 1;
      if (supported) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [supported]);

  return {
    supported,
    status,
    activeIndex,
    voices,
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
    jumpTo: speakAt,
    prevParagraph,
    nextParagraph,
  };
}
