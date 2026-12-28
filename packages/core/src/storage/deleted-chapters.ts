import { promises as fs } from "node:fs";
import path from "node:path";
import type { MediaAssetEntry } from "./novel-repository.js";

/**
 * Deleting the last chapters sets the whole book back, so what it is about to remove is kept
 * under `.trash/<id>/` in the same layout, and can be put back until new chapters take its place.
 */
export interface DeletedChapters {
  id: string;
  fromChapter: number;
  toChapter: number;
  titles: string[];
  deletedAt: string;
}

const TRASH = ".trash";
const KEEP = 5;
const ID_PATTERN = /^\d{13}-ch-\d+-\d+$/;

/** Restored whole: they describe the book as of its last chapter */
const WHOLE = [
  "bible/book-outline.json",
  "outlines",
  "summaries",
  "state/characters.json",
  "state/foreshadowing.json",
  "state/canonical-facts.json",
  "state/timeline.json",
  "state/world-ledger.json",
  "state/director-notes.json",
  "state/reading-progress.json",
  "state/run-state.json",
  ".tmp",
];

/** Restored chapter by chapter, so later edits to the chapters that stayed are left alone */
const PER_CHAPTER: Array<[string, RegExp]> = [
  ["logs/reviews", /^ch-(\d+)\.json$/],
  ["logs/diffs", /^ch-(\d+)\.json$/],
  ["logs/audits", /^audit-ch-(\d+)\.json$/],
  ["state/snapshots", /^ch-(\d+)$/],
  // Last, so an interrupted restore still counts as not restored and can be run again
  ["chapters", /^ch-(\d+)\.md$/],
];

const entriesOf = (dir: string) => fs.readdir(dir).catch(() => [] as string[]);
const exists = (target: string) => fs.access(target).then(() => true, () => false);

export async function backupChapters(
  root: string,
  range: { fromChapter: number; toChapter: number; titles: string[] },
  images: Record<string, MediaAssetEntry>,
): Promise<DeletedChapters> {
  const now = new Date();
  const id = `${now.getTime()}-ch-${range.fromChapter}-${range.toChapter}`;
  const dir = path.join(root, TRASH, id);
  const copy = async (rel: string) => {
    if (await exists(path.join(root, rel))) {
      await fs.cp(path.join(root, rel), path.join(dir, rel), { recursive: true });
    }
  };
  try {
    await fs.mkdir(dir, { recursive: true });
    for (const rel of WHOLE) await copy(rel);
    for (const [folder, pattern] of PER_CHAPTER) {
      for (const name of await entriesOf(path.join(root, folder))) {
        if (Number(name.match(pattern)?.[1] ?? 0) >= range.fromChapter) await copy(`${folder}/${name}`);
      }
    }
    for (const image of Object.values(images)) await copy(`assets/${path.basename(image.file)}`);
    const record: DeletedChapters = { id, ...range, deletedAt: now.toISOString() };
    // Written last: a folder without it is an unfinished backup and is never offered.
    await fs.writeFile(path.join(dir, "deleted.json"), JSON.stringify({ ...record, images }, null, 2), "utf8");
    return record;
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
}

/** Newest first */
export async function listDeletedChapters(root: string): Promise<DeletedChapters[]> {
  const found: DeletedChapters[] = [];
  for (const id of (await entriesOf(path.join(root, TRASH))).filter((name) => ID_PATTERN.test(name))) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(root, TRASH, id, "deleted.json"), "utf8")) as DeletedChapters;
      const { fromChapter, toChapter, titles, deletedAt } = raw;
      found.push({ id, fromChapter, toChapter, titles, deletedAt });
    } catch {
      // Unfinished backup
    }
  }
  return found.sort((a, b) => b.id.localeCompare(a.id));
}

export async function removeDeletedChapters(root: string, id: string): Promise<void> {
  if (!ID_PATTERN.test(id)) throw new Error("找不到这份备份");
  await fs.rm(path.join(root, TRASH, id), { recursive: true, force: true });
}

export async function pruneDeletedChapters(root: string): Promise<void> {
  for (const old of (await listDeletedChapters(root)).slice(KEEP)) await removeDeletedChapters(root, old.id);
}

/** Puts the files back and returns the illustrations to add to the manifest again. */
export async function restoreChapterFiles(root: string, id: string): Promise<Record<string, MediaAssetEntry>> {
  if (!ID_PATTERN.test(id)) throw new Error("找不到这份备份");
  const dir = path.join(root, TRASH, id);
  const raw = JSON.parse(await fs.readFile(path.join(dir, "deleted.json"), "utf8")) as {
    images?: Record<string, MediaAssetEntry>;
  };
  for (const rel of WHOLE) {
    await fs.rm(path.join(root, rel), { recursive: true, force: true });
    if (await exists(path.join(dir, rel))) await fs.cp(path.join(dir, rel), path.join(root, rel), { recursive: true });
  }
  for (const folder of ["assets", ...PER_CHAPTER.map(([name]) => name)]) {
    if (await exists(path.join(dir, folder))) {
      await fs.cp(path.join(dir, folder), path.join(root, folder), { recursive: true });
    }
  }
  return raw.images ?? {};
}
