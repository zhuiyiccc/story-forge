import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BookMarked,
  BookOpen,
  Database,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from "lucide-react";
import { ApiError, api } from "./api";
import { BookshelfView } from "./components/BookshelfView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { THEME_CLASSES } from "./components/reader/readerTheme";
import { ReaderView } from "./components/ReaderView";
import { UpdateBanner } from "./components/UpdateBanner";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { confirmDialog } from "./utils/appFeedback";
import {
  appendLiveStreamDelta,
  finishLiveStreamPreview,
  setLiveStreamPreview,
} from "./utils/liveStreamStore";

const RunConsoleView = lazy(() =>
  import("./components/RunConsoleView").then((m) => ({ default: m.RunConsoleView })),
);
const BibleEditorView = lazy(() =>
  import("./components/BibleEditorView").then((m) => ({ default: m.BibleEditorView })),
);
const MemoryLedgerView = lazy(() =>
  import("./components/MemoryLedgerView").then((m) => ({ default: m.MemoryLedgerView })),
);
import {
  getOfflineBook,
  getOfflineBookSummaryMap,
  listOfflineBooks,
  saveOfflineBookOverview,
  type OfflineBookBadgeInfo,
} from "./offline/offlineStore";
import { flushPendingReadingProgress } from "./offline/offlineSync";
import {
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
  saveLocalReadingProgress,
} from "./readingProgress";
import type {
  FontSize,
  HealthInfo,
  JobSnapshot,
  NovelListItem,
  NovelOverview,
  ReadingLeading,
  ReadingTheme,
  ReadingWidth,
  StreamBufferedEvent,
} from "./types";

type StudioTab = "reader" | "run" | "bible" | "memory";

function StudioViewFallback() {
  return (
    <div className="flex items-center justify-center py-24 text-xs text-stone-500">
      <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-600" />
      正在加载工作台视图...
    </div>
  );
}

export function App() {
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const updater = useAppUpdater({ deferAutoReload: hasUnsavedChanges });
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [novels, setNovels] = useState<NovelListItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>("reader");
  const [overview, setOverview] = useState<NovelOverview | null>(null);
  const [selectedChapter, setSelectedChapter] = useState<number>(1);
  const [skipReaderRestore, setSkipReaderRestore] = useState<boolean>(false);
  const [liveJob, setLiveJob] = useState<JobSnapshot | null>(null);
  const [streamEvents, setStreamEvents] = useState<StreamBufferedEvent[]>([]);
  const chapterInitSlugRef = useRef<string | null>(null);
  const selectedSlugRef = useRef<string | null>(null);
  const overviewReqSeqRef = useRef(0);

  const [requiresPairing, setRequiresPairing] = useState(false);
  const [lanDisabledMessage, setLanDisabledMessage] = useState<string | null>(null);
  const [pairingCodeInput, setPairingCodeInput] = useState("");
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );
  const [offlineCacheMap, setOfflineCacheMap] = useState<Record<string, OfflineBookBadgeInfo>>({});
  const [syncedOfflineNotice, setSyncedOfflineNotice] = useState<string | null>(null);

  const refreshOfflineMap = useCallback(async () => {
    const map = await getOfflineBookSummaryMap();
    setOfflineCacheMap(map);
  }, []);

  useEffect(() => {
    selectedSlugRef.current = selectedSlug;
  }, [selectedSlug]);

  const [readingTheme, setReadingTheme] = useState<ReadingTheme>(() => {
    const saved = localStorage.getItem("sf_theme");
    return saved === "sepia" || saved === "dark" ? saved : "light";
  });
  const [fontSize, setFontSize] = useState<FontSize>(() => {
    const saved = localStorage.getItem("sf_font");
    return saved === "sm" || saved === "lg" ? saved : "md";
  });
  const [readingWidth, setReadingWidth] = useState<ReadingWidth>(() => {
    const saved = localStorage.getItem("sf_width");
    return saved === "narrow" || saved === "wide" ? saved : "standard";
  });
  const [readingLeading, setReadingLeading] = useState<ReadingLeading>(() => {
    const saved = localStorage.getItem("sf_leading");
    return saved === "compact" || saved === "relaxed" ? saved : "comfortable";
  });

  const handleThemeChange = (t: ReadingTheme) => {
    setReadingTheme(t);
    localStorage.setItem("sf_theme", t);
  };

  const handleFontSizeChange = (f: FontSize) => {
    setFontSize(f);
    localStorage.setItem("sf_font", f);
  };

  const handleReadingWidthChange = (w: ReadingWidth) => {
    setReadingWidth(w);
    localStorage.setItem("sf_width", w);
  };

  const handleReadingLeadingChange = (l: ReadingLeading) => {
    setReadingLeading(l);
    localStorage.setItem("sf_leading", l);
  };

  // Sync root dataset theme & browser/PWA theme-color bar globally across Bookshelf + all Studio views
  useEffect(() => {
    document.documentElement.dataset.studioTheme = readingTheme;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;
    meta.content = THEME_CLASSES[readingTheme].themeColorHex;
  }, [readingTheme]);

  const refreshLibrary = useCallback(async () => {
    setLoadingList(true);
    try {
      const [h, list] = await Promise.all([api.health(), api.listNovels()]);
      setIsOffline(false);
      setRequiresPairing(false);
      setLanDisabledMessage(null);
      setHealth(h);
      setNovels(list.novels);
      const synced = await flushPendingReadingProgress();
      if (synced > 0) {
        setSyncedOfflineNotice(`已自动同步 ${synced} 本书的离线阅读进度至电脑宿主`);
        window.setTimeout(() => setSyncedOfflineNotice(null), 5000);
        // Re-fetch list so readingProgress badges immediately reflect synced state
        const refreshed = await api.listNovels().catch(() => null);
        if (refreshed) setNovels(refreshed.novels);
      }
      await refreshOfflineMap();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.requiresPairing) {
          setIsOffline(false);
          setRequiresPairing(true);
          setLanDisabledMessage(null);
        } else if (err.lanDisabled) {
          setIsOffline(false);
          setLanDisabledMessage(err.message);
        }
      } else {
        // Network / host unreachable -> fall back to IndexedDB offline library
        setIsOffline(true);
        const cachedBooks = await listOfflineBooks();
        setNovels(cachedBooks.map((b) => b.listItem));
        await refreshOfflineMap();
      }
    } finally {
      setLoadingList(false);
    }
  }, [refreshOfflineMap]);

  const refreshOverview = useCallback(async (slug: string) => {
    const reqSeq = ++overviewReqSeqRef.current;
    const applyOverview = (ov: NovelOverview) => {
      if (selectedSlugRef.current !== slug || reqSeq !== overviewReqSeqRef.current) {
        return;
      }
      setOverview(ov);
      setLiveJob(ov.job);

      const localProgress = loadLocalReadingProgress(slug);
      const bestProgress = resolveLatestReadingProgress(ov.readingProgress, localProgress);
      if (
        ov.readingProgress &&
        (!localProgress ||
          (Date.parse(ov.readingProgress.updatedAt) || 0) > (Date.parse(localProgress.updatedAt) || 0))
      ) {
        saveLocalReadingProgress(slug, ov.readingProgress);
      }

      if (chapterInitSlugRef.current !== slug) {
        chapterInitSlugRef.current = slug;
        if (ov.chapters.length === 0) {
          setSelectedChapter(0);
        } else if (
          bestProgress &&
          ov.chapters.some((c) => c.chapterNumber === bestProgress.chapterNumber)
        ) {
          setSelectedChapter(bestProgress.chapterNumber);
        } else {
          setSelectedChapter(ov.chapters[0]!.chapterNumber);
        }
      } else {
        setSelectedChapter((prev) => {
          if (ov.chapters.length === 0) return 0;
          if (ov.chapters.some((c) => c.chapterNumber === prev)) return prev;
          return ov.chapters[ov.chapters.length - 1]!.chapterNumber;
        });
      }
    };

    try {
      const ov = await api.getNovel(slug);
      setIsOffline(false);
      applyOverview(ov);
      void saveOfflineBookOverview(slug, ov).then(() => refreshOfflineMap());
    } catch (err) {
      if (!(err instanceof ApiError)) {
        const cached = await getOfflineBook(slug);
        if (cached) {
          setIsOffline(true);
          applyOverview({ ...cached.overview, job: null });
        }
      }
    }
  }, [refreshOfflineMap]);

  useEffect(() => {
    const bootstrap = async () => {
      const params = new URLSearchParams(window.location.search);
      const pairToken = params.get("pair");
      if (pairToken) {
        try {
          await api.pairLanDevice({ token: pairToken });
        } catch {
          // fall through to refreshLibrary which surfaces pairing UI if token expired
        }
        params.delete("pair");
        const nextSearch = params.toString();
        const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
        window.history.replaceState({}, "", cleanUrl);
      }
      await refreshLibrary();
    };
    void bootstrap();
  }, [refreshLibrary]);

  useEffect(() => {
    const onOffline = () => {
      setIsOffline(true);
    };
    const onOnline = () => {
      void refreshLibrary().then(() => {
        if (selectedSlugRef.current) {
          void refreshOverview(selectedSlugRef.current);
        }
      });
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [refreshLibrary, refreshOverview]);

  // Connect to SSE stream whenever a novel is open (skip when offline)
  useEffect(() => {
    if (!selectedSlug) {
      setOverview(null);
      setLiveJob(null);
      setLiveStreamPreview(null);
      setStreamEvents([]);
      return;
    }

    setStreamEvents([]);
    setLiveStreamPreview(null);
    void refreshOverview(selectedSlug);

    if (isOffline) {
      return;
    }

    const eventKey = (ev: StreamBufferedEvent) => `${ev.jobId ?? "job"}:${ev.seq}`;

    const close = api.openStream(selectedSlug, {
      onSnapshot: (job) => {
        setLiveJob(job);
        setLiveStreamPreview(job?.livePreview ?? null);
      },
      onEvent: (item) => {
        const t = item.event.type;
        if (t === "text_stream_start") {
          setLiveStreamPreview({
            chapterNumber: Number(item.event.chapterNumber ?? 0),
            stage: item.event.stage === "POLISH" ? "POLISH" : "DRAFT",
            attempt: typeof item.event.attempt === "number" ? item.event.attempt : undefined,
            label: typeof item.event.label === "string" ? item.event.label : undefined,
            text: "",
            charCount: 0,
            streaming: true,
            updatedAt: item.timestamp,
          });
          return;
        }
        if (t === "text_stream_delta") {
          const delta = typeof item.event.delta === "string" ? item.event.delta : "";
          const chNum = Number(item.event.chapterNumber ?? 0);
          const stage = item.event.stage === "POLISH" ? "POLISH" : "DRAFT";
          const accumulatedChars = Number(item.event.accumulatedChars ?? 0);
          appendLiveStreamDelta({
            chapterNumber: chNum,
            stage,
            delta,
            accumulatedChars,
            timestamp: item.timestamp,
          });
          return;
        }
        if (t === "text_stream_end") {
          const totalChars = Number(item.event.totalChars ?? 0);
          finishLiveStreamPreview(totalChars, item.timestamp);
          return;
        }

        setStreamEvents((prev) => {
          const incomingKey = eventKey(item);
          if (prev.some((x) => eventKey(x) === incomingKey)) return prev;
          return [...prev.slice(-299), item];
        });
        if (
          t === "chapter_started" ||
          t === "chapter_committed" ||
          t === "chapter_revised" ||
          t === "job_finished"
        ) {
          setLiveStreamPreview(null);
        }
        if (t === "job_started") {
          setLiveJob({
            jobId: String(item.event.jobId ?? item.jobId ?? "running"),
            slug: selectedSlug,
            kind: (item.event.kind as JobSnapshot["kind"]) ?? "run",
            status: "running",
            startedAt: item.timestamp,
            targetChapters:
              typeof item.event.targetChapters === "number" ? item.event.targetChapters : undefined,
            stopRequested: false,
          });
        } else if (t === "job_stop_requested") {
          setLiveJob((prev) => (prev ? { ...prev, stopRequested: true } : prev));
        } else if (t === "job_finished") {
          setLiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  status:
                    (item.event.status as JobSnapshot["status"]) ?? "completed",
                  finishedAt: item.timestamp,
                }
              : prev,
          );
        }
        if (
          t === "job_started" ||
          t === "job_stop_requested" ||
          t === "init_completed" ||
          t === "chapter_committed" ||
          t === "outline_awaiting_approval" ||
          t === "awaiting_pick" ||
          t === "chapter_revised" ||
          t === "chapter_resynced" ||
          t === "job_finished"
        ) {
          void refreshOverview(selectedSlug);
          void refreshLibrary();
        }
      },
    });

    return close;
  }, [selectedSlug, isOffline, refreshOverview, refreshLibrary]);

  const handleSubmitPairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pairingCodeInput.trim();
    if (!clean) return;
    setPairingBusy(true);
    setPairingError(null);
    try {
      await api.pairLanDevice({ code: clean });
      setPairingCodeInput("");
      setRequiresPairing(false);
      await refreshLibrary();
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairingBusy(false);
    }
  };

  const confirmDiscardUnsavedChanges = useCallback(async (): Promise<boolean> => {
    if (!hasUnsavedChanges) return true;
    const confirmed = await confirmDialog({
      title: "当前页面有未保存的编辑内容",
      message: "确定离开当前视图吗？（手改草稿已自动暂存在本地，下次打开可一键恢复）",
      confirmLabel: "暂存离开",
      cancelLabel: "继续编辑",
      tone: "warning",
    });
    if (confirmed) {
      setHasUnsavedChanges(false);
    }
    return confirmed;
  }, [hasUnsavedChanges]);

  const handleSwitchStudioTab = useCallback(
    async (nextTab: StudioTab) => {
      if (nextTab === activeTab) return;
      if (!(await confirmDiscardUnsavedChanges())) return;
      if (nextTab === "reader") {
        setSkipReaderRestore(false);
      }
      setActiveTab(nextTab);
    },
    [activeTab, confirmDiscardUnsavedChanges],
  );

  if (lanDisabledMessage) {
    return (
      <div className="sf-studio-surface flex min-h-screen items-center justify-center bg-[var(--sf-bg)] p-4 text-[var(--sf-text)]">
        <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-lg">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-100 text-amber-800">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-3 text-base font-bold text-stone-900">局域网远程追更未开启</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-stone-600">{lanDisabledMessage}</p>
          <button
            type="button"
            onClick={() => void refreshLibrary()}
            className="mt-4 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
          >
            已开启，重新连接
          </button>
        </div>
      </div>
    );
  }

  if (requiresPairing) {
    return (
      <div className="sf-studio-surface flex min-h-screen items-center justify-center bg-[var(--sf-bg)] p-4 text-[var(--sf-text)]">
        <form
          onSubmit={handleSubmitPairingCode}
          className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 shadow-xl"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-base font-bold text-stone-900">局域网设备安全配对</h1>
              <p className="text-xs text-stone-500">输入电脑端「手机扫码」弹窗中的 6 位配对码</p>
            </div>
          </div>

          {pairingError && (
            <div className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
              {pairingError}
            </div>
          )}

          <input
            type="text"
            inputMode="numeric"
            autoFocus
            maxLength={12}
            value={pairingCodeInput}
            onChange={(e) => setPairingCodeInput(e.target.value)}
            placeholder="6 位数字配对码"
            className="mt-4 w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-center font-mono text-lg tracking-widest focus:border-stone-900 focus:outline-none"
          />

          <button
            type="submit"
            disabled={pairingBusy || !pairingCodeInput.trim()}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-stone-900 py-2.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
          >
            {pairingBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            验证并连接书架
          </button>
        </form>
      </div>
    );
  }

  if (!selectedSlug) {
    return (
      <BookshelfView
        health={health}
        novels={novels}
        loading={loadingList}
        isOffline={isOffline}
        offlineCacheMap={offlineCacheMap}
        syncedOfflineNotice={syncedOfflineNotice}
        updater={updater}
        theme={readingTheme}
        onThemeChange={handleThemeChange}
        onRefresh={() => void refreshLibrary()}
        onOfflineCacheUpdated={() => void refreshOfflineMap()}
        onSelectNovel={(slug, initialTab) => {
          const saved = loadLocalReadingProgress(slug);
          chapterInitSlugRef.current = null;
          setSkipReaderRestore(false);
          setSelectedChapter(saved?.chapterNumber ?? 1);
          setSelectedSlug(slug);
          setActiveTab(isOffline ? "reader" : (initialTab ?? "reader"));
        }}
      />
    );
  }

  const isRunning = liveJob?.status === "running";
  const tabs: Array<{ id: StudioTab; label: string; icon: typeof BookOpen }> = [
    { id: "reader", label: "阅读写作", icon: BookOpen },
    { id: "run", label: "自动创作", icon: Activity },
    { id: "bible", label: "蓝本大纲", icon: BookMarked },
    { id: "memory", label: "记忆档案", icon: Database },
  ];
  const shellPalette = THEME_CLASSES[readingTheme];
  const isDarkShell = readingTheme === "dark";

  return (
    <div
      className={`min-h-screen pb-16 transition-colors duration-200 sm:pb-0 ${shellPalette.bg} ${shellPalette.text}`}
    >
      <UpdateBanner updater={updater} />
      {isOffline && (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <WifiOff className="h-3.5 w-3.5 text-amber-700" />
              离线追更模式（只读）· 阅读进度将暂存本机，连回局域网后自动同步
            </span>
            <button
              type="button"
              onClick={() => {
                void refreshLibrary().then(() => {
                  if (selectedSlug) void refreshOverview(selectedSlug);
                });
              }}
              className="inline-flex items-center gap-1 rounded-md bg-stone-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-stone-800"
            >
              <RefreshCw className="h-3 w-3" />
              重连同步
            </button>
          </div>
        </div>
      )}
      {/* Studio Top Bar */}
      <header
        data-testid="studio-header"
        className={`sticky top-0 z-30 border-b backdrop-blur-md transition-colors duration-200 ${shellPalette.border} ${shellPalette.header}`}
      >
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-3 px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  if (!(await confirmDiscardUnsavedChanges())) return;
                  chapterInitSlugRef.current = null;
                  setSelectedSlug(null);
                  void refreshLibrary();
                })();
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs font-medium transition ${shellPalette.muted} ${shellPalette.hover}`}
              title="返回书架"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden md:inline">书架</span>
            </button>
            <div className={`hidden h-4 w-px sm:block ${isDarkShell ? "bg-stone-800" : "bg-stone-300/70"}`} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="reader-serif truncate text-sm font-bold tracking-tight sm:text-base">
                  {overview ? `《${overview.config.title}》` : selectedSlug}
                </h1>
                {isRunning && (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                      isDarkShell
                        ? "bg-amber-500/15 text-amber-300 ring-amber-400/30"
                        : "bg-amber-50 text-amber-700 ring-amber-200"
                    }`}
                  >
                    <Loader2 className="h-3 w-3 animate-spin" />
                    运行中
                  </span>
                )}
              </div>
              {overview && (
                <p className={`hidden tabular-nums text-[11px] sm:block ${shellPalette.muted}`}>
                  {overview.config.genre} · {overview.runState.completedChapters}/
                  {overview.config.targetTotalChapters} 章 ·{" "}
                  {(overview.stats.totalWords / 10000).toFixed(2)} 万字
                </p>
              )}
            </div>
          </div>

          {/* Desktop Segmented Tabs */}
          <nav
            aria-label="工作台视图切换"
            className={`hidden items-center gap-0.5 rounded-xl border p-1 sm:flex ${shellPalette.border} ${shellPalette.surface}`}
          >
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void handleSwitchStudioTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? shellPalette.activeTab
                      : `${shellPalette.muted} ${shellPalette.hover}`
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      {!overview ? (
        <div className="sf-studio-surface mx-auto max-w-3xl px-4 py-12">
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
            <Loader2 className="mx-auto mb-3 h-7 w-7 animate-spin text-amber-600" />
            <h2 className="text-base font-bold text-stone-900">正在初始化小说蓝本...</h2>
            <p className="mt-1 text-xs text-stone-500">
              Architect 正在按你选定的大纲构建专属世界观、文风规范、总纲、卷一大纲与角色声线档案（约 30–90 秒）。
            </p>
            {streamEvents.length > 0 && (
              <div
                data-sf-static-surface
                className="mt-4 max-h-48 overflow-y-auto rounded-xl bg-stone-950 p-3 text-left font-mono text-xs text-stone-300"
              >
                {streamEvents.map((e) => (
                  <div key={`${e.jobId ?? "job"}:${e.seq}`}>{JSON.stringify(e.event)}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : activeTab === "reader" ? (
        <ErrorBoundary key={`reader-${selectedSlug}`} fallbackTitle="阅读写作视图渲染异常" onReset={() => void refreshOverview(selectedSlug)}>
          <ReaderView
            slug={selectedSlug}
            title={overview.config.title}
            chapters={overview.chapters}
            selectedChapter={selectedChapter}
            onSelectChapter={(num) => {
              setSkipReaderRestore(false);
              setSelectedChapter(num);
            }}
            initialReadingProgress={overview.readingProgress}
            skipRestoreOnMount={skipReaderRestore}
            isOffline={isOffline}
            cachedChapterNumbers={offlineCacheMap[selectedSlug]?.cachedChapterNumbers ?? []}
            onOfflineCacheUpdated={() => void refreshOfflineMap()}
            theme={readingTheme}
            onThemeChange={handleThemeChange}
            fontSize={fontSize}
            onFontSizeChange={handleFontSizeChange}
            readingWidth={readingWidth}
            onReadingWidthChange={handleReadingWidthChange}
            readingLeading={readingLeading}
            onReadingLeadingChange={handleReadingLeadingChange}
            onChapterEdited={() => void refreshOverview(selectedSlug)}
            onOpenBriefing={() => void handleSwitchStudioTab("memory")}
            onOpenBible={() => void handleSwitchStudioTab("bible")}
            onUnsavedChangesChange={setHasUnsavedChanges}
          />
        </ErrorBoundary>
      ) : isOffline ? (
        <div className="sf-studio-surface mx-auto max-w-xl px-4 py-16 text-center">
          <div className="rounded-2xl border border-amber-200 bg-white p-8 shadow-xs">
            <WifiOff className="mx-auto mb-3 h-8 w-8 text-amber-600" />
            <h2 className="text-base font-bold text-stone-900">离线模式下仅支持阅读已缓存章节</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-500">
              自动创作、蓝本大纲与记忆档案需要连接电脑宿主服务。你可以先在阅读写作台离线追更，待连回局域网后自动同步进度。
            </p>
            <button
              type="button"
              onClick={() => setActiveTab("reader")}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              回到离线阅读器
            </button>
          </div>
        </div>
      ) : activeTab === "run" ? (
        <div className="sf-studio-surface">
          <ErrorBoundary key={`run-${selectedSlug}`} fallbackTitle="创作控制台渲染异常" onReset={() => void refreshOverview(selectedSlug)}>
            <Suspense fallback={<StudioViewFallback />}>
              <RunConsoleView
                slug={selectedSlug}
                overview={overview}
                job={liveJob}
                events={streamEvents}
                onRefreshOverview={() => void refreshOverview(selectedSlug)}
                onOpenBible={() => setActiveTab("bible")}
                onOpenMemory={() => setActiveTab("memory")}
                onJumpToChapter={(num) => {
                  chapterInitSlugRef.current = selectedSlug;
                  setSkipReaderRestore(true);
                  setSelectedChapter(num);
                  setActiveTab("reader");
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : activeTab === "bible" ? (
        <div className="sf-studio-surface">
          <ErrorBoundary key={`bible-${selectedSlug}`} fallbackTitle="蓝本大纲视图渲染异常" onReset={() => void refreshOverview(selectedSlug)}>
            <Suspense fallback={<StudioViewFallback />}>
              <BibleEditorView
                slug={selectedSlug}
                onSaved={() => void refreshOverview(selectedSlug)}
                onUnsavedChangesChange={setHasUnsavedChanges}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : (
        <div className="sf-studio-surface">
          <ErrorBoundary key={`memory-${selectedSlug}`} fallbackTitle="记忆档案视图渲染异常" onReset={() => void refreshOverview(selectedSlug)}>
            <Suspense fallback={<StudioViewFallback />}>
              <MemoryLedgerView
                slug={selectedSlug}
                overview={overview}
                chapters={overview.chapters}
                onRolledBack={() => void refreshOverview(selectedSlug)}
                onJumpToChapter={(num) => {
                  chapterInitSlugRef.current = selectedSlug;
                  setSkipReaderRestore(true);
                  setSelectedChapter(num);
                  setActiveTab("reader");
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}

      {/* Mobile Bottom Tab Bar (PWA Native Feel, Theme-Linked) */}
      <nav
        className={`safe-pb fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t pt-1.5 backdrop-blur-md transition-colors duration-200 sm:hidden ${shellPalette.border} ${shellPalette.header}`}
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => handleSwitchStudioTab(t.id)}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-3 py-1 text-[11px] font-medium transition ${
                active ? shellPalette.accentText : shellPalette.muted
              }`}
            >
              <Icon className="h-5 w-5" />
              {t.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
