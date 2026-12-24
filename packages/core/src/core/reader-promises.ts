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

export interface ReaderPromiseHealth {
  active: ReaderPromiseItem[];
  overdue: ReaderPromiseItem[];
  fulfilledCount: number;
  chaptersSinceLastFulfillment: number | null;
  stagnationWarning?: string;
}

/**
 * Evaluates whether the serial is delivering steady reader payoffs & escalating scope,
 * or stalling on overdue promises without meaningful fulfillment.
 */
export function analyzeReaderPromiseHealth(
  promises: ReaderPromiseItem[] | undefined,
  currentChapter: number,
): ReaderPromiseHealth {
  const all = promises ?? [];
  const active = all.filter((p) => p.status === "active");
  const fulfilled = all.filter((p) => p.status === "fulfilled");

  const overdue = active.filter((p) => {
    const dueChapter = p.createdChapter + p.targetWithinChapters;
    const silentChapters = currentChapter - p.lastAdvancedChapter;
    return currentChapter >= dueChapter && silentChapters >= 2;
  });

  const lastFulfilledChapter = fulfilled.reduce<number | null>((max, p) => {
    const ch = p.fulfilledChapter ?? p.lastAdvancedChapter;
    return max === null ? ch : Math.max(max, ch);
  }, null);

  const chaptersSinceLastFulfillment =
    lastFulfilledChapter !== null
      ? Math.max(0, currentChapter - lastFulfilledChapter)
      : currentChapter > 1 && active.length > 0
        ? currentChapter - 1
        : null;

  let stagnationWarning: string | undefined;
  if (overdue.length >= 2) {
    stagnationWarning = `已有 ${overdue.length} 项读者核心期待逾期未兑现（${overdue.map((p) => p.id).join("、")}），剧情存在原地拉扯风险，建议在近 1–2 章内至少实质兑现 1 项并顺势打开更高层级的新期待。`;
  } else if (
    chaptersSinceLastFulfillment !== null &&
    chaptersSinceLastFulfillment >= 5 &&
    active.length > 0
  ) {
    stagnationWarning = `已连续 ${chaptersSinceLastFulfillment} 章未兑现任何读者核心期待，建议安排一次明确兑现（真相揭露、阶段突破、关系变局或新舞台开启），防止长篇追读疲劳。`;
  }

  return {
    active,
    overdue,
    fulfilledCount: fulfilled.length,
    chaptersSinceLastFulfillment,
    ...(stagnationWarning ? { stagnationWarning } : {}),
  };
}

export function formatReaderPromisesForPrompt(
  promises: ReaderPromiseItem[] | undefined,
  currentChapter: number,
  role: "outliner" | "auditor" | "archivist",
): string {
  const health = analyzeReaderPromiseHealth(promises, currentChapter);

  if (role === "archivist") {
    if (health.active.length === 0) {
      return "暂无活跃读者期待（若本章自然抛出了让读者挂念未来 3–8 章的核心看点、目标或悬念，可在 readerPromisesAdd 中记录 0–2 条）。";
    }
    return health.active
      .map(
        (p) =>
          `- ${p.id} [${READER_PROMISE_CATEGORY_LABELS[p.category]}]（第${p.createdChapter}章埋下，最近推进:第${p.lastAdvancedChapter}章）：${p.promise}`,
      )
      .join("\n");
  }

  if (health.active.length === 0 && !health.stagnationWarning) {
    return "";
  }

  const lines: string[] = [];
  if (role === "outliner") {
    lines.push("【当前读者核心期待清单（弹性叙事引力引导：保持故事向前攀升，避免原地打转）】");
    for (const p of health.active) {
      const isOverdue = health.overdue.some((o) => o.id === p.id);
      const dueTag = isOverdue ? "｜临期待推进/兑现" : "";
      lines.push(
        `- [${p.id}/${READER_PROMISE_CATEGORY_LABELS[p.category]}]（第${p.createdChapter}章建立${dueTag}）：${p.promise}`,
      );
    }
    if (health.stagnationWarning) {
      lines.push(`提示：${health.stagnationWarning}`);
    } else {
      lines.push("建议：自然推进其中 1 项期待；若本章兑现了一项旧期待，顺势抛出更具格局的新期待。");
    }
    return lines.join("\n");
  }

  // Auditor view: full anti-stagnation diagnostics
  lines.push("【读者期待感与格局推进体检（防长篇原地打转）】");
  lines.push(
    `当前活跃期待：${health.active.length} 项 ｜ 累计已兑现：${health.fulfilledCount} 项${
      health.chaptersSinceLastFulfillment !== null
        ? ` ｜ 距上次兑现已过：${health.chaptersSinceLastFulfillment} 章`
        : ""
    }`,
  );
  for (const p of health.active) {
    const isOverdue = health.overdue.some((o) => o.id === p.id);
    lines.push(
      `- ${p.id} [${READER_PROMISE_CATEGORY_LABELS[p.category]}]（第${p.createdChapter}章建立，建议${p.targetWithinChapters}章内兑现，上次推进:第${p.lastAdvancedChapter}章${isOverdue ? "，⚠已逾期" : ""}）：${p.promise}`,
    );
  }
  if (health.stagnationWarning) {
    lines.push(`⚠ 停滞预警：${health.stagnationWarning}`);
  }
  return lines.join("\n");
}
