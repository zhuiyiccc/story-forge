import type {
  ReaderPromiseCategory,
  ReaderPromiseItem,
} from "../schemas/index.js";

export const READER_PROMISE_CATEGORY_LABELS: Record<ReaderPromiseCategory, string> = {
  mystery: "悬念揭晓",
  growth: "能力/格局跃迁",
  confrontation: "正面交锋/摊牌",
  relationship: "人物关系变局",
  milestone: "阶段目标/新舞台",
};

export interface ReaderPromiseAddInput {
  category?: ReaderPromiseCategory;
  promise: string;
  targetWithinChapters?: number;
}

export interface ReaderPromiseUpdateInput {
  id: string;
  status: "advanced" | "fulfilled" | "retired";
  note?: string;
}

export interface MergeReaderPromisesInput {
  existing?: ReaderPromiseItem[];
  chapterNumber: number;
  added?: ReaderPromiseAddInput[];
  updated?: ReaderPromiseUpdateInput[];
  maxActive?: number;
}

function normalizePromiseKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s，。！？；：、“”‘’（）()【】[\]\-—…]/g, "");
}

function isNearDuplicatePromise(a: string, b: string): boolean {
  const na = normalizePromiseKey(a);
  const nb = normalizePromiseKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 6 && nb.length >= 6 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }
  return false;
}

/**
 * Deterministically merges per-chapter reader promise updates while keeping active promises
 * focused (default max 6) and history bounded for ultra-long serials.
 */
export function mergeReaderPromises(input: MergeReaderPromisesInput): ReaderPromiseItem[] {
  const maxActive = input.maxActive ?? 6;
  const list: ReaderPromiseItem[] = (input.existing ?? []).map((item) => ({ ...item }));
  const byId = new Map(list.map((item) => [item.id, item]));

  let maxNum = 0;
  for (const item of list) {
    const m = item.id.match(/^rp_(\d+)$/);
    if (m?.[1]) {
      maxNum = Math.max(maxNum, Number.parseInt(m[1], 10));
    }
  }

  // 1. Apply status updates to existing promises
  for (const upd of input.updated ?? []) {
    const target = byId.get(upd.id.trim());
    if (!target || target.status !== "active") continue;
    if (upd.status === "advanced") {
      target.lastAdvancedChapter = Math.max(target.lastAdvancedChapter, input.chapterNumber);
      if (upd.note?.trim()) {
        target.fulfillmentNote = upd.note.trim();
      }
    } else if (upd.status === "fulfilled") {
      target.status = "fulfilled";
      target.lastAdvancedChapter = Math.max(target.lastAdvancedChapter, input.chapterNumber);
      target.fulfilledChapter = input.chapterNumber;
      if (upd.note?.trim()) {
        target.fulfillmentNote = upd.note.trim();
      }
    } else if (upd.status === "retired") {
      target.status = "retired";
      target.lastAdvancedChapter = Math.max(target.lastAdvancedChapter, input.chapterNumber);
      if (upd.note?.trim()) {
        target.fulfillmentNote = upd.note.trim();
      }
    }
  }

  // 2. Append genuinely new promises (skip duplicates of active items)
  for (const add of input.added ?? []) {
    const cleanPromise = add.promise.trim();
    if (!cleanPromise) continue;
    const duplicateActive = list.find(
      (item) => item.status === "active" && isNearDuplicatePromise(item.promise, cleanPromise),
    );
    if (duplicateActive) {
      duplicateActive.lastAdvancedChapter = Math.max(
        duplicateActive.lastAdvancedChapter,
        input.chapterNumber,
      );
      continue;
    }
    maxNum += 1;
    const nextItem: ReaderPromiseItem = {
      id: `rp_${String(maxNum).padStart(3, "0")}`,
      category: add.category ?? "milestone",
      promise: cleanPromise,
      createdChapter: input.chapterNumber,
      lastAdvancedChapter: input.chapterNumber,
      targetWithinChapters: Math.max(2, Math.min(20, add.targetWithinChapters ?? 5)),
      status: "active",
    };
    list.push(nextItem);
    byId.set(nextItem.id, nextItem);
  }

  // 3. Cap active promises by gently retiring the stalest overflow items
  const activeItems = list.filter((i) => i.status === "active");
  if (activeItems.length > maxActive) {
    const sortedStaleFirst = [...activeItems].sort((a, b) => {
      if (a.lastAdvancedChapter !== b.lastAdvancedChapter) {
        return a.lastAdvancedChapter - b.lastAdvancedChapter;
      }
      return a.createdChapter - b.createdChapter;
    });
    const toRetire = sortedStaleFirst.slice(0, activeItems.length - maxActive);
    for (const item of toRetire) {
      item.status = "retired";
      item.fulfillmentNote = item.fulfillmentNote || "长期未推进，自动归档以聚焦当前核心期待";
    }
  }

  // 4. Keep active items + last 20 archived/fulfilled records for compact serialization
  const finalActive = list.filter((i) => i.status === "active");
  const finalClosed = list.filter((i) => i.status !== "active").slice(-20);
  return [...finalClosed, ...finalActive];
}

/** What the Archivist checks a finished chapter against. */
export function formatReaderPromisesForPrompt(promises: ReaderPromiseItem[] | undefined): string {
  const active = (promises ?? []).filter((p) => p.status === "active");
  if (active.length === 0) {
    return "暂无活跃读者期待（若本章自然抛出了让读者挂念未来 3–8 章的核心看点、目标或悬念，可在 readerPromisesAdd 中记录 0–2 条）。";
  }
  return active
    .map(
      (p) =>
        `- ${p.id} [${READER_PROMISE_CATEGORY_LABELS[p.category]}]（第${p.createdChapter}章埋下，最近推进:第${p.lastAdvancedChapter}章）：${p.promise}`,
    )
    .join("\n");
}
