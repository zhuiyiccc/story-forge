import type { DirectorNote } from "../schemas/index.js";

export interface ResolvedDirectorDirectives {
  text?: string;
  appliedChapterNoteIds: string[];
}

/**
 * Resolves all active layered director notes applicable to the target chapter/volume,
 * plus any ad-hoc one-shot instruction supplied for the current run.
 */
export function resolveActiveDirectorNotes(
  notes: DirectorNote[],
  chapterNumber: number,
  volumeNumber: number,
  adHocNote?: string,
): ResolvedDirectorDirectives {
  const lines: string[] = [];
  const appliedChapterNoteIds: string[] = [];

  const active = notes.filter((n) => n.status === "active");

  const globalNotes = active.filter((n) => n.scope === "global");
  for (const n of globalNotes) {
    lines.push(`- [全局导演偏好] ${n.content.trim()}`);
  }

  const volumeNotes = active.filter(
    (n) =>
      n.scope === "volume" &&
      (n.targetVolume === undefined || n.targetVolume === volumeNumber),
  );
  for (const n of volumeNotes) {
    lines.push(`- [第${volumeNumber}卷导演指令] ${n.content.trim()}`);
  }

  const chapterNotes = active.filter(
    (n) =>
      n.scope === "chapter" &&
      (n.targetChapter === undefined || n.targetChapter === chapterNumber),
  );
  for (const n of chapterNotes) {
    lines.push(`- [第${chapterNumber}章导演指令] ${n.content.trim()}`);
    appliedChapterNoteIds.push(n.id);
  }

  if (adHocNote?.trim()) {
    lines.push(`- [本轮临场导演指令] ${adHocNote.trim()}`);
  }

  return {
    text: lines.length > 0 ? lines.join("\n") : undefined,
    appliedChapterNoteIds,
  };
}
