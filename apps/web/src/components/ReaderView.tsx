import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileCheck2,
  GitCompareArrows,
  Headphones,
  Image as ImageIcon,
  List,
  Loader2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Sun,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api";
import { formatBrowserVoiceLabel, useSpeechReader } from "../hooks/useSpeechReader";
import {
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
  saveLocalReadingProgress,
} from "../readingProgress";
import type {
  ChapterDetail,
  ChapterListItem,
  FontSize,
  LintReport,
  ReadingProgress,
  ReadingTheme,
} from "../types";
import { BookSearchModal } from "./BookSearchModal";
import { MediaStudioModal } from "./MediaStudioModal";
import { ModelSettingsModal } from "./ModelSettingsModal";
import { TextDiffModal } from "./TextDiffModal";

interface ReaderViewProps {
  slug: string;
  title: string;
  chapters: ChapterListItem[];
  selectedChapter: number;
  onSelectChapter: (num: number) => void;
  initialReadingProgress?: ReadingProgress | null;
  skipRestoreOnMount?: boolean;
  theme: ReadingTheme;
  onThemeChange: (t: ReadingTheme) => void;
  fontSize: FontSize;
  onFontSizeChange: (f: FontSize) => void;
  onChapterEdited: () => void;
}

const THEME_CLASSES: Record<ReadingTheme, { bg: string; card: string; text: string; muted: string; border: string }> = {
  light: {
    bg: "bg-stone-50",
    card: "bg-white",
    text: "text-stone-900",
    muted: "text-stone-500",
    border: "border-stone-200",
  },
  sepia: {
    bg: "bg-[#f4ecd8]",
    card: "bg-[#fbf6ea]",
    text: "text-[#3d3122]",
    muted: "text-[#7c6a53]",
    border: "border-[#e3d5b8]",
  },
  dark: {
    bg: "bg-stone-950",
    card: "bg-stone-900",
    text: "text-stone-100",
    muted: "text-stone-400",
    border: "border-stone-800",
  },
};

const FONT_SIZE_CLASS: Record<FontSize, string> = {
  sm: "text-[16px]",
  md: "text-[18px]",
  lg: "text-[20px]",
};

const SPEECH_RATES = [0.8, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

function renderParagraphWithHighlight(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const tokens = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return text;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="rounded bg-amber-300/85 px-0.5 text-stone-950">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export function ReaderView({
  slug,
  title,
  chapters,
  selectedChapter,
  onSelectChapter,
  initialReadingProgress,
  skipRestoreOnMount = false,
  theme,
  onThemeChange,
  fontSize,
  onFontSizeChange,
  onChapterEdited,
}: ReaderViewProps) {
  const [detail, setDetail] = useState<ChapterDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [showTocMobile, setShowTocMobile] = useState(false);
  const [tocFilter, setTocFilter] = useState("");
  const [collapsedVolumes, setCollapsedVolumes] = useState<Record<number, boolean>>({});
  const [showTocDesktop, setShowTocDesktop] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sf_toc_open") !== "0";
    } catch {
      return true;
    }
  });
  const [showInspector, setShowInspector] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [editLint, setEditLint] = useState<LintReport | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [showReviseBox, setShowReviseBox] = useState(false);
  const [reviseNote, setReviseNote] = useState("");
  const [reviseMode, setReviseMode] = useState<"polish" | "rewrite">("polish");
  const [revising, setRevising] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [justManualSaved, setJustManualSaved] = useState(false);

  // New reader capabilities: search, diff, chapter illustrations, TTS audio mode
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [highlightQuery, setHighlightQuery] = useState("");
  const [showDiffModal, setShowDiffModal] = useState(false);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [showImageSettingsModal, setShowImageSettingsModal] = useState(false);
  const [showTtsSettingsModal, setShowTtsSettingsModal] = useState(false);
  const [dismissedVoiceTip, setDismissedVoiceTip] = useState(false);
  const [showAudioBar, setShowAudioBar] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Reading progress memory state
  const [scrollPercent, setScrollPercent] = useState(0);
  const [maxChapterRead, setMaxChapterRead] = useState<number>(() => {
    const merged = resolveLatestReadingProgress(
      initialReadingProgress,
      loadLocalReadingProgress(slug),
    );
    return merged?.maxChapterRead ?? 0;
  });
  const [restoredBanner, setRestoredBanner] = useState<{
    chapterNumber: number;
    scrollPercent: number;
  } | null>(null);

  const paragraphRefs = useRef<Array<HTMLParagraphElement | null>>([]);
  const readyToTrackRef = useRef(false);
  const shouldRestoreRef = useRef(!skipRestoreOnMount);
  const restoredChapterKeyRef = useRef<string | null>(null);
  const lastSavedSigRef = useRef<string>("");
  const serverSyncTimerRef = useRef<number | null>(null);
  const restoredBannerTimerRef = useRef<number | null>(null);
  const latestProgressPayloadRef = useRef<{
    chapterNumber: number;
    chapterTitle?: string;
    scrollPercent: number;
    paragraphIndex: number;
    audioParagraphIndex?: number;
    maxChapterRead?: number;
  } | null>(null);
  const detailRef = useRef<ChapterDetail | null>(null);
  detailRef.current = detail;
  const slugRef = useRef(slug);
  slugRef.current = slug;
  const selectedChapterRef = useRef(selectedChapter);
  selectedChapterRef.current = selectedChapter;
  const hasChapters = chapters.length > 0;
  const isEditDirty =
    editing &&
    detail !== null &&
    (editBody !== detail.body || editTitle.trim() !== detail.title);
  const palette = THEME_CLASSES[theme];

  const reloadChapter = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const toggleTocDesktop = useCallback(() => {
    setShowTocDesktop((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sf_toc_open", next ? "1" : "0");
      } catch {
        // Ignore storage write errors (e.g. private browsing quota)
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!selectedChapter || !hasChapters) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setEditing(false);
    setEditLint(null);
    setSaveMessage(null);
    api
      .getChapter(slug, selectedChapter)
      .then((d) => {
        if (!cancelled) {
          setDetail(d);
          setEditTitle(d.title);
          setEditBody(d.body);
        }
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, selectedChapter, hasChapters, reloadNonce]);

  // Global shortcuts: Cmd+K / Ctrl+K for cross-chapter search, Cmd+\ / Ctrl+\ for TOC sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowSearchModal(true);
      } else if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === "\\" || e.code === "Backslash")
      ) {
        e.preventDefault();
        if (window.matchMedia("(min-width: 1024px)").matches) {
          toggleTocDesktop();
        } else {
          setShowTocMobile((v) => !v);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleTocDesktop]);

  const currentIdx = chapters.findIndex((c) => c.chapterNumber === selectedChapter);
  const prevCh = currentIdx > 0 ? chapters[currentIdx - 1] : null;
  const nextCh = currentIdx >= 0 && currentIdx < chapters.length - 1 ? chapters[currentIdx + 1] : null;

  const paragraphs = useMemo(
    () =>
      (detail?.body ?? "")
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean),
    [detail?.body],
  );
  const paragraphsCountRef = useRef(paragraphs.length);
  paragraphsCountRef.current = paragraphs.length;

  const detectCurrentPosition = useCallback((): { paragraphIndex: number; scrollPercent: number } => {
    const count = paragraphsCountRef.current;
    const scrollY = window.scrollY;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    if (scrollY < 40) {
      return { paragraphIndex: 0, scrollPercent: 0 };
    }

    const pct =
      maxScroll <= 20
        ? 100
        : scrollY >= maxScroll - 24
          ? 100
          : Math.max(0, Math.min(100, Math.round((scrollY / maxScroll) * 100)));

    let paragraphIndex = 0;
    const headerOffset = 128;
    for (let i = 0; i < count; i++) {
      const el = paragraphRefs.current[i];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom > headerOffset) {
        paragraphIndex = i;
        break;
      }
      paragraphIndex = i;
    }

    return { paragraphIndex, scrollPercent: pct };
  }, []);

  const persistProgress = useCallback(
    (
      payload: {
        chapterNumber: number;
        chapterTitle?: string;
        scrollPercent: number;
        paragraphIndex: number;
        audioParagraphIndex?: number;
      },
      options?: { immediateServer?: boolean; keepalive?: boolean },
    ) => {
      const sig = `${slug}:${payload.chapterNumber}:${payload.paragraphIndex}:${payload.scrollPercent}:${payload.audioParagraphIndex ?? ""}`;
      if (!options?.immediateServer && lastSavedSigRef.current === sig) return;
      lastSavedSigRef.current = sig;

      const saved = saveLocalReadingProgress(slug, payload);
      setMaxChapterRead((prev) => Math.max(prev, saved.maxChapterRead));
      const reqBody = {
        chapterNumber: saved.chapterNumber,
        chapterTitle: saved.chapterTitle,
        scrollPercent: saved.scrollPercent,
        paragraphIndex: saved.paragraphIndex,
        audioParagraphIndex: saved.audioParagraphIndex,
        maxChapterRead: saved.maxChapterRead,
      };
      latestProgressPayloadRef.current = reqBody;

      if (serverSyncTimerRef.current !== null) {
        window.clearTimeout(serverSyncTimerRef.current);
        serverSyncTimerRef.current = null;
      }

      const syncToServer = (
        bodyPayload: Parameters<typeof api.saveReadingProgress>[1],
        keepalive?: boolean,
      ) => {
        void api
          .saveReadingProgress(slug, bodyPayload, { keepalive })
          .then((res) => {
            if (res?.readingProgress?.updatedAt) {
              saveLocalReadingProgress(slug, res.readingProgress);
            }
          })
          .catch(() => {});
      };

      if (options?.immediateServer) {
        syncToServer(reqBody, options.keepalive);
      } else {
        serverSyncTimerRef.current = window.setTimeout(() => {
          serverSyncTimerRef.current = null;
          if (latestProgressPayloadRef.current) {
            syncToServer(latestProgressPayloadRef.current);
          }
        }, 650);
      }
    },
    [slug],
  );

  const navigateToChapter = useCallback(
    (num: number, nextTitle?: string) => {
      if (
        num !== selectedChapter &&
        isEditDirty &&
        !window.confirm("当前章节有未保存的手改内容，确定放弃修改并切换章节吗？")
      ) {
        return;
      }
      shouldRestoreRef.current = false;
      if (num !== selectedChapter) {
        readyToTrackRef.current = false;
      }
      setRestoredBanner(null);
      setScrollPercent(0);
      persistProgress(
        {
          chapterNumber: num,
          chapterTitle: nextTitle,
          scrollPercent: 0,
          paragraphIndex: 0,
        },
        { immediateServer: true },
      );
      if (num !== selectedChapter) {
        onSelectChapter(num);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [selectedChapter, onSelectChapter, persistProgress],
  );

  // Reset restoration state when switching to a different novel
  useEffect(() => {
    shouldRestoreRef.current = !skipRestoreOnMount;
    restoredChapterKeyRef.current = null;
    readyToTrackRef.current = false;
    lastSavedSigRef.current = "";
    setRestoredBanner(null);
    const merged = resolveLatestReadingProgress(
      initialReadingProgress,
      loadLocalReadingProgress(slug),
    );
    setMaxChapterRead(merged?.maxChapterRead ?? 0);
  }, [slug, skipRestoreOnMount]);

  // Restore saved reading position once chapter content finishes loading
  useEffect(() => {
    if (loading || !detail || detail.chapterNumber !== selectedChapter) {
      readyToTrackRef.current = false;
      return;
    }

    let cancelled = false;
    const merged = resolveLatestReadingProgress(
      initialReadingProgress,
      loadLocalReadingProgress(slug),
    );
    if (merged) {
      setMaxChapterRead((prev) => Math.max(prev, merged.maxChapterRead));
    }

    const chKey = `${slug}:${detail.chapterNumber}`;
    const shouldRestore =
      shouldRestoreRef.current &&
      restoredChapterKeyRef.current !== chKey &&
      !highlightQuery.trim() &&
      Boolean(
        merged &&
          merged.chapterNumber === detail.chapterNumber &&
          (merged.paragraphIndex > 0 || merged.scrollPercent >= 3),
      );

    if (shouldRestore && merged) {
      shouldRestoreRef.current = false;
      restoredChapterKeyRef.current = chKey;

      let raf2 = 0;
      let settleTimer = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          if (cancelled) return;
          const targetIdx = Math.min(
            Math.max(0, merged.paragraphIndex),
            Math.max(0, paragraphs.length - 1),
          );
          const targetEl = paragraphRefs.current[targetIdx];
          if (targetEl && merged.paragraphIndex > 0) {
            const top = Math.max(0, targetEl.getBoundingClientRect().top + window.scrollY - 128);
            window.scrollTo({ top, behavior: "auto" });
          } else if (merged.scrollPercent > 0) {
            const maxScroll = Math.max(
              0,
              document.documentElement.scrollHeight - window.innerHeight,
            );
            window.scrollTo({
              top: Math.round((merged.scrollPercent / 100) * maxScroll),
              behavior: "auto",
            });
          }
          setScrollPercent(merged.scrollPercent);
          setRestoredBanner({
            chapterNumber: detail.chapterNumber,
            scrollPercent: merged.scrollPercent,
          });
          if (restoredBannerTimerRef.current !== null) {
            window.clearTimeout(restoredBannerTimerRef.current);
          }
          restoredBannerTimerRef.current = window.setTimeout(() => {
            setRestoredBanner(null);
          }, 4500);

          settleTimer = window.setTimeout(() => {
            if (!cancelled) {
              readyToTrackRef.current = true;
            }
          }, 220);
        });
      });

      return () => {
        cancelled = true;
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
        window.clearTimeout(settleTimer);
      };
    }

    shouldRestoreRef.current = false;
    setScrollPercent(0);
    if (!merged || merged.chapterNumber !== detail.chapterNumber) {
      persistProgress({
        chapterNumber: detail.chapterNumber,
        chapterTitle: detail.title,
        scrollPercent: 0,
        paragraphIndex: 0,
      });
    }
    const timer = window.setTimeout(() => {
      if (!cancelled) {
        readyToTrackRef.current = true;
      }
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loading, detail, selectedChapter, slug, initialReadingProgress, highlightQuery, paragraphs.length, persistProgress]);

  // Continuously track scroll reading progress (trailing debounce) and flush on hide / unmount
  useEffect(() => {
    let rafId = 0;
    let localSaveTimer: number | null = null;

    const handleScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const currentDetail = detailRef.current;
        if (!currentDetail || currentDetail.chapterNumber !== selectedChapter || editing) return;
        const pos = detectCurrentPosition();
        setScrollPercent(pos.scrollPercent);
        if (!readyToTrackRef.current) return;

        // Stage latest verified in-DOM reading position immediately so rapid tab switches within 220ms can flush it
        latestProgressPayloadRef.current = {
          chapterNumber: currentDetail.chapterNumber,
          chapterTitle: currentDetail.title,
          scrollPercent: pos.scrollPercent,
          paragraphIndex: pos.paragraphIndex,
          maxChapterRead: Math.max(maxChapterRead, currentDetail.chapterNumber),
        };

        if (localSaveTimer !== null) {
          window.clearTimeout(localSaveTimer);
        }
        localSaveTimer = window.setTimeout(() => {
          localSaveTimer = null;
          const activeDetail = detailRef.current;
          if (
            !readyToTrackRef.current ||
            !activeDetail ||
            activeDetail.chapterNumber !== selectedChapter ||
            editing
          ) {
            return;
          }
          const settled = detectCurrentPosition();
          setScrollPercent(settled.scrollPercent);
          persistProgress({
            chapterNumber: activeDetail.chapterNumber,
            chapterTitle: activeDetail.title,
            scrollPercent: settled.scrollPercent,
            paragraphIndex: settled.paragraphIndex,
          });
        }, 220);
      });
    };

    const flushNow = () => {
      if (localSaveTimer !== null) {
        window.clearTimeout(localSaveTimer);
        localSaveTimer = null;
        if (latestProgressPayloadRef.current) {
          saveLocalReadingProgress(slug, latestProgressPayloadRef.current);
          void api
            .saveReadingProgress(slug, latestProgressPayloadRef.current, { keepalive: true })
            .catch(() => {});
        }
      }
      const currentDetail = detailRef.current;
      if (!readyToTrackRef.current || !currentDetail || currentDetail.chapterNumber !== selectedChapter || editing) {
        return;
      }
      const pos = detectCurrentPosition();
      persistProgress(
        {
          chapterNumber: currentDetail.chapterNumber,
          chapterTitle: currentDetail.title,
          scrollPercent: pos.scrollPercent,
          paragraphIndex: pos.paragraphIndex,
        },
        { immediateServer: true, keepalive: true },
      );
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushNow();
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("pagehide", flushNow);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (localSaveTimer !== null) {
        window.clearTimeout(localSaveTimer);
        localSaveTimer = null;
        if (latestProgressPayloadRef.current) {
          saveLocalReadingProgress(slug, latestProgressPayloadRef.current);
          void api
            .saveReadingProgress(slug, latestProgressPayloadRef.current, { keepalive: true })
            .catch(() => {});
        }
      }
      if (restoredBannerTimerRef.current !== null) {
        window.clearTimeout(restoredBannerTimerRef.current);
        restoredBannerTimerRef.current = null;
      }
      // On React unmount, the DOM may already be torn down (clamping window.scrollY to 0).
      // Only flush the last verified in-DOM progress if a debounced server sync is pending.
      if (serverSyncTimerRef.current !== null) {
        window.clearTimeout(serverSyncTimerRef.current);
        serverSyncTimerRef.current = null;
        if (latestProgressPayloadRef.current) {
          void api
            .saveReadingProgress(slug, latestProgressPayloadRef.current, { keepalive: true })
            .catch(() => {});
        }
      }
    };
  }, [slug, selectedChapter, editing, detectCurrentPosition, persistProgress]);

  const handleRequestNextChapter = useCallback(() => {
    if (nextCh) {
      navigateToChapter(nextCh.chapterNumber, nextCh.title);
    }
  }, [nextCh, navigateToChapter]);

  const speech = useSpeechReader({
    bookTitle: title,
    chapterKey: `${slug}:${detail?.chapterNumber ?? selectedChapter}`,
    chapterTitle: detail ? `第${detail.chapterNumber}章 ${detail.title}` : `第${selectedChapter}章`,
    paragraphs,
    hasNextChapter: Boolean(nextCh),
    onRequestNextChapter: handleRequestNextChapter,
  });

  // Auto-scroll to currently spoken paragraph and sync audiobook paragraph into reading progress
  useEffect(() => {
    if (speech.activeIndex >= 0 && speech.status !== "idle") {
      const el = paragraphRefs.current[speech.activeIndex];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      const currentDetail = detailRef.current;
      if (currentDetail && currentDetail.chapterNumber === selectedChapter && paragraphs.length > 0) {
        const pct = Math.min(100, Math.round(((speech.activeIndex + 1) / paragraphs.length) * 100));
        setScrollPercent(pct);
        persistProgress({
          chapterNumber: currentDetail.chapterNumber,
          chapterTitle: currentDetail.title,
          scrollPercent: pct,
          paragraphIndex: speech.activeIndex,
          audioParagraphIndex: speech.activeIndex,
        });
      }
    }
  }, [speech.activeIndex, speech.status, selectedChapter, paragraphs.length, persistProgress]);

  // Auto-scroll to first search match when jumping from BookSearchModal
  useEffect(() => {
    if (!highlightQuery.trim() || loading || paragraphs.length === 0) return;
    const firstToken = highlightQuery.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (!firstToken) return;
    const hitIdx = paragraphs.findIndex((p) => p.toLowerCase().includes(firstToken));
    if (hitIdx >= 0) {
      const timer = window.setTimeout(() => {
        paragraphRefs.current[hitIdx]?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [highlightQuery, loading, detail?.chapterNumber, paragraphs]);

  const highlightMatchParagraphs = useMemo(() => {
    const q = highlightQuery.trim().toLowerCase();
    if (!q) return 0;
    const tokens = q.split(/\s+/).filter(Boolean);
    return paragraphs.filter((p) => {
      const lower = p.toLowerCase();
      return tokens.some((t) => lower.includes(t));
    }).length;
  }, [highlightQuery, paragraphs]);

  const handleSaveEdit = async () => {
    if (!detail) return;
    const targetSlug = slug;
    const targetChapterNum = detail.chapterNumber;
    const nextTitle = editTitle.trim();
    const nextBody = editBody;
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await api.saveChapter(targetSlug, targetChapterNum, {
        title: nextTitle,
        body: nextBody,
      });
      if (slugRef.current !== targetSlug || selectedChapterRef.current !== targetChapterNum) {
        return;
      }
      setDetail({ ...detail, title: nextTitle, body: nextBody, hasDiff: true });
      setEditLint(res.lintReport);
      setEditing(false);
      setJustManualSaved(true);
      setSaveMessage(`已保存，实时双向 Linter 得分：${res.lintReport.score}/100 (${res.lintReport.verdict})`);
      onChapterEdited();
    } catch (err) {
      if (slugRef.current === targetSlug && selectedChapterRef.current === targetChapterNum) {
        setSaveMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDirectorRevise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !reviseNote.trim()) return;
    setRevising(true);
    setSaveMessage(null);
    try {
      await api.reviseChapter(slug, detail.chapterNumber, {
        instruction: reviseNote.trim(),
        mode: reviseMode,
      });
      setShowReviseBox(false);
      setReviseNote("");
      setSaveMessage(
        `已提交第 ${detail.chapterNumber} 章${reviseMode === "polish" ? "定点精修" : "带意见重写"}任务，可在「自动创作」查看实时流，完成后自动刷新。`,
      );
      onChapterEdited();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setRevising(false);
    }
  };

  const handleResyncState = async () => {
    if (!detail) return;
    setResyncing(true);
    try {
      await api.resyncChapter(slug, detail.chapterNumber);
      setJustManualSaved(false);
      setSaveMessage(`已启动第 ${detail.chapterNumber} 章记忆账本重同步（Archivist），完成后自动更新。`);
      onChapterEdited();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setResyncing(false);
    }
  };

  const volumeGroups = useMemo(() => {
    const q = tocFilter.trim().toLowerCase();
    const filtered = q
      ? chapters.filter(
          (ch) =>
            String(ch.chapterNumber).includes(q) ||
            ch.title.toLowerCase().includes(q) ||
            `第${ch.chapterNumber}章`.includes(q),
        )
      : chapters;
    const map = new Map<number, ChapterListItem[]>();
    for (const ch of filtered) {
      const v = ch.volumeNumber || 1;
      const arr = map.get(v) ?? [];
      arr.push(ch);
      map.set(v, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [chapters, tocFilter]);

  if (chapters.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
        <FileCheck2 className="mb-3 h-10 w-10 text-stone-400" />
        <p className="text-base font-medium text-stone-700">《{title}》尚未生成章节</p>
        <p className="mt-1 text-sm text-stone-500">
          切换到「自动创作」标签页，点击「开始生成」即可边生成边实时追更阅读。
        </p>
      </div>
    );
  }

  const activeLint = editLint ?? detail?.review?.postPolishLint ?? detail?.review?.prePolishLint;

  const useVolumeGrouping = volumeGroups.length > 1 || chapters.length > 30;
  const activeVolumeNumber =
    chapters.find((c) => c.chapterNumber === selectedChapter)?.volumeNumber ?? 1;

  const renderChapterTocButton = (ch: ChapterListItem) => {
    const active = ch.chapterNumber === selectedChapter;
    const alreadyRead = !active && maxChapterRead > 0 && ch.chapterNumber <= maxChapterRead;
    return (
      <button
        key={ch.chapterNumber}
        type="button"
        onClick={() => {
          navigateToChapter(ch.chapterNumber, ch.title);
          setShowTocMobile(false);
        }}
        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
          active
            ? "bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-400"
            : alreadyRead
              ? `${palette.muted} hover:bg-stone-500/10`
              : `${palette.text} hover:bg-stone-500/10`
        }`}
      >
        <span className="flex min-w-0 items-center truncate pr-2">
          {alreadyRead && (
            <span
              className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/70"
              title="已读"
            />
          )}
          <span className="truncate">
            <span className={`mr-1.5 text-xs ${palette.muted}`}>第{ch.chapterNumber}章</span>
            {ch.title}
          </span>
        </span>
        {ch.finalScore !== null && (
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
              ch.finalScore >= 88
                ? "bg-emerald-500/15 text-emerald-700"
                : "bg-stone-500/10 text-stone-500"
            }`}
          >
            {ch.finalScore}
          </span>
        )}
      </button>
    );
  };

  const renderTocList = () => (
    <div className="space-y-1 p-2">
      {chapters.length > 15 && (
        <div className="px-1 pb-1.5">
          <input
            value={tocFilter}
            onChange={(e) => setTocFilter(e.target.value)}
            placeholder="快速定位章号或章名…"
            className={`w-full rounded-lg border px-2.5 py-1.5 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
          />
        </div>
      )}
      {!useVolumeGrouping ? (
        volumeGroups.flatMap(([, list]) => list.map(renderChapterTocButton))
      ) : (
        <div className="space-y-1.5">
          {volumeGroups.map(([volNum, list]) => {
            const defaultCollapsed =
              tocFilter.trim() === "" &&
              volumeGroups.length > 3 &&
              volNum !== activeVolumeNumber;
            const isCollapsed =
              tocFilter.trim() === "" && (collapsedVolumes[volNum] ?? defaultCollapsed);
            const firstCh = list[0]?.chapterNumber ?? 1;
            const lastCh = list[list.length - 1]?.chapterNumber ?? firstCh;
            return (
              <div key={volNum} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedVolumes((prev) => ({ ...prev, [volNum]: !isCollapsed }))
                  }
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold transition hover:bg-stone-500/10 ${palette.muted}`}
                >
                  <span className="inline-flex items-center gap-1">
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    第 {volNum} 卷（{firstCh}–{lastCh} 章）
                  </span>
                  <span className="text-[10px] opacity-75">{list.length} 章</span>
                </button>
                {!isCollapsed && (
                  <div className="space-y-0.5 pl-1">{list.map(renderChapterTocButton)}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className={`flex min-h-[calc(100vh-3.5rem)] items-start ${palette.bg} ${palette.text} transition-colors`}>
      {/* Desktop TOC Sidebar (pinned independently while reading, collapsible) */}
      <aside
        id="reader-toc-sidebar"
        aria-hidden={!showTocDesktop}
        className={`hidden shrink-0 self-start overflow-hidden lg:sticky lg:top-14 lg:flex lg:h-[calc(100vh-3.5rem)] lg:flex-col lg:transition-[width,opacity,visibility] lg:duration-200 lg:ease-out ${
          showTocDesktop
            ? `visible w-72 border-r opacity-100 ${palette.border}`
            : "invisible pointer-events-none w-0 border-r-0 opacity-0"
        } ${palette.card}`}
      >
        <div className="flex h-full w-72 flex-col overflow-y-auto">
          <div
            className={`sticky top-0 z-10 flex shrink-0 items-center justify-between gap-1.5 border-b px-3 py-3 ${palette.border} ${palette.card}`}
          >
            <span className={`truncate text-xs font-semibold uppercase tracking-wider ${palette.muted}`}>
              目录（{chapters.length} 章）
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              <a
                href={api.exportUrl(slug, "epub")}
                className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-500/25"
                title="导出标准 EPUB 3 电子书（Apple Books / Kindle / 微信读书）"
              >
                <Download className="h-3.5 w-3.5" />
                EPUB
              </a>
              <a
                href={api.exportUrl(slug, "txt")}
                className={`inline-flex items-center rounded px-1.5 py-1 text-xs hover:bg-stone-500/10 ${palette.muted}`}
                title="导出整本 TXT"
              >
                TXT
              </a>
              <a
                href={api.exportUrl(slug, "md")}
                className={`inline-flex items-center rounded px-1.5 py-1 text-xs hover:bg-stone-500/10 ${palette.muted}`}
                title="导出整本 Markdown"
              >
                MD
              </a>
              <button
                type="button"
                onClick={toggleTocDesktop}
                aria-controls="reader-toc-sidebar"
                aria-expanded={showTocDesktop}
                aria-label="收起目录"
                title="收起目录 (⌘\ / Ctrl+\)"
                className={`ml-0.5 rounded-lg p-1 transition hover:bg-stone-500/10 ${palette.muted}`}
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>
          </div>
          {renderTocList()}
        </div>
      </aside>

      {/* Main Reading Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Reading Toolbar */}
        <div
          className={`sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 backdrop-blur ${palette.border} ${palette.card}/95`}
        >
          {/* Thin live chapter scroll progress bar */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-transparent">
            <div
              className="h-full bg-amber-500/80 transition-[width] duration-150"
              style={{ width: `${scrollPercent}%` }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTocMobile(true)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium lg:hidden ${palette.border}`}
            >
              <List className="h-4 w-4" />
              目录
            </button>
            {!showTocDesktop && (
              <button
                type="button"
                onClick={toggleTocDesktop}
                aria-controls="reader-toc-sidebar"
                aria-expanded={false}
                aria-label="展开目录"
                title="展开目录 (⌘\ / Ctrl+\)"
                className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 lg:inline-flex ${palette.border}`}
              >
                <PanelLeftOpen className="h-4 w-4" />
                目录
              </button>
            )}
            <span className={`text-xs ${palette.muted}`}>
              第 {selectedChapter} / {chapters.length} 章
              {detail?.summary && ` · ${detail.summary.wordCount} 字`}
              {detail && !editing && ` · ${scrollPercent}%`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Cross-chapter Search */}
            <button
              type="button"
              onClick={() => setShowSearchModal(true)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 ${palette.border}`}
              title="全书跨章检索 (⌘K / Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">搜全书</span>
              <kbd className={`hidden rounded border px-1 text-[10px] xl:inline ${palette.border} ${palette.muted}`}>
                ⌘K
              </kbd>
            </button>

            {/* Audio Book / TTS Speech Mode */}
            {speech.supported && (
              <button
                type="button"
                onClick={() => {
                  if (!showAudioBar) {
                    setShowAudioBar(true);
                    if (speech.status === "idle" && paragraphs.length > 0) {
                      const visibleIdx = detectCurrentPosition().paragraphIndex;
                      const saved = resolveLatestReadingProgress(
                        initialReadingProgress,
                        loadLocalReadingProgress(slug),
                      );
                      const savedAudioIdx =
                        saved &&
                        saved.chapterNumber === selectedChapter &&
                        saved.audioParagraphIndex !== undefined &&
                        saved.audioParagraphIndex < paragraphs.length
                          ? saved.audioParagraphIndex
                          : 0;
                      const startIdx = visibleIdx > 0 ? visibleIdx : savedAudioIdx;
                      speech.play(Math.min(startIdx, paragraphs.length - 1));
                    }
                  } else {
                    speech.stop();
                    setShowAudioBar(false);
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${palette.border} ${
                  showAudioBar || speech.status === "playing"
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "hover:bg-stone-500/10"
                }`}
                title="AI 语音听书模式（逐段高亮跟读，支持手机与桌面）"
              >
                <Headphones className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {speech.status === "playing" ? "听书中" : "听书"}
                </span>
              </button>
            )}

            {/* Chapter Illustration */}
            {detail && (
              <button
                type="button"
                onClick={() => setShowMediaModal(true)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 ${palette.border} ${
                  detail.illustration ? "border-amber-400/70 text-amber-700" : ""
                }`}
                title="为本章生成 AI 场景插画或上传本地插图（自动嵌入 EPUB）"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{detail.illustration ? "插画" : "配插画"}</span>
              </button>
            )}

            {/* LineEditor / Revision Diff */}
            {detail?.hasDiff && (
              <button
                type="button"
                onClick={() => setShowDiffModal(true)}
                className={`inline-flex items-center gap-1 rounded-lg border border-amber-400/70 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-700 transition hover:bg-amber-500/20`}
                title="查看本章精修 / 修改前后的逐字 Diff 对比"
              >
                <GitCompareArrows className="h-3.5 w-3.5" />
                <span className="hidden md:inline">精修 Diff</span>
              </button>
            )}

            {/* Font size */}
            <div className={`inline-flex rounded-lg border p-0.5 text-xs ${palette.border}`}>
              {(["sm", "md", "lg"] as FontSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onFontSizeChange(sz)}
                  className={`rounded px-2 py-1 ${
                    fontSize === sz ? "bg-amber-500/20 font-semibold text-amber-700" : palette.muted
                  }`}
                >
                  {sz === "sm" ? "小" : sz === "md" ? "中" : "大"}
                </button>
              ))}
            </div>

            {/* Theme switcher */}
            <div className={`inline-flex rounded-lg border p-0.5 text-xs ${palette.border}`}>
              <button
                type="button"
                onClick={() => onThemeChange("light")}
                className={`rounded p-1.5 ${theme === "light" ? "bg-stone-200 text-stone-900" : palette.muted}`}
                title="纸白主题"
              >
                <Sun className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onThemeChange("sepia")}
                className={`rounded px-2 py-1 ${theme === "sepia" ? "bg-[#e3d5b8] font-medium text-[#3d3122]" : palette.muted}`}
                title="护眼米黄"
              >
                护眼
              </button>
              <button
                type="button"
                onClick={() => onThemeChange("dark")}
                className={`rounded p-1.5 ${theme === "dark" ? "bg-stone-700 text-amber-300" : palette.muted}`}
                title="夜间暗黑"
              >
                <Moon className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowReviseBox((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                showReviseBox ? "bg-amber-600 text-white border-amber-600" : ""
              }`}
              title="输入一句话导演意见，让 AI 定点精修或重写本章"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">批注返工</span>
            </button>

            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                editing ? "bg-amber-500 text-white border-amber-500" : ""
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{editing ? "取消编辑" : "手改"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                showInspector ? "bg-stone-900 text-white border-stone-900" : ""
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>质检</span>
            </button>
          </div>
        </div>

        {/* Chapter Content */}
        <article
          className={`mx-auto w-full max-w-[72ch] flex-1 px-5 py-8 sm:px-8 sm:py-10 ${
            showAudioBar ? "pb-36" : ""
          }`}
        >
          {highlightQuery.trim() && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-500/15 px-3.5 py-2 text-xs text-amber-900">
              <span>
                正在高亮检索词「<strong>{highlightQuery}</strong>」· 本章共 {highlightMatchParagraphs} 段命中
              </span>
              <button
                type="button"
                onClick={() => setHighlightQuery("")}
                className="inline-flex items-center gap-1 rounded-md bg-white/80 px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-white"
              >
                <X className="h-3 w-3" />
                清除高亮
              </button>
            </div>
          )}

          {saveMessage && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-emerald-700">
              <span>{saveMessage}</span>
              {justManualSaved && (
                <button
                  type="button"
                  disabled={resyncing}
                  onClick={() => void handleResyncState()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${resyncing ? "animate-spin" : ""}`} />
                  同步记忆账本 (Archivist)
                </button>
              )}
            </div>
          )}

          {showReviseBox && detail && (
            <form
              onSubmit={handleDirectorRevise}
              className={`mb-5 space-y-2.5 rounded-2xl border p-4 text-xs ${palette.border} ${palette.card}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">导演批注返工 · 第 {detail.chapterNumber} 章</span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      checked={reviseMode === "polish"}
                      onChange={() => setReviseMode("polish")}
                    />
                    定点精修（保原结构，快）
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      checked={reviseMode === "rewrite"}
                      onChange={() => setReviseMode("rewrite")}
                    />
                    带意见重写（含 Critic 复审）
                  </label>
                </div>
              </div>
              <textarea
                rows={3}
                value={reviseNote}
                onChange={(e) => setReviseNote(e.target.value)}
                placeholder="输入具体修改意见，例如：把结尾改成温雨棠当面反问；加强邵家栋的礼貌威胁腔调，去掉最后一段折纸动作..."
                className={`w-full rounded-xl border p-2.5 text-xs ${palette.border} ${palette.bg}`}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowReviseBox(false)}
                  className={`rounded-lg border px-3 py-1.5 ${palette.border}`}
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={revising || !reviseNote.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {revising ? "提交中..." : "执行导演返工"}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className={`py-20 text-center text-sm ${palette.muted}`}>正在加载章节正文...</div>
          ) : detail ? (
            editing ? (
              <div className="space-y-4">
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className={`w-full rounded-xl border px-4 py-2.5 text-lg font-bold ${palette.border} ${palette.card}`}
                />
                <textarea
                  rows={22}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className={`reader-serif w-full rounded-xl border p-4 text-base leading-8 ${palette.border} ${palette.card}`}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className={`rounded-lg border px-4 py-2 text-sm ${palette.border}`}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveEdit}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {saving ? "保存并质检中..." : "保存并实时运行 Linter"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <header className={`mb-8 border-b pb-5 ${palette.border}`}>
                  <div className={`mb-1.5 flex flex-wrap items-center gap-2 text-xs ${palette.muted}`}>
                    <span>第 {detail.summary?.volumeNumber ?? 1} 卷</span>
                    <span>·</span>
                    <span>第 {detail.chapterNumber} 章</span>
                    {detail.summary?.emotionalBeat && (
                      <>
                        <span>·</span>
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700">
                          {detail.summary.emotionalBeat}
                        </span>
                      </>
                    )}
                    {detail.review && (
                      <>
                        <span>·</span>
                        <span>综合 {detail.review.finalScore}/100</span>
                      </>
                    )}
                  </div>
                  <h1 className="reader-serif text-2xl font-bold tracking-tight sm:text-3xl">
                    第{detail.chapterNumber}章 {detail.title}
                  </h1>
                </header>

                {/* Chapter Illustration */}
                {detail.illustration && (
                  <figure
                    className={`group relative mb-8 overflow-hidden rounded-2xl border shadow-sm ${palette.border} ${palette.card}`}
                  >
                    <img
                      src={detail.illustration.url}
                      alt={detail.illustration.caption || `第${detail.chapterNumber}章插画`}
                      className="max-h-[420px] w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMediaModal(true)}
                      className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-white opacity-90 backdrop-blur transition hover:bg-stone-950 sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      <ImageIcon className="h-3 w-3" />
                      更换/管理插画
                    </button>
                    {detail.illustration.caption && (
                      <figcaption className={`px-4 py-2.5 text-center text-xs italic ${palette.muted}`}>
                        {detail.illustration.caption}
                      </figcaption>
                    )}
                  </figure>
                )}

                {showAudioBar && (
                  <div className={`mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs ${palette.text}`}>
                    <Volume2 className="mr-1.5 inline h-3.5 w-3.5 text-emerald-600" />
                    听书模式已开启：点击正文任意段落即可从该段起播。
                  </div>
                )}

                <div className={`reader-serif reader-prose ${FONT_SIZE_CLASS[fontSize]}`}>
                  {paragraphs.map((p, idx) => {
                    const isSpoken = showAudioBar && speech.activeIndex === idx;
                    return (
                      <p
                        key={idx}
                        ref={(el) => {
                          paragraphRefs.current[idx] = el;
                        }}
                        onClick={showAudioBar ? () => speech.jumpTo(idx) : undefined}
                        className={`${
                          showAudioBar ? "cursor-pointer rounded-lg px-2 py-1 -mx-2 transition-colors" : ""
                        } ${
                          isSpoken
                            ? "border-l-4 border-emerald-500 bg-emerald-500/15 pl-3 font-medium"
                            : showAudioBar
                              ? "hover:bg-stone-500/10"
                              : ""
                        }`}
                      >
                        {renderParagraphWithHighlight(p, highlightQuery)}
                      </p>
                    );
                  })}
                </div>

                {/* Prev / Next Navigation */}
                <footer
                  className={`mt-12 flex items-center justify-between gap-3 border-t pt-6 pb-12 ${palette.border}`}
                >
                  <button
                    type="button"
                    disabled={!prevCh}
                    onClick={() => {
                      if (prevCh) {
                        navigateToChapter(prevCh.chapterNumber, prevCh.title);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-medium transition disabled:opacity-35 ${palette.border} ${palette.card}`}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span className="max-w-[130px] truncate sm:max-w-[200px]">
                      {prevCh ? `第${prevCh.chapterNumber}章 ${prevCh.title}` : "已是第一章"}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!nextCh}
                    onClick={() => {
                      if (nextCh) {
                        navigateToChapter(nextCh.chapterNumber, nextCh.title);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-medium transition disabled:opacity-35 ${palette.border} ${palette.card}`}
                  >
                    <span className="max-w-[130px] truncate sm:max-w-[200px]">
                      {nextCh ? `第${nextCh.chapterNumber}章 ${nextCh.title}` : "已是最新章"}
                    </span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </footer>
              </>
            )
          ) : null}
        </article>
      </div>

      {/* Review & Beats Inspector Drawer (also pinned independently on wide screens) */}
      {showInspector && detail && (
        <aside
          className={`fixed inset-y-0 right-0 z-40 w-full max-w-md overflow-y-auto border-l p-5 shadow-2xl xl:sticky xl:top-14 xl:z-auto xl:h-[calc(100vh-3.5rem)] xl:w-96 xl:self-start xl:shadow-none ${palette.border} ${palette.card}`}
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-bold">本章质检与精修档案</h3>
            <button
              type="button"
              onClick={() => setShowInspector(false)}
              className="rounded p-1 hover:bg-stone-500/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {detail.review ? (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                  <div className={palette.muted}>Linter</div>
                  <div className="mt-0.5 text-lg font-bold text-emerald-600">
                    {activeLint?.score ?? "-"}
                  </div>
                </div>
                <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                  <div className={palette.muted}>Critic 综合</div>
                  <div className="mt-0.5 text-lg font-bold">{detail.review.criticReview.overallScore}</div>
                </div>
                <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                  <div className={palette.muted}>人味自然度</div>
                  <div className="mt-0.5 text-lg font-bold text-amber-600">
                    {detail.review.criticReview.naturalnessScore}
                  </div>
                </div>
              </div>

              {(typeof detail.review.criticReview.clarityScore === "number" ||
                typeof detail.review.criticReview.engagementScore === "number") && (
                <div className="grid grid-cols-2 gap-2">
                  <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                    <div className={palette.muted}>剧情清晰度</div>
                    <div className="mt-0.5 text-lg font-bold text-sky-600">
                      {detail.review.criticReview.clarityScore ?? "-"}
                    </div>
                  </div>
                  <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                    <div className={palette.muted}>矛盾 / 爽感</div>
                    <div className="mt-0.5 text-lg font-bold text-rose-600">
                      {detail.review.criticReview.engagementScore ?? "-"}
                    </div>
                  </div>
                </div>
              )}

              <div className={`rounded-xl border p-3 ${palette.border}`}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold">LineEditor 定点精修</span>
                  {detail.hasDiff && (
                    <button
                      type="button"
                      onClick={() => setShowDiffModal(true)}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/25"
                    >
                      <GitCompareArrows className="h-3 w-3" />
                      查看 Diff
                    </button>
                  )}
                </div>
                <div className={palette.muted}>
                  状态：<strong>{detail.review.lineEditorDecision}</strong> · 字数：
                  {detail.review.wordCountBeforePolish} → {detail.review.wordCountAfterPolish}
                </div>
              </div>

              {activeLint && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">双向零成本检测指标</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <span>Tier1 套话：{activeLint.metrics.tier1Count}</span>
                    <span>Tier2 套话：{activeLint.metrics.tier2Count}</span>
                    <span>跨章回声：{activeLint.metrics.crossChapterEchoCount}</span>
                    <span>解释墙：{activeLint.metrics.expositionWallCount}</span>
                    <span>电报体：{activeLint.metrics.telegraphicRuns}</span>
                    <span>汇报对白：{activeLint.metrics.lectureDialogueCount}</span>
                    <span>微动作癖：{activeLint.metrics.microTicCount ?? 0}</span>
                    <span>收尾复读：{activeLint.metrics.endingMotifEchoCount ?? 0}</span>
                  </div>
                  {activeLint.issues.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-stone-500/15 pt-2 text-[11px] text-amber-700">
                      {activeLint.issues.map((iss, i) => (
                        <li key={i}>• [{iss.code}] {iss.detail}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {(detail.review.criticReview.engagementIssues?.length ?? 0) > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的清晰度 / 爽感 / 衔接问题</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.engagementIssues!.map((eng, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-sky-700">
                          [{eng.paragraphIndex !== undefined ? `P${eng.paragraphIndex}/` : ""}{eng.type}]
                        </span>{" "}
                        {eng.fixAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.oocIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的声线/OOC 修正点</div>
                  <ul className="space-y-1.5">
                    {detail.review.criticReview.oocIssues.map((o, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-purple-700">[{o.character}]</span>{" "}
                        {o.description}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.naturalnessIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的人味润色点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.naturalnessIssues.map((n, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-amber-700">
                          [P{n.paragraphIndex}/{n.type}]
                        </span>{" "}
                        {n.polishAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.bloatIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的废话删减点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.bloatIssues.map((b, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-rose-600">
                          [P{b.paragraphIndex}/{b.type}]
                        </span>{" "}
                        {b.trimAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className={`text-xs ${palette.muted}`}>本章暂无审校日志。</p>
          )}

          {detail.beats && (
            <div className={`mt-4 rounded-xl border p-3 text-xs ${palette.border}`}>
              <div className="mb-2 font-semibold">本章 L3 细纲节拍（{detail.beats.beats.length}）</div>
              {(detail.beats.openingBridge ||
                detail.beats.coreConflict ||
                detail.beats.midChapterTurn ||
                detail.beats.payoffPoint) && (
                <div className={`mb-2.5 space-y-1 border-b pb-2.5 text-[11px] leading-relaxed ${palette.border}`}>
                  {detail.beats.openingBridge && (
                    <div><strong>承上衔接：</strong>{detail.beats.openingBridge}</div>
                  )}
                  {detail.beats.coreConflict && (
                    <div className="text-rose-600"><strong>核心矛盾：</strong>{detail.beats.coreConflict}</div>
                  )}
                  {detail.beats.midChapterTurn && (
                    <div className="text-amber-700"><strong>中段加速：</strong>{detail.beats.midChapterTurn}</div>
                  )}
                  {detail.beats.payoffPoint && (
                    <div className="text-emerald-700"><strong>爽点兑现：</strong>{detail.beats.payoffPoint}</div>
                  )}
                </div>
              )}
              <ol className="space-y-2">
                {detail.beats.beats.map((b) => (
                  <li key={b.order} className="leading-relaxed">
                    <strong>{b.order}. [{b.sceneLocation}]</strong> {b.action}
                    {b.obstacle && <div className="text-rose-600">↳ 阻力：{b.obstacle}</div>}
                    {b.turn && <div className="text-amber-700">↳ 转折：{b.turn}</div>}
                    <div className="text-emerald-700">↳ 变化：{b.delta}</div>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </aside>
      )}

      {/* Mobile TOC Slide-over */}
      {showTocMobile && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-stone-950/50" onClick={() => setShowTocMobile(false)} />
          <div className={`relative z-10 flex h-full w-80 max-w-[85vw] flex-col ${palette.card}`}>
            <div className={`flex items-center justify-between border-b px-4 py-3 ${palette.border}`}>
              <span className="font-semibold">目录（{chapters.length} 章）</span>
              <button type="button" onClick={() => setShowTocMobile(false)} className="p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderTocList()}</div>
            <div className={`flex items-center justify-around border-t p-3 text-xs ${palette.border}`}>
              <a
                href={api.exportUrl(slug, "epub")}
                className="inline-flex items-center gap-1 font-semibold text-amber-700"
              >
                <Download className="h-4 w-4" /> EPUB
              </a>
              <a href={api.exportUrl(slug, "txt")} className="inline-flex items-center gap-1 font-medium">
                <Download className="h-4 w-4" /> TXT
              </a>
              <a href={api.exportUrl(slug, "md")} className="inline-flex items-center gap-1 font-medium">
                <Download className="h-4 w-4" /> MD
              </a>
            </div>
          </div>
        </div>
      )}
      {/* Floating Audio / TTS Player Bar */}
      {showAudioBar && speech.supported && detail && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-6 sm:pb-4 pointer-events-none">
          <div
            className={`pointer-events-auto mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl border p-3 shadow-2xl backdrop-blur ${palette.border} ${palette.card}/95`}
          >
            {/* Progress bar */}
            <div className="h-1 w-full overflow-hidden rounded-full bg-stone-500/15">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{
                  width: `${
                    paragraphs.length > 0 && speech.activeIndex >= 0
                      ? Math.min(100, Math.round(((speech.activeIndex + 1) / paragraphs.length) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>

            {speech.error && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/70 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
                <span className="min-w-0 flex-1">{speech.error}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      speech.clearError();
                      setShowTtsSettingsModal(true);
                    }}
                    className="rounded-md bg-rose-600 px-2 py-0.5 font-medium text-white hover:bg-rose-700"
                  >
                    语音设置
                  </button>
                  {speech.engine === "ai" && speech.browserSpeechSupported && (
                    <button
                      type="button"
                      onClick={() => {
                        speech.clearError();
                        speech.setEngine("browser");
                      }}
                      className="rounded-md border border-rose-300 px-2 py-0.5 font-medium hover:bg-rose-500/10"
                    >
                      切回系统朗读
                    </button>
                  )}
                </div>
              </div>
            )}

            {!speech.error && speech.isRoboticBrowserVoice && !dismissedVoiceTip && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-[11px]">
                <span className="min-w-0 flex-1 leading-relaxed">
                  当前为系统基础离线音色（机械感较重）。推荐启用 <strong>AI 真人语音</strong>
                  （硅基流动 CosyVoice2 / 百炼 Qwen-TTS / OpenAI / 本地 Kokoro），或在系统设置下载增强版中文语音。
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {speech.aiReady ? (
                    <button
                      type="button"
                      onClick={() => speech.setEngine("ai")}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 font-medium text-white hover:bg-emerald-700"
                    >
                      <Sparkles className="h-3 w-3" />
                      立即切到 AI 语音
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowTtsSettingsModal(true)}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-0.5 font-medium text-white hover:bg-amber-700"
                    >
                      <Sparkles className="h-3 w-3" />
                      配置 AI 语音
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDismissedVoiceTip(true)}
                    className={`rounded p-0.5 hover:bg-stone-500/10 ${palette.muted}`}
                    title="暂时隐藏提示"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Playback controls */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={speech.prevParagraph}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border}`}
                  title="上一段"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={speech.togglePlayPause}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-700"
                  title={speech.loadingAudio ? "语音合成中..." : speech.status === "playing" ? "暂停" : "播放"}
                >
                  {speech.loadingAudio ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : speech.status === "playing" ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 translate-x-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={speech.nextParagraph}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border}`}
                  title="下一段"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={speech.stop}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border}`}
                  title="停止"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
                <div className="ml-1 min-w-0">
                  <div className="max-w-[150px] truncate text-xs font-semibold sm:max-w-[200px]">
                    第{detail.chapterNumber}章 {detail.title}
                  </div>
                  <div className={`text-[11px] ${palette.muted}`}>
                    {speech.loadingAudio
                      ? "正在合成 AI 语音..."
                      : speech.activeIndex >= 0
                        ? `第 ${speech.activeIndex + 1} / ${paragraphs.length} 段`
                        : `准备朗读（共 ${paragraphs.length} 段）`}
                  </div>
                </div>
              </div>

              {/* Engine, Rate, Voice, Auto-next, Settings, Close */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {/* Engine toggle */}
                <div className={`inline-flex rounded-lg border p-0.5 text-[11px] ${palette.border}`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!speech.aiReady) {
                        setShowTtsSettingsModal(true);
                        return;
                      }
                      speech.setEngine("ai");
                    }}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition ${
                      speech.engine === "ai"
                        ? "bg-emerald-600 text-white"
                        : `${palette.muted} hover:bg-stone-500/10`
                    }`}
                    title={
                      speech.aiReady
                        ? "使用超拟人 AI 神经语音引擎（自动预加载）"
                        : "点击配置 AI 神经语音（CosyVoice2 / Qwen-TTS / OpenAI / 本地 Kokoro）"
                    }
                  >
                    <Sparkles className="h-3 w-3" />
                    AI 语音
                  </button>
                  {speech.browserSpeechSupported && (
                    <button
                      type="button"
                      onClick={() => speech.setEngine("browser")}
                      className={`rounded px-2 py-0.5 font-medium transition ${
                        speech.engine === "browser"
                          ? "bg-stone-700 text-white"
                          : `${palette.muted} hover:bg-stone-500/10`
                      }`}
                      title="使用浏览器 / 操作系统内置语音"
                    >
                      系统
                    </button>
                  )}
                </div>

                <select
                  value={speech.rate}
                  onChange={(e) => speech.setRate(Number(e.target.value))}
                  className={`rounded-lg border px-2 py-1 text-xs ${palette.border} ${palette.bg}`}
                  title="朗读倍速"
                >
                  {SPEECH_RATES.map((r) => (
                    <option key={r} value={r}>
                      {Number.isInteger(r) ? r.toFixed(1) : String(r)}x
                    </option>
                  ))}
                </select>

                {speech.engine === "ai" ? (
                  speech.aiVoiceOptions.length > 0 && (
                    <select
                      value={speech.aiVoice}
                      onChange={(e) => speech.setAiVoice(e.target.value)}
                      className={`max-w-[155px] truncate rounded-lg border px-2 py-1 text-xs sm:max-w-[200px] ${palette.border} ${palette.bg}`}
                      title="选择 AI 播讲音色"
                    >
                      {speech.aiVoiceOptions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  )
                ) : (
                  speech.voices.length > 0 && (
                    <select
                      value={speech.voiceURI}
                      onChange={(e) => speech.setVoiceURI(e.target.value)}
                      className={`max-w-[155px] truncate rounded-lg border px-2 py-1 text-xs sm:max-w-[200px] ${palette.border} ${palette.bg}`}
                      title="选择系统朗读声线"
                    >
                      {speech.voices.slice(0, 24).map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {formatBrowserVoiceLabel(v)}
                        </option>
                      ))}
                    </select>
                  )
                )}

                <label className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 ${palette.border}`}>
                  <input
                    type="checkbox"
                    checked={speech.autoNextChapter}
                    onChange={(e) => speech.setAutoNextChapter(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                  <span className="whitespace-nowrap text-[11px]">连播下章</span>
                </label>

                <button
                  type="button"
                  onClick={() => setShowTtsSettingsModal(true)}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border} ${palette.muted}`}
                  title="配置 AI 语音接口与试听音色"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    speech.stop();
                    setShowAudioBar(false);
                  }}
                  className={`rounded-lg p-1.5 hover:bg-stone-500/10 ${palette.muted}`}
                  title="关闭听书条"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Auto-fading Reading Progress Restored Toast */}
      {restoredBanner && (
        <div
          className={`fixed left-1/2 z-30 -translate-x-1/2 px-3 ${
            showAudioBar ? "bottom-28 sm:bottom-24" : "bottom-20 sm:bottom-6"
          }`}
        >
          <div
            className={`flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 text-xs shadow-lg backdrop-blur ${palette.border} ${palette.card}/95`}
          >
            <Bookmark className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span className="whitespace-nowrap">
              已定位到上次阅读位置 · 第 {restoredBanner.chapterNumber} 章 {restoredBanner.scrollPercent}%
            </span>
            <button
              type="button"
              onClick={() => {
                setRestoredBanner(null);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-700 hover:bg-amber-500/25"
            >
              回到章首
            </button>
            <button
              type="button"
              onClick={() => setRestoredBanner(null)}
              className={`rounded-full p-0.5 hover:bg-stone-500/10 ${palette.muted}`}
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Cross-Chapter Full-Text Search Modal */}
      <BookSearchModal
        open={showSearchModal}
        slug={slug}
        bookTitle={title}
        onClose={() => setShowSearchModal(false)}
        onJumpToChapter={(chNum, q) => {
          shouldRestoreRef.current = false;
          setRestoredBanner(null);
          setHighlightQuery(q);
          if (chNum !== selectedChapter) {
            onSelectChapter(chNum);
          }
        }}
      />

      {/* Chapter LineEditor / Revision Diff Modal */}
      {detail && (
        <TextDiffModal
          open={showDiffModal}
          slug={slug}
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          onClose={() => setShowDiffModal(false)}
        />
      )}

      {/* Chapter Illustration Studio Modal */}
      {detail && (
        <MediaStudioModal
          open={showMediaModal}
          slug={slug}
          bookTitle={title}
          target="chapter"
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          existingUrl={detail.illustration?.url}
          existingCaption={detail.illustration?.caption}
          onClose={() => setShowMediaModal(false)}
          onUpdated={() => {
            reloadChapter();
            onChapterEdited();
          }}
          onOpenImageSettings={() => {
            setShowMediaModal(false);
            setShowImageSettingsModal(true);
          }}
        />
      )}

      {/* Quick Image Provider Settings Modal */}
      <ModelSettingsModal
        open={showImageSettingsModal}
        initialTab="image"
        onClose={() => setShowImageSettingsModal(false)}
        onChanged={() => {
          setShowImageSettingsModal(false);
          setShowMediaModal(true);
        }}
      />

      {/* Quick AI TTS Settings Modal */}
      <ModelSettingsModal
        open={showTtsSettingsModal}
        initialTab="tts"
        onClose={() => setShowTtsSettingsModal(false)}
        onChanged={() => {
          setShowTtsSettingsModal(false);
          void speech.refreshTtsConfig().then((cfg) => {
            if (cfg?.hasKey) {
              speech.setEngine("ai");
            }
          });
        }}
      />
    </div>
  );
}
