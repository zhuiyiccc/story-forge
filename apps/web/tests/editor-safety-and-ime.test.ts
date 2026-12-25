import { describe, expect, it } from "vitest";
import {
  buildChapterDraftKey,
  buildDocDraftKey,
  buildNewChapterDraftKey,
  clearLocalDraft,
  loadLocalDraft,
  saveLocalDraft,
  type StorageLike,
} from "../src/utils/draftStorage";
import { isImeComposing } from "../src/utils/keyboard";

function createMemoryStorage(options?: { throwOnWrite?: boolean }): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key) {
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      if (options?.throwOnWrite) {
        throw new Error("QuotaExceededError");
      }
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

describe("isImeComposing keyboard guard", () => {
  it("detects active CJK IME composition on React and native keyboard events", () => {
    expect(isImeComposing({ nativeEvent: { isComposing: true, keyCode: 13 } })).toBe(true);
    expect(isImeComposing({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(isImeComposing({ nativeEvent: { isComposing: false, keyCode: 229 } })).toBe(true);
    expect(isImeComposing({ keyCode: 229 })).toBe(true);
  });

  it("allows normal Enter / Escape / Tab events outside IME composition", () => {
    expect(isImeComposing({ nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);
    expect(isImeComposing({ isComposing: false, keyCode: 27 })).toBe(false);
    expect(isImeComposing({})).toBe(false);
  });
});

describe("draftStorage local draft persistence", () => {
  it("builds distinct scoped keys for chapters, new chapters, and project docs", () => {
    const chKey = buildChapterDraftKey("fog-harbor", 3);
    const newChKey = buildNewChapterDraftKey("fog-harbor", 4);
    const worldKey = buildDocDraftKey("fog-harbor", "world_bible");
    const beats1 = buildDocDraftKey("fog-harbor", "chapter_beats", 1);
    const beats2 = buildDocDraftKey("fog-harbor", "chapter_beats", 2);

    expect(new Set([chKey, newChKey, worldKey, beats1, beats2]).size).toBe(5);
  });

  it("round-trips, overwrites, and clears local drafts cleanly", () => {
    const storage = createMemoryStorage();
    const key = buildChapterDraftKey("fog-harbor", 2);

    expect(loadLocalDraft(key, storage)).toBeNull();

    const saved = saveLocalDraft(
      key,
      {
        title: "冷链夜查（草稿）",
        body: "第一段未保存草稿。\n\n第二段未保存草稿。",
        savedAt: "2026-12-25T06:00:00.000Z",
      },
      storage,
    );
    expect(saved).not.toBeNull();

    const loaded = loadLocalDraft(key, storage);
    expect(loaded).toEqual({
      title: "冷链夜查（草稿）",
      body: "第一段未保存草稿。\n\n第二段未保存草稿。",
      savedAt: "2026-12-25T06:00:00.000Z",
    });

    clearLocalDraft(key, storage);
    expect(loadLocalDraft(key, storage)).toBeNull();
  });

  it("degrades gracefully on corrupt payloads or storage quota errors", () => {
    const corruptStorage = createMemoryStorage();
    const key = buildDocDraftKey("fog-harbor", "world_bible");
    corruptStorage.setItem(key, "{invalid-json");
    expect(loadLocalDraft(key, corruptStorage)).toBeNull();

    corruptStorage.setItem(key, JSON.stringify({ title: 123, body: null }));
    expect(loadLocalDraft(key, corruptStorage)).toBeNull();

    const fullStorage = createMemoryStorage({ throwOnWrite: true });
    expect(saveLocalDraft(key, { body: "正文草稿" }, fullStorage)).toBeNull();
  });
});
