import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createDefaultNovelConfig,
  findMoneyTerms,
  isMoneyStory,
  rejectOnce,
  type CharacterState,
  type LLMGateway,
} from "../src/index.js";
import { findCastMoneyIssues } from "../src/agents/architect.js";
import { planChapterFrame } from "../src/agents/frame-planner.js";

const person = (name: string, role: CharacterState["role"], currentGoal: string, voice = "走，去看看。"): CharacterState => ({
  id: `char_${name}`,
  name,
  gender: "unknown",
  aliases: [],
  role,
  status: "alive",
  location: "天桥街",
  personalityCore: "嘴碎心细",
  speechStyle: "懒洋洋",
  voiceSamples: [voice],
  currentGoal,
  inventory: [],
  knownFacts: [],
  relationships: {},
  lastAppearedChapter: 0,
});


const config = (premise: string) =>
  createDefaultNovelConfig({
    slug: "money-test",
    title: "我导演了武道神话",
    genre: "东方玄幻 / 幕后流",
    premise,
    targetTotalChapters: 20,
    chaptersPerVolume: 20,
  });

const outline = {
  premise: "说书人得到造神剧本",
  theme: "命运",
  protagonistArc: "从幕后到台前",
  endingAnchor: "与造出的神对决",
  volumes: [
    { volumeNumber: 1, title: "造神", chapterRange: [1, 20] as [number, number], goal: "造神", climax: "擂台", keyTurningPoint: "失控" },
  ],
};

describe("money focus checks", () => {
  it("recognises money pressure without tripping on ordinary words", () => {
    expect(findMoneyTerms("还一半茶钱，挣够二十文钱")).not.toHaveLength(0);
    expect(findMoneyTerms("这小子欠揍，血债血偿，他登录账号写了一文章，两人对视")).toHaveLength(0);
  });

  it("stays out of the way when the author asks for a money story", () => {
    expect(isMoneyStory("你自行思考", "东方玄幻 / 幕后流")).toBe(false);
    expect(isMoneyStory("海港调查员追查冷链暗账")).toBe(true);
    expect(isMoneyStory("穿越古代开店经商")).toBe(true);
  });

  it("flags the cast that started the reported book", () => {
    const cast = [
      person("陈默", "protagonist", "挣够二十文钱，把茶钱先还一半"),
      person("柳三娘", "supporting", "把茶钱要回来，把份子钱凑齐"),
      person("苏凌霜", "supporting", "打听老板欠了几个月的工钱"),
      person("周长风", "supporting", "找一两个真正能打的苗子"),
    ];
    expect(findCastMoneyIssues(cast)).toHaveLength(2);
    expect(findCastMoneyIssues(cast, { heroMayChaseMoney: true })).toHaveLength(1);
    expect(findCastMoneyIssues([person("陈默", "protagonist", "查清底本上多出来的字"), cast[1]!])).toEqual([]);
  });

  it("rejects once and then lets the output through", () => {
    const schema = rejectOnce(z.object({ a: z.string() }), () => ["不行"]);
    expect(schema.safeParse({ a: "x" }).success).toBe(false);
    expect(schema.safeParse({ a: "x" }).success).toBe(true);
  });
});

describe("chapter frame", () => {
  const run = async (premise: string, recentSummaries: never[] | [{ chapterNumber: number; summary: string }]) => {
    const labels: string[] = [];
    const gateway = {
      complete: async (req: { label?: string }) => {
        labels.push(req.label ?? "");
        return {
          content: JSON.stringify({
            title: "天书",
            povCharacter: "陈默",
            featuredCharacters: ["陈默"],
            startLocation: "天桥街",
            start: labels.length === 1 ? "柳三娘催茶钱的算盘声一声响过一声。" : "说书摊前忽然来了个蒙眼的听客。",
            endLocation: "天桥街",
            end: "底本上浮出一行字。",
            outlineStep: "往本卷目标推进一步",
              beats: [1, 2, 3].map((n) => ({ place: "天桥街", who: ["陈默"], action: `陈默做第${n}件事`, obstacle: "有人阻拦", result: `第${n}件事办成` })),
              mustHappen: ["陈默发现底本的异样"],
            facts: ["陈默欠茶馆三个月茶钱未还。", "赵铁柱住在破庙。"],
          }),
        };
      },
    } as unknown as LLMGateway;
    const { beats } = await planChapterFrame({
      gateway,
      config: config(premise),
      bookOutline: outline,
      volumeOutline: { volumeNumber: 1, title: "造神", mainConflict: "造神", milestones: [], chapterSketches: [] },
      chapterNumber: 1,
      characters: [person("陈默", "protagonist", "查清底本")],
      directions: [],
      note: "陈默发现底本有异样",
      recentSummaries: recentSummaries as never,
    });
    return { beats, labels };
  };

  it("moves chapter one off the debt and drops it from the constraints", async () => {
    const { beats, labels } = await run("你自行思考", []);
    expect(labels).toHaveLength(2);
    expect(beats.openingBridge).toContain("蒙眼的听客");
    expect(beats.contextGrounding).toEqual(["赵铁柱住在破庙。"]);
  });

  it("keeps written debts as constraints later on, and leaves money stories alone", async () => {
    const later = await run("你自行思考", [{ chapterNumber: 1, summary: "陈默借了钱" }]);
    expect(later.beats.contextGrounding).toHaveLength(2);
    const money = await run("主角还债的故事", []);
    expect(money.labels).toHaveLength(1);
    expect(money.beats.contextGrounding).toHaveLength(2);
  });
});

describe("default writer model", () => {
  it("uses the larger DeepSeek model with room to think, and leaves other setups alone", () => {
    const make = (o: object) =>
      createDefaultNovelConfig({ slug: "m", title: "t", genre: "g", premise: "p", ...o }).models.writer;
    expect(make({})).toMatchObject({ model: "deepseek-v4-pro", thinking: true, maxTokens: 24576 });
    expect(make({ fastModel: "gpt-4.1" })).toMatchObject({ model: "gpt-4.1", thinking: false });
    expect(make({ baseURL: "https://proxy.example.com/v1" }).model).toBe("deepseek-chat");
    expect(make({ writerModel: "deepseek-chat" }).model).toBe("deepseek-chat");
  });
});
