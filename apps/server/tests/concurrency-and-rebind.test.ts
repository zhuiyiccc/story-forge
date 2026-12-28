import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  applyChapterHunks,
  closeAllNovelRepositories,
  countChineseWords,
  createDefaultNovelConfig,
  executeChatToolCall,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
} from "@story-forge/core";
import {
  GlobalSettingsStore,
  JobManager,
  createRebindableServerController,
  createServerApp,
} from "../src/app.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function seedNovel(rootDir: string, slug: string): Promise<FileSystemNovelRepository> {
  const repo = new FileSystemNovelRepository(path.join(rootDir, slug));
  await repo.initStructure();
  const cfg = createDefaultNovelConfig({
    slug,
    title: "并发与热重绑测试书",
    genre: "都市悬疑",
    premise: "用于验证小说级互斥锁、增量记忆提案、流式会话合并与局域网热切换回滚。",
    targetTotalChapters: 10,
    chaptersPerVolume: 5,
  });
  await repo.writeConfig(cfg);
  await repo.writeWorldBible("# 世界观\n\n雾港码头。");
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
      id: "char_chen",
      name: "陈砚",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "三号泊位",
      personalityCore: "冷静",
      speechStyle: "简短",
      voiceSamples: ["先查封条。"],
      currentGoal: "查清箱单",
      inventory: ["旧箱单"],
      coreFacts: ["港口调查员"],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 1,
    },
  ]);
  await repo.writeForeshadowing([]);
  await repo.writeCanonicalFacts([]);
  await repo.writeTimeline({
    currentDay: 1,
    timeOfDay: "夜",
    seasonOrDate: "秋",
    recentEvents: [],
  });
  const body = "第一段原始正文，雨点敲打在码头铁门上。\n\n第二段陈砚翻开旧箱单核对批号。";
  await repo.writeChapterText(1, "开端", body);
  await repo.writeChapterSummaries([
    {
      chapterNumber: 1,
      volumeNumber: 1,
      title: "开端",
      wordCount: countChineseWords(body),
      openingType: "detail",
      endingType: "hook_dialogue",
      conflictPattern: "试探",
      summary: "雨夜核对箱单。",
      keyEvents: ["核对箱单"],
      unresolvedThreads: [],
    },
  ]);
  await repo.rebuildSearchIndex();
  return repo;
}

describe("Concurrency locks, entity-level chat proposals & safe LAN rebinding", () => {
  it("merges multiple memory proposals without overwriting siblings, syncs wordCount, and guards hunk drift", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-concurrency-prop-"));
    tempDirs.push(tmpDir);
    const novelsRootDir = path.join(tmpDir, "novels");
    await fs.mkdir(novelsRootDir, { recursive: true });
    const repo = await seedNovel(novelsRootDir, "lock-demo");

    // 1. Build two memory proposals against the same baseline state (simulating 1 agent turn emitting 2 tool calls)
    const prop1Res = await executeChatToolCall({
      repo,
      mode: "agent",
      toolName: "propose_memory_update",
      rawArgs: JSON.stringify({
        entityType: "character",
        operation: "upsert",
        summary: "更新陈砚位置至冷链仓",
        data: { id: "char_chen", name: "陈砚", location: "冷链二号仓" },
      }),
    });
    const prop2Res = await executeChatToolCall({
      repo,
      mode: "agent",
      toolName: "propose_memory_update",
      rawArgs: JSON.stringify({
        entityType: "character",
        operation: "upsert",
        summary: "新增线人林晚",
        data: { id: "char_lin", name: "林晚", role: "supporting", status: "alive", location: "调度室" },
      }),
    });
    expect(prop1Res.proposal).toBeDefined();
    expect(prop2Res.proposal).toBeDefined();
    // Compact single-entity JSON (not full characters array)
    if (prop2Res.proposal?.payload.target === "memory") {
      expect(Array.isArray(JSON.parse(prop2Res.proposal.payload.afterJson))).toBe(false);
    }

    // Build a single-chapter edit proposal without changing title
    const chPropRes = await executeChatToolCall({
      repo,
      mode: "edit",
      toolName: "propose_chapter_edit",
      rawArgs: JSON.stringify({
        chapterNumber: 1,
        summary: "扩写第二段细节",
        hunks: [
          {
            mode: "replace",
            paragraphStart: 1,
            paragraphEnd: 1,
            afterText:
              "第二段陈砚翻开潮湿发皱的旧箱单，借着手电筒冷白的光束逐行核对冷链批号与铅封残印。",
          },
        ],
      }),
    });
    expect(chPropRes.proposal).toBeDefined();

    const jobs = new JobManager();
    const app = createServerApp({ novelsRootDir, env: {}, jobManager: jobs });

    const createRes = await app.request("/api/novels/lock-demo/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "agent" }),
    });
    const { session } = (await createRes.json()) as { session: { id: string } };
    const seededSession = await repo.readChatSession(session.id);
    await repo.writeChatSession({
      ...seededSession!,
      proposals: [prop1Res.proposal!, prop2Res.proposal!, chPropRes.proposal!],
    });

    // 2. While a background job is running, apply / delete / overwrite-import are blocked with 409
    let releaseJob!: () => void;
    const jobHold = new Promise<void>((resolve) => {
      releaseJob = resolve;
    });
    jobs.startJob("lock-demo", "run", async () => {
      await jobHold;
    });

    const blockedApply = await app.request(
      `/api/novels/lock-demo/chats/${session.id}/proposals/${prop1Res.proposal!.id}/apply`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    expect(blockedApply.status).toBe(409);

    const blockedDelete = await app.request("/api/novels/lock-demo", { method: "DELETE" });
    expect(blockedDelete.status).toBe(409);

    const externalImportDir = path.join(tmpDir, "ext-import");
    await fs.mkdir(externalImportDir, { recursive: true });
    await fs.writeFile(
      path.join(externalImportDir, "ch1.txt"),
      "第一章 外部覆盖草稿\n\n测试运行中禁止覆盖。",
      "utf8",
    );
    const blockedOverwrite = await app.request("/api/novels/import/folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folderPath: externalImportDir,
        looseSlug: "lock-demo",
        conflictPolicy: "overwrite",
      }),
    });
    expect(blockedOverwrite.status).toBe(409);

    releaseJob();
    await new Promise((r) => setTimeout(r, 20));

    // 3. Apply both memory proposals sequentially -> BOTH Character 1 update & Character 2 addition persist!
    const apply1 = await app.request(
      `/api/novels/lock-demo/chats/${session.id}/proposals/${prop1Res.proposal!.id}/apply`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    expect(apply1.status).toBe(200);
    const apply2 = await app.request(
      `/api/novels/lock-demo/chats/${session.id}/proposals/${prop2Res.proposal!.id}/apply`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    expect(apply2.status).toBe(200);

    const charsAfter = await repo.readCharacters();
    expect(charsAfter.find((c) => c.id === "char_chen")?.location).toBe("冷链二号仓");
    expect(charsAfter.find((c) => c.id === "char_lin")?.name).toBe("林晚");

    // 4. Apply single-chapter proposal -> chapters.jsonl wordCount updates; checkpoint restore reverts wordCount
    const sumBefore = (await repo.readChapterSummaries())[0]!;
    const applyCh = await app.request(
      `/api/novels/lock-demo/chats/${session.id}/proposals/${chPropRes.proposal!.id}/apply`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    expect(applyCh.status).toBe(200);
    const applyChJson = (await applyCh.json()) as { checkpoint: { id: string } };
    const sumAfterApply = (await repo.readChapterSummaries())[0]!;
    expect(sumAfterApply.wordCount).toBeGreaterThan(sumBefore.wordCount);

    const restoreCh = await app.request(
      `/api/novels/lock-demo/chats/${session.id}/checkpoints/${applyChJson.checkpoint.id}/restore`,
      { method: "POST" },
    );
    expect(restoreCh.status).toBe(200);
    const sumAfterRestore = (await repo.readChapterSummaries())[0]!;
    expect(sumAfterRestore.wordCount).toBe(sumBefore.wordCount);

    // 5. Hunk relocation & conflict guard
    const shiftedBody = "新增导语段。\n\n第一段原始正文。\n\n第二段目标正文。";
    const relocated = applyChapterHunks(shiftedBody, [
      {
        id: "h_reloc",
        mode: "replace",
        paragraphStart: 1, // originally index 1, now shifted to index 2!
        paragraphEnd: 1,
        beforeText: "第二段目标正文。",
        afterText: "第二段已精准重定位替换。",
      },
    ]);
    expect(relocated).toBe("新增导语段。\n\n第一段原始正文。\n\n第二段已精准重定位替换。");

    expect(() =>
      applyChapterHunks("第一段已被作家手改为完全不同的文字。", [
        {
          id: "h_conflict",
          mode: "replace",
          paragraphStart: 0,
          paragraphEnd: 0,
          beforeText: "第一段旧基线原文。",
          afterText: "AI 试图覆盖。",
        },
      ]),
    ).toThrow(/与该提案基线冲突/);
  });

  it("preserves proposal status changes made concurrently while a chat turn is streaming", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-chat-stream-race-"));
    tempDirs.push(tmpDir);
    const novelsRootDir = path.join(tmpDir, "novels");
    await fs.mkdir(novelsRootDir, { recursive: true });
    const repo = await seedNovel(novelsRootDir, "stream-race");

    const existingPropRes = await executeChatToolCall({
      repo,
      mode: "agent",
      toolName: "propose_memory_update",
      rawArgs: JSON.stringify({
        entityType: "director_note",
        operation: "upsert",
        summary: "新增全局悬疑节奏指令",
        data: { scope: "global", content: "保持冷峻叙事" },
      }),
    });

    let resumeLlm!: () => void;
    let notifyLlmStarted!: () => void;
    const llmStarted = new Promise<void>((r) => {
      notifyLlmStarted = r;
    });
    const llmGate = new Promise<void>((r) => {
      resumeLlm = r;
    });

    const slowGateway: LLMGateway = {
      complete: async (req: LLMCallRequest): Promise<LLMCallResult> => {
        notifyLlmStarted();
        await llmGate;
        const reply = "好的，已分析当前章节。";
        req.onDelta?.(reply, reply);
        return {
          content: reply,
          model: "mock-slow",
          promptTokens: 50,
          cacheHitTokens: 0,
          completionTokens: 15,
          estimatedCostUsd: 0.0001,
          durationMs: 10,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 50,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 15,
        estimatedCostUsd: 0.0001,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const app = createServerApp({
      novelsRootDir,
      env: {},
      gatewayFactory: () => slowGateway,
    });

    const createRes = await app.request("/api/novels/stream-race/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "ask" }),
    });
    const { session } = (await createRes.json()) as { session: { id: string } };
    const initial = await repo.readChatSession(session.id);
    await repo.writeChatSession({
      ...initial!,
      proposals: [existingPropRes.proposal!],
    });

    // Start SSE chat message (reads session, then pauses inside LLM call)
    const streamPromise = app
      .request(`/api/novels/stream-race/chats/${session.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "分析一下节奏", mode: "ask" }),
      })
      .then((r) => r.text());

    await llmStarted;

    // User rejects the existing proposal WHILE the turn is streaming
    const rejectRes = await app.request(
      `/api/novels/stream-race/chats/${session.id}/proposals/${existingPropRes.proposal!.id}/reject`,
      { method: "POST" },
    );
    expect(rejectRes.status).toBe(200);

    // Let streaming turn finish and persist session
    resumeLlm();
    const sseOutput = await streamPromise;
    expect(sseOutput).toContain("event: chat_done");

    const finalSession = await repo.readChatSession(session.id);
    expect(finalSession?.messages).toHaveLength(2);
    expect(finalSession?.proposals[0]?.status).toBe("rejected");
  });

  it("serializes concurrent GlobalSettingsStore writes and safely rolls back failed live TCP LAN rebinds", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-rebind-settings-"));
    tempDirs.push(tmpDir);
    const settingsPath = path.join(tmpDir, "providers.json");
    const envPath = path.join(tmpDir, ".env");
    const envObj: Record<string, string | undefined> = {};
    const store = new GlobalSettingsStore(settingsPath, envPath, envObj);

    // 1. Fire concurrent mutations against providers.json + .env
    await Promise.all([
      store.saveProvider({
        id: "custom-a",
        label: "Custom A",
        baseURL: "https://a.example.com/v1",
        apiKeyEnv: "CUSTOM_A_API_KEY",
        apiKey: "sk-key-aaaa1111",
      }),
      store.saveProvider({
        id: "custom-b",
        label: "Custom B",
        baseURL: "https://b.example.com/v1",
        apiKeyEnv: "CUSTOM_B_API_KEY",
        apiKey: "sk-key-bbbb2222",
      }),
      store.saveNovelsRootDir(path.join(tmpDir, "custom-lib")),
    ]);

    const rawSettings = await store.readRaw();
    expect(rawSettings.providers["custom-a"]?.baseURL).toBe("https://a.example.com/v1");
    expect(rawSettings.providers["custom-b"]?.baseURL).toBe("https://b.example.com/v1");
    expect(rawSettings.novelsRootDir).toBe(path.join(tmpDir, "custom-lib"));
    const envContent = await fs.readFile(envPath, "utf8");
    expect(envContent).toContain("CUSTOM_A_API_KEY=sk-key-aaaa1111");
    expect(envContent).toContain("CUSTOM_B_API_KEY=sk-key-bbbb2222");

    // 2. Real TCP HTTP server live LAN rebind (no ECONNRESET on in-flight response) + automatic rollback on bind failure
    const novelsDir = path.join(tmpDir, "novels");
    await fs.mkdir(novelsDir, { recursive: true });
    let failZeroZeroBind = false;
    let boundPort = 0;

    let controller!: ReturnType<typeof createRebindableServerController<ServerType>>;
    const app = createServerApp({
      novelsRootDir: novelsDir,
      env: {},
      onLanModeChange: async (enabled) => {
        await controller.rebind(enabled ? "0.0.0.0" : "127.0.0.1");
      },
    });

    const listenOn = (hostname: string, port: number): Promise<ServerType> =>
      new Promise((resolve, reject) => {
        if (failZeroZeroBind && hostname === "0.0.0.0") {
          reject(Object.assign(new Error("listen EADDRINUSE: address already in use 0.0.0.0"), { code: "EADDRINUSE" }));
          return;
        }
        const srv = serve({ fetch: app.fetch, hostname, port }, (info: AddressInfo) => {
          boundPort = info.port;
          resolve(srv);
        });
        srv.once("error", reject);
      });

    const initialSrv = await listenOn("127.0.0.1", 0);
    controller = createRebindableServerController<ServerType>({
      initialServer: initialSrv,
      initialHostname: "127.0.0.1",
      listen: (hostname) => listenOn(hostname, boundPort),
    });

    try {
      // Live toggle 127.0.0.1 -> 0.0.0.0 over real TCP socket: response must succeed without socket drop!
      const enableRes = await fetch(`http://127.0.0.1:${boundPort}/api/network/lan`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      expect(enableRes.status).toBe(200);
      const enableJson = (await enableRes.json()) as { lanEnabled: boolean };
      expect(enableJson.lanEnabled).toBe(true);
      expect(controller.getHostname()).toBe("0.0.0.0");

      // Toggle back 0.0.0.0 -> 127.0.0.1
      const disableRes = await fetch(`http://127.0.0.1:${boundPort}/api/network/lan`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      });
      expect(disableRes.status).toBe(200);
      expect(controller.getHostname()).toBe("127.0.0.1");

      // Now simulate EADDRINUSE on 0.0.0.0: server must return 500 AND roll back to 127.0.0.1 without dying!
      failZeroZeroBind = true;
      const failedEnableRes = await fetch(`http://127.0.0.1:${boundPort}/api/network/lan`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      expect(failedEnableRes.status).toBe(500);
      expect(controller.getHostname()).toBe("127.0.0.1");
      expect(controller.getServer()).not.toBeNull();

      // Verify loopback HTTP server is still alive after rollback!
      const healthRes = await fetch(`http://127.0.0.1:${boundPort}/api/health`);
      expect(healthRes.status).toBe(200);
      const netInfoRes = await fetch(`http://127.0.0.1:${boundPort}/api/network/info`);
      const netInfo = (await netInfoRes.json()) as { lanEnabled: boolean };
      expect(netInfo.lanEnabled).toBe(false);
    } finally {
      await controller.shutdown();
    }
  });

  it("serves waiting drafts and records one pick", async () => {
    const novelsRootDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-pick-"));
    tempDirs.push(novelsRootDir);
    const repo = await seedNovel(novelsRootDir, "pick-demo");
    const config = await repo.readConfig();
    config.style.craft.draftWorkflow = "pick";
    config.style.craft.draftCandidates = 2;
    await repo.writeConfig(config);
    const app = createServerApp({ novelsRootDir, env: {} });
    const drafts = async () =>
      ((await (await app.request("/api/novels/pick-demo/pick")).json()) as {
        pick: { candidates: unknown[] } | null;
      }).pick;
    const pick = async (index: number | string, kind = "drafts") =>
      (
        await app.request("/api/novels/pick-demo/pick", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chapterNumber: 1, answer: { kind, index } }),
        })
      ).status;

    expect(await drafts()).toBeNull();
    expect(await pick(1)).toBe(409);
    await repo.writeRunState({ ...(await repo.readRunState()), currentStage: "DRAFT" });
    for (const index of [1, 2]) {
      await repo.writeTempFile(
        1,
        `candidate-${index}.json`,
        JSON.stringify({ index, angle: 0, body: "正文", words: 2, notes: [] }),
      );
    }
    expect((await drafts())?.candidates).toHaveLength(2);
    expect(await pick("2")).toBe(400);
    expect(await pick(2, "directions")).toBe(409);
    expect(await pick(3)).toBe(409);
    expect(await pick(2)).toBe(200);
    expect(await drafts()).toBeNull();
    expect(await pick(1)).toBe(409);

    // Seed final state and verify step-back to drafts, guided redo, and explicit recheck over HTTP
    await repo.writeTempFile(
      1,
      "facts.json",
      JSON.stringify({
        draftIndex: 2,
        body: "第一段原文。\n\n第二段原文。",
        diff: {
          chapterSummary: { summary: "摘要", keyEvents: ["事件"], unresolvedThreads: [] },
          characterUpdates: [],
          newCharacters: [],
          newForeshadowing: [],
          foreshadowingUpdates: [],
          timelineAdvance: { daysElapsed: 0, newTimeOfDay: "夜" },
        },
        conflicts: [],
        kept: [],
        repairs: 0,
        warnings: [],
      }),
    );

    const backRes = await app.request("/api/novels/pick-demo/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chapterNumber: 1, answer: { kind: "back", to: "drafts" } }),
    });
    expect(backRes.status).toBe(200);
    const backJson = (await backRes.json()) as { ok: boolean; pick: { kind: string; candidates: unknown[] } };
    expect(backJson.pick?.kind).toBe("drafts");
    expect(backJson.pick?.candidates).toHaveLength(2);

    const redoRes = await app.request("/api/novels/pick-demo/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chapterNumber: 1,
        answer: { kind: "redo", what: "drafts", guidance: "开头直接进入对峙" },
      }),
    });
    expect(redoRes.status).toBe(200);
    const redoRaw = await repo.readTempFile(1, "draft-redo.json");
    expect(redoRaw).toContain("开头直接进入对峙");

    // Verify craft.draftCandidates persists via PUT /style
    const styleRes = await app.request("/api/novels/pick-demo/style", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ craft: { draftCandidates: 4 } }),
    });
    expect(styleRes.status).toBe(200);
    expect((await repo.readConfig()).style.craft.draftCandidates).toBe(4);
  });

  it("supports conversational draft refinement via POST /api/novels/:slug/pick/refine-chat", async () => {
    const novelsRootDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-refine-chat-"));
    tempDirs.push(novelsRootDir);
    const repo = await seedNovel(novelsRootDir, "refine-demo");

    let gatewayCalls = 0;
    const app = createServerApp({
      novelsRootDir,
      env: {},
      gatewayFactory: () => {
        let usage = {
          totalPromptTokens: 0,
          totalCacheHitTokens: 0,
          totalCompletionTokens: 0,
          estimatedCostUsd: 0,
        };
        return {
          getUsage: () => ({ ...usage }),
          loadUsage: (u) => {
            usage = { ...u };
          },
          setEventListener: () => {},
          async complete() {
            gatewayCalls += 1;
            usage = {
              totalPromptTokens: usage.totalPromptTokens + 150,
              totalCacheHitTokens: 0,
              totalCompletionTokens: usage.totalCompletionTokens + 80,
              estimatedCostUsd: usage.estimatedCostUsd + 0.0005,
            };
            return {
              content: JSON.stringify({
                reply: "已把第一段压缩得更干脆。",
                edits: [
                  {
                    mode: "replace",
                    paragraphStart: 1,
                    paragraphEnd: 1,
                    afterText: "雨砸在铁门上，陈砚径直推门而入。",
                    reason: "压缩开场铺垫",
                  },
                ],
              }),
              model: "mock-chat-editor",
              promptTokens: 150,
              cacheHitTokens: 0,
              completionTokens: 80,
              estimatedCostUsd: 0.0005,
              durationMs: 12,
            };
          },
        };
      },
    });

    const res = await app.request("/api/novels/refine-demo/pick/refine-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chapterNumber: 1,
        title: "夜门",
        body: "天上一直在下冷雨，陈砚犹豫了一会儿才推开门。\n\n屋里只有一盏孤灯。",
        messages: [{ role: "user", content: "把第一段改干脆点，删掉犹豫" }],
      }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      reply: string;
      hunks: Array<{ mode: string; afterText: string }>;
      previewBody: string;
      model: string;
    };
    expect(gatewayCalls).toBe(1);
    expect(data.ok).toBe(true);
    expect(data.reply).toContain("压缩得更干脆");
    expect(data.hunks).toHaveLength(1);
    expect(data.previewBody).toContain("雨砸在铁门上，陈砚径直推门而入。");
    expect(data.previewBody).toContain("屋里只有一盏孤灯。");
    expect((await repo.readRunState()).usage.totalPromptTokens).toBeGreaterThanOrEqual(150);
  });
});
