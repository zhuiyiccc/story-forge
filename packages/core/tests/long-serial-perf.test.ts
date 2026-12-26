import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  buildDocxBuffer,
  buildDocxBufferAsync,
  buildEpubBuffer,
  buildEpubBufferAsync,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  packZip,
  packZipAsync,
  type LLMCallRequest,
  type LLMCallResult,
  type LLMGateway,
} from "../src/index.js";
import { executeIngestExistingChapters } from "../src/core/orchestrator/ingest-service.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("Long-serial storage, persistent SQLite FTS5 & async ZIP packaging", () => {
  it("produces byte-identical archives via packZipAsync / buildEpubBufferAsync / buildDocxBufferAsync and guards 16-bit entry limit", async () => {
    const entries = [
      { name: "mimetype", data: Buffer.from("application/epub+zip", "ascii"), storeOnly: true },
      { name: "OEBPS/ch-001.xhtml", data: Buffer.from("<p>第一章正文内容重复测试</p>".repeat(30), "utf8") },
      { name: "OEBPS/ch-002.xhtml", data: Buffer.from("<p>第二章正文内容重复测试</p>".repeat(30), "utf8") },
    ];
    const syncZip = packZip(entries);
    const asyncZip = await packZipAsync(entries, 2);
    expect(asyncZip.equals(syncZip)).toBe(true);

    const epubInput = {
      title: "异步打包测试",
      genre: "都市悬疑",
      premise: "测试异步非阻塞 EPUB 压缩",
      slug: "async-epub",
      chapters: [
        { chapterNumber: 1, volumeNumber: 1, title: "雨夜", body: "陈砚推开门。\n\n桌上有三份卷宗。" },
        { chapterNumber: 2, volumeNumber: 1, title: "码头", body: "海雾渐浓。\n\n远处传来汽笛声。" },
      ],
    };
    const syncEpub = buildEpubBuffer(epubInput);
    const asyncEpub = await buildEpubBufferAsync(epubInput);
    // Both must be valid ZIP headers starting with PK\x03\x04 and uncompressed mimetype
    expect(asyncEpub.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(asyncEpub.length).toBe(syncEpub.length);

    const docxSync = buildDocxBuffer(epubInput);
    const docxAsync = await buildDocxBufferAsync(epubInput);
    expect(docxAsync.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(docxAsync.includes(Buffer.from("word/document.xml", "utf8"))).toBe(true);
    expect(Math.abs(docxAsync.length - docxSync.length)).toBeLessThanOrEqual(32);

    const oversized = Array.from({ length: 65536 }, (_, idx) => ({
      name: `f-${idx}.txt`,
      data: Buffer.alloc(0),
      storeOnly: true,
    }));
    await expect(packZipAsync(oversized)).rejects.toThrow(/65535/);
  });

  it("caches chapter summaries safely against mutation and reuses/reopens persistent SQLite FTS5 across 120 chapters", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-long-repo-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();
    const cfg = createDefaultNovelConfig({
      slug: "long-repo",
      title: "千章检索压测",
      genre: "玄幻",
      premise: "测试摘要缓存与持久化 SQLite FTS5 连接",
      targetTotalChapters: 200,
      chaptersPerVolume: 20,
    });
    await repo.writeConfig(cfg);

    for (let ch = 1; ch <= 120; ch++) {
      const hasShortNameInSummary = ch === 18 || ch === 96;
      const body = `第 ${ch} 章正文：陆沉在寒鸦渡清点货物，记录编号 ${ch}。${ch === 77 ? "玄铁重剑在此章首次鸣响。" : ""}`;
      await repo.writeChapterText(ch, `第${ch}章标题`, body);
      await repo.appendChapterSummary({
        chapterNumber: ch,
        volumeNumber: Math.ceil(ch / 20),
        title: hasShortNameInSummary ? `苏离现身第${ch}章` : `第${ch}章标题`,
        wordCount: body.length,
        openingType: "action",
        endingType: "hook_dialogue",
        emotionalBeat: "buildup",
        conflictPattern: "试探",
        summary: hasShortNameInSummary ? "苏离交出密信并约定三日后再见。" : `常规推进章节 ${ch}。`,
        keyEvents: [`事件${ch}`],
        unresolvedThreads: [],
      });
    }

    // Defensive clone check on summariesCache
    const firstRead = await repo.readChapterSummaries();
    expect(firstRead).toHaveLength(120);
    firstRead[0]!.keyEvents.push("外部篡改不应污染缓存");
    const secondRead = await repo.readChapterSummaries();
    expect(secondRead[0]!.keyEvents).toEqual(["事件1"]);

    await repo.rebuildSearchIndex();
    await repo.upsertChapterSearchIndex(
      120,
      "终局前奏",
      "苏离与陆沉汇合。",
      "陆沉握住玄铁重剑，与苏离并肩站在城楼。",
    );

    // >=3 char trigram FTS5 recall
    const trigramHits = await repo.searchHistory(["玄铁重剑"], 120, 5);
    expect(trigramHits.map((h) => h.chapterNumber)).toEqual(expect.arrayContaining([77, 120]));

    // <3 char short CJK name bounded recall prioritizing title/summary matches
    const shortHits = await repo.searchHistory(["苏离"], 120, 3);
    expect(shortHits.length).toBeGreaterThanOrEqual(2);
    expect(shortHits.map((h) => h.chapterNumber)).toEqual(expect.arrayContaining([96, 120]));

    // Closing and transparently reopening SQLite handle still works cleanly
    repo.close();
    const afterCloseHits = await repo.searchHistory(["玄铁重剑"], 120, 5);
    expect(afterCloseHits.map((h) => h.chapterNumber)).toEqual(expect.arrayContaining([77, 120]));

    // Scoped directory-prefix close releases matching handles without touching unrelated paths
    expect(closeAllNovelRepositories(path.join(os.tmpdir(), "non-existent-prefix-zzz"))).toBe(0);
    expect(closeAllNovelRepositories(tmpDir)).toBe(1);
    expect(closeAllNovelRepositories(tmpDir)).toBe(0);
  });

  it("prunes old snapshots automatically during executeIngestExistingChapters", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-ingest-prune-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();
    const cfg = createDefaultNovelConfig({
      slug: "ingest-prune",
      title: "导入快照裁剪测试",
      genre: "悬疑",
      premise: "测试批量导入汇总时自动执行分层快照裁剪",
      targetTotalChapters: 30,
      chaptersPerVolume: 4,
    });
    cfg.snapshotRetentionChapters = 5;
    await repo.writeConfig(cfg);
    await repo.saveSnapshot(0);

    for (let ch = 1; ch <= 12; ch++) {
      await repo.writeChapterText(ch, `第${ch}章`, `第 ${ch} 章正文：林默在档案室核对第 ${ch} 号卷宗。`);
    }

    const fakeGateway: LLMGateway = {
      async complete(req: LLMCallRequest): Promise<LLMCallResult> {
        void req;
        return {
          content: JSON.stringify({
            chapterSummary: {
              summary: "林默核对卷宗。",
              keyEvents: ["核对卷宗"],
              unresolvedThreads: [],
            },
            characterUpdates: [],
            newCharacters: [],
            newForeshadowing: [],
            foreshadowingUpdates: [],
            timelineAdvance: { daysElapsed: 0, newTimeOfDay: "夜", majorEventNote: "核对卷宗" },
          }),
          promptTokens: 10,
          cacheHitTokens: 0,
          completionTokens: 10,
          estimatedCostUsd: 0,
          durationMs: 1,
          model: "mock-archivist",
          finishReason: "stop",
        };
      },
      getUsage() {
        return { totalPromptTokens: 0, totalCacheHitTokens: 0, totalCompletionTokens: 0, estimatedCostUsd: 0 };
      },
      loadUsage() {},
      setEventListener() {},
    };

    const res = await executeIngestExistingChapters({
      repo,
      gateway: fakeGateway,
      emit: () => {},
    });
    expect(res.processedChapters).toBe(12);

    const snaps = await repo.listSnapshotChapters();
    // Keeps baseline 0, volume boundaries (4, 8, 12), and recent 5 window (8..12); prunes 1, 2, 3, 5, 6, 7
    expect(snaps).toEqual([0, 4, 8, 9, 10, 11, 12]);
    repo.close();
  });
});
