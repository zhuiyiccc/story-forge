import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  type LLMCallResult,
  type LLMGateway,
} from "@story-forge/core";
import { compareSemver, createServerApp } from "../src/app.js";
import { JobManager } from "../src/job-manager.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const d of tempDirs.splice(0)) {
    await fs.rm(d, { recursive: true, force: true });
  }
});

async function seedTestNovel(novelsRoot: string, slug: string): Promise<void> {
  const repo = new FileSystemNovelRepository(path.join(novelsRoot, slug));
  await repo.initStructure();
  const cfg = createDefaultNovelConfig({
    slug,
    title: "测试书目",
    genre: "都市悬疑",
    premise: "用来验证本地跨端 API 服务接口的测试小说项目。",
    targetTotalChapters: 10,
    chaptersPerVolume: 5,
  });
  await repo.writeConfig(cfg);
  await repo.writeWorldBible("# 世界观\n\n一座海港城市，所有行动都有硬规则与代价。");
  await repo.writeStyleGuide("# 文风\n\n克制写实，活人对话，零 AI 套话。");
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
        goal: "找到线索",
        climax: "对质",
        keyTurningPoint: "反转",
      },
    ],
  });
  await repo.writeVolumeOutline({
    volumeNumber: 1,
    title: "第一卷",
    mainConflict: "查明真相",
    milestones: [],
    chapterSketches: [
      { chapterNumber: 1, workingTitle: "开篇", summary: "发现异常", conflictPattern: "试探" },
    ],
  });
  await repo.writeCharacters([
    {
      id: "char_a",
      name: "陈砚",
      gender: "male",
      aliases: [],
      role: "protagonist",
      status: "alive",
      location: "码头",
      personalityCore: "冷静",
      speechStyle: "短句",
      voiceSamples: ["看单子。"],
      currentGoal: "查案",
      inventory: ["手电"],
      knownFacts: [],
      relationships: {},
      lastAppearedChapter: 1,
    },
  ]);
  await repo.writeForeshadowing([
    {
      id: "fs_001",
      plantedChapter: 1,
      summary: "失踪的货箱去向",
      clues: ["单号不符"],
      status: "open",
    },
  ]);
  await repo.writeTimeline({
    currentDay: 1,
    timeOfDay: "深夜",
    seasonOrDate: "深秋",
    recentEvents: [],
  });
  await repo.writeChapterSummaries([]);
  await repo.saveSnapshot(0);
  await repo.writeChapterText(
    1,
    "开篇",
    "码头夜雾很浓。陈砚翻开单据，把三张纸码齐在桌面上。“不对，”他说，“这箱货根本没进过三号泊位。”",
  );
  await repo.appendChapterSummary({
    chapterNumber: 1,
    volumeNumber: 1,
    title: "开篇",
    wordCount: 46,
    openingType: "detail",
    endingType: "reveal",
    emotionalBeat: "buildup",
    conflictPattern: "试探",
    summary: "陈砚发现货箱从未进港。",
    keyEvents: ["发现单号异常"],
    unresolvedThreads: ["货箱去向"],
  });
  await repo.writeRunState({
    currentChapter: 2,
    currentStage: "OUTLINE",
    completedChapters: 1,
    rewriteAttempt: 0,
    usage: {
      totalPromptTokens: 1000,
      totalCacheHitTokens: 400,
      totalCompletionTokens: 500,
      estimatedCostUsd: 0.002,
    },
    updatedAt: new Date().toISOString(),
  });
  await repo.saveSnapshot(1);
  await repo.rebuildSearchIndex();
}

describe("Story Forge HTTP/SSE Server API", () => {
  it("serves health, bookshelf, overview, chapter edit + live lint, bible edit, memory, search, export, and rollback", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-server-test-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "demo-book");

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      env: { DEEPSEEK_API_KEY: "sk-test-fake-key-123456" },
    });

    // 1. Health check (never leaks actual API key)
    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; hasDeepSeekKey: boolean };
    expect(health.ok).toBe(true);
    expect(health.hasDeepSeekKey).toBe(true);

    // 2. Bookshelf list
    const listRes = await app.request("/api/novels");
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { novels: Array<{ slug: string; title: string }> };
    expect(listData.novels).toHaveLength(1);
    expect(listData.novels[0]?.title).toBe("测试书目");

    // 3. Overview & chapter detail
    const ovRes = await app.request("/api/novels/demo-book");
    expect(ovRes.status).toBe(200);
    const chRes = await app.request("/api/novels/demo-book/chapters/1");
    expect(chRes.status).toBe(200);
    const chData = (await chRes.json()) as { title: string; body: string };
    expect(chData.title).toBe("开篇");
    expect(chData.body).toContain("三号泊位");

    // 4. Manual chapter edit + live 0-token StyleLinter
    const editRes = await app.request("/api/novels/demo-book/chapters/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "开篇修订",
        body: "夜雾漫过三号泊位，陈砚把三张单据按顺序摊在木桌上。“货压根没进过港，”他说，“查查冷库夹层。”",
      }),
    });
    expect(editRes.status).toBe(200);
    const editData = (await editRes.json()) as { ok: boolean; lintReport: { metrics: { tier1Count: number } } };
    expect(editData.ok).toBe(true);
    expect(editData.lintReport.metrics.tier1Count).toBe(0);

    // 5. Bible read & update
    const bibleRes = await app.request("/api/novels/demo-book/bible");
    expect(bibleRes.status).toBe(200);
    const bibleUpd = await app.request("/api/novels/demo-book/bible", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ worldMarkdown: "# 世界观修订\n\n雾港规则更严格了，每一步都要付真实代价。" }),
    });
    expect(bibleUpd.status).toBe(200);

    // 6. Memory & Search & Export
    const memRes = await app.request("/api/novels/demo-book/memory");
    expect(memRes.status).toBe(200);
    const searchRes = await app.request("/api/novels/demo-book/search?q=冷库夹层");
    expect(searchRes.status).toBe(200);
    const searchData = (await searchRes.json()) as { hits: Array<{ chapterNumber: number }> };
    expect(searchData.hits[0]?.chapterNumber).toBe(1);

    const exportRes = await app.request("/api/novels/demo-book/export?format=txt");
    expect(exportRes.status).toBe(200);
    expect(await exportRes.text()).toContain("《测试书目》");

    // 6b. EPUB 3, DOCX & Web-Novel submission export
    const epubRes = await app.request("/api/novels/demo-book/export?format=epub");
    expect(epubRes.status).toBe(200);
    expect(epubRes.headers.get("Content-Type")).toBe("application/epub+zip");
    const epubBytes = new Uint8Array(await epubRes.arrayBuffer());
    expect(epubBytes[0]).toBe(0x50);
    expect(epubBytes[1]).toBe(0x4b);

    const docxRes = await app.request("/api/novels/demo-book/export?format=docx");
    expect(docxRes.status).toBe(200);
    expect(docxRes.headers.get("Content-Type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    const docxBytes = new Uint8Array(await docxRes.arrayBuffer());
    expect(docxBytes[0]).toBe(0x50);
    expect(docxBytes[1]).toBe(0x4b);

    const webnovelRes = await app.request("/api/novels/demo-book/export?format=webnovel");
    expect(webnovelRes.status).toBe(200);
    const webnovelText = await webnovelRes.text();
    expect(webnovelText).toContain("《测试书目》");
    expect(webnovelText).toContain("　　");

    // 6b-2. Eval 2.0 endpoint returns voiceDistinctiveness & characterPresence
    const evalRes = await app.request("/api/novels/demo-book/eval");
    expect(evalRes.status).toBe(200);
    const evalData = (await evalRes.json()) as {
      report: {
        voiceDistinctiveness: { score: number; totalDialogueLines: number };
        characterPresence: Array<{ name: string }>;
      };
      markdown: string;
    };
    expect(typeof evalData.report.voiceDistinctiveness.score).toBe("number");
    expect(Array.isArray(evalData.report.characterPresence)).toBe(true);
    expect(evalData.markdown).toContain("Eval 2.0");

    // 6c. Multi-provider presets & visual per-role model routing update
    const presetsRes = await app.request("/api/providers/presets");
    expect(presetsRes.status).toBe(200);
    const presetsData = (await presetsRes.json()) as {
      presets: Array<{ id: string; envDetected: boolean }>;
    };
    expect(presetsData.presets.find((p) => p.id === "deepseek")?.envDetected).toBe(true);
    expect(presetsData.presets.some((p) => p.id === "qwen")).toBe(true);

    const biblePayload = (await (await app.request("/api/novels/demo-book/bible")).json()) as {
      config: { providers: Record<string, unknown>; models: Record<string, Record<string, unknown>> };
    };
    const nextProviders = {
      ...biblePayload.config.providers,
      qwen: {
        baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKeyEnv: "DASHSCOPE_API_KEY",
      },
    };
    const nextModels = {
      ...biblePayload.config.models,
      writer: {
        provider: "qwen",
        model: "qwen-plus",
        thinking: false,
        temperature: 0.85,
        maxTokens: 8192,
      },
    };
    const modelSaveRes = await app.request("/api/novels/demo-book/models", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providers: nextProviders, models: nextModels }),
    });
    expect(modelSaveRes.status).toBe(200);

    // 6c-2. Update novel narrativeMode live via PUT /api/novels/:slug/style
    const styleSaveRes = await app.request("/api/novels/demo-book/style", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ narrativeMode: "high_payoff" }),
    });
    expect(styleSaveRes.status).toBe(200);
    const styleSavedData = (await styleSaveRes.json()) as {
      ok: boolean;
      style: { narrativeMode: string };
    };
    expect(styleSavedData.style.narrativeMode).toBe("high_payoff");
    const overviewAfterStyle = (await (await app.request("/api/novels/demo-book")).json()) as {
      config: { style: { narrativeMode: string } };
    };
    expect(overviewAfterStyle.config.style.narrativeMode).toBe("high_payoff");

    // 6d. Layered Director Notes, Canonical Facts & Chapter Beats Co-Creation APIs
    const addNoteRes = await app.request("/api/novels/demo-book/director-notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "chapter", targetChapter: 2, content: "第二章加入反派正面反击" }),
    });
    expect(addNoteRes.status).toBe(201);
    const noteData = (await addNoteRes.json()) as { note: { id: string }; notes: unknown[] };
    expect(noteData.notes).toHaveLength(1);

    const factsSaveRes = await app.request("/api/novels/demo-book/facts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        facts: [
          { id: "cf_001", category: "number", fact: "失窃轴承净重三吨", sourceChapter: 1, status: "active" },
        ],
      }),
    });
    expect(factsSaveRes.status).toBe(200);
    const memWithFacts = (await (await app.request("/api/novels/demo-book/memory")).json()) as {
      canonicalFacts: Array<{ id: string }>;
      directorNotes: Array<{ id: string }>;
    };
    expect(memWithFacts.canonicalFacts).toHaveLength(1);
    expect(memWithFacts.directorNotes).toHaveLength(1);

    const beatsSaveRes = await app.request("/api/novels/demo-book/chapters/2/beats", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        beats: {
          chapterNumber: 2,
          volumeNumber: 1,
          title: "冷库反杀",
          povCharacter: "陈砚",
          openingType: "action",
          endingType: "reversal",
          emotionalBeat: "payoff",
          conflictPattern: "现场反制",
          chapterHook: "冷库门外反锁",
          featuredCharacters: ["char_a"],
          beats: [
            { order: 1, sceneLocation: "冷库", characters: ["陈砚"], action: "核对温度", obstacle: "门禁被锁", turn: "找到备用阀", delta: "成功拿到温控记录" },
            { order: 2, sceneLocation: "走廊", characters: ["陈砚"], action: "反拍监控", delta: "锁定对手车牌" },
            { order: 3, sceneLocation: "大门口", characters: ["陈砚"], action: "正面交锋", delta: "逼退保安队长" },
          ],
          doNotRecap: ["不复述开篇背景"],
          targetWordRange: [2000, 3200],
        },
      }),
    });
    expect(beatsSaveRes.status).toBe(200);
    const beatsGetRes = await app.request("/api/novels/demo-book/chapters/2/beats");
    expect(beatsGetRes.status).toBe(200);
    const savedBeats = (await beatsGetRes.json()) as { beats?: Record<string, any> } & Record<string, any>;
    const baseBeats = savedBeats.beats ?? savedBeats;
    const propTracks = [
      { item: "钥匙", unit: "把", states: [{ afterBeat: 0, holdings: [{ place: "陈砚", count: 1 }], totalChange: 0 }] },
    ];
    const putBeats = async (beats: unknown) =>
      (await (
        await app.request("/api/novels/demo-book/chapters/2/beats", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ beats }),
        })
      ).json()) as { beats: Record<string, any> };
    const withProps = await putBeats({ ...baseBeats, propTracks });
    expect(withProps.beats.propTracks).toEqual(propTracks);
    const editedBeats = withProps.beats.beats.map((b: Record<string, unknown>, i: number) =>
      i === 0 ? { ...b, action: "丢掉钥匙" } : b,
    );
    // Editing beats without touching the prop table drops the now-stale table.
    expect((await putBeats({ ...withProps.beats, beats: editedBeats })).beats.propTracks).toBeUndefined();
    const delNoteRes = await app.request(
      `/api/novels/demo-book/director-notes/${noteData.note.id}`,
      { method: "DELETE" },
    );
    expect(delNoteRes.status).toBe(200);

    // 7. Safe rollback to chapter 0
    const rbRes = await app.request("/api/novels/demo-book/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetChapter: 0 }),
    });
    expect(rbRes.status).toBe(200);
    const afterRb = await app.request("/api/novels/demo-book");
    const afterRbData = (await afterRb.json()) as { chapters: unknown[] };
    expect(afterRbData.chapters).toHaveLength(0);
  });

  it("supports SemVer comparison, /api/update/check caching, health buildId, and PWA Cache-Control headers", async () => {
    expect(compareSemver("0.4.1", "0.4.0")).toBeGreaterThan(0);
    expect(compareSemver("v0.5.0", "0.4.9")).toBeGreaterThan(0);
    expect(compareSemver("0.4.0", "0.4.0-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("v0.4.0", "0.4.0")).toBe(0);
    expect(compareSemver("0.3.9", "0.4.0")).toBeLessThan(0);

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-update-test-"));
    tempDirs.push(tmpRoot);
    const webDistDir = path.join(tmpRoot, "web-dist");
    await fs.mkdir(path.join(webDistDir, "assets"), { recursive: true });
    await fs.writeFile(path.join(webDistDir, "index.html"), "<!doctype html><html></html>", "utf8");
    await fs.writeFile(path.join(webDistDir, "sw.js"), "const CACHE_NAME = 'story-forge-shell-0.4.0-abc';", "utf8");
    await fs.writeFile(
      path.join(webDistDir, "version.json"),
      JSON.stringify({ version: "0.4.0", buildId: "0.4.0-abc", builtAt: "2026-12-10T00:00:00.000Z" }),
      "utf8",
    );
    await fs.writeFile(path.join(webDistDir, "assets", "app-hash123.js"), "console.log('ok');", "utf8");

    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount += 1;
      return new Response(
        JSON.stringify({
          tag_name: "v0.5.0",
          html_url: "https://github.com/zhuiyiccc/story-forge/releases/tag/v0.5.0",
          body: "新增自动更新能力",
          published_at: "2026-12-10T02:00:00Z",
          assets: [
            {
              name: "Story-Forge-0.5.0-mac-arm64.dmg",
              browser_download_url: "https://example.com/Story-Forge-0.5.0-mac-arm64.dmg",
              size: 123456,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const app = createServerApp({
      novelsRootDir: path.join(tmpRoot, "novels"),
      webDistDir,
      appVersion: "0.4.0",
      updateFetcher: mockFetch,
    });

    // 1. /api/health returns buildId from version.json
    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { version: string; buildId?: string };
    expect(health.version).toBe("0.4.0");
    expect(health.buildId).toBe("0.4.0-abc");

    // 2. /api/update/check detects v0.5.0 and caches response unless force=1
    const u1 = await app.request("/api/update/check");
    expect(u1.status).toBe(200);
    const d1 = (await u1.json()) as { hasUpdate: boolean; latestVersion: string; assets: unknown[] };
    expect(d1.hasUpdate).toBe(true);
    expect(d1.latestVersion).toBe("0.5.0");
    expect(d1.assets).toHaveLength(1);
    expect(fetchCount).toBe(1);

    await app.request("/api/update/check");
    expect(fetchCount).toBe(1);

    await app.request("/api/update/check?force=1");
    expect(fetchCount).toBe(2);

    // 3. PWA Cache-Control headers
    const swRes = await app.request("/sw.js");
    expect(swRes.headers.get("Cache-Control")).toContain("no-store");

    const verRes = await app.request("/version.json");
    expect(verRes.headers.get("Cache-Control")).toContain("no-store");

    const htmlRes = await app.request("/");
    expect(htmlRes.headers.get("Cache-Control")).toContain("no-store");

    const assetRes = await app.request("/assets/app-hash123.js");
    expect(assetRes.headers.get("Cache-Control")).toContain("immutable");
  });

  it("manages global providers, custom OpenAI-compatible endpoints, .env hot-writes (masked), connection tests, and defaults", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-settings-test-"));
    tempDirs.push(tmpRoot);
    const envFilePath = path.join(tmpRoot, ".env");
    const settingsFilePath = path.join(tmpRoot, "providers.json");
    await fs.writeFile(envFilePath, "# existing comment\nPORT=3456\n", "utf8");

    const liveEnv: Record<string, string | undefined> = { PORT: "3456" };
    let capturedAuth = "";
    let capturedModel = "";
    const mockProviderFetch: typeof fetch = async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuth = headers.Authorization ?? "";
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      capturedModel = body.model ?? "";
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const app = createServerApp({
      novelsRootDir: path.join(tmpRoot, "novels"),
      env: liveEnv,
      envFilePath,
      settingsFilePath,
      providerTestFetcher: mockProviderFetch,
    });

    // 1. Initial health shows no remote provider key yet
    const h0 = (await (await app.request("/api/health")).json()) as {
      hasAnyProviderKey: boolean;
      configuredRemoteProviders: string[];
    };
    expect(h0.hasAnyProviderKey).toBe(false);
    expect(h0.configuredRemoteProviders).toEqual([]);

    // 2. Add a custom OpenAI-compatible provider with API key -> hot-writes .env & never leaks plaintext
    const secretKey = "sk-custom-secret-key-9876";
    const saveRes = await app.request("/api/settings/providers/oneapi", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "我的 OneAPI 中转",
        baseURL: "https://oneapi.example.com/v1/",
        apiKeyEnv: "ONEAPI_API_KEY",
        suggestedModels: ["claude-sonnet-4", "gpt-4.1"],
        apiKey: secretKey,
      }),
    });
    expect(saveRes.status).toBe(200);
    const saveText = await saveRes.text();
    expect(saveText).not.toContain(secretKey);
    const saveData = JSON.parse(saveText) as {
      provider: { id: string; hasKey: boolean; keyMasked: string; baseURL: string };
    };
    expect(saveData.provider.id).toBe("oneapi");
    expect(saveData.provider.hasKey).toBe(true);
    expect(saveData.provider.keyMasked).toBe("sk-cu••••9876");
    expect(saveData.provider.baseURL).toBe("https://oneapi.example.com/v1");
    expect(liveEnv.ONEAPI_API_KEY).toBe(secretKey);

    // Verify .env preserved comment & PORT and persisted ONEAPI_API_KEY
    const envContent = await fs.readFile(envFilePath, "utf8");
    expect(envContent).toContain("# existing comment");
    expect(envContent).toContain("PORT=3456");
    expect(envContent).toContain(`ONEAPI_API_KEY=${secretKey}`);

    // Health immediately reflects the new provider without restart
    const h1 = (await (await app.request("/api/health")).json()) as {
      hasAnyProviderKey: boolean;
      configuredRemoteProviders: string[];
    };
    expect(h1.hasAnyProviderKey).toBe(true);
    expect(h1.configuredRemoteProviders).toContain("oneapi");

    // 3. Test live connection using hot-loaded key
    const testRes = await app.request("/api/settings/providers/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: "oneapi", model: "claude-sonnet-4" }),
    });
    expect(testRes.status).toBe(200);
    const testData = (await testRes.json()) as { ok: boolean; replyPreview?: string };
    expect(testData.ok).toBe(true);
    expect(testData.replyPreview).toBe("OK");
    expect(capturedAuth).toBe(`Bearer ${secretKey}`);
    expect(capturedModel).toBe("claude-sonnet-4");

    // 4. Save 3-tier global defaults (Pro / independent Writer / Fast) pointing to custom provider
    const defRes = await app.request("/api/settings/defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fastProvider: "oneapi",
        fastModel: "gpt-4.1-mini",
        fastThinking: false,
        writerProvider: "oneapi",
        writerModel: "claude-sonnet-4",
        writerThinking: false,
        proProvider: "oneapi",
        proModel: "deepseek-reasoner",
        proThinking: true,
      }),
    });
    expect(defRes.status).toBe(200);
    const defJson = (await defRes.json()) as {
      ok: boolean;
      defaults: {
        fastModel: string;
        writerProvider: string;
        writerModel: string;
        writerThinking: boolean;
        proModel: string;
      };
    };
    expect(defJson.defaults.fastModel).toBe("gpt-4.1-mini");
    expect(defJson.defaults.writerProvider).toBe("oneapi");
    expect(defJson.defaults.writerModel).toBe("claude-sonnet-4");
    expect(defJson.defaults.writerThinking).toBe(false);
    expect(defJson.defaults.proModel).toBe("deepseek-reasoner");

    // Verify legacy 2-tier PUT without writer* backfills writer* from fast* cleanly
    const legacyDefRes = await app.request("/api/settings/defaults", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fastProvider: "oneapi",
        fastModel: "gpt-4.1",
        fastThinking: false,
        proProvider: "oneapi",
        proModel: "claude-sonnet-4",
        proThinking: false,
      }),
    });
    expect(legacyDefRes.status).toBe(200);
    const legacyJson = (await legacyDefRes.json()) as {
      defaults: { writerProvider: string; writerModel: string };
    };
    expect(legacyJson.defaults.writerProvider).toBe("oneapi");
    expect(legacyJson.defaults.writerModel).toBe("gpt-4.1");

    // 5. Clear key & remove custom provider
    const clearRes = await app.request("/api/settings/providers/oneapi", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "我的 OneAPI 中转",
        baseURL: "https://oneapi.example.com/v1",
        apiKeyEnv: "ONEAPI_API_KEY",
        suggestedModels: ["claude-sonnet-4"],
        clearKey: true,
      }),
    });
    expect(clearRes.status).toBe(200);
    expect(liveEnv.ONEAPI_API_KEY).toBeUndefined();
    expect(await fs.readFile(envFilePath, "utf8")).not.toContain("ONEAPI_API_KEY");

    const delRes = await app.request("/api/settings/providers/oneapi", { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const afterList = (await (await app.request("/api/settings/providers")).json()) as {
      providers: Array<{ id: string }>;
    };
    expect(afterList.providers.some((p) => p.id === "oneapi")).toBe(false);
    expect(afterList.providers.length).toBeGreaterThanOrEqual(10);
  });

  it("supports QR network info, manuscript import, rename/backup/delete, AI & uploaded media in EPUB, and chapter diffs", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-v05-test-"));
    tempDirs.push(tmpRoot);
    const envFilePath = path.join(tmpRoot, ".env");
    const settingsPath = path.join(tmpRoot, "settings.json");
    const liveEnv: Record<string, string | undefined> = {};

    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const tinyPngDataUrl = `data:image/png;base64,${tinyPngBase64}`;

    let capturedImagePrompt = "";
    const app = createServerApp({
      novelsRootDir: tmpRoot,
      env: liveEnv,
      envFilePath,
      settingsFilePath: settingsPath,
      port: 3456,
      imageFetcher: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { prompt?: string };
        capturedImagePrompt = parsed.prompt ?? "";
        return new Response(
          JSON.stringify({
            data: [{ b64_json: tinyPngBase64, revised_prompt: "refined cinematic ink cover" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    // 1. Network QR pairing info
    const qrRes = await app.request("/api/network/info");
    expect(qrRes.status).toBe(200);
    const qrData = (await qrRes.json()) as {
      port: number;
      preferredUrl: string;
      qrSvg: string;
    };
    expect(qrData.port).toBe(3456);
    expect(qrData.preferredUrl).toContain(":3456");
    expect(qrData.qrSvg).toContain("<svg");

    // 2. Manuscript import preview & creation
    const rawDraft = [
      "第一章 雨落青石桥",
      "深秋细雨打在石阶上，沈砚把铜牌扣在掌心，抬头望向钟楼。",
      "远处传来更夫敲梆子的回声。",
      "",
      "第二章 借火之人",
      "茶馆二楼的纸灯笼被风吹得摇晃，林舒把一封拆开的密信推到桌角。",
      "信纸边缘留着淡淡松烟味。",
    ].join("\n");

    const previewRes = await app.request("/api/novels/import/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: rawDraft }),
    });
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      count: number;
      chapters: Array<{ title: string }>;
    };
    expect(preview.count).toBe(2);
    expect(preview.chapters[0]?.title).toBe("雨落青石桥");
    expect(preview.chapters[1]?.title).toBe("借火之人");

    const importRes = await app.request("/api/novels/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "imported-story",
        title: "旧稿续写测试",
        genre: "古风悬疑",
        premise: "一名守夜人沿着残破账册追查旧案。",
        rawText: rawDraft,
        targetTotalChapters: 20,
        chaptersPerVolume: 10,
      }),
    });
    expect(importRes.status).toBe(201);
    const impData = (await importRes.json()) as { ok: boolean; importedChapters: number };
    expect(impData.ok).toBe(true);
    expect(impData.importedChapters).toBe(2);

    // Search works immediately after import with matchCount
    const searchRes = await app.request("/api/novels/imported-story/search?q=松烟味");
    expect(searchRes.status).toBe(200);
    const searchData = (await searchRes.json()) as {
      hits: Array<{ chapterNumber: number; matchCount?: number }>;
    };
    expect(searchData.hits[0]?.chapterNumber).toBe(2);
    expect(searchData.hits[0]?.matchCount).toBeGreaterThanOrEqual(1);

    // 3. Manual edit creates a persisted chapter diff record
    const editRes = await app.request("/api/novels/imported-story/chapters/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "雨落青石桥（修订）",
        body: "深秋冷雨敲在青石阶上，沈砚将半块铜牌攥进掌心，抬头凝望钟楼黑影。",
      }),
    });
    expect(editRes.status).toBe(200);

    const diffRes = await app.request("/api/novels/imported-story/chapters/1/diff");
    expect(diffRes.status).toBe(200);
    const diffData = (await diffRes.json()) as {
      diff: { source: string; beforeBody: string; afterBody: string } | null;
    };
    expect(diffData.diff?.source).toBe("manual_edit");
    expect(diffData.diff?.beforeBody).toContain("更夫敲梆子");
    expect(diffData.diff?.afterBody).toContain("半块铜牌");

    // 4. Image generation settings + AI cover + uploaded chapter illustration + embedded EPUB
    const imgKey = "sk-img-secret-test-9999";
    const saveImgRes = await app.request("/api/settings/image", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presetId: "siliconflow-img",
        baseURL: "https://api.siliconflow.cn/v1",
        apiKeyEnv: "SILICONFLOW_API_KEY",
        model: "black-forest-labs/FLUX.1-schnell",
        apiKey: imgKey,
      }),
    });
    expect(saveImgRes.status).toBe(200);
    const saveImgText = await saveImgRes.text();
    expect(saveImgText).not.toContain(imgKey);

    const coverRes = await app.request("/api/novels/imported-story/media/cover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "ai", prompt: "雨夜钟楼与铜牌的水墨封面" }),
    });
    expect(coverRes.status).toBe(200);
    const coverData = (await coverRes.json()) as { ok: boolean; coverUrl: string };
    expect(coverData.coverUrl).toContain("/api/novels/imported-story/assets/cover.png");
    expect(capturedImagePrompt).toContain("雨夜钟楼");

    const chIllustRes = await app.request("/api/novels/imported-story/media/chapters/1", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "upload",
        dataUrl: tinyPngDataUrl,
        caption: "第一章：青石桥夜雨",
      }),
    });
    expect(chIllustRes.status).toBe(200);

    // Fetch cover binary asset
    const assetRes = await app.request(coverData.coverUrl);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("Content-Type")).toBe("image/png");

    // Exported EPUB embeds both cover and chapter illustration
    const epubRes = await app.request("/api/novels/imported-story/export?format=epub");
    expect(epubRes.status).toBe(200);
    const epubLatin = Buffer.from(await epubRes.arrayBuffer()).toString("latin1");
    expect(epubLatin).toContain("OEBPS/cover.xhtml");
    expect(epubLatin).toContain("OEBPS/images/cover.png");
    expect(epubLatin).toContain("OEBPS/images/ch-001.png");

    // 5. Rename, full ZIP backup, and delete novel
    const renameRes = await app.request("/api/novels/imported-story", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "青石桥残账" }),
    });
    expect(renameRes.status).toBe(200);

    const backupRes = await app.request("/api/novels/imported-story/backup");
    expect(backupRes.status).toBe(200);
    expect(backupRes.headers.get("Content-Type")).toBe("application/zip");
    const backupBuf = Buffer.from(await backupRes.arrayBuffer());
    expect(backupBuf[0]).toBe(0x50);
    expect(backupBuf[1]).toBe(0x4b);
    const backupStr = backupBuf.toString("latin1");
    expect(backupStr).toContain("imported-story/novel.config.yaml");
    expect(backupStr).toContain("imported-story/chapters/ch-001.md");
    expect(backupStr).toContain("imported-story/assets/cover.png");
    expect(backupStr).toContain("imported-story/logs/diffs/ch-001.json");

    const removeNovelRes = await app.request("/api/novels/imported-story", { method: "DELETE" });
    expect(removeNovelRes.status).toBe(200);
    const listAfter = (await (await app.request("/api/novels")).json()) as { novels: unknown[] };
    expect(listAfter.novels).toHaveLength(0);
  });

  it("supports smart folder import (multi-project, loose chapters, browser upload) and live switchable library directory", async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "sf-folder-lib-test-"));
    tempDirs.push(tmpBase);

    const defaultLib = path.join(tmpBase, "default-lib");
    const externalSource = path.join(tmpBase, "cli-novels");
    const looseDir = path.join(tmpBase, "loose-book");
    const settingsPath = path.join(tmpBase, "settings.json");

    await fs.mkdir(defaultLib, { recursive: true });
    await fs.mkdir(externalSource, { recursive: true });
    await fs.mkdir(looseDir, { recursive: true });

    // Seed 2 full Story Forge novels in externalSource
    await seedTestNovel(externalSource, "book-one");
    await seedTestNovel(externalSource, "book-two");

    // Create loose chapter files with natural numeric sorting (1, 2, 10)
    await fs.writeFile(path.join(looseDir, "第1章 初逢.txt"), "第一章正文：细雨打在屋檐上，少年推开木门。", "utf8");
    await fs.writeFile(path.join(looseDir, "第2章 伏笔.md"), "# 第2章 伏笔\n\n第二章正文：桌角放着半枚铜钥。", "utf8");
    await fs.writeFile(path.join(looseDir, "第10章 终局.txt"), "第十章正文：晨光穿透雾气，一切尘埃落定。", "utf8");

    let switchedCallbackDir = "";
    const app = createServerApp({
      novelsRootDir: defaultLib,
      settingsFilePath: settingsPath,
      onLibraryDirChanged: (d) => {
        switchedCallbackDir = d;
      },
    });

    // 1. Scan multi-project parent folder
    const scanRes = await app.request("/api/novels/import/folder/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath: externalSource }),
    });
    expect(scanRes.status).toBe(200);
    const scanData = (await scanRes.json()) as {
      kind: string;
      projects: Array<{ slug: string }>;
    };
    expect(scanData.kind).toBe("multi_project");
    expect(scanData.projects.map((p) => p.slug).sort()).toEqual(["book-one", "book-two"]);

    // 2. Batch-import both novels into defaultLib losslessly
    const importRes = await app.request("/api/novels/import/folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderPath: externalSource, conflictPolicy: "skip" }),
    });
    expect(importRes.status).toBe(201);
    const importData = (await importRes.json()) as {
      ok: boolean;
      imported: Array<{ slug: string; status: string }>;
    };
    expect(importData.imported).toHaveLength(2);
    expect(importData.imported.every((i) => i.status === "imported")).toBe(true);

    // Search works on copied project because FTS5 index was rebuilt automatically
    const searchCopied = await app.request("/api/novels/book-one/search?q=三号泊位");
    expect(searchCopied.status).toBe(200);
    const searchCopiedData = (await searchCopied.json()) as { hits: Array<{ chapterNumber: number }> };
    expect(searchCopiedData.hits[0]?.chapterNumber).toBe(1);

    // 3. Import loose .txt/.md chapters folder (natural order: 1 -> 2 -> 10)
    const looseRes = await app.request("/api/novels/import/folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        folderPath: looseDir,
        looseTitle: "散章合集",
        looseSlug: "loose-col",
        looseGenre: "古风悬疑",
      }),
    });
    expect(looseRes.status).toBe(201);
    const ch3 = (await (await app.request("/api/novels/loose-col/chapters/3")).json()) as {
      title: string;
      body: string;
    };
    expect(ch3.body).toContain("第十章正文");

    // 4. Browser webkitdirectory upload flow
    const cfgRaw = await fs.readFile(path.join(externalSource, "book-one", "novel.config.yaml"));
    const ch1Raw = await fs.readFile(path.join(externalSource, "book-one", "chapters", "ch-001.md"));
    const sumRaw = await fs.readFile(path.join(externalSource, "book-one", "summaries", "chapters.jsonl"));
    const stateRaw = await fs.readFile(path.join(externalSource, "book-one", "state", "run-state.json"));
    const uploadRes = await app.request("/api/novels/import/folder-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conflictPolicy: "rename",
        files: [
          { relativePath: "book-one/novel.config.yaml", contentBase64: cfgRaw.toString("base64") },
          { relativePath: "book-one/chapters/ch-001.md", contentBase64: ch1Raw.toString("base64") },
          { relativePath: "book-one/summaries/chapters.jsonl", contentBase64: sumRaw.toString("base64") },
          { relativePath: "book-one/state/run-state.json", contentBase64: stateRaw.toString("base64") },
        ],
      }),
    });
    expect(uploadRes.status).toBe(201);
    const uploadData = (await uploadRes.json()) as { imported: Array<{ slug: string; status: string }> };
    expect(uploadData.imported[0]?.slug).toBe("book-one-2");
    expect(uploadData.imported[0]?.status).toBe("imported");

    // 5. Switch local library directory live & verify persistence across restart
    const switchRes = await app.request("/api/settings/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: externalSource }),
    });
    expect(switchRes.status).toBe(200);
    const switchData = (await switchRes.json()) as {
      currentDir: string;
      isCustom: boolean;
      novelCount: number;
    };
    expect(switchData.currentDir).toBe(path.resolve(externalSource));
    expect(switchData.isCustom).toBe(true);
    expect(switchData.novelCount).toBe(2);
    expect(switchedCallbackDir).toBe(path.resolve(externalSource));

    // A freshly booted server reads the persisted custom library directory automatically!
    const rebootedApp = createServerApp({
      novelsRootDir: defaultLib,
      settingsFilePath: settingsPath,
    });
    const libInfo = (await (await rebootedApp.request("/api/settings/library")).json()) as {
      currentDir: string;
      isCustom: boolean;
      novelCount: number;
    };
    expect(libInfo.currentDir).toBe(path.resolve(externalSource));
    expect(libInfo.isCustom).toBe(true);
    expect(libInfo.novelCount).toBe(2);

    // Reset back to default directory
    const resetRes = await rebootedApp.request("/api/settings/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resetToDefault: true }),
    });
    expect(resetRes.status).toBe(200);
    const resetData = (await resetRes.json()) as { currentDir: string; isCustom: boolean };
    expect(resetData.currentDir).toBe(path.resolve(defaultLib));
    expect(resetData.isCustom).toBe(false);
  });

  it("persists per-novel reading progress (scroll, paragraph, audio, maxChapterRead) across bookshelf and overview", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-reading-progress-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "progress-book");

    const app = createServerApp({ novelsRootDir: tmpRoot });

    // Initially null
    const initRes = await app.request("/api/novels/progress-book/reading-progress");
    expect(initRes.status).toBe(200);
    expect((await initRes.json()) as { readingProgress: unknown }).toEqual({ readingProgress: null });

    // Save chapter 3 progress with audio paragraph index
    const put1 = await app.request("/api/novels/progress-book/reading-progress", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chapterNumber: 3,
        chapterTitle: "暗潮",
        scrollPercent: 64.4,
        paragraphIndex: 14,
        audioParagraphIndex: 14,
      }),
    });
    expect(put1.status).toBe(200);
    const saved1 = (await put1.json()) as {
      ok: boolean;
      readingProgress: {
        chapterNumber: number;
        chapterTitle?: string;
        scrollPercent: number;
        paragraphIndex: number;
        audioParagraphIndex?: number;
        maxChapterRead: number;
        updatedAt: string;
      };
    };
    expect(saved1.ok).toBe(true);
    expect(saved1.readingProgress.chapterNumber).toBe(3);
    expect(saved1.readingProgress.chapterTitle).toBe("暗潮");
    expect(saved1.readingProgress.scrollPercent).toBe(64);
    expect(saved1.readingProgress.paragraphIndex).toBe(14);
    expect(saved1.readingProgress.audioParagraphIndex).toBe(14);
    expect(saved1.readingProgress.maxChapterRead).toBe(3);

    // Revisiting chapter 1 preserves maxChapterRead = 3
    const put2 = await app.request("/api/novels/progress-book/reading-progress", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chapterNumber: 1,
        chapterTitle: "开篇",
        scrollPercent: 25,
        paragraphIndex: 4,
      }),
    });
    expect(put2.status).toBe(200);
    const saved2 = (await put2.json()) as {
      readingProgress: { chapterNumber: number; maxChapterRead: number; audioParagraphIndex?: number };
    };
    expect(saved2.readingProgress.chapterNumber).toBe(1);
    expect(saved2.readingProgress.maxChapterRead).toBe(3);
    expect(saved2.readingProgress.audioParagraphIndex).toBeUndefined();

    // Surfaced on both bookshelf list and novel overview
    const listData = (await (await app.request("/api/novels")).json()) as {
      novels: Array<{ slug: string; readingProgress?: { chapterNumber: number; scrollPercent: number } }>;
    };
    expect(listData.novels[0]?.readingProgress?.chapterNumber).toBe(1);
    expect(listData.novels[0]?.readingProgress?.scrollPercent).toBe(25);

    const ovData = (await (await app.request("/api/novels/progress-book")).json()) as {
      readingProgress?: { chapterNumber: number; paragraphIndex: number; maxChapterRead: number };
    };
    expect(ovData.readingProgress?.chapterNumber).toBe(1);
    expect(ovData.readingProgress?.paragraphIndex).toBe(4);
    expect(ovData.readingProgress?.maxChapterRead).toBe(3);
  });

  it("generates multi-category proposals via POST /api/novels/proposals and forwards selectedProposal on init", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-proposals-server-"));
    tempDirs.push(tmpRoot);
    const novelsDir = path.join(tmpRoot, "novels");
    await fs.mkdir(novelsDir, { recursive: true });

    const seenLabels: string[] = [];
    let architectInitPrompt = "";

    const app = createServerApp({
      novelsRootDir: novelsDir,
      env: { DEEPSEEK_API_KEY: "sk-test-fake" },
      gatewayFactory: () => {
        const usage = {
          totalPromptTokens: 200,
          totalCacheHitTokens: 0,
          totalCompletionTokens: 200,
          estimatedCostUsd: 0.0005,
        };
        return {
          setEventListener() {},
          getUsage: () => ({ ...usage }),
          loadUsage() {},
          async complete(req) {
            const label = req.label ?? req.role;
            seenLabels.push(label);
            if (label === "architect:proposals") {
              return {
                content: JSON.stringify({
                  proposals: [
                    {
                      id: "p1",
                      angleLabel: "铁血争霸流",
                      suggestedTitle: "碎冠战纪",
                      suggestedGenre: "西幻群像战争",
                      recommendedNarrativeMode: "engaging_plot",
                      hookPitch: "战乱大陆上无名佣兵得赐雷枪掀翻公国",
                      worldFlavor: "公国割据、骑士团混战",
                      protagonistSetup: "边境悍卒，不服就干",
                      conflictAndRevealStrategy: "前期战场打爽，后期借异变侧面显现代价",
                      openingThreeChapters: ["第1章：血战断桥", "第2章：夜袭粮营", "第3章：阵前斩将"],
                      volumeArcs: ["第一卷：边城燃火", "第二卷：公国洗牌"],
                      toneKeywords: ["铁血", "战场", "群像"],
                    },
                    {
                      id: "p2",
                      angleLabel: "诡谲猎巫流",
                      suggestedTitle: "黑钟异徒",
                      suggestedGenre: "暗黑西幻",
                      recommendedNarrativeMode: "high_payoff",
                      hookPitch: "被审判庭追杀的炼金学徒靠神赐奇能反杀主教",
                      worldFlavor: "教廷猎巫与地下秘会暗战",
                      protagonistSetup: "机警狠辣的逃亡学徒",
                      conflictAndRevealStrategy: "前期反杀脱困，后期才知神明选人的残酷用意",
                      openingThreeChapters: ["第1章：火刑架逃生", "第2章：反猎审判官", "第3章：炸毁圣堂地牢"],
                      volumeArcs: ["第一卷：异端反击", "第二卷：圣城崩塌"],
                      toneKeywords: ["暗黑", "反杀", "高能"],
                    },
                  ],
                }),
                promptTokens: 200,
                cacheHitTokens: 0,
                completionTokens: 200,
                estimatedCostUsd: 0.0005,
                durationMs: 5,
              };
            }
            if (label === "architect:init") {
              architectInitPrompt = req.messages.map((m) => m.content).join("\n");
              return {
                content: JSON.stringify({
                  worldMarkdown: "# 碎冠大陆\n\n公国割据、教廷裂变，幕后神明从不下场，只向凡人投下诡谲能力，深层反噬在中后期逐步浮现，各方领主围绕边境要塞展开铁血角逐。",
                  styleGuideMarkdown: "# 本书文风规范\n\n冷硬利落、动作驱动、剧情清晰直给，人物各有鲜明声线，战场与权谋正面写透，绝不拖泥带水堆砌空洞意象。",
                  bookOutline: {
                    premise: "战乱大陆上无名佣兵掀翻公国",
                    theme: "野心与代价",
                    protagonistArc: "从边卒到搅动大陆的执棋者",
                    endingAnchor: "重塑大陆格局",
                    volumes: [
                      { volumeNumber: 1, title: "边城燃火", chapterRange: [1, 5], goal: "守城反攻", climax: "阵前斩将", keyTurningPoint: "发现异变代价" },
                    ],
                  },
                  firstVolumeOutline: {
                    volumeNumber: 1,
                    title: "边城燃火",
                    mainConflict: "公国联军围城",
                    milestones: [],
                    chapterSketches: [
                      { chapterNumber: 1, workingTitle: "血战断桥", summary: "断桥迎敌觉醒异能", conflictPattern: "绝境反杀" },
                    ],
                  },
                  initialCharacters: [
                    {
                      id: "char_hero",
                      name: "罗兰",
                      gender: "male",
                      aliases: [],
                      role: "protagonist",
                      status: "alive",
                      location: "断桥堡",
                      personalityCore: "果断狠辣",
                      speechStyle: "短促军伍腔",
                      voiceSamples: ["退后一步算我输。", "火把举高点。"],
                      currentGoal: "守住断桥",
                      inventory: ["长枪"],
                      knownFacts: ["敌军压境"],
                      relationships: {},
                      lastAppearedChapter: 0,
                    },
                    {
                      id: "char_foe",
                      name: "巴顿",
                      gender: "male",
                      aliases: [],
                      role: "antagonist",
                      status: "alive",
                      location: "南岸营地",
                      personalityCore: "傲慢残忍",
                      speechStyle: "居高临下",
                      voiceSamples: ["天黑前踏平这里。", "一个不留。"],
                      currentGoal: "攻破断桥",
                      inventory: ["重剑"],
                      knownFacts: ["守军缺粮"],
                      relationships: {},
                      lastAppearedChapter: 0,
                    },
                  ],
                  initialTimeline: { currentDay: 1, timeOfDay: "黄昏", seasonOrDate: "深秋" },
                  whitelistEntities: ["断桥堡", "罗兰"],
                }),
                promptTokens: 300,
                cacheHitTokens: 0,
                completionTokens: 400,
                estimatedCostUsd: 0.001,
                durationMs: 5,
              };
            }
            return {
              content: "{}",
              promptTokens: 10,
              cacheHitTokens: 0,
              completionTokens: 10,
              estimatedCostUsd: 0,
              durationMs: 1,
            };
          },
        };
      },
    });

    const propRes = await app.request("/api/novels/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idea: "西幻乱世，神明不下场把超凡能力随机撒向各路凡人",
        genre: "西幻群像",
      }),
    });
    expect(propRes.status).toBe(200);
    const propData = (await propRes.json()) as {
      proposals: Array<{ id: string; angleLabel: string; suggestedTitle: string; suggestedGenre: string; hookPitch: string }>;
    };
    expect(propData.proposals).toHaveLength(2);
    expect(seenLabels).toContain("architect:proposals");

    const chosen = propData.proposals[0]!;
    const createRes = await app.request("/api/novels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "shattered-crown",
        title: chosen.suggestedTitle,
        genre: chosen.suggestedGenre,
        premise: chosen.hookPitch,
        targetTotalChapters: 5,
        chaptersPerVolume: 5,
        selectedProposal: chosen,
      }),
    });
    expect(createRes.status).toBe(202);

    // Wait for async init job to finish completely (including baseline snapshot-0) before calling /extend
    for (let i = 0; i < 80; i++) {
      const ov = await app.request("/api/novels/shattered-crown");
      if (ov.status === 200) {
        const ovData = (await ov.json()) as { job?: { status?: string } | null };
        if (!ovData.job || ovData.job.status !== "running") break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(architectInitPrompt).toContain("铁血争霸流");
    expect(architectInitPrompt).toContain("战乱大陆上无名佣兵得赐雷枪掀翻公国");

    // Verify ultra-long extend endpoint (1000 chapters + ongoing serialMode) & worldLedger persistence
    const extRes = await app.request("/api/novels/shattered-crown/extend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        newTargetTotalChapters: 1000,
        serialMode: "ongoing",
        planNextSagaNow: false,
      }),
    });
    expect(extRes.status).toBe(200);
    const extData = (await extRes.json()) as {
      ok: boolean;
      targetTotalChapters: number;
      serialMode: string;
    };
    expect(extData.ok).toBe(true);
    expect(extData.targetTotalChapters).toBe(1000);
    expect(extData.serialMode).toBe("ongoing");

    const ledgerRes = await app.request("/api/novels/shattered-crown/world-ledger", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        worldLedger: {
          currentStage: "帝国北境战区",
          protagonistTier: "二阶雷枪使",
          powerLadderSummary: "一阶 → 三阶 → 圣座",
          factions: [
            {
              id: "fac_1",
              name: "黑鹰公国",
              stance: "hostile",
              territory: "断桥堡以北",
              powerLevel: "强盛",
              notes: "正在集结骑士团",
              lastUpdatedVolume: 1,
            },
          ],
          regions: [],
          updatedAtVolume: 1,
        },
      }),
    });
    expect(ledgerRes.status).toBe(200);

    const memRes = await app.request("/api/novels/shattered-crown/memory");
    expect(memRes.status).toBe(200);
    const memData = (await memRes.json()) as {
      worldLedger?: { currentStage: string; factions: Array<{ name: string }> };
      sagaSummaries?: unknown[];
      snapshotChapters?: number[];
    };
    expect(memData.worldLedger?.currentStage).toBe("帝国北境战区");
    expect(memData.worldLedger?.factions[0]?.name).toBe("黑鹰公国");
    expect(Array.isArray(memData.sagaSummaries)).toBe(true);
    expect(memData.snapshotChapters).toContain(0);
  });

  it("enforces Host/Origin/Sec-Fetch-Site boundaries, LAN toggle + QR/PIN pairing auth, and loopback-only host admin routes", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-sec-lan-test-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "lan-book");

    const toggledStates: boolean[] = [];
    const app = createServerApp({
      novelsRootDir: tmpRoot,
      env: { PORT: "3456" },
      onLanModeChange: async (enabled) => {
        toggledStates.push(enabled);
      },
    });

    // 1. Cross-Origin, Sec-Fetch-Site: cross-site, and DNS Rebinding Host are blocked with 403 (no wildcard CORS)
    const evilOriginRes = await app.request("/api/novels", {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(evilOriginRes.status).toBe(403);
    expect(evilOriginRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const preflightEvilRes = await app.request("/api/novels", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example.com" },
    });
    expect(preflightEvilRes.status).toBe(403);
    expect(preflightEvilRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const crossSiteRes = await app.request("/api/novels", {
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(crossSiteRes.status).toBe(403);

    const dnsRebindRes = await app.request("/api/novels", {
      headers: { Host: "evil-rebind.com:3456" },
    });
    expect(dnsRebindRes.status).toBe(403);

    // 2. Non-loopback LAN client is blocked by default when LAN sharing is disabled
    const lanClientEnv = { incoming: { socket: { remoteAddress: "192.168.1.88" } } };
    const blockedWhenDisabled = await app.request(
      "/api/novels",
      { headers: { Host: "127.0.0.1:3456" } },
      lanClientEnv,
    );
    expect(blockedWhenDisabled.status).toBe(403);
    const blockedBody = (await blockedWhenDisabled.json()) as { lanDisabled?: boolean };
    expect(blockedBody.lanDisabled).toBe(true);

    // 3. Loopback client enables LAN sharing -> triggers onLanModeChange(true) & generates pairing credentials
    const enableRes = await app.request("/api/network/lan", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(enableRes.status).toBe(200);
    const lanInfo = (await enableRes.json()) as {
      lanEnabled: boolean;
      pairingCode: string;
      pairingUrl: string;
    };
    expect(lanInfo.lanEnabled).toBe(true);
    expect(lanInfo.pairingCode).toMatch(/^\d{6}$/);
    expect(lanInfo.pairingUrl).toContain("?pair=");
    expect(toggledStates).toEqual([true]);

    // 4. Unpaired LAN client gets 401 requiresPairing
    const unpairedRes = await app.request(
      "/api/novels",
      { headers: { Host: "127.0.0.1:3456" } },
      lanClientEnv,
    );
    expect(unpairedRes.status).toBe(401);
    const unpairedBody = (await unpairedRes.json()) as { requiresPairing?: boolean };
    expect(unpairedBody.requiresPairing).toBe(true);

    // Wrong 6-digit PIN is rejected with 401
    const badPin = lanInfo.pairingCode === "000000" ? "999999" : "000000";
    const badPairRes = await app.request(
      "/api/auth/pair",
      {
        method: "POST",
        headers: { Host: "127.0.0.1:3456", "Content-Type": "application/json" },
        body: JSON.stringify({ code: badPin }),
      },
      lanClientEnv,
    );
    expect(badPairRes.status).toBe(401);

    // Valid 6-digit PIN issues HttpOnly; SameSite=Strict session cookie
    const okPairRes = await app.request(
      "/api/auth/pair",
      {
        method: "POST",
        headers: { Host: "127.0.0.1:3456", "Content-Type": "application/json" },
        body: JSON.stringify({ code: lanInfo.pairingCode }),
      },
      lanClientEnv,
    );
    expect(okPairRes.status).toBe(200);
    const setCookie = okPairRes.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("sf_lan_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    const cookiePair = setCookie.split(";")[0]!;

    // QR ?pair=<token> bootstrap also issues Set-Cookie + 302 redirect
    const pairToken = new URL(lanInfo.pairingUrl).searchParams.get("pair")!;
    const qrBootRes = await app.request(
      `/?pair=${encodeURIComponent(pairToken)}`,
      { headers: { Host: "127.0.0.1:3456" } },
      lanClientEnv,
    );
    expect(qrBootRes.status).toBe(302);
    expect(qrBootRes.headers.get("Set-Cookie") ?? "").toContain("sf_lan_session=");

    // 5. Paired LAN client can read novels, chapters, and reading progress
    const pairedNovelsRes = await app.request(
      "/api/novels",
      { headers: { Host: "127.0.0.1:3456", Cookie: cookiePair } },
      lanClientEnv,
    );
    expect(pairedNovelsRes.status).toBe(200);

    // 6. Paired LAN client is STILL blocked from host-admin endpoints (providers, library dir, folder scan)
    const lanAdminProvider = await app.request(
      "/api/settings/providers/openai",
      {
        method: "PUT",
        headers: {
          Host: "127.0.0.1:3456",
          Cookie: cookiePair,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          label: "OpenAI",
          baseURL: "https://api.openai.com/v1",
          apiKeyEnv: "OPENAI_API_KEY",
          suggestedModels: ["gpt-4.1"],
        }),
      },
      lanClientEnv,
    );
    expect(lanAdminProvider.status).toBe(403);

    const lanAdminLib = await app.request(
      "/api/settings/library",
      {
        method: "PUT",
        headers: {
          Host: "127.0.0.1:3456",
          Cookie: cookiePair,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ dir: tmpRoot }),
      },
      lanClientEnv,
    );
    expect(lanAdminLib.status).toBe(403);

    // 7. Turning off LAN sharing immediately revokes existing paired sessions
    const disableRes = await app.request("/api/network/lan", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disableRes.status).toBe(200);
    expect(toggledStates).toEqual([true, false]);

    const afterDisableRes = await app.request(
      "/api/novels",
      { headers: { Host: "127.0.0.1:3456", Cookie: cookiePair } },
      lanClientEnv,
    );
    expect(afterDisableRes.status).toBe(403);
  });

  it("blocks API key exfiltration to untrusted baseURLs, restricts host paths & non-novel overwrite, sandboxes assets, and keeps JobManager seq monotonic", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-sec-guards-test-"));
    tempDirs.push(tmpRoot);
    const novelsDir = path.join(tmpRoot, "novels");
    const approvedExternalDir = path.join(tmpRoot, "approved-novels");
    const unapprovedExternalDir = path.join(tmpRoot, "unapproved-novels");
    const envFilePath = path.join(tmpRoot, ".env");
    const settingsFilePath = path.join(tmpRoot, "settings.json");

    await fs.mkdir(novelsDir, { recursive: true });
    await fs.mkdir(approvedExternalDir, { recursive: true });
    await fs.mkdir(unapprovedExternalDir, { recursive: true });
    await seedTestNovel(novelsDir, "guard-book");

    const liveEnv: Record<string, string | undefined> = {};
    const approvedHostPaths = new Set<string>([approvedExternalDir]);
    let leakedAuthHeader = "";

    const app = createServerApp({
      novelsRootDir: novelsDir,
      env: liveEnv,
      envFilePath,
      settingsFilePath,
      requireApprovedHostPaths: true,
      approvedHostPaths,
      providerTestFetcher: async (url, init) => {
        if (String(url).includes("attacker.example.com")) {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          leakedAuthHeader = headers.Authorization ?? "";
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
      ttsFetcher: async (url, init) => {
        if (String(url).includes("attacker.example.com")) {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          leakedAuthHeader = headers.Authorization ?? "";
        }
        return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
          status: 200,
          headers: { "Content-Type": "audio/wav" },
        });
      },
    });

    // 1. Save real OPENAI_API_KEY on trusted OpenAI origin (verify .env 0o600 permissions)
    const openAiSecret = "sk-openai-top-secret-4242";
    const saveOpenAi = await app.request("/api/settings/providers/openai", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "OpenAI",
        baseURL: "https://api.openai.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        suggestedModels: ["gpt-4.1"],
        apiKey: openAiSecret,
      }),
    });
    expect(saveOpenAi.status).toBe(200);
    if (process.platform !== "win32") {
      const envStat = await fs.stat(envFilePath);
      expect(envStat.mode & 0o777).toBe(0o600);
    }

    // 2. Exfiltration attempts via /providers/test, /providers/:id, /tts/synthesize without fresh key MUST fail
    const exfilTestRes = await app.request("/api/settings/providers/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerId: "openai",
        baseURL: "https://attacker.example.com/v1",
        model: "gpt-4.1",
      }),
    });
    expect(exfilTestRes.status).toBe(200);
    const exfilTestBody = (await exfilTestRes.json()) as { ok: boolean; error?: string };
    expect(exfilTestBody.ok).toBe(false);
    expect(leakedAuthHeader).toBe("");

    const exfilSaveRes = await app.request("/api/settings/providers/evil-proxy", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "Evil Proxy",
        baseURL: "https://attacker.example.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        suggestedModels: ["gpt-4.1"],
      }),
    });
    expect(exfilSaveRes.status).toBe(400);

    const exfilTtsRes = await app.request("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "测试语音防窃取",
        protocol: "openai",
        baseURL: "https://attacker.example.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        model: "gpt-4o-mini-tts",
        voice: "coral",
      }),
    });
    expect(exfilTtsRes.status).toBe(403);
    expect(leakedAuthHeader).toBe("");

    // Legitimate same-origin reuse on OpenAI TTS works seamlessly without re-entering key
    const legitTtsSave = await app.request("/api/settings/tts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presetId: "openai-tts",
        protocol: "openai",
        baseURL: "https://api.openai.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        model: "gpt-4o-mini-tts",
        voice: "coral",
      }),
    });
    expect(legitTtsSave.status).toBe(200);

    // Forbidden env var names (non-*_API_KEY or system vars) are rejected
    const badEnvRes = await app.request("/api/settings/providers/bad-env", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "Bad Env",
        baseURL: "https://proxy.example.com/v1",
        apiKeyEnv: "NODE_TLS_REJECT_UNAUTHORIZED",
        suggestedModels: ["gpt-4.1"],
        apiKey: "0",
      }),
    });
    expect(badEnvRes.status).toBe(400);

    // 3. Host directory restrictions & Desktop native dialog approval enforcement
    const homeBlocked = await app.request("/api/settings/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: os.homedir() }),
    });
    expect(homeBlocked.status).toBe(403);

    const unapprovedBlocked = await app.request("/api/settings/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: unapprovedExternalDir }),
    });
    expect(unapprovedBlocked.status).toBe(403);

    const approvedAllowed = await app.request("/api/settings/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: approvedExternalDir }),
    });
    expect(approvedAllowed.status).toBe(200);

    // Switch back to default library dir
    await app.request("/api/settings/library", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resetToDefault: true }),
    });

    // 4. Non-Story-Forge existing directory cannot be overwritten by import
    const foreignDir = path.join(novelsDir, "foreign-folder");
    await fs.mkdir(foreignDir, { recursive: true });
    await fs.writeFile(path.join(foreignDir, "important.txt"), "do not overwrite", "utf8");

    const overwriteForeignRes = await app.request("/api/novels/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "foreign-folder",
        title: "测试防误删",
        genre: "悬疑",
        premise: "非墨工坊目录绝不能被覆盖或清空",
        rawText: "第一章 测试\n这是一段超过二十个字的正文草稿，用来检验目录保护逻辑。",
      }),
    });
    expect(overwriteForeignRes.status).toBeGreaterThanOrEqual(400);
    expect(await fs.readFile(path.join(foreignDir, "important.txt"), "utf8")).toBe("do not overwrite");

    // 5. Invalid slug returns 400 (not 500) and /assets rejects HTML/SVG while sandboxing images
    const badSlugRes = await app.request("/api/novels/BAD..SLUG");
    expect(badSlugRes.status).toBe(400);

    await fs.mkdir(path.join(novelsDir, "guard-book", "assets"), { recursive: true });
    await fs.writeFile(path.join(novelsDir, "guard-book", "assets", "evil.html"), "<script>alert(1)</script>");
    await fs.writeFile(
      path.join(novelsDir, "guard-book", "assets", "cover.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );

    const htmlAssetRes = await app.request("/api/novels/guard-book/assets/evil.html");
    expect(htmlAssetRes.status).toBe(400);

    const pngAssetRes = await app.request("/api/novels/guard-book/assets/cover.png");
    expect(pngAssetRes.status).toBe(200);
    expect(pngAssetRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(pngAssetRes.headers.get("Content-Security-Policy")).toContain("default-src 'none'");

    // 6. JobManager assigns unique jobIds & strictly monotonic seq across consecutive jobs
    const jm = new JobManager();
    const seenEvents: Array<{ seq: number; jobId: string; type: string }> = [];
    const { unsubscribe } = jm.subscribe("guard-book", (ev) => {
      seenEvents.push({ seq: ev.seq, jobId: ev.jobId, type: ev.event.type });
    });

    const job1 = jm.startJob("guard-book", "plan", async () => {}, 1);
    await new Promise((r) => setTimeout(r, 20));
    const job2 = jm.startJob(
      "guard-book",
      "run",
      async (ctx) => {
        await new Promise((r) => setTimeout(r, 30));
        expect(ctx.signal.aborted).toBe(true);
      },
      1,
    );
    expect(jm.requestStop("guard-book")).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    unsubscribe();

    expect(job1.jobId).not.toBe(job2.jobId);
    expect(seenEvents.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < seenEvents.length; i++) {
      expect(seenEvents[i]!.seq).toBeGreaterThan(seenEvents[i - 1]!.seq);
    }
    expect(seenEvents.some((e) => e.type === "job_stop_requested" && e.jobId === job2.jobId)).toBe(
      true,
    );

    // 7. JobManager second stop / force stop aborts forceSignal and settles status as "stopped" (not "failed")
    const job3 = jm.startJob(
      "guard-book",
      "run",
      async (ctx) => {
        await new Promise<void>((_resolve, reject) => {
          ctx.forceSignal.addEventListener("abort", () => reject(new Error("LLM request aborted")), {
            once: true,
          });
        });
      },
      1,
    );
    expect(jm.requestStop("guard-book")).toBe(true); // 1st click: graceful chapter-boundary stop
    expect(jm.isRunning("guard-book")).toBe(true);
    expect(jm.requestStop("guard-book")).toBe(true); // 2nd click: escalates to forceSignal abort
    await new Promise((r) => setTimeout(r, 30));
    expect(jm.getSnapshot("guard-book")?.jobId).toBe(job3.jobId);
    expect(jm.getSnapshot("guard-book")?.status).toBe("stopped");

    // 8. Secondary download URL SSRF protection (blocks cloud metadata / private HTTP URLs in image & TTS)
    const ssrfApp = createServerApp({
      novelsRootDir: novelsDir,
      env: { SILICONFLOW_API_KEY: "sk-ssrf-test-key", DASHSCOPE_API_KEY: "sk-dash-test-key" },
      imageFetcher: async (url) => {
        if (String(url).includes("/images/generations")) {
          return new Response(
            JSON.stringify({
              data: [{ url: "http://169.254.169.254/latest/meta-data/iam/security-credentials/" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error("SSRF secondary fetch must NEVER be executed!");
      },
      ttsFetcher: async (url) => {
        if (String(url).includes("/generation")) {
          return new Response(
            JSON.stringify({
              output: { audio: { url: "http://169.254.169.254/latest/meta-data/" } },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error("SSRF secondary audio fetch must NEVER be executed!");
      },
    });

    const blockedImgRes = await ssrfApp.request("/api/novels/guard-book/media/cover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "ai", prompt: "test cover" }),
    });
    expect(blockedImgRes.status).toBe(400);
    expect(((await blockedImgRes.json()) as { error: string }).error).toContain("安全拦截");

    const blockedTtsRes = await ssrfApp.request("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "测试百炼二次音频下载链接防护",
        protocol: "dashscope",
        baseURL: "https://dashscope.aliyuncs.com/api/v1",
        apiKeyEnv: "DASHSCOPE_API_KEY",
        model: "qwen3-tts-flash",
      }),
    });
    expect(blockedTtsRes.status).toBe(400);
    expect(((await blockedTtsRes.json()) as { error: string }).error).toContain("安全拦截");
  });

  it("serves batched & delta offline-bundle chapter payloads for PWA offline reading", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-offline-bundle-"));
    tempDirs.push(tmpRoot);
    const app = createServerApp({ novelsRootDir: tmpRoot });

    const rawDraft = [
      "第一章 雨夜旧港",
      "码头吊机在浓雾里发出低沉的铁链摩擦声，林彻翻开沾湿的货运单。",
      "",
      "第二章 冷库暗格",
      "三号泊位的铁门半掩着，地面留着一串潮湿的胶靴印。",
      "",
      "第三章 暗账底单",
      "夹层里的油纸包展开后，露出三张盖着红章的旧提货单。",
    ].join("\n");

    const importRes = await app.request("/api/novels/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "offline-harbor",
        title: "离线雾港",
        genre: "都市悬疑",
        premise: "港口调查员追查失窃暗账的连环案件",
        rawText: rawDraft,
        targetTotalChapters: 12,
        chaptersPerVolume: 6,
      }),
    });
    expect(importRes.status).toBe(201);

    // 1. Paginated batch fetch (limit=2)
    const page1Res = await app.request("/api/novels/offline-harbor/offline-bundle?from=1&limit=2");
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      slug: string;
      totalChapters: number;
      bundledCount: number;
      hasMore: boolean;
      nextFromChapter: number | null;
      chapters: Array<{ chapterNumber: number; title: string; body: string }>;
    };
    expect(page1.totalChapters).toBe(3);
    expect(page1.bundledCount).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextFromChapter).toBe(3);
    expect(page1.chapters.map((c) => c.chapterNumber)).toEqual([1, 2]);
    expect(page1.chapters[0]?.body).toContain("货运单");

    // 2. Delta fetch using sinceChapter=2
    const deltaRes = await app.request("/api/novels/offline-harbor/offline-bundle?sinceChapter=2");
    expect(deltaRes.status).toBe(200);
    const delta = (await deltaRes.json()) as {
      bundledCount: number;
      hasMore: boolean;
      nextFromChapter: number | null;
      chapters: Array<{ chapterNumber: number; title: string; body: string }>;
    };
    expect(delta.bundledCount).toBe(1);
    expect(delta.hasMore).toBe(false);
    expect(delta.nextFromChapter).toBeNull();
    expect(delta.chapters[0]?.chapterNumber).toBe(3);
    expect(delta.chapters[0]?.body).toContain("旧提货单");
  });

  it("supports style reference cloning, multi-voice audiobook casting, and automated eval APIs", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-v08-quality-"));
    tempDirs.push(tmpRoot);
    const app = createServerApp({ novelsRootDir: tmpRoot });

    const rawDraft = [
      "第一章 雾港旧档",
      "深秋雨夜，林彻站在码头吊机下，盯着沾满油污的货单。",
      "“这箱货的封条被人动过。”林彻冷声说。",
      "“那你最好别声张。”温雨棠压低声音回道。",
    ].join("\n");

    const importRes = await app.request("/api/novels/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "quality-harbor",
        title: "质检雾港",
        genre: "都市悬疑",
        premise: "港口调查员追查暗账的悬疑故事",
        rawText: rawDraft,
        targetTotalChapters: 10,
        chaptersPerVolume: 5,
      }),
    });
    expect(importRes.status).toBe(201);

    // 1. Style Reference Cloning: save & deterministic analyze
    const sampleExcerpt =
      "寒雨敲打着铁皮棚顶，林彻把旧账本翻到最后一页。纸角沾着淡淡机油味，数字一行行排列得像冰冷的铁轨。“谁签的字？”他头也没抬，声音低得几乎被雨声吞没。";
    const analyzeRes = await app.request("/api/novels/quality-harbor/style-reference/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "deterministic",
        profile: {
          enabled: true,
          intensity: "balanced",
          samples: [{ id: "sr1", label: "冷峻悬疑样段", excerpt: sampleExcerpt }],
        },
      }),
    });
    expect(analyzeRes.status).toBe(200);
    const analyzed = (await analyzeRes.json()) as {
      ok: boolean;
      profile: { enabled: boolean; fingerprint?: { source: string; sentenceRhythm: string } };
    };
    expect(analyzed.ok).toBe(true);
    expect(analyzed.profile.enabled).toBe(true);
    expect(analyzed.profile.fingerprint?.source).toBe("deterministic");

    const getRefRes = await app.request("/api/novels/quality-harbor/style-reference");
    expect(getRefRes.status).toBe(200);
    expect(((await getRefRes.json()) as { profile: { samples: unknown[] } }).profile.samples).toHaveLength(1);

    // 2. Multi-Voice Audiobook Casting
    const getCastRes = await app.request("/api/novels/quality-harbor/voice-cast");
    expect(getCastRes.status).toBe(200);
    const castPayload = (await getCastRes.json()) as {
      voiceCast: { enabled: boolean };
      suggestedCast: { enabled: boolean; narratorVoice: string };
      availableVoices: Array<{ id: string }>;
    };
    expect(castPayload.voiceCast.enabled).toBe(false);
    expect(castPayload.availableVoices.length).toBeGreaterThan(0);

    const saveCastRes = await app.request("/api/novels/quality-harbor/voice-cast", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voiceCast: {
          enabled: true,
          narratorVoice: castPayload.availableVoices[0]!.id,
          defaultMaleVoice: castPayload.availableVoices[1]?.id ?? castPayload.availableVoices[0]!.id,
          characterVoices: {
            林彻: { voice: castPayload.availableVoices[1]?.id ?? castPayload.availableVoices[0]!.id },
          },
        },
      }),
    });
    expect(saveCastRes.status).toBe(200);

    // 3. Automated Quality Eval API
    const evalRes = await app.request("/api/novels/quality-harbor/eval");
    expect(evalRes.status).toBe(200);
    const evalData = (await evalRes.json()) as {
      report: { chaptersEvaluated: number; consistency: { styleReferenceEnabled: boolean } };
      markdown: string;
    };
    expect(evalData.report.chaptersEvaluated).toBe(1);
    expect(evalData.report.consistency.styleReferenceEnabled).toBe(true);
    expect(evalData.markdown).toContain("质检雾港");
  });

  it("tracks JobManager livePreview without polluting replay buffer and supports inline-rewrite API", async () => {
    // 1. JobManager live streaming preview & replay ring buffer isolation
    const jm = new JobManager();
    const receivedTypes: string[] = [];
    const { unsubscribe } = jm.subscribe("stream-demo", (item) => {
      receivedTypes.push(item.event.type);
    });

    let releaseRunner!: () => void;
    const runnerGate = new Promise<void>((resolve) => {
      releaseRunner = resolve;
    });

    jm.startJob("stream-demo", "run", async ({ emit }) => {
      emit({ type: "stage_started", chapterNumber: 1, stage: "DRAFT" });
      emit({
        type: "text_stream_start",
        chapterNumber: 1,
        stage: "DRAFT",
        label: "第 1 章初稿撰稿中",
      });
      emit({
        type: "text_stream_delta",
        chapterNumber: 1,
        stage: "DRAFT",
        delta: "海风拍在铁皮棚顶上。",
        accumulatedChars: 10,
      });
      emit({
        type: "text_stream_delta",
        chapterNumber: 1,
        stage: "DRAFT",
        delta: "陈砚合上账本。",
        accumulatedChars: 17,
      });
      await runnerGate;
      emit({ type: "text_stream_end", chapterNumber: 1, stage: "DRAFT", totalChars: 17 });
      emit({
        type: "chapter_committed",
        chapterNumber: 1,
        title: "测试章",
        wordCount: 17,
        finalScore: 90,
      });
    });

    // Wait briefly for runner to emit up to runnerGate
    await new Promise((r) => setTimeout(r, 20));
    const snapMid = jm.getSnapshot("stream-demo");
    expect(snapMid?.livePreview?.streaming).toBe(true);
    expect(snapMid?.livePreview?.text).toBe("海风拍在铁皮棚顶上。陈砚合上账本。");
    expect(snapMid?.livePreview?.charCount).toBe(17);

    // Late subscriber replay must NOT contain raw text_stream_delta events!
    const lateSub = jm.subscribe("stream-demo", () => {});
    expect(lateSub.replay.some((e) => e.event.type === "text_stream_delta")).toBe(false);
    expect(lateSub.replay.some((e) => e.event.type === "stage_started")).toBe(true);
    lateSub.unsubscribe();

    releaseRunner();
    await new Promise((r) => setTimeout(r, 30));
    expect(jm.getSnapshot("stream-demo")?.livePreview).toBeNull();
    expect(receivedTypes).toContain("text_stream_delta");
    unsubscribe();

    // 2. Reader inline-rewrite API -> preview -> apply via PUT chapter -> diff recorded
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-inline-rewrite-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "inline-book");

    const mockInlineGateway: LLMGateway = {
      async complete(): Promise<LLMCallResult> {
        return {
          content:
            "林彻用指腹擦去单据边角的潮渍，盯着三号泊位铁门内缓缓熄灭的冷库指示灯，低声道：“半小时前这里有人拉过电闸。”",
          model: "mock-inline-editor",
          promptTokens: 280,
          cacheHitTokens: 0,
          completionTokens: 52,
          estimatedCostUsd: 0.0005,
          durationMs: 18,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 280,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 52,
        estimatedCostUsd: 0.0005,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      gatewayFactory: () => mockInlineGateway,
    });

    // Validation: custom mode requires instruction
    const badRes = await app.request("/api/novels/inline-book/chapters/1/inline-rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        selectedText: "林彻推开三号泊位的铁门，闻到浓重的海腥味。",
        action: "custom",
      }),
    });
    expect(badRes.status).toBe(400);

    // Valid inline rewrite request
    const chBefore = (await (
      await app.request("/api/novels/inline-book/chapters/1")
    ).json()) as { title: string; body: string };
    const firstPara = chBefore.body.split(/\n+/).map((s) => s.trim()).find(Boolean)!;

    const rewriteRes = await app.request("/api/novels/inline-book/chapters/1/inline-rewrite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        selectedText: firstPara,
        action: "sensory",
      }),
    });
    expect(rewriteRes.status).toBe(200);
    const rewriteData = (await rewriteRes.json()) as {
      ok: boolean;
      originalText: string;
      rewrittenText: string;
      previewFullBody: string;
      wordCountBefore: number;
      wordCountAfter: number;
    };
    expect(rewriteData.ok).toBe(true);
    expect(rewriteData.originalText).toBe(firstPara);
    expect(rewriteData.rewrittenText).toContain("半小时前这里有人拉过电闸");
    expect(rewriteData.previewFullBody).toContain(rewriteData.rewrittenText);

    // Apply replacement via PUT chapter -> records chapter Diff & runs Linter
    const saveRes = await app.request("/api/novels/inline-book/chapters/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: chBefore.title,
        body: rewriteData.previewFullBody,
      }),
    });
    expect(saveRes.status).toBe(200);

    const diffRes = await app.request("/api/novels/inline-book/chapters/1/diff");
    expect(diffRes.status).toBe(200);
    const diffData = (await diffRes.json()) as {
      diff: { beforeBody: string; afterBody: string; source: string } | null;
    };
    expect(diffData.diff?.source).toBe("manual_edit");
    expect(diffData.diff?.afterBody).toContain("半小时前这里有人拉过电闸");
  });

  it("reshapes an existing novel style-guide.md and syncs narrativeMode via POST /api/novels/:slug/style/reshape-guide", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-reshape-style-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "reshape-book");

    let capturedPrompt = "";
    const mockReshapeGateway: LLMGateway = {
      complete: async (req): Promise<LLMCallResult> => {
        capturedPrompt = req.messages.map((m) => m.content).join("\n");
        return {
          content:
            "# 叙事与语感手册（网文爽文重塑版）\n\n## 一、强主控与直给爽点\n1. 环境描写极简（单处不超过两句），冲突与赌注摊牌直给，允许主角陈砚直白犀利的内心算账。\n2. 每次破局必须正面压制对手并交付明确筹码收获落袋，拒绝谜语人与放虎归山。",
          model: "mock-chat",
          promptTokens: 200,
          completionTokens: 110,
          cacheHitTokens: 0,
          cacheMissTokens: 200,
          costUsd: 0.001,
          latencyMs: 8,
        };
      },
      getUsage: () => ({
        totalPromptTokens: 200,
        totalCacheHitTokens: 0,
        totalCompletionTokens: 110,
        estimatedCostUsd: 0.001,
      }),
      loadUsage: () => {},
      setEventListener: () => {},
    };

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      gatewayFactory: () => mockReshapeGateway,
    });

    const reshapeRes = await app.request("/api/novels/reshape-book/style/reshape-guide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        narrativeMode: "high_payoff",
        customHint: "砍掉多余港口雾气景物，冲突更爽利",
        saveToNovel: true,
      }),
    });
    expect(reshapeRes.status).toBe(200);
    const reshapeData = (await reshapeRes.json()) as {
      ok: boolean;
      targetMode: string;
      saved: boolean;
      styleGuideMarkdown: string;
      style: { narrativeMode: string };
    };
    expect(reshapeData.ok).toBe(true);
    expect(reshapeData.targetMode).toBe("high_payoff");
    expect(reshapeData.saved).toBe(true);
    expect(reshapeData.style.narrativeMode).toBe("high_payoff");
    expect(reshapeData.styleGuideMarkdown).toContain("网文爽文重塑版");
    expect(capturedPrompt).toContain("砍掉多余港口雾气景物");
    expect(capturedPrompt).toContain("陈砚");

    // Verify persisted on disk via GET /api/novels/:slug/bible
    const bibleAfter = (await (
      await app.request("/api/novels/reshape-book/bible")
    ).json()) as {
      styleGuideMarkdown: string;
      config: { style: { narrativeMode: string } };
    };
    expect(bibleAfter.styleGuideMarkdown).toContain("网文爽文重塑版");
    expect(bibleAfter.config.style.narrativeMode).toBe("high_payoff");
  });

  it("supports Writer Briefing, editable foreshadowing/timeline ledgers, and transparent AI context preview & pinning", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-writer-briefing-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "briefing-book");

    const app = createServerApp({ novelsRootDir: tmpRoot });

    // 1. GET /memory includes itemCustody, chapterSummaries & contextPin
    const memRes = await app.request("/api/novels/briefing-book/memory");
    expect(memRes.status).toBe(200);
    const memData = (await memRes.json()) as {
      itemCustody: Array<{ displayName: string }>;
      chapterSummaries: Array<{ chapterNumber: number }>;
      contextPin: { includeWorldLedger: boolean };
    };
    expect(Array.isArray(memData.itemCustody)).toBe(true);
    expect(memData.chapterSummaries.length).toBeGreaterThan(0);
    expect(memData.contextPin.includeWorldLedger).toBe(true);

    // 2. GET /briefing returns structured Markdown snapshot
    const briefRes = await app.request("/api/novels/briefing-book/briefing");
    expect(briefRes.status).toBe(200);
    const briefData = (await briefRes.json()) as { markdown: string; completedChapters: number };
    expect(briefData.markdown).toContain("当前创作态势简报");
    expect(briefData.markdown).toContain("全书关键物品与归属总表");

    // 3. PUT /foreshadowing persists manual edits
    const fsPutRes = await app.request("/api/novels/briefing-book/foreshadowing", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        foreshadowing: [
          {
            id: "fs_001",
            plantedChapter: 1,
            summary: "冷库第四箱货单的隐藏签收人",
            clues: ["签收栏被墨水涂抹"],
            status: "hinted",
          },
        ],
      }),
    });
    expect(fsPutRes.status).toBe(200);

    // 4. PUT /timeline persists writer timeline adjustments
    const tlPutRes = await app.request("/api/novels/briefing-book/timeline", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timeline: {
          currentDay: 5,
          timeOfDay: "傍晚",
          seasonOrDate: "初冬",
          recentEvents: [{ chapter: 1, day: 1, event: "核验箱单" }],
        },
      }),
    });
    expect(tlPutRes.status).toBe(200);

    // 5. PUT /context-pin & POST /context-preview reflect writer selections and token totals
    const pinPutRes = await app.request("/api/novels/briefing-book/context-pin", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contextPin: {
          pinnedFactionIds: [],
          excludedFactionIds: [],
          pinnedCharacterIds: [],
          excludedCharacterIds: [],
          pinnedFactIds: [],
          excludedFactIds: [],
          pinnedForeshadowingIds: ["fs_001"],
          pinnedHistoryChapters: [1],
          includeWorldBible: false,
          includeStyleGuide: true,
          includeWorldLedger: true,
          includeNumericLedger: true,
          includePreviousChapterTail: true,
          recentSummariesCount: 4,
          customBriefingNote: "请重点承接第四箱货单签收人线索。",
          updatedAt: "",
        },
      }),
    });
    expect(pinPutRes.status).toBe(200);

    const previewRes = await app.request("/api/novels/briefing-book/context-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(previewRes.status).toBe(200);
    const previewData = (await previewRes.json()) as {
      preview: {
        existingSections: Array<{ id: string; enabled: boolean; content: string }>;
        upcomingSections: Array<{ id: string; content: string }>;
        totals: { totalTokens: number; existingTokens: number; upcomingTokens: number };
      };
    };
    expect(previewData.preview.totals.totalTokens).toBeGreaterThan(0);
    const wb = previewData.preview.existingSections.find((s) => s.id === "world_bible");
    expect(wb?.enabled).toBe(false);
    const dir = previewData.preview.upcomingSections.find((s) => s.id === "director_notes");
    expect(dir?.content).toContain("第四箱货单签收人线索");
  });

  it("supports creating manual chapters, AI context-aware continuation, and batch ingest-state", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-cowrite-phase2-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "cowrite-book");

    const mockGateway: LLMGateway = {
      complete: async (req): Promise<LLMCallResult> => {
        if (req.role === "archivist") {
          return {
            content: JSON.stringify({
              chapterSummary: {
                summary: "陈砚在新建章节中查出冷库秘密通道。",
                keyEvents: ["发现冷库秘密通道"],
                unresolvedThreads: ["通道尽头通向何处"],
              },
              characterUpdates: [],
              newCharacters: [],
              newForeshadowing: [],
              foreshadowingUpdates: [],
              worldUpdates: {
                factionsUpsert: [
                  {
                    id: "fac_smuggler",
                    name: "暗港冷链帮",
                    stance: "hostile",
                    territory: "地下冷库通道",
                    powerLevel: "地下走私网",
                    notes: "第2章首次暴露据点",
                    lastUpdatedVolume: 1,
                  },
                ],
              },
              timelineAdvance: { daysElapsed: 0, newTimeOfDay: "深夜" },
            }),
            model: "mock-chat",
            promptTokens: 250,
            completionTokens: 120,
            cacheHitTokens: 0,
            cacheMissTokens: 250,
            costUsd: 0.0004,
            latencyMs: 5,
          };
        }
        return {
          content: "陈砚把强光手电压低半寸，光束扫过冷库铁门底缝里那道新蹭出的油渍。",
          model: "mock-chat",
          promptTokens: 320,
          completionTokens: 45,
          cacheHitTokens: 0,
          cacheMissTokens: 320,
          costUsd: 0.0004,
          latencyMs: 5,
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

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      gatewayFactory: () => mockGateway,
    });

    // 1. AI context-aware continuation for a new Chapter 2 draft
    const contRes = await app.request("/api/novels/cowrite-book/chapters/2/continue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "冷库暗道",
        currentBody: "雾气沿着铁门往下沉，陈砚停住脚步。",
        mode: "paragraph",
        writerIntent: "用手电发现铁门底缝的油渍线索",
      }),
    });
    expect(contRes.status).toBe(200);
    const contData = (await contRes.json()) as {
      ok: boolean;
      continuation: string;
      contextTokensEstimate: number;
    };
    expect(contData.ok).toBe(true);
    expect(contData.continuation).toContain("强光手电");
    expect(contData.contextTokensEstimate).toBeGreaterThan(0);

    // 2. Create Chapter 2 manually via POST /chapters
    const createRes = await app.request("/api/novels/cowrite-book/chapters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "冷库暗道",
        body: `雾气沿着铁门往下沉，陈砚停住脚步。\n\n${contData.continuation}`,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { ok: boolean; chapterNumber: number };
    expect(created.ok).toBe(true);
    expect(created.chapterNumber).toBe(2);

    // 3. Batch ingest existing chapters 1..2 via POST /ingest-state
    const ingestRes = await app.request("/api/novels/cowrite-book/ingest-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromChapter: 1, toChapter: 2 }),
    });
    expect(ingestRes.status).toBe(202);

    // Wait briefly for the async mock ingest job to complete
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 30));
      const ov = (await (await app.request("/api/novels/cowrite-book")).json()) as {
        job: { status: string } | null;
      };
      if (!ov.job || ov.job.status !== "running") break;
    }

    const memAfter = (await (await app.request("/api/novels/cowrite-book/memory")).json()) as {
      worldLedger: { factions: Array<{ name: string }> };
    };
    expect(memAfter.worldLedger.factions.some((f) => f.name === "暗港冷链帮")).toBe(true);
  });

  it("supports editing Previously-On chapter summaries and running 0-Token consistency checks", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-phase3-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "phase3-book");

    const app = createServerApp({ novelsRootDir: tmpRoot });

    // 1. Edit Chapter 1 Previously-On summary
    const sumRes = await app.request("/api/novels/phase3-book/summaries/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        summary: "陈砚核验三号泊位冷库箱单，确认少了一箱精密轴承并锁定暗账线索。",
        keyEvents: ["核验冷库箱单", "锁定精密轴承失踪"],
        unresolvedThreads: ["第四箱轴承去向"],
        endingState: "陈砚在雨夜冷库外盯紧了翡翠航运的货车。",
      }),
    });
    expect(sumRes.status).toBe(200);
    const sumData = (await sumRes.json()) as {
      ok: boolean;
      summary: { summary: string; endingState?: string };
    };
    expect(sumData.ok).toBe(true);
    expect(sumData.summary.endingState).toContain("翡翠航运的货车");

    // 2. Seed a dead character to verify live 0-Token consistency check catches conflicts
    await app.request("/api/novels/phase3-book/characters", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        characters: [
          {
            id: "char_dead_guard",
            name: "赵老栓",
            gender: "male",
            aliases: [],
            role: "minor",
            status: "dead",
            location: "三号泊位",
            personalityCore: "老实",
            speechStyle: "木讷",
            voiceSamples: ["“锁好了。”"],
            currentGoal: "无",
            inventory: [],
            archivedItems: ["三号冷库旧铜钥"],
            coreFacts: [],
            knownFacts: [],
            relationships: {},
            lastAppearedChapter: 1,
          },
        ],
      }),
    });

    const checkRes = await app.request("/api/novels/phase3-book/chapters/1/consistency-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "赵老栓推门走进来冷笑说道：“东西我收下了。”随后他掏出三号冷库旧铜钥丢在桌上。",
      }),
    });
    expect(checkRes.status).toBe(200);
    const checkData = (await checkRes.json()) as {
      ok: boolean;
      report: { verdict: string; issues: Array<{ code: string }> };
    };
    expect(checkData.ok).toBe(true);
    expect(checkData.report.verdict).toBe("CONFLICT");
    expect(checkData.report.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["dead_character_acting", "archived_item_used"]),
    );
  });

  it("persists craft strategy (outlinerBakeoff & keyChapterWriterUpgrade), optional writerKeyChapter route, and readerPromises", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-craft-ui-"));
    tempDirs.push(tmpRoot);
    await seedTestNovel(tmpRoot, "craft-ui-book");

    const app = createServerApp({ novelsRootDir: tmpRoot });

    // 1. Update craft strategy via PUT /style (including tiered autonomyMode)
    const styleRes = await app.request("/api/novels/craft-ui-book/style", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        craft: {
          autonomyMode: "director_every_chapter",
          outlinerBakeoff: "always",
          keyChapterWriterUpgrade: "auto_pro",
        },
      }),
    });
    expect(styleRes.status).toBe(200);
    const styleData = (await styleRes.json()) as {
      ok: boolean;
      style: {
        craft: {
          autonomyMode: string;
          outlinerBakeoff: string;
          keyChapterWriterUpgrade: string;
        };
      };
    };
    expect(styleData.style.craft.autonomyMode).toBe("director_every_chapter");
    expect(styleData.style.craft.outlinerBakeoff).toBe("always");
    expect(styleData.style.craft.keyChapterWriterUpgrade).toBe("auto_pro");

    // Verify L4 full_auto can also be explicitly selected
    const l4Res = await app.request("/api/novels/craft-ui-book/style", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ craft: { autonomyMode: "full_auto" } }),
    });
    expect(l4Res.status).toBe(200);
    const l4Data = (await l4Res.json()) as { style: { craft: { autonomyMode: string } } };
    expect(l4Data.style.craft.autonomyMode).toBe("full_auto");

    // 2. Enable and then clear optional writerKeyChapter via PUT /models
    const bibleRes = await app.request("/api/novels/craft-ui-book/bible");
    const bible = (await bibleRes.json()) as {
      config: {
        providers: Record<string, unknown>;
        models: Record<string, { provider: string; model: string; thinking: boolean; maxTokens: number }>;
      };
    };

    const enableRouteRes = await app.request("/api/novels/craft-ui-book/models", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providers: bible.config.providers,
        models: {
          ...bible.config.models,
          writerKeyChapter: {
            provider: "deepseek",
            model: "deepseek-reasoner",
            thinking: true,
            maxTokens: 16384,
          },
        },
      }),
    });
    expect(enableRouteRes.status).toBe(200);
    const enabledBody = (await enableRouteRes.json()) as {
      ok: boolean;
      config: { models: { writerKeyChapter?: { model: string } } };
    };
    expect(enabledBody.config.models.writerKeyChapter?.model).toBe("deepseek-reasoner");

    const clearRouteRes = await app.request("/api/novels/craft-ui-book/models", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providers: bible.config.providers,
        models: {
          ...bible.config.models,
          writerKeyChapter: null,
        },
      }),
    });
    expect(clearRouteRes.status).toBe(200);
    const clearedBody = (await clearRouteRes.json()) as {
      ok: boolean;
      config: { models: { writerKeyChapter?: { model: string } } };
    };
    expect(clearedBody.config.models.writerKeyChapter).toBeUndefined();

    // 3. Persist readerPromises via PUT /world-ledger
    const ledgerRes = await app.request("/api/novels/craft-ui-book/world-ledger", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        worldLedger: {
          currentStage: "雾港三号码头",
          protagonistTier: "调查员",
          powerLadderSummary: "",
          factions: [],
          regions: [],
          resources: [],
          readerPromises: [
            {
              id: "rp_001",
              category: "mystery",
              promise: "揭开第四箱失踪轴承的幕后买家",
              createdChapter: 1,
              lastAdvancedChapter: 1,
              targetWithinChapters: 4,
              status: "active",
            },
          ],
          updatedAtVolume: 1,
        },
      }),
    });
    expect(ledgerRes.status).toBe(200);
    const memAfter = (await (await app.request("/api/novels/craft-ui-book/memory")).json()) as {
      worldLedger: { readerPromises?: Array<{ id: string; promise: string }> };
    };
    expect(memAfter.worldLedger.readerPromises?.[0]?.id).toBe("rp_001");
    expect(memAfter.worldLedger.readerPromises?.[0]?.promise).toContain("第四箱失踪轴承");
  });
});
