import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Wand2,
  X,
} from "lucide-react";
import type { ChapterDetail, ConsistencyCheckReportData } from "../../types";
import type { ReaderPalette } from "./readerTheme";

export interface ChapterStatusBannersProps {
  palette: ReaderPalette;
  highlightQuery: string;
  highlightMatchParagraphs: number;
  onClearHighlight: () => void;
  consistencyReport: ConsistencyCheckReportData | null;
  onDismissConsistencyReport: () => void;
  saveMessage: string | null;
  justManualSaved: boolean;
  resyncing: boolean;
  onResyncState: () => void;
  showReviseBox: boolean;
  detail: ChapterDetail | null;
  reviseMode: "polish" | "rewrite";
  reviseNote: string;
  revising: boolean;
  onChangeReviseMode: (mode: "polish" | "rewrite") => void;
  onChangeReviseNote: (note: string) => void;
  onCloseReviseBox: () => void;
  onSubmitDirectorRevise: (e: React.FormEvent) => void;
}

export function ChapterStatusBanners({
  palette,
  highlightQuery,
  highlightMatchParagraphs,
  onClearHighlight,
  consistencyReport,
  onDismissConsistencyReport,
  saveMessage,
  justManualSaved,
  resyncing,
  onResyncState,
  showReviseBox,
  detail,
  reviseMode,
  reviseNote,
  revising,
  onChangeReviseMode,
  onChangeReviseNote,
  onCloseReviseBox,
  onSubmitDirectorRevise,
}: ChapterStatusBannersProps) {
  return (
    <>
      {highlightQuery.trim() && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/60 bg-amber-500/12 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
          <span className="tabular-nums">
            正在高亮检索词「<strong>{highlightQuery}</strong>」· 本章共 {highlightMatchParagraphs} 段命中
          </span>
          <button
            type="button"
            onClick={onClearHighlight}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${palette.border} ${palette.card} ${palette.text} ${palette.hover}`}
          >
            <X className="h-3 w-3" aria-hidden="true" />
            清除高亮
          </button>
        </div>
      )}

      {consistencyReport && (
        <div
          data-testid="consistency-report-banner"
          className={`mb-4 rounded-2xl border p-4 text-xs ${
            consistencyReport.verdict === "CLEAN"
              ? "border-emerald-400/50 bg-emerald-500/10 text-emerald-950 dark:text-emerald-200"
              : consistencyReport.verdict === "WARNING"
                ? "border-amber-400/60 bg-amber-500/10 text-amber-950 dark:text-amber-200"
                : "border-rose-400/60 bg-rose-500/10 text-rose-950 dark:text-rose-200"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold tabular-nums">
              {consistencyReport.verdict === "CLEAN" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              )}
              0-Token 一致性体检：{consistencyReport.verdict}（{consistencyReport.score}/100）
            </span>
            <div className="flex items-center gap-2">
              <span className="tabular-nums text-[11px] opacity-80">
                核对 {consistencyReport.checkedStats.charactersChecked} 人物 ·{" "}
                {consistencyReport.checkedStats.activeItemsChecked} 活跃物 ·{" "}
                {consistencyReport.checkedStats.factionsChecked} 势力 ·{" "}
                {consistencyReport.checkedStats.numericResourcesChecked} 数值槽
              </span>
              <button
                type="button"
                onClick={onDismissConsistencyReport}
                className="rounded p-0.5 opacity-70 hover:opacity-100"
                aria-label="关闭冲突体检结果"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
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
                  className={`rounded-xl border p-2.5 text-[11px] ${palette.border} ${palette.card} ${palette.text}`}
                >
                  <div className="font-semibold">
                    [{iss.severity === "error" ? "冲突" : "提醒"} · 第 {iss.paragraphIndex + 1} 段 ·{" "}
                    {iss.entityName}] {iss.detail}
                  </div>
                  <div className={`mt-0.5 ${palette.muted}`}>摘录：{iss.snippet}</div>
                  <div className="mt-0.5 text-amber-800 dark:text-amber-300">建议：{iss.suggestion}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {saveMessage && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          <span>{saveMessage}</span>
          {justManualSaved && (
            <button
              type="button"
              disabled={resyncing}
              onClick={onResyncState}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 dark:bg-emerald-500 dark:text-stone-950 dark:hover:bg-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${resyncing ? "animate-spin" : ""}`} aria-hidden="true" />
              同步记忆档案 (Archivist)
            </button>
          )}
        </div>
      )}

      {showReviseBox && detail && (
        <form
          onSubmit={onSubmitDirectorRevise}
          className={`mb-5 space-y-2.5 rounded-2xl border p-4 text-xs ${palette.border} ${palette.card}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">导演批注返工 · 第 {detail.chapterNumber} 章</span>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1">
                <input
                  type="radio"
                  checked={reviseMode === "polish"}
                  onChange={() => onChangeReviseMode("polish")}
                />
                定点精修（保原结构，快）
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="radio"
                  checked={reviseMode === "rewrite"}
                  onChange={() => onChangeReviseMode("rewrite")}
                />
                带意见重写（含 Critic 复审）
              </label>
            </div>
          </div>
          <textarea
            rows={3}
            value={reviseNote}
            onChange={(e) => onChangeReviseNote(e.target.value)}
            placeholder="输入具体修改意见，例如：把结尾改成温雨棠当面反问；加强邵家栋的礼貌威胁腔调，去掉最后一段折纸动作..."
            className={`w-full rounded-xl border p-2.5 text-xs ${palette.border} ${palette.bg}`}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCloseReviseBox}
              className={`rounded-lg border px-3 py-1.5 ${palette.border}`}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={revising || !reviseNote.trim()}
              className={`inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 font-semibold transition disabled:opacity-50 ${palette.accentBtn}`}
            >
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              {revising ? "提交中..." : "执行导演返工"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
