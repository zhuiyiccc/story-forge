import type { RefObject } from "react";
import { Loader2, Sparkles, X } from "lucide-react";
import type { InlineRewriteAction } from "../../../types";
import { isImeComposing } from "../../../utils/keyboard";
import type { ReaderPalette } from "../readerTheme";

const CMDK_PRESETS: Array<{ action: InlineRewriteAction; label: string }> = [
  { action: "expand", label: "扩写细节" },
  { action: "tighten", label: "压精去水" },
  { action: "dialogue", label: "打磨对白" },
  { action: "sensory", label: "增强画面" },
];

export interface CmdKCommandBarProps {
  chapterTitle?: string;
  selectedLength: number;
  instruction: string;
  busy: boolean;
  error: string | null;
  palette: ReaderPalette;
  inputRef: RefObject<HTMLInputElement | null>;
  onChangeInstruction: (val: string) => void;
  onRunRewrite: (action: InlineRewriteAction, customInstruction?: string) => void;
  onClose: () => void;
}

export function CmdKCommandBar({
  chapterTitle,
  selectedLength,
  instruction,
  busy,
  error,
  palette,
  inputRef,
  onChangeInstruction,
  onRunRewrite,
  onClose,
}: CmdKCommandBarProps) {
  return (
    <div
      data-testid="cm-cmdk-bar"
      className={`border-b border-amber-400/80 bg-amber-500/[0.06] px-3 py-2.5 text-xs ${palette.text}`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="truncate">
            ⌘K 行内改写{chapterTitle ? ` · ${chapterTitle}` : ""}（已选 {selectedLength} 字）
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭行内改写条"
          className="rounded p-0.5 opacity-70 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mb-2 flex flex-wrap gap-1.5">
        {CMDK_PRESETS.map((preset) => (
          <button
            key={preset.action}
            type="button"
            disabled={busy}
            onClick={() => onRunRewrite(preset.action)}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:border-amber-500 hover:bg-amber-500/15 disabled:opacity-50 ${palette.border} ${palette.card}`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="flex gap-1.5">
        <input
          ref={inputRef}
          value={instruction}
          disabled={busy}
          onChange={(e) => onChangeInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter" && instruction.trim()) {
              e.preventDefault();
              onRunRewrite("custom", instruction);
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          placeholder="输入自定义行内改写指令（例如：把这段压紧为两句，加强压迫感），按 Enter 生成行内 Diff…"
          className={`min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
        />
        <button
          type="button"
          disabled={busy || !instruction.trim()}
          onClick={() => onRunRewrite("custom", instruction)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-45"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
          )}
          生成 Diff
        </button>
      </div>

      {error && <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}
