import { describe, expect, it } from "vitest";
import {
  refineDraftWithChat,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
  type UsageStats,
} from "../src/index.js";

function createMockGateway(responder: (req: LLMCallRequest) => string): LLMGateway {
  let usage: UsageStats = {
    totalPromptTokens: 0,
    totalCacheHitTokens: 0,
    completionTokens: 0,
    totalCompletionTokens: 0,
    estimatedCostUsd: 0,
  } as UsageStats;
  return {
    getUsage: () => ({ ...usage }),
    loadUsage: (u) => {
      usage = { ...u };
    },
    setEventListener: () => {},
    async complete(req: LLMCallRequest): Promise<LLMCallResult> {
      const content = responder(req);
      usage.totalPromptTokens += 100;
      usage.totalCompletionTokens += 60;
      usage.estimatedCostUsd += 0.0002;
      return {
        content,
        model: req.routeOverride?.model ?? "mock-line-editor",
        promptTokens: 100,
        cacheHitTokens: 0,
        completionTokens: 60,
        estimatedCostUsd: 0.0002,
        durationMs: 5,
      };
    },
  };
}

describe("refineDraftWithChat", () => {
  const draftBody = [
    "夜雨下得又冷又急，码头仓库的铁门半掩着。",
    "陈砚走到桌前，把箱单甩在木桌上说：“你到底什么时候把货单换了？”",
    "林霜笑了笑，没有急着回答，而是把茶杯往他那边推了推。",
  ].join("\n\n");

  const baseInput = {
    chapterNumber: 3,
    chapterTitle: "暗账对峙",
    genre: "都市悬疑",
    pov: "third_limited",
    worldBible: "雾港是一个被走私集团控制的旧码头城市。",
    styleGuide: "短句克制，重动作与潜台词。",
    characters: [
      {
        id: "char_chenyan",
        name: "陈砚",
        gender: "male" as const,
        aliases: [],
        role: "protagonist" as const,
        status: "alive" as const,
        location: "二号仓库",
        personalityCore: "冷静多疑",
        speechStyle: "简短直逼要害",
        voiceSamples: ["别绕弯子，单子呢？"],
        currentGoal: "追查箱单",
        inventory: ["备用手电"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 2,
      },
    ],
    recentSummaries: [],
    body: draftBody,
  };

  it("supports multi-turn discussion without modifying prose when edits is empty", async () => {
    let seenMessages: LLMCallRequest["messages"] = [];
    const gateway = createMockGateway((req) => {
      seenMessages = req.messages;
      return JSON.stringify({
        reply: "目前第二段的质问稍微直白了一点，可以让陈砚先亮出异常编号再逼问。",
        edits: [],
      });
    });

    const res = await refineDraftWithChat({
      ...baseInput,
      gateway,
      messages: [
        { role: "user", content: "先帮我诊断一下这一章的对峙节奏" },
        { role: "assistant", content: "开头氛围不错，但第二段摊牌略早。" },
        { role: "user", content: "具体说说第二段怎么调整更好，先别改正文" },
      ],
    });

    expect(res.reply).toContain("异常编号");
    expect(res.hunks).toEqual([]);
    expect(res.previewBody).toBe(draftBody);
    // Preserves prior conversation turns before the latest live-draft user prompt
    expect(seenMessages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  });

  it("produces sanitized 0-based paragraph hunks, locates selection, and strips formatting noise", async () => {
    let latestPrompt = "";
    const gateway = createMockGateway((req) => {
      latestPrompt = req.messages.at(-1)!.content;
      return JSON.stringify({
        reply: "已收紧第二段台词语气，并删去了冗余的过渡细节。",
        edits: [
          {
            mode: "replace",
            paragraphStart: 2,
            paragraphEnd: 2,
            afterText: "[P2] 陈砚把折角的箱单按在木桌上，**压低声音**：“三号仓的印章，是谁盖的？”",
            reason: "台词更贴合陈砚声线",
          },
          {
            // Overlapping edit on paragraph 2 should be safely dropped
            mode: "replace",
            paragraphStart: 2,
            paragraphEnd: 3,
            afterText: "会被忽略的重叠改写",
            reason: "重叠",
          },
          {
            mode: "insert_after",
            paragraphStart: 3,
            paragraphEnd: 3,
            afterText: "门外突然传来铁链拖地的声音。",
            reason: "加强结尾钩子",
          },
        ],
      });
    });

    const selectedText = "把箱单甩在木桌上";
    const start = draftBody.indexOf(selectedText);
    const res = await refineDraftWithChat({
      ...baseInput,
      gateway,
      messages: [{ role: "user", content: "把选中的这段改得克制一些，结尾再加一点悬念" }],
      selectedText,
      selectionStart: start,
      selectionEnd: start + selectedText.length,
    });

    expect(latestPrompt).toContain("位于 P2");
    expect(latestPrompt).toContain("把箱单甩在木桌上");
    expect(res.hunks).toHaveLength(2);
    expect(res.hunks[0]).toMatchObject({
      mode: "replace",
      paragraphStart: 1,
      paragraphEnd: 1,
      beforeText: "陈砚走到桌前，把箱单甩在木桌上说：“你到底什么时候把货单换了？”",
      afterText: "陈砚把折角的箱单按在木桌上，压低声音：“三号仓的印章，是谁盖的？”",
    });
    expect(res.hunks[1]).toMatchObject({
      mode: "insert_after",
      paragraphStart: 2,
      paragraphEnd: 2,
      afterText: "门外突然传来铁链拖地的声音。",
    });
    expect(res.previewBody).toContain("三号仓的印章，是谁盖的？");
    expect(res.previewBody).toContain("门外突然传来铁链拖地的声音。");
    expect(res.previewBody).not.toContain("[P2]");
    expect(res.previewBody).not.toContain("**");
  });
});
