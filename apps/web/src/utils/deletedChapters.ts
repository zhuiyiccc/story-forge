import { removeOfflineChaptersFrom } from "../offline/offlineStore";
import { clampLocalReadingProgress } from "../readingProgress";

/** Drops this browser's copies of deleted chapters, so they don't resurface in a new chapter with the same number. */
export async function forgetChaptersFrom(slug: string, fromChapter: number): Promise<void> {
  clampLocalReadingProgress(slug, fromChapter - 1);
  try {
    for (const key of Object.keys(localStorage)) {
      const match = key.match(/^sf_draft:v1:(.+):(?:chapter|new-chapter|doc:beats):(\d+)$/);
      if (match?.[1] === slug && Number(match[2]) >= fromChapter) localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable
  }
  await removeOfflineChaptersFrom(slug, fromChapter).catch(() => {});
}
