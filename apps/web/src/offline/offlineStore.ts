import type {
  ChapterDetail,
  NovelListItem,
  NovelOverview,
  ReadingProgress,
  SearchHitItem,
} from "../types";

const DB_NAME = "story-forge-offline-v1";
const DB_VERSION = 1;
const STORE_BOOKS = "books";
const STORE_CHAPTERS = "chapters";
const STORE_PENDING_PROGRESS = "pending_progress";

export interface OfflineBookRecord {
  slug: string;
  listItem: NovelListItem;
  overview: NovelOverview;
  cachedChapterNumbers: number[];
  cachedAt: string;
}

export interface OfflineChapterRecord {
  key: string; // `${slug}:${chapterNumber}`
  slug: string;
  chapterNumber: number;
  detail: ChapterDetail;
  cachedAt: string;
}

export interface PendingProgressRecord {
  slug: string;
  progress: ReadingProgress;
  queuedAt: string;
}

export interface OfflineBookBadgeInfo {
  slug: string;
  cachedChapters: number;
  totalChapters: number;
  cachedAt: string;
  cachedChapterNumbers: number[];
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openOfflineDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error("当前浏览器环境不支持 IndexedDB 离线存储"));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: "slug" });
      }
      if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
        const store = db.createObjectStore(STORE_CHAPTERS, { keyPath: "key" });
        store.createIndex("by_slug", "slug", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PENDING_PROGRESS)) {
        db.createObjectStore(STORE_PENDING_PROGRESS, { keyPath: "slug" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("无法打开离线数据库"));
    };
  });
  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB 操作失败"));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB 事务失败"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB 事务已中止"));
  });
}

function chapterKey(slug: string, chapterNumber: number): string {
  return `${slug}:${chapterNumber}`;
}

export async function getOfflineBook(slug: string): Promise<OfflineBookRecord | null> {
  if (!isIndexedDbAvailable()) return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_BOOKS, "readonly");
    const rec = await idbRequest(tx.objectStore(STORE_BOOKS).get(slug));
    return (rec as OfflineBookRecord | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function listOfflineBooks(): Promise<OfflineBookRecord[]> {
  if (!isIndexedDbAvailable()) return [];
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_BOOKS, "readonly");
    const all = (await idbRequest(tx.objectStore(STORE_BOOKS).getAll())) as OfflineBookRecord[];
    return all.sort((a, b) => b.cachedAt.localeCompare(a.cachedAt));
  } catch {
    return [];
  }
}

export async function getOfflineBookSummaryMap(): Promise<Record<string, OfflineBookBadgeInfo>> {
  const books = await listOfflineBooks();
  const out: Record<string, OfflineBookBadgeInfo> = {};
  for (const b of books) {
    out[b.slug] = {
      slug: b.slug,
      cachedChapters: b.cachedChapterNumbers.length,
      totalChapters: Math.max(
        b.overview.chapters.length,
        b.listItem.completedChapters,
        b.cachedChapterNumbers.length,
      ),
      cachedAt: b.cachedAt,
      cachedChapterNumbers: b.cachedChapterNumbers,
    };
  }
  return out;
}

export async function saveOfflineBookOverview(
  slug: string,
  overview: NovelOverview,
  listItemOverride?: NovelListItem,
): Promise<OfflineBookRecord | null> {
  if (!isIndexedDbAvailable()) return null;
  try {
    const db = await openOfflineDb();
    const existing = await getOfflineBook(slug);
    const listItem: NovelListItem = listItemOverride ??
      existing?.listItem ?? {
        slug,
        title: overview.config.title,
        genre: overview.config.genre,
        premise: overview.config.premise,
        completedChapters: overview.runState.completedChapters,
        targetTotalChapters: overview.config.targetTotalChapters,
        totalWords: overview.stats.totalWords,
        openForeshadowing: overview.stats.foreshadowingOpen,
        estimatedCostUsd: overview.runState.usage.estimatedCostUsd,
        maxBudgetUsd: overview.config.limits.maxBudgetUsd,
        updatedAt: overview.runState.updatedAt,
        coverUrl: overview.media?.coverUrl ?? null,
        readingProgress: overview.readingProgress,
        job: null,
      };
    const mergedListItem: NovelListItem = {
      ...listItem,
      title: overview.config.title,
      genre: overview.config.genre,
      premise: overview.config.premise,
      completedChapters: overview.runState.completedChapters,
      targetTotalChapters: overview.config.targetTotalChapters,
      totalWords: overview.stats.totalWords,
      openForeshadowing: overview.stats.foreshadowingOpen,
      updatedAt: overview.runState.updatedAt,
      coverUrl: overview.media?.coverUrl ?? null,
      readingProgress: overview.readingProgress ?? listItem.readingProgress,
      job: null,
    };
    const rec: OfflineBookRecord = {
      slug,
      listItem: mergedListItem,
      overview,
      cachedChapterNumbers: existing?.cachedChapterNumbers ?? [],
      cachedAt: new Date().toISOString(),
    };
    const tx = db.transaction(STORE_BOOKS, "readwrite");
    tx.objectStore(STORE_BOOKS).put(rec);
    await idbTransactionDone(tx);
    return rec;
  } catch {
    return null;
  }
}

export async function saveOfflineChapter(
  slug: string,
  detail: ChapterDetail,
): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openOfflineDb();
    const now = new Date().toISOString();
    const chRecord: OfflineChapterRecord = {
      key: chapterKey(slug, detail.chapterNumber),
      slug,
      chapterNumber: detail.chapterNumber,
      detail,
      cachedAt: now,
    };
    const tx = db.transaction([STORE_CHAPTERS, STORE_BOOKS], "readwrite");
    tx.objectStore(STORE_CHAPTERS).put(chRecord);
    const bookStore = tx.objectStore(STORE_BOOKS);
    const existingBook = (await idbRequest(bookStore.get(slug))) as OfflineBookRecord | undefined;
    if (existingBook) {
      const set = new Set(existingBook.cachedChapterNumbers);
      set.add(detail.chapterNumber);
      existingBook.cachedChapterNumbers = Array.from(set).sort((a, b) => a - b);
      existingBook.cachedAt = now;
      bookStore.put(existingBook);
    }
    await idbTransactionDone(tx);
  } catch {
    // ignore storage quota errors gracefully
  }
}

export async function saveOfflineChaptersBatch(
  slug: string,
  overview: NovelOverview,
  chapters: ChapterDetail[],
  listItemOverride?: NovelListItem,
): Promise<OfflineBookRecord | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openOfflineDb();
  const existing = await getOfflineBook(slug);
  const now = new Date().toISOString();
  const numSet = new Set<number>(existing?.cachedChapterNumbers ?? []);
  for (const ch of chapters) {
    numSet.add(ch.chapterNumber);
  }

  const listItem: NovelListItem = listItemOverride ??
    existing?.listItem ?? {
      slug,
      title: overview.config.title,
      genre: overview.config.genre,
      premise: overview.config.premise,
      completedChapters: overview.runState.completedChapters,
      targetTotalChapters: overview.config.targetTotalChapters,
      totalWords: overview.stats.totalWords,
      openForeshadowing: overview.stats.foreshadowingOpen,
      estimatedCostUsd: overview.runState.usage.estimatedCostUsd,
      maxBudgetUsd: overview.config.limits.maxBudgetUsd,
      updatedAt: overview.runState.updatedAt,
      coverUrl: overview.media?.coverUrl ?? null,
      readingProgress: overview.readingProgress,
      job: null,
    };

  const bookRec: OfflineBookRecord = {
    slug,
    listItem: {
      ...listItem,
      title: overview.config.title,
      completedChapters: overview.runState.completedChapters,
      targetTotalChapters: overview.config.targetTotalChapters,
      totalWords: overview.stats.totalWords,
      updatedAt: overview.runState.updatedAt,
      coverUrl: overview.media?.coverUrl ?? null,
      readingProgress: overview.readingProgress ?? listItem.readingProgress,
      job: null,
    },
    overview,
    cachedChapterNumbers: Array.from(numSet).sort((a, b) => a - b),
    cachedAt: now,
  };

  const tx = db.transaction([STORE_BOOKS, STORE_CHAPTERS], "readwrite");
  tx.objectStore(STORE_BOOKS).put(bookRec);
  const chStore = tx.objectStore(STORE_CHAPTERS);
  for (const detail of chapters) {
    const rec: OfflineChapterRecord = {
      key: chapterKey(slug, detail.chapterNumber),
      slug,
      chapterNumber: detail.chapterNumber,
      detail,
      cachedAt: now,
    };
    chStore.put(rec);
  }
  await idbTransactionDone(tx);
  return bookRec;
}

export async function getOfflineChapter(
  slug: string,
  chapterNumber: number,
): Promise<ChapterDetail | null> {
  if (!isIndexedDbAvailable()) return null;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_CHAPTERS, "readonly");
    const rec = (await idbRequest(
      tx.objectStore(STORE_CHAPTERS).get(chapterKey(slug, chapterNumber)),
    )) as OfflineChapterRecord | undefined;
    return rec?.detail ?? null;
  } catch {
    return null;
  }
}

export async function removeOfflineNovel(slug: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openOfflineDb();
  const tx = db.transaction([STORE_BOOKS, STORE_CHAPTERS], "readwrite");
  tx.objectStore(STORE_BOOKS).delete(slug);
  const idx = tx.objectStore(STORE_CHAPTERS).index("by_slug");
  const keys = (await idbRequest(idx.getAllKeys(slug))) as IDBValidKey[];
  const chStore = tx.objectStore(STORE_CHAPTERS);
  for (const k of keys) {
    chStore.delete(k);
  }
  await idbTransactionDone(tx);
}

export async function removeOfflineChaptersFrom(slug: string, fromChapter: number): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openOfflineDb();
  const tx = db.transaction([STORE_BOOKS, STORE_CHAPTERS], "readwrite");
  const books = tx.objectStore(STORE_BOOKS);
  const chapters = tx.objectStore(STORE_CHAPTERS);
  const book = (await idbRequest(books.get(slug))) as OfflineBookRecord | undefined;
  if (book) {
    book.cachedChapterNumbers = book.cachedChapterNumbers.filter((n) => n < fromChapter);
    books.put(book);
  }
  const cached = (await idbRequest(chapters.index("by_slug").getAll(slug))) as OfflineChapterRecord[];
  for (const rec of cached) if (rec.chapterNumber >= fromChapter) chapters.delete(rec.key);
  await idbTransactionDone(tx);
}

export async function searchOfflineChapters(
  slug: string,
  query: string,
  limit = 20,
): Promise<SearchHitItem[]> {
  if (!isIndexedDbAvailable()) return [];
  const q = query.trim();
  if (!q) return [];
  const keywords = q.split(/\s+/).filter(Boolean);
  if (keywords.length === 0) return [];
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_CHAPTERS, "readonly");
    const idx = tx.objectStore(STORE_CHAPTERS).index("by_slug");
    const hits: SearchHitItem[] = [];

    // Stream chapters one by one via IDBCursor so 1,000–2,000 chapter offline books never
    // materialize tens of megabytes of prose into mobile JS heap simultaneously.
    await new Promise<void>((resolve, reject) => {
      const range = typeof IDBKeyRange !== "undefined" ? IDBKeyRange.only(slug) : slug;
      const cursorReq = idx.openCursor(range);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) {
          resolve();
          return;
        }
        const rec = cursor.value as OfflineChapterRecord;
        const body = rec.detail.body;
        let matchCount = 0;
        let firstIdx = -1;
        for (const kw of keywords) {
          let pos = 0;
          while ((pos = body.indexOf(kw, pos)) !== -1) {
            if (firstIdx === -1) firstIdx = pos;
            matchCount += 1;
            pos += kw.length;
          }
        }
        if (matchCount > 0) {
          const excerpt = body
            .slice(Math.max(0, firstIdx - 36), firstIdx + 140)
            .replace(/\s+/g, " ")
            .trim();
          hits.push({
            chapterNumber: rec.chapterNumber,
            title: rec.detail.title,
            excerpt,
            score: matchCount,
            matchCount,
          });
        }
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error ?? new Error("IndexedDB 检索失败"));
    });

    return hits
      .sort((a, b) => {
        const diff = (b.matchCount ?? 0) - (a.matchCount ?? 0);
        return diff !== 0 ? diff : a.chapterNumber - b.chapterNumber;
      })
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function queuePendingReadingProgress(
  slug: string,
  progress: ReadingProgress,
): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, "readwrite");
    const rec: PendingProgressRecord = {
      slug,
      progress,
      queuedAt: new Date().toISOString(),
    };
    tx.objectStore(STORE_PENDING_PROGRESS).put(rec);
    await idbTransactionDone(tx);
  } catch {
    // ignore
  }
}

export async function listPendingReadingProgress(): Promise<PendingProgressRecord[]> {
  if (!isIndexedDbAvailable()) return [];
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, "readonly");
    return (await idbRequest(
      tx.objectStore(STORE_PENDING_PROGRESS).getAll(),
    )) as PendingProgressRecord[];
  } catch {
    return [];
  }
}

export async function clearPendingReadingProgress(slug: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openOfflineDb();
    const tx = db.transaction(STORE_PENDING_PROGRESS, "readwrite");
    tx.objectStore(STORE_PENDING_PROGRESS).delete(slug);
    await idbTransactionDone(tx);
  } catch {
    // ignore
  }
}
