#!/usr/bin/env node
import { promises as fs } from "node:fs";
import path from "node:path";
import { Command } from "commander";
import dotenv from "dotenv";
import pc from "picocolors";
import {
  FileSystemNovelRepository,
  OpenAICompatibleGateway,
  StoryOrchestrator,
  StyleConfigSchema,
  createDefaultNovelConfig,
  lintChapter,
} from "@story-forge/core";
import { createCliEventRenderer } from "./renderer.js";

dotenv.config();

const program = new Command();

program
  .name("story-forge")
  .description("本地优先、核壳分离的中长篇中文小说全自动创作 Agent（TypeScript + DeepSeek）")
  .version("0.1.0");

program
  .command("init")
  .description("从一句创意种子初始化一部新小说仓库（自动生成世界观、文风规范、总纲、卷一与角色声线）")
  .requiredOption("--slug <slug>", "项目目录标识（仅小写字母/数字/连字符，如 shadow-harbor）")
  .requiredOption("--title <title>", "小说书名")
  .requiredOption("--genre <genre>", "小说题材（如 都市悬疑 / 低魔奇幻 / 近未来科幻）")
  .requiredOption("--premise <premise>", "核心创意与主线卖点")
  .option("--chapters <number>", "预计总章数", "60")
  .option("--vol-size <number>", "每卷章数", "20")
  .option("--pov <pov>", "叙事视角（third_limited | first_person）", "third_limited")
  .option("--model-fast <model>", "常规/正文/精修/抽取模型", process.env.STORY_MODEL_FAST ?? "deepseek-chat")
  .option("--model-pro <model>", "规划/审校/复盘模型", process.env.STORY_MODEL_PRO ?? "deepseek-reasoner")
  .option("--base-url <url>", "OpenAI 兼容 API Base URL", process.env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com")
  .option("--budget <usd>", "预算熔断上限（USD）", "10")
  .option("--dir <path>", "小说项目根目录（默认 ./novels/<slug>）")
  .option("-v, --verbose", "打印每次 LLM 调用的 Token、缓存命中率与耗时", false)
  .action(async (opts) => {
    const projectDir = path.resolve(opts.dir ?? path.join("novels", opts.slug));
    const repo = new FileSystemNovelRepository(projectDir);
    if (await repo.exists()) {
      console.error(pc.red(`目录 ${projectDir} 已存在小说配置，请更换 --slug 或 --dir。`));
      process.exitCode = 1;
      return;
    }

    const config = createDefaultNovelConfig({
      slug: opts.slug,
      title: opts.title,
      genre: opts.genre,
      premise: opts.premise,
      targetTotalChapters: Number.parseInt(opts.chapters, 10),
      chaptersPerVolume: Number.parseInt(opts.volSize, 10),
      pov: opts.pov === "first_person" ? "first_person" : "third_limited",
      baseURL: opts.baseUrl,
      fastModel: opts.modelFast,
      proModel: opts.modelPro,
      maxBudgetUsd: Number.parseFloat(opts.budget),
    });

    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);

    await orchestrator.initProject(config, renderer);
    console.log(pc.dim(`\n项目目录：${projectDir}`));
    console.log(pc.dim(`下一步运行：npm run cli -- run "${projectDir}" --chapters 3 -v`));
  });

program
  .command("run")
  .description("自动连续创作指定章数（支持断点续跑与预算熔断）")
  .argument("<projectDir>", "小说项目目录路径")
  .option("-n, --chapters <number>", "本次运行生成的章数（默认 1）", "1")
  .option("--resume", "从上次中断的章节原子阶段精确续跑", false)
  .option("--budget <usd>", "临时覆盖预算熔断上限（USD）")
  .option("-v, --verbose", "打印每次 LLM 调用的 Token、缓存命中率与耗时", false)
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }

    const config = await repo.readConfig();
    if (opts.budget) {
      config.limits.maxBudgetUsd = Number.parseFloat(opts.budget);
    }

    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);

    const summary = await orchestrator.runChapters({
      chapters: Number.parseInt(opts.chapters, 10),
      resume: Boolean(opts.resume),
      onEvent: renderer,
    });

    const usage = gateway.getUsage();
    const hitRate =
      usage.totalPromptTokens > 0
        ? ((usage.totalCacheHitTokens / usage.totalPromptTokens) * 100).toFixed(1)
        : "0.0";

    console.log(
      pc.bold(
        pc.cyan(
          `\n完成本次任务：新提交 ${summary.chaptersCompletedThisRun} 章，当前总进度 ${summary.totalCompletedChapters}/${config.targetTotalChapters} 章`,
        ),
      ),
    );
    console.log(
      pc.dim(
        `累计 Token：in=${usage.totalPromptTokens} (cache命中 ${hitRate}%) / out=${usage.totalCompletionTokens} | 估算累计费用 $${usage.estimatedCostUsd.toFixed(4)}`,
      ),
    );
  });

program
  .command("status")
  .description("查看小说当前进度、角色数、未回收伏笔、缓存命中率与告警")
  .argument("<projectDir>", "小说项目目录路径")
  .action(async (projectDirArg: string) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }

    const [config, runState, chars, fsList, timeline, summaries, warnings] = await Promise.all([
      repo.readConfig(),
      repo.readRunState(),
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readTimeline(),
      repo.readChapterSummaries(),
      repo.readWarnings(),
    ]);

    const totalWords = summaries.reduce((acc, s) => acc + s.wordCount, 0);
    const openFs = fsList.filter((f) => f.status === "open" || f.status === "hinted");
    const hitRate =
      runState.usage.totalPromptTokens > 0
        ? ((runState.usage.totalCacheHitTokens / runState.usage.totalPromptTokens) * 100).toFixed(1)
        : "0.0";

    console.log(pc.bold(pc.cyan(`\n《${config.title}》（${config.genre}）`)));
    console.log(`进度：${runState.completedChapters} / ${config.targetTotalChapters} 章（累计 ${totalWords} 字）`);
    console.log(`断点状态：第 ${runState.currentChapter} 章 · ${runState.currentStage}`);
    console.log(`故事时间线：第 ${timeline.currentDay} 天 · ${timeline.timeOfDay}（${timeline.seasonOrDate}）`);
    console.log(`角色档案：${chars.length} 位 | 未回收伏笔：${openFs.length} 条（总计 ${fsList.length} 条）`);
    console.log(
      `累计用量：prompt=${runState.usage.totalPromptTokens}（缓存命中 ${hitRate}%）, completion=${runState.usage.totalCompletionTokens}, 估算费用 $${runState.usage.estimatedCostUsd.toFixed(4)} / 上限 $${config.limits.maxBudgetUsd}`,
    );

    if (openFs.length > 0) {
      console.log(pc.bold("\n待回收伏笔（最多显示 8 条）："));
      for (const f of openFs.slice(0, 8)) {
        console.log(`  - [${f.id}] (第${f.plantedChapter}章/${f.status}) ${f.summary}`);
      }
    }

    if (warnings.length > 0) {
      console.log(pc.yellow(`\n最近告警（共 ${warnings.length} 条，显示最近 5 条）：`));
      for (const w of warnings.slice(-5)) {
        console.log(pc.yellow(`  - ${w}`));
      }
    }
  });

program
  .command("rollback")
  .description("安全回滚到指定已提交章节的完整快照（自动恢复状态账本并清理后续章节）")
  .argument("<projectDir>", "小说项目目录路径")
  .requiredOption("--to <chapterNumber>", "目标回滚章节号（0 表示回滚到刚 init 完的初始状态）")
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const target = Number.parseInt(opts.to, 10);
    const repo = new FileSystemNovelRepository(projectDir);
    await repo.rollbackToChapter(target);
    console.log(pc.green(`✔ 已安全回滚至第 ${target} 章快照，下次将从第 ${target + 1} 章重新开始。`));
  });

program
  .command("export")
  .description("将已提交章节导出为整本 TXT、Markdown 或 EPUB 3 电子书")
  .argument("<projectDir>", "小说项目目录路径")
  .option("--format <fmt>", "导出格式（txt | md | epub）", "txt")
  .option("--out <filePath>", "输出文件路径")
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const fmt = opts.format === "md" ? "md" : opts.format === "epub" ? "epub" : "txt";
    const repo = new FileSystemNovelRepository(projectDir);
    const config = await repo.readConfig();
    const outPath = path.resolve(opts.out ?? path.join(projectDir, `${config.slug}.${fmt}`));
    if (fmt === "epub") {
      const buf = await repo.exportEpub();
      await fs.writeFile(outPath, buf);
    } else {
      const content = await repo.exportManuscript(fmt);
      await fs.writeFile(outPath, content, "utf8");
    }
    console.log(pc.green(`✔ 已导出整本书稿至：${outPath}`));
  });

program
  .command("lint")
  .description("0 Token 本地运行双向文风检测器（检测重复、AI套话、解释墙与电报体/说教对白）")
  .argument("<targetPath>", "任意 .md/.txt 正文文件路径，或小说项目目录")
  .option("--chapter <number>", "当 targetPath 为项目目录时指定章节号")
  .action(async (targetArg: string, opts) => {
    const targetPath = path.resolve(targetArg);
    const stat = await fs.stat(targetPath);

    let body = "";
    let styleConfig = StyleConfigSchema.parse({});
    let whitelist: string[] = [];
    let recentChapters: Array<{ chapterNumber: number; body: string }> = [];

    if (stat.isDirectory()) {
      const repo = new FileSystemNovelRepository(targetPath);
      const config = await repo.readConfig();
      styleConfig = config.style;
      const chars = await repo.readCharacters();
      whitelist = chars.map((c) => c.name);
      const nums = await repo.listChapterNumbers();
      const chNum = opts.chapter ? Number.parseInt(opts.chapter, 10) : nums[nums.length - 1];
      if (!chNum) {
        console.error(pc.red("项目中尚无已提交章节。"));
        process.exitCode = 1;
        return;
      }
      body = (await repo.readChapterText(chNum)) ?? "";
      for (const prev of nums.filter((n) => n < chNum && n >= chNum - 5)) {
        const prevBody = await repo.readChapterText(prev);
        if (prevBody) recentChapters.push({ chapterNumber: prev, body: prevBody });
      }
    } else {
      body = await fs.readFile(targetPath, "utf8");
    }

    const report = lintChapter({
      body,
      styleConfig,
      whitelistEntities: whitelist,
      recentChapters,
    });

    const badge =
      report.verdict === "CLEAN"
        ? pc.green(report.verdict)
        : report.verdict === "NEEDS_POLISH"
          ? pc.yellow(report.verdict)
          : pc.red(report.verdict);

    console.log(`\n检测结论：${badge} | 综合得分：${pc.bold(String(report.score))}/100 | 字数：${report.wordCount}`);
    console.log(
      pc.dim(
        `指标：Tier1=${report.metrics.tier1Count} | Tier2=${report.metrics.tier2Count} | 章内复读=${report.metrics.intraRepeatPhrases} | 跨章回声=${report.metrics.crossChapterEchoCount} | 解释密度=${report.metrics.tellingPer1kChars}/千字 | 解释墙=${report.metrics.expositionWallCount} | 电报体=${report.metrics.telegraphicRuns} | 汇报对白=${report.metrics.lectureDialogueCount}`,
      ),
    );
    if (report.issues.length === 0) {
      console.log(pc.green("✔ 未发现重复、套话、注水或机械电报体问题。"));
    } else {
      console.log("\n检出明细：");
      for (const iss of report.issues) {
        const pTag = iss.paragraphIndex !== undefined ? `[P${iss.paragraphIndex}]` : "[整章]";
        const color = iss.severity === "hard" ? pc.red : pc.yellow;
        console.log(color(`  - (${iss.severity}/${iss.code}/${iss.channel}) ${pTag} ${iss.detail}`));
      }
    }
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(pc.red(err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
