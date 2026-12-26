import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
} from "@story-forge/core";
import { createServerApp } from "../src/app.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function seedChatNovel(rootDir: string, slug: string): Promise<void> {
  const repo = new FileSystemNovelRepository(path.join(rootDir, slug));
  await repo.initStructure();
  const cfg = createDefaultNovelConfig({
    slug,
    title: "服务端对话测试书",
    genre: "都市悬疑",
    premise: "用于验证 Novel IDE 对话与提案审批 API 的测试项目。",
    targetTotalChapters: 10,
    chaptersPerVolume: 5,
  });
  await repo.writeConfig(cfg);
  await repo.writeWorldBible("# 世界观\n\n一座海港城市。");
  await repo.writeStyleGuide("# 文风\n\n克制写实。");
  await repo.writeBookOutline({
    premise: cfg.premise,
    theme: "真相",
    protagonistArc: "成长",
    endingAnchor: "水落石出",
    volumes: [
      {
        volumeNumber: 1,
        title: "第一卷",
        chapterRange: [1, 5],
        goal: "查案",
        climax: "对质",
        keyTurningPoint: "反转",
      },
    ],
  });
  await repo.writeCharacters([
    {
      id: "char_dead",
      name: "周明远",
      gender: "male",
      aliases: [],
      role: "supporting",
      status: "dead",
      location: "旧码头",
      personalityCore: "谨慎",
      speechStyle: "简短",
      voiceSamples: ["按规矩办。"],
      currentGoal: "无",
      inventory: [],
      coreFacts: ["已故"],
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
    "开端",
    "第一段原始正文，雨点敲打在码头铁门上。\n\n周明远起身笑道：“这批货今晚必须出港。”",
  );
  await repo.writeChapterSummaries([
    {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "开端",
      wordCount: 40,
      openingType: "detail",
      endingType: "hook_dialogue",
      conflictPattern: "试探",
      summary: "雨夜码头冲突。",
      keyEvents: ["雨夜码头"],
      unresolvedThreads: [],
    },
  ]);
  await repo.rebuildSearchIndex();
}

describe("Server IDE Chat & Diagnostics Routes", () => {
  it("handles chat CRUD, SSE streaming tool proposal, apply, checkpoint undo, and combined diagnostics", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-chat-routes-"));
    tempDirs.push(tmpDir);
    const novelsRootDir = path.join(tmpDir, "novels");
    await fs.mkdir(novelsRootDir, { recursive: true });
    await seedChatNovel(novelsRootDir, "chat-demo");

    let round = 0;
    const mockGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        round += 1;
        if (round === 1) {
          return {
            content: "",
            toolCalls: [
              {
                id: "call_edit_1",
                type: "function",
                function: {
                  name: "propose_chapter_edit",
                  arguments: JSON.stringify({
                    chapterNumber: 1,
                    summary: "润色第一段雨夜氛围",
                    hunks: [
                      {
                        mode: "replace",
                        paragraphStart: 0,
                        paragraphEnd: 0,
                        afterText: "第一段润色正文，暴雨斜打在生锈的码头铁门上，溅起一层白雾。",
                      },
                    ],
                  }),
                },
              },
            ],
            model: "mock-ide",
            promptTokens: 120,
            cacheHitTokens: 0,
            completionTokens: 50,
            estimatedCostUsd: 0.0002,
            durationMs: 5,
          };
        }
        const text = "已生成第 1 章第 1 段修改提案。";
        req.onDelta?.(text, text);
        return {
          content: text,
          model: "mock-ide",
          promptTokens: 180,
          cacheHitTokens: 60,
          completionTokens: 25,
          estimatedCostUsd: 0.0001,
          durationMs: 4,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 300,
        totalCacheHitTokens: 60,
        totalCompletionTokens: 75,
        estimatedCostUsd: 0.0003,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const app = createServerApp({
      novelsRootDir,
      env: {},
      gatewayFactory: () => mockGateway,
    });

    // 1. Model options
    const modelsRes = await app.request("/api/novels/chat-demo/chats/models");
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as { options: Array<{ id: string }> };
    expect(modelsJson.options.length).toBeGreaterThan(0);

    // 2. Create session
    const createRes = await app.request("/api/novels/chat-demo/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "edit" }),
    });
    expect(createRes.status).toBe(201);
    const { session } = (await createRes.json()) as { session: { id: string } };

    // 3. Stream message with proposal creation
    const msgRes = await app.request(`/api/novels/chat-demo/chats/${session.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "把第1章第一段改得更有雨夜压迫感",
        mode: "edit",
        activeChapterNumber: 1,
      }),
    });
    expect(msgRes.status).toBe(200);
    const sseText = await msgRes.text();
    expect(sseText).toContain("event: chat_meta");
    expect(sseText).toContain("event: chat_proposal");
    expect(sseText).toContain("event: chat_done");

    // 4. Read session & find proposal
    const getRes = await app.request(`/api/novels/chat-demo/chats/${session.id}`);
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      session: { proposals: Array<{ id: string; status: string }> };
    };
    expect(getJson.session.proposals).toHaveLength(1);
    const propId = getJson.session.proposals[0]!.id;

    // 5. Apply proposal
    const applyRes = await app.request(
      `/api/novels/chat-demo/chats/${session.id}/proposals/${propId}/apply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as {
      ok: boolean;
      checkpoint: { id: string };
      updatedChapter: { body: string };
    };
    expect(applyJson.updatedChapter.body).toContain("暴雨斜打在生锈的码头铁门上");

    // 6. Restore checkpoint
    const restoreRes = await app.request(
      `/api/novels/chat-demo/chats/${session.id}/checkpoints/${applyJson.checkpoint.id}/restore`,
      { method: "POST" },
    );
    expect(restoreRes.status).toBe(200);
    const chRes = await app.request("/api/novels/chat-demo/chapters/1");
    const chJson = (await chRes.json()) as { body: string };
    expect(chJson.body).toContain("第一段原始正文");

    // 7. Combined 0-token diagnostics catches dead character acting
    const diagRes = await app.request("/api/novels/chat-demo/chapters/1/diagnostics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(diagRes.status).toBe(200);
    const diagJson = (await diagRes.json()) as {
      ok: boolean;
      items: Array<{ source: string; code: string; paragraphIndex?: number }>;
    };
    expect(diagJson.ok).toBe(true);
    expect(
      diagJson.items.some(
        (i) => i.source === "consistency" && i.code === "dead_character_acting" && i.paragraphIndex === 1,
      ),
    ).toBe(true);

    // 8. Delete session
    const delRes = await app.request(`/api/novels/chat-demo/chats/${session.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
  });
});
