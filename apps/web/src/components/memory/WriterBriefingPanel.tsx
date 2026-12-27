import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  Check,
  Clock,
  Coins,
  Copy,
  Download,
  Edit3,
  GitBranch,
  Globe2,
  Layers,
  Loader2,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { api } from "../../api";
import type {
  CharacterItem,
  ItemCustodyEntryItem,
  MemoryPayload,
  NovelOverview,
} from "../../types";

interface WriterBriefingPanelProps {
  slug: string;
  overview: NovelOverview;
  memory: MemoryPayload;
  onMemoryMutated: () => void;
  onJumpToChapter: (num: number) => void;
  onSwitchSubTab: (
    tab:
      | "briefing"
      | "context"
      | "world"
      | "characters"
      | "facts"
      | "foreshadowing"
      | "graph"
      | "dashboard",
  ) => void;
}

const STANCE_META: Record<
  string,
  { label: string; badgeClass: string; borderClass: string }
> = {
  ally: {
    label: "盟友",
    badgeClass: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    borderClass: "border-emerald-200/80 bg-emerald-50/30",
  },
  hostile: {
    label: "敌对",
    badgeClass: "bg-rose-50 text-rose-700 ring-rose-200",
    borderClass: "border-rose-200/80 bg-rose-50/30",
  },
  neutral: {
    label: "中立",
    badgeClass: "bg-stone-100 text-stone-700 ring-stone-200",
    borderClass: "border-stone-200 bg-stone-50/60",
  },
  fallen: {
    label: "覆灭",
    badgeClass: "bg-zinc-100 text-zinc-500 ring-zinc-200",
    borderClass: "border-zinc-200 bg-zinc-50/60 opacity-75",
  },
};

const ROLE_LABELS: Record<string, string> = {
  protagonist: "主角",
  major: "核心",
  supporting: "配角",
  antagonist: "反派",
  minor: "次要",
};

const STATUS_LABELS: Record<string, string> = {
  alive: "存活",
  injured: "受伤",
  missing: "失踪",
  dead: "已故",
  captured: "被俘",
};

export function WriterBriefingPanel({
  slug,
  overview,
  memory,
  onMemoryMutated,
  onJumpToChapter,
  onSwitchSubTab,
}: WriterBriefingPanelProps) {
  const [itemSearch, setItemSearch] = useState("");
  const [showArchivedItems, setShowArchivedItems] = useState(false);
  const [newItemName, setNewItemName] = useState("");
  const [newItemOwnerId, setNewItemOwnerId] = useState<string>(
    () => memory.characters[0]?.id ?? "",
  );
  const [transferTarget, setTransferTarget] = useState<{
    fromCharId: string;
    itemRawName: string;
    toCharId: string;
  } | null>(null);
  const [itemBusy, setItemBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedBriefing, setCopiedBriefing] = useState(false);
  const [editingTimeline, setEditingTimeline] = useState(false);
  const [tlDay, setTlDay] = useState(memory.timeline.currentDay);
  const [tlTimeOfDay, setTlTimeOfDay] = useState(memory.timeline.timeOfDay);
  const [tlSeason, setTlSeason] = useState(memory.timeline.seasonOrDate);
  const [savingTimeline, setSavingTimeline] = useState(false);
  const [showIngestPanel, setShowIngestPanel] = useState(false);
  const [ingestFrom, setIngestFrom] = useState(1);
  const [ingestTo, setIngestTo] = useState(Math.max(1, overview.runState.completedChapters || 1));
  const [ingestReset, setIngestReset] = useState(false);
  const [ingesting, setIngesting] = useState(false);

  const ledger = memory.worldLedger;
  const factions = ledger?.factions ?? [];
  const regions = ledger?.regions ?? [];
  const resources = ledger?.resources ?? [];
  const props = ledger?.props ?? [];
  const activeReaderPromises = useMemo(
    () => (ledger?.readerPromises ?? []).filter((p) => p.status === "active"),
    [ledger?.readerPromises],
  );
  const currentChapterNum = Math.max(1, overview.runState.completedChapters);
  const openForeshadowing = useMemo(
    () => memory.foreshadowing.filter((f) => f.status === "open" || f.status === "hinted"),
    [memory.foreshadowing],
  );
  const activeFacts = useMemo(
    () => (memory.canonicalFacts ?? []).filter((f) => f.status === "active"),
    [memory.canonicalFacts],
  );
  const activeCharacters = useMemo(
    () =>
      memory.characters.filter(
        (c) => (c.activityState ?? (c.status === "dead" ? "retired" : "active")) !== "retired",
      ),
    [memory.characters],
  );

  // Fallback client-side item custody build if server didn't attach itemCustody
  const itemCustody = useMemo<ItemCustodyEntryItem[]>(() => {
    if (memory.itemCustody) return memory.itemCustody;
    const map = new Map<string, ItemCustodyEntryItem>();
    for (const ch of memory.characters) {
      for (const raw of ch.inventory ?? []) {
        const clean = raw.trim();
        if (!clean) continue;
        const entry = map.get(clean) ?? {
          normalizedKey: clean,
          displayName: clean,
          activeCount: 0,
          archivedCount: 0,
          holders: [],
          relatedFacts: [],
        };
        entry.activeCount += 1;
        entry.holders.push({
          characterId: ch.id,
          characterName: ch.name,
          role: ch.role,
          status: ch.status,
          location: ch.location,
          faction: ch.faction,
          itemRawName: clean,
          state: "active",
        });
        map.set(clean, entry);
      }
    }
    return Array.from(map.values());
  }, [memory.itemCustody, memory.characters]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return itemCustody.filter((entry) => {
      if (!showArchivedItems && entry.activeCount === 0) return false;
      if (!q) return true;
      return (
        entry.displayName.toLowerCase().includes(q) ||
        entry.holders.some(
          (h) =>
            h.characterName.toLowerCase().includes(q) ||
            (h.faction ?? "").toLowerCase().includes(q) ||
            h.location.toLowerCase().includes(q),
        )
      );
    });
  }, [itemCustody, itemSearch, showArchivedItems]);

  const recentChapters = useMemo(() => {
    const list = memory.chapterSummaries ?? overview.chapters;
    return list.slice(-6).reverse();
  }, [memory.chapterSummaries, overview.chapters]);

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 4000);
  };

  const handleCopyBriefing = async () => {
    try {
      const res = await api.getBriefing(slug);
      await navigator.clipboard.writeText(res.markdown);
      setCopiedBriefing(true);
      showTempNotice("已复制当前态势简报 Markdown，可直接粘贴给自己复盘或给 AI 作为上文。");
      window.setTimeout(() => setCopiedBriefing(false), 2500);
    } catch (err) {
      showTempNotice(`复制失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDownloadBriefing = async () => {
    try {
      const res = await api.getBriefing(slug);
      const blob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug}-态势简报-ch${res.completedChapters}.md`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showTempNotice(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleAddItemToCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    const item = newItemName.trim();
    const ownerId = newItemOwnerId || memory.characters[0]?.id;
    if (!item || !ownerId) return;
    setItemBusy(true);
    try {
      const nextChars: CharacterItem[] = memory.characters.map((c) => {
        if (c.id !== ownerId) return c;
        if (c.inventory.includes(item)) return c;
        return { ...c, inventory: [...c.inventory, item] };
      });
      await api.saveCharacters(slug, nextChars);
      setNewItemName("");
      onMemoryMutated();
      const owner = memory.characters.find((c) => c.id === ownerId);
      showTempNotice(`已为「${owner?.name ?? ownerId}」登记随身物品：${item}`);
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setItemBusy(false);
    }
  };

  const handleTransferItem = async () => {
    if (!transferTarget || !transferTarget.toCharId) return;
    const { fromCharId, itemRawName, toCharId } = transferTarget;
    if (fromCharId === toCharId) {
      setTransferTarget(null);
      return;
    }
    setItemBusy(true);
    try {
      const nextChars: CharacterItem[] = memory.characters.map((c) => {
        if (c.id === fromCharId) {
          const nextInv = c.inventory.filter((x) => x !== itemRawName);
          const nextArch = Array.from(
            new Set([...(c.archivedItems ?? []), `${itemRawName}（已转交）`]),
          );
          return { ...c, inventory: nextInv, archivedItems: nextArch };
        }
        if (c.id === toCharId) {
          const nextInv = c.inventory.includes(itemRawName)
            ? c.inventory
            : [...c.inventory, itemRawName];
          return { ...c, inventory: nextInv };
        }
        return c;
      });
      await api.saveCharacters(slug, nextChars);
      setTransferTarget(null);
      onMemoryMutated();
      const toName = memory.characters.find((c) => c.id === toCharId)?.name ?? toCharId;
      showTempNotice(`已将「${itemRawName}」转移至「${toName}」名下。`);
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setItemBusy(false);
    }
  };

  const handleArchiveItem = async (charId: string, itemRawName: string) => {
    setItemBusy(true);
    try {
      const nextChars: CharacterItem[] = memory.characters.map((c) => {
        if (c.id !== charId) return c;
        return {
          ...c,
          inventory: c.inventory.filter((x) => x !== itemRawName),
          archivedItems: Array.from(new Set([...(c.archivedItems ?? []), itemRawName])),
        };
      });
      await api.saveCharacters(slug, nextChars);
      onMemoryMutated();
      showTempNotice(`已将「${itemRawName}」移出活跃随身物并归档。`);
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setItemBusy(false);
    }
  };

  const handleSaveTimeline = async () => {
    setSavingTimeline(true);
    try {
      await api.saveTimeline(slug, {
        ...memory.timeline,
        currentDay: Math.max(1, Number(tlDay) || 1),
        timeOfDay: tlTimeOfDay.trim() || "日间",
        seasonOrDate: tlSeason.trim() || "未注明",
      });
      setEditingTimeline(false);
      onMemoryMutated();
      showTempNotice("已更新当前时间线。");
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingTimeline(false);
    }
  };

  const handleStartIngest = async () => {
    setIngesting(true);
    try {
      await api.ingestExistingState(slug, {
        fromChapter: Math.max(1, Number(ingestFrom) || 1),
        toChapter: Math.max(1, Number(ingestTo) || overview.runState.completedChapters || 1),
        resetLedgerBeforeIngest: ingestReset,
      });
      setShowIngestPanel(false);
      showTempNotice(
        `已启动「已有正文汇总建档」任务（第 ${ingestFrom}–${ingestTo} 章），正在逐章提取势力格局、人物物品、硬事实与前情摘要，完成后将自动刷新！`,
      );
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setIngesting(false);
    }
  };

  const needsInitialIngestHint =
    overview.runState.completedChapters > 0 &&
    factions.length === 0 &&
    memory.characters.length === 0;

  return (
    <div className="space-y-5">
      {/* Top Writer Command Header */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-stone-900">
                作家态势总览 · 当前世界快照
              </h2>
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                截至第 {overview.runState.completedChapters} 章 ·{" "}
                {(overview.stats.totalWords / 10000).toFixed(2)} 万字
              </span>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              汇总截至当前章的全部「已有内容」——势力格局、人物物品、数值资源、硬事实与前情脉络；既供作家随时查阅修改，也直接作为 AI 续写的精准上下文。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {overview.runState.completedChapters > 0 && (
              <button
                type="button"
                onClick={() => {
                  setIngestFrom(1);
                  setIngestTo(overview.runState.completedChapters);
                  setShowIngestPanel((v) => !v);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  needsInitialIngestHint || showIngestPanel
                    ? "border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100"
                    : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                }`}
              >
                <RefreshCw className="h-3.5 w-3.5 text-amber-600" />
                从已有正文汇总现状
              </button>
            )}
            <button
              type="button"
              onClick={() => onSwitchSubTab("context")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
            >
              <Layers className="h-3.5 w-3.5" />
              编排 AI 上下文
            </button>
            <button
              type="button"
              onClick={() => void handleCopyBriefing()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
            >
              {copiedBriefing ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedBriefing ? "已复制简报" : "复制态势简报"}
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadBriefing()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <Download className="h-3.5 w-3.5" />
              导出 .md
            </button>
          </div>
        </div>

        {notice && (
          <div className="mt-3 rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
            {notice}
          </div>
        )}

        {(showIngestPanel || needsInitialIngestHint) && overview.runState.completedChapters > 0 && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-amber-950">
                  从已有正文一键提取汇总（势力格局 / 人物与物品 / 硬事实 / 伏笔 / 前情脉络）
                </div>
                <p className="mt-0.5 text-[11px] text-amber-900/80">
                  适用于导入存量稿件或手写多章后：逐章低成本沉淀结构化世界现状，让 AI 续写直接看精准设定档案、省去重读原文的巨量 Token。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1 text-[11px] text-stone-700">
                  第
                  <input
                    type="number"
                    min={1}
                    max={overview.runState.completedChapters}
                    value={ingestFrom}
                    onChange={(e) => setIngestFrom(Number(e.target.value))}
                    className="w-14 rounded border border-amber-300 bg-white px-1.5 py-1 text-center font-mono"
                    aria-label="汇总起始章"
                  />
                  至
                  <input
                    type="number"
                    min={1}
                    max={overview.runState.completedChapters}
                    value={ingestTo}
                    onChange={(e) => setIngestTo(Number(e.target.value))}
                    className="w-14 rounded border border-amber-300 bg-white px-1.5 py-1 text-center font-mono"
                    aria-label="汇总结束章"
                  />
                  章
                </label>
                <label className="inline-flex items-center gap-1 text-[11px] text-stone-700">
                  <input
                    type="checkbox"
                    checked={ingestReset}
                    onChange={(e) => setIngestReset(e.target.checked)}
                  />
                  从第1章清空重建
                </label>
                <button
                  type="button"
                  disabled={ingesting}
                  onClick={() => void handleStartIngest()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  {ingesting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {ingesting ? "启动中…" : "开始汇总已有正文"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Key Snapshot Metrics */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-amber-600" />
                当前时间线
              </span>
              <button
                type="button"
                onClick={() => {
                  setTlDay(memory.timeline.currentDay);
                  setTlTimeOfDay(memory.timeline.timeOfDay);
                  setTlSeason(memory.timeline.seasonOrDate);
                  setEditingTimeline((v) => !v);
                }}
                className="text-[11px] text-amber-700 hover:underline"
              >
                {editingTimeline ? "取消" : "修改"}
              </button>
            </div>
            {editingTimeline ? (
              <div className="mt-2 space-y-1.5">
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    value={tlDay}
                    onChange={(e) => setTlDay(Number(e.target.value))}
                    className="w-16 rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                    aria-label="当前天数"
                  />
                  <input
                    value={tlTimeOfDay}
                    onChange={(e) => setTlTimeOfDay(e.target.value)}
                    placeholder="时段"
                    className="min-w-0 flex-1 rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                  />
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={tlSeason}
                    onChange={(e) => setTlSeason(e.target.value)}
                    placeholder="季节/日期"
                    className="min-w-0 flex-1 rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={savingTimeline}
                    onClick={() => void handleSaveTimeline()}
                    className="inline-flex items-center gap-1 rounded bg-stone-900 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    <Save className="h-3 w-3" />
                    保存
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-1.5 text-sm font-bold text-stone-900">
                第 {memory.timeline.currentDay} 天 · {memory.timeline.timeOfDay}
                <span className="ml-1.5 text-xs font-normal text-stone-500">
                  ({memory.timeline.seasonOrDate})
                </span>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-sky-600" />
                当前舞台与阶位
              </span>
              <button
                type="button"
                onClick={() => onSwitchSubTab("world")}
                className="text-[11px] text-amber-700 hover:underline"
              >
                编辑
              </button>
            </div>
            <div className="mt-1.5 truncate text-sm font-bold text-stone-900">
              {ledger?.currentStage || "尚未登记主舞台"}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-stone-500">
              主角：{ledger?.protagonistTier || "未填写阶位/身份"}
            </div>
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span className="inline-flex items-center gap-1">
                <Globe2 className="h-3.5 w-3.5 text-emerald-600" />
                势力与物品规模
              </span>
            </div>
            <div className="mt-1.5 text-sm font-bold text-stone-900">
              {factions.length} 势力 · {regions.length} 地域
            </div>
            <div className="mt-0.5 text-[11px] text-stone-500">
              活跃物品 {itemCustody.filter((i) => i.activeCount > 0).length} 件 · 活跃人物{" "}
              {activeCharacters.length} 人
            </div>
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3">
            <div className="flex items-center justify-between text-[11px] font-medium text-stone-500">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5 text-violet-600" />
                硬事实与伏笔
              </span>
            </div>
            <div className="mt-1.5 text-sm font-bold text-stone-900">
              {activeFacts.length} 条硬事实 · {openForeshadowing.length} 条未收伏笔
            </div>
            <div className="mt-0.5 text-[11px] text-stone-500">
              数值资源槽 {resources.length} 项
            </div>
          </div>
        </div>
      </section>

      {/* Row 2: Faction Landscape & Regions + Numeric Resources */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="rounded-2xl border border-stone-200 bg-white p-5 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div className="flex items-center gap-2">
              <Globe2 className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-bold text-stone-900">
                当前势力格局与地域版图
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onSwitchSubTab("world")}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
            >
              <Edit3 className="h-3 w-3" />
              管理势力/地域/资源
            </button>
          </div>

          {factions.length === 0 && regions.length === 0 ? (
            <div className="mt-3 rounded-xl bg-stone-50 p-5 text-center text-xs text-stone-500">
              当前尚未记录势力格局或地域版图。后续每章提交时会自动增量抽取，你也可以点击右上角立即手动录入。
            </div>
          ) : (
            <div className="mt-3 space-y-4">
              {factions.length > 0 && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {factions.map((fac) => {
                    const meta = STANCE_META[fac.stance] ?? STANCE_META.neutral!;
                    return (
                      <div
                        key={fac.id}
                        className={`rounded-xl border p-3 text-xs ${meta.borderClass}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-stone-900">{fac.name}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        {(fac.territory || fac.powerLevel) && (
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-stone-600">
                            {fac.territory && <span>据点：{fac.territory}</span>}
                            {fac.powerLevel && <span>· 实力：{fac.powerLevel}</span>}
                          </div>
                        )}
                        {fac.notes && (
                          <p className="mt-1 leading-relaxed text-stone-600">{fac.notes}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {regions.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold text-stone-700">
                    地域控制现状（{regions.length}）
                  </h4>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {regions.map((reg) => (
                      <div
                        key={reg.id}
                        className="rounded-xl border border-stone-200 bg-stone-50/70 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-stone-900">{reg.name}</span>
                          {reg.controller && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                              控制方：{reg.controller}
                            </span>
                          )}
                        </div>
                        {reg.notes && (
                          <p className="mt-1 text-[11px] text-stone-600">{reg.notes}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Numeric Resources Snapshot */}
        <section className="rounded-2xl border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-bold text-stone-900">核心数值资源状态</h3>
            </div>
            <button
              type="button"
              onClick={() => onSwitchSubTab("world")}
              className="text-[11px] font-medium text-amber-700 hover:underline"
            >
              编辑
            </button>
          </div>
          {resources.length === 0 ? (
            <div className="mt-3 rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
              暂无量化资源槽（如灵石、兵力、银两、资金上限等，可在「活世界与篇章」登记）。
            </div>
          ) : (
            <div className="mt-3 space-y-2.5">
              {resources.map((res) => {
                const max = typeof res.max === "number" && res.max > 0 ? res.max : undefined;
                const pct = max ? Math.min(100, Math.max(0, Math.round((res.current / max) * 100))) : null;
                return (
                  <div
                    key={res.key}
                    className="rounded-xl border border-stone-200 bg-stone-50/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-stone-900">
                        {res.owner ? `${res.owner} · ` : ""}
                        {res.label}
                      </span>
                      <span className="font-mono font-bold text-amber-800">
                        {res.current}
                        {max !== undefined ? ` / ${max}` : ""} {res.unit}
                      </span>
                    </div>
                    {typeof res.occupied === "number" && (
                      <div className="mt-0.5 text-[11px] text-stone-500">
                        已占用：{res.occupied} {res.unit}
                      </div>
                    )}
                    {pct !== null && (
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                    {res.notes && (
                      <p className="mt-1 text-[11px] text-stone-500">{res.notes}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {props.length > 0 && (
            <div className="mt-5">
              <h3 className="text-sm font-bold text-stone-900">道具台账</h3>
              <p className="mt-0.5 text-[11px] text-stone-500">数得清的东西在谁手里，写稿和对账都以这里为准。</p>
              <ul className="mt-2 divide-y divide-stone-100 text-xs">
                {props.map((p) => (
                  <li key={p.item} className="py-2">
                    <span className="font-semibold text-stone-900">{p.item}</span>
                    {p.holdings.map((h) => (
                      <span key={h.place} className="mt-0.5 flex justify-between gap-3 text-stone-700">
                        <span>{h.place}</span>
                        <span className="tabular-nums">
                          {h.count} {p.unit}
                        </span>
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {/* Row 3: Book-wide Item Custody Board */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-bold text-stone-900">
                全书物品与资产归属总表（{itemCustody.filter((i) => i.activeCount > 0).length} 件活跃）
              </h3>
            </div>
            <p className="mt-0.5 text-[11px] text-stone-500">
              一眼定位每件关键道具/证物/法宝当前在谁手里；支持作家直接登记、跨角色转移或归档，并实时同步给 AI。
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-stone-600">
            <input
              type="checkbox"
              checked={showArchivedItems}
              onChange={(e) => setShowArchivedItems(e.target.checked)}
            />
            显示已归档旧物
          </label>
        </div>

        {/* Search + Quick Add Item */}
        <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
            <input
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder="按物品名、持有人或地点筛选..."
              className="w-full rounded-xl border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-3 text-xs focus:border-stone-400 focus:bg-white focus:outline-none"
            />
          </div>

          {memory.characters.length > 0 && (
            <form onSubmit={handleAddItemToCharacter} className="flex flex-wrap items-center gap-1.5">
              <select
                value={newItemOwnerId || memory.characters[0]?.id || ""}
                onChange={(e) => setNewItemOwnerId(e.target.value)}
                aria-label="物品归属角色"
                className="rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
              >
                {memory.characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
                placeholder="登记新物品，例如：三号泊位冷库钥匙"
                className="w-48 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs sm:w-56"
              />
              <button
                type="submit"
                disabled={itemBusy || !newItemName.trim()}
                className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                登记物品
              </button>
            </form>
          )}
        </div>

        {/* Transfer Inline Bar */}
        {transferTarget && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs">
            <span className="font-medium text-amber-950">
              将「{transferTarget.itemRawName}」从{" "}
              {memory.characters.find((c) => c.id === transferTarget.fromCharId)?.name} 转移给：
            </span>
            <div className="flex items-center gap-2">
              <select
                value={transferTarget.toCharId}
                onChange={(e) =>
                  setTransferTarget({ ...transferTarget, toCharId: e.target.value })
                }
                aria-label="选择转交目标角色"
                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs"
              >
                {memory.characters
                  .filter((c) => c.id !== transferTarget.fromCharId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}（{c.location}）
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={itemBusy}
                onClick={() => void handleTransferItem()}
                className="rounded-lg bg-amber-700 px-3 py-1 font-semibold text-white hover:bg-amber-800"
              >
                确认转移
              </button>
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-amber-900"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {filteredItems.length === 0 ? (
          <div className="mt-3 rounded-xl bg-stone-50 p-5 text-center text-xs text-stone-400">
            没有匹配的物品记录。
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {filteredItems.map((entry) => (
              <div
                key={entry.normalizedKey}
                className="rounded-xl border border-stone-200 bg-stone-50/50 p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-stone-900">{entry.displayName}</span>
                  <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] text-stone-500 ring-1 ring-stone-200">
                    活跃 {entry.activeCount}
                    {entry.archivedCount > 0 ? ` · 归档 ${entry.archivedCount}` : ""}
                  </span>
                </div>
                <div className="mt-2 space-y-1.5">
                  {entry.holders
                    .filter((h) => showArchivedItems || h.state === "active")
                    .map((h, i) => (
                      <div
                        key={`${h.characterId}-${h.state}-${i}`}
                        className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-stone-200/70"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-stone-800">{h.characterName}</span>
                          <span className="text-[11px] text-stone-500">@ {h.location}</span>
                          {h.state === "archived" && (
                            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-500">
                              已归档
                            </span>
                          )}
                        </div>
                        {h.state === "active" && (
                          <div className="flex items-center gap-1">
                            {memory.characters.length > 1 && (
                              <button
                                type="button"
                                disabled={itemBusy}
                                onClick={() => {
                                  const firstOther = memory.characters.find(
                                    (c) => c.id !== h.characterId,
                                  );
                                  setTransferTarget({
                                    fromCharId: h.characterId,
                                    itemRawName: h.itemRawName,
                                    toCharId: firstOther?.id ?? "",
                                  });
                                }}
                                title="转移给其他角色"
                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-amber-700 hover:bg-amber-50"
                              >
                                <ArrowRightLeft className="h-3 w-3" />
                                转移
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={itemBusy}
                              onClick={() => void handleArchiveItem(h.characterId, h.itemRawName)}
                              title="移出活跃随身物并归档"
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-stone-500 hover:bg-stone-100 hover:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3" />
                              归档
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                </div>
                {entry.relatedFacts.length > 0 && (
                  <div className="mt-2 text-[11px] text-amber-900">
                    关联硬事实：{entry.relatedFacts.map((f) => f.fact).join("；")}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Row 4: Active Characters Roster + Open Foreshadowing & Recent Progression */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-stone-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-stone-100 pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-bold text-stone-900">
                核心人物当前态势（{activeCharacters.length}）
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onSwitchSubTab("characters")}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
            >
              <Edit3 className="h-3 w-3" />
              编辑全部人物
            </button>
          </div>

          <div className="mt-3 space-y-2.5">
            {activeCharacters.slice(0, 8).map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-stone-200 bg-stone-50/50 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-stone-900">{c.name}</span>
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                      {ROLE_LABELS[c.role] ?? c.role}
                    </span>
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600">
                      {STATUS_LABELS[c.status] ?? c.status}
                    </span>
                    {c.faction && (
                      <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700">
                        {c.faction}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-stone-500">位置：{c.location}</span>
                </div>
                <p className="mt-1.5 text-stone-700">
                  <strong className="text-stone-900">当前目标：</strong>
                  {c.currentGoal}
                </p>
                {c.inventory.length > 0 && (
                  <p className="mt-1 text-[11px] text-stone-600">
                    <strong className="text-stone-800">随身物：</strong>
                    {c.inventory.slice(-6).join("、")}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

        <div className="space-y-5">
          {/* Active Reader Promises */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-violet-600" />
                <h3 className="text-sm font-bold text-stone-900">
                  读者核心期待（{activeReaderPromises.length}）
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onSwitchSubTab("world")}
                className="text-[11px] font-medium text-violet-700 hover:underline"
              >
                管理期待
              </button>
            </div>
            {activeReaderPromises.length === 0 ? (
              <p className="mt-3 text-xs text-stone-400">
                当前暂无活跃读者期待（可在「活世界与期待」手动登记或随章节推进自动沉淀）。
              </p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {activeReaderPromises.slice(0, 6).map((rp) => {
                  const isOverdue =
                    currentChapterNum >= rp.createdChapter + rp.targetWithinChapters &&
                    currentChapterNum - rp.lastAdvancedChapter >= 2;
                  return (
                    <li
                      key={rp.id}
                      className={`rounded-xl border p-2.5 ${
                        isOverdue
                          ? "border-rose-200 bg-rose-50/40"
                          : "border-violet-200/70 bg-violet-50/35"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-violet-900">
                        <span className="font-mono font-semibold">{rp.id}</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          Ch.{rp.createdChapter} 埋下 · 窗口 {rp.targetWithinChapters} 章
                          {isOverdue && (
                            <span className="inline-flex items-center gap-0.5 font-semibold text-rose-700">
                              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                              逾期
                            </span>
                          )}
                        </span>
                      </div>
                      <p className="mt-1 font-medium text-stone-800">{rp.promise}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Open Foreshadowing */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-amber-600" />
                <h3 className="text-sm font-bold text-stone-900">
                  未回收伏笔（{openForeshadowing.length}）
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onSwitchSubTab("foreshadowing")}
                className="text-[11px] font-medium text-amber-700 hover:underline"
              >
                管理伏笔
              </button>
            </div>
            {openForeshadowing.length === 0 ? (
              <p className="mt-3 text-xs text-stone-400">当前没有未回收伏笔。</p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {openForeshadowing.slice(0, 6).map((fs) => (
                  <li
                    key={fs.id}
                    className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-2.5"
                  >
                    <div className="flex items-center justify-between text-[11px] text-amber-900">
                      <span className="font-mono font-semibold">{fs.id}</span>
                      <span>第 {fs.plantedChapter} 章埋设 · {fs.status}</span>
                    </div>
                    <p className="mt-1 font-medium text-stone-800">{fs.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Recent Story Pulse */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-stone-100 pb-3">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-amber-600" />
                <h3 className="text-sm font-bold text-stone-900">
                  前情脉络（近期已写章节）
                </h3>
              </div>
            </div>
            {recentChapters.length === 0 ? (
              <p className="mt-3 text-xs text-stone-400">尚无已提交章节。</p>
            ) : (
              <div className="mt-3 space-y-2">
                {recentChapters.map((ch) => (
                  <div
                    key={ch.chapterNumber}
                    className="rounded-xl border border-stone-200 bg-stone-50/50 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToChapter(ch.chapterNumber)}
                        className="font-semibold text-stone-900 hover:text-amber-700 hover:underline"
                      >
                        第 {ch.chapterNumber} 章《{ch.title}》
                      </button>
                      <span className="text-[11px] text-stone-400">{ch.wordCount} 字</span>
                    </div>
                    <p className="mt-1 line-clamp-2 leading-relaxed text-stone-600">{ch.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
