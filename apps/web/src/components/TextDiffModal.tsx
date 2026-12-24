import { useEffect, useMemo, useState } from "react";
import { ArrowRight, GitCompareArrows, Loader2, X } from "lucide-react";
import { api } from "../api";
import type { ChapterDiffRecord } from "../types";

interface TextDiffModalProps {
  open: boolean;
  slug: string;
  chapterNumber: number;
  chapterTitle: string;
  onClose: () => void;
}

type InlineSpan = { kind: "same" | "del" | "ins"; text: string };

type ParagraphDiffRow =
  | { kind: "same"; text: string; beforeIdx: number; afterIdx: number }
  | { kind: "removed"; beforeText: string; beforeIdx: number }
  | { kind: "added"; afterText: string; afterIdx: number }
  | {
      kind: "modified";
      beforeText: string;
      afterText: string;
      beforeIdx: number;
      afterIdx: number;
      spans: InlineSpan[];
    };

const SOURCE_LABELS: Record<ChapterDiffRecord["source"], { label: string; color: string }> = {
  line_editor: { label: "LineEditor 自动精修", color: "bg-amber-500/15 text-amber-800 border-amber-300" },
  director_polish: { label: "导演批注精修", color: "bg-indigo-500/15 text-indigo-800 border-indigo-300" },
  director_rewrite: { label: "导演定向重写", color: "bg-purple-500/15 text-purple-800 border-purple-300" },
  manual_edit: { label: "人工手改记录", color: "bg-emerald-500/15 text-emerald-800 border-emerald-300" },
  ai_chat: { label: "AI 对话协同改稿", color: "bg-sky-500/15 text-sky-800 border-sky-300" },
};

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

function countChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function paragraphSimilarity(a: string, b: string): number {
  const charsA = Array.from(a.replace(/\s+/g, ""));
  const charsB = Array.from(b.replace(/\s+/g, ""));
  const maxLen = Math.max(charsA.length, charsB.length);
  if (maxLen === 0) return 1;
  const counts = new Map<string, number>();
  for (const ch of charsA) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let shared = 0;
  for (const ch of charsB) {
    const cur = counts.get(ch) ?? 0;
    if (cur > 0) {
      shared++;
      counts.set(ch, cur - 1);
    }
  }
  return shared / maxLen;
}

/**
 * Character-level LCS diff for a modified paragraph (strips common prefix/suffix and bounds DP).
 */
function computeInlineDiff(beforeText: string, afterText: string): InlineSpan[] {
  if (beforeText === afterText) {
    return beforeText ? [{ kind: "same", text: beforeText }] : [];
  }
  const a = Array.from(beforeText);
  const b = Array.from(afterText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const spans: InlineSpan[] = [];
  const pushSpan = (kind: InlineSpan["kind"], text: string) => {
    if (!text) return;
    const last = spans[spans.length - 1];
    if (last && last.kind === kind) {
      last.text += text;
    } else {
      spans.push({ kind, text });
    }
  };

  if (prefix > 0) {
    pushSpan("same", a.slice(0, prefix).join(""));
  }

  const n = midA.length;
  const m = midB.length;
  if (n === 0) {
    pushSpan("ins", midB.join(""));
  } else if (m === 0) {
    pushSpan("del", midA.join(""));
  } else if (n > 650 || m > 650 || n * m > 260_000) {
    pushSpan("del", midA.join(""));
    pushSpan("ins", midB.join(""));
  } else {
    const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
        } else {
          dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        pushSpan("same", midA[i]!);
        i++;
        j++;
      } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
        pushSpan("del", midA[i]!);
        i++;
      } else {
        pushSpan("ins", midB[j]!);
        j++;
      }
    }
    while (i < n) pushSpan("del", midA[i++]!);
    while (j < m) pushSpan("ins", midB[j++]!);
  }

  if (suffix > 0) {
    pushSpan("same", a.slice(a.length - suffix).join(""));
  }

  return spans;
}

/**
 * Pure-TS LCS paragraph alignment (with prefix/suffix trimming & size guard),
 * then pairs similar removed+added paragraphs into "modified" entries with precomputed inline spans.
 */
function computeParagraphDiff(before: string[], after: string[]): ParagraphDiffRow[] {
  const totalN = before.length;
  const totalM = after.length;

  let prefix = 0;
  while (prefix < totalN && prefix < totalM && before[prefix] === after[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < totalN - prefix &&
    suffix < totalM - prefix &&
    before[totalN - 1 - suffix] === after[totalM - 1 - suffix]
  ) {
    suffix++;
  }

  type RawOp =
    | { kind: "same"; beforeIdx: number; afterIdx: number; text: string }
    | { kind: "removed"; beforeIdx: number; text: string }
    | { kind: "added"; afterIdx: number; text: string };

  const ops: RawOp[] = [];
  for (let p = 0; p < prefix; p++) {
    ops.push({ kind: "same", beforeIdx: p + 1, afterIdx: p + 1, text: before[p]! });
  }

  const midBefore = before.slice(prefix, totalN - suffix);
  const midAfter = after.slice(prefix, totalM - suffix);
  const n = midBefore.length;
  const m = midAfter.length;

  if (n > 0 || m > 0) {
    if (n > 400 || m > 400 || n * m > 160_000) {
      for (let i = 0; i < n; i++) {
        ops.push({ kind: "removed", beforeIdx: prefix + i + 1, text: midBefore[i]! });
      }
      for (let j = 0; j < m; j++) {
        ops.push({ kind: "added", afterIdx: prefix + j + 1, text: midAfter[j]! });
      }
    } else {
      const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          if (midBefore[i] === midAfter[j]) {
            dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
          } else {
            dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (midBefore[i] === midAfter[j]) {
          ops.push({
            kind: "same",
            beforeIdx: prefix + i + 1,
            afterIdx: prefix + j + 1,
            text: midBefore[i]!,
          });
          i++;
          j++;
        } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
          ops.push({ kind: "removed", beforeIdx: prefix + i + 1, text: midBefore[i]! });
          i++;
        } else {
          ops.push({ kind: "added", afterIdx: prefix + j + 1, text: midAfter[j]! });
          j++;
        }
      }
      while (i < n) {
        ops.push({ kind: "removed", beforeIdx: prefix + i + 1, text: midBefore[i]! });
        i++;
      }
      while (j < m) {
        ops.push({ kind: "added", afterIdx: prefix + j + 1, text: midAfter[j]! });
        j++;
      }
    }
  }

  for (let s = 0; s < suffix; s++) {
    const bIdx = totalN - suffix + s;
    const aIdx = totalM - suffix + s;
    ops.push({ kind: "same", beforeIdx: bIdx + 1, afterIdx: aIdx + 1, text: before[bIdx]! });
  }

  // Pair adjacent removed + added blocks by monotonic similarity so inserted paragraphs don't mis-pair
  const rows: ParagraphDiffRow[] = [];
  let idx = 0;
  while (idx < ops.length) {
    const cur = ops[idx]!;
    if (cur.kind === "same") {
      rows.push({
        kind: "same",
        text: cur.text,
        beforeIdx: cur.beforeIdx,
        afterIdx: cur.afterIdx,
      });
      idx++;
      continue;
    }

    const removedBatch: Array<{ beforeIdx: number; text: string }> = [];
    const addedBatch: Array<{ afterIdx: number; text: string }> = [];
    while (idx < ops.length && ops[idx]!.kind !== "same") {
      const op = ops[idx]!;
      if (op.kind === "removed") removedBatch.push({ beforeIdx: op.beforeIdx, text: op.text });
      else if (op.kind === "added") addedBatch.push({ afterIdx: op.afterIdx, text: op.text });
      idx++;
    }

    let rCursor = 0;
    let aCursor = 0;
    while (rCursor < removedBatch.length && aCursor < addedBatch.length) {
      // Find best match starting from (rCursor, aCursor) within a small lookahead window
      let bestR = -1;
      let bestA = -1;
      let bestSim = 0;
      const rEnd = Math.min(removedBatch.length, rCursor + 6);
      const aEnd = Math.min(addedBatch.length, aCursor + 6);
      for (let r = rCursor; r < rEnd; r++) {
        for (let a = aCursor; a < aEnd; a++) {
          const sim = paragraphSimilarity(removedBatch[r]!.text, addedBatch[a]!.text);
          if (sim > bestSim) {
            bestSim = sim;
            bestR = r;
            bestA = a;
          }
        }
      }

      const singleOneToOne =
        removedBatch.length === 1 && addedBatch.length === 1 && bestSim >= 0.12;
      if (bestR === -1 || bestA === -1 || (!singleOneToOne && bestSim < 0.25)) {
        break;
      }

      while (rCursor < bestR) {
        const rem = removedBatch[rCursor++]!;
        rows.push({ kind: "removed", beforeIdx: rem.beforeIdx, beforeText: rem.text });
      }
      while (aCursor < bestA) {
        const add = addedBatch[aCursor++]!;
        rows.push({ kind: "added", afterIdx: add.afterIdx, afterText: add.text });
      }

      const rem = removedBatch[rCursor++]!;
      const add = addedBatch[aCursor++]!;
      rows.push({
        kind: "modified",
        beforeIdx: rem.beforeIdx,
        afterIdx: add.afterIdx,
        beforeText: rem.text,
        afterText: add.text,
        spans: computeInlineDiff(rem.text, add.text),
      });
    }

    while (rCursor < removedBatch.length) {
      const rem = removedBatch[rCursor++]!;
      rows.push({ kind: "removed", beforeIdx: rem.beforeIdx, beforeText: rem.text });
    }
    while (aCursor < addedBatch.length) {
      const add = addedBatch[aCursor++]!;
      rows.push({ kind: "added", afterIdx: add.afterIdx, afterText: add.text });
    }
  }

  return rows;
}

export function TextDiffModal({
  open,
  slug,
  chapterNumber,
  chapterTitle,
  onClose,
}: TextDiffModalProps) {
  const [diff, setDiff] = useState<ChapterDiffRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyChanges, setOnlyChanges] = useState(true);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getChapterDiff(slug, chapterNumber)
      .then((res) => {
        if (!cancelled) setDiff(res.diff);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, slug, chapterNumber]);

  const rows = useMemo(() => {
    if (!diff) return [];
    return computeParagraphDiff(splitParagraphs(diff.beforeBody), splitParagraphs(diff.afterBody));
  }, [diff]);

  const stats = useMemo(() => {
    let modified = 0;
    let added = 0;
    let removed = 0;
    for (const r of rows) {
      if (r.kind === "modified") modified++;
      else if (r.kind === "added") added++;
      else if (r.kind === "removed") removed++;
    }
    return {
      modified,
      added,
      removed,
      totalChanges: modified + added + removed,
      beforeWords: diff ? countChars(diff.beforeBody) : 0,
      afterWords: diff ? countChars(diff.afterBody) : 0,
    };
  }, [rows, diff]);

  if (!open) return null;

  const visibleRows = onlyChanges && stats.totalChanges > 0 ? rows.filter((r) => r.kind !== "same") : rows;
  const wordDelta = stats.afterWords - stats.beforeWords;
  const meta = diff ? SOURCE_LABELS[diff.source] : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-3 sm:p-5">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white text-stone-900 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <GitCompareArrows className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">
                精修 Diff 对比 · 第{chapterNumber}章 {chapterTitle}
              </h2>
              <p className="text-xs text-stone-500">
                红色删除线为精修前原文，绿色高亮为精修/修改后新增表述
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭精修对比弹窗"
            aria-label="关闭精修对比弹窗"
            className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Summary Toolbar */}
        {diff && !loading && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 bg-stone-50 px-5 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {meta && (
                <span className={`rounded-full border px-2.5 py-0.5 font-semibold ${meta.color}`}>
                  {meta.label}
                </span>
              )}
              {diff.beforeScore !== undefined && diff.afterScore !== undefined && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-medium text-stone-700 ring-1 ring-stone-200">
                  Linter {diff.beforeScore}
                  <ArrowRight className="h-3 w-3 text-stone-400" />
                  <strong className={diff.afterScore >= diff.beforeScore ? "text-emerald-700" : "text-amber-700"}>
                    {diff.afterScore}
                  </strong>
                </span>
              )}
              <span className="rounded-full bg-white px-2.5 py-0.5 text-stone-600 ring-1 ring-stone-200">
                字数 {stats.beforeWords.toLocaleString()} → {stats.afterWords.toLocaleString()}（
                {wordDelta >= 0 ? `+${wordDelta}` : wordDelta}）
              </span>
              <span className="text-stone-500">
                改写 {stats.modified} 段 · 新增 {stats.added} 段 · 删去 {stats.removed} 段
              </span>
            </div>

            <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setOnlyChanges(true)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  onlyChanges ? "bg-stone-900 text-white" : "text-stone-600 hover:text-stone-900"
                }`}
              >
                仅看变动 ({stats.totalChanges})
              </button>
              <button
                type="button"
                onClick={() => setOnlyChanges(false)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  !onlyChanges ? "bg-stone-900 text-white" : "text-stone-600 hover:text-stone-900"
                }`}
              >
                全文对比 ({rows.length})
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-stone-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载精修对比记录...
            </div>
          ) : error ? (
            <div className="rounded-xl bg-rose-50 px-4 py-3 text-xs text-rose-700">{error}</div>
          ) : !diff ? (
            <div className="py-16 text-center text-sm text-stone-500">
              本章暂无精修或编辑前后的 Diff 存档（旧版本生成的章节未保存修订快照）。
            </div>
          ) : stats.totalChanges === 0 ? (
            <div className="py-16 text-center text-sm text-stone-500">
              修订前后正文内容完全一致，没有文字差异。
            </div>
          ) : (
            <div className="space-y-3">
              {diff.note && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs text-indigo-900">
                  <strong>修订说明：</strong>
                  {diff.note}
                </div>
              )}

              {visibleRows.map((row, idx) => {
                if (row.kind === "same") {
                  return (
                    <div
                      key={`same-${idx}`}
                      className="rounded-xl border border-stone-100 bg-stone-50/60 px-4 py-2.5 text-sm leading-relaxed text-stone-500"
                    >
                      <span className="mr-2 font-mono text-[11px] text-stone-400">
                        P{row.afterIdx}
                      </span>
                      {row.text}
                    </div>
                  );
                }

                if (row.kind === "removed") {
                  return (
                    <div
                      key={`rm-${idx}`}
                      className="rounded-xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-sm leading-relaxed text-rose-900"
                    >
                      <span className="mr-2 rounded bg-rose-200/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800">
                        - P{row.beforeIdx} 删除
                      </span>
                      <span className="line-through decoration-rose-400">{row.beforeText}</span>
                    </div>
                  );
                }

                if (row.kind === "added") {
                  return (
                    <div
                      key={`add-${idx}`}
                      className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm leading-relaxed text-emerald-950"
                    >
                      <span className="mr-2 rounded bg-emerald-200/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                        + P{row.afterIdx} 新增
                      </span>
                      <span>{row.afterText}</span>
                    </div>
                  );
                }

                const spans = row.spans;
                return (
                  <div
                    key={`mod-${idx}`}
                    className="rounded-xl border border-amber-200 bg-amber-50/35 px-4 py-3 text-sm leading-[1.85]"
                  >
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-amber-800">
                      <span className="font-mono font-semibold">
                        ~ P{row.beforeIdx} → P{row.afterIdx} 逐字精修
                      </span>
                    </div>
                    <p className="reader-serif text-[15px] text-stone-800">
                      {spans.map((sp, sIdx) => {
                        if (sp.kind === "same") return <span key={sIdx}>{sp.text}</span>;
                        if (sp.kind === "del") {
                          return (
                            <del
                              key={sIdx}
                              className="mx-0.5 rounded bg-rose-200/75 px-0.5 text-rose-900 decoration-rose-500"
                            >
                              {sp.text}
                            </del>
                          );
                        }
                        return (
                          <ins
                            key={sIdx}
                            className="mx-0.5 rounded bg-emerald-200/75 px-0.5 text-emerald-950 no-underline"
                          >
                            {sp.text}
                          </ins>
                        );
                      })}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-stone-200 bg-stone-50 px-5 py-2.5 text-[11px] text-stone-500">
          <span>
            {diff ? `记录时间：${new Date(diff.recordedAt).toLocaleString("zh-CN")}` : "墨工坊修订对比"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
