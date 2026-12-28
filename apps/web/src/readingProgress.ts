import type { ReadingProgress } from "./types";

const STORAGE_KEY_PREFIX = "sf_read_progress:";
const LAST_BOOK_KEY = "sf_last_read_slug";

export function loadLocalReadingProgress(slug: string): ReadingProgress | null {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${slug}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReadingProgress>;
    if (
      typeof parsed.chapterNumber !== "number" ||
      !Number.isInteger(parsed.chapterNumber) ||
      parsed.chapterNumber < 1
    ) {
      return null;
    }
    return {
      chapterNumber: parsed.chapterNumber,
      ...(typeof parsed.chapterTitle === "string" && parsed.chapterTitle
        ? { chapterTitle: parsed.chapterTitle }
        : {}),
      scrollPercent:
        typeof parsed.scrollPercent === "number" && Number.isFinite(parsed.scrollPercent)
          ? Math.max(0, Math.min(100, Math.round(parsed.scrollPercent)))
          : 0,
      paragraphIndex:
        typeof parsed.paragraphIndex === "number" && Number.isFinite(parsed.paragraphIndex)
          ? Math.max(0, Math.floor(parsed.paragraphIndex))
          : 0,
      ...(typeof parsed.audioParagraphIndex === "number" &&
      Number.isFinite(parsed.audioParagraphIndex)
        ? { audioParagraphIndex: Math.max(0, Math.floor(parsed.audioParagraphIndex)) }
        : {}),
      maxChapterRead: Math.max(
        typeof parsed.maxChapterRead === "number" && Number.isFinite(parsed.maxChapterRead)
          ? Math.floor(parsed.maxChapterRead)
          : 0,
        parsed.chapterNumber,
      ),
      updatedAt:
        typeof parsed.updatedAt === "string" && parsed.updatedAt
          ? parsed.updatedAt
          : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveLocalReadingProgress(
  slug: string,
  progress: Omit<ReadingProgress, "maxChapterRead" | "updatedAt"> & {
    maxChapterRead?: number;
    updatedAt?: string;
  },
): ReadingProgress {
  const prev = loadLocalReadingProgress(slug);
  const next: ReadingProgress = {
    chapterNumber: progress.chapterNumber,
    ...(progress.chapterTitle?.trim() ? { chapterTitle: progress.chapterTitle.trim() } : {}),
    scrollPercent: Math.max(0, Math.min(100, Math.round(progress.scrollPercent))),
    paragraphIndex: Math.max(0, Math.floor(progress.paragraphIndex)),
    ...(progress.audioParagraphIndex !== undefined
      ? { audioParagraphIndex: Math.max(0, Math.floor(progress.audioParagraphIndex)) }
      : prev && prev.chapterNumber === progress.chapterNumber && prev.audioParagraphIndex !== undefined
        ? { audioParagraphIndex: prev.audioParagraphIndex }
        : {}),
    maxChapterRead: Math.max(
      prev?.maxChapterRead ?? 0,
      progress.maxChapterRead ?? 0,
      progress.chapterNumber,
    ),
    updatedAt: progress.updatedAt ?? new Date().toISOString(),
  };
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${slug}`, JSON.stringify(next));
    localStorage.setItem(LAST_BOOK_KEY, slug);
  } catch {
    // Ignore private browsing / quota errors
  }
  return next;
}

/** After chapters are deleted, progress must not point past the last one left. */
export function clampLocalReadingProgress(slug: string, lastChapter: number): void {
  const saved = loadLocalReadingProgress(slug);
  if (!saved || Math.max(saved.chapterNumber, saved.maxChapterRead) <= lastChapter) return;
  try {
    // saveLocalReadingProgress keeps the highest chapter read, so start from nothing.
    localStorage.removeItem(`${STORAGE_KEY_PREFIX}${slug}`);
  } catch {
    return;
  }
  if (lastChapter < 1) return;
  saveLocalReadingProgress(slug, {
    ...(saved.chapterNumber <= lastChapter
      ? saved
      : { chapterNumber: lastChapter, scrollPercent: 0, paragraphIndex: 0, updatedAt: saved.updatedAt }),
    maxChapterRead: Math.min(saved.maxChapterRead, lastChapter),
  });
}

export function loadLastReadSlug(): string | null {
  try {
    return localStorage.getItem(LAST_BOOK_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Pick the most recent progress between server-persisted progress (synced across devices)
 * and browser localStorage cache, preserving the highest `maxChapterRead`.
 */
export function resolveLatestReadingProgress(
  serverProgress: ReadingProgress | null | undefined,
  localProgress: ReadingProgress | null | undefined,
): ReadingProgress | null {
  if (!serverProgress && !localProgress) return null;
  if (!serverProgress) return localProgress ?? null;
  if (!localProgress) return serverProgress;

  const serverTime = Date.parse(serverProgress.updatedAt) || 0;
  const localTime = Date.parse(localProgress.updatedAt) || 0;
  const winner = serverTime >= localTime ? serverProgress : localProgress;
  return {
    ...winner,
    maxChapterRead: Math.max(serverProgress.maxChapterRead, localProgress.maxChapterRead),
  };
}

export function formatRelativeReadTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 30) return `${Math.floor(diffSec / 86400)} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
