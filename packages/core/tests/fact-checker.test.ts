import { describe, expect, it } from "vitest";
import { findFactConflicts } from "../src/agents/fact-checker.js";
import { dropPassedOnProps } from "../src/core/prop-ledger.js";
import type { LLMGateway } from "../src/llm/gateway.js";

// Invented chapter: the lantern and the clock contradict the ledger.
const body = [
  "傍晚的海风灌进码头，太阳还没落山。",
  "她拉开抽屉。银怀表压在信纸下。",
  "他把船桨扛上肩，又从钩子上取下那盏旧马灯点亮。",
  "老吴从兜里掏出一包薄荷糖。",
  "“你一出仓库我就跟着了。你看账本的时候我在门外站着。”",
  "“你哥在灯塔上。”",
  "老吴抽出一张船票，塞给她。",
].join("\n\n");
const answer = {
  uses: [
    { who: "林远", what: "船桨", quote: "他把船桨扛上肩", from: "F2", how: "" },
    { who: "林远", what: "银怀表", quote: "银怀表压在信纸下", from: "本章", how: "她拉开抽屉。" },
    { who: "林远", what: "旧马灯", quote: "又从钩子上取下那盏旧马灯点亮", from: "本章", how: "又从钩子上取下那盏旧马灯点亮" },
    { who: "林远", what: "鱼叉", quote: "他举起鱼叉", from: "无", how: "" },
    { who: "周宁", what: "船票", quote: "抽出一张船票，塞给她", from: "本章", how: "抽出一张船票，塞给她" },
    { who: "老吴", what: "薄荷糖", quote: "从兜里掏出一包薄荷糖", from: "本章", how: "从兜里掏出一包薄荷糖" },
  ],
  knows: [
    { who: "周宁", what: "看账本", quote: "你看账本的时候我在门外站着", from: "本章", how: "你一出仓库我就跟着了……我在门外站着" },
    { who: "周宁", what: "哥哥的下落", quote: "你哥在灯塔上", from: "无", how: "" },
    { who: "码头工人", what: "哥哥的下落", quote: "你哥在灯塔上。", from: "无", how: "" },
  ],
  opening: { quote: "傍晚的海风灌进码头", order: "earlier" },
  conflicts: [{ quote: "正文里没有的句子", record: "F2", problem: "编的" }],
};

const check = (value: unknown, verdicts: unknown[] = []) =>
  findFactConflicts({
    gateway: { complete: async (r: { label: string }) => ({
        content: JSON.stringify(r.label.startsWith("fact-confirm") ? { verdicts } : value),
      }) } as unknown as LLMGateway,
    chapterNumber: 5,
    body,
    records: [
      { id: "F1", text: "上一章结束时是第 1 天，深夜" },
      { id: "F2", text: "林远带着：船桨" },
    ],
    agreedChanges: [],
    leads: ["林远", "周宁"],
    people: ["林远", "周宁", "老吴"],
  });

describe("fact checker", () => {
  it("empties the old owner's pockets once an object has changed hands", () => {
    const people = () => [
      { name: "林远", aliases: [], inventory: ["船桨", "贝壳两块"] },
      { name: "小满", aliases: ["丫头"], inventory: ["贝壳"] },
    ];
    const prop = (...places: string[]) => [
      { item: "贝壳", unit: "块", holdings: places.map((place) => ({ place, count: 1 })), updatedAtChapter: 6 },
    ];
    const moved = people();
    dropPassedOnProps(moved, prop("丫头怀中"));
    expect(moved.map((c) => c.inventory)).toEqual([["船桨"], ["贝壳"]]);
    const unclear = people();
    dropPassedOnProps(unclear, prop("小满怀中", "窗台"));
    expect(unclear).toEqual(people());
  });

  it("reports only what neither the ledger nor the chapter explains", async () => {
    expect((await check(answer)).map((c) => c.problem)).toEqual([
      "林远用了「旧马灯」，没写从哪来",
      "周宁知道「哥哥的下落」，没写怎么知道的",
      "时间倒回去了",
    ]);
    // The second reader drops what can be true on both sides; what it skips stays.
    expect(await check(answer, [{ n: 1, bothTrue: true }, { n: 2, bothTrue: false }])).toHaveLength(2);
    expect(await check({ opening: { quote: "傍晚的海风灌进码头", order: "later" } })).toEqual([]);
  });
});
