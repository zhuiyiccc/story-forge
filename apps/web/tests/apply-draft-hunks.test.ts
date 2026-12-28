import { describe, expect, it } from "vitest";
import { applyDraftRefineHunks } from "../src/utils/applyDraftHunks";

describe("applyDraftRefineHunks", () => {
  const sample = [
    "雨点砸在铁皮棚上，发出密集的闷响。",
    "陈砚把钥匙放进大衣口袋，抬头看了一眼林霜。",
    "林霜没有接话，只是把热茶推到了桌边。",
  ].join("\n\n");

  it("applies replace, insert_after, and delete hunks cleanly and supports partial selection", () => {
    const hunks = [
      {
        id: "h1",
        mode: "replace" as const,
        paragraphStart: 0,
        paragraphEnd: 0,
        beforeText: "雨点砸在铁皮棚上，发出密集的闷响。",
        afterText: "铁皮棚顶的雨声越来越密。",
        reason: "压缩开场",
      },
      {
        id: "h2",
        mode: "insert_after" as const,
        paragraphStart: 1,
        paragraphEnd: 1,
        beforeText: "陈砚把钥匙放进大衣口袋，抬头看了一眼林霜。",
        afterText: "屋里一时只剩下挂钟走动的轻响。",
        reason: "补停顿氛围",
      },
      {
        id: "h3",
        mode: "delete" as const,
        paragraphStart: 2,
        paragraphEnd: 2,
        beforeText: "林霜没有接话，只是把热茶推到了桌边。",
        afterText: "",
        reason: "删冗余结尾",
      },
    ];

    const full = applyDraftRefineHunks(sample, hunks);
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.nextBody).toBe(
        [
          "铁皮棚顶的雨声越来越密。",
          "陈砚把钥匙放进大衣口袋，抬头看了一眼林霜。",
          "屋里一时只剩下挂钟走动的轻响。",
        ].join("\n\n"),
      );
    }

    const partial = applyDraftRefineHunks(sample, hunks, new Set(["h1"]));
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.nextBody).toContain("铁皮棚顶的雨声越来越密。");
      expect(partial.nextBody).toContain("林霜没有接话，只是把热茶推到了桌边。");
    }
  });

  it("rejects stale hunks when the user manually edited the target paragraph", () => {
    const edited = sample.replace("铁皮棚上", "玻璃窗上");
    const res = applyDraftRefineHunks(edited, [
      {
        id: "h1",
        mode: "replace",
        paragraphStart: 0,
        paragraphEnd: 0,
        beforeText: "雨点砸在铁皮棚上，发出密集的闷响。",
        afterText: "改写后的第一段。",
      },
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("原文已被手改");
    }
  });
});
