import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  UnsupportedToolsError,
  applyChapterHunks,
  applyChatProposal,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  executeChatToolCall,
  getChatToolDefinitions,
  isUnsupportedToolsError,
  restoreChatCheckpoint,
  runNovelChatTurn,
  type ChatSession,
  type ChatStreamEvent,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
} from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function seedNovel(): Promise<FileSystemNovelRepository> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ide-chat-"));
  tempDirs.push(dir);
  const repo = new FileSystemNovelRepository(dir);
  await repo.initStructure();

  const cfg = createDefaultNovelConfig({
    slug: "ide-test",
    title: "墨港密卷",
    genre: "都市悬疑",
    premise: "港口调查员追查失窃密卷的故事。",
    targetTotalChapters: 10,
    chaptersPerVolume: 5,
  });
  await repo.writeConfig(cfg);
  await repo.writeWorldBible("# 世界观\n\n墨港实行严格的封港与签单制度。");
  await repo.writeStyleGuide("# 文风\n\n短句利落，克制写实。");
  await repo.writeBookOutline({
    premise: cfg.premise,
    theme: "真相与代价",
    protagonistArc: "层层掘进",
    endingAnchor: "密卷曝光",
    volumes: [
      {
        volumeNumber: 1,
        title: "第一卷 暗潮",
        chapterRange: [1, 5],
        goal: "查清冷库失窃",
        climax: "码头对质",
        keyTurningPoint: "提单反转",
      },
    ],
  });
  await repo.writeCharacters([
    {
      id: "char_chen",
      name: "陈砚",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "三号泊位",
      personalityCore: "冷静敏锐",
      speechStyle: "短句直给",
      voiceSamples: ["看底单。"],
      currentGoal: "查明密卷下落",
      inventory: ["黄铜怀表", "公估函"],
      coreFacts: ["资深调查员"],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 1,
    },
  ]);
  await repo.writeForeshadowing([]);
  await repo.writeCanonicalFacts([]);
  await repo.writeTimeline({ currentDay: 1, timeOfDay: "夜", seasonOrDate: "秋", recentEvents: [] });
  await repo.writeChapterText(
    1,
    "雾夜提单",
    [
      "海风吹过三号泊位，铁门吱呀作响。",
      "陈砚掏出黄铜怀表看了一眼，时针刚过十一点。",
      "邵家栋合上文件夹，笑了笑说今晚没有这批货。",
    ].join("\n\n"),
  );
  await repo.writeChapterSummaries([
    {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "雾夜提单",
      wordCount: 72,
      openingType: "detail",
      endingType: "hook_dialogue",
      conflictPattern: "试探",
      summary: "陈砚夜访三号泊位核对提单，邵家栋矢口否认。",
      keyEvents: ["夜访三号泊位"],
      unresolvedThreads: ["提单去向"],
    },
  ]);
  await repo.rebuildSearchIndex();
  return repo;
}

function makeEmptySession(): ChatSession {
  const now = new Date().toISOString();
  return {
    id: "chat_test_1",
    title: "新对话",
    mode: "edit",
    messages: [],
    proposals: [],
    createdAt: now,
    updatedAt: now,
  };
}

describe("Novel IDE Chat core engine", () => {
  it("isolates tool permissions across ask / edit / agent modes", () => {
    const askNames = getChatToolDefinitions("ask").map((t) => t.function.name);
    const editNames = getChatToolDefinitions("edit").map((t) => t.function.name);
    const agentNames = getChatToolDefinitions("agent").map((t) => t.function.name);

    expect(askNames).toContain("search_novel_history");
    expect(askNames).toContain("read_chapter");
    expect(askNames).not.toContain("propose_chapter_edit");
    expect(askNames).not.toContain("propose_memory_update");

    expect(editNames).toContain("propose_chapter_edit");
    expect(editNames).toContain("propose_bible_edit");
    expect(editNames).not.toContain("propose_memory_update");

    expect(agentNames).toContain("propose_chapter_edit");
    expect(agentNames).toContain("propose_beats_update");
    expect(agentNames).toContain("propose_memory_update");
  });

  it("applies chapter hunks cleanly including partial selection and descending order", () => {
    const body = ["第一段原文。", "第二段原文。", "第三段原文。"].join("\n\n");
    const hunks = [
      {
        id: "h1",
        mode: "replace" as const,
        paragraphStart: 0,
        paragraphEnd: 0,
        beforeText: "第一段原文。",
        afterText: "第一段改写后。",
      },
      {
        id: "h2",
        mode: "insert_after" as const,
        paragraphStart: 1,
        paragraphEnd: 1,
        beforeText: "",
        afterText: "第二段后插入的新段落。",
      },
      {
        id: "h3",
        mode: "delete" as const,
        paragraphStart: 2,
        paragraphEnd: 2,
        beforeText: "第三段原文。",
        afterText: "",
      },
    ];

    const allApplied = applyChapterHunks(body, hunks);
    expect(allApplied).toBe("第一段改写后。\n\n第二段原文。\n\n第二段后插入的新段落。");

    const partialApplied = applyChapterHunks(body, hunks, ["h1"]);
    expect(partialApplied).toBe("第一段改写后。\n\n第二段原文。\n\n第三段原文。");
  });

  it("runs multi-round tool calling, creates an edit proposal, applies with checkpoint, and restores", async () => {
    const repo = await seedNovel();
    let callCount = 0;
    const events: ChatStreamEvent[] = [];

    const mockGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        callCount += 1;
        if (callCount === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "tc_1",
                type: "function",
                function: {
                  name: "search_novel_history",
                  arguments: JSON.stringify({ keywords: ["黄铜怀表"] }),
                },
              },
              {
                id: "tc_2",
                type: "function",
                function: {
                  name: "propose_chapter_edit",
                  arguments: JSON.stringify({
                    chapterNumber: 1,
                    summary: "增强第二段怀表细节描写",
                    hunks: [
                      {
                        mode: "replace",
                        paragraphStart: 1,
                        paragraphEnd: 1,
                        afterText: "陈砚拇指弹开黄铜怀表的表盖，泛青的夜光指针刚过十一点零五。",
                        reason: "加强动作与画面感",
                      },
                    ],
                  }),
                },
              },
            ],
            model: "mock-chat",
            promptTokens: 200,
            cacheHitTokens: 50,
            completionTokens: 80,
            estimatedCostUsd: 0.0004,
            durationMs: 12,
          };
        }

        const text = "已检索前文并为你生成第 1 章第 2 段的精修提案，请审阅 Diff 后点击应用。";
        req.onDelta?.(text, text);
        return {
          content: text,
          model: "mock-chat",
          promptTokens: 320,
          cacheHitTokens: 100,
          completionTokens: 40,
          estimatedCostUsd: 0.0003,
          durationMs: 10,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 520,
        totalCacheHitTokens: 150,
        totalCompletionTokens: 120,
        estimatedCostUsd: 0.0007,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const session = makeEmptySession();
    const res = await runNovelChatTurn({
      repo,
      gateway: mockGateway,
      session,
      userText: "帮我查一下黄铜怀表，并把第1章第2段改得更有画面感",
      mode: "edit",
      contextRefs: [{ kind: "chapter", chapterNumber: 1, label: "雾夜提单" }],
      activeChapterNumber: 1,
      onEvent: (ev) => events.push(ev),
    });

    expect(callCount).toBe(2);
    expect(res.newProposals).toHaveLength(1);
    expect(res.assistantMessage.toolTraces).toHaveLength(2);
    expect(events.some((e) => e.type === "chat_tool_start")).toBe(true);
    expect(events.some((e) => e.type === "chat_proposal")).toBe(true);
    expect(events.some((e) => e.type === "chat_done")).toBe(true);

    // Verify proposal was NOT silently applied yet
    const beforeBody = await repo.readChapterText(1);
    expect(beforeBody).toContain("陈砚掏出黄铜怀表看了一眼");

    // Apply proposal & verify chapter, diff, and checkpoint
    const applied = await applyChatProposal({
      repo,
      sessionId: session.id,
      proposal: res.newProposals[0]!,
    });
    expect(applied.proposal.status).toBe("applied");
    expect(applied.checkpoint.id).toBeTruthy();

    const afterBody = await repo.readChapterText(1);
    expect(afterBody).toContain("泛青的夜光指针刚过十一点零五");

    const diffRecord = await repo.readChapterDiff(1);
    expect(diffRecord?.source).toBe("ai_chat");

    // Restore checkpoint & verify full rollback
    const restored = await restoreChatCheckpoint(repo, applied.checkpoint);
    expect(restored.restoredAt).toBeTruthy();
    const rolledBackBody = await repo.readChapterText(1);
    expect(rolledBackBody).toContain("陈砚掏出黄铜怀表看了一眼");
    expect(rolledBackBody).not.toContain("泛青的夜光指针");
  });

  it("gracefully degrades when upstream model does not support tools", async () => {
    const repo = await seedNovel();
    const events: ChatStreamEvent[] = [];
    let attempts = 0;

    const degradingGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        attempts += 1;
        if (req.tools && req.tools.length > 0) {
          throw new UnsupportedToolsError("400: This model does not support function calling tools");
        }
        const reply = "降级模式下的纯文本分析答复。";
        req.onDelta?.(reply, reply);
        return {
          content: reply,
          model: "legacy-model",
          promptTokens: 100,
          cacheHitTokens: 0,
          completionTokens: 20,
          estimatedCostUsd: 0.0001,
          durationMs: 8,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 100,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 20,
        estimatedCostUsd: 0.0001,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    expect(
      isUnsupportedToolsError({
        status: 400,
        message: "Invalid parameter: tools is not supported by this model",
      }),
    ).toBe(true);

    const res = await runNovelChatTurn({
      repo,
      gateway: degradingGateway,
      session: makeEmptySession(),
      userText: "帮我分析一下第1章节奏",
      mode: "ask",
      onEvent: (ev) => events.push(ev),
    });

    expect(attempts).toBe(2);
    expect(res.assistantMessage.degradedReason).toContain("不支持 Function Calling");
    expect(events.some((e) => e.type === "chat_degraded")).toBe(true);
    expect(res.assistantMessage.content).toContain("降级模式下的纯文本分析答复");
  });

  it("supports multi-chapter coordinated proposals with atomic checkpoint and full rollback", async () => {
    const repo = await seedNovel();
    // Seed Chapter 2 alongside Chapter 1
    await repo.writeChapterText(
      2,
      "港湾暗流",
      "第2章第一段：陈砚拎着黄铜怀表走进旧货市场。\n\n第2章第二段：老周压低声音提醒他当心码头的眼睛。",
    );
    await repo.appendChapterSummary({
      chapterNumber: 2,
      volumeNumber: 1,
      title: "港湾暗流",
      wordCount: 44,
      openingType: "action",
      endingType: "reveal",
      emotionalBeat: "reversal",
      conflictPattern: "信息交换",
      summary: "陈砚带着怀表探访旧货市场。",
      keyEvents: ["与老周接头"],
      unresolvedThreads: [],
    });

    // Permission check: blocked in ask & edit modes, allowed in agent mode
    const blocked = await executeChatToolCall({
      repo,
      toolName: "propose_multi_chapter_edit",
      rawArgs: JSON.stringify({ summary: "跨章替换", edits: [] }),
      mode: "edit",
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.resultSummary).toContain("权限拦截");

    const built = await executeChatToolCall({
      repo,
      toolName: "propose_multi_chapter_edit",
      rawArgs: JSON.stringify({
        summary: "将两章中的黄铜怀表统一改为鎏金罗盘",
        edits: [
          {
            chapterNumber: 1,
            hunks: [
              {
                mode: "replace",
                paragraphStart: 1,
                paragraphEnd: 1,
                afterText: "陈砚掏出鎏金罗盘看了一眼，指针停在十一点零五。",
                reason: "统一核心信物名称",
              },
            ],
          },
          {
            chapterNumber: 2,
            hunks: [
              {
                mode: "replace",
                paragraphStart: 0,
                paragraphEnd: 0,
                afterText: "第2章第一段：陈砚拎着鎏金罗盘走进旧货市场。",
                reason: "同步修改第2章信物称呼",
              },
            ],
          },
        ],
      }),
      mode: "agent",
    });

    expect(built.ok).toBe(true);
    expect(built.proposal?.payload.target).toBe("multi_chapter");
    if (!built.proposal || built.proposal.payload.target !== "multi_chapter") {
      throw new Error("Expected multi_chapter proposal");
    }
    expect(built.proposal.payload.chapters).toHaveLength(2);

    const applied = await applyChatProposal({
      repo,
      sessionId: "sess_multi",
      proposal: built.proposal,
    });
    expect(applied.proposal.status).toBe("applied");
    expect(applied.checkpoint.target).toBe("multi_chapter");
    expect(applied.checkpoint.multiChapterSnapshots).toHaveLength(2);
    expect(applied.updatedChapters).toHaveLength(2);

    expect(await repo.readChapterText(1)).toContain("鎏金罗盘");
    expect(await repo.readChapterText(2)).toContain("鎏金罗盘");

    // Roll back both chapters atomically from the single checkpoint
    const restored = await restoreChatCheckpoint(repo, applied.checkpoint);
    expect(restored.restoredAt).toBeTruthy();
    expect(await repo.readChapterText(1)).toContain("黄铜怀表");
    expect(await repo.readChapterText(2)).toContain("黄铜怀表");
  });
});
