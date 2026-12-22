import type { ChapterEditHunk, IdeDiagnosticItem } from "../types";

export interface ParagraphSpan {
  /** 0-based index among non-empty paragraphs (matches backend splitParagraphs) */
  paragraphIndex: number;
  /** Inclusive UTF-16 offset in full document */
  from: number;
  /** Exclusive UTF-16 offset in full document */
  to: number;
  /** Trimmed paragraph text */
  text: string;
}

/**
 * Computes exact character offsets for every non-empty paragraph in a prose document.
 * Matches `packages/core/src/quality/text-utils.ts#splitParagraphs` ordering 1:1.
 */
export function buildParagraphSpans(docText: string): ParagraphSpan[] {
  const spans: ParagraphSpan[] = [];
  const lineRe = /[^\n]+/g;
  let match: RegExpExecArray | null;
  let pIdx = 0;

  while ((match = lineRe.exec(docText)) !== null) {
    const raw = match[0];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const leadingWs = raw.indexOf(trimmed);
    const from = match.index + Math.max(0, leadingWs);
    const to = from + trimmed.length;
    spans.push({
      paragraphIndex: pIdx++,
      from,
      to,
      text: trimmed,
    });
  }
  return spans;
}

function cleanSnippetCandidates(rawSnippet: string): string[] {
  const base = rawSnippet
    .trim()
    .replace(/^[…\.]+/, "")
    .replace(/[…\.]+$/, "")
    .trim();
  if (!base) return [];

  const candidates: string[] = [];
  const push = (s: string) => {
    const t = s.trim();
    if (t.length >= 2 && !candidates.includes(t)) {
      candidates.push(t);
    }
  };

  push(base);
  // Strip count annotations like "「某种」(3次)" or "不由得 (2次)"
  const strippedCounts = base
    .replace(/[（(]\s*\d+\s*次\s*[）)]/g, "")
    .replace(/^["「『【]+|["」』】]+$/g, "")
    .trim();
  push(strippedCounts);

  // Split comma/ideographic-comma separated cliché lists to match first occurring phrase
  for (const part of strippedCounts.split(/[、,，;；/]/)) {
    const cleaned = part.replace(/^["「『【]+|["」』】]+$/g, "").trim();
    if (cleaned.length >= 2) push(cleaned);
  }

  if (base.length > 24) {
    push(base.slice(0, 20));
  }
  return candidates;
}

/**
 * Maps a 0-token StyleLinter or ConsistencyChecker diagnostic to an exact [from, to]
 * character range inside a CodeMirror 6 document.
 */
export function locateDiagnosticRange(
  docText: string,
  item: Pick<IdeDiagnosticItem, "paragraphIndex" | "snippet">,
): { from: number; to: number } {
  const docLen = docText.length;
  if (docLen === 0) return { from: 0, to: 0 };

  const spans = buildParagraphSpans(docText);
  const candidates = cleanSnippetCandidates(item.snippet ?? "");

  // 1. Prefer exact paragraph match when paragraphIndex is provided
  if (
    item.paragraphIndex !== undefined &&
    item.paragraphIndex >= 0 &&
    item.paragraphIndex < spans.length
  ) {
    const para = spans[item.paragraphIndex]!;
    for (const needle of candidates) {
      const idx = para.text.indexOf(needle);
      if (idx >= 0) {
        return {
          from: para.from + idx,
          to: Math.min(docLen, para.from + idx + needle.length),
        };
      }
    }
    return { from: para.from, to: para.to };
  }

  // 2. Fallback: search full document for snippet candidates
  for (const needle of candidates) {
    const idx = docText.indexOf(needle);
    if (idx >= 0) {
      return {
        from: idx,
        to: Math.min(docLen, idx + needle.length),
      };
    }
  }

  // 3. Final fallback: highlight the opening sentence/segment of first paragraph
  const first = spans[0];
  if (first) {
    return { from: first.from, to: Math.min(first.to, first.from + 40) };
  }
  return { from: 0, to: Math.min(docLen, 1) };
}

/**
 * Maps a ChapterEditHunk (paragraph range) to an exact [from, to] offset in CodeMirror.
 */
export function locateHunkRange(
  docText: string,
  hunk: Pick<ChapterEditHunk, "mode" | "paragraphStart" | "paragraphEnd" | "beforeText">,
): { from: number; to: number; anchorPos: number } {
  const docLen = docText.length;
  if (docLen === 0) return { from: 0, to: 0, anchorPos: 0 };

  const spans = buildParagraphSpans(docText);
  if (spans.length === 0) return { from: 0, to: 0, anchorPos: 0 };

  // Prefer matching exact beforeText if the document was slightly edited
  const cleanBefore = hunk.beforeText.trim();
  if (hunk.mode !== "insert_after" && cleanBefore.length >= 4) {
    const exactIdx = docText.indexOf(cleanBefore);
    if (exactIdx >= 0) {
      return {
        from: exactIdx,
        to: exactIdx + cleanBefore.length,
        anchorPos: exactIdx + cleanBefore.length,
      };
    }
  }

  const startIdx = Math.max(0, Math.min(hunk.paragraphStart, spans.length - 1));
  const endIdx = Math.max(startIdx, Math.min(hunk.paragraphEnd, spans.length - 1));
  const startSpan = spans[startIdx]!;
  const endSpan = spans[endIdx]!;

  if (hunk.mode === "insert_after") {
    return { from: endSpan.to, to: endSpan.to, anchorPos: endSpan.to };
  }
  return { from: startSpan.from, to: endSpan.to, anchorPos: endSpan.to };
}
