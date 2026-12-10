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
    };

type InlineSpan = { kind: "same" | "del" | "ins"; text: string };

const SOURCE_LABELS: Record<ChapterDiffRecord["source"], { label: string; color: string }> = {
  line_editor: { label: "LineEditor 自动精修", color: "bg-amber-500/15 text-amber-800 border-amber-300" },
  director_polish: { label: "导演批注精修", color: "bg-indigo-500/15 text-indigo-800 border-indigo-300" },
  director_rewrite: { label: "导演定向重写", color: "bg-purple-500/15 text-purple-800 border-purple-300" },
  manual_edit: { label: "人工手改记录", color: "bg-emerald-500/15 text-emerald-800 border-emerald-300" },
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

/**
 * Pure-TS LCS paragraph alignment, then pairs consecutive removed+added paragraphs
 * into side-by-side / inline "modified" entries for easy reading.
 */
function computeParagraphDiff(before: string[], after: string[]): ParagraphDiffRow[] {
  const n = before.length;
  const m = after.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (before[i] === after[j]) {
        dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
      }
    }
  }

  type RawOp =
    | { kind: "same"; beforeIdx: number; afterIdx: number; text: string }
    | { kind: "removed"; beforeIdx: number; text: string }
    | { kind: "added"; afterIdx: number; text: string };

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      ops.push({ kind: "same", beforeIdx: i + 1, afterIdx: j + 1, text: before[i]! });
      i++;
      j++;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      ops.push({ kind: "removed", beforeIdx: i + 1, text: before[i]! });
      i++;
    } else {
      ops.push({ kind: "added", afterIdx: j + 1, text: after[j]! });
      j++;
    }
  }
  while (i < n) {
    ops.push({ kind: "removed", beforeIdx: i + 1, text: before[i]! });
    i++;
  }
  while (j < m) {
    ops.push({ kind: "added", afterIdx: j + 1, text: after[j]! });
    j++;
  }

  // Pair adjacent removed + added blocks into modified rows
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

    const pairCount = Math.min(removedBatch.length, addedBatch.length);
    for (let k = 0; k < pairCount; k++) {
      rows.push({
        kind: "modified",
        beforeIdx: removedBatch[k]!.beforeIdx,
        afterIdx: addedBatch[k]!.afterIdx,
        beforeText: removedBatch[k]!.text,
        afterText: addedBatch[k]!.text,
      });
    }
    for (let k = pairCount; k < removedBatch.length; k++) {
      rows.push({
        kind: "removed",
        beforeIdx: removedBatch[k]!.beforeIdx,
        beforeText: removedBatch[k]!.text,
      });
    }
    for (let k = pairCount; k < addedBatch.length; k++) {
      rows.push({
        kind: "added",
        afterIdx: addedBatch[k]!.afterIdx,
        afterText: addedBatch[k]!.text,
      });
    }
  }

  return rows;
}

/**
 * Character-level LCS diff for a modified paragraph (bounded to avoid O(N*M) slowdown on huge blocks).
 */
function computeInlineDiff(beforeText: string, afterText: string): InlineSpan[] {
  const a = Array.from(beforeText);
  const b = Array.from(afterText);
  if (a.length * b.length > 260_000) {
    return [
      { kind: "del", text: beforeText },
      { kind: "ins", text: afterText },
    ];
  }

  const n = a.length;
  const m = b.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
      }
    }
  }

  const spans: InlineSpan[] = [];
  const pushSpan = (kind: InlineSpan["kind"], ch: string) => {
    const last = spans[spans.length - 1];
    if (last && last.kind === kind) {
      last.text += ch;
    } else {
      spans.push({ kind, text: ch });
    }
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pushSpan("same", a[i]!);
      i++;
      j++;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      pushSpan("del", a[i]!);
      i++;
    } else {
      pushSpan("ins", b[j]!);
      j++;
    }
  }
  while (i < n) pushSpan("del", a[i++]!);
  while (j < m) pushSpan("ins", b[j++]!);

  return spans;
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

                const spans = computeInlineDiff(row.beforeText, row.afterText);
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
