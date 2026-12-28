import { useCallback, useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { api } from "../api";
import type { DeletedChapters } from "../types";

export const rangeLabel = (from: number, to: number) =>
  from === to ? `第 ${from} 章` : `第 ${from}–${to} 章`;

export interface DeletedChaptersListProps {
  slug: string;
  /** 0 when the book is empty */
  lastChapter: number;
  onRestored: (restored: DeletedChapters) => void;
}

export function DeletedChaptersList({ slug, lastChapter, onRestored }: DeletedChaptersListProps) {
  const [items, setItems] = useState<DeletedChapters[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems((await api.getDeletedChapters(slug)).items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [slug]);

  useEffect(() => void load(), [load, lastChapter]);

  const restore = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      onRestored((await api.restoreDeletedChapters(slug, id)).restored);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (items.length === 0 && !error) return null;
  return (
    <section aria-label="可以恢复的章节" className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-left text-xs">
      <h4 className="font-semibold text-stone-900">可以恢复的章节</h4>
      <p className="mt-0.5 text-stone-500">
        保留最近 5 次。恢复后，人物、物品等档案也回到删除前，删除后对档案的修改和正在写的下一章会丢掉。
      </p>
      <ul className="mt-2 space-y-1.5">
        {items.map((item) => {
          const blocked =
            lastChapter >= item.fromChapter
              ? `已有新的第 ${item.fromChapter} 章`
              : lastChapter < item.fromChapter - 1
                ? `先恢复第 ${lastChapter + 1} 章`
                : null;
          return (
            <li key={item.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-stone-700" title={item.titles.join("、")}>
                {rangeLabel(item.fromChapter, item.toChapter)}《{item.titles[0]}》{item.titles.length > 1 && "等"}
                <span className="ml-1.5 text-stone-500">{new Date(item.deletedAt).toLocaleString("zh-CN")} 删除</span>
              </span>
              {blocked ? (
                <span className="shrink-0 text-stone-500">{blocked}</span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void restore(item.id)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  恢复
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-rose-700">{error}</p>}
    </section>
  );
}
