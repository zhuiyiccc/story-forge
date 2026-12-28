import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../../api";
import type { ChapterListItem } from "../../types";
import { DeletedChaptersList, rangeLabel } from "../DeletedChaptersList";
import { ModalShell } from "../ui/ModalShell";
import { forgetChaptersFrom } from "../../utils/deletedChapters";

export interface DeleteChaptersModalProps {
  slug: string;
  chapters: ChapterListItem[];
  onClose: () => void;
  onChanged: (message: string) => void;
}

/** Only the end of the book can go: later chapters and the records build on the ones before them. */
export function DeleteChaptersModal({ slug, chapters, onClose, onChanged }: DeleteChaptersModalProps) {
  const last = chapters.at(-1)?.chapterNumber ?? 0;
  const [from, setFrom] = useState(last);
  const [snapshots, setSnapshots] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getDeletedChapters(slug)
      .then((res) => {
        setSnapshots(res.snapshotChapters);
        const nearest = chapters.filter((ch) => res.snapshotChapters.includes(ch.chapterNumber - 1)).at(-1);
        if (nearest) setFrom(nearest.chapterNumber);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    // The list only changes by closing this dialog
  }, [slug]);

  const choices = chapters.filter((ch) => snapshots?.includes(ch.chapterNumber - 1)).reverse();
  const doomed = chapters.filter((ch) => ch.chapterNumber >= from);
  const allowed = choices.some((ch) => ch.chapterNumber === from);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.rollback(slug, from - 1, last);
      await forgetChaptersFrom(slug, from);
      onChanged(`已删除${rangeLabel(from, last)}。想找回来，点目录里的「删除最后几章」恢复。`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <ModalShell open label="删除最后几章" onClose={() => !busy && onClose()}>
      <h3 className="text-base font-bold">删除最后几章</h3>
      <p className="mt-1 text-xs text-stone-500">只能从最后一章往前删，中间的章节不能单独删。</p>

      <label className="mt-4 block text-xs font-medium text-stone-700">
        从哪一章开始删
        <select
          value={from}
          disabled={busy || !snapshots}
          onChange={(e) => setFrom(Number(e.target.value))}
          className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
        >
          {choices.map((ch) => (
            <option key={ch.chapterNumber} value={ch.chapterNumber}>
              第 {ch.chapterNumber} 章《{ch.title}》{ch.chapterNumber < last ? "起，删到最后" : "（只删最后一章）"}
            </option>
          ))}
        </select>
      </label>
      {snapshots && choices[0]?.chapterNumber !== last && (
        <p className="mt-2 text-xs text-stone-500">
          {choices[0]
            ? `第 ${choices[0].chapterNumber}–${last} 章没有逐章存档（比如是一起导入的），要删只能一起删。`
            : "没有可以退回的存档，删不了。"}
        </p>
      )}

      {allowed && (
        <div className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-semibold">
            会删掉 {doomed.length} 章：
            {doomed.slice(0, 5).map((ch) => `第 ${ch.chapterNumber} 章《${ch.title}》`).join("、")}
            {doomed.length > 5 && "……"}
          </p>
          <p className="mt-1">
            人物、物品、伏笔和大纲会退回到{from > 1 ? `第 ${from - 1} 章写完时` : "刚建好书时"}，之后手动改过的档案也会退回。正在写的下一章会清掉。
          </p>
          <p className="mt-1">删除前会自动备份，写出新的第 {from} 章之前都能恢复。</p>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}

      <div className="mt-4">
        <DeletedChaptersList
          slug={slug}
          lastChapter={last}
          onRestored={(item) => {
            onChanged(`已恢复${rangeLabel(item.fromChapter, item.toChapter)}。`);
            onClose();
          }}
        />
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          disabled={busy || !allowed}
          onClick={() => void remove()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          {busy ? "删除中…" : `删除${rangeLabel(from, last)}`}
        </button>
      </div>
    </ModalShell>
  );
}
