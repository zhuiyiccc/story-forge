import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import {
  FileSystemNovelRepository,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
  type ChapterBeats,
  type ChapterReviewLog,
  type LLMGateway,
  type StyleLintReport,
} from "@story-forge/core";
import { createServerApp } from "../apps/server/src/app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const port = Number.parseInt(process.env.E2E_PORT ?? "4173", 10);

/**
 * Generates a valid, decodable silent PCM WAV buffer (~0.35s @ 16kHz mono)
 * so Chromium's HTMLAudioElement genuinely plays, tracks playbackRate, and fires `ended`.
 */
function createPlayableSilentWav(durationSec = 0.35): Buffer {
  const sampleRate = 16000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buf = Buffer.alloc(44 + dataSize);

  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE((sampleRate * numChannels * bitsPerSample) / 8, 28);
  buf.writeUInt16LE((numChannels * bitsPerSample) / 8, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

function buildLongChapterBody(chapterNum: number, uniqueKeyword: string): string {
  const paragraphs: string[] = [];
  for (let i = 1; i <= 26; i++) {
    if (i === 12) {
      paragraphs.push(
        `第${chapterNum}章第${i}段：码头铁门在夜风里吱呀作响，陈砚把折叠好的原始提单按在桌角，低声说出关键线索「${uniqueKeyword}」。远处塔吊的红色警示灯每隔三秒亮起一次，把窗台上的水珠照得发冷。`,
      );
    } else if (i % 4 === 0) {
      paragraphs.push(
        `“别急着签字，”邵家栋端起保温杯抿了一口，目光越过玻璃窗望向雾里的集装箱堆场，“雾季的理货单向来慢半拍，你们保险公司查第${chapterNum}章第${i}段这批货，得按码头的规矩走。”`,
      );
    } else {
      paragraphs.push(
        `第${chapterNum}章第${i}段：潮湿的海风贴着水泥地面扫过，走廊尽头的白炽灯微微发黄。陈砚把笔记本摊在膝头，逐行核对装卸工换班时间与冷库断电记录，每一条异常数字都在纸页上留下一道清晰的铅笔折痕。`,
      );
    }
  }
  return paragraphs.join("\n\n");
}

function makeCleanLint(wordCount: number): StyleLintReport {
  return {
    wordCount,
    score: 94,
    verdict: "CLEAN",
    metrics: {
      tier1Count: 0,
      tier2Count: 0,
      rollingBanHits: 0,
      intraRepeatPhrases: 0,
      crossChapterEchoCount: 0,
      tellingPer1kChars: 0.4,
      expositionWallCount: 0,
      telegraphicRuns: 0,
      lectureDialogueCount: 0,
      avgWordsPerBeat: 480,
      microTicCount: 0,
      endingMotifEchoCount: 0,
    },
    issues: [],
  };
}

async function seedFixtureNovel(
  novelsRoot: string,
  slug: string,
  title: string,
  chapterSpecs: Array<{ num: number; title: string; keyword: string; beat: "buildup" | "reversal" | "payoff" }>,
): Promise<void> {
  const repo = new FileSystemNovelRepository(path.join(novelsRoot, slug));
  await repo.initStructure();

  const cfg = createDefaultNovelConfig({
    slug,
    title,
    genre: "都市悬疑",
    premise: "一场雾港集装箱失窃案牵出冷库暗账与多方博弈，公估员陈砚在规则夹缝中追查真相。",
    targetTotalChapters: 12,
    chaptersPerVolume: 6,
  });
  await repo.writeConfig(cfg);
  await repo.writeWorldBible("# 世界观设定\n\n雾港是一座以冷链与精密器件转运为主的港口城市。");
  await repo.writeStyleGuide("# 文风规范\n\n克制写实、强感官细节、活人对话，零 AI 套话。");
  await repo.writeBookOutline({
    premise: cfg.premise,
    theme: "规则与代价",
    protagonistArc: "从按流程办案的公估员成长为敢于撬动灰色利益链的调查者",
    endingAnchor: "失窃轴承流向彻底曝光，暗账公之于众",
    volumes: [
      {
        volumeNumber: 1,
        title: "第一卷 雾港暗账",
        chapterRange: [1, 6],
        goal: "查清三箱精密轴承的真实去向",
        climax: "冷库断电夜监控底稿曝光",
        keyTurningPoint: "内线反向递出关键小票",
      },
    ],
  });
  await repo.writeVolumeOutline({
    volumeNumber: 1,
    title: "第一卷 雾港暗账",
    mainConflict: "提单记录被系统抹除，多方阻挠理赔调查",
    milestones: [
      { targetChapter: 2, event: "拿到三号泊位理货单", mustResolveForeshadowing: [] },
      { targetChapter: 3, event: "确认冷库断电四十分钟", mustResolveForeshadowing: ["fs_001"] },
    ],
    chapterSketches: chapterSpecs.map((c) => ({
      chapterNumber: c.num,
      workingTitle: c.title,
      summary: `围绕「${c.keyword}」推进调查。`,
      conflictPattern: "现场博弈",
    })),
  });
  await repo.writeCharacters([
    {
      id: "char_chenyan",
      name: "陈砚",
      gender: "male",
      aliases: ["陈公估员"],
      role: "protagonist",
      status: "alive",
      location: "三号泊位",
      personalityCore: "冷静敏锐、抠细节",
      speechStyle: "短句直给，从不客套",
      voiceSamples: ["不喝茶，看单子。", "把原始底单调出来。"],
      currentGoal: "查明失窃精密轴承的去向",
      inventory: ["公估委托函", "裂屏手机"],
      coreFacts: ["恒汐保险资深公估员"],
      knownFacts: ["失窃发生于26日凌晨"],
      relationships: { 邵家栋: "表面配合实则互相试探" },
      lastAppearedChapter: chapterSpecs.length,
    },
    {
      id: "char_shaojiadong",
      name: "邵家栋",
      gender: "male",
      aliases: ["邵总"],
      role: "antagonist",
      status: "alive",
      location: "理货办公室",
      personalityCore: "笑面礼貌、滴水不漏",
      speechStyle: "热络客气却暗藏推诿",
      voiceSamples: ["雾季就这样，潮气重，我让他们给你泡杯茶。"],
      currentGoal: "拖延理赔调查直到货船离港",
      inventory: ["保温杯"],
      coreFacts: ["码头运营副总"],
      knownFacts: ["冷库当晚停电四十分钟"],
      relationships: { 陈砚: "重点防备对象" },
      lastAppearedChapter: chapterSpecs.length,
    },
  ]);
  await repo.writeForeshadowing([
    {
      id: "fs_001",
      plantedChapter: 1,
      summary: "B区冷库当晚停电四十分钟的备用钥匙去向",
      clues: ["超市小票背面字条"],
      status: "open",
      targetResolveVolume: 1,
    },
  ]);
  await repo.writeCanonicalFacts([
    {
      id: "cf_001",
      category: "number",
      fact: "失窃精密轴承共计三箱，箱号为 HJXU2817304-306",
      sourceChapter: 1,
      status: "active",
    },
  ]);
  await repo.writeDirectorNotes([
    {
      id: "dn_001",
      scope: "global",
      content: "保持港口感官细节，减少解释性旁白",
      status: "active",
      createdAt: new Date().toISOString(),
    },
  ]);
  await repo.writeTimeline({
    currentDay: 1,
    timeOfDay: "傍晚",
    seasonOrDate: "深秋雾季",
    recentEvents: [{ chapter: 1, day: 1, event: "陈砚抵达三号泊位初勘" }],
  });
  await repo.writeChapterSummaries([]);
  await repo.saveSnapshot(0);

  let totalWords = 0;
  for (const spec of chapterSpecs) {
    const body = buildLongChapterBody(spec.num, spec.keyword);
    const wordCount = body.replace(/\s+/g, "").length;
    totalWords += wordCount;

    await repo.writeChapterText(spec.num, spec.title, body);
    await repo.appendChapterSummary({
      chapterNumber: spec.num,
      volumeNumber: 1,
      title: spec.title,
      wordCount,
      openingType: "detail",
      endingType: "reveal",
      emotionalBeat: spec.beat,
      conflictPattern: "现场博弈",
      summary: `陈砚在${spec.title}中追查到「${spec.keyword}」。`,
      keyEvents: [`发现线索：${spec.keyword}`],
      unresolvedThreads: ["冷库备用钥匙去向"],
    });

    const beats: ChapterBeats = {
      chapterNumber: spec.num,
      volumeNumber: 1,
      title: spec.title,
      povCharacter: "陈砚",
      openingType: "detail",
      endingType: "reveal",
      emotionalBeat: spec.beat,
      conflictPattern: "现场博弈",
      chapterHook: `锁定新线索「${spec.keyword}」`,
      forbiddenClosingMotifs: [],
      featuredCharacters: ["陈砚", "邵家栋"],
      beats: [
        {
          order: 1,
          sceneLocation: "三号泊位门岗",
          characters: ["陈砚", "邵家栋"],
          action: "核对提单与理货系统记录",
          obstacle: "系统显示查无此货",
          turn: "陈砚注意到对方鞋帮上的冷库白霜",
          delta: "锁定对方曾进出冷库的物证线索",
        },
        {
          order: 2,
          sceneLocation: "接待室走廊",
          characters: ["陈砚", "邵家栋"],
          action: "借故离开并观察理货办公室",
          obstacle: "秘书试图拖延时间",
          turn: `发现关键词「${spec.keyword}」`,
          delta: "确认系统数据曾被人为修改",
        },
        {
          order: 3,
          sceneLocation: "集装箱停车场",
          characters: ["陈砚"],
          action: "复盘时间线并决定下一步行动",
          delta: "确立夜探冷库值班表的调查方向",
        },
      ],
      doNotRecap: ["不要复述委托函背景"],
      secretsDoNotRevealYet: [],
      foreshadowingToPlant: [],
      foreshadowingToAdvanceOrResolve: ["fs_001"],
      targetWordRange: [1200, 2600],
    };
    await repo.writeChapterBeats(beats);

    const lint = makeCleanLint(wordCount);
    const review: ChapterReviewLog = {
      chapterNumber: spec.num,
      title: spec.title,
      attempts: 1,
      prePolishLint: lint,
      postPolishLint: lint,
      criticReview: {
        pass: true,
        overallScore: 91,
        naturalnessScore: 93,
        continuityErrors: [],
        oocIssues: [],
        bloatIssues: [],
        naturalnessIssues: [],
        beatCoverage: { coveredCount: 3, missingBeats: [] },
        revisionInstructions: "",
      },
      lineEditorApplied: false,
      lineEditorDecision: "skipped_clean",
      wordCountBeforePolish: wordCount,
      wordCountAfterPolish: wordCount,
      finalScore: 92,
      warnings: [],
      recordedAt: new Date().toISOString(),
    };
    await repo.writeReviewLog(review);
    await repo.saveSnapshot(spec.num);
  }

  await repo.writeRunState({
    currentChapter: chapterSpecs.length + 1,
    currentStage: "OUTLINE",
    completedChapters: chapterSpecs.length,
    rewriteAttempt: 0,
    usage: {
      totalPromptTokens: 4200,
      totalCacheHitTokens: 1200,
      totalCompletionTokens: 2100,
      estimatedCostUsd: 0.012,
    },
    updatedAt: new Date().toISOString(),
  });

  if (totalWords === 0) {
    throw new Error("Seeded novel has zero words");
  }
}

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-e2e-"));
  const novelsRootDir = path.join(tmpDir, "novels");
  const envFilePath = path.join(tmpDir, ".env");
  const settingsFilePath = path.join(tmpDir, "settings.json");
  const webDistDir = path.join(repoRoot, "apps", "web", "dist");
  const wavBuffer = createPlayableSilentWav(0.35);

  await fs.mkdir(novelsRootDir, { recursive: true });
  await seedFixtureNovel(novelsRootDir, "e2e-harbor", "雾港测试卷", [
    { num: 1, title: "三箱轴承", keyword: "冷库白霜", beat: "buildup" },
    { num: 2, title: "停电四十分钟", keyword: "超市小票暗号", beat: "reversal" },
    { num: 3, title: "暗账底单", keyword: "翡翠航运秘钥", beat: "payoff" },
  ]);
  await seedFixtureNovel(novelsRootDir, "e2e-starlight", "星港回响", [
    { num: 1, title: "轨道信标", keyword: "引力透镜校准", beat: "buildup" },
  ]);

  const mockOfflineGateway: LLMGateway = {
    complete: async (req) => {
      if (req.label?.startsWith("ide-chat-")) {
        const hasToolMsg = req.messages.some((m) => m.role === "tool");
        const lastUserMsg = [...req.messages]
          .reverse()
          .find((m) => m.role === "user");
        const userText = lastUserMsg?.content ?? "";
        const canProposeEdit = Boolean(
          req.tools?.some((t) => t.function.name === "propose_chapter_edit"),
        );
        const canProposeMulti = Boolean(
          req.tools?.some((t) => t.function.name === "propose_multi_chapter_edit"),
        );

        if (!hasToolMsg && canProposeMulti && /跨章/.test(userText)) {
          return {
            content: "",
            toolCalls: [
              {
                id: "e2e_tc_multi_1",
                type: "function",
                function: {
                  name: "propose_multi_chapter_edit",
                  arguments: JSON.stringify({
                    summary: "跨章统一润色第 1–2 章首段雾港意象",
                    edits: [
                      {
                        chapterNumber: 1,
                        hunks: [
                          {
                            mode: "replace",
                            paragraphStart: 0,
                            paragraphEnd: 0,
                            afterText:
                              "第1章第1段【跨章联动版】：海风裹着湿冷铁锈掠过三号泊位，陈砚摊开箱单核对断电时刻。",
                            reason: "统一开篇海风意象",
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
                            afterText:
                              "第2章第1段【跨章联动版】：四十分钟的断电警报刚落，陈砚沿着湿漉漉的货场走道继续追查。",
                            reason: "衔接第1章海风氛围",
                          },
                        ],
                      },
                    ],
                  }),
                },
              },
            ],
            model: "e2e-mock-model",
            promptTokens: 180,
            completionTokens: 90,
            cacheHitTokens: 0,
            estimatedCostUsd: 0.0004,
            durationMs: 8,
          };
        }

        if (!hasToolMsg && canProposeEdit && /(?:改|润色|修|替换)/.test(userText)) {
          return {
            content: "",
            toolCalls: [
              {
                id: "e2e_tc_1",
                type: "function",
                function: {
                  name: "propose_chapter_edit",
                  arguments: JSON.stringify({
                    chapterNumber: 1,
                    summary: "IDE 协同润色第 1 章首段氛围",
                    hunks: [
                      {
                        mode: "replace",
                        paragraphStart: 0,
                        paragraphEnd: 0,
                        afterText:
                          "第1章第1段【IDE协同改写版】：刺骨的海风卷着铁锈味掠过码头，走廊尽头的白炽灯在雾里微微发黄，陈砚按住笔记本页角，逐行核对冷库断电时间。",
                        reason: "增强开篇现场压迫感",
                      },
                    ],
                  }),
                },
              },
            ],
            model: "e2e-mock-model",
            promptTokens: 160,
            completionTokens: 70,
            cacheHitTokens: 0,
            estimatedCostUsd: 0.0003,
            durationMs: 8,
          };
        }

        const reply = hasToolMsg
          ? "已为你生成第 1 章首段的修改提案，请在下方红绿 Diff 卡片中审批并应用。"
          : "已结合全书态势核实：陈砚当前位于三号泊位，随身携带公估委托函与裂屏手机。";
        req.onDelta?.(reply, reply);
        return {
          content: reply,
          model: "e2e-mock-model",
          promptTokens: 120,
          completionTokens: 45,
          cacheHitTokens: 40,
          estimatedCostUsd: 0.0002,
          durationMs: 6,
        };
      }
      if (req.label?.startsWith("cowriter:")) {
        return {
          content: "【Ghost续写联想】他顺手按灭手电，耳边只剩冷库压缩机低沉的嗡鸣。",
          model: "e2e-mock-model",
          promptTokens: 110,
          completionTokens: 32,
          cacheHitTokens: 0,
          estimatedCostUsd: 0.0002,
          durationMs: 6,
        };
      }
      if (req.label?.startsWith("inlineEditor:")) {
        return {
          content: "【⌘K行内改写结果】海风贴着水泥地掠过，陈砚翻开提单底页，目光落在冷库断电时间上。",
          model: "e2e-mock-model",
          promptTokens: 120,
          completionTokens: 40,
          cacheHitTokens: 0,
          estimatedCostUsd: 0.0002,
          durationMs: 6,
        };
      }
      if (req.label?.startsWith("architect:reshape-style:")) {
        const modeTag = req.label.replace("architect:reshape-style:", "");
        return {
          content: `# 叙事与语感手册（${modeTag}重塑版）\n\n## 一、核心叙事准则\n1. 环境描写极简功能化（单处不超过两句），冲突与赌注摊牌直给，允许主角陈砚干脆利落的内心利害算账。\n2. 每次破局交付正面压制与明确收获结算，拒绝谜语人对白与无效拉扯，保留陈砚与邵家栋鲜明声线对比。`,
          model: "e2e-mock-model",
          promptTokens: 180,
          completionTokens: 95,
          cacheHitTokens: 0,
          estimatedCostUsd: 0.0005,
          durationMs: 5,
        };
      }
      return {
        content: "离线 E2E 模拟响应文本。",
        model: "e2e-mock-model",
        promptTokens: 50,
        completionTokens: 20,
        cacheHitTokens: 0,
        estimatedCostUsd: 0.0001,
        durationMs: 5,
      };
    },
    getUsage: () => ({
      totalPromptTokens: 180,
      totalCacheHitTokens: 0,
      totalCompletionTokens: 95,
      estimatedCostUsd: 0.0005,
    }),
    loadUsage: () => {},
    setEventListener: () => {},
  };

  const env: Record<string, string | undefined> = {};
  const app = createServerApp({
    novelsRootDir,
    webDistDir,
    env,
    envFilePath,
    settingsFilePath,
    gatewayFactory: () => mockOfflineGateway,
    updateFetcher: async () =>
      new Response(
        JSON.stringify({
          tag_name: "v0.10.0",
          html_url: "https://github.com/zhuiyiccc/story-forge/releases/tag/v0.10.0",
          body: "",
          assets: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ttsFetcher: async () =>
      new Response(new Uint8Array(wavBuffer), {
        status: 200,
        headers: { "Content-Type": "audio/wav" },
      }),
  });

  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
    console.log(`[e2e-server] Ready at http://127.0.0.1:${port} (tmp=${tmpDir})`);
  });

  const shutdown = async () => {
    server.close();
    closeAllNovelRepositories(tmpDir);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();
