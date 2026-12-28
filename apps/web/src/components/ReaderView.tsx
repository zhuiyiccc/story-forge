import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { FileCheck2, History, Loader2, Plus, Save } from "lucide-react";
import { api } from "../api";
import { useSpeechReader } from "../hooks/useSpeechReader";
import { getOfflineChapter, saveOfflineChapter } from "../offline/offlineStore";
import { cacheNovelOffline } from "../offline/offlineSync";
import {
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
} from "../readingProgress";
import {
  buildChapterDraftKey,
  buildNewChapterDraftKey,
  clearLocalDraft,
  loadLocalDraft,
  saveLocalDraft,
  type LocalDraftRecord,
} from "../utils/draftStorage";
import { isImeComposing } from "../utils/keyboard";
import { confirmDialog, notifyToast } from "../utils/appFeedback";
import { DeletedChaptersList } from "./DeletedChaptersList";
import { DeleteChaptersModal } from "./reader/DeleteChaptersModal";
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
  ReadingLeading,
  ReadingProgress,
  ReadingTheme,
  ReadingWidth,
  VoiceCastCharacterHint,
  VoiceCastConfigData,
} from "../types";
import { READING_WIDTH_CLASS, THEME_CLASSES } from "./reader/readerTheme";
import { ErrorBoundary } from "./ErrorBoundary";
import {
  ReaderTocDesktopSidebar,
  ReaderTocMobileDrawer,
  type ProjectDocKind,
} from "./reader/ReaderTocPanel";
import { ReaderAudioBar } from "./reader/ReaderAudioBar";
import { CoWriteAssistDock } from "./reader/CoWriteAssistDock";
import { IdeWorkspaceTabs } from "./reader/IdeWorkspaceTabs";
import { IdeDocumentPane } from "./reader/IdeDocumentPane";
import { IdeDiagnosticsBar } from "./reader/IdeDiagnosticsBar";
import type { IdeChatPanelHandle, IncomingChatInjection } from "./reader/IdeChatPanel";
import type { NovelCodeMirrorEditorHandle } from "./reader/NovelCodeMirrorEditor";
import { ReaderToolbar } from "./reader/ReaderToolbar";
import { ChapterStatusBanners } from "./reader/ChapterStatusBanners";
import { NewChapterComposer } from "./reader/NewChapterComposer";
import { ChapterProseContent } from "./reader/ChapterProseContent";
import { OfflineUncachedNotice } from "./reader/OfflineUncachedNotice";
import { IdeRightCopilotDock, type RightCopilotTab } from "./reader/IdeRightCopilotDock";
import { ReaderInspectorDrawer } from "./reader/ReaderInspectorDrawer";
import { IdeSplitReferencePane } from "./reader/IdeSplitReferencePane";
import { ShortcutsHelpModal } from "./reader/ShortcutsHelpModal";
import { useReadingProgressTracker } from "./reader/useReadingProgressTracker";
import { PreWriteReviewCard } from "./PreWriteReviewCard";

const NovelCodeMirrorEditor = lazy(() =>
  import("./reader/NovelCodeMirrorEditor").then((m) => ({ default: m.NovelCodeMirrorEditor })),
);
const ReaderModalsHost = lazy(() =>
  import("./reader/ReaderModalsHost").then((m) => ({ default: m.ReaderModalsHost })),
);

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
  readingWidth?: ReadingWidth;
  onReadingWidthChange?: (w: ReadingWidth) => void;
  readingLeading?: ReadingLeading;
  onReadingLeadingChange?: (l: ReadingLeading) => void;
  onChapterEdited: () => void;
  onOpenBriefing?: () => void;
  onOpenBible?: () => void;
  onUnsavedChangesChange?: (dirty: boolean) => void;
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
  readingWidth = "standard",
  onReadingWidthChange,
  readingLeading = "comfortable",
  onReadingLeadingChange,
  onChapterEdited,
  onOpenBriefing,
  onOpenBible,
  onUnsavedChangesChange,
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
  const deferredEditBody = useDeferredValue(editBody);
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
  const [deletingChapters, setDeletingChapters] = useState(false);
  const [newChapterTitle, setNewChapterTitle] = useState("");
  const [newChapterBody, setNewChapterBody] = useState("");
  const [creatingBusy, setCreatingBusy] = useState(false);
  const preserveNoticeChapterRef = useRef<number | null>(null);
  const [writerIntent, setWriterIntent] = useState("");
  const [rightPaneOpen, setRightPaneOpen] = useState<boolean>(() => {
    try {
      if (typeof window !== "undefined" && window.innerWidth < 1024) return false;
      return localStorage.getItem("sf_ide_right_open") !== "0";
    } catch {
      return false;
    }
  });
  const [rightPaneTab, setRightPaneTab] = useState<RightCopilotTab>("chat");
  const [splitPaneOpen, setSplitPaneOpen] = useState(false);
  const autoCollapsedTocForSplitRef = useRef(false);
  const [focusMode, setFocusMode] = useState(false);
  const preFocusLayoutRef = useRef<{ toc: boolean; right: boolean } | null>(null);
  const [leftTocWidth, setLeftTocWidth] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("sf_toc_width"));
      return Number.isFinite(v) && v >= 200 && v <= 420 ? v : 256;
    } catch {
      return 256;
    }
  });
  const [rightDockWidth, setRightDockWidth] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("sf_ide_right_width"));
      return Number.isFinite(v) && v >= 300 && v <= 560 ? v : 390;
    } catch {
      return 390;
    }
  });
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

  // Reader capabilities: search, diff, chapter illustrations, TTS audio mode, shortcuts help
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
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
  const paragraphRefs = useRef<Array<HTMLParagraphElement | null>>([]);
  const detailRef = useRef<ChapterDetail | null>(null);
  detailRef.current = detail;
  const slugRef = useRef(slug);
  slugRef.current = slug;
  const selectedChapterRef = useRef(selectedChapter);
  selectedChapterRef.current = selectedChapter;

  const hasChapters = chapters.length > 0;
  const nextNewChapterNum = useMemo(
    () => chapters.reduce((m, c) => Math.max(m, c.chapterNumber), 0) + 1,
    [chapters],
  );
  const defaultNewChapterTitle = `第${nextNewChapterNum}章`;
  const isEditDirty =
    editing &&
    detail !== null &&
    (editBody !== detail.body || editTitle.trim() !== detail.title);
  const isNewChapterDirty =
    creatingChapter &&
    (newChapterBody.trim().length > 0 ||
      (newChapterTitle.trim().length > 0 && newChapterTitle.trim() !== defaultNewChapterTitle));
  const hasUnsavedChanges = isEditDirty || isNewChapterDirty || dirtyTabIds.size > 0;
  const [recoverableChapterDraft, setRecoverableChapterDraft] =
    useState<LocalDraftRecord | null>(null);
  const [recoverableNewChapterDraft, setRecoverableNewChapterDraft] =
    useState<LocalDraftRecord | null>(null);
  const palette = THEME_CLASSES[theme];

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

  const {
    scrollPercent,
    setScrollPercent,
    maxChapterRead,
    restoredBanner,
    setRestoredBanner,
    shouldRestoreRef,
    detectCurrentPosition,
    persistProgress,
    navigateToChapter,
  } = useReadingProgressTracker({
    slug,
    selectedChapter,
    detail,
    loading,
    editing,
    isEditDirty,
    isOffline,
    highlightQuery,
    paragraphsLength: paragraphs.length,
    initialReadingProgress,
    skipRestoreOnMount,
    paragraphRefs,
    onSelectChapter,
  });

  const reloadChapter = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const toggleTocDesktop = useCallback(() => {
    setShowTocDesktop((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sf_toc_open", next ? "1" : "0");
      } catch {
        // Ignore storage write errors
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
    if (preserveNoticeChapterRef.current === selectedChapter) {
      preserveNoticeChapterRef.current = null;
    } else {
      setEditLint(null);
      setSaveMessage(null);
    }
    setInlineTarget(null);
    setSelectionFloating(null);

    const syncRecoverableDraftForDetail = (d: ChapterDetail | null) => {
      if (!d) {
        setRecoverableChapterDraft(null);
        return;
      }
      const key = buildChapterDraftKey(slug, d.chapterNumber);
      const saved = loadLocalDraft(key);
      if (
        saved &&
        (saved.body !== d.body || (saved.title !== undefined && saved.title.trim() !== d.title))
      ) {
        setRecoverableChapterDraft(saved);
      } else {
        setRecoverableChapterDraft(null);
        if (saved) clearLocalDraft(key);
      }
    };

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
          syncRecoverableDraftForDetail(cached);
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
          syncRecoverableDraftForDetail(d);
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
          syncRecoverableDraftForDetail(cached);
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

  const toggleRightPane = useCallback(
    (preferredTab?: RightCopilotTab) => {
      if (focusMode) setFocusMode(false);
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
    },
    [rightPaneTab, focusMode],
  );

  const toggleSplitPane = useCallback(() => {
    setSplitPaneOpen((prev) => {
      const next = !prev;
      if (next) {
        if (
          typeof window !== "undefined" &&
          window.innerWidth < 1440 &&
          rightPaneOpen &&
          showTocDesktop
        ) {
          autoCollapsedTocForSplitRef.current = true;
          setShowTocDesktop(false);
        }
      } else if (autoCollapsedTocForSplitRef.current) {
        autoCollapsedTocForSplitRef.current = false;
        setShowTocDesktop(true);
      }
      return next;
    });
  }, [rightPaneOpen, showTocDesktop]);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      if (!prev) {
        preFocusLayoutRef.current = { toc: showTocDesktop, right: rightPaneOpen };
        setShowTocDesktop(false);
        setRightPaneOpen(false);
        return true;
      }
      const saved = preFocusLayoutRef.current;
      if (saved) {
        setShowTocDesktop(saved.toc);
        setRightPaneOpen(saved.right);
      } else {
        setShowTocDesktop(true);
      }
      return false;
    });
  }, [showTocDesktop, rightPaneOpen]);

  const startResizeLeftToc = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = leftTocWidth;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (ev: PointerEvent) => {
        const next = Math.max(200, Math.min(420, startW + (ev.clientX - startX)));
        setLeftTocWidth(next);
      };
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        const finalW = Math.max(200, Math.min(420, startW + (ev.clientX - startX)));
        try {
          localStorage.setItem("sf_toc_width", String(Math.round(finalW)));
        } catch {
          // ignore
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [leftTocWidth],
  );

  const startResizeRightDock = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = rightDockWidth;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (ev: PointerEvent) => {
        const next = Math.max(300, Math.min(560, startW + (startX - ev.clientX)));
        setRightDockWidth(next);
      };
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        const finalW = Math.max(300, Math.min(560, startW + (startX - ev.clientX)));
        try {
          localStorage.setItem("sf_ide_right_width", String(Math.round(finalW)));
        } catch {
          // ignore
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [rightDockWidth],
  );

  // Report unsaved state up to App shell (guards Studio tab switches, bookshelf nav & SW auto-reload)
  useEffect(() => {
    onUnsavedChangesChange?.(hasUnsavedChanges);
    return () => {
      onUnsavedChangesChange?.(false);
    };
  }, [hasUnsavedChanges, onUnsavedChangesChange]);

  // Auto-save dirty chapter prose to localStorage (debounced 400ms) so crashes/refreshes never lose writing
  useEffect(() => {
    if (!detail || !isEditDirty) return;
    const key = buildChapterDraftKey(slug, detail.chapterNumber);
    const timer = window.setTimeout(() => {
      saveLocalDraft(key, { title: editTitle, body: editBody });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [slug, detail, isEditDirty, editTitle, editBody]);

  // Auto-save dirty new-chapter prose to localStorage (debounced 400ms)
  useEffect(() => {
    if (!isNewChapterDirty) return;
    const key = buildNewChapterDraftKey(slug, nextNewChapterNum);
    const timer = window.setTimeout(() => {
      saveLocalDraft(key, { title: newChapterTitle, body: newChapterBody });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [slug, nextNewChapterNum, isNewChapterDirty, newChapterTitle, newChapterBody]);

  // Warn before closing browser tab if there are unsaved chapter, new-chapter, or project doc edits
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedChanges]);

  // A deleted chapter must not stay open in a tab
  useEffect(() => {
    setOpenTabs((prev) => {
      const kept = prev.filter(
        (t) => !("chapterNumber" in t) || chapters.some((c) => c.chapterNumber === t.chapterNumber),
      );
      return kept.length === prev.length ? prev : kept;
    });
  }, [chapters]);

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

  const confirmLeaveNewChapterIfDirty = useCallback(async (): Promise<boolean> => {
    if (isNewChapterDirty) {
      const ok = await confirmDialog({
        title: "新建章节有未保存的正文内容",
        message: "确定退出新建章节并暂存草稿吗？",
        confirmLabel: "暂存并退出",
        cancelLabel: "继续编写",
        tone: "warning",
      });
      if (!ok) return false;
      saveLocalDraft(buildNewChapterDraftKey(slug, nextNewChapterNum), {
        title: newChapterTitle,
        body: newChapterBody,
      });
    }
    return true;
  }, [isNewChapterDirty, slug, nextNewChapterNum, newChapterTitle, newChapterBody]);

  const handleOpenProjectDoc = useCallback(
    async (kind: ProjectDocKind) => {
      if (!(await confirmLeaveNewChapterIfDirty())) return;
      const curTab = openTabs.find((t) => t.id === activeTabId);
      const nextId = kind === "chapter_beats" ? `beats:${selectedChapter}` : kind;
      if (curTab && curTab.id !== nextId && curTab.kind !== "chapter" && dirtyTabIds.has(curTab.id)) {
        const ok = await confirmDialog({
          title: "当前文档标签页有未保存的修改",
          message: "确定切换标签吗？（未保存内容已自动暂存至本地草稿）",
          confirmLabel: "切换标签",
          cancelLabel: "继续编辑",
          tone: "warning",
        });
        if (!ok) return;
        setDirtyTabIds((prev) => {
          const next = new Set(prev);
          next.delete(curTab.id);
          return next;
        });
      }
      setCreatingChapter(false);
      const tab: IdeWorkspaceTab =
        kind === "world_bible"
          ? { id: "world_bible", kind: "world_bible", title: "world.md · 世界观" }
          : kind === "style_guide"
            ? { id: "style_guide", kind: "style_guide", title: "style-guide.md · 文风" }
            : {
                id: `beats:${selectedChapter}`,
                kind: "chapter_beats",
                chapterNumber: selectedChapter,
                title: `第${selectedChapter}章细纲`,
              };
      setOpenTabs((prev) => (prev.some((t) => t.id === tab.id) ? prev : [...prev.slice(-7), tab]));
      setActiveTabId(tab.id);
    },
    [selectedChapter, openTabs, activeTabId, dirtyTabIds, confirmLeaveNewChapterIfDirty],
  );

  const handleSelectWorkspaceTab = useCallback(
    async (tab: IdeWorkspaceTab) => {
      if (tab.id === activeTabId && !creatingChapter) return;
      if (!(await confirmLeaveNewChapterIfDirty())) return;
      const curTab = openTabs.find((t) => t.id === activeTabId);
      if (curTab && curTab.id !== tab.id && curTab.kind !== "chapter" && dirtyTabIds.has(curTab.id)) {
        const ok = await confirmDialog({
          title: "当前文档标签页有未保存的修改",
          message: "确定切换标签吗？（未保存内容已自动暂存至本地草稿）",
          confirmLabel: "切换标签",
          cancelLabel: "继续编辑",
          tone: "warning",
        });
        if (!ok) return;
        setDirtyTabIds((prev) => {
          const next = new Set(prev);
          next.delete(curTab.id);
          return next;
        });
      }
      if (tab.kind === "chapter" && tab.chapterNumber !== selectedChapter) {
        if (!(await navigateToChapter(tab.chapterNumber))) return;
        setCreatingChapter(false);
        setActiveTabId(tab.id);
        return;
      }
      setCreatingChapter(false);
      setActiveTabId(tab.id);
    },
    [
      activeTabId,
      creatingChapter,
      openTabs,
      dirtyTabIds,
      selectedChapter,
      navigateToChapter,
      confirmLeaveNewChapterIfDirty,
    ],
  );

  const handleCloseWorkspaceTab = useCallback(
    async (tabId: string) => {
      if (openTabs.length <= 1) return;
      const isClosingDirtyDoc = dirtyTabIds.has(tabId);
      const isClosingDirtyActiveChapter =
        tabId === `chapter:${selectedChapter}` && isEditDirty;
      if (isClosingDirtyDoc || isClosingDirtyActiveChapter) {
        const ok = await confirmDialog({
          title: "该标签页有未保存的修改",
          message: "确定关闭该标签页吗？（内容已自动暂存本地草稿）",
          confirmLabel: "关闭标签",
          cancelLabel: "继续编辑",
          tone: "warning",
        });
        if (!ok) return;
      }
      if (isClosingDirtyActiveChapter && detail) {
        saveLocalDraft(buildChapterDraftKey(slug, detail.chapterNumber), {
          title: editTitle,
          body: editBody,
        });
        setEditTitle(detail.title);
        setEditBody(detail.body);
        setEditing(false);
      }
      setDirtyTabIds((prev) => {
        if (!prev.has(tabId)) return prev;
        const next = new Set(prev);
        next.delete(tabId);
        return next;
      });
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
    [
      openTabs.length,
      dirtyTabIds,
      selectedChapter,
      isEditDirty,
      detail,
      slug,
      editTitle,
      editBody,
      activeTabId,
      onSelectChapter,
    ],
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

  const currentIdx = chapters.findIndex((c) => c.chapterNumber === selectedChapter);
  const prevCh = currentIdx > 0 ? chapters[currentIdx - 1] ?? null : null;
  const nextCh =
    currentIdx >= 0 && currentIdx < chapters.length - 1 ? chapters[currentIdx + 1] ?? null : null;

  // Global shortcuts: Cmd+K search, Cmd+\ TOC sidebar, Cmd+J AI Chat panel, Cmd+Shift+F Focus Mode, Alt+←/→ chapter, ? help
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (target.isContentEditable) return true;
      if (target.closest(".cm-editor")) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (
          editing &&
          e.target instanceof HTMLElement &&
          e.target.closest('[data-testid="novel-codemirror-wrapper"]')
        ) {
          cmEditorRef.current?.openCmdK();
        } else {
          setShowSearchModal(true);
        }
      } else if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        if (!isOffline) toggleFocusMode();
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
      } else if (
        e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !isTypingTarget(e.target)
      ) {
        if (e.key === "ArrowLeft" && prevCh) {
          e.preventDefault();
          navigateToChapter(prevCh.chapterNumber, prevCh.title);
        } else if (e.key === "ArrowRight" && nextCh) {
          e.preventDefault();
          navigateToChapter(nextCh.chapterNumber, nextCh.title);
        }
      } else if (
        e.key === "?" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isTypingTarget(e.target)
      ) {
        e.preventDefault();
        setShowShortcutsModal((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    editing,
    toggleTocDesktop,
    toggleRightPane,
    toggleFocusMode,
    isOffline,
    prevCh,
    nextCh,
    navigateToChapter,
  ]);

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
    const left = Math.min(Math.max(96, rect.left + rect.width / 2), window.innerWidth - 96);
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
      if (
        currentDetail &&
        currentDetail.chapterNumber === selectedChapter &&
        paragraphs.length > 0
      ) {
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
  }, [
    speech.activeIndex,
    speech.status,
    selectedChapter,
    paragraphs.length,
    setScrollPercent,
    persistProgress,
  ]);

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
        clearLocalDraft(buildChapterDraftKey(targetSlug, targetChapterNum));
        return;
      }
      clearLocalDraft(buildChapterDraftKey(targetSlug, targetChapterNum));
      setRecoverableChapterDraft(null);
      setDetail({ ...detail, title: nextTitle, body: nextBody, hasDiff: true });
      setEditLint(res.lintReport);
      setEditing(false);
      setJustManualSaved(true);
      setSaveMessage(
        `已保存，实时双向 Linter 得分：${res.lintReport.score}/100 (${res.lintReport.verdict})`,
      );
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
        `已提交第 ${detail.chapterNumber} 章${reviseMode === "polish" ? "定点精修" : "带意见重写"}任务，可在「章节创作」查看实时流，完成后自动刷新。`,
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
      setSaveMessage(
        `已启动第 ${detail.chapterNumber} 章记忆档案重同步（Archivist），完成后自动更新。`,
      );
      onChapterEdited();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setResyncing(false);
    }
  };

  const cancelEditing = useCallback(() => {
    if (detail) {
      if (isEditDirty) {
        const saved = saveLocalDraft(buildChapterDraftKey(slug, detail.chapterNumber), {
          title: editTitle,
          body: editBody,
        });
        setRecoverableChapterDraft(saved);
      }
      setEditTitle(detail.title);
      setEditBody(detail.body);
    }
    setEditing(false);
  }, [detail, isEditDirty, slug, editTitle, editBody]);

  const openNewChapterComposer = async () => {
    if (isEditDirty) {
      const ok = await confirmDialog({
        title: "当前章节有未保存的手改内容",
        message: "确定退出手改并新建章节吗？（草稿已自动暂存至本地）",
        confirmLabel: "暂存并新建",
        cancelLabel: "继续编辑",
        tone: "warning",
      });
      if (!ok) return;
    }
    if (isEditDirty && detail) {
      saveLocalDraft(buildChapterDraftKey(slug, detail.chapterNumber), {
        title: editTitle,
        body: editBody,
      });
      setEditTitle(detail.title);
      setEditBody(detail.body);
    }
    setShowTocMobile(false);
    setEditing(false);
    setShowReviseBox(false);
    setCreatingChapter(true);
    setNewChapterTitle(defaultNewChapterTitle);
    setNewChapterBody("");
    const savedNew = loadLocalDraft(buildNewChapterDraftKey(slug, nextNewChapterNum));
    if (
      savedNew &&
      (savedNew.body.trim().length > 0 ||
        (savedNew.title !== undefined && savedNew.title.trim() !== defaultNewChapterTitle))
    ) {
      setRecoverableNewChapterDraft(savedNew);
    } else {
      setRecoverableNewChapterDraft(null);
    }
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
      setSaveMessage("当前章节正文为空，请先输入文字再执行一致性体检。");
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
      clearLocalDraft(buildNewChapterDraftKey(slug, nextNewChapterNum));
      setRecoverableNewChapterDraft(null);
      setCreatingChapter(false);
      setEditLint(res.lintReport);
      setJustManualSaved(true);
      preserveNoticeChapterRef.current = res.chapterNumber;
      setSaveMessage(
        `已创建第 ${res.chapterNumber} 章《${res.title}》（${res.wordCount} 字 · Linter ${res.lintReport.score}/100）。建议点击右侧按钮将本章人物/势力/物品变动同步至记忆档案。`,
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

  const handleCacheOffline = () => {
    setOfflineCachingProgress({ done: cachedChapterNumbers.length, total: chapters.length });
    void cacheNovelOffline(slug, {
      onProgress: (p) => setOfflineCachingProgress(p),
    })
      .then((info) => {
        setSaveMessage(
          `已离线缓存《${title}》共 ${info.cachedChapters}/${info.totalChapters} 章，断网亦可随时追更。`,
        );
        onOfflineCacheUpdated?.();
      })
      .catch((err) => {
        setSaveMessage(`离线缓存失败：${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        setOfflineCachingProgress(null);
      });
  };

  const handleToggleAudioBar = () => {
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
  };

  const openDeleteChapters = () => {
    if (hasUnsavedChanges) {
      notifyToast("有没保存的修改，先保存或放弃，再删章节。", "info");
      return;
    }
    setDeletingChapters(true);
  };

  const handleChaptersChanged = (message: string) => {
    notifyToast(message, "success");
    setReloadNonce((n) => n + 1);
    onChapterEdited();
    onOfflineCacheUpdated?.();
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
          你可以直接手写/AI 共创第 1 章，或切换到「章节创作」标签页边写边选逐章推进。
        </p>
        {!isOffline && (
          <button
            type="button"
            onClick={() => void openNewChapterComposer()}
            className={`mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-xs transition ${palette.accentBtn}`}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            手写 / 共创第 1 章
          </button>
        )}
        {!isOffline && (
          <div className="mt-6 w-full max-w-lg">
            <DeletedChaptersList
              slug={slug}
              lastChapter={0}
              onRestored={() => handleChaptersChanged("章节已恢复。")}
            />
          </div>
        )}
      </div>
    );
  }

  const activeLint = editLint ?? detail?.review?.postPolishLint ?? detail?.review?.prePolishLint;
  const activeWorkspaceTab = openTabs.find((t) => t.id === activeTabId) ?? openTabs[0] ?? null;
  const activeDocKind: ProjectDocKind | null =
    activeWorkspaceTab && activeWorkspaceTab.kind !== "chapter" ? activeWorkspaceTab.kind : null;
  const isInspectorOpen = isOffline
    ? showInspector
    : rightPaneOpen && rightPaneTab === "inspector";
  const editWordCount = editing ? editBody.replace(/\s+/g, "").length : undefined;

  return (
    <div
      className={`flex min-h-[calc(100vh-3.5rem)] items-start ${palette.bg} ${palette.text} transition-colors`}
    >
      <ReaderTocDesktopSidebar
        slug={slug}
        chapters={chapters}
        selectedChapter={selectedChapter}
        maxChapterRead={maxChapterRead}
        showTocDesktop={showTocDesktop}
        widthPx={leftTocWidth}
        isOffline={isOffline}
        cachedChapterSet={cachedChapterSet}
        palette={palette}
        activeDocKind={activeDocKind}
        onOpenProjectDoc={handleOpenProjectDoc}
        onToggleTocDesktop={toggleTocDesktop}
        onSelectChapter={(num, chTitle) => {
          void (async () => {
            if (!(await confirmLeaveNewChapterIfDirty())) return;
            if (!(await navigateToChapter(num, chTitle))) return;
            setCreatingChapter(false);
            setActiveTabId(`chapter:${num}`);
          })();
        }}
        onCreateChapter={() => void openNewChapterComposer()}
        onDeleteChapters={openDeleteChapters}
        onResizeStart={startResizeLeftToc}
        onResetWidth={() => {
          setLeftTocWidth(256);
          try {
            localStorage.setItem("sf_toc_width", "256");
          } catch {
            // ignore
          }
        }}
      />

      {/* Main Reading Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <ReaderToolbar
          palette={palette}
          scrollPercent={scrollPercent}
          showTocDesktop={showTocDesktop}
          selectedChapter={selectedChapter}
          totalChapters={chapters.length}
          detail={detail}
          editing={editing}
          saving={saving}
          isEditDirty={isEditDirty}
          editWordCount={editWordCount}
          isOffline={isOffline}
          offlineCachingProgress={offlineCachingProgress}
          cachedChapterCount={cachedChapterNumbers.length}
          speechSupported={speech.supported}
          speechStatus={speech.status}
          showAudioBar={showAudioBar}
          fontSize={fontSize}
          theme={theme}
          readingWidth={readingWidth}
          readingLeading={readingLeading}
          rightPaneOpen={rightPaneOpen}
          rightPaneTab={rightPaneTab}
          splitPaneOpen={splitPaneOpen}
          focusMode={focusMode}
          showReviseBox={showReviseBox}
          showInspector={isInspectorOpen}
          consistencyChecking={consistencyChecking}
          consistencyReport={consistencyReport}
          onOpenMobileToc={() => setShowTocMobile(true)}
          onToggleTocDesktop={toggleTocDesktop}
          onOpenSearch={() => setShowSearchModal(true)}
          onCacheOffline={handleCacheOffline}
          onToggleAudioBar={handleToggleAudioBar}
          onOpenMediaModal={() => setShowMediaModal(true)}
          onOpenDiffModal={() => setShowDiffModal(true)}
          onFontSizeChange={onFontSizeChange}
          onThemeChange={onThemeChange}
          onReadingWidthChange={(w) => onReadingWidthChange?.(w)}
          onReadingLeadingChange={(l) => onReadingLeadingChange?.(l)}
          onOpenBriefing={onOpenBriefing}
          onOpenShortcuts={() => setShowShortcutsModal(true)}
          onToggleRightPane={toggleRightPane}
          onToggleSplitPane={toggleSplitPane}
          onToggleFocusMode={toggleFocusMode}
          onToggleReviseBox={() => setShowReviseBox((v) => !v)}
          onSaveEdit={() => void handleSaveEdit()}
          onToggleEditing={() => {
            void (async () => {
              if (editing) {
                cancelEditing();
                return;
              }
              if (!(await confirmLeaveNewChapterIfDirty())) return;
              setCreatingChapter(false);
              setActiveTabId(`chapter:${selectedChapter}`);
              if (detail) {
                const saved = loadLocalDraft(buildChapterDraftKey(slug, detail.chapterNumber));
                if (
                  saved &&
                  (saved.body !== detail.body ||
                    (saved.title !== undefined && saved.title.trim() !== detail.title))
                ) {
                  setRecoverableChapterDraft(saved);
                }
              }
              setEditing(true);
            })();
          }}
          onToggleInspector={() => {
            if (isOffline) {
              setShowInspector((v) => !v);
            } else {
              toggleRightPane("inspector");
            }
          }}
          onRunConsistencyCheck={() => void handleRunConsistencyCheck()}
        />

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
        {!isOffline &&
        !creatingChapter &&
        activeWorkspaceTab &&
        activeWorkspaceTab.kind !== "chapter" ? (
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
          <div className="flex min-w-0 flex-1 flex-col xl:flex-row">
            {splitPaneOpen && !isOffline && (
              <IdeSplitReferencePane
                slug={slug}
                chapters={chapters}
                activeChapterNumber={selectedChapter}
                palette={palette}
                refreshNonce={docRefreshNonce}
                onClose={toggleSplitPane}
                onMentionToChat={(ref) => injectToChat({ ref, mode: "edit" })}
              />
            )}
            <article
              className={`mx-auto w-full min-w-0 flex-1 px-5 py-8 transition-[max-width] duration-200 sm:px-8 sm:py-10 ${
                editing ? "max-w-4xl" : READING_WIDTH_CLASS[readingWidth]
              } ${showAudioBar ? "pb-48 sm:pb-36" : ""}`}
            >
            <ChapterStatusBanners
              palette={palette}
              highlightQuery={highlightQuery}
              highlightMatchParagraphs={highlightMatchParagraphs}
              onClearHighlight={() => setHighlightQuery("")}
              consistencyReport={consistencyReport}
              onDismissConsistencyReport={() => setConsistencyReport(null)}
              saveMessage={saveMessage}
              justManualSaved={justManualSaved}
              resyncing={resyncing}
              onResyncState={() => void handleResyncState()}
              showReviseBox={showReviseBox}
              detail={detail}
              reviseMode={reviseMode}
              reviseNote={reviseNote}
              revising={revising}
              onChangeReviseMode={setReviseMode}
              onChangeReviseNote={setReviseNote}
              onCloseReviseBox={() => setShowReviseBox(false)}
              onSubmitDirectorRevise={handleDirectorRevise}
            />

            {creatingChapter ? (
              <div className="space-y-3">
                {recoverableNewChapterDraft && !isNewChapterDirty && (
                  <div
                    data-testid="draft-recovery-banner"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/70 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <History className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      检测到上次未保存的新建章节草稿
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (recoverableNewChapterDraft.title) {
                            setNewChapterTitle(recoverableNewChapterDraft.title);
                          }
                          setNewChapterBody(recoverableNewChapterDraft.body);
                          setRecoverableNewChapterDraft(null);
                        }}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${palette.accentBtn}`}
                      >
                        恢复草稿
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearLocalDraft(buildNewChapterDraftKey(slug, nextNewChapterNum));
                          setRecoverableNewChapterDraft(null);
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] hover:bg-stone-500/10 ${palette.border}`}
                      >
                        丢弃草稿
                      </button>
                    </div>
                  </div>
                )}
                <NewChapterComposer
                  slug={slug}
                  chapterNumber={nextNewChapterNum}
                  title={newChapterTitle}
                  body={newChapterBody}
                  writerIntent={writerIntent}
                  busy={creatingBusy}
                  palette={palette}
                  onChangeTitle={setNewChapterTitle}
                  onChangeBody={setNewChapterBody}
                  onChangeWriterIntent={setWriterIntent}
                  onCancel={() => {
                    if (isNewChapterDirty) {
                      const saved = saveLocalDraft(
                        buildNewChapterDraftKey(slug, nextNewChapterNum),
                        { title: newChapterTitle, body: newChapterBody },
                      );
                      setRecoverableNewChapterDraft(saved);
                    }
                    setNewChapterBody("");
                    setCreatingChapter(false);
                  }}
                  onSubmit={() => void handleCreateNewChapter()}
                />
              </div>
            ) : loading ? (
              <div className={`py-20 text-center text-sm ${palette.muted}`}>
                正在加载章节正文...
              </div>
            ) : detail ? (
              editing ? (
                <div className="space-y-4">
                  {recoverableChapterDraft && !isEditDirty && (
                    <div
                      data-testid="draft-recovery-banner"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/70 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <History className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        检测到本章上次未保存的手改草稿
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (recoverableChapterDraft.title !== undefined) {
                              setEditTitle(recoverableChapterDraft.title);
                            }
                            setEditBody(recoverableChapterDraft.body);
                            setRecoverableChapterDraft(null);
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${palette.accentBtn}`}
                        >
                          恢复草稿
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            clearLocalDraft(buildChapterDraftKey(slug, detail.chapterNumber));
                            setRecoverableChapterDraft(null);
                          }}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] hover:bg-stone-500/10 ${palette.border}`}
                        >
                          丢弃草稿
                        </button>
                      </div>
                    </div>
                  )}
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className={`w-full rounded-xl border px-4 py-2.5 text-lg font-bold ${palette.border} ${palette.card}`}
                  />
                  <Suspense
                    fallback={
                      <div
                        className={`flex min-h-[420px] items-center justify-center rounded-xl border text-xs ${palette.border} ${palette.card} ${palette.muted}`}
                      >
                        <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-600" />
                        正在加载 CodeMirror 6 编辑器...
                      </div>
                    }
                  >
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
                          item.paragraphIndex !== undefined
                            ? currentParas[item.paragraphIndex]
                            : undefined;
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
                  </Suspense>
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
                      onClick={cancelEditing}
                      className={`rounded-lg border px-4 py-2 text-sm ${palette.border}`}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveEdit}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-50 ${palette.accentBtn}`}
                    >
                      <Save className="h-4 w-4" aria-hidden="true" />
                      {saving ? "保存并质检中..." : "保存并实时运行 Linter"}
                    </button>
                  </div>
                </div>
              ) : (
                <ChapterProseContent
                  detail={detail}
                  palette={palette}
                  fontSize={fontSize}
                  readingLeading={readingLeading}
                  loadedFromOffline={loadedFromOffline}
                  isOffline={isOffline}
                  showAudioBar={showAudioBar}
                  speechActiveIndex={speech.activeIndex}
                  paragraphs={paragraphs}
                  paragraphOffsets={paragraphOffsets}
                  highlightQuery={highlightQuery}
                  flashParagraphIdx={flashParagraphIdx}
                  proseContainerRef={proseContainerRef}
                  paragraphRefs={paragraphRefs}
                  selectionFloating={selectionFloating}
                  prevCh={prevCh}
                  nextCh={nextCh}
                  onOpenMediaModal={() => setShowMediaModal(true)}
                  onProseSelectionCheck={handleProseSelectionCheck}
                  onJumpSpeechTo={(idx) => speech.jumpTo(idx)}
                  onMentionToChat={(ref) => injectToChat({ ref, mode: "edit" })}
                  onStartInlineRewrite={setInlineTarget}
                  onClearSelectionFloating={() => setSelectionFloating(null)}
                  onNavigateToChapter={navigateToChapter}
                />
              )
            ) : (
              <OfflineUncachedNotice
                selectedChapter={selectedChapter}
                cachedChapterNumbers={cachedChapterNumbers}
                palette={palette}
                onSelectCachedChapter={(num) => navigateToChapter(num)}
              />
            )}
            </article>
          </div>
        )}

        {/* Collapsible Bottom 0-Token IDE Diagnostics Bar */}
        {!isOffline &&
          !showAudioBar &&
          detail &&
          (!activeWorkspaceTab || activeWorkspaceTab.kind === "chapter") && (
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
                  window.setTimeout(
                    () => setFlashParagraphIdx((cur) => (cur === pIdx ? null : cur)),
                    2400,
                  );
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

      {/* Right IDE Copilot Dock: AI Chat + Live Writer State Reference (isolated ErrorBoundary protects prose editor) */}
      <ErrorBoundary fallbackTitle="AI 协作副驾驶渲染异常">
        <IdeRightCopilotDock
          slug={slug}
          chapters={chapters}
          selectedChapter={selectedChapter}
          detail={detail}
          activeLint={activeLint}
          editing={editing}
          creatingChapter={creatingChapter}
          editTitle={editTitle}
          editBody={deferredEditBody}
        isOffline={isOffline}
        showAudioBar={showAudioBar}
        rightPaneOpen={rightPaneOpen}
        rightPaneTab={rightPaneTab}
        widthPx={rightDockWidth}
        stateSidebarNonce={stateSidebarNonce}
        chatInjection={chatInjection}
        palette={palette}
        chatPanelRef={chatPanelRef}
        onSelectTab={setRightPaneTab}
        onToggleRightPane={toggleRightPane}
        onOpenDiffModal={() => setShowDiffModal(true)}
        onResizeStart={startResizeRightDock}
        onResetWidth={() => {
          setRightDockWidth(390);
          try {
            localStorage.setItem("sf_ide_right_width", "390");
          } catch {
            // ignore
          }
        }}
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
          setSaveMessage(
            "已将 /continue 续写内容追加到编辑器末尾，记得按 ⌘S 或点击保存。",
          );
        }}
        onProposalApplied={(applied) => {
          if (applied.target === "chapter") {
            if (
              applied.chapterNumber === selectedChapter &&
              detail &&
              applied.updatedBody !== undefined
            ) {
              clearLocalDraft(buildChapterDraftKey(slug, selectedChapter));
              setRecoverableChapterDraft(null);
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
            setDocRefreshNonce((n) => n + 1);
            onChapterEdited();
          } else if (applied.target === "multi_chapter") {
            const list = applied.updatedChapters ?? [];
            const activeUpdated = list.find((u) => u.chapterNumber === selectedChapter);
            for (const item of list) {
              clearLocalDraft(buildChapterDraftKey(slug, item.chapterNumber));
            }
            if (activeUpdated && detail) {
              setRecoverableChapterDraft(null);
              setDetail({
                ...detail,
                title: activeUpdated.title,
                body: activeUpdated.body,
                hasDiff: true,
              });
              setEditTitle(activeUpdated.title);
              setEditBody(activeUpdated.body);
              setJustManualSaved(true);
            } else {
              reloadChapter();
            }
            setDocRefreshNonce((n) => n + 1);
            setSaveMessage(
              `已批量应用跨章联动修改（共 ${list.length} 章），可随时在对话卡片中整批一键撤销。`,
            );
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
            setDocRefreshNonce((n) => n + 1);
            setSaveMessage("已从检查点撤销上次 AI 修改，正文与全文索引已恢复。");
            onChapterEdited();
          } else if (ckpt.target === "multi_chapter") {
            const snap = ckpt.multiChapterSnapshots?.find(
              (s) => s.chapterNumber === selectedChapter,
            );
            if (snap && detail) {
              setDetail({
                ...detail,
                title: snap.beforeTitle,
                body: snap.beforeContent,
              });
              setEditTitle(snap.beforeTitle);
              setEditBody(snap.beforeContent);
            } else {
              reloadChapter();
            }
            setDocRefreshNonce((n) => n + 1);
            setSaveMessage(
              `已整批撤销跨章联动修改（恢复 ${ckpt.multiChapterSnapshots?.length ?? 0} 章正文与全文索引）。`,
            );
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
      </ErrorBoundary>

      {/* Offline-only standalone Inspector Drawer (online mode uses unified IdeRightCopilotDock inspector tab) */}
      {isOffline && showInspector && detail && (
        <ReaderInspectorDrawer
          detail={detail}
          activeLint={activeLint}
          palette={palette}
          onClose={() => setShowInspector(false)}
          onOpenDiff={() => setShowDiffModal(true)}
        />
      )}

      {/* Mobile TOC Slide-over */}
      {deletingChapters && (
        <DeleteChaptersModal
          slug={slug}
          chapters={chapters}
          onClose={() => setDeletingChapters(false)}
          onChanged={handleChaptersChanged}
        />
      )}

      <ReaderTocMobileDrawer
        slug={slug}
        open={showTocMobile}
        chapters={chapters}
        selectedChapter={selectedChapter}
        maxChapterRead={maxChapterRead}
        isOffline={isOffline}
        cachedChapterSet={cachedChapterSet}
        palette={palette}
        activeDocKind={activeDocKind}
        onOpenProjectDoc={handleOpenProjectDoc}
        onClose={() => setShowTocMobile(false)}
        onSelectChapter={(num, chTitle) => {
          void (async () => {
            if (!(await confirmLeaveNewChapterIfDirty())) return;
            if (!(await navigateToChapter(num, chTitle))) return;
            setCreatingChapter(false);
            setActiveTabId(`chapter:${num}`);
            setShowTocMobile(false);
          })();
        }}
        onCreateChapter={() => void openNewChapterComposer()}
        onDeleteChapters={openDeleteChapters}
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

      <ShortcutsHelpModal
        open={showShortcutsModal}
        palette={palette}
        onClose={() => setShowShortcutsModal(false)}
      />

      <Suspense fallback={null}>
        <ReaderModalsHost
          slug={slug}
          bookTitle={title}
        isOffline={isOffline}
        detail={detail}
        palette={palette}
        showAudioBar={showAudioBar}
        restoredBanner={restoredBanner}
        onDismissRestoredBanner={() => setRestoredBanner(null)}
        showSearchModal={showSearchModal}
        onCloseSearchModal={() => setShowSearchModal(false)}
        onJumpToChapterFromSearch={(chNum, q) => {
          shouldRestoreRef.current = false;
          setRestoredBanner(null);
          setHighlightQuery(q);
          if (chNum !== selectedChapter) {
            onSelectChapter(chNum);
          }
        }}
        showDiffModal={showDiffModal}
        onCloseDiffModal={() => setShowDiffModal(false)}
        showMediaModal={showMediaModal}
        onCloseMediaModal={() => setShowMediaModal(false)}
        onMediaUpdated={() => {
          reloadChapter();
          onChapterEdited();
        }}
        onOpenImageSettingsFromMedia={() => {
          setShowMediaModal(false);
          setShowImageSettingsModal(true);
        }}
        showImageSettingsModal={showImageSettingsModal}
        onCloseImageSettingsModal={() => setShowImageSettingsModal(false)}
        onImageSettingsChanged={() => {
          setShowImageSettingsModal(false);
          setShowMediaModal(true);
        }}
        inlineTarget={inlineTarget}
        onCloseInlineModal={() => setInlineTarget(null)}
        onInlineApplied={(nextBody, lintReport) => {
          if (!detail) return;
          setDetail({ ...detail, body: nextBody, hasDiff: true });
          setEditBody(nextBody);
          setEditLint(lintReport);
          setJustManualSaved(true);
          setSaveMessage(
            `已完成 AI 局部精修替换，实时双向 Linter 得分：${lintReport.score}/100 (${lintReport.verdict})`,
          );
          onChapterEdited();
        }}
        showVoiceCastModal={showVoiceCastModal}
        onCloseVoiceCastModal={() => setShowVoiceCastModal(false)}
        onVoiceCastSaved={(nextCast, chars) => {
          setVoiceCast(nextCast);
          setVoiceCharacters(chars);
        }}
        showTtsSettingsModal={showTtsSettingsModal}
        onCloseTtsSettingsModal={() => setShowTtsSettingsModal(false)}
        onTtsSettingsChanged={() => {
          setShowTtsSettingsModal(false);
          void speech.refreshTtsConfig().then((cfg) => {
            if (cfg?.hasKey) {
              speech.setEngine("ai");
            }
          });
        }}
      />
      </Suspense>
    </div>
  );
}
