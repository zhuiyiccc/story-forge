import { Megaphone, Plus, Trash2 } from "lucide-react";
import type { DirectorNoteItem } from "../../types";

export interface DirectorNotesPanelProps {
  notes: DirectorNoteItem[];
  noteScope: "chapter" | "volume" | "global";
  noteContent: string;
  nextChapterNum: number;
  currentVolNum: number;
  busy: boolean;
  /** The pick workflow has its own stages, so the notes reach different places */
  picking?: boolean;
  onChangeScope: (scope: "chapter" | "volume" | "global") => void;
  onChangeContent: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onDelete: (id: string) => void;
}

export function DirectorNotesPanel({
  notes,
  noteScope,
  noteContent,
  nextChapterNum,
  currentVolNum,
  busy,
  picking,
  onChangeScope,
  onChangeContent,
  onSubmit,
  onDelete,
}: DirectorNotesPanelProps) {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between gap-2 border-b border-stone-100 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900">
            <Megaphone className="h-4 w-4 text-amber-600" />
            {picking ? "对后面章节的要求" : "导演指令台（贯穿注入 Outliner → Writer → Critic → LineEditor）"}
          </h3>
          <p className="mt-0.5 text-xs text-stone-500">
            {picking && "想走向和写稿时都会照办。"}
            单章指令仅对第 {nextChapterNum} 章生效并在提交后自动归档；分卷/全局指令持续生效。
          </p>
        </div>
        <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-600">
          生效中 {notes.filter((n) => n.status === "active").length} 条
        </span>
      </div>

      <form onSubmit={onSubmit} className="mt-3 flex flex-wrap gap-2">
        <select
          value={noteScope}
          onChange={(e) => onChangeScope(e.target.value as "chapter" | "volume" | "global")}
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs font-medium text-stone-700"
        >
          <option value="chapter">单章（第 {nextChapterNum} 章）</option>
          <option value="volume">分卷（第 {currentVolNum} 卷）</option>
          <option value="global">全局（全书长期）</option>
        </select>
        <input
          value={noteContent}
          onChange={(e) => onChangeContent(e.target.value)}
          placeholder="例如：本章放慢节奏，写一场雨夜面馆的暗流拉扯，结尾让反派主动出招反杀..."
          className="min-w-[240px] flex-1 rounded-lg border border-stone-300 px-3 py-2 text-xs focus:border-stone-900 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !noteContent.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          添加指令
        </button>
      </form>

      {notes.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {notes.map((n) => {
            const scopeBadge =
              n.scope === "global"
                ? "全局"
                : n.scope === "volume"
                  ? `第${n.targetVolume ?? currentVolNum}卷`
                  : `第${n.targetChapter ?? nextChapterNum}章`;
            return (
              <div
                key={n.id}
                className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  n.status === "active"
                    ? "border-amber-200 bg-amber-50/50 text-stone-800"
                    : "border-stone-100 bg-stone-50 text-stone-400"
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-stone-700 ring-1 ring-stone-200">
                    {scopeBadge}
                  </span>
                  {n.status !== "active" && (
                    <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] text-stone-600">
                      已执行
                    </span>
                  )}
                  <span>{n.content}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onDelete(n.id)}
                  className="shrink-0 rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                  title="删除指令"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
