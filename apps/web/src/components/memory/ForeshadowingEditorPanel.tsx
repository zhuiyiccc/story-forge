import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../../api";
import { confirmDialog } from "../../utils/appFeedback";
import type { ForeshadowingItem } from "../../types";

interface ForeshadowingEditorPanelProps {
  slug: string;
  foreshadowing: ForeshadowingItem[];
  latestChapterNumber: number;
  onSaved: (nextList: ForeshadowingItem[]) => void;
}

const FS_STATUS_BADGE: Record<ForeshadowingItem["status"], string> = {
  open: "bg-amber-50 text-amber-800 ring-amber-200",
  hinted: "bg-sky-50 text-sky-700 ring-sky-200",
  resolved: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  abandoned: "bg-stone-100 text-stone-500 ring-stone-200",
};

export function ForeshadowingEditorPanel({
  slug,
  foreshadowing,
  latestChapterNumber,
  onSaved,
}: ForeshadowingEditorPanelProps) {
  const [fsFilter, setFsFilter] = useState<"all" | "active" | "resolved" | "abandoned">("all");
  const [summaryInput, setSummaryInput] = useState("");
  const [clueInput, setClueInput] = useState("");
  const [plantedCh, setPlantedCh] = useState(Math.max(1, latestChapterNumber || 1));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const filteredFs = foreshadowing.filter((f) => {
    if (fsFilter === "active") return f.status === "open" || f.status === "hinted";
    if (fsFilter === "resolved") return f.status === "resolved";
    if (fsFilter === "abandoned") return f.status === "abandoned";
    return true;
  });

  const persist = async (nextList: ForeshadowingItem[], successMsg: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api.saveForeshadowing(slug, nextList);
      onSaved(nextList);
      setMsg(successMsg);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!summaryInput.trim()) return;
    const nextNum =
      foreshadowing.reduce((m, f) => {
        const hit = f.id.match(/(\d+)$/);
        return Math.max(m, hit?.[1] ? Number.parseInt(hit[1], 10) : 0);
      }, 0) + 1;
    const newItem: ForeshadowingItem = {
      id: `fs_${String(nextNum).padStart(3, "0")}`,
      plantedChapter: Math.max(1, Number(plantedCh) || 1),
      summary: summaryInput.trim(),
      clues: [clueInput.trim() || summaryInput.trim()],
      status: "open",
    };
    await persist([...foreshadowing, newItem], `已登记新伏笔 ${newItem.id}。`);
    setSummaryInput("");
    setClueInput("");
  };

  const handleChangeStatus = async (id: string, status: ForeshadowingItem["status"]) => {
    const nextList = foreshadowing.map((fs) => {
      if (fs.id !== id) return fs;
      return {
        ...fs,
        status,
        resolvedChapter:
          status === "resolved" ? fs.resolvedChapter ?? Math.max(1, latestChapterNumber) : fs.resolvedChapter,
      };
    });
    await persist(nextList, `已更新伏笔 ${id} 状态为 ${status}。`);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await confirmDialog({
      title: `删除伏笔 ${id}？`,
      message: "删除后该条伏笔追踪记录将从档案中移除。",
      confirmLabel: "确认删除",
      cancelLabel: "取消",
      tone: "danger",
    });
    if (!confirmed) return;
    await persist(
      foreshadowing.filter((f) => f.id !== id),
      `已删除伏笔 ${id}。`,
    );
  };

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleAdd}
        className="space-y-2 rounded-2xl border border-stone-200 bg-white p-4 text-xs"
      >
        <div className="font-semibold text-stone-800">手动登记伏笔 / 悬念线</div>
        <div className="flex flex-wrap gap-2">
          <input
            value={summaryInput}
            onChange={(e) => setSummaryInput(e.target.value)}
            placeholder="伏笔核心内容，例如：三号冷库失踪的第四箱货单去向"
            className="min-w-[220px] flex-1 rounded-xl border border-stone-300 px-3 py-1.5"
          />
          <input
            value={clueInput}
            onChange={(e) => setClueInput(e.target.value)}
            placeholder="首条线索（可选）"
            className="min-w-[160px] flex-1 rounded-xl border border-stone-300 px-3 py-1.5"
          />
          <label className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-stone-600">
            第
            <input
              type="number"
              min={1}
              value={plantedCh}
              onChange={(e) => setPlantedCh(Number(e.target.value))}
              className="w-12 text-center font-mono text-stone-900 focus:outline-none"
            />
            章
          </label>
          <button
            type="submit"
            disabled={busy || !summaryInput.trim()}
            className="inline-flex items-center gap-1 rounded-xl bg-stone-900 px-3.5 py-1.5 font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            登记伏笔
          </button>
        </div>
      </form>

      {msg && (
        <div className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
          {msg}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: "all" as const, label: `全部 (${foreshadowing.length})` },
          {
            id: "active" as const,
            label: `未回收 (${foreshadowing.filter((f) => f.status === "open" || f.status === "hinted").length})`,
          },
          {
            id: "resolved" as const,
            label: `已回收 (${foreshadowing.filter((f) => f.status === "resolved").length})`,
          },
          {
            id: "abandoned" as const,
            label: `已归档 (${foreshadowing.filter((f) => f.status === "abandoned").length})`,
          },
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
              <div className="flex flex-wrap items-center gap-2">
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
              <div className="flex items-center gap-1.5">
                <select
                  value={fs.status}
                  disabled={busy}
                  onChange={(e) =>
                    void handleChangeStatus(fs.id, e.target.value as ForeshadowingItem["status"])
                  }
                  aria-label={`修改伏笔 ${fs.id} 状态`}
                  className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="open">未回收 (open)</option>
                  <option value="hinted">已铺垫 (hinted)</option>
                  <option value="resolved">已回收 (resolved)</option>
                  <option value="abandoned">已合并/放弃 (abandoned)</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete(fs.id)}
                  title={`删除伏笔 ${fs.id}`}
                  className="rounded-lg p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <p className="mt-2 text-sm font-medium text-stone-900">{fs.summary}</p>
            <ul className="mt-2 space-y-1 text-stone-600">
              {fs.clues.map((clue, idx) => (
                <li key={idx}>• {clue}</li>
              ))}
            </ul>
            {fs.resolutionNote && (
              <p className="mt-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800">
                回收说明：{fs.resolutionNote}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
