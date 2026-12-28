import type { DraftRefineHunkData } from "../types";

export function splitDraftParagraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

function normalizeSeq(paras: readonly string[]): string {
  return paras
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n\n");
}

function locateRange(
  paragraphs: readonly string[],
  expectedParas: readonly string[],
  hintStart: number,
): { start: number; end: number } | null {
  if (expectedParas.length === 0 || paragraphs.length < expectedParas.length) return null;
  const expectedNorm = normalizeSeq(expectedParas);
  if (!expectedNorm) return null;
  const spanLen = expectedParas.length;

  if (hintStart >= 0 && hintStart + spanLen <= paragraphs.length) {
    if (normalizeSeq(paragraphs.slice(hintStart, hintStart + spanLen)) === expectedNorm) {
      return { start: hintStart, end: hintStart + spanLen - 1 };
    }
  }

  let best: { start: number; end: number; distance: number } | null = null;
  for (let i = 0; i <= paragraphs.length - spanLen; i++) {
    if (normalizeSeq(paragraphs.slice(i, i + spanLen)) === expectedNorm) {
      const distance = Math.abs(i - hintStart);
      if (!best || distance < best.distance) {
        best = { start: i, end: i + spanLen - 1, distance };
      }
    }
  }
  return best ? { start: best.start, end: best.end } : null;
}

/**
 * Applies selected paragraph-level hunks returned by the conversational draft refiner
 * onto the live text in FinalDraftCard, guarding against stale edits.
 */
export function applyDraftRefineHunks(
  body: string,
  hunks: DraftRefineHunkData[],
  acceptedIds?: ReadonlySet<string>,
): { ok: true; nextBody: string } | { ok: false; error: string } {
  const active = hunks.filter((h) => !acceptedIds || acceptedIds.has(h.id));
  if (active.length === 0) return { ok: true, nextBody: body };

  const paragraphs = splitDraftParagraphs(body);
  const resolved: Array<{ hunk: DraftRefineHunkData; start: number; end: number }> = [];

  for (const hunk of active) {
    const expectedParas = splitDraftParagraphs(hunk.beforeText);
    if (hunk.mode === "insert_after") {
      if (paragraphs.length === 0) {
        resolved.push({ hunk, start: 0, end: -1 });
        continue;
      }
      if (expectedParas.length > 0) {
        const matched = locateRange(paragraphs, expectedParas, hunk.paragraphStart);
        if (matched) {
          resolved.push({ hunk, start: matched.start, end: matched.end });
          continue;
        }
      }
      const clampedEnd = Math.min(paragraphs.length - 1, Math.max(-1, hunk.paragraphEnd));
      resolved.push({ hunk, start: Math.max(0, clampedEnd), end: clampedEnd });
      continue;
    }

    if (expectedParas.length > 0) {
      const matched = locateRange(paragraphs, expectedParas, hunk.paragraphStart);
      if (!matched) {
        return {
          ok: false,
          error: `第 ${hunk.paragraphStart + 1} 段原文已被手改，无法直接套用旧建议；请再发一句让 AI 基于当前正文重新修改。`,
        };
      }
      resolved.push({ hunk, start: matched.start, end: matched.end });
      continue;
    }

    const start = Math.max(0, Math.min(hunk.paragraphStart, Math.max(0, paragraphs.length - 1)));
    const end = Math.max(start, Math.min(hunk.paragraphEnd, Math.max(0, paragraphs.length - 1)));
    resolved.push({ hunk, start, end });
  }

  resolved.sort((a, b) => (b.start !== a.start ? b.start - a.start : b.end - a.end));

  for (const { hunk, start, end } of resolved) {
    const newParas = splitDraftParagraphs(hunk.afterText);
    if (hunk.mode === "insert_after") {
      const insertAt = Math.min(paragraphs.length, Math.max(0, end + 1));
      paragraphs.splice(insertAt, 0, ...newParas);
      continue;
    }
    if (paragraphs.length === 0) {
      if (hunk.mode === "replace") paragraphs.push(...newParas);
      continue;
    }
    const deleteCount = Math.max(1, end - start + 1);
    if (hunk.mode === "delete") {
      paragraphs.splice(start, deleteCount);
    } else {
      paragraphs.splice(start, deleteCount, ...newParas);
    }
  }

  return { ok: true, nextBody: paragraphs.join("\n\n") };
}
