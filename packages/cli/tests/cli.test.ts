import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FileSystemNovelRepository,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  createEmptyWorldLedger,
} from "@story-forge/core";
import {
  formatCanonicalFactLine,
  parseApiKeyEnvArg,
  parseAutonomyFlag,
  parseEnumArg,
  parseIntArg,
  parsePositiveFloatArg,
  program,
  resolveCliVersion,
} from "../src/index.js";
import { createCliEventRenderer } from "../src/renderer.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const d of tempDirs.splice(0)) {
    await fs.rm(d, { recursive: true, force: true });
  }
});

describe("Story Forge CLI argument parsers, renderer & subcommands", () => {
  it("parses autonomy tiers (L2/L3/L4), API key env vars, numeric bounds, and synced workspace version", async () => {
    const rootPkg = JSON.parse(
      await fs.readFile(path.resolve(process.cwd(), "package.json"), "utf8"),
    ) as { version: string };
    expect(resolveCliVersion()).toBe(rootPkg.version);
    expect(parseAutonomyFlag("L2")).toBe("director_every_chapter");
    expect(parseAutonomyFlag("l3")).toBe("director_key_chapters");
    expect(parseAutonomyFlag("L4")).toBe("full_auto");
    expect(parseAutonomyFlag("director_key_chapters")).toBe("director_key_chapters");
    expect(() => parseAutonomyFlag("L9")).toThrow(/无效/);

    expect(parseApiKeyEnvArg("openai_api_key")).toBe("OPENAI_API_KEY");
    expect(() => parseApiKeyEnvArg("PATH")).toThrow(/_API_KEY/);

    expect(parseIntArg("60", "--chapters", 3, 2000)).toBe(60);
    expect(() => parseIntArg("2", "--chapters", 3, 2000)).toThrow(/超出允许范围/);
    expect(parsePositiveFloatArg("12.5", "--budget")).toBe(12.5);
    expect(parseEnumArg("ongoing", "--serial", ["fixed", "ongoing"] as const)).toBe("ongoing");
  });

  it("formats active, expired, superseded & pinned canonical facts and renders stream + hookPullScore events", () => {
    const activePinned = formatCanonicalFactLine({
      id: "fact_1",
      category: "rule",
      fact: "主角每天最多动用三次溯源",
      sourceChapter: 1,
      status: "active",
      pinned: true,
    });
    expect(activePinned).toContain("active");
    expect(activePinned).toContain("pinned");

    const expiredTimeline = formatCanonicalFactLine({
      id: "fact_2",
      category: "timeline",
      fact: "三日后集市开启",
      sourceChapter: 2,
      status: "expired",
      expiresAtChapter: 5,
      expiresAtDay: 4,
    });
    expect(expiredTimeline).toContain("expired");
    expect(expiredTimeline).toContain("有效期至第5章 至Day4");

    const lines: string[] = [];
    const ttyChunks: string[] = [];
    const renderer = createCliEventRenderer({
      verboseLlm: true,
      isTTY: true,
      log: (line) => lines.push(line),
      writeStdout: (chunk) => ttyChunks.push(chunk),
    });

    renderer({ type: "text_stream_start", chapterNumber: 1, stage: "DRAFT" });
    renderer({ type: "text_stream_delta", chapterNumber: 1, stage: "DRAFT", delta: "正文", accumulatedChars: 200 });
    renderer({ type: "text_stream_end", chapterNumber: 1, stage: "DRAFT", totalChars: 2400 });
    renderer({
      type: "critic_completed",
      chapterNumber: 1,
      attempt: 1,
      review: {
        pass: true,
        overallScore: 91,
        naturalnessScore: 89,
        clarityScore: 92,
        engagementScore: 90,
        hookPullScore: 93,
        continuityErrors: [],
        oocIssues: [],
        missingBeats: [],
        bloatIssues: [],
        naturalnessIssues: [],
        engagementIssues: [],
        revisionInstructions: [],
      },
    });

    expect(ttyChunks.join("")).toContain("已生成 200 字");
    expect(ttyChunks.join("")).toContain("完成（共 2400 字）");
    expect(lines.some((l) => l.includes("追读=93"))).toBe(true);
  });

  it("executes CLI lint (with beatWeights + 0-Token consistency check), facts, and status against a novel directory", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-cli-exec-"));
    tempDirs.push(tmpDir);
    const repo = new FileSystemNovelRepository(tmpDir);
    await repo.initStructure();
    const cfg = createDefaultNovelConfig({
      slug: "cli-book",
      title: "命令行集成测试卷",
      genre: "悬疑",
      premise: "测试 CLI lint / facts / status 全链路",
      targetTotalChapters: 20,
      chaptersPerVolume: 5,
    });
    await repo.writeConfig(cfg);
    await repo.writeCharacters([
      {
        id: "char_hero",
        name: "陈砚",
        gender: "male",
        aliases: [],
        role: "protagonist",
        status: "alive",
        location: "三号泊位",
        personalityCore: "冷静",
        speechStyle: "简短",
        voiceSamples: ["看单子。"],
        currentGoal: "查清货箱",
        inventory: ["防水手电"],
        knownFacts: [],
        relationships: {},
        lastAppearedChapter: 1,
      },
    ]);
    await repo.writeWorldLedger(createEmptyWorldLedger());
    await repo.writeCanonicalFacts([
      {
        id: "fact_01",
        category: "timeline",
        fact: "两日后船期截止",
        sourceChapter: 1,
        status: "expired",
        expiresAtChapter: 3,
      },
    ]);
    await repo.writeChapterBeats({
      chapterNumber: 1,
      volumeNumber: 1,
      title: "夜查",
      povCharacter: "陈砚",
      openingType: "action",
      endingType: "hook_dialogue",
      emotionalBeat: "buildup",
      conflictPattern: "现场排查",
      featuredCharacters: ["char_hero"],
      beats: [
        {
          order: 1,
          weight: "brief",
          sceneLocation: "三号泊位",
          characters: ["陈砚"],
          action: "核对夜班货单",
          delta: "发现编号缺失",
        },
        {
          order: 2,
          weight: "spotlight",
          sceneLocation: "值班室",
          characters: ["陈砚"],
          action: "调取监控录像",
          delta: "锁定异常进港时段",
        },
      ],
      doNotRecap: [],
      forbiddenClosingMotifs: [],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: [],
      targetWordRange: [1200, 2600],
    });
    await repo.writeChapterText(
      1,
      "夜查",
      "海雾压过三号泊位。陈砚打亮防水手电，逐行比对夜班货单上的铅字编号。\n\n“第三页被人撕过，”他合上夹板，朝值班室抬了抬下巴，“把昨晚的监控调出来。”",
    );
    await repo.appendChapterSummary({
      chapterNumber: 1,
      volumeNumber: 1,
      title: "夜查",
      wordCount: 72,
      openingType: "action",
      endingType: "hook_dialogue",
      emotionalBeat: "buildup",
      conflictPattern: "现场排查",
      summary: "陈砚发现夜班货单缺页。",
      keyEvents: ["发现货单缺页"],
      unresolvedThreads: ["缺页去向"],
    });
    await repo.writeRunState({
      completedChapters: 1,
      currentChapter: 2,
      currentStage: "OUTLINE",
      rewriteAttempt: 0,
      usage: {
        totalPromptTokens: 100,
        totalCacheHitTokens: 60,
        totalCompletionTokens: 50,
        estimatedCostUsd: 0.001,
      },
      updatedAt: new Date().toISOString(),
    });

    const capturedLogs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args) => {
      capturedLogs.push(args.map(String).join(" "));
    });
    try {
      await program.parseAsync(["node", "story-forge", "lint", tmpDir]);
      await program.parseAsync(["node", "story-forge", "facts", tmpDir]);
      await program.parseAsync(["node", "story-forge", "status", tmpDir]);
    } finally {
      spy.mockRestore();
      repo.close();
    }

    const combined = capturedLogs.join("\n");
    expect(combined).toContain("0-Token 一致性体检");
    expect(combined).toContain("expired");
    expect(combined).toContain("《命令行集成测试卷》");
  });
});
