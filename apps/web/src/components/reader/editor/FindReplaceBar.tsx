import type { RefObject } from "react";
import { ChevronDown, ChevronUp, Replace, Search, X } from "lucide-react";
import { isImeComposing } from "../../../utils/keyboard";
import type { ReaderPalette } from "../readerTheme";

export interface FindReplaceBarProps {
  query: string;
  replaceText: string;
  caseSensitive: boolean;
  showReplace: boolean;
  matchCount: number;
  activeMatchIndex: number;
  palette: ReaderPalette;
  findInputRef: RefObject<HTMLInputElement | null>;
  onChangeQuery: (val: string) => void;
  onChangeReplaceText: (val: string) => void;
  onToggleCaseSensitive: () => void;
  onToggleShowReplace: () => void;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  onReplaceOne: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export function FindReplaceBar({
  query,
  replaceText,
  caseSensitive,
  showReplace,
  matchCount,
  activeMatchIndex,
  palette,
  findInputRef,
  onChangeQuery,
  onChangeReplaceText,
  onToggleCaseSensitive,
  onToggleShowReplace,
  onPrevMatch,
  onNextMatch,
  onReplaceOne,
  onReplaceAll,
  onClose,
}: FindReplaceBarProps) {
  const statusText = !query
    ? "输入关键词"
    : matchCount === 0
      ? "0 结果"
      : `${activeMatchIndex + 1} / ${matchCount}`;

  return (
    <div
      data-testid="cm-find-replace-bar"
      className={`space-y-1.5 border-b px-3 py-2 text-xs ${palette.border} ${palette.bg} ${palette.text}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Search className="h-3.5 w-3.5 shrink-0 text-amber-600" />
        <input
          ref={findInputRef}
          data-testid="cm-find-input"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (e.shiftKey) onPrevMatch();
              else onNextMatch();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="章内查找（Enter 下一处 / Shift+Enter 上一处）"
          className={`min-w-[160px] flex-1 rounded-lg border px-2.5 py-1 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.card} ${palette.text}`}
        />

        <span
          data-testid="cm-find-count"
          className={`min-w-[54px] text-center font-mono tabular-nums text-[11px] ${palette.muted}`}
        >
          {statusText}
        </span>

        <button
          type="button"
          onClick={onToggleCaseSensitive}
          title="区分大小写"
          className={`rounded-md border px-1.5 py-1 font-mono text-[11px] font-semibold transition ${
            caseSensitive
              ? "border-amber-500 bg-amber-500/20 text-amber-800 dark:text-amber-300"
              : `${palette.border} ${palette.muted} hover:bg-stone-500/10`
          }`}
        >
          Aa
        </button>

        <button
          type="button"
          disabled={matchCount === 0}
          onClick={onPrevMatch}
          aria-label="上一处匹配"
          title="上一处 (Shift+Enter)"
          className={`rounded-md border p-1 hover:bg-stone-500/10 disabled:opacity-40 ${palette.border}`}
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={matchCount === 0}
          onClick={onNextMatch}
          aria-label="下一处匹配"
          title="下一处 (Enter)"
          className={`rounded-md border p-1 hover:bg-stone-500/10 disabled:opacity-40 ${palette.border}`}
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleShowReplace}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
            showReplace
              ? "border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300"
              : `${palette.border} hover:bg-stone-500/10`
          }`}
          title="展开/收起替换栏 (⌘⌥F / Ctrl+H)"
        >
          <Replace className="h-3 w-3" />
          替换
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label="关闭查找替换栏"
          className={`rounded-md p-1 hover:bg-stone-500/10 ${palette.muted}`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {showReplace && (
        <div className="flex flex-wrap items-center gap-1.5 pl-5">
          <input
            data-testid="cm-replace-input"
            value={replaceText}
            onChange={(e) => onChangeReplaceText(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onReplaceOne();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="替换为…（支持 ⌘Z 撤销）"
            className={`min-w-[160px] flex-1 rounded-lg border px-2.5 py-1 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.card} ${palette.text}`}
          />
          <button
            type="button"
            disabled={matchCount === 0}
            onClick={onReplaceOne}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-stone-500/10 disabled:opacity-40 ${palette.border}`}
          >
            替换当前
          </button>
          <button
            type="button"
            disabled={matchCount === 0}
            onClick={onReplaceAll}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${palette.accentBtn}`}
          >
            全部替换 ({matchCount})
          </button>
        </div>
      )}
    </div>
  );
}
