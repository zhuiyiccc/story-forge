import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  AtSign,
  Bookmark,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Compass,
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
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Volume2,
  Wand2,
  WifiOff,
  X,
} from "lucide-react";
import { api } from "../api";
import { useSpeechReader } from "../hooks/useSpeechReader";
import {
  getOfflineChapter,
  queuePendingReadingProgress,
  saveOfflineChapter,
} from "../offline/offlineStore";
import { cacheNovelOffline } from "../offline/offlineSync";
import {
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
  saveLocalReadingProgress,
} from "../readingProgress";
import type {
  ChapterDetail,
  ChapterListItem,
  ChatContextRef,
  ChatProposal,
  ConsistencyCheckReportData,
  FontSize,
  IdeDiagnosticItem,
  IdeWorkspaceTab,
  LintReport,
  ReadingProgress,
  ReadingTheme,
  VoiceCastCharacterHint,
  VoiceCastConfigData,
} from "../types";
import { BookSearchModal } from "./BookSearchModal";
import { MediaStudioModal } from "./MediaStudioModal";
import { ModelSettingsModal } from "./ModelSettingsModal";
import { TextDiffModal } from "./TextDiffModal";
import {
  FONT_SIZE_CLASS,
  THEME_CLASSES,
  renderParagraphWithHighlight,
} from "./reader/readerTheme";
import {
  ReaderTocDesktopSidebar,
  ReaderTocMobileDrawer,
  type ProjectDocKind,
} from "./reader/ReaderTocPanel";
import { ReaderInspectorDrawer } from "./reader/ReaderInspectorDrawer";
import { ReaderAudioBar } from "./reader/ReaderAudioBar";
import { InlineRewriteModal } from "./reader/InlineRewriteModal";
import { VoiceCastModal } from "./reader/VoiceCastModal";
import { WriterStateSidebar } from "./reader/WriterStateSidebar";
import { CoWriteAssistDock } from "./reader/CoWriteAssistDock";
import { IdeWorkspaceTabs } from "./reader/IdeWorkspaceTabs";
import { IdeDocumentPane } from "./reader/IdeDocumentPane";
import { IdeDiagnosticsBar } from "./reader/IdeDiagnosticsBar";
import {
  IdeChatPanel,
  type IdeChatPanelHandle,
  type IncomingChatInjection,
} from "./reader/IdeChatPanel";
import {
  NovelCodeMirrorEditor,
  type NovelCodeMirrorEditorHandle,
} from "./reader/NovelCodeMirrorEditor";
import { PreWriteReviewCard } from "./PreWriteReviewCard";

interface ReaderViewProps {
  slug: string;
  title: string;
  chapters: ChapterListItem[];
  selectedChapter: number;
  onSelectChapter: (num: number) => void;
  initialReadingProgress?: ReadingProgress | null;
  skipRestoreOnMount?: boolean;
  isOffline?: boolean;
  cachedChapterNumbers?: number[];
  onOfflineCacheUpdated?: () => void;
  theme: ReadingTheme;
  onThemeChange: (t: ReadingTheme) => void;
  fontSize: FontSize;
  onFontSizeChange: (f: FontSize) => void;
  onChapterEdited: () => void;
  onOpenBriefing?: () => void;
  onOpenBible?: () => void;
}

export function ReaderView({
  slug,
  title,
  chapters,
  selectedChapter,
  onSelectChapter,
  initialReadingProgress,
  skipRestoreOnMount = false,
  isOffline = false,
  cachedChapterNumbers = [],
  onOfflineCacheUpdated,
  theme,
  onThemeChange,
  fontSize,
  onFontSizeChange,
  onChapterEdited,
  onOpenBriefing,
  onOpenBible,
}: ReaderViewProps) {
  const [detail, setDetail] = useState<ChapterDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [showTocMobile, setShowTocMobile] = useState(false);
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
  const [creatingChapter, setCreatingChapter] = useState(false);
  const [newChapterTitle, setNewChapterTitle] = useState("");
  const [newChapterBody, setNewChapterBody] = useState("");
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [writerIntent, setWriterIntent] = useState("");
  const [rightPaneOpen, setRightPaneOpen] = useState<boolean>(() => {
    try {
      if (typeof window !== "undefined" && window.innerWidth < 1024) return false;
      return localStorage.getItem("sf_ide_right_open") !== "0";
    } catch {
      return false;
    }
  });
  const [rightPaneTab, setRightPaneTab] = useState<"chat" | "state">("chat");
  const [stateSidebarNonce, setStateSidebarNonce] = useState(0);
  const [docRefreshNonce, setDocRefreshNonce] = useState(0);
  const [chatInjection, setChatInjection] = useState<IncomingChatInjection | null>(null);
  const [openTabs, setOpenTabs] = useState<IdeWorkspaceTab[]>(() => {
    const ch = chapters.find((c) => c.chapterNumber === selectedChapter);
    return ch
      ? [
          {
            id: `chapter:${ch.chapterNumber}`,
            kind: "chapter",
            chapterNumber: ch.chapterNumber,
            title: `第${ch.chapterNumber}章 ${ch.title}`,
          },
        ]
      : [];
  });
  const [activeTabId, setActiveTabId] = useState<string>(`chapter:${selectedChapter}`);
  const [dirtyTabIds, setDirtyTabIds] = useState<Set<string>>(() => new Set());
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagItems, setDiagItems] = useState<IdeDiagnosticItem[]>([]);
  const [diagLintScore, setDiagLintScore] = useState<number | null>(null);
  const [diagConsistencyScore, setDiagConsistencyScore] = useState<number | null>(null);
  const [flashParagraphIdx, setFlashParagraphIdx] = useState<number | null>(null);
  const [pendingChatProposals, setPendingChatProposals] = useState<ChatProposal[]>([]);
  const [chatProposalBusyId, setChatProposalBusyId] = useState<string | null>(null);
  const cmEditorRef = useRef<NovelCodeMirrorEditorHandle | null>(null);
  const chatPanelRef = useRef<IdeChatPanelHandle | null>(null);
  const [consistencyChecking, setConsistencyChecking] = useState(false);
  const [consistencyReport, setConsistencyReport] = useState<ConsistencyCheckReportData | null>(
    null,
  );

  // New reader capabilities: search, diff, chapter illustrations, TTS audio mode
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [highlightQuery, setHighlightQuery] = useState("");
  const [showDiffModal, setShowDiffModal] = useState(false);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [showImageSettingsModal, setShowImageSettingsModal] = useState(false);
  const [showTtsSettingsModal, setShowTtsSettingsModal] = useState(false);
  const [showVoiceCastModal, setShowVoiceCastModal] = useState(false);
  const [voiceCast, setVoiceCast] = useState<VoiceCastConfigData | null>(null);
  const [voiceCharacters, setVoiceCharacters] = useState<VoiceCastCharacterHint[]>([]);
  const [dismissedVoiceTip, setDismissedVoiceTip] = useState(false);
  const [loadedFromOffline, setLoadedFromOffline] = useState(false);
  const [offlineCachingProgress, setOfflineCachingProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const cachedChapterSet = useMemo(() => new Set(cachedChapterNumbers), [cachedChapterNumbers]);
  const [showAudioBar, setShowAudioBar] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [inlineTarget, setInlineTarget] = useState<{
    selectedText: string;
    startOffset?: number;
    endOffset?: number;
  } | null>(null);
  const [selectionFloating, setSelectionFloating] = useState<{
    text: string;
    top: number;
    left: number;
  } | null>(null);
  const proseContainerRef = useRef<HTMLDivElement | null>(null);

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
      setLoadedFromOffline(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setEditing(false);
    setEditLint(null);
    setSaveMessage(null);
    setInlineTarget(null);
    setSelectionFloating(null);

    const loadChapter = async () => {
      if (isOffline) {
        const cached = await getOfflineChapter(slug, selectedChapter);
        if (!cancelled) {
          setDetail(cached);
          setLoadedFromOffline(Boolean(cached));
          if (cached) {
            setEditTitle(cached.title);
            setEditBody(cached.body);
          }
        }
        return;
      }
      try {
        const d = await api.getChapter(slug, selectedChapter);
        if (!cancelled) {
          setDetail(d);
          setLoadedFromOffline(false);
          setEditTitle(d.title);
          setEditBody(d.body);
        }
        void saveOfflineChapter(slug, d);
      } catch {
        const cached = await getOfflineChapter(slug, selectedChapter);
        if (!cancelled) {
          setDetail(cached);
          setLoadedFromOffline(Boolean(cached));
          if (cached) {
            setEditTitle(cached.title);
            setEditBody(cached.body);
          }
        }
      }
    };

    void loadChapter().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [slug, selectedChapter, hasChapters, reloadNonce, isOffline]);

  const toggleRightPane = useCallback((preferredTab?: "chat" | "state") => {
    setRightPaneOpen((prev) => {
      if (preferredTab && prev && rightPaneTab !== preferredTab) {
        setRightPaneTab(preferredTab);
        return true;
      }
      const next = !prev;
      if (next && preferredTab) {
        setRightPaneTab(preferredTab);
      }
      try {
        localStorage.setItem("sf_ide_right_open", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, [rightPaneTab]);

  // Keep workspace tabs synced with selected chapter & novel switch
  useEffect(() => {
    const ch = chapters.find((c) => c.chapterNumber === selectedChapter);
    if (!ch) return;
    const chTabId = `chapter:${ch.chapterNumber}`;
    const nextTab: IdeWorkspaceTab = {
      id: chTabId,
      kind: "chapter",
      chapterNumber: ch.chapterNumber,
      title: `第${ch.chapterNumber}章 ${ch.title}`,
    };
    setOpenTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === chTabId);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = nextTab;
        return copy;
      }
      return [...prev.slice(-7), nextTab];
    });
    setActiveTabId((prev) => (prev.startsWith("chapter:") || !prev ? chTabId : prev));
  }, [slug, selectedChapter, chapters]);

  useEffect(() => {
    // Reset non-chapter doc tabs when switching books
    const ch = chapters.find((c) => c.chapterNumber === selectedChapter);
    if (ch) {
      const chTabId = `chapter:${ch.chapterNumber}`;
      setOpenTabs([
        {
          id: chTabId,
          kind: "chapter",
          chapterNumber: ch.chapterNumber,
          title: `第${ch.chapterNumber}章 ${ch.title}`,
        },
      ]);
      setActiveTabId(chTabId);
    } else {
      setOpenTabs([]);
    }
    setDirtyTabIds(new Set());
  }, [slug]);

  const handleOpenProjectDoc = useCallback(
    (kind: ProjectDocKind) => {
      setCreatingChapter(false);
      if (kind === "world_bible") {
        const tab: IdeWorkspaceTab = {
          id: "world_bible",
          kind: "world_bible",
          title: "world.md · 世界观",
        };
        setOpenTabs((prev) =>
          prev.some((t) => t.id === tab.id) ? prev : [...prev.slice(-7), tab],
        );
        setActiveTabId(tab.id);
      } else if (kind === "style_guide") {
        const tab: IdeWorkspaceTab = {
          id: "style_guide",
          kind: "style_guide",
          title: "style-guide.md · 文风",
        };
        setOpenTabs((prev) =>
          prev.some((t) => t.id === tab.id) ? prev : [...prev.slice(-7), tab],
        );
        setActiveTabId(tab.id);
      } else {
        const tab: IdeWorkspaceTab = {
          id: `beats:${selectedChapter}`,
          kind: "chapter_beats",
          chapterNumber: selectedChapter,
          title: `第${selectedChapter}章细纲`,
        };
        setOpenTabs((prev) =>
          prev.some((t) => t.id === tab.id) ? prev : [...prev.slice(-7), tab],
        );
        setActiveTabId(tab.id);
      }
    },
    [selectedChapter],
  );

  const handleSelectWorkspaceTab = useCallback(
    (tab: IdeWorkspaceTab) => {
      setActiveTabId(tab.id);
      if (tab.kind === "chapter" && tab.chapterNumber !== selectedChapter) {
        setCreatingChapter(false);
        onSelectChapter(tab.chapterNumber);
      }
    },
    [selectedChapter, onSelectChapter],
  );

  const handleCloseWorkspaceTab = useCallback(
    (tabId: string) => {
      setOpenTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          const fallback = next[Math.max(0, idx - 1)] ?? next[0]!;
          setActiveTabId(fallback.id);
          if (fallback.kind === "chapter" && fallback.chapterNumber !== selectedChapter) {
            onSelectChapter(fallback.chapterNumber);
          }
        }
        return next;
      });
    },
    [activeTabId, selectedChapter, onSelectChapter],
  );

  const handleTabDirtyChange = useCallback((tabId: string, dirty: boolean) => {
    setDirtyTabIds((prev) => {
      const has = prev.has(tabId);
      if (has === dirty) return prev;
      const next = new Set(prev);
      if (dirty) next.add(tabId);
      else next.delete(tabId);
      return next;
    });
  }, []);

  const injectToChat = useCallback(
    (payload: { ref?: ChatContextRef; prompt?: string; mode?: "ask" | "edit" | "agent" }) => {
      setRightPaneOpen(true);
      setRightPaneTab("chat");
      setChatInjection({ nonce: Date.now(), ...payload });
    },
    [],
  );

  const refreshDiagnostics = useCallback(
    async (chNum: number, draftBody?: string) => {
      if (isOffline || chNum < 1) return;
      setDiagLoading(true);
      try {
        const res = await api.runChapterDiagnostics(slug, chNum, draftBody);
        setDiagItems(res.items);
        setDiagLintScore(res.lintReport?.score ?? null);
        setDiagConsistencyScore(res.consistencyReport?.score ?? null);
      } catch {
        // non-fatal
      } finally {
        setDiagLoading(false);
      }
    },
    [slug, isOffline],
  );

  useEffect(() => {
    if (!detail || isOffline || editing) return;
    void refreshDiagnostics(detail.chapterNumber);
  }, [detail?.chapterNumber, detail?.body, isOffline, editing, refreshDiagnostics]);

  // Debounced live 0-Token diagnostics while typing in CodeMirror 6 editor
  useEffect(() => {
    if (!detail || isOffline || !editing) return;
    const timer = window.setTimeout(() => {
      void refreshDiagnostics(detail.chapterNumber, editBody);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [detail?.chapterNumber, editBody, editing, isOffline, refreshDiagnostics]);

  const handlePendingProposalsChange = useCallback(
    (proposals: ChatProposal[], busyId: string | null) => {
      setPendingChatProposals(proposals);
      setChatProposalBusyId(busyId);
    },
    [],
  );

  const handleInspectProposalInEditor = useCallback(
    (chapterNumber: number, firstParagraphIdx: number) => {
      setCreatingChapter(false);
      setActiveTabId(`chapter:${chapterNumber}`);
      if (chapterNumber !== selectedChapter) {
        onSelectChapter(chapterNumber);
      }
      setEditing(true);
      window.setTimeout(() => {
        cmEditorRef.current?.jumpToParagraph(firstParagraphIdx);
      }, 120);
    },
    [selectedChapter, onSelectChapter],
  );

  // Global shortcuts: Cmd+K search, Cmd+\ TOC sidebar, Cmd+J AI Chat panel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowSearchModal(true);
      } else if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "j"
      ) {
        e.preventDefault();
        if (!isOffline) toggleRightPane("chat");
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
  }, [toggleTocDesktop, toggleRightPane, isOffline]);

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
  const paragraphOffsets = useMemo(() => {
    const body = detail?.body ?? "";
    const offsets: Array<{ start: number; end: number }> = [];
    let cursor = 0;
    for (const p of paragraphs) {
      const idx = body.indexOf(p, cursor);
      if (idx !== -1) {
        offsets.push({ start: idx, end: idx + p.length });
        cursor = idx + p.length;
      } else {
        offsets.push({ start: -1, end: -1 });
      }
    }
    return offsets;
  }, [detail?.body, paragraphs]);
  const paragraphsCountRef = useRef(paragraphs.length);
  paragraphsCountRef.current = paragraphs.length;

  const handleProseSelectionCheck = useCallback(() => {
    if (isOffline || editing || showAudioBar || !detail) {
      setSelectionFloating(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionFloating(null);
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 4 || text.length > 3000) {
      setSelectionFloating(null);
      return;
    }
    const container = proseContainerRef.current;
    if (!container) {
      setSelectionFloating(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) {
      setSelectionFloating(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const top = Math.max(72, rect.top - 44);
    const left = Math.min(
      Math.max(96, rect.left + rect.width / 2),
      window.innerWidth - 96,
    );
    setSelectionFloating({ text, top, left });
  }, [isOffline, editing, showAudioBar, detail]);

  useEffect(() => {
    if (!selectionFloating) return;
    const clear = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionFloating(null);
      }
    };
    const onScrollHide = () => setSelectionFloating(null);
    document.addEventListener("selectionchange", clear);
    window.addEventListener("scroll", onScrollHide, { passive: true });
    return () => {
      document.removeEventListener("selectionchange", clear);
      window.removeEventListener("scroll", onScrollHide);
    };
  }, [selectionFloating]);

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
        if (isOffline) {
          void queuePendingReadingProgress(slug, saved);
          return;
        }
        void api
          .saveReadingProgress(slug, bodyPayload, { keepalive })
          .then((res) => {
            if (res?.readingProgress?.updatedAt) {
              saveLocalReadingProgress(slug, res.readingProgress);
            }
          })
          .catch(() => {
            void queuePendingReadingProgress(slug, saved);
          });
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
    [slug, isOffline],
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

  useEffect(() => {
    if (isOffline) return;
    let cancelled = false;
    api
      .getVoiceCast(slug)
      .then((res) => {
        if (!cancelled) {
          setVoiceCast(res.voiceCast);
          setVoiceCharacters(res.characters);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slug, isOffline]);

  const speech = useSpeechReader({
    bookTitle: title,
    chapterKey: `${slug}:${detail?.chapterNumber ?? selectedChapter}`,
    chapterTitle: detail ? `第${detail.chapterNumber}章 ${detail.title}` : `第${selectedChapter}章`,
    paragraphs,
    hasNextChapter: Boolean(nextCh),
    voiceCast,
    characters: voiceCharacters,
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

  const nextNewChapterNum = useMemo(
    () => chapters.reduce((m, c) => Math.max(m, c.chapterNumber), 0) + 1,
    [chapters],
  );

  const openNewChapterComposer = () => {
    setEditing(false);
    setShowReviseBox(false);
    setCreatingChapter(true);
    setNewChapterTitle(`第${nextNewChapterNum}章`);
    setNewChapterBody("");
    setWriterIntent("");
    setSaveMessage(null);
    setConsistencyReport(null);
    if (typeof window !== "undefined" && window.innerWidth >= 1024) {
      setRightPaneOpen(true);
      setRightPaneTab("state");
    }
  };

  const handleRunConsistencyCheck = async () => {
    const chNum = creatingChapter ? nextNewChapterNum : detail?.chapterNumber ?? selectedChapter;
    const liveBody = creatingChapter
      ? newChapterBody
      : editing
        ? editBody
        : detail?.body ?? "";
    if (!liveBody.trim()) {
      setSaveMessage("当前章节正文为空，请先输入文字再执行账本一致性体检。");
      return;
    }
    setConsistencyChecking(true);
    try {
      const res = await api.checkChapterConsistency(slug, chNum, liveBody);
      setConsistencyReport(res.report);
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setConsistencyChecking(false);
    }
  };

  const handleCreateNewChapter = async () => {
    if (!newChapterTitle.trim() || !newChapterBody.trim()) {
      setSaveMessage("请填写新章节标题与正文内容。");
      return;
    }
    setCreatingBusy(true);
    setSaveMessage(null);
    try {
      const res = await api.createChapter(slug, {
        chapterNumber: nextNewChapterNum,
        title: newChapterTitle.trim(),
        body: newChapterBody.trim(),
      });
      setCreatingChapter(false);
      setEditLint(res.lintReport);
      setJustManualSaved(true);
      setSaveMessage(
        `已创建第 ${res.chapterNumber} 章《${res.title}》（${res.wordCount} 字 · Linter ${res.lintReport.score}/100）。建议点击右侧按钮将本章人物/势力/物品变动同步至记忆账本。`,
      );
      setStateSidebarNonce((n) => n + 1);
      onChapterEdited();
      onSelectChapter(res.chapterNumber);
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingBusy(false);
    }
  };

  if (chapters.length === 0 && !creatingChapter) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col items-center justify-center px-6 py-12 text-center">
        {!isOffline && (
          <div className="mb-8 w-full">
            <PreWriteReviewCard
              slug={slug}
              onOpenBible={onOpenBible}
              onOpenMemory={onOpenBriefing}
            />
          </div>
        )}
        <FileCheck2 className="mb-3 h-10 w-10 text-stone-400" />
        <p className="text-base font-medium text-stone-700">《{title}》尚未生成章节</p>
        <p className="mt-1 text-sm text-stone-500">
          你可以直接手写/AI 共创第 1 章，或切换到「自动创作」标签页按大纲自动生成。
        </p>
        {!isOffline && (
          <button
            type="button"
            onClick={openNewChapterComposer}
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-amber-700"
          >
            <Plus className="h-4 w-4" />
            手写 / 共创第 1 章
          </button>
        )}
      </div>
    );
  }

  const activeLint = editLint ?? detail?.review?.postPolishLint ?? detail?.review?.prePolishLint;
  const activeWorkspaceTab =
    openTabs.find((t) => t.id === activeTabId) ??
    openTabs[0] ??
    null;
  const activeDocKind: ProjectDocKind | null =
    activeWorkspaceTab && activeWorkspaceTab.kind !== "chapter"
      ? activeWorkspaceTab.kind
      : null;

  return (
    <div className={`flex min-h-[calc(100vh-3.5rem)] items-start ${palette.bg} ${palette.text} transition-colors`}>
      <ReaderTocDesktopSidebar
        slug={slug}
        chapters={chapters}
        selectedChapter={selectedChapter}
        maxChapterRead={maxChapterRead}
        showTocDesktop={showTocDesktop}
        isOffline={isOffline}
        cachedChapterSet={cachedChapterSet}
        palette={palette}
        activeDocKind={activeDocKind}
        onOpenProjectDoc={handleOpenProjectDoc}
        onToggleTocDesktop={toggleTocDesktop}
        onSelectChapter={(num, chTitle) => {
          setCreatingChapter(false);
          setActiveTabId(`chapter:${num}`);
          navigateToChapter(num, chTitle);
        }}
        onCreateChapter={openNewChapterComposer}
      />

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

            {/* Offline Book Cache Trigger */}
            {!isOffline && (
              <button
                type="button"
                disabled={offlineCachingProgress !== null}
                onClick={() => {
                  setOfflineCachingProgress({ done: cachedChapterNumbers.length, total: chapters.length });
                  void cacheNovelOffline(slug, {
                    onProgress: (p) => setOfflineCachingProgress(p),
                  })
                    .then((info) => {
                      setSaveMessage(`已离线缓存《${title}》共 ${info.cachedChapters}/${info.totalChapters} 章，断网亦可随时追更。`);
                      onOfflineCacheUpdated?.();
                    })
                    .catch((err) => {
                      setSaveMessage(`离线缓存失败：${err instanceof Error ? err.message : String(err)}`);
                    })
                    .finally(() => {
                      setOfflineCachingProgress(null);
                    });
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 disabled:opacity-60 ${palette.border} ${
                  cachedChapterNumbers.length >= chapters.length && chapters.length > 0
                    ? "border-emerald-400/70 text-emerald-700"
                    : ""
                }`}
                title="将全书章节缓存到本机浏览器，离开电脑局域网也能离线追更"
              >
                {offlineCachingProgress ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                ) : (
                  <CloudDownload className="h-3.5 w-3.5" />
                )}
                <span className="hidden md:inline">
                  {offlineCachingProgress
                    ? `缓存 ${offlineCachingProgress.done}/${offlineCachingProgress.total}`
                    : cachedChapterNumbers.length >= chapters.length && chapters.length > 0
                      ? "已离线"
                      : "缓存离线"}
                </span>
              </button>
            )}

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
            {detail && !isOffline && (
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

            {!isOffline && (
              <>
                {onOpenBriefing && (
                  <button
                    type="button"
                    onClick={onOpenBriefing}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border}`}
                    title="打开完整作家态势总览与 AI 上下文编排"
                  >
                    <Compass className="h-3.5 w-3.5 text-amber-600" />
                    <span className="hidden sm:inline">态势</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => toggleRightPane("chat")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                    rightPaneOpen && rightPaneTab === "chat"
                      ? "border-stone-900 bg-stone-900 text-white"
                      : ""
                  }`}
                  title="打开/收起右侧 AI 写作对话面板 (⌘J / Ctrl+J)"
                >
                  <Bot className="h-3.5 w-3.5 text-amber-500" />
                  <span className="hidden sm:inline">AI 对话</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleRightPane("state")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                    rightPaneOpen && rightPaneTab === "state"
                      ? "bg-amber-600 text-white border-amber-600"
                      : ""
                  }`}
                  title="在编辑器右侧展开/收起实时态势速查栏（势力/人物物品/伏笔/前情）"
                >
                  <PanelRightOpen className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">态势栏</span>
                </button>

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
                  onClick={() => {
                    setCreatingChapter(false);
                    setActiveTabId(`chapter:${selectedChapter}`);
                    setEditing((v) => !v);
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                    editing ? "bg-amber-500 text-white border-amber-500" : ""
                  }`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{editing ? "取消编辑" : "手改"}</span>
                </button>
              </>
            )}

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

            {!isOffline && (
              <button
                type="button"
                disabled={consistencyChecking}
                onClick={() => void handleRunConsistencyCheck()}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                  consistencyReport?.verdict === "CONFLICT"
                    ? "border-rose-400 bg-rose-500/10 text-rose-700"
                    : consistencyReport?.verdict === "WARNING"
                      ? "border-amber-400 bg-amber-500/10 text-amber-800"
                      : ""
                }`}
                title="0-Token 核对当前正文与人物状态/物品归属/势力/数值账本是否存在冲突"
              >
                {consistencyChecking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span className="hidden md:inline">冲突体检</span>
              </button>
            )}
          </div>
        </div>

        {/* IDE Multi-Tab Bar */}
        {!isOffline && !creatingChapter && openTabs.length > 0 && (
          <IdeWorkspaceTabs
            tabs={openTabs}
            activeTabId={activeTabId}
            dirtyTabIds={dirtyTabIds}
            palette={palette}
            onSelectTab={handleSelectWorkspaceTab}
            onCloseTab={handleCloseWorkspaceTab}
          />
        )}

        {/* Active Document Tab (World Bible / Style Guide / Chapter Beats) OR Chapter Content */}
        {!isOffline && !creatingChapter && activeWorkspaceTab && activeWorkspaceTab.kind !== "chapter" ? (
          <div className="min-w-0 flex-1">
            <IdeDocumentPane
              slug={slug}
              kind={activeWorkspaceTab.kind}
              chapterNumber={
                activeWorkspaceTab.kind === "chapter_beats"
                  ? activeWorkspaceTab.chapterNumber
                  : undefined
              }
              refreshNonce={docRefreshNonce}
              palette={palette}
              onDirtyChange={handleTabDirtyChange}
              onSaved={() => {
                onChapterEdited();
                setStateSidebarNonce((n) => n + 1);
              }}
              onMentionToChat={(ref) => injectToChat({ ref, mode: "edit" })}
            />
          </div>
        ) : (
        <article
          className={`mx-auto w-full flex-1 px-5 py-8 sm:px-8 sm:py-10 ${
            editing ? "max-w-4xl" : "max-w-[72ch]"
          } ${showAudioBar ? "pb-36" : ""}`}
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

          {consistencyReport && (
            <div
              data-testid="consistency-report-banner"
              className={`mb-4 rounded-2xl border p-4 text-xs ${
                consistencyReport.verdict === "CLEAN"
                  ? "border-emerald-300 bg-emerald-50/90 text-emerald-950"
                  : consistencyReport.verdict === "WARNING"
                    ? "border-amber-300 bg-amber-50/90 text-amber-950"
                    : "border-rose-300 bg-rose-50/90 text-rose-950"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold">
                  {consistencyReport.verdict === "CLEAN" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  )}
                  0-Token 账本一致性体检：{consistencyReport.verdict}（{consistencyReport.score}/100）
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] opacity-75">
                    核对 {consistencyReport.checkedStats.charactersChecked} 人物 ·{" "}
                    {consistencyReport.checkedStats.activeItemsChecked} 活跃物 ·{" "}
                    {consistencyReport.checkedStats.factionsChecked} 势力 ·{" "}
                    {consistencyReport.checkedStats.numericResourcesChecked} 数值槽
                  </span>
                  <button
                    type="button"
                    onClick={() => setConsistencyReport(null)}
                    className="rounded p-0.5 opacity-70 hover:opacity-100"
                    aria-label="关闭冲突体检结果"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {consistencyReport.issues.length === 0 ? (
                <p className="mt-1.5 text-[11px]">
                  未发现已故角色出场、已归档道具误用、持有人错位、覆灭势力误动或数值守恒冲突。
                </p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {consistencyReport.issues.map((iss, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl bg-white/90 p-2.5 text-[11px] text-stone-800 ring-1 ring-stone-200"
                    >
                      <div className="font-semibold">
                        [{iss.severity === "error" ? "冲突" : "提醒"} · 第 {iss.paragraphIndex + 1} 段 ·{" "}
                        {iss.entityName}] {iss.detail}
                      </div>
                      <div className="mt-0.5 text-stone-500">摘录：{iss.snippet}</div>
                      <div className="mt-0.5 text-amber-800">建议：{iss.suggestion}</div>
                    </li>
                  ))}
                </ul>
              )}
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

          {creatingChapter ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                    作家共创写作台 · 新建第 {nextNewChapterNum} 章
                  </span>
                </div>
                <span className={`text-xs ${palette.muted}`}>
                  当前约 {newChapterBody.replace(/\s+/g, "").length} 字
                </span>
              </div>
              <input
                value={newChapterTitle}
                onChange={(e) => setNewChapterTitle(e.target.value)}
                placeholder="输入新章节标题，例如：夜探档案室"
                className={`w-full rounded-xl border px-4 py-2.5 text-lg font-bold ${palette.border} ${palette.card}`}
              />
              <textarea
                rows={18}
                value={newChapterBody}
                onChange={(e) => setNewChapterBody(e.target.value)}
                placeholder="在这里直接撰写本章正文，或在下方使用「AI 带上下文续写」基于当前势力格局、人物物品与前情共同推进……"
                className={`reader-serif w-full rounded-xl border p-4 text-base leading-8 ${palette.border} ${palette.card}`}
              />
              <CoWriteAssistDock
                slug={slug}
                chapterNumber={nextNewChapterNum}
                chapterTitle={newChapterTitle || `第${nextNewChapterNum}章`}
                currentBody={newChapterBody}
                writerIntent={writerIntent}
                onChangeWriterIntent={setWriterIntent}
                onAppendContinuation={(text) =>
                  setNewChapterBody((prev) =>
                    prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text.trim(),
                  )
                }
                palette={palette}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreatingChapter(false)}
                  className={`rounded-lg border px-4 py-2 text-sm ${palette.border}`}
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={creatingBusy || !newChapterTitle.trim() || !newChapterBody.trim()}
                  onClick={() => void handleCreateNewChapter()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {creatingBusy ? "保存新章节中..." : `保存第 ${nextNewChapterNum} 章`}
                </button>
              </div>
            </div>
          ) : loading ? (
            <div className={`py-20 text-center text-sm ${palette.muted}`}>正在加载章节正文...</div>
          ) : detail ? (
            editing ? (
              <div className="space-y-4">
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className={`w-full rounded-xl border px-4 py-2.5 text-lg font-bold ${palette.border} ${palette.card}`}
                />
                <NovelCodeMirrorEditor
                  ref={cmEditorRef}
                  slug={slug}
                  chapterNumber={detail.chapterNumber}
                  chapterTitle={editTitle || detail.title}
                  value={editBody}
                  onChange={setEditBody}
                  theme={theme}
                  fontSize={fontSize}
                  palette={palette}
                  diagnostics={diagItems}
                  pendingProposals={pendingChatProposals}
                  proposalBusyId={chatProposalBusyId}
                  onSave={() => void handleSaveEdit()}
                  onAskAiFix={(item) => {
                    const currentParas = editBody
                      .split(/\n+/)
                      .map((p) => p.trim())
                      .filter(Boolean);
                    const paraText =
                      item.paragraphIndex !== undefined ? currentParas[item.paragraphIndex] : undefined;
                    injectToChat({
                      mode: "edit",
                      ref:
                        paraText && item.paragraphIndex !== undefined
                          ? {
                              kind: "selection",
                              chapterNumber: detail.chapterNumber,
                              paragraphStart: item.paragraphIndex,
                              paragraphEnd: item.paragraphIndex,
                              text: paraText,
                            }
                          : {
                              kind: "chapter",
                              chapterNumber: detail.chapterNumber,
                              label: editTitle || detail.title,
                            },
                      prompt: `请修复第 ${detail.chapterNumber} 章的这条诊断问题：${item.detail}${item.suggestion ? `（参考建议：${item.suggestion}）` : ""}，并给出局部修改提案。`,
                    });
                  }}
                  onMentionSelection={(sel) =>
                    injectToChat({
                      mode: "edit",
                      ref: {
                        kind: "selection",
                        chapterNumber: detail.chapterNumber,
                        paragraphStart: sel.paragraphStart,
                        paragraphEnd: sel.paragraphEnd,
                        text: sel.text,
                      },
                    })
                  }
                  onAcceptProposalHunk={(proposalId, hunkId) => {
                    void chatPanelRef.current?.applyProposal(proposalId, [hunkId]);
                  }}
                  onRejectProposal={(proposalId) => {
                    void chatPanelRef.current?.rejectProposal(proposalId);
                  }}
                />
                <CoWriteAssistDock
                  slug={slug}
                  chapterNumber={detail.chapterNumber}
                  chapterTitle={editTitle || detail.title}
                  currentBody={editBody}
                  writerIntent={writerIntent}
                  onChangeWriterIntent={setWriterIntent}
                  onAppendContinuation={(text) =>
                    setEditBody((prev) =>
                      prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text.trim(),
                    )
                  }
                  palette={palette}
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
                    {loadedFromOffline && (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                        <WifiOff className="h-3 w-3" />
                        离线副本
                      </span>
                    )}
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

                <div
                  ref={proseContainerRef}
                  onMouseUp={handleProseSelectionCheck}
                  onTouchEnd={handleProseSelectionCheck}
                  className={`reader-serif reader-prose ${FONT_SIZE_CLASS[fontSize]}`}
                >
                  {paragraphs.map((p, idx) => {
                    const isSpoken = showAudioBar && speech.activeIndex === idx;
                    const offset = paragraphOffsets[idx];
                    return (
                      <div key={idx} className="group/para relative">
                        <p
                          ref={(el) => {
                            paragraphRefs.current[idx] = el;
                          }}
                          onClick={showAudioBar ? () => speech.jumpTo(idx) : undefined}
                          className={`${
                            showAudioBar ? "cursor-pointer rounded-lg px-2 py-1 -mx-2 transition-colors" : ""
                          } ${
                            flashParagraphIdx === idx
                              ? "rounded-lg bg-amber-500/20 px-2 py-1 -mx-2 ring-2 ring-amber-400 transition-all"
                              : isSpoken
                                ? "border-l-4 border-emerald-500 bg-emerald-500/15 pl-3 font-medium"
                                : showAudioBar
                                  ? "hover:bg-stone-500/10"
                                  : ""
                          }`}
                        >
                          {renderParagraphWithHighlight(p, highlightQuery)}
                        </p>
                        {!isOffline && !showAudioBar && (
                          <div className="font-sans absolute top-0.5 right-0 flex items-center gap-1 opacity-0 transition group-hover/para:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() =>
                                injectToChat({
                                  ref: {
                                    kind: "selection",
                                    chapterNumber: detail.chapterNumber,
                                    paragraphStart: idx,
                                    paragraphEnd: idx,
                                    text: p,
                                  },
                                  mode: "edit",
                                })
                              }
                              aria-label={`引用第${idx + 1}段到AI对话`}
                              title="将此段 @引用到右侧 AI 对话"
                              className="inline-flex items-center gap-0.5 rounded-full border border-stone-300 bg-white/95 px-2 py-0.5 text-[11px] font-medium text-stone-700 shadow-xs hover:bg-stone-100"
                            >
                              <AtSign className="h-3 w-3 text-amber-600" />
                              <span>对话</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectionFloating(null);
                                setInlineTarget({
                                  selectedText: p,
                                  startOffset: offset && offset.start >= 0 ? offset.start : undefined,
                                  endOffset: offset && offset.end > 0 ? offset.end : undefined,
                                });
                              }}
                              aria-label={`局部精修第${idx + 1}段`}
                              title="AI 局部精修此段（也可直接鼠标划词选中任意句子）"
                              className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-50/95 px-2 py-0.5 text-[11px] font-medium text-amber-900 shadow-xs hover:bg-amber-100"
                            >
                              <Sparkles className="h-3 w-3 text-amber-600" />
                              <span>局部精修</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Floating Selection Quick Action Pill */}
                {selectionFloating && !isOffline && !editing && !showAudioBar && (
                  <div
                    className="fixed z-40 flex -translate-x-1/2 items-center gap-1 rounded-full bg-stone-900 p-1 shadow-lg ring-1 ring-amber-400/50"
                    style={{ top: `${selectionFloating.top}px`, left: `${selectionFloating.left}px` }}
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const targetText = selectionFloating.text;
                        setSelectionFloating(null);
                        window.getSelection()?.removeAllRanges();
                        setInlineTarget({ selectedText: targetText });
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-stone-800"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      AI 局部精修
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        const targetText = selectionFloating.text;
                        setSelectionFloating(null);
                        window.getSelection()?.removeAllRanges();
                        injectToChat({
                          ref: {
                            kind: "selection",
                            chapterNumber: detail.chapterNumber,
                            paragraphStart: 0,
                            paragraphEnd: 0,
                            text: targetText,
                          },
                          mode: "edit",
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-full border-l border-stone-700 px-3 py-1 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
                    >
                      <AtSign className="h-3.5 w-3.5 text-amber-400" />
                      引用到 AI
                    </button>
                  </div>
                )}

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
          ) : (
            <div className={`my-10 rounded-2xl border p-8 text-center ${palette.border} ${palette.card}`}>
              <WifiOff className="mx-auto mb-3 h-8 w-8 text-amber-500" />
              <p className="text-sm font-semibold">第 {selectedChapter} 章尚未离线缓存</p>
              <p className={`mt-1.5 text-xs ${palette.muted}`}>
                {cachedChapterNumbers.length > 0
                  ? `当前设备已离线缓存 ${cachedChapterNumbers.length} 章，可先阅读已缓存章节，待重连电脑局域网后补齐新章。`
                  : "当前处于离线状态且本章未缓存，请在连回电脑局域网后点击「缓存离线」。"}
              </p>
              {cachedChapterNumbers.length > 0 && (
                <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                  {cachedChapterNumbers.slice(0, 8).map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => navigateToChapter(num)}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                    >
                      第 {num} 章
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </article>
        )}

        {/* Collapsible Bottom 0-Token IDE Diagnostics Bar */}
        {!isOffline && detail && (!activeWorkspaceTab || activeWorkspaceTab.kind === "chapter") && (
          <div className="sticky bottom-0 z-10">
            <IdeDiagnosticsBar
              chapterNumber={detail.chapterNumber}
              open={diagOpen}
              loading={diagLoading}
              lintScore={diagLintScore}
              consistencyScore={diagConsistencyScore}
              items={diagItems}
              palette={palette}
              onToggleOpen={() => setDiagOpen((v) => !v)}
              onRefresh={() =>
                void refreshDiagnostics(detail.chapterNumber, editing ? editBody : undefined)
              }
              onJumpToParagraph={(pIdx) => {
                if (editing) {
                  cmEditorRef.current?.jumpToParagraph(pIdx);
                  return;
                }
                const el = paragraphRefs.current[pIdx];
                if (el) {
                  el.scrollIntoView({ behavior: "smooth", block: "center" });
                  setFlashParagraphIdx(pIdx);
                  window.setTimeout(() => setFlashParagraphIdx((cur) => (cur === pIdx ? null : cur)), 2400);
                }
              }}
              onAskAiFix={(item) => {
                const paraText =
                  item.paragraphIndex !== undefined ? paragraphs[item.paragraphIndex] : undefined;
                injectToChat({
                  mode: "edit",
                  ref:
                    paraText && item.paragraphIndex !== undefined
                      ? {
                          kind: "selection",
                          chapterNumber: detail.chapterNumber,
                          paragraphStart: item.paragraphIndex,
                          paragraphEnd: item.paragraphIndex,
                          text: paraText,
                        }
                      : {
                          kind: "chapter",
                          chapterNumber: detail.chapterNumber,
                          label: detail.title,
                        },
                  prompt: `请修复第 ${detail.chapterNumber} 章的这条诊断问题：${item.detail}${item.suggestion ? `（参考建议：${item.suggestion}）` : ""}，并给出局部修改提案。`,
                });
              }}
            />
          </div>
        )}
      </div>

      {/* Right IDE Copilot Dock: AI Chat + Live Writer State Reference */}
      {rightPaneOpen && !isOffline && (
        <aside
          data-testid="ide-right-dock"
          className={`fixed inset-0 z-40 flex justify-end bg-stone-950/40 lg:sticky lg:inset-auto lg:top-14 lg:z-auto lg:h-[calc(100vh-3.5rem)] lg:w-[370px] xl:w-[410px] lg:shrink-0 lg:bg-transparent`}
        >
          <div
            className={`flex h-full w-full max-w-[92vw] flex-col border-l shadow-xl lg:max-w-none lg:shadow-none ${palette.border} ${palette.card}`}
          >
            {/* Right Dock Header Tabs */}
            <div className={`flex items-center justify-between border-b px-2.5 py-2 ${palette.border}`}>
              <div className={`inline-flex rounded-lg border p-0.5 text-xs ${palette.border}`}>
                <button
                  type="button"
                  onClick={() => setRightPaneTab("chat")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                    rightPaneTab === "chat"
                      ? "bg-stone-900 text-white"
                      : `${palette.muted} hover:bg-stone-500/10`
                  }`}
                >
                  <Bot className="h-3.5 w-3.5 text-amber-400" />
                  AI 对话
                </button>
                <button
                  type="button"
                  onClick={() => setRightPaneTab("state")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                    rightPaneTab === "state"
                      ? "bg-amber-600 text-white"
                      : `${palette.muted} hover:bg-stone-500/10`
                  }`}
                >
                  <Compass className="h-3.5 w-3.5" />
                  实时态势
                </button>
              </div>
              <button
                type="button"
                onClick={() => toggleRightPane()}
                aria-label="收起右侧副驾驶面板"
                title="收起面板 (⌘J / Ctrl+J)"
                className={`rounded-lg p-1 hover:bg-stone-500/10 ${palette.muted}`}
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden">
              {rightPaneTab === "chat" ? (
                <IdeChatPanel
                  ref={chatPanelRef}
                  slug={slug}
                  chapters={chapters}
                  activeChapterNumber={selectedChapter}
                  activeChapterTitle={editing ? editTitle : detail?.title}
                  activeChapterBody={editing ? editBody : detail?.body}
                  palette={palette}
                  incoming={chatInjection}
                  onPendingProposalsChange={handlePendingProposalsChange}
                  onInspectProposalInEditor={handleInspectProposalInEditor}
                  onAppendContinuation={(text) => {
                    if (!detail) return;
                    const base = editing ? editBody : detail.body;
                    const next = base.trim() ? `${base.trim()}\n\n${text.trim()}` : text.trim();
                    setEditTitle(editing ? editTitle : detail.title);
                    setEditBody(next);
                    setEditing(true);
                    setActiveTabId(`chapter:${detail.chapterNumber}`);
                    setSaveMessage("已将 /continue 续写内容追加到编辑器末尾，记得按 ⌘S 或点击保存。");
                  }}
                  onProposalApplied={(applied) => {
                    if (applied.target === "chapter") {
                      if (
                        applied.chapterNumber === selectedChapter &&
                        detail &&
                        applied.updatedBody !== undefined
                      ) {
                        setDetail({
                          ...detail,
                          title: applied.updatedTitle ?? detail.title,
                          body: applied.updatedBody,
                          hasDiff: true,
                        });
                        setEditTitle(applied.updatedTitle ?? detail.title);
                        setEditBody(applied.updatedBody);
                        setJustManualSaved(true);
                        setSaveMessage("已应用 AI 对话修改提案，可随时在对话卡片中一键撤销。");
                      } else {
                        reloadChapter();
                      }
                      onChapterEdited();
                    } else if (
                      applied.target === "world_bible" ||
                      applied.target === "style_guide" ||
                      applied.target === "chapter_beats"
                    ) {
                      setDocRefreshNonce((n) => n + 1);
                      onChapterEdited();
                    } else {
                      setStateSidebarNonce((n) => n + 1);
                      onChapterEdited();
                    }
                  }}
                  onCheckpointRestored={(ckpt) => {
                    if (ckpt.target === "chapter") {
                      if (ckpt.chapterNumber === selectedChapter && detail) {
                        setDetail({
                          ...detail,
                          title: ckpt.beforeTitle ?? detail.title,
                          body: ckpt.beforeContent,
                        });
                        setEditTitle(ckpt.beforeTitle ?? detail.title);
                        setEditBody(ckpt.beforeContent);
                      } else {
                        reloadChapter();
                      }
                      setSaveMessage("已从检查点撤销上次 AI 修改，正文与全文索引已恢复。");
                      onChapterEdited();
                    } else if (
                      ckpt.target === "world_bible" ||
                      ckpt.target === "style_guide" ||
                      ckpt.target === "chapter_beats"
                    ) {
                      setDocRefreshNonce((n) => n + 1);
                      onChapterEdited();
                    } else {
                      setStateSidebarNonce((n) => n + 1);
                      onChapterEdited();
                    }
                  }}
                />
              ) : (
                <div className="h-full overflow-y-auto">
                  <WriterStateSidebar
                    slug={slug}
                    palette={palette}
                    refreshNonce={stateSidebarNonce}
                    onClose={() => toggleRightPane()}
                    onOpenFullBriefing={onOpenBriefing}
                    onInsertReference={
                      editing || creatingChapter
                        ? (snippet) =>
                            setWriterIntent((prev) =>
                              prev.trim() ? `${prev.trim()}；${snippet}` : snippet,
                            )
                        : (snippet) =>
                            injectToChat({
                              mode: "ask",
                              prompt: `结合这条态势信息分析一下：${snippet}`,
                            })
                    }
                  />
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Mobile / Narrow-Screen Floating AI Copilot Drawer Trigger */}
      {!isOffline && !rightPaneOpen && !showAudioBar && (
        <button
          type="button"
          data-testid="mobile-ide-chat-fab"
          onClick={() => toggleRightPane("chat")}
          className="fixed right-4 bottom-20 z-30 inline-flex items-center gap-1.5 rounded-full bg-stone-900 px-3.5 py-2.5 text-xs font-semibold text-white shadow-lg ring-1 ring-amber-400/50 transition hover:bg-stone-800 sm:bottom-6 lg:hidden"
          title="打开 AI 写作对话抽屉"
        >
          <Bot className="h-4 w-4 text-amber-400" />
          <span>AI 副驾驶</span>
        </button>
      )}

      {/* Review & Beats Inspector Drawer (also pinned independently on wide screens) */}
      {showInspector && detail && (
        <ReaderInspectorDrawer
          detail={detail}
          activeLint={activeLint}
          palette={palette}
          onClose={() => setShowInspector(false)}
          onOpenDiff={() => setShowDiffModal(true)}
        />
      )}

      {/* Mobile TOC Slide-over */}
      <ReaderTocMobileDrawer
        slug={slug}
        open={showTocMobile}
        chapters={chapters}
        selectedChapter={selectedChapter}
        maxChapterRead={maxChapterRead}
        isOffline={isOffline}
        cachedChapterSet={cachedChapterSet}
        palette={palette}
        onClose={() => setShowTocMobile(false)}
        onSelectChapter={(num, chTitle) => {
          setCreatingChapter(false);
          navigateToChapter(num, chTitle);
        }}
        onCreateChapter={openNewChapterComposer}
      />

      {/* Floating Audio / TTS Player Bar */}
      {showAudioBar && speech.supported && detail && (
        <ReaderAudioBar
          detail={detail}
          paragraphsCount={paragraphs.length}
          speech={speech}
          palette={palette}
          multiVoiceEnabled={Boolean(voiceCast?.enabled)}
          isOffline={isOffline}
          dismissedVoiceTip={dismissedVoiceTip}
          onDismissVoiceTip={() => setDismissedVoiceTip(true)}
          onOpenVoiceCast={() => setShowVoiceCastModal(true)}
          onOpenTtsSettings={() => setShowTtsSettingsModal(true)}
          onClose={() => {
            speech.stop();
            setShowAudioBar(false);
          }}
        />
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
        isOffline={isOffline}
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

      {/* Reader Inline AI Co-Writing Modal */}
      {detail && inlineTarget && (
        <InlineRewriteModal
          open={Boolean(inlineTarget)}
          slug={slug}
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          fullBody={detail.body}
          selectedText={inlineTarget.selectedText}
          startOffset={inlineTarget.startOffset}
          endOffset={inlineTarget.endOffset}
          onClose={() => setInlineTarget(null)}
          onApplied={(nextBody, lintReport) => {
            setDetail({ ...detail, body: nextBody, hasDiff: true });
            setEditBody(nextBody);
            setEditLint(lintReport);
            setJustManualSaved(true);
            setSaveMessage(
              `已完成 AI 局部精修替换，实时双向 Linter 得分：${lintReport.score}/100 (${lintReport.verdict})`,
            );
            onChapterEdited();
          }}
        />
      )}

      {/* Multi-Voice Audiobook Casting Modal */}
      <VoiceCastModal
        open={showVoiceCastModal}
        slug={slug}
        bookTitle={title}
        onClose={() => setShowVoiceCastModal(false)}
        onSaved={(nextCast, chars) => {
          setVoiceCast(nextCast);
          setVoiceCharacters(chars);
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
