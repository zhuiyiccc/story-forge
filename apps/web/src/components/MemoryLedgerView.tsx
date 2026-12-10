import { useEffect, useState } from "react";
import {
  BarChart3,
  Clock,
  GitBranch,
  History,
  Network,
  Plus,
  RotateCcw,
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
  const [factBusy, setFactBusy] = useState(false);

  const loadMemory = () => {
    api
      .getMemory(slug)
      .then(setMemory)
      .catch(() => {});
  };

  useEffect(() => {
    loadMemory();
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
        },
      ];
      await api.saveCanonicalFacts(slug, nextFacts);
      setMemory({ ...memory, canonicalFacts: nextFacts });
      setNewFactText("");
    } finally {
      setFactBusy(false);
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

      {tab === "characters" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {memory.characters.map((c) => (
            <div key={c.id} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-stone-900">{c.name}</h3>
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
                      {c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未知"}
                    </span>
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                      {c.role}
                    </span>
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
          ))}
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
              placeholder="手动补充一条硬事实，例如：温雨棠儿子6岁，就读幼儿园大班（非小学）..."
              className="min-w-[220px] flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs"
            />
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
                      ? "border-stone-200 bg-white text-stone-800"
                      : "border-stone-100 bg-stone-50 text-stone-400"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-stone-700">{f.id}</span>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                        {f.category}
                      </span>
                      <span className="text-[11px] text-stone-400">第 {f.sourceChapter} 章确立</span>
                    </div>
                    <p className="mt-1 text-sm font-medium">{f.fact}</p>
                    {f.supersededNote && (
                      <p className="mt-0.5 text-[11px] text-stone-400">变更说明：{f.supersededNote}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleFactStatus(f.id)}
                    className="shrink-0 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] hover:bg-stone-100"
                  >
                    {f.status === "active" ? "标记过期" : "恢复生效"}
                  </button>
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
            每次章节提交都会自动保存完整快照（包含当时的人物状态、伏笔账本、时间线与摘要）。若对某章剧情走向或大结局不满意，可以安全回滚到任意历史节点，微调设定/大纲后重新续跑。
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
            {[...chapters].reverse().map((ch) => (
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
