import { Save } from "lucide-react";
import { CoWriteAssistDock } from "./CoWriteAssistDock";
import type { ReaderPalette } from "./readerTheme";

export interface NewChapterComposerProps {
  slug: string;
  chapterNumber: number;
  title: string;
  body: string;
  writerIntent: string;
  busy: boolean;
  palette: ReaderPalette;
  onChangeTitle: (val: string) => void;
  onChangeBody: (updater: string | ((prev: string) => string)) => void;
  onChangeWriterIntent: (val: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

export function NewChapterComposer({
  slug,
  chapterNumber,
  title,
  body,
  writerIntent,
  busy,
  palette,
  onChangeTitle,
  onChangeBody,
  onChangeWriterIntent,
  onCancel,
  onSubmit,
}: NewChapterComposerProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
            作家共创写作台 · 新建第 {chapterNumber} 章
          </span>
        </div>
        <span className={`tabular-nums text-xs ${palette.muted}`}>
          当前约 {body.replace(/\s+/g, "").length} 字
        </span>
      </div>
      <input
        value={title}
        onChange={(e) => onChangeTitle(e.target.value)}
        placeholder="输入新章节标题，例如：夜探档案室"
        className={`w-full rounded-xl border px-4 py-2.5 text-lg font-bold ${palette.border} ${palette.card}`}
      />
      <textarea
        rows={18}
        value={body}
        onChange={(e) => onChangeBody(e.target.value)}
        placeholder="在这里直接撰写本章正文，或在下方使用「AI 带上下文续写」基于当前势力格局、人物物品与前情共同推进……"
        className={`reader-serif w-full rounded-xl border p-4 text-base leading-8 ${palette.border} ${palette.card}`}
      />
      <CoWriteAssistDock
        slug={slug}
        chapterNumber={chapterNumber}
        chapterTitle={title || `第${chapterNumber}章`}
        currentBody={body}
        writerIntent={writerIntent}
        onChangeWriterIntent={onChangeWriterIntent}
        onAppendContinuation={(text) =>
          onChangeBody((prev) =>
            prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text.trim(),
          )
        }
        palette={palette}
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className={`rounded-lg border px-4 py-2 text-sm ${palette.border}`}
        >
          取消
        </button>
        <button
          type="button"
          disabled={busy || !title.trim() || !body.trim()}
          onClick={onSubmit}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-50 ${palette.accentBtn}`}
        >
          <Save className="h-4 w-4" aria-hidden="true" />
          {busy ? "保存新章节中..." : `保存第 ${chapterNumber} 章`}
        </button>
      </div>
    </div>
  );
}
