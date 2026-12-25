import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { IdeDiagnosticItem } from "../../types";
import type { ReaderPalette } from "./readerTheme";

interface IdeDiagnosticsBarProps {
  chapterNumber: number;
  open: boolean;
  loading: boolean;
  lintScore: number | null;
  consistencyScore: number | null;
  items: IdeDiagnosticItem[];
  palette: ReaderPalette;
  onToggleOpen: () => void;
  onRefresh: () => void;
  onJumpToParagraph?: (paragraphIndex: number) => void;
  onAskAiFix?: (item: IdeDiagnosticItem) => void;
}

export function IdeDiagnosticsBar({
  chapterNumber,
  open,
  loading,
  lintScore,
  consistencyScore,
  items,
  palette,
  onToggleOpen,
  onRefresh,
  onJumpToParagraph,
  onAskAiFix,
}: IdeDiagnosticsBarProps) {
  const errorCount = items.filter((i) => i.severity === "error").length;
  const warnCount = items.filter((i) => i.severity === "warn").length;

  return (
    <div
      data-testid="ide-diagnostics-bar"
      className={`border-t ${palette.border} ${palette.card}`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
        <button
          type="button"
          onClick={onToggleOpen}
          className="flex items-center gap-2 font-medium hover:opacity-85"
        >
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          <span className="font-semibold">问题诊断（0-Token）</span>
          {errorCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-3 w-3" />
              {errorCount} 冲突
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              0 冲突
            </span>
          )}
          {warnCount > 0 && (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-300">
              {warnCount} 警告
            </span>
          )}
          {lintScore !== null && (
            <span className={`hidden tabular-nums text-[11px] sm:inline ${palette.muted}`}>
              文风 {lintScore} · 一致性 {consistencyScore ?? 100}
            </span>
          )}
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:bg-stone-500/10 disabled:opacity-50 ${palette.border}`}
          title={`对第 ${chapterNumber} 章运行 0-Token 文风与设定一致性诊断`}
        >
          {loading ? (
            <Loader2 className="h-3 w-3 animate-spin text-amber-600" />
          ) : (
            <RefreshCw className="h-3 w-3" />
          )}
          体检
        </button>
      </div>

      {open && (
        <div className={`max-h-52 overflow-y-auto border-t px-3 py-2 ${palette.border}`}>
          {items.length === 0 ? (
            <p className={`py-2 text-xs ${palette.muted}`}>
              第 {chapterNumber} 章当前未检测到文风或设定一致性冲突。
            </p>
          ) : (
            <div className="space-y-1.5">
              {items.map((item) => (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                    item.severity === "error"
                      ? "border-rose-300/80 bg-rose-500/5"
                      : "border-amber-300/80 bg-amber-500/5"
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          item.source === "consistency"
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        }`}
                      >
                        {item.source === "consistency" ? "设定冲突" : "文风 Linter"}
                      </span>
                      {item.paragraphIndex !== undefined && (
                        <button
                          type="button"
                          onClick={() => onJumpToParagraph?.(item.paragraphIndex!)}
                          className="rounded bg-stone-500/10 px-1.5 py-0.5 font-mono text-[10px] hover:bg-amber-500/20"
                        >
                          P{item.paragraphIndex + 1}
                        </button>
                      )}
                      <span className="font-medium">{item.detail}</span>
                    </div>
                    {item.snippet && (
                      <p className={`truncate text-[11px] ${palette.muted}`}>
                        「{item.snippet}」
                      </p>
                    )}
                    {item.suggestion && (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300">建议：{item.suggestion}</p>
                    )}
                  </div>
                  {onAskAiFix && (
                    <button
                      type="button"
                      onClick={() => onAskAiFix(item)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${palette.primaryBtn}`}
                    >
                      <Sparkles className="h-3 w-3 text-amber-500" aria-hidden="true" />
                      AI 修复
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
