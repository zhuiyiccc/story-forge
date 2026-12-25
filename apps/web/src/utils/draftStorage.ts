export interface LocalDraftRecord {
  title?: string;
  body: string;
  savedAt: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const DRAFT_PREFIX = "sf_draft:v1";

function resolveStorage(custom?: StorageLike): StorageLike | null {
  if (custom) return custom;
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function buildChapterDraftKey(slug: string, chapterNumber: number): string {
  return `${DRAFT_PREFIX}:${slug}:chapter:${chapterNumber}`;
}

export function buildNewChapterDraftKey(slug: string, chapterNumber: number): string {
  return `${DRAFT_PREFIX}:${slug}:new-chapter:${chapterNumber}`;
}

export function buildDocDraftKey(
  slug: string,
  kind: "world_bible" | "style_guide" | "chapter_beats",
  chapterNumber?: number,
): string {
  return kind === "chapter_beats"
    ? `${DRAFT_PREFIX}:${slug}:doc:beats:${chapterNumber ?? 1}`
    : `${DRAFT_PREFIX}:${slug}:doc:${kind}`;
}

export function saveLocalDraft(
  key: string,
  draft: { title?: string; body: string; savedAt?: string },
  storage?: StorageLike,
): LocalDraftRecord | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  const record: LocalDraftRecord = {
    ...(draft.title !== undefined ? { title: draft.title } : {}),
    body: draft.body,
    savedAt: draft.savedAt ?? new Date().toISOString(),
  };
  try {
    store.setItem(key, JSON.stringify(record));
    return record;
  } catch {
    return null;
  }
}

export function loadLocalDraft(key: string, storage?: StorageLike): LocalDraftRecord | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDraftRecord>;
    if (typeof parsed !== "object" || parsed === null || typeof parsed.body !== "string") {
      return null;
    }
    return {
      ...(typeof parsed.title === "string" ? { title: parsed.title } : {}),
      body: parsed.body,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearLocalDraft(key: string, storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(key);
  } catch {
    // Ignore storage cleanup errors
  }
}
