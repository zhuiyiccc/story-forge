import { ChapterBeatsSchema, type ChapterBeats } from "../../schemas/index.js";
import type { NovelRepository } from "../../storage/novel-repository.js";

const CONFIRM_FILE = "beats-confirmed.json";
const REDO_FILE = "beats-redo.json";

export async function isBeatsConfirmed(repo: NovelRepository, chapterNumber: number): Promise<boolean> {
  return Boolean(await repo.readTempFile(chapterNumber, CONFIRM_FILE));
}

export async function saveBeats(repo: NovelRepository, beats: ChapterBeats): Promise<void> {
  await repo.writeChapterBeats(beats);
  await repo.writeTempFile(beats.chapterNumber, "beats.json", JSON.stringify(beats, null, 2));
}

/** The Writer follows exactly what is saved here, including whatever the author changed. */
export async function confirmBeats(
  repo: NovelRepository,
  chapterNumber: number,
  edited: ChapterBeats,
): Promise<void> {
  const existing = await repo.readChapterBeats(chapterNumber);
  if (!existing) throw new Error(`第 ${chapterNumber} 章还没有细纲`);
  await saveBeats(
    repo,
    ChapterBeatsSchema.parse({ ...edited, chapterNumber, volumeNumber: existing.volumeNumber }),
  );
  await repo.writeTempFile(chapterNumber, CONFIRM_FILE, "1");
}

export async function reopenBeats(repo: NovelRepository, chapterNumber: number): Promise<void> {
  if (await repo.readTempFile(chapterNumber, CONFIRM_FILE)) {
    await repo.writeTempFile(chapterNumber, CONFIRM_FILE, "");
  }
}

/** Kept until new beats exist, so a failed run does not lose what the author asked for. */
export async function requestNewBeats(
  repo: NovelRepository,
  chapterNumber: number,
  guidance?: string,
): Promise<void> {
  await reopenBeats(repo, chapterNumber);
  const previous = await repo.readChapterBeats(chapterNumber);
  await repo.writeTempFile(
    chapterNumber,
    REDO_FILE,
    JSON.stringify({ guidance: guidance?.trim() ?? "", previous: previous?.beats.map((b) => b.action) ?? [] }),
  );
}

export interface BeatsRedo {
  guidance: string;
  previous: string[];
}

export async function readBeatsRedo(repo: NovelRepository, chapterNumber: number): Promise<BeatsRedo | null> {
  const raw = await repo.readTempFile(chapterNumber, REDO_FILE);
  return raw ? (JSON.parse(raw) as BeatsRedo) : null;
}

export async function clearBeatsRedo(repo: NovelRepository, chapterNumber: number): Promise<void> {
  if (await repo.readTempFile(chapterNumber, REDO_FILE)) {
    await repo.writeTempFile(chapterNumber, REDO_FILE, "");
  }
}
