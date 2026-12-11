import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Clock,
  GitBranch,
  Globe2,
  History,
  Network,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { api } from "../api";
import type {
  CanonicalFactItem,
  ChapterListItem,
  ForeshadowingItem,
  MemoryPayload,
  NovelOverview,
  WorldLedgerData,
} from "../types";
import { AnalyticsDashboard } from "./AnalyticsDashboard";
import { RelationshipGraph } from "./RelationshipGraph";

interface MemoryLedgerViewProps {
  slug: string;
  overview: NovelOverview;
  chapters: ChapterListItem[];
  onRolledBack: () => void;
  onJumpToChapter: (num: number) => void;
}

type SubTab =
  | "dashboard"
  | "graph"
  | "world"
  | "characters"
  | "facts"
  | "foreshadowing"
  | "audits"
  | "rollback"
  | "search";

const FS_STATUS_BADGE: Record<ForeshadowingItem["status"], string> = {
  open: "bg-amber-50 text-amber-800 ring-amber-200",
  hinted: "bg-sky-50 text-sky-700 ring-sky-200",
  resolved: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  abandoned: "bg-stone-100 text-stone-500 ring-stone-200",
};

export function MemoryLedgerView({
  slug,
  overview,
  chapters,
  onRolledBack,
  onJumpToChapter,
}: MemoryLedgerViewProps) {
  const [memory, setMemory] = useState<MemoryPayload | null>(null);
  const [tab, setTab] = useState<SubTab>("dashboard");
  const [fsFilter, setFsFilter] = useState<"all" | "active" | "resolved" | "abandoned">("all");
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
  const [charFilter, setCharFilter] = useState<"all" | "active" | "dormant" | "retired">("all");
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
    const confirmed = window.confirm(
      `确认将《${slug}》安全回滚至第 ${targetChapter} 章快照？\n第 ${targetChapter + 1} 章及之后的所有正文与状态变更将被清除，角色/伏笔/时间线将精确恢复到第 ${targetChapter} 章提交后的状态。`,
    );
    if (!confirmed) return;
    setRollbackBusy(true);
    setRollbackMsg(null);
    try {
      await api.rollback(slug, targetChapter);
      setRollbackMsg(`已成功回滚至第 ${targetChapter} 章快照！`);
      loadMemory();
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
      setLedgerMsg("已保存活世界与势力版图账本，下一卷规划与写作即刻生效。");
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
            <p className="font-semibold">加载记忆账本失败</p>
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
    return <div className="py-16 text-center text-sm text-stone-500">正在加载记忆账本...</div>;
  }

  const filteredFs = memory.foreshadowing.filter((f) => {
    if (fsFilter === "active") return f.status === "open" || f.status === "hinted";
    if (fsFilter === "resolved") return f.status === "resolved";
    if (fsFilter === "abandoned") return f.status === "abandoned";
    return true;
  });

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
      <div className="inline-flex flex-wrap gap-1 rounded-xl border border-stone-200 bg-white p-1">
        {[
          { id: "dashboard" as const, label: "质量仪表盘", icon: BarChart3 },
          { id: "graph" as const, label: "关系图谱", icon: Network },
          {
            id: "world" as const,
            label: `活世界与篇章 (${(memory.worldLedger?.factions.length ?? 0) + (memory.sagaSummaries?.length ?? 0)})`,
            icon: Globe2,
          },
          { id: "characters" as const, label: `人物声线 (${memory.characters.length})`, icon: Users },
          {
            id: "facts" as const,
            label: `硬事实账本 (${(memory.canonicalFacts ?? []).filter((f) => f.status === "active").length})`,
            icon: ShieldAlert,
          },
          { id: "foreshadowing" as const, label: `伏笔账本 (${memory.foreshadowing.length})`, icon: GitBranch },
          { id: "audits" as const, label: `时间线与审计 (${memory.audits.length})`, icon: Clock },
          { id: "search" as const, label: "全文检索", icon: Search },
          { id: "rollback" as const, label: "快照回滚", icon: History },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === item.id
                  ? "bg-stone-900 text-white"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === "dashboard" && (
        <AnalyticsDashboard
          overview={overview}
          memory={memory}
          onJumpToChapter={onJumpToChapter}
        />
      )}

      {tab === "graph" && <RelationshipGraph characters={memory.characters} />}

      {tab === "world" && ledgerDraft && (
        <div className="space-y-5">
          <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-stone-900">
                  活世界与势力版图账本（随卷演进 · 支持 500–1000+ 章换地图与阶位升级）
                </h3>
                <p className="text-[11px] text-stone-500">
                  每卷收官时由 Archivist 自动提炼更新，也可在此手动微调，自动注入后续分卷规划与正文上下文。
                </p>
              </div>
              <button
                type="button"
                disabled={savingLedger}
                onClick={() => void handleSaveWorldLedger()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingLedger ? "保存中…" : "保存世界账本"}
              </button>
            </div>

            {ledgerMsg && (
              <div className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
                {ledgerMsg}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-stone-600">
                  当前主舞台 / 地图阶段
                </label>
                <input
                  value={ledgerDraft.currentStage}
                  onChange={(e) =>
                    updateLedgerDraft({ ...ledgerDraft, currentStage: e.target.value })
                  }
                  placeholder="例如：北境裂谷 → 帝都议会"
                  className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-stone-600">
                  主角当前阶位 / 实力与地位
                </label>
                <input
                  value={ledgerDraft.protagonistTier}
                  onChange={(e) =>
                    updateLedgerDraft({ ...ledgerDraft, protagonistTier: e.target.value })
                  }
                  placeholder="例如：三阶烙印使 · 灰盾边境领主"
                  className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-stone-600">
                  力量 / 势力阶梯概览
                </label>
                <input
                  value={ledgerDraft.powerLadderSummary}
                  onChange={(e) =>
                    updateLedgerDraft({ ...ledgerDraft, powerLadderSummary: e.target.value })
                  }
                  placeholder="例如：微光 → 烙印 → 圣座 → 伪神"
                  className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="pt-2">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-800">
                  核心势力格局（{ledgerDraft.factions.length}）
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updateLedgerDraft({
                      ...ledgerDraft,
                      factions: [
                        ...ledgerDraft.factions,
                        {
                          id: `fac_${Date.now().toString(36)}`,
                          name: "新势力",
                          stance: "neutral",
                          territory: "",
                          powerLevel: "",
                          notes: "",
                          lastUpdatedVolume: ledgerDraft.updatedAtVolume || 1,
                        },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-50"
                >
                  <Plus className="h-3 w-3" />
                  新增势力
                </button>
              </div>
              {ledgerDraft.factions.length === 0 ? (
                <div className="rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
                  暂无势力记录（新书初始化或卷末总结时将自动沉淀，也可点击右上角手动新增）。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {ledgerDraft.factions.map((fac, idx) => (
                    <div
                      key={fac.id}
                      className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          value={fac.name}
                          onChange={(e) => {
                            const next = [...ledgerDraft.factions];
                            next[idx] = { ...fac, name: e.target.value };
                            updateLedgerDraft({ ...ledgerDraft, factions: next });
                          }}
                          className="min-w-0 flex-1 rounded border border-stone-200 bg-white px-2 py-1 font-semibold"
                        />
                        <select
                          value={fac.stance}
                          onChange={(e) => {
                            const next = [...ledgerDraft.factions];
                            next[idx] = {
                              ...fac,
                              stance: e.target.value as WorldLedgerData["factions"][number]["stance"],
                            };
                            updateLedgerDraft({ ...ledgerDraft, factions: next });
                          }}
                          className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                        >
                          <option value="ally">盟友</option>
                          <option value="hostile">敌对</option>
                          <option value="neutral">中立</option>
                          <option value="fallen">覆灭</option>
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          value={fac.territory}
                          placeholder="地盘/据点"
                          onChange={(e) => {
                            const next = [...ledgerDraft.factions];
                            next[idx] = { ...fac, territory: e.target.value };
                            updateLedgerDraft({ ...ledgerDraft, factions: next });
                          }}
                          className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                        />
                        <input
                          value={fac.powerLevel}
                          placeholder="实力评级"
                          onChange={(e) => {
                            const next = [...ledgerDraft.factions];
                            next[idx] = { ...fac, powerLevel: e.target.value };
                            updateLedgerDraft({ ...ledgerDraft, factions: next });
                          }}
                          className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                        />
                      </div>
                      <input
                        value={fac.notes}
                        placeholder="当前局势与动向备注"
                        onChange={(e) => {
                          const next = [...ledgerDraft.factions];
                          next[idx] = { ...fac, notes: e.target.value };
                          updateLedgerDraft({ ...ledgerDraft, factions: next });
                        }}
                        className="w-full rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <h3 className="text-sm font-bold text-stone-900">
              历史大篇章压缩大事纪（{memory.sagaSummaries?.length ?? 0} 篇）
            </h3>
            <p className="mt-0.5 text-[11px] text-stone-500">
              超长篇每完结一个大篇章（默认每 4 卷），引擎会自动将其压缩归档为高密度大事纪，防止长程上下文无限膨胀。
            </p>
            {(memory.sagaSummaries?.length ?? 0) === 0 ? (
              <div className="mt-3 rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
                当前尚未达到首次大篇章压缩节点（完结第 4 卷后自动归档第 1 篇）。
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                {(memory.sagaSummaries ?? []).map((s) => (
                  <div
                    key={s.sagaNumber}
                    className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-stone-900">
                        第 {s.sagaNumber} 篇《{s.title}》
                      </span>
                      <span className="text-[11px] text-stone-500">
                        第 {s.volumeRange[0]}–{s.volumeRange[1]} 卷 · 第 {s.chapterRange[0]}–
                        {s.chapterRange[1]} 章
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-stone-700">{s.summary}</p>
                    {s.permanentWorldChanges.length > 0 && (
                      <div className="mt-2 text-[11px] text-amber-950">
                        <strong>永久格局变化：</strong>
                        {s.permanentWorldChanges.join("；")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "characters" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "all", label: `全部 (${memory.characters.length})` },
                {
                  id: "active",
                  label: `活跃 (${memory.characters.filter((c) => (c.activityState ?? (c.status === "dead" ? "retired" : "active")) === "active").length})`,
                },
                {
                  id: "dormant",
                  label: `暂离休眠 (${memory.characters.filter((c) => c.activityState === "dormant").length})`,
                },
                {
                  id: "retired",
                  label: `已退场 (${memory.characters.filter((c) => c.activityState === "retired" || c.status === "dead").length})`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCharFilter(opt.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  charFilter === opt.id
                    ? "bg-stone-900 text-white"
                    : "bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {memory.characters
              .filter((c) => {
                const act = c.activityState ?? (c.status === "dead" ? "retired" : "active");
                return charFilter === "all" || act === charFilter;
              })
              .map((c) => {
                const act = c.activityState ?? (c.status === "dead" ? "retired" : "active");
                return (
                  <div key={c.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-base font-bold text-stone-900">{c.name}</h3>
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
                            {c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未知"}
                          </span>
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                            {c.role}
                          </span>
                          {c.faction && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-700">
                              {c.faction}
                            </span>
                          )}
                          {act !== "active" && (
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                              {act === "dormant" ? "休眠" : "已退场"}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                          {c.id} · 状态：{c.status} · 位置：{c.location}
                        </p>
                      </div>
                      <span className="text-[11px] text-stone-400">最近第 {c.lastAppearedChapter} 章</span>
                    </div>

                    <div className="mt-3 space-y-2 text-xs leading-relaxed text-stone-700">
                      <div>
                        <strong className="text-stone-900">性格核心：</strong>
                        {c.personalityCore}
                      </div>
                      <div>
                        <strong className="text-stone-900">说话声线：</strong>
                        {c.speechStyle}
                      </div>
                      {c.voiceSamples.length > 0 && (
                        <div className="rounded-lg bg-stone-50 p-2 text-stone-600">
                          {c.voiceSamples.map((s, i) => (
                            <div key={i}>「{s}」</div>
                          ))}
                        </div>
                      )}
                      <div>
                        <strong className="text-stone-900">当前目标：</strong>
                        {c.currentGoal}
                      </div>
                      {c.coreFacts && c.coreFacts.length > 0 && (
                        <div className="rounded-lg bg-amber-50/70 p-2 text-amber-950">
                          <strong className="text-amber-900">永久核心事实：</strong>
                          {c.coreFacts.join("；")}
                        </div>
                      )}
                      {c.inventory.length > 0 && (
                        <div>
                          <strong className="text-stone-900">
                            活跃随身物（{c.inventory.length}
                            {c.archivedItems && c.archivedItems.length > 0
                              ? `，已归档 ${c.archivedItems.length}`
                              : ""}
                            ）：
                          </strong>
                          {c.inventory.slice(-18).join("、")}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {tab === "facts" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-stone-200 bg-white p-4 text-xs text-stone-600">
            全书不可变硬事实账本（数字、时间戳、人物年龄学段、重要道具当前归属）会自动注入每章 Outliner / Writer / Critic，防止长篇连载后期遗忘早期关键锚点。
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
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "all" as const, label: "全部" },
              { id: "active" as const, label: "未回收 (open/hinted)" },
              { id: "resolved" as const, label: "已回收 (resolved)" },
              { id: "abandoned" as const, label: "已合并清理 (abandoned)" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFsFilter(f.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  fsFilter === f.id
                    ? "bg-stone-900 text-white"
                    : "bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {filteredFs.map((fs) => (
              <div key={fs.id} className="rounded-2xl border border-stone-200 bg-white p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-stone-800">{fs.id}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${FS_STATUS_BADGE[fs.status]}`}
                    >
                      {fs.status}
                    </span>
                    <span className="text-stone-500">
                      第 {fs.plantedChapter} 章埋设
                      {fs.resolvedChapter ? ` → 第 ${fs.resolvedChapter} 章回收` : ""}
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-sm font-medium text-stone-900">{fs.summary}</p>
                <ul className="mt-2 space-y-1 text-stone-600">
                  {fs.clues.map((clue, idx) => (
                    <li key={idx}>• {clue}</li>
                  ))}
                </ul>
                {fs.resolutionNote && (
                  <p className="mt-2 rounded-lg bg-emerald-50/80 px-2.5 py-1.5 text-emerald-800">
                    结案备注：{fs.resolutionNote}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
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
              <div
                key={hit.chapterNumber}
                onClick={() => onJumpToChapter(hit.chapterNumber)}
                className="cursor-pointer rounded-2xl border border-stone-200 bg-white p-4 transition hover:border-amber-300"
              >
                <div className="text-sm font-bold text-stone-900">
                  第 {hit.chapterNumber} 章《{hit.title}》
                </div>
                <p className="mt-1 text-xs leading-relaxed text-stone-600">{hit.excerpt}</p>
              </div>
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
  );
}
