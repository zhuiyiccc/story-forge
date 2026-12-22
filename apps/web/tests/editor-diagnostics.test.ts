import { describe, expect, it } from "vitest";
import {
  buildParagraphSpans,
  locateDiagnosticRange,
  locateHunkRange,
} from "../src/utils/editorDiagnostics";

describe("editorDiagnostics coordinate mapping", () => {
  const sampleDoc = [
    "  海风吹过三号泊位，铁门吱呀作响。",
    "",
    "陈砚掏出黄铜怀表看了一眼，眉头微皱，空气仿佛凝固了。",
    "",
    "周明远起身笑道：“今晚必须把货清掉。”",
  ].join("\n");

  it("maps non-empty paragraphs 1:1 with exact UTF-16 offsets", () => {
    const spans = buildParagraphSpans(sampleDoc);
    expect(spans).toHaveLength(3);
    expect(spans[0]!.paragraphIndex).toBe(0);
    expect(sampleDoc.slice(spans[0]!.from, spans[0]!.to)).toBe("海风吹过三号泊位，铁门吱呀作响。");
    expect(sampleDoc.slice(spans[1]!.from, spans[1]!.to)).toBe(
      "陈砚掏出黄铜怀表看了一眼，眉头微皱，空气仿佛凝固了。",
    );
    expect(sampleDoc.slice(spans[2]!.from, spans[2]!.to)).toBe(
      "周明远起身笑道：“今晚必须把货清掉。”",
    );
  });

  it("locates exact snippet substring inside target paragraph (stripping ellipsis)", () => {
    const range = locateDiagnosticRange(sampleDoc, {
      paragraphIndex: 1,
      snippet: "…眉头微皱，空气仿佛凝固了…",
    });
    expect(sampleDoc.slice(range.from, range.to)).toBe("眉头微皱，空气仿佛凝固了");
  });

  it("falls back to document-wide keyword search when paragraphIndex is omitted", () => {
    const range = locateDiagnosticRange(sampleDoc, {
      snippet: "「空气仿佛凝固」(1次)",
    });
    expect(sampleDoc.slice(range.from, range.to)).toBe("空气仿佛凝固");
  });

  it("maps replace and insert_after hunks accurately", () => {
    const replaceRange = locateHunkRange(sampleDoc, {
      mode: "replace",
      paragraphStart: 2,
      paragraphEnd: 2,
      beforeText: "周明远起身笑道：“今晚必须把货清掉。”",
    });
    expect(sampleDoc.slice(replaceRange.from, replaceRange.to)).toBe(
      "周明远起身笑道：“今晚必须把货清掉。”",
    );

    const insertRange = locateHunkRange(sampleDoc, {
      mode: "insert_after",
      paragraphStart: 0,
      paragraphEnd: 0,
      beforeText: "",
    });
    expect(insertRange.from).toBe(insertRange.to);
    expect(sampleDoc.slice(0, insertRange.anchorPos)).toBe("  海风吹过三号泊位，铁门吱呀作响。");
  });
});
