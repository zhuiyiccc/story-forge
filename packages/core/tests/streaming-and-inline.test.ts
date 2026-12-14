import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  OpenAICompatibleGateway,
  ThinkBlockStreamFilter,
  cleanInlineRewriteOutput,
  createDefaultNovelConfig,
  locateSelectionSpan,
  rewriteParagraphSelection,
  type EngineEvent,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
} from "../src/index.js";

const serversToClose: http.Server[] = [];

afterEach(async () => {
  await Promise.all(
    serversToClose.splice(0).map(
      (srv) =>
        new Promise<void>((resolve) => {
          srv.close(() => resolve());
        }),
    ),
  );
});

async function startMockOpenAiServer(
  handler: (req: http.IncomingMessage, body: Record<string, unknown>, res: http.ServerResponse) => void,
): Promise<string> {
  const srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<
        string,
        unknown
      >;
      handler(req, parsed, res);
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
  serversToClose.push(srv);
  const addr = srv.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}/v1`;
}

describe("ThinkBlockStreamFilter & OpenAICompatibleGateway live streaming", () => {
  it("strips split <think>...</think> blocks cleanly across arbitrary chunk boundaries", () => {
    const filter = new ThinkBlockStreamFilter();
    const chunks = [
      "<thi",
      "nk>先梳理本章伏笔",
      "和人物站位</th",
      "ink>\n\n",
      "深秋的雨拍在铁皮棚顶上。",
      "陈砚收起提单，",
      "<think>补一个动作细节</think>",
      "转身走向三号泊位。",
    ];
    let visible = "";
    for (const c of chunks) {
      visible += filter.push(c);
    }
    visible += filter.flush();
    expect(visible).toBe("深秋的雨拍在铁皮棚顶上。陈砚收起提单，转身走向三号泊位。");
  });

  it("streams visible prose via onDelta while hiding <think> blocks and recording usage", async () => {
    let seenStreamFlag = false;
    const baseURL = await startMockOpenAiServer((_req, body, res) => {
      seenStreamFlag = Boolean(body.stream);
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      const sseChunks = [
        { choices: [{ delta: { reasoning_content: "内部推演过程。" }, finish_reason: null }] },
        { choices: [{ delta: { content: "<think>再确认一下时间线</think>\n" }, finish_reason: null }] },
        { choices: [{ delta: { content: "雨声沿着防波堤一路压过来，三号泊位的铁门半掩着。" }, finish_reason: null }] },
        { choices: [{ delta: { content: "陈砚把湿透的提单折成四折，塞进风衣内袋。" }, finish_reason: "stop" }] },
        {
          choices: [],
          usage: {
            prompt_tokens: 1200,
            completion_tokens: 180,
            prompt_cache_hit_tokens: 800,
          },
        },
      ];
      for (const item of sseChunks) {
        res.write(`data: ${JSON.stringify(item)}\n\n`);
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultNovelConfig({
      slug: "stream-test",
      title: "流式测试",
      genre: "都市悬疑",
      premise: "测试流式输出与缓存统计的样书。",
    });
    cfg.providers.deepseek = {
      baseURL,
      apiKeyEnv: "TEST_STREAM_KEY",
      pricingPer1M: { inputCacheHit: 0.1, inputCacheMiss: 0.5, output: 1.0 },
    };

    const events: EngineEvent[] = [];
    const gateway = new OpenAICompatibleGateway(cfg, { TEST_STREAM_KEY: "sk-test" }, (ev) =>
      events.push(ev),
    );

    const deltas: string[] = [];
    let lastAccumulated = "";
    const result = await gateway.complete({
      role: "writer",
      messages: [{ role: "user", content: "写一段开场" }],
      stream: true,
      onDelta: (delta, accumulated) => {
        deltas.push(delta);
        lastAccumulated = accumulated;
      },
    });

    expect(seenStreamFlag).toBe(true);
    expect(deltas.join("")).toBe(
      "雨声沿着防波堤一路压过来，三号泊位的铁门半掩着。陈砚把湿透的提单折成四折，塞进风衣内袋。",
    );
    expect(deltas.join("")).not.toContain("时间线");
    expect(lastAccumulated).toBe(result.content);
    expect(result.reasoningContent).toContain("内部推演过程");
    expect(result.reasoningContent).toContain("再确认一下时间线");
    expect(result.promptTokens).toBe(1200);
    expect(result.cacheHitTokens).toBe(800);
    expect(result.completionTokens).toBe(180);
    expect(events.some((e) => e.type === "llm_call_completed")).toBe(true);
  });

  it("gracefully retries without stream_options when a compatible endpoint rejects include_usage", async () => {
    let requestCount = 0;
    const baseURL = await startMockOpenAiServer((_req, body, res) => {
      requestCount += 1;
      if (body.stream_options) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Unknown parameter: stream_options.include_usage" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "兼容节点流式正文已成功返回。" }, finish_reason: "stop" }],
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultNovelConfig({
      slug: "stream-fallback",
      title: "兼容流式测试",
      genre: "都市悬疑",
      premise: "测试不支持 stream_options 时的优雅降级。",
    });
    cfg.providers.deepseek = { baseURL, apiKeyEnv: "TEST_STREAM_KEY" };

    const gateway = new OpenAICompatibleGateway(cfg, { TEST_STREAM_KEY: "sk-test" });
    let streamed = "";
    const result = await gateway.complete({
      role: "writer",
      messages: [{ role: "user", content: "继续写" }],
      stream: true,
      onDelta: (d) => {
        streamed += d;
      },
    });

    expect(requestCount).toBe(2);
    expect(streamed).toBe("兼容节点流式正文已成功返回。");
    expect(result.content).toBe("兼容节点流式正文已成功返回。");
  });
});

describe("Inline AI co-writing agent (inline-editor)", () => {
  it("locates exact spans with offset verification and trims accidental wrappers", () => {
    const body = "第一段开场。\n\n陈砚看着窗外的雨，没有说话。\n\n陈砚看着窗外的雨，没有说话。";
    const secondStart = body.lastIndexOf("陈砚看着窗外的雨，没有说话。");
    const span = locateSelectionSpan(
      body,
      "陈砚看着窗外的雨，没有说话。",
      secondStart,
      secondStart + "陈砚看着窗外的雨，没有说话。".length,
    );
    expect(span?.startOffset).toBe(secondStart);

    expect(
      cleanInlineRewriteOutput(
        "<think>思考</think>\n```markdown\n改写后：**陈砚**盯着玻璃上的雨痕，指节轻轻叩了叩桌面。\n```",
        "陈砚看着窗外的雨，没有说话。",
      ),
    ).toBe("陈砚盯着玻璃上的雨痕，指节轻轻叩了叩桌面。");
  });

  it("rewrites selected passage using lineEditor role with context and custom instructions", async () => {
    let capturedRequest: LLMCallRequest | undefined;
    const mockGateway: LLMGateway = {
      async complete(request: LLMCallRequest): Promise<LLMCallResult> {
        capturedRequest = request;
        return {
          content:
            "“单子上的章是干的，”陈砚用指腹抹过纸角，“可你鞋帮上还沾着冷库的白霜。”",
          model: "mock-editor",
          promptTokens: 320,
          cacheHitTokens: 0,
          completionTokens: 45,
          estimatedCostUsd: 0.0004,
          durationMs: 25,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 320,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 45,
        estimatedCostUsd: 0.0004,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const res = await rewriteParagraphSelection({
      gateway: mockGateway,
      chapterNumber: 2,
      chapterTitle: "停电四十分钟",
      genre: "都市悬疑",
      pov: "third_limited",
      worldBible: "雾港是冷链港口城市。",
      styleGuide: "短句克制，重细节。",
      characters: [
        {
          id: "char_chenyan",
          name: "陈砚",
          aliases: [],
          role: "protagonist",
          status: "alive",
          activityState: "active",
          location: "三号泊位",
          personalityCore: "冷静抠细节",
          speechStyle: "短句直给",
          voiceSamples: ["不喝茶，看单子。"],
          currentGoal: "查失窃轴承",
          inventory: [],
          archivedItems: [],
          coreFacts: [],
          knownFacts: [],
          relationships: {},
          lastAppearedChapter: 1,
        },
      ],
      contextBefore: "邵家栋把理货单推过桌面。",
      selectedText: "“这单子有问题。”陈砚说。",
      contextAfter: "邵家栋脸上的笑意淡了一寸。",
      action: "dialogue",
      instruction: "让陈砚直接点出冷库白霜的物证",
    });

    expect(capturedRequest?.role).toBe("lineEditor");
    expect(capturedRequest?.messages[1]?.content).toContain("打磨对白");
    expect(capturedRequest?.messages[1]?.content).toContain("冷库白霜");
    expect(res.rewrittenText).toContain("鞋帮上还沾着冷库的白霜");
    expect(res.wordCountAfter).toBeGreaterThan(res.wordCountBefore);
  });
});
