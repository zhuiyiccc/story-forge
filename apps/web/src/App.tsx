import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BookMarked,
  BookOpen,
  Database,
  Loader2,
} from "lucide-react";
import { api } from "./api";
import { BibleEditorView } from "./components/BibleEditorView";
import { BookshelfView } from "./components/BookshelfView";
import { MemoryLedgerView } from "./components/MemoryLedgerView";
import { ReaderView } from "./components/ReaderView";
import { RunConsoleView } from "./components/RunConsoleView";
import { UpdateBanner } from "./components/UpdateBanner";
import { useAppUpdater } from "./hooks/useAppUpdater";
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
  ReadingTheme,
  StreamBufferedEvent,
} from "./types";

type StudioTab = "reader" | "run" | "bible" | "memory";

export function App() {
  const updater = useAppUpdater();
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

  const [readingTheme, setReadingTheme] = useState<ReadingTheme>(() => {
    const saved = localStorage.getItem("sf_theme");
    return saved === "sepia" || saved === "dark" ? saved : "light";
  });
  const [fontSize, setFontSize] = useState<FontSize>(() => {
    const saved = localStorage.getItem("sf_font");
    return saved === "sm" || saved === "lg" ? saved : "md";
  });

  const handleThemeChange = (t: ReadingTheme) => {
    setReadingTheme(t);
    localStorage.setItem("sf_theme", t);
  };

  const handleFontSizeChange = (f: FontSize) => {
    setFontSize(f);
    localStorage.setItem("sf_font", f);
  };

  const refreshLibrary = useCallback(async () => {
    setLoadingList(true);
    try {
      const [h, list] = await Promise.all([api.health(), api.listNovels()]);
      setHealth(h);
      setNovels(list.novels);
    } finally {
      setLoadingList(false);
    }
  }, []);

  const refreshOverview = useCallback(async (slug: string) => {
    try {
      const ov = await api.getNovel(slug);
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
    } catch {
      // Novel may still be initializing; keep stream open
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  // Connect to SSE stream whenever a novel is open
  useEffect(() => {
    if (!selectedSlug) {
      setOverview(null);
      setLiveJob(null);
      setStreamEvents([]);
      return;
    }

    setStreamEvents([]);
    void refreshOverview(selectedSlug);

    const close = api.openStream(selectedSlug, {
      onSnapshot: (job) => {
        setLiveJob(job);
      },
      onEvent: (item) => {
        setStreamEvents((prev) => {
          if (prev.some((x) => x.seq === item.seq)) return prev;
          return [...prev.slice(-299), item];
        });
        const t = item.event.type;
        if (
          t === "job_started" ||
          t === "init_completed" ||
          t === "chapter_committed" ||
          t === "outline_awaiting_approval" ||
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
  }, [selectedSlug, refreshOverview, refreshLibrary]);

  if (!selectedSlug) {
    return (
      <BookshelfView
        health={health}
        novels={novels}
        loading={loadingList}
        updater={updater}
        onRefresh={() => void refreshLibrary()}
        onSelectNovel={(slug, initialTab) => {
          const saved = loadLocalReadingProgress(slug);
          chapterInitSlugRef.current = null;
          setSkipReaderRestore(false);
          setSelectedChapter(saved?.chapterNumber ?? 1);
          setSelectedSlug(slug);
          setActiveTab(initialTab ?? "reader");
        }}
      />
    );
  }

  const isRunning = liveJob?.status === "running";
  const tabs: Array<{ id: StudioTab; label: string; icon: typeof BookOpen }> = [
    { id: "reader", label: "阅读器", icon: BookOpen },
    { id: "run", label: "自动创作", icon: Activity },
    { id: "bible", label: "设定大纲", icon: BookMarked },
    { id: "memory", label: "图谱与账本", icon: Database },
  ];

  return (
    <div className="min-h-screen bg-stone-50 pb-16 sm:pb-0">
      <UpdateBanner updater={updater} />
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                chapterInitSlugRef.current = null;
                setSelectedSlug(null);
                void refreshLibrary();
              }}
              className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100"
              title="返回书架"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-stone-900 sm:text-base">
                  {overview ? `《${overview.config.title}》` : selectedSlug}
                </h1>
                {isRunning && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-amber-200">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    运行中
                  </span>
                )}
              </div>
              {overview && (
                <p className="hidden text-[11px] text-stone-500 sm:block">
                  {overview.config.genre} · {overview.runState.completedChapters}/
                  {overview.config.targetTotalChapters} 章 ·{" "}
                  {(overview.stats.totalWords / 10000).toFixed(2)} 万字
                </p>
              )}
            </div>
          </div>

          {/* Desktop Tabs */}
          <nav className="hidden items-center gap-1 sm:flex">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    if (t.id === "reader") {
                      setSkipReaderRestore(false);
                    }
                    setActiveTab(t.id);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-stone-900 text-white"
                      : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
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
        <div className="mx-auto max-w-3xl px-4 py-12">
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
            <Loader2 className="mx-auto mb-3 h-7 w-7 animate-spin text-amber-600" />
            <h2 className="text-base font-bold text-stone-900">正在初始化小说蓝本...</h2>
            <p className="mt-1 text-xs text-stone-500">
              Architect 正在按你选定的大纲构建专属世界观、文风规范、总纲、卷一大纲与角色声线档案（约 30–90 秒）。
            </p>
            {streamEvents.length > 0 && (
              <div className="mt-4 max-h-48 overflow-y-auto rounded-xl bg-stone-950 p-3 text-left font-mono text-xs text-stone-300">
                {streamEvents.map((e) => (
                  <div key={e.seq}>{JSON.stringify(e.event)}</div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : activeTab === "reader" ? (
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
          theme={readingTheme}
          onThemeChange={handleThemeChange}
          fontSize={fontSize}
          onFontSizeChange={handleFontSizeChange}
          onChapterEdited={() => void refreshOverview(selectedSlug)}
        />
      ) : activeTab === "run" ? (
        <RunConsoleView
          slug={selectedSlug}
          overview={overview}
          job={liveJob}
          events={streamEvents}
          onRefreshOverview={() => void refreshOverview(selectedSlug)}
          onOpenBible={() => setActiveTab("bible")}
          onJumpToChapter={(num) => {
            chapterInitSlugRef.current = selectedSlug;
            setSkipReaderRestore(true);
            setSelectedChapter(num);
            setActiveTab("reader");
          }}
        />
      ) : activeTab === "bible" ? (
        <BibleEditorView
          slug={selectedSlug}
          onSaved={() => void refreshOverview(selectedSlug)}
        />
      ) : (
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
      )}

      {/* Mobile Bottom Tab Bar (PWA Native Feel) */}
      <nav className="safe-pb fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-stone-200 bg-white/95 pt-1.5 backdrop-blur sm:hidden">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                if (t.id === "reader") {
                  setSkipReaderRestore(false);
                }
                setActiveTab(t.id);
              }}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 text-[11px] font-medium ${
                active ? "text-amber-600" : "text-stone-500"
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
