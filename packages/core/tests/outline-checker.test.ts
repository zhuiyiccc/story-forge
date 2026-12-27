import { describe, expect, it } from "vitest";
import {
  ChapterBeatsSchema,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
  formatPropTracksForPrompt,
  generateChapterBeats,
  validatePropTracks,
  type LLMCallRequest,
  type LLMGateway,
  type PropTrack,
} from "../src/index.js";

const track = (states: Array<[number, Record<string, number>, number?]>): PropTrack => ({
  item: "碎铁片",
  unit: "块",
  states: states.map(([afterBeat, places, totalChange = 0]) => ({
    afterBeat,
    totalChange,
    holdings: Object.entries(places).map(([place, count]) => ({ place, count })),
  })),
});

const good = track([[0, { 陆沉: 4 }], [2, { 陆沉: 2, 瘦高个: 2 }]]);
/** Regression: 4 shards, 2 sold, yet 3 hidden and 1 on the table. */
const bad = track([[0, { 陆沉: 4 }], [2, { 瘦高个: 2, 炕洞: 3, 桌上: 1 }]]);

const beats = (propTracks: PropTrack[], delta = "卖出两块碎片") => ({
  chapterNumber: 1,
  volumeNumber: 1,
  title: "假地图",
  povCharacter: "陆沉",
  openingType: "action",
  endingType: "reveal",
  conflictPattern: "试探",
  featuredCharacters: ["陆沉"],
  propTracks,
  beats: [1, 2].map((order) => ({
    order,
    sceneLocation: "镇东",
    characters: ["陆沉"],
    action: "用假拼法试探对方底细",
    delta: `${delta}，局势发生变化`,
  })),
  targetWordRange: [2000, 3200],
});

function run(replies: { outline: unknown[]; check: unknown[] }) {
  const calls: LLMCallRequest[] = [];
  const gateway: LLMGateway = {
    async complete(req) {
      calls.push(req);
      const queue = req.label?.startsWith("outline-check:") ? replies.check : replies.outline;
      const reply = queue.shift();
      if (reply === undefined) throw new Error(`Unexpected call: ${req.label}`);
      if (reply instanceof Error) throw reply;
      return {
        content: JSON.stringify(reply),
        model: "mock",
        promptTokens: 0,
        cacheHitTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        durationMs: 0,
      };
    },
    getUsage: () => ({ totalPromptTokens: 0, totalCacheHitTokens: 0, totalCompletionTokens: 0, estimatedCostUsd: 0 }),
    loadUsage: () => {},
    setEventListener: () => {},
  };
  const config = createDefaultNovelConfig({ slug: "t", title: "t", genre: "仙侠", premise: "p" });
  config.style.craft.outlinerBakeoff = "off";
  const result = generateChapterBeats({
    gateway,
    config,
    worldBible: "世界观",
    styleGuide: "文风",
    bookOutline: { premise: "p", theme: "t", protagonistArc: "a", endingAnchor: "e", volumes: [] },
    volumeOutline: {
      volumeNumber: 1,
      title: "卷一",
      goal: "g",
      mainConflict: "c",
      chapterSketches: [],
      milestones: [],
    } as never,
    volumeSummaries: [],
    worldLedger: createEmptyWorldLedger(),
    chapterNumber: 1,
    timeline: { currentDay: 1, currentTimeOfDay: "夜", recentEvents: [] } as never,
    characters: [],
    foreshadowing: [],
    recentSummaries: [],
  });
  return { calls, result };
}
const conflict = { beatOrders: [2], problem: "给出两块后仍剩三块", fix: "改为剩两块" };
const labels = (calls: LLMCallRequest[]) => calls.map((c) => c.label);

describe("outline consistency check", () => {
  it("accepts conserved transfers and declared changes, and rejects totals that do not add up", () => {
    expect(validatePropTracks([good], 2)).toEqual([]);
    expect(validatePropTracks([track([[0, { 陆沉: 1 }], [1, { 陆沉: 4 }, 3]])], 2)).toEqual([]);
    expect(validatePropTracks([bad], 2).join()).toContain("应为 4块");
    expect(validatePropTracks([track([[1, { 陆沉: 4 }]])], 2).join()).toContain("afterBeat=0");
    expect(validatePropTracks([track([[0, { 陆沉: 4 }], [3, { 陆沉: 4 }]])], 2).join()).toContain("超出");
  });

  it("shows the prop table to the Writer", () => {
    expect(formatPropTracksForPrompt([good])).toContain("第2拍后：陆沉 2块、瘦高个 2块");
    expect(formatPropTracksForPrompt([])).toBe("");
  });

  it("sends arithmetic errors back to the Outliner without spending a check call on them", async () => {
    const { calls, result } = run({ outline: [beats([bad]), beats([good])], check: [{ conflicts: [] }] });
    expect((await result).beats.propTracks).toEqual([good]);
    expect(labels(calls)).toEqual([
      "outliner:ch-1",
      "outliner:ch-1:semantic-repair-1",
      "outline-check:ch-1",
    ]);
  });

  it("does not pay for a re-check after repairing a lone contradiction", async () => {
    const { calls, result } = run({
      outline: [beats([good]), beats([good], "改正后")],
      check: [{ conflicts: [conflict] }],
    });
    const { beats: saved } = await result;
    expect(saved.beats[0]?.delta).toContain("改正后");
    expect(saved.unresolvedConflicts).toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it("repairs several contradictions once, then re-checks", async () => {
    const { calls, result } = run({
      outline: [beats([good]), beats([good], "改正后")],
      check: [{ conflicts: [conflict, conflict] }, { conflicts: [] }],
    });
    const res = await result;
    expect(res.beats.beats[0]?.delta).toContain("改正后");
    expect(res.beats.unresolvedConflicts).toBeUndefined();
    expect(calls[2]?.messages.at(-1)?.content).toContain(conflict.problem);
    expect(calls).toHaveLength(4);
  });

  it("reports contradictions that survive the repair", async () => {
    const { result } = run({
      outline: [beats([good]), beats([good])],
      check: [{ conflicts: [conflict, conflict] }, { conflicts: [conflict] }],
    });
    const { beats: saved } = await result;
    expect(ChapterBeatsSchema.parse(saved).unresolvedConflicts).toEqual([conflict]);
  });

  it("asks the Outliner to merge beats when it exceeds the limit", async () => {
    const base = beats([]);
    const long = { ...base, beats: Array.from({ length: 7 }, (_, i) => ({ ...base.beats[0], order: i + 1 })) };
    const { calls, result } = run({ outline: [long, base], check: [{ conflicts: [] }] });
    expect((await result).beats.beats).toHaveLength(2);
    expect(calls[0]?.messages.at(-1)?.content).toContain("绝不超过 6 拍");
    expect(calls[1]?.label).toBe("outliner:ch-1:semantic-repair-1");
    expect(calls[1]?.messages.at(-1)?.content).toContain("请合并相邻的次要节拍");
  });

  it("continues when the check answers off-format, but propagates gateway failures", async () => {
    const offFormat = run({ outline: [beats([good])], check: [{ ok: true }, { ok: true }] });
    expect(ChapterBeatsSchema.safeParse((await offFormat.result).beats).success).toBe(true);
    const aborted = run({ outline: [beats([good])], check: [new Error("LLM request aborted")] });
    await expect(aborted.result).rejects.toThrow("aborted");
  });
});
