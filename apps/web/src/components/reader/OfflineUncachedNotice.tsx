import { WifiOff } from "lucide-react";
import type { ReaderPalette } from "./readerTheme";

export interface OfflineUncachedNoticeProps {
  selectedChapter: number;
  cachedChapterNumbers: number[];
  palette: ReaderPalette;
  onSelectCachedChapter: (chapterNumber: number) => void;
}

export function OfflineUncachedNotice({
  selectedChapter,
  cachedChapterNumbers,
  palette,
  onSelectCachedChapter,
}: OfflineUncachedNoticeProps) {
  return (
    <div className={`my-10 rounded-2xl border p-8 text-center ${palette.border} ${palette.card}`}>
      <WifiOff className="mx-auto mb-3 h-8 w-8 text-amber-500" />
      <p className="text-sm font-semibold">第 {selectedChapter} 章尚未离线缓存</p>
      <p className={`mt-1.5 text-xs ${palette.muted}`}>
        {cachedChapterNumbers.length > 0
          ? `当前设备已离线缓存 ${cachedChapterNumbers.length} 章，可先阅读已缓存章节，待重连电脑局域网后补齐新章。`
          : "当前处于离线状态且本章未缓存，请在连回电脑局域网后点击「缓存离线」。"}
      </p>
      {cachedChapterNumbers.length > 0 && (
        <div className="mt-4 flex flex-wrap justify-center gap-1.5">
          {cachedChapterNumbers.slice(0, 8).map((num) => (
            <button
              key={num}
              type="button"
              onClick={() => onSelectCachedChapter(num)}
              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
            >
              第 {num} 章
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
