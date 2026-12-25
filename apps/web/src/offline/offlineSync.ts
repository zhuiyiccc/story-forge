import { api } from "../api";
import type { NovelListItem } from "../types";
import {
  clearPendingReadingProgress,
  getOfflineBook,
  listPendingReadingProgress,
  saveOfflineChaptersBatch,
  type OfflineBookBadgeInfo,
} from "./offlineStore";

export interface OfflineCacheProgress {
  done: number;
  total: number;
}

export interface MissingChapterRange {
  start: number;
  end: number;
}

/**
 * Merges sorted missing chapter numbers into contiguous/near-contiguous intervals
 * (bridging tiny gaps <= maxBridgeGap) so sparse gap refills never re-download
 * hundreds of already-cached chapters in between.
 */
export function mergeMissingChapterRanges(
  sortedMissingNums: readonly number[],
  maxBridgeGap = 10,
): MissingChapterRange[] {
  if (sortedMissingNums.length === 0) return [];
  const ranges: MissingChapterRange[] = [];
  let start = sortedMissingNums[0]!;
  let end = start;
  for (let i = 1; i < sortedMissingNums.length; i++) {
    const num = sortedMissingNums[i]!;
    if (num - end <= maxBridgeGap + 1) {
      end = num;
    } else {
      ranges.push({ start, end });
      start = num;
      end = num;
    }
  }
  ranges.push({ start, end });
  return ranges;
}

/**
 * Downloads all (or missing/new) chapters of a novel in fast batches into IndexedDB
 * so the PWA can open the book, read chapters, and track progress completely offline.
 */
export async function cacheNovelOffline(
  slug: string,
  options?: {
    listItem?: NovelListItem;
    forceFull?: boolean;
    onProgress?: (progress: OfflineCacheProgress) => void;
  },
): Promise<OfflineBookBadgeInfo> {
  const [overview, existing] = await Promise.all([
    api.getNovel(slug),
    options?.forceFull ? Promise.resolve(null) : getOfflineBook(slug),
  ]);

  const totalChapters = overview.chapters.length;
  const existingSet = new Set<number>(existing?.cachedChapterNumbers ?? []);

  // Determine missing chapters and group into bounded ranges
  const missingNums = overview.chapters
    .map((c) => c.chapterNumber)
    .filter((num) => options?.forceFull || !existingSet.has(num))
    .sort((a, b) => a - b);

  if (missingNums.length === 0) {
    const saved = await saveOfflineChaptersBatch(slug, overview, [], options?.listItem);
    options?.onProgress?.({ done: totalChapters, total: totalChapters });
    return {
      slug,
      cachedChapters: saved?.cachedChapterNumbers.length ?? existingSet.size,
      totalChapters,
      cachedAt: saved?.cachedAt ?? new Date().toISOString(),
      cachedChapterNumbers: saved?.cachedChapterNumbers ?? Array.from(existingSet),
    };
  }

  let downloadedCount = totalChapters - missingNums.length;
  options?.onProgress?.({ done: downloadedCount, total: totalChapters });

  const ranges = mergeMissingChapterRanges(missingNums, 10);
  let lastSaved = existing;

  for (const range of ranges) {
    let nextFrom: number | null = range.start;
    while (nextFrom !== null && nextFrom <= range.end) {
      const bundle = await api.getOfflineBundle(slug, {
        from: nextFrom,
        to: range.end,
        limit: 80,
      });
      if (bundle.chapters.length > 0) {
        lastSaved = await saveOfflineChaptersBatch(
          slug,
          overview,
          bundle.chapters,
          options?.listItem,
        );
        downloadedCount = Math.min(
          totalChapters,
          lastSaved?.cachedChapterNumbers.length ?? downloadedCount + bundle.chapters.length,
        );
        options?.onProgress?.({ done: downloadedCount, total: totalChapters });
      }
      if (!bundle.hasMore || !bundle.nextFromChapter || bundle.nextFromChapter <= nextFrom) {
        break;
      }
      nextFrom = bundle.nextFromChapter;
    }
  }

  const finalBook = lastSaved ?? (await getOfflineBook(slug));
  return {
    slug,
    cachedChapters: finalBook?.cachedChapterNumbers.length ?? downloadedCount,
    totalChapters,
    cachedAt: finalBook?.cachedAt ?? new Date().toISOString(),
    cachedChapterNumbers: finalBook?.cachedChapterNumbers ?? [],
  };
}

/**
 * Flushes any offline-recorded reading progress back to the desktop/server host
 * whenever network connectivity returns.
 */
export async function flushPendingReadingProgress(): Promise<number> {
  const pending = await listPendingReadingProgress();
  if (pending.length === 0) return 0;
  let synced = 0;
  for (const item of pending) {
    try {
      await api.saveReadingProgress(item.slug, {
        chapterNumber: item.progress.chapterNumber,
        chapterTitle: item.progress.chapterTitle,
        scrollPercent: item.progress.scrollPercent,
        paragraphIndex: item.progress.paragraphIndex,
        audioParagraphIndex: item.progress.audioParagraphIndex,
        maxChapterRead: item.progress.maxChapterRead,
      });
      await clearPendingReadingProgress(item.slug);
      synced += 1;
    } catch {
      // keep queued for next retry
    }
  }
  return synced;
}
