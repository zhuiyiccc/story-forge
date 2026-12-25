import { useState } from "react";
import { Check, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { api } from "../../api";
import type { ContinueWritingMode, ContinueWritingResponse } from "../../types";
import type { ReaderPalette } from "./readerTheme";

interface CoWriteAssistDockProps {
  slug: string;
  chapterNumber: number;
  chapterTitle: string;
  currentBody: string;
  writerIntent: string;
  onChangeWriterIntent: (val: string) => void;
  onAppendContinuation: (text: string) => void;
  palette: ReaderPalette;
}

const MODE_OPTIONS: Array<{ id: ContinueWritingMode; label: string; hint: string }> = [
  { id: "paragraph", label: "续写下一段", hint: "约 250–550 字" },
  { id: "scene", label: "续写下一小节", hint: "约 700–1300 字" },
  { id: "finish_chapter", label: "续写至本章收尾", hint: "约 1200–2400 字" },
];

export function CoWriteAssistDock({
  slug,
  chapterNumber,
  chapterTitle,
  currentBody,
  writerIntent,
  onChangeWriterIntent,
  onAppendContinuation,
  palette,
}: CoWriteAssistDockProps) {
  const [mode, setMode] = useState<ContinueWritingMode>("paragraph");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ContinueWritingResponse | null>(null);

  const handleGenerate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.continueChapter(slug, chapterNumber, {
        title: chapterTitle,
        currentBody,
        mode,
        writerIntent: writerIntent.trim() || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`space-y-3 rounded-2xl border p-4 text-xs ${palette.border} ${palette.card}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold">
          <Sparkles className="h-4 w-4 text-amber-600" />
          <span>AI 带上下文续写（自动注入势力、人物物品、硬事实与你的上下文置顶）</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {MODE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={busy}
              onClick={() => setMode(opt.id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                mode === opt.id
                  ? palette.accentPillActive
                  : `border ${palette.border} ${palette.muted} ${palette.hover}`
              }`}
              title={opt.hint}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={writerIntent}
          onChange={(e) => onChangeWriterIntent(e.target.value)}
          placeholder="告诉 AI 接下来怎么推剧情（例如：让陈砚亮出箱单副本反制邵家栋；留空则顺着上文自然推进）"
          className={`min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGenerate()}
          className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${palette.primaryBtn}`}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
          )}
          {busy ? "AI 结合前文续写中…" : "AI 带上下文续写"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 px-3 py-2 text-rose-700 ring-1 ring-rose-300/60 dark:text-rose-300">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-2.5 rounded-xl border border-amber-400/60 bg-amber-500/8 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
            <span className="font-semibold tabular-nums">
              续写建议（+{result.wordCount} 字）· 已注入 {result.usedExistingSummary.factionsCount} 势力 /{" "}
              {result.usedExistingSummary.charactersCount} 人物 / {result.usedExistingSummary.factsCount} 硬事实 /{" "}
              {result.usedExistingSummary.summariesCount} 章前情（~{result.contextTokensEstimate.toLocaleString()} tok）
            </span>
          </div>
          <div
            className={`reader-serif max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 text-sm leading-7 ${palette.border} ${palette.bg}`}
          >
            {result.continuation}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setResult(null)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] ${palette.border}`}
            >
              <X className="h-3 w-3" aria-hidden="true" />
              丢弃
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGenerate()}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] ${palette.border}`}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              换一版
            </button>
            <button
              type="button"
              onClick={() => {
                onAppendContinuation(result.continuation);
                setResult(null);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[11px] font-semibold transition ${palette.accentBtn}`}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              追加到正文末尾
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
