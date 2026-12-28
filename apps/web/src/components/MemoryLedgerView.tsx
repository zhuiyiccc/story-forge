import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  Clock,
  Compass,
  GitBranch,
  Globe2,
  History,
  Layers,
  LayoutGrid,
  Loader2,
  Network,
  Pin,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { api } from "../api";
import { confirmDialog } from "../utils/appFeedback";
import { forgetChaptersFrom } from "../utils/deletedChapters";
import { DeletedChaptersList, rangeLabel } from "./DeletedChaptersList";
import type {
  CanonicalFactItem,
  ChapterListItem,
  MemoryPayload,
  NovelOverview,
  WorldLedgerData,
} from "../types";
import { ErrorBoundary } from "./ErrorBoundary";
import { CharactersEditorPanel } from "./memory/CharactersEditorPanel";
import { ForeshadowingEditorPanel } from "./memory/ForeshadowingEditorPanel";
import { StoryTimelinePanel } from "./memory/StoryTimelinePanel";
import { WorldLedgerEditor } from "./memory/WorldLedgerEditor";
import { WriterBriefingPanel } from "./memory/WriterBriefingPanel";

const AnalyticsDashboard = lazy(() =>
  import("./AnalyticsDashboard").then((m) => ({ default: m.AnalyticsDashboard })),
);
const ContextComposerPanel = lazy(() =>
  import("./context/ContextComposerPanel").then((m) => ({ default: m.ContextComposerPanel })),
);
const StoryboardView = lazy(() =>
  import("./memory/StoryboardView").then((m) => ({ default: m.StoryboardView })),
);
const RelationshipGraph = lazy(() =>
  import("./RelationshipGraph").then((m) => ({ default: m.RelationshipGraph })),
);

interface MemoryLedgerViewProps {
  slug: string;
  overview: NovelOverview;
  chapters: ChapterListItem[];
  onRolledBack: () => void;
  onJumpToChapter: (num: number) => void;
}

type SubTab =
  | "briefing"
  | "storyboard"
  | "context"
  | "timeline"
  | "world"
  | "characters"
  | "facts"
  | "foreshadowing"
  | "graph"
  | "dashboard"
  | "audits"
  | "rollback"
  | "search";

export function MemoryLedgerView({
  slug,
  overview,
  chapters,
  onRolledBack,
  onJumpToChapter,
}: MemoryLedgerViewProps) {
  const [memory, setMemory] = useState<MemoryPayload | null>(null);
  const [tab, setTab] = useState<SubTab>("briefing");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<
    Array<{ chapterNumber: number; title: string; excerpt: string; score: number }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const [rollbackMsg, setRollbackMsg] = useState<string | null>(null);
  const [newFactCategory, setNewFactCategory] = useState<CanonicalFactItem["category"]>("number");
  const [newFactText, setNewFactText] = useState("");
  const [newFactPinned, setNewFactPinned] = useState(false);
  const [factBusy, setFactBusy] = useState(false);
  const [ledgerDraft, setLedgerDraft] = useState<WorldLedgerData | null>(null);
  const [savingLedger, setSavingLedger] = useState(false);
  const [ledgerMsg, setLedgerMsg] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const ledgerDirtyRef = useRef(false);
  const lastSlugRef = useRef(slug);

  const loadMemory = (forceResetDraft = false) => {
    setLoadError(null);
    api
      .getMemory(slug)
      .then((res) => {
        setMemory(res);
        if (forceResetDraft || !ledgerDirtyRef.current) {
          setLedgerDraft(
            res.worldLedger ?? {
              currentStage: "",
              protagonistTier: "",
              powerLadderSummary: "",
              factions: [],
              regions: [],
              resources: [],
              updatedAtVolume: 0,
            },
          );
          ledgerDirtyRef.current = false;
        }
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : String(err));
      });
  };

  useEffect(() => {
    const slugChanged = lastSlugRef.current !== slug;
    lastSlugRef.current = slug;
    if (slugChanged) {
      ledgerDirtyRef.current = false;
    }
    loadMemory(slugChanged);
  }, [slug, chapters.length]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    try {
      const res = await api.search(slug, searchQuery.trim());
      setSearchHits(res.hits);
    } finally {
      setSearching(false);
    }
  };

  const handleRollback = async (targetChapter: number) => {
    const confirmed = await confirmDialog({
      title: `确认安全回滚至第 ${targetChapter} 章快照？`,
      message: `将把《${slug}》恢复至第 ${targetChapter} 章提交后的状态。\n第 ${targetChapter + 1} 章及之后的所有正文与状态变更将被清除，角色/伏笔/时间线也会同步回退。\n删掉的章节会自动备份，写出新的第 ${targetChapter + 1} 章之前都能恢复。`,
      confirmLabel: "确认回滚",
      cancelLabel: "取消",
      tone: "danger",
    });
    if (!confirmed) return;
    setRollbackBusy(true);
    setRollbackMsg(null);
    try {
      await api.rollback(slug, targetChapter);
      await forgetChaptersFrom(slug, targetChapter + 1);
      setRollbackMsg(`已成功回滚至第 ${targetChapter} 章快照！`);
      loadMemory(true);
      onRolledBack();
    } catch (err) {
      setRollbackMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRollbackBusy(false);
    }
  };

  const handleAddFact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memory || !newFactText.trim()) return;
    setFactBusy(true);
    try {
      const existing = memory.canonicalFacts ?? [];
      const nextNum =
        existing.reduce((m, f) => {
          const hit = f.id.match(/(\d+)$/);
          return Math.max(m, hit?.[1] ? Number.parseInt(hit[1], 10) : 0);
        }, 0) + 1;
      const nextFacts: CanonicalFactItem[] = [
        ...existing,
        {
          id: `cf_${String(nextNum).padStart(3, "0")}`,
          category: newFactCategory,
          fact: newFactText.trim(),
          sourceChapter: chapters[chapters.length - 1]?.chapterNumber ?? 0,
          status: "active",
          ...(newFactPinned ? { pinned: true } : {}),
        },
      ];
      await api.saveCanonicalFacts(slug, nextFacts);
      setMemory({ ...memory, canonicalFacts: nextFacts });
      setNewFactText("");
      setNewFactPinned(false);
    } finally {
      setFactBusy(false);
    }
  };

  const handleToggleFactPinned = async (id: string) => {
    if (!memory) return;
    const nextFacts: CanonicalFactItem[] = (memory.canonicalFacts ?? []).map((f) =>
      f.id === id ? { ...f, pinned: !f.pinned } : f,
    );
    await api.saveCanonicalFacts(slug, nextFacts);
    setMemory({ ...memory, canonicalFacts: nextFacts });
  };

  const updateLedgerDraft = (next: WorldLedgerData) => {
    ledgerDirtyRef.current = true;
    setLedgerDraft(next);
  };

  const handleSaveWorldLedger = async () => {
    if (!ledgerDraft || !memory) return;
    setSavingLedger(true);
    setLedgerMsg(null);
    try {
      const res = await api.saveWorldLedger(slug, ledgerDraft);
      ledgerDirtyRef.current = false;
      setMemory({ ...memory, worldLedger: res.worldLedger });
      setLedgerDraft(res.worldLedger);
      setLedgerMsg("已保存活世界与势力格局，下一卷规划与写作即刻生效。");
    } catch (err) {
      setLedgerMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingLedger(false);
    }
  };

  const handleToggleFactStatus = async (id: string) => {
    if (!memory) return;
    const nextFacts: CanonicalFactItem[] = (memory.canonicalFacts ?? []).map((f) =>
      f.id === id
        ? {
            ...f,
            status: f.status === "active" ? "superseded" : "active",
            supersededNote: f.status === "active" ? "人工标记过期" : undefined,
          }
        : f,
    );
    await api.saveCanonicalFacts(slug, nextFacts);
    setMemory({ ...memory, canonicalFacts: nextFacts });
  };

  if (!memory) {
    if (loadError) {
      return (
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800">
            <p className="font-semibold">加载设定档案失败</p>
            <p className="mt-1 text-rose-700">{loadError}</p>
            <button
              type="button"
              onClick={() => loadMemory(true)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重试加载
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6" aria-label="正在加载记忆档案">
        <div className="flex flex-col gap-6 lg:flex-row">
          <div className="h-12 w-full animate-pulse rounded-2xl border border-stone-200 bg-white lg:h-96 lg:w-56 lg:shrink-0" />
          <div className="min-w-0 flex-1 space-y-4">
            <div className="h-32 animate-pulse rounded-2xl border border-stone-200 bg-white" />
            <div className="h-64 animate-pulse rounded-2xl border border-stone-200 bg-white" />
          </div>
        </div>
      </div>
    );
  }

  const navGroups: Array<{
    groupLabel: string;
    items: Array<{ id: SubTab; label: string; count?: number; icon: typeof Compass }>;
  }> = [
    {
      groupLabel: "创作编排",
      items: [
        { id: "briefing", label: "态势总览", icon: Compass },
        { id: "storyboard", label: "剧情板与伏笔轴", icon: LayoutGrid },
        { id: "context", label: "AI 上下文", icon: Layers },
      ],
    },
    {
      groupLabel: "世界设定",
      items: [
        { id: "characters", label: "人物与物品", count: memory.characters.length, icon: Users },
        {
          id: "world",
          label: "活世界与篇章",
          count:
            (memory.worldLedger?.factions.length ?? 0) +
            (memory.worldLedger?.regions.length ?? 0) +
            (memory.sagaSummaries?.length ?? 0),
          icon: Globe2,
        },
        {
          id: "facts",
          label: "硬事实档案",
          count: (memory.canonicalFacts ?? []).filter((f) => f.status === "active").length,
          icon: ShieldAlert,
        },
        { id: "foreshadowing", label: "伏笔追踪", count: memory.foreshadowing.length, icon: GitBranch },
        { id: "graph", label: "关系图谱", icon: Network },
      ],
    },
    {
      groupLabel: "脉络复盘",
      items: [
        {
          id: "timeline",
          label: "前情脉络",
          count: (memory.chapterSummaries ?? chapters).length,
          icon: BookOpen,
        },
        { id: "dashboard", label: "质量仪表盘", icon: BarChart3 },
        { id: "audits", label: "时间线与审计", count: memory.audits.length, icon: Clock },
      ],
    },
    {
      groupLabel: "检索与安全",
      items: [
        { id: "search", label: "全文检索", icon: Search },
        { id: "rollback", label: "快照回滚", icon: History },
      ],
    },
  ];

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Grouped Left Sidebar (Desktop) / Horizontal Scroll Strip with Fade Cue (Mobile) */}
        <div className="relative lg:sticky lg:top-20 lg:w-56 lg:shrink-0">
          <nav
            aria-label="记忆档案分类导航"
            data-testid="memory-sidebar-nav"
            className="flex scroll-px-3 gap-2 overflow-x-auto rounded-2xl border border-stone-200/90 bg-white p-2 pr-8 shadow-xs lg:flex-col lg:gap-4 lg:overflow-visible lg:p-3"
          >
            {navGroups.map((group, gIdx) => (
              <div
                key={group.groupLabel}
                className={`flex shrink-0 items-center gap-1 lg:flex-col lg:items-stretch lg:gap-0.5 ${
                  gIdx > 0 ? "border-l border-stone-200/80 pl-2 lg:border-l-0 lg:border-t lg:pt-3 lg:pl-0" : ""
                }`}
              >
                <div className="hidden px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400 lg:block">
                  {group.groupLabel}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`memory-tab-${item.id}`}
                      aria-current={active ? "page" : undefined}
                      onClick={(e) => {
                        setTab(item.id);
                        if (typeof window !== "undefined" && window.innerWidth < 1024) {
                          e.currentTarget.scrollIntoView({
                            inline: "center",
                            block: "nearest",
                            behavior: "smooth",
                          });
                        }
                      }}
                      className={`inline-flex shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition lg:w-full ${
                        active
                          ? "bg-stone-900 text-amber-50 shadow-xs"
                          : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 truncate tabular-nums">
                        <Icon
                          aria-hidden="true"
                          className={`h-3.5 w-3.5 shrink-0 ${
                            active ? "text-amber-300" : "text-stone-400"
                          }`}
                        />
                        <span className="truncate">
                          {item.label}
                          {item.count !== undefined ? ` (${item.count})` : ""}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          {/* Right scroll-fade hint on narrow viewports */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1 right-1 w-8 rounded-r-xl bg-gradient-to-l from-[var(--sf-card)] to-transparent lg:hidden"
          />
        </div>

        {/* Main Panel Canvas */}
        <div className="min-w-0 flex-1 space-y-5">

      {tab === "briefing" && (
        <WriterBriefingPanel
          slug={slug}
          overview={overview}
          memory={memory}
          onMemoryMutated={() => loadMemory(true)}
          onJumpToChapter={onJumpToChapter}
          onSwitchSubTab={(nextTab) => setTab(nextTab)}
        />
      )}

      {tab === "storyboard" && (
        <ErrorBoundary fallbackTitle="剧情看板渲染异常">
          <Suspense
            fallback={
              <div className="flex items-center justify-center rounded-2xl border border-stone-200 bg-white py-16 text-xs text-stone-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-600" />
                正在加载分卷剧情看板与 Eval 2.0 体检...
              </div>
            }
          >
            <StoryboardView
              slug={slug}
              overview={overview}
              memory={memory}
              chapters={chapters}
              onJumpToChapter={onJumpToChapter}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {tab === "context" && (
        <ErrorBoundary fallbackTitle="上下文编排工作台异常">
          <Suspense
            fallback={
              <div className="flex items-center justify-center rounded-2xl border border-stone-200 bg-white py-16 text-xs text-stone-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-600" />
                正在加载上下文编排工作台...
              </div>
            }
          >
            <ContextComposerPanel
              slug={slug}
              targetChapter={overview.runState.completedChapters + 1}
              memory={memory}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {tab === "timeline" && (
        <StoryTimelinePanel
          slug={slug}
          summaries={memory.chapterSummaries ?? chapters}
          onSummaryUpdated={(updated) => {
            const list = (memory.chapterSummaries ?? chapters).map((s) =>
              s.chapterNumber === updated.chapterNumber ? updated : s,
            );
            setMemory({ ...memory, chapterSummaries: list });
          }}
          onJumpToChapter={onJumpToChapter}
        />
      )}

      {tab === "dashboard" && (
        <ErrorBoundary fallbackTitle="质量仪表盘渲染异常">
          <Suspense
            fallback={
              <div className="flex items-center justify-center rounded-2xl border border-stone-200 bg-white py-16 text-xs text-stone-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-600" />
                正在加载质量仪表盘...
              </div>
            }
          >
            <AnalyticsDashboard
              overview={overview}
              memory={memory}
              onJumpToChapter={onJumpToChapter}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {tab === "graph" && (
        <ErrorBoundary fallbackTitle="关系图谱渲染异常">
          <Suspense
            fallback={
              <div className="flex items-center justify-center rounded-2xl border border-stone-200 bg-white py-16 text-xs text-stone-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-600" />
                正在加载人物关系图谱...
              </div>
            }
          >
            <RelationshipGraph characters={memory.characters} />
          </Suspense>
        </ErrorBoundary>
      )}

      {tab === "world" && ledgerDraft && (
        <WorldLedgerEditor
          ledgerDraft={ledgerDraft}
          sagaSummaries={memory.sagaSummaries ?? []}
          currentChapter={Math.max(1, chapters.length)}
          savingLedger={savingLedger}
          ledgerMsg={ledgerMsg}
          onChangeLedger={updateLedgerDraft}
          onSaveLedger={() => void handleSaveWorldLedger()}
        />
      )}

      {tab === "characters" && (
        <CharactersEditorPanel
          slug={slug}
          characters={memory.characters}
          onSaved={(nextCharacters) => {
            setMemory({ ...memory, characters: nextCharacters });
            loadMemory();
          }}
        />
      )}

      {tab === "facts" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 text-xs text-stone-600">
            全书不可变硬事实档案（数字、时间戳、人物年龄学段、重要道具当前归属）会自动注入每章 Outliner / Writer / Critic，防止长篇连载后期遗忘早期关键锚点。
          </div>

          <form onSubmit={handleAddFact} className="flex flex-wrap gap-2">
            <select
              value={newFactCategory}
              onChange={(e) => setNewFactCategory(e.target.value as CanonicalFactItem["category"])}
              className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-medium"
            >
              <option value="number">数字/金额/尺寸</option>
              <option value="timeline">时间戳/日期</option>
              <option value="identity">身份/年龄/学段</option>
              <option value="item_custody">道具归属</option>
              <option value="rule">世界硬规则</option>
              <option value="location">地理空间</option>
            </select>
            <input
              value={newFactText}
              onChange={(e) => setNewFactText(e.target.value)}
              placeholder="手动补充一条硬事实，例如：主角左肩烙印在满月时会失效..."
              className="min-w-[220px] flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
            />
            <label className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={newFactPinned}
                onChange={(e) => setNewFactPinned(e.target.checked)}
              />
              永驻铁律
            </label>
            <button
              type="submit"
              disabled={factBusy || !newFactText.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              记录硬事实
            </button>
          </form>

          <div className="space-y-2">
            {(memory.canonicalFacts ?? []).length === 0 ? (
              <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-xs text-stone-400">
                暂无硬事实记录。新生成或重同步章节时将由 Archivist 自动抽取，也可在上方手动补充。
              </div>
            ) : (
              (memory.canonicalFacts ?? []).map((f) => (
                <div
                  key={f.id}
                  className={`flex items-start justify-between gap-3 rounded-2xl border p-3.5 text-xs ${
                    f.status === "active"
                      ? f.pinned
                        ? "border-amber-300 bg-amber-50/40 text-stone-900"
                        : "border-stone-200 bg-white text-stone-800"
                      : "border-stone-100 bg-stone-50 text-stone-400"
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-stone-700">{f.id}</span>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                        {f.category}
                      </span>
                      {f.pinned && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                          <Pin className="h-2.5 w-2.5" />
                          永驻铁律（永不挤出上下文）
                        </span>
                      )}
                      <span className="text-[11px] text-stone-400">第 {f.sourceChapter} 章确立</span>
                    </div>
                    <p className="mt-1 text-sm font-medium">{f.fact}</p>
                    {f.supersededNote && (
                      <p className="mt-0.5 text-[11px] text-stone-400">变更说明：{f.supersededNote}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {f.status === "active" && (
                      <button
                        type="button"
                        onClick={() => void handleToggleFactPinned(f.id)}
                        className={`rounded-lg border px-2 py-1 text-[11px] ${
                          f.pinned
                            ? "border-amber-300 bg-amber-100 text-amber-900"
                            : "border-stone-200 text-stone-600 hover:bg-stone-100"
                        }`}
                      >
                        {f.pinned ? "取消永驻" : "设为永驻"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleFactStatus(f.id)}
                      className="rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] hover:bg-stone-100"
                    >
                      {f.status === "active" ? "标记过期" : "恢复生效"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "foreshadowing" && (
        <ForeshadowingEditorPanel
          slug={slug}
          foreshadowing={memory.foreshadowing}
          latestChapterNumber={chapters[chapters.length - 1]?.chapterNumber ?? 1}
          onSaved={(nextList) => setMemory({ ...memory, foreshadowing: nextList })}
        />
      )}

      {tab === "audits" && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <h3 className="text-sm font-bold text-stone-900">
              故事时间线（当前第 {memory.timeline.currentDay} 天 · {memory.timeline.timeOfDay}）
            </h3>
            <div className="mt-3 space-y-2 border-l-2 border-stone-200 pl-4 text-xs">
              {memory.timeline.recentEvents.map((ev) => (
                <div key={`${ev.chapter}-${ev.event}`} className="relative">
                  <span className="font-semibold text-stone-900">
                    第 {ev.chapter} 章（Day {ev.day}）
                  </span>
                  <p className="text-stone-600">{ev.event}</p>
                </div>
              ))}
            </div>
          </section>

          {memory.audits.map((audit) => (
            <section
              key={audit.auditedAtChapter}
              className="rounded-2xl border border-stone-200 bg-white p-5 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-stone-900">
                  <Sparkles className="h-4 w-4 text-amber-500" />
                  第 {audit.auditedAtChapter} 章前 · Arc Auditor 防漂移校准报告
                </h3>
                <span className="rounded-full bg-stone-100 px-2.5 py-0.5 font-mono text-[11px]">
                  {audit.driftAssessment}
                </span>
              </div>
              <p className="mt-2 leading-relaxed text-stone-700">{audit.summary}</p>
              {audit.repeatedPatternsWarning.length > 0 && (
                <div className="mt-3 rounded-xl bg-amber-50 p-3 text-amber-900">
                  <div className="mb-1 font-semibold">重复桥段预警</div>
                  <ul className="space-y-1">
                    {audit.repeatedPatternsWarning.map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                </div>
              )}
              {audit.bannedConflictPatterns && audit.bannedConflictPatterns.length > 0 && (
                <div className="mt-3 rounded-xl bg-rose-50 p-3 text-rose-900">
                  <div className="mb-1 font-semibold">硬禁用同质桥段（已自动注入后续 Outliner）</div>
                  <ul className="space-y-1">
                    {audit.bannedConflictPatterns.map((b, i) => (
                      <li key={i}>• {b}</li>
                    ))}
                  </ul>
                </div>
              )}
              {audit.foreshadowingIdsToClose && audit.foreshadowingIdsToClose.length > 0 && (
                <div className="mt-3 text-stone-600">
                  自动合并/关闭伏笔：{audit.foreshadowingIdsToClose.map((x) => x.id).join("、")}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {tab === "search" && (
        <div className="space-y-4">
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="输入人物名、物品、案号或关键线索（支持 SQLite FTS5 全文检索）..."
              className="flex-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm focus:border-stone-900 focus:outline-none"
            />
            <button
              type="submit"
              disabled={searching}
              className="rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-800"
            >
              {searching ? "检索中..." : "搜索"}
            </button>
          </form>

          <div className="space-y-3">
            {searchHits.map((hit) => (
              <button
                key={hit.chapterNumber}
                type="button"
                onClick={() => onJumpToChapter(hit.chapterNumber)}
                className="block w-full rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-amber-300"
              >
                <div className="text-sm font-bold text-stone-900">
                  第 {hit.chapterNumber} 章《{hit.title}》
                </div>
                <p className="mt-1 text-xs leading-relaxed text-stone-600">{hit.excerpt}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === "rollback" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            采用**分层快照保留策略**：保留最近 25 章逐章完整快照 + 每卷卷末里程碑快照 + 第 0 章初始快照（兼顾 500–1000+ 章超长篇的磁盘占用与安全回滚）。
          </div>

          {rollbackMsg && (
            <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200">
              {rollbackMsg}
            </div>
          )}

          <DeletedChaptersList
            slug={slug}
            lastChapter={chapters.at(-1)?.chapterNumber ?? 0}
            onRestored={(item) => {
              setRollbackMsg(`已恢复${rangeLabel(item.fromChapter, item.toChapter)}。`);
              loadMemory(true);
              onRolledBack();
            }}
          />

          <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
            <div className="flex items-center justify-between px-4 py-3 text-xs">
              <div>
                <span className="font-semibold text-stone-900">第 0 章（刚完成 init 的初始状态）</span>
                <p className="text-stone-500">清空全部已写正文，从第 1 章完全重写</p>
              </div>
              <button
                type="button"
                disabled={rollbackBusy}
                onClick={() => handleRollback(0)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                回滚至此
              </button>
            </div>
            {[...chapters]
              .reverse()
              .filter(
                (ch) =>
                  !memory.snapshotChapters ||
                  memory.snapshotChapters.length === 0 ||
                  memory.snapshotChapters.includes(ch.chapterNumber),
              )
              .map((ch) => (
                <div key={ch.chapterNumber} className="flex items-center justify-between px-4 py-3 text-xs">
                  <div>
                    <span className="font-semibold text-stone-900">
                      第 {ch.chapterNumber} 章《{ch.title}》
                    </span>
                    <span className="ml-2 text-stone-500">
                      {ch.wordCount} 字 · 综合 {ch.finalScore ?? "-"} 分
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={rollbackBusy}
                    onClick={() => handleRollback(ch.chapterNumber)}
                    className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    回滚至此
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
