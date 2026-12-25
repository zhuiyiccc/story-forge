import { describe, expect, it } from "vitest";
import { mergeMissingChapterRanges } from "../src/offline/offlineSync";
import {
  appendLiveStreamDelta,
  finishLiveStreamPreview,
  getLiveStreamPreview,
  setLiveStreamPreview,
  subscribeLiveStreamPreview,
} from "../src/utils/liveStreamStore";

describe("Frontend live stream external store & offline range batching", () => {
  it("isolates high-frequency SSE token deltas inside liveStreamStore and enforces 60k window cap", () => {
    setLiveStreamPreview(null);
    let notifications = 0;
    const unsub = subscribeLiveStreamPreview(() => {
      notifications += 1;
    });

    setLiveStreamPreview({
      chapterNumber: 12,
      stage: "DRAFT",
      text: "",
      charCount: 0,
      streaming: true,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    appendLiveStreamDelta({
      chapterNumber: 12,
      stage: "DRAFT",
      delta: "第一段风雪夜。",
      accumulatedChars: 7,
      timestamp: "2026-01-01T00:00:01.000Z",
    });
    appendLiveStreamDelta({
      chapterNumber: 12,
      stage: "DRAFT",
      delta: "x".repeat(60_050),
      accumulatedChars: 60_057,
      timestamp: "2026-01-01T00:00:02.000Z",
    });
    finishLiveStreamPreview(60_057, "2026-01-01T00:00:03.000Z");

    const snap = getLiveStreamPreview();
    expect(snap?.chapterNumber).toBe(12);
    expect(snap?.streaming).toBe(false);
    expect(snap?.charCount).toBe(60_057);
    expect(snap?.text.length).toBe(60_000);
    expect(notifications).toBe(4);

    unsub();
    setLiveStreamPreview(null);
  });

  it("merges contiguous and near-contiguous missing offline chapters without re-fetching wide cached spans", () => {
    expect(mergeMissingChapterRanges([])).toEqual([]);
    expect(mergeMissingChapterRanges([1, 2, 3, 8, 950, 951, 955], 10)).toEqual([
      { start: 1, end: 8 },
      { start: 950, end: 955 },
    ]);
  });
});
