import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  Edit3,
  Loader2,
  Save,
  Search,
  ShieldCheck,
} from "lucide-react";
import { api } from "../../api";
import type { ChapterListItem, ConsistencyCheckReportData } from "../../types";

interface StoryTimelinePanelProps {
  slug: string;
  summaries: ChapterListItem[];
  onSummaryUpdated: (updated: ChapterListItem) => void;
  onJumpToChapter: (num: number) => void;
}

function splitListText(text: string): string[] {
  return text
    .split(/[\n；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function StoryTimelinePanel({
  slug,
  summaries,
  onSummaryUpdated,
  onJumpToChapter,
}: StoryTimelinePanelProps) {
  const [query, setQuery] = useState("");
  const [reverseOrder, setReverseOrder] = useState(true);
  const [editingChapter, setEditingChapter] = useState<number | null>(null);
  const [draftSummary, setDraftSummary] = useState("");
  const [draftEvents, setDraftEvents] = useState("");
  const [draftThreads, setDraftThreads] = useState("");
  const [draftEndingState, setDraftEndingState] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [checkingNum, setCheckingNum] = useState<number | null>(null);
  const [reportsByChapter, setReportsByChapter] = useState<
    Record<number, ConsistencyCheckReportData>
  >({});

  const visibleList = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = summaries.filter((ch) => {
      if (!q) return true;
      return (
        String(ch.chapterNumber).includes(q) ||
        ch.title.toLowerCase().includes(q) ||
        ch.summary.toLowerCase().includes(q) ||
        (ch.endingState ?? "").toLowerCase().includes(q) ||
        (ch.keyEvents ?? []).some((e) => e.toLowerCase().includes(q)) ||
        (ch.unresolvedThreads ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
    const sorted = [...filtered].sort((a, b) =>
      reverseOrder ? b.chapterNumber - a.chapterNumber : a.chapterNumber - b.chapterNumber,
    );
    return sorted;
  }, [summaries, query, reverseOrder]);

  const startEdit = (ch: ChapterListItem) => {
    setEditingChapter(ch.chapterNumber);
    setDraftSummary(ch.summary);
    setDraftEvents((ch.keyEvents ?? []).join("\n"));
    setDraftThreads((ch.unresolvedThreads ?? []).join("\n"));
    setDraftEndingState(ch.endingState ?? "");
    setMsg(null);
  };

  const handleSave = async (ch: ChapterListItem) => {
    if (!draftSummary.trim()) return;
    setSaving(true);
    setMsg(null);
    try {
      const keyEvents = splitListText(draftEvents);
      const unresolvedThreads = splitListText(draftThreads);
      const res = await api.saveChapterSummary(slug, ch.chapterNumber, {
        title: ch.title,
        summary: draftSummary.trim(),
        keyEvents: keyEvents.length > 0 ? keyEvents : [`第 ${ch.chapterNumber} 章关键推进`],
        unresolvedThreads,
        endingState: draftEndingState.trim(),
      });
      onSummaryUpdated({ ...ch, ...res.summary });
      setEditingChapter(null);
      setMsg(`已保存第 ${ch.chapterNumber} 章《${ch.title}》的前情脉络，后续 AI 上下文与全文检索将即刻同步。`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleCheckConsistency = async (chapterNumber: number) => {
    setCheckingNum(chapterNumber);
    try {
      const res = await api.checkChapterConsistency(slug, chapterNumber);
      setReportsByChapter((prev) => ({ ...prev, [chapterNumber]: res.report }));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingNum(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-stone-200 bg-white p-4 text-xs text-stone-600">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-stone-900">
              分章前情脉络时间轴（Previously On · 共 {summaries.length} 章）
            </h3>
            <p className="mt-0.5 text-[11px] text-stone-500">
              AI 续写时优先读取此处沉淀的客观摘要与章末现场锚点，无需耗费巨量 Token 重读全文；若发现某章总结有偏差，可直接点击「编辑前情」修正，或运行「0-Token 账本冲突体检」。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜章号、剧情关键词或未解悬念…"
                className="w-52 rounded-xl border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-3 text-xs focus:border-stone-400 focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setReverseOrder((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              {reverseOrder ? "最新章在前" : "从第 1 章正序"}
            </button>
          </div>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
          {msg}
        </div>
      )}

      {visibleList.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-xs text-stone-400">
          暂无匹配的章节前情记录。
        </div>
      ) : (
        <div className="space-y-3">
          {visibleList.map((ch) => {
            const isEditing = editingChapter === ch.chapterNumber;
            const report = reportsByChapter[ch.chapterNumber];
            return (
              <div
                key={ch.chapterNumber}
                className="rounded-2xl border border-stone-200 bg-white p-4 text-xs shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-stone-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                      第 {ch.chapterNumber} 章
                    </span>
                    <span className="text-sm font-bold text-stone-900">《{ch.title}》</span>
                    <span className="text-[11px] text-stone-400">
                      第 {ch.volumeNumber} 卷 · {ch.wordCount} 字
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={checkingNum === ch.chapterNumber}
                      onClick={() => void handleCheckConsistency(ch.chapterNumber)}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                    >
                      {checkingNum === ch.chapterNumber ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3 w-3 text-emerald-600" />
                      )}
                      0-Token 冲突体检
                    </button>
                    <button
                      type="button"
                      onClick={() => (isEditing ? setEditingChapter(null) : startEdit(ch))}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                    >
                      <Edit3 className="h-3 w-3" />
                      {isEditing ? "取消编辑" : "编辑前情"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpToChapter(ch.chapterNumber)}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                    >
                      <BookOpen className="h-3 w-3" />
                      读/写正文
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="mt-3 space-y-3">
                    <label className="block">
                      <span className="font-semibold text-stone-700">客观剧情摘要（供 AI 阅读前情）</span>
                      <textarea
                        rows={3}
                        value={draftSummary}
                        onChange={(e) => setDraftSummary(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs leading-relaxed"
                      />
                    </label>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="font-semibold text-stone-700">关键事件（每行一条）</span>
                        <textarea
                          rows={3}
                          value={draftEvents}
                          onChange={(e) => setDraftEvents(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs"
                        />
                      </label>
                      <label className="block">
                        <span className="font-semibold text-stone-700">未解悬念 / 待接线索（每行一条）</span>
                        <textarea
                          rows={3}
                          value={draftThreads}
                          onChange={(e) => setDraftThreads(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2 text-xs"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="font-semibold text-stone-700">章末现场锚点（下章硬承接参考）</span>
                      <input
                        value={draftEndingState}
                        onChange={(e) => setDraftEndingState(e.target.value)}
                        placeholder="例如：陈砚守在三号冷库门外，门缝里透出微弱手电光。"
                        className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-1.5 text-xs"
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingChapter(null)}
                        className="rounded-lg border border-stone-200 px-3 py-1.5 text-xs text-stone-600"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={saving || !draftSummary.trim()}
                        onClick={() => void handleSave(ch)}
                        className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {saving ? "保存中…" : "保存前情摘要"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2.5 space-y-2">
                    <p className="leading-relaxed text-stone-700">{ch.summary}</p>
                    {ch.keyEvents && ch.keyEvents.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {ch.keyEvents.map((ev, i) => (
                          <span
                            key={i}
                            className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] text-stone-700"
                          >
                            • {ev}
                          </span>
                        ))}
                      </div>
                    )}
                    {ch.unresolvedThreads && ch.unresolvedThreads.length > 0 && (
                      <div className="text-[11px] text-amber-800">
                        <strong>待接线索：</strong>
                        {ch.unresolvedThreads.join("；")}
                      </div>
                    )}
                    {ch.endingState && (
                      <div className="rounded-lg bg-stone-50 px-2.5 py-1.5 text-[11px] text-stone-600">
                        <strong className="text-stone-800">章末现场：</strong>
                        {ch.endingState}
                      </div>
                    )}
                  </div>
                )}

                {report && (
                  <div
                    className={`mt-3 rounded-xl border p-3 ${
                      report.verdict === "CLEAN"
                        ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                        : report.verdict === "WARNING"
                          ? "border-amber-200 bg-amber-50/70 text-amber-950"
                          : "border-rose-200 bg-rose-50/70 text-rose-950"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        {report.verdict === "CLEAN" ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                        )}
                        0-Token 账本一致性体检：{report.verdict}（{report.score}/100）
                      </span>
                      <span className="text-[11px] font-normal opacity-80">
                        核对 {report.checkedStats.charactersChecked} 人物 ·{" "}
                        {report.checkedStats.activeItemsChecked} 活跃物 ·{" "}
                        {report.checkedStats.factionsChecked} 势力 ·{" "}
                        {report.checkedStats.numericResourcesChecked} 数值槽
                      </span>
                    </div>
                    {report.issues.length === 0 ? (
                      <p className="mt-1 text-[11px]">
                        未检出亡者诈尸、已归档道具误用、持有人错位、覆灭势力误动或数值算术冲突。
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {report.issues.map((iss, idx) => (
                          <li
                            key={idx}
                            className="rounded-lg bg-white/80 p-2 text-[11px] text-stone-800 ring-1 ring-stone-200/70"
                          >
                            <div className="font-semibold">
                              [{iss.severity === "error" ? "冲突" : "提醒"} · 第 {iss.paragraphIndex + 1} 段 ·{" "}
                              {iss.entityName}] {iss.detail}
                            </div>
                            <div className="mt-0.5 text-stone-500">原文摘录：{iss.snippet}</div>
                            <div className="mt-0.5 text-amber-800">建议：{iss.suggestion}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
