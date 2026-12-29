#!/usr/bin/env node
import { existsSync, promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import dotenv from "dotenv";
import pc from "picocolors";
import {
  answerPick,
  type PickAnswer,
  DEFAULT_TIER1_CLICHES,
  DEFAULT_TIER2_CLICHES,
  FileSystemNovelRepository,
  OpenAICompatibleGateway,
  StoryOrchestrator,
  StoryProposalSchema,
  StyleConfigSchema,
  buildDynamicRollingBanlist,
  checkChapterConsistency,
  createDefaultNovelConfig,
  evaluateNovelRepository,
  extractEntityWhitelist,
  formatMultiNovelComparisonMarkdown,
  formatNovelEvalMarkdown,
  generateStoryProposals,
  lintChapter,
  readPendingPick,
  resolveConsistencyStateForChapter,
  type AutonomyMode,
  type CanonicalFact,
  type StoryProposal,
} from "@story-forge/core";
import { createCliEventRenderer } from "./renderer.js";

dotenv.config();

const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));
const SLUG_REGEX = /^[a-z0-9-]+$/;

export function resolveCliVersion(): string {
  const candidates = [
    path.resolve(CLI_DIR, "../../../apps/desktop/package.json"),
    path.resolve(CLI_DIR, "../../../apps/server/package.json"),
    path.resolve(CLI_DIR, "../package.json"),
  ];
  for (const fp of candidates) {
    if (!existsSync(fp)) continue;
    try {
      const pkg = JSON.parse(readFileSync(fp, "utf8")) as { version?: string };
      if (pkg.version) return pkg.version;
    } catch {
      // ignore and try next candidate
    }
  }
  return "0.18.4";
}

const API_KEY_ENV_REGEX = /^[A-Z][A-Z0-9_]{0,55}_API_KEY$/;

export function parseApiKeyEnvArg(raw: unknown, flag = "--api-key-env"): string {
  const str = String(raw ?? "").trim().toUpperCase();
  if (!API_KEY_ENV_REGEX.test(str)) {
    throw new Error(`参数 ${flag} 必须为以 _API_KEY 结尾的大写环境变量名（收到 "${str}"）`);
  }
  return str;
}

export function parseAutonomyFlag(raw: unknown, flag = "--autonomy"): AutonomyMode {
  const normalized = String(raw ?? "").trim().toLowerCase();
  const aliasMap: Record<string, AutonomyMode> = {
    l2: "director_every_chapter",
    director_every_chapter: "director_every_chapter",
    l3: "director_key_chapters",
    director_key_chapters: "director_key_chapters",
    l4: "full_auto",
    full_auto: "full_auto",
  };
  const resolved = aliasMap[normalized];
  if (!resolved) {
    throw new Error(
      `参数 ${flag} 无效（收到 "${raw}"，允许值：L2 | L3 | L4 | director_every_chapter | director_key_chapters | full_auto）`,
    );
  }
  return resolved;
}

export function formatCanonicalFactLine(f: CanonicalFact): string {
  const statusBadge =
    f.status === "active"
      ? pc.green("active")
      : f.status === "expired"
        ? pc.yellow("expired")
        : pc.dim("superseded");
  const pinnedTag = f.pinned ? `/${pc.magenta("pinned")}` : "";
  const expiryParts: string[] = [];
  if (f.expiresAtChapter !== undefined) expiryParts.push(`至第${f.expiresAtChapter}章`);
  if (f.expiresAtDay !== undefined) expiryParts.push(`至Day${f.expiresAtDay}`);
  const expiryNote = expiryParts.length > 0 ? `（有效期${expiryParts.join(" ")}）` : "";
  const supersededSuffix = f.supersededNote ? `（已更新：${f.supersededNote}）` : "";
  return `  - [${f.id}/${f.category}/${statusBadge}${pinnedTag}] (第${f.sourceChapter}章) ${f.fact}${expiryNote}${supersededSuffix}`;
}

export function parseIntArg(raw: unknown, flag: string, min: number, max?: number): number {
  const str = String(raw ?? "").trim();
  if (!/^-?\d+$/.test(str)) {
    throw new Error(`参数 ${flag} 必须为整数（收到 "${str}"）`);
  }
  const val = Number.parseInt(str, 10);
  if (!Number.isSafeInteger(val) || val < min || (max !== undefined && val > max)) {
    const range = max !== undefined ? `${min}–${max}` : `>= ${min}`;
    throw new Error(`参数 ${flag} 超出允许范围（需满足 ${range}，收到 ${val}）`);
  }
  return val;
}

export function parsePositiveFloatArg(raw: unknown, flag: string): number {
  const str = String(raw ?? "").trim();
  const val = Number(str);
  if (!str || !Number.isFinite(val) || val <= 0) {
    throw new Error(`参数 ${flag} 必须为大于 0 的有效数字（收到 "${str}"）`);
  }
  return val;
}

export function parseEnumArg<T extends string>(
  raw: unknown,
  flag: string,
  allowed: readonly T[],
): T {
  const str = String(raw ?? "").trim();
  if ((allowed as readonly string[]).includes(str)) {
    return str as T;
  }
  throw new Error(`参数 ${flag} 无效（收到 "${str}"，允许值：${allowed.join(" | ")}）`);
}

const program = new Command();

program
  .name("story-forge")
  .description("本地优先、核壳分离的中长篇中文小说全自动创作 Agent（TypeScript + 多模型路由）")
  .version(resolveCliVersion());

program
  .command("proposals")
  .description("根据一个粗略方向，生成多个不同类别与风味的大纲方案供挑选与微调")
  .requiredOption("--idea <idea>", "你的粗略创意方向")
  .option("--genre <genre>", "大致题材参考（可选）")
  .option("--title <title>", "备选书名参考（可选）")
  .option("--chapters <number>", "预计总章数", "60")
  .option("--vol-size <number>", "每卷章数", "15")
  .option("--count <number>", "生成方案数量（2-4）", "3")
  .option("--hint <text>", "额外风格或方向偏好（可选）")
  .option("--model <model>", "提案生成模型", process.env.STORY_MODEL_FAST ?? "deepseek-chat")
  .option("--base-url <url>", "OpenAI 兼容 API Base URL", process.env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com")
  .option("--api-key-env <envName>", "读取 API Key 的环境变量名（需以 _API_KEY 结尾）", "DEEPSEEK_API_KEY")
  .option("--out <file>", "将生成的大纲提案数组保存为 JSON 文件（可直接传给 init --proposal）")
  .action(async (opts) => {
    const totalChapters = parseIntArg(opts.chapters, "--chapters", 3, 2000);
    const volSize = parseIntArg(opts.volSize, "--vol-size", 3, 100);
    const count = parseIntArg(opts.count, "--count", 2, 4);
    const apiKeyEnv = parseApiKeyEnvArg(opts.apiKeyEnv, "--api-key-env");
    const config = createDefaultNovelConfig({
      slug: "proposal-cli",
      title: opts.title ?? "未命名企划",
      genre: opts.genre ?? "待定",
      premise: opts.idea,
      targetTotalChapters: totalChapters,
      chaptersPerVolume: volSize,
      baseURL: opts.baseUrl,
      fastModel: opts.model,
      proModel: opts.model,
      maxBudgetUsd: 2,
    });
    if (config.providers.deepseek) {
      config.providers.deepseek.apiKeyEnv = apiKeyEnv;
    }
    config.models.outliner.temperature = config.models.outliner.thinking ? undefined : 0.82;
    const gateway = new OpenAICompatibleGateway(config, process.env);
    console.log(pc.cyan("\n▶ 正在构思不同类别的大纲方案..."));
    const { proposals } = await generateStoryProposals({
      gateway,
      idea: opts.idea,
      genre: opts.genre,
      title: opts.title,
      targetTotalChapters: config.targetTotalChapters,
      chaptersPerVolume: config.chaptersPerVolume,
      count,
      refinementHint: opts.hint,
      role: "outliner",
    });
    proposals.forEach((p, idx) => {
      console.log(pc.bold(pc.green(`\n[${idx + 1}] ${p.angleLabel} · 《${p.suggestedTitle}》（${p.suggestedGenre}｜推荐模式：${p.recommendedNarrativeMode}）`)));
      console.log(`  卖点：${p.hookPitch}`);
      console.log(`  世界与冲突：${p.worldFlavor}`);
      console.log(`  主角切入：${p.protagonistSetup}`);
      console.log(`  信息与代价节奏：${p.conflictAndRevealStrategy}`);
      console.log(`  前三章：${p.openingThreeChapters.join(" → ")}`);
      console.log(`  分卷走向：${p.volumeArcs.join(" ｜ ")}`);
      console.log(pc.dim(`  关键词：${p.toneKeywords.join(" / ")}`));
    });
    if (opts.out) {
      const outPath = path.resolve(String(opts.out));
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, `${JSON.stringify(proposals, null, 2)}\n`, "utf8");
      console.log(
        pc.green(
          `\n✔ 已保存提案 JSON 至：${outPath}（初始化时可传入 --proposal "${outPath}" --proposal-index 1）`,
        ),
      );
    }
  });

program
  .command("init")
  .description("从一句创意种子初始化一部新小说仓库（自动生成世界观、文风规范、总纲、卷一与角色声线）")
  .requiredOption("--slug <slug>", "项目目录标识（仅小写字母/数字/连字符，如 shadow-harbor）")
  .requiredOption("--title <title>", "小说书名")
  .requiredOption("--genre <genre>", "小说题材（如 都市悬疑 / 低魔奇幻 / 近未来科幻）")
  .requiredOption("--premise <premise>", "核心创意与主线卖点")
  .option("--chapters <number>", "预计总章数（支持 3–2000）", "60")
  .option("--vol-size <number>", "每卷章数（支持 3–100）", "20")
  .option("--serial <mode>", "连载模式（fixed 固定终卷 | ongoing 开放长连载）", "fixed")
  .option("--pov <pov>", "叙事视角（third_limited | first_person）", "third_limited")
  .option("--mode <mode>", "叙事节奏与爽感模式（engaging_plot | high_payoff | literary_suspense）", "engaging_plot")
  .option(
    "--autonomy <mode>",
    "自动驾驶分级（L2 每章审细纲 | L3 关键章审细纲 [默认] | L4 全自动巡航）",
    "L3",
  )
  .option("--proposal <file>", "加载 proposals 命令导出的大纲提案 JSON 文件")
  .option("--proposal-index <number>", "当 --proposal 文件包含多套方案时选择第几套（1 起算）", "1")
  .option("--model-fast <model>", "常规/正文/精修/抽取模型", process.env.STORY_MODEL_FAST ?? "deepseek-chat")
  .option("--model-pro <model>", "规划/审校/复盘模型", process.env.STORY_MODEL_PRO ?? "deepseek-reasoner")
  .option("--base-url <url>", "OpenAI 兼容 API Base URL", process.env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com")
  .option("--api-key-env <envName>", "读取 API Key 的环境变量名（需以 _API_KEY 结尾）", "DEEPSEEK_API_KEY")
  .option("--budget <usd>", "预算熔断上限（USD）", "10")
  .option("--dir <path>", "小说项目根目录（默认 ./novels/<slug>）")
  .option("-v, --verbose", "打印每次 LLM 调用的 Token、缓存命中率与耗时", false)
  .action(async (opts) => {
    const slug = String(opts.slug ?? "").trim();
    if (!SLUG_REGEX.test(slug)) {
      throw new Error(`参数 --slug 格式非法（仅允许小写字母、数字和连字符，收到 "${slug}"）`);
    }
    const totalChapters = parseIntArg(opts.chapters, "--chapters", 3, 2000);
    const volSize = parseIntArg(opts.volSize, "--vol-size", 3, 100);
    const serialMode = parseEnumArg(opts.serial, "--serial", ["fixed", "ongoing"] as const);
    const pov = parseEnumArg(opts.pov, "--pov", ["third_limited", "first_person"] as const);
    const narrativeMode = parseEnumArg(opts.mode, "--mode", [
      "engaging_plot",
      "high_payoff",
      "literary_suspense",
    ] as const);
    const autonomyMode = parseAutonomyFlag(opts.autonomy, "--autonomy");
    const apiKeyEnv = parseApiKeyEnvArg(opts.apiKeyEnv, "--api-key-env");
    const maxBudgetUsd = parsePositiveFloatArg(opts.budget, "--budget");

    let selectedProposal: StoryProposal | undefined;
    if (opts.proposal) {
      const proposalFile = path.resolve(String(opts.proposal));
      const rawJson = JSON.parse(await fs.readFile(proposalFile, "utf8")) as unknown;
      const list = Array.isArray(rawJson) ? rawJson : [rawJson];
      const idx = parseIntArg(opts.proposalIndex, "--proposal-index", 1, Math.max(1, list.length));
      selectedProposal = StoryProposalSchema.parse(list[idx - 1]);
    }

    const projectDir = path.resolve(opts.dir ?? path.join("novels", slug));
    const repo = new FileSystemNovelRepository(projectDir);
    if (await repo.exists()) {
      console.error(pc.red(`目录 ${projectDir} 已存在小说配置，请更换 --slug 或 --dir。`));
      process.exitCode = 1;
      return;
    }

    const config = createDefaultNovelConfig({
      slug,
      title: opts.title,
      genre: opts.genre,
      premise: opts.premise,
      targetTotalChapters: totalChapters,
      chaptersPerVolume: volSize,
      serialMode,
      pov,
      narrativeMode,
      baseURL: opts.baseUrl,
      fastModel: opts.modelFast,
      proModel: opts.modelPro,
      maxBudgetUsd,
    });
    if (config.providers.deepseek) {
      config.providers.deepseek.apiKeyEnv = apiKeyEnv;
    }
    config.style.craft = {
      ...(config.style.craft ?? {
        outlinerBakeoff: "key_chapters",
        keyChapterWriterUpgrade: "explicit_route",
      }),
      autonomyMode,
    };

    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);

    await orchestrator.initProject(
      config,
      renderer,
      selectedProposal ? { selectedProposal } : undefined,
    );
    console.log(pc.dim(`\n项目目录：${projectDir}`));
    if (autonomyMode === "full_auto") {
      console.log(pc.dim(`下一步全自动连跑：npm run cli -- run "${projectDir}" --chapters 3 --autonomy L4 -v`));
    } else {
      console.log(
        pc.dim(
          `下一步（当前为 ${autonomyMode === "director_every_chapter" ? "L2 每章" : "L3 关键章"}细纲拍板模式，首章生成细纲后将暂停供审阅；若需无人值守连写可加 --autonomy L4）：\n  npm run cli -- run "${projectDir}" --chapters 3 -v`,
        ),
      );
    }
  });

program
  .command("run")
  .description("自动连续创作指定章数（支持断点续跑与预算熔断）")
  .argument("<projectDir>", "小说项目目录路径")
  .option("-n, --chapters <number>", "本次运行生成的章数（默认 1）", "1")
  .option("--resume", "从上次中断的章节原子阶段精确续跑（含审完细纲后继续起草）", false)
  .option("--outline-only", "二段式共创：仅生成下一章 L3 细纲后暂停等待审阅/修改", false)
  .option(
    "--autonomy <mode>",
    "自动驾驶分级（L2/director_every_chapter 每章审细纲 | L3/director_key_chapters 关键章审细纲 | L4/full_auto 全自动巡航）",
  )
  .option("--note <text>", "临场注入一条单章导演指令（应用于本次下一章）")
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

    const chaptersToRun = parseIntArg(opts.chapters, "--chapters", 1, 2000);
    const config = await repo.readConfig();
    if (opts.budget !== undefined) {
      config.limits.maxBudgetUsd = parsePositiveFloatArg(opts.budget, "--budget");
    }

    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);

    const autonomyModeOverride =
      opts.autonomy !== undefined ? parseAutonomyFlag(opts.autonomy, "--autonomy") : undefined;

    const gracefulController = new AbortController();
    const forceController = new AbortController();
    gateway.setAbortSignal?.(forceController.signal);
    let sigintCount = 0;
    const onSigint = () => {
      sigintCount += 1;
      if (sigintCount === 1) {
        console.log(
          pc.yellow(
            "\n⏸ 已收到 Ctrl+C：将在当前章节阶段完成后安全保存断点（再次按 Ctrl+C 立即中断当前模型请求）。",
          ),
        );
        gracefulController.abort();
      } else {
        console.log(pc.red("\n⏹ 再次收到 Ctrl+C：正在立即中断当前模型请求并退出..."));
        forceController.abort();
      }
    };
    process.on("SIGINT", onSigint);

    let summary;
    try {
      summary = await orchestrator.runChapters({
        chapters: chaptersToRun,
        resume: Boolean(opts.resume),
        outlineOnly: Boolean(opts.outlineOnly),
        autonomyMode: autonomyModeOverride,
        directorNote: opts.note ? String(opts.note) : undefined,
        onEvent: renderer,
        signal: gracefulController.signal,
      });
    } finally {
      process.off("SIGINT", onSigint);
      repo.close();
    }

    const usage = gateway.getUsage();
    const hitRate =
      usage.totalPromptTokens > 0
        ? ((usage.totalCacheHitTokens / usage.totalPromptTokens) * 100).toFixed(1)
        : "0.0";

    if (summary.awaitingPick) {
      console.log(pc.dim(`查看并选择：npm run cli -- pick "${projectDir}"`));
    } else if (summary.pausedAfterOutline && summary.plannedChapter) {
      const padded = String(summary.plannedChapter).padStart(3, "0");
      const reasonSuffix = summary.pauseReason ? `（${summary.pauseReason}）` : "";
      console.log(
        pc.bold(
          pc.yellow(
            `\n已生成第 ${summary.plannedChapter} 章细纲${reasonSuffix}：${path.join(projectDir, "outlines", "chapters", `ch-${padded}.json`)}`,
          ),
        ),
      );
      console.log(pc.dim(`审阅/微调细纲后，执行：npm run cli -- run "${projectDir}" --resume -n 1 -v`));
    } else {
      console.log(
        pc.bold(
          pc.cyan(
            `\n完成本次任务：新提交 ${summary.chaptersCompletedThisRun} 章，当前总进度 ${summary.totalCompletedChapters}/${config.targetTotalChapters} 章`,
          ),
        ),
      );
    }
    console.log(
      pc.dim(
        `累计 Token：in=${usage.totalPromptTokens} (cache命中 ${hitRate}%) / out=${usage.totalCompletionTokens} | 估算累计费用 $${usage.estimatedCostUsd.toFixed(4)}`,
      ),
    );
  });

program
  .command("pick")
  .description("查看等你决定的走向、稿子或事实冲突，并作出选择")
  .argument("<projectDir>", "小说项目目录")
  .argument("[index...]", "走向可选多个（合成一章），稿子选一个；不填则只查看")
  .option("--note <text>", "对走向的补充，也可以不选走向只写这一句")
  .option("--accept-far", "同意改动结局和大转折的建议")
  .option("--fix", "事实冲突：全部改正文")
  .option("--keep [numbers]", "事实冲突：保留正文、改账本；可写 1,3 只保留这几处，其余改正文")
  .option("--ignore [numbers]", "事实冲突：其实没冲突，正文和账本都不动；可写 1,3")
  .option("--ok", "定稿：就这样归档")
  .option("--body <file>", "定稿：用这个文件里改好的正文归档（或配合 --recheck 重新对账）")
  .option("--recheck", "定稿：保存改好的正文并重新对账，完成后回到定稿页")
  .option("--back-drafts", "退回到挑稿阶段（保留现有候选稿）")
  .option("--back-directions", "退回到挑走向阶段（保留现有走向）")
  .option("--redraft", "这批稿子都不要，按同一走向重写（可配合 --guide 提供要求）")
  .option("--redirect", "换一批走向（可配合 --guide 提供要求）")
  .option("--guide <text>", "重写新稿或换一批走向时给 AI 的关键要求")
  .action(async (projectArg, indexArgs: string[], opts) => {
    const projectDir = path.resolve(projectArg);
    const repo = new FileSystemNovelRepository(projectDir);
    try {
      const pending = await readPendingPick(repo);
      if (!pending) {
        console.log("现在没有等你做的选择。");
        return;
      }
      const indexes = indexArgs.map((a) => parseIntArg(a, "index", 1, 5));
      let answer: PickAnswer | undefined;
      if (opts.backDrafts || opts.backDirections) {
        answer = { kind: "back", to: opts.backDrafts ? "drafts" : "directions" };
      } else if (opts.redirect || opts.redraft) {
        answer = {
          kind: "redo",
          what: opts.redirect ? "directions" : "drafts",
          ...(opts.guide ? { guidance: String(opts.guide) } : {}),
        };
      } else if (pending.kind === "directions" && (indexes.length > 0 || opts.note)) {
        answer = {
          kind: "directions",
          indexes,
          note: opts.note ? String(opts.note) : "",
          acceptFarPoints: Boolean(opts.acceptFar),
        };
      } else if (pending.kind === "drafts" && indexes[0] !== undefined) {
        answer = { kind: "drafts", index: indexes[0] };
      } else if (pending.kind === "facts" && (opts.fix || opts.keep || opts.ignore)) {
        const has = (opt: unknown, n: number) => opt === true || (typeof opt === "string" && opt.split(",").map(Number).includes(n));
        answer = {
          kind: "facts",
          decisions: pending.conflicts.map((_, i) =>
            has(opts.ignore, i + 1) ? "ignore" : has(opts.keep, i + 1) ? "keep" : "fix",
          ),
        };
      }
      if (!answer && pending.kind === "final" && opts.recheck) {
        answer = {
          kind: "recheck",
          body: opts.body ? await fs.readFile(path.resolve(String(opts.body)), "utf8") : pending.body,
        };
      }
      if (!answer && pending.kind === "final" && (opts.ok || opts.body)) {
        answer = { kind: "final", body: opts.body ? await fs.readFile(path.resolve(String(opts.body)), "utf8") : pending.body };
      }
      if (answer) {
        await answerPick(repo, pending.chapterNumber, answer);
        console.log("已记下。");
        if (answer.kind === "back") {
          console.log(pc.dim(`查看当前选择：npm run cli -- pick "${projectDir}"`));
        } else {
          const n = answer.kind === "final" ? 2 : 1;
          console.log(pc.dim(`继续：npm run cli -- run "${projectDir}" --resume -n ${n}`));
        }
        return;
      }

      const head = (text: string) => console.log(pc.bold(pc.cyan(`\n===== ${text} =====\n`)));
      if (pending.kind === "directions") {
        pending.directions.forEach((d, i) => {
          head(`走向 ${i + 1}：${d.title}${d.offPlan ? "（跳出原方向）" : ""}`);
          console.log(d.summary);
          if (d.offstage) console.log(`暗处：${d.offstage}`);
          if (d.changes.length) console.log(`会改变：${d.changes.join("；")}`);
          for (const n of d.notes) console.log(pc.yellow(`注意：${n}`));
        });
        if (pending.farPoints) {
          head("远处要不要改");
          console.log(`${pending.farPoints.reason}\n结局：${pending.farPoints.currentEnding}\n改为：${pending.farPoints.ending}`);
          for (const v of pending.farPoints.volumes) {
            console.log(`第 ${v.volumeNumber} 卷：${v.goal}；高潮：${v.climax}；转折：${v.keyTurningPoint}`);
          }
          console.log(pc.dim("同意就加 --accept-far"));
        }
      } else if (pending.kind === "drafts") {
        if (pending.guidance) console.log(pc.yellow(`本批重写要求：${pending.guidance}`));
        for (const c of pending.candidates) {
          head(`第 ${c.index} 稿（${c.words} 字）`);
          for (const note of c.notes) console.log(pc.yellow(`注意：${note}`));
          console.log(c.body);
        }
        console.log(pc.dim("\n退回挑走向用 --back-directions，带要求重写用 --redraft --guide \"...\""));
      } else if (pending.kind === "final") {
        head(`第 ${pending.chapterNumber} 章《${pending.title}》定稿前再看一遍`);
        console.log(pending.settled.length > 0 ? `对账：处理了 ${pending.settled.length} 处矛盾` : "对账：没查出矛盾");
        for (const w of pending.warnings) console.log(pc.yellow(`注意：${w}`));
        console.log(pending.body);
        console.log(
          pc.dim(
            "\n就这样归档用 --ok，改稿归档用 --body <文件>，仅重新对账用 --recheck --body <文件>，退回挑稿用 --back-drafts，重写新稿用 --redraft --guide \"...\"",
          ),
        );
      } else {
        pending.conflicts.forEach((c, i) => {
          head(`冲突 ${i + 1}：${c.problem}`);
          if (c.quote) console.log(`正文：${c.quote}`);
          console.log(`账本：${c.record}`);
        });
        console.log(
          pc.dim("\n改正文用 --fix，保留正文、改账本用 --keep，没冲突用 --ignore；退回挑稿用 --back-drafts"),
        );
      }
    } finally {
      repo.close();
    }
  });

program
  .command("extend")
  .description("动态追加新卷、调整目标总章数或切换开放连载模式（支持扩至 500–2000 章）")
  .argument("<projectDir>", "小说项目目录路径")
  .option("--add-volumes <number>", "追加的卷数（如 4）")
  .option("--chapters <number>", "直接设定新的目标总章数（最高 2000）")
  .option("--serial <mode>", "切换连载模式（fixed | ongoing）")
  .option("--hint <text>", "给下一大篇章的剧情走向指令（配合 --plan-now 使用）")
  .option("--plan-now", "立即调用 Architect 规划下一大篇章卷纲", false)
  .option("-v, --verbose", "打印 LLM 耗时与费用", false)
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }
    const addVolumes =
      opts.addVolumes !== undefined
        ? parseIntArg(opts.addVolumes, "--add-volumes", 1, 50)
        : undefined;
    const newTargetTotalChapters =
      opts.chapters !== undefined ? parseIntArg(opts.chapters, "--chapters", 3, 2000) : undefined;
    const serialMode =
      opts.serial !== undefined
        ? parseEnumArg(opts.serial, "--serial", ["fixed", "ongoing"] as const)
        : undefined;
    const config = await repo.readConfig();
    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);
    const res = await orchestrator.extendNovel({
      addVolumes,
      newTargetTotalChapters,
      serialMode,
      directionHint: opts.hint ? String(opts.hint) : undefined,
      planNextSagaNow: Boolean(opts.planNow),
      onEvent: renderer,
    });
    console.log(
      pc.bold(
        pc.green(
          `✔ 篇幅已更新：${res.previousTargetTotalChapters} → ${res.targetTotalChapters} 章（模式：${res.serialMode === "ongoing" ? "开放长连载" : "固定终卷"}，当前已规划 ${res.plannedVolumes} 卷${res.addedPlannedVolumes > 0 ? `，本次新规划 +${res.addedPlannedVolumes} 卷` : ""}）`,
        ),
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

    const [config, runState, chars, fsList, canonicalFacts, directorNotes, timeline, summaries, warnings] = await Promise.all([
      repo.readConfig(),
      repo.readRunState(),
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readTimeline(),
      repo.readChapterSummaries(),
      repo.readWarnings(),
    ]);

    const totalWords = summaries.reduce((acc, s) => acc + s.wordCount, 0);
    const openFs = fsList.filter((f) => f.status === "open" || f.status === "hinted");
    const activeFacts = canonicalFacts.filter((f) => f.status === "active");
    const activeNotes = directorNotes.filter((n) => n.status === "active");
    const hitRate =
      runState.usage.totalPromptTokens > 0
        ? ((runState.usage.totalCacheHitTokens / runState.usage.totalPromptTokens) * 100).toFixed(1)
        : "0.0";

    console.log(pc.bold(pc.cyan(`\n《${config.title}》（${config.genre}）`)));
    console.log(`进度：${runState.completedChapters} / ${config.targetTotalChapters} 章（累计 ${totalWords} 字）`);
    console.log(`断点状态：第 ${runState.currentChapter} 章 · ${runState.currentStage}`);
    console.log(`故事时间线：第 ${timeline.currentDay} 天 · ${timeline.timeOfDay}（${timeline.seasonOrDate}）`);
    console.log(
      `角色档案：${chars.length} 位 | 未回收伏笔：${openFs.length}/${fsList.length} | 有效硬事实：${activeFacts.length} 条 | 活跃导演指令：${activeNotes.length} 条`,
    );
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
  .description("安全回滚到指定已提交章节的完整快照（自动恢复设定档案并清理后续章节）")
  .argument("<projectDir>", "小说项目目录路径")
  .option("--to <chapterNumber>", "目标回滚章节号（0 表示回滚到刚 init 完的初始状态）")
  .option("--undo", "恢复最近一次回滚删掉的章节")
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }
    if (Boolean(opts.undo) === (opts.to !== undefined)) {
      throw new Error("--to 和 --undo 要选一个");
    }
    if (opts.undo) {
      const [latest] = await repo.listDeletedChapters();
      if (!latest) throw new Error("没有可以恢复的章节");
      await repo.restoreDeletedChapters(latest.id);
      console.log(pc.green(`✔ 已恢复第 ${latest.fromChapter}–${latest.toChapter} 章。`));
      return;
    }
    const target = parseIntArg(opts.to, "--to", 0, 2000);
    await repo.rollbackToChapter(target);
    console.log(pc.green(`✔ 已安全回滚至第 ${target} 章快照，下次将从第 ${target + 1} 章重新开始。`));
  });

program
  .command("export")
  .description("将已提交章节导出为整本 TXT、网文投稿排版、Markdown、Word (.docx) 或 EPUB 3 电子书")
  .argument("<projectDir>", "小说项目目录路径")
  .option("--format <fmt>", "导出格式（txt | webnovel | md | docx | epub）", "txt")
  .option("--out <filePath>", "输出文件路径")
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const fmt = parseEnumArg(opts.format, "--format", ["txt", "webnovel", "md", "docx", "epub"] as const);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }
    const config = await repo.readConfig();
    const defaultExt = fmt === "webnovel" ? "submission.txt" : fmt;
    const outPath = path.resolve(opts.out ?? path.join(projectDir, `${config.slug}.${defaultExt}`));
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    if (fmt === "epub") {
      const buf = await repo.exportEpub();
      await fs.writeFile(outPath, buf);
    } else if (fmt === "docx") {
      const buf = await repo.exportDocx();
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
    let beatCount: number | undefined;
    let beatWeights: Array<"brief" | "normal" | "spotlight"> | undefined;
    let rollingBanlist: string[] = [];
    let recentChapters: Array<{ chapterNumber: number; body: string }> = [];
    let recentChapterEndings: Array<{ chapterNumber: number; tail: string }> = [];
    let projectRepo: FileSystemNovelRepository | null = null;
    let projectChNum: number | null = null;
    let projectChaptersPerVol: number | undefined;

    if (stat.isDirectory()) {
      const repo = new FileSystemNovelRepository(targetPath);
      if (!(await repo.exists())) {
        console.error(pc.red(`未在 ${targetPath} 找到 novel.config.yaml`));
        process.exitCode = 1;
        return;
      }
      const config = await repo.readConfig();
      styleConfig = config.style;
      const [chars, bookOutline, foreshadowing, canonicalFacts, nums] = await Promise.all([
        repo.readCharacters(),
        repo.readBookOutline().catch(() => undefined),
        repo.readForeshadowing(),
        repo.readCanonicalFacts(),
        repo.listChapterNumbers(),
      ]);
      whitelist = extractEntityWhitelist(
        chars,
        config.style.antiRepetition.customWhitelistEntities,
        { bookOutline, foreshadowing, canonicalFacts },
      );
      const chNum =
        opts.chapter !== undefined
          ? parseIntArg(opts.chapter, "--chapter", 1, 2000)
          : nums[nums.length - 1];
      if (!chNum) {
        console.error(pc.red("项目中尚无已提交章节。"));
        process.exitCode = 1;
        return;
      }
      const [loadedBody, beats] = await Promise.all([
        repo.readChapterText(chNum),
        repo.readChapterBeats(chNum),
      ]);
      if (loadedBody === null) {
        console.error(pc.red(`第 ${chNum} 章正文不存在。`));
        process.exitCode = 1;
        return;
      }
      body = loadedBody;
      beatCount = beats?.beats.length;
      beatWeights = beats?.beats.map((b) => b.weight ?? "normal");
      projectRepo = repo;
      projectChNum = chNum;
      projectChaptersPerVol = config.chaptersPerVolume;

      const banWindow = config.style.antiRepetition.rollingBanWindowChapters;
      const endWindow = config.style.antiRepetition.endingEchoWindowChapters;
      const maxWin = Math.max(banWindow, endWindow);
      for (const prev of nums.filter((n) => n < chNum && n >= chNum - maxWin)) {
        const prevBody = await repo.readChapterText(prev);
        if (!prevBody) continue;
        if (prev >= chNum - banWindow) {
          recentChapters.push({ chapterNumber: prev, body: prevBody });
        }
        if (prev >= chNum - endWindow) {
          recentChapterEndings.push({
            chapterNumber: prev,
            tail: prevBody.trim().slice(-180),
          });
        }
      }
      const staticKnown = [
        ...DEFAULT_TIER1_CLICHES,
        ...DEFAULT_TIER2_CLICHES,
        ...config.style.antiRepetition.extraBannedPhrases,
      ];
      rollingBanlist = buildDynamicRollingBanlist(
        recentChapters.map((c) => c.body),
        whitelist,
        config.style.antiRepetition.rollingBanTopK,
        staticKnown,
      );
    } else {
      body = await fs.readFile(targetPath, "utf8");
    }

    const report = lintChapter({
      body,
      styleConfig,
      beatCount,
      beatWeights,
      whitelistEntities: whitelist,
      rollingBanlist,
      recentChapters,
      recentChapterEndings,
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

    if (projectRepo && projectChNum !== null) {
      const consistencyState = await resolveConsistencyStateForChapter(
        projectRepo,
        projectChNum,
        projectChaptersPerVol,
      );
      const consistencyReport = checkChapterConsistency({
        chapterNumber: projectChNum,
        body,
        characters: consistencyState.characters,
        worldLedger: consistencyState.worldLedger,
        ledgerAfterResources: consistencyState.ledgerAfterResources,
        canonicalFacts: consistencyState.canonicalFacts,
        foreshadowing: consistencyState.foreshadowing,
        stateAsOfChapter: consistencyState.stateAsOfChapter,
        chapterVolumeNumber: consistencyState.chapterVolumeNumber,
        usedHistoricalSnapshot: consistencyState.usedHistoricalSnapshot,
      });
      projectRepo.close();
      const cBadge =
        consistencyReport.verdict === "CLEAN"
          ? pc.green("CLEAN")
          : consistencyReport.verdict === "WARNING"
            ? pc.yellow("WARNING")
            : pc.red("CONFLICT");
      console.log(
        `\n0-Token 一致性体检：${cBadge} | 得分：${pc.bold(String(consistencyReport.score))}/100${consistencyState.usedHistoricalSnapshot ? pc.dim(`（基于 ch-${consistencyState.stateAsOfChapter} 历史快照）`) : ""}`,
      );
      for (const iss of consistencyReport.issues) {
        const pTag = iss.paragraphIndex !== undefined ? `[P${iss.paragraphIndex + 1}]` : "[整章]";
        const color = iss.severity === "error" ? pc.red : pc.yellow;
        console.log(color(`  - (${iss.severity}/${iss.code}) ${pTag} ${iss.detail}`));
      }
    }
  });

program
  .command("director")
  .description("管理分层导演指令（全局偏好 / 分卷方向 / 单章反转与节奏指令）")
  .argument("<projectDir>", "小说项目目录路径")
  .option("--add <content>", "新增一条导演指令")
  .option("--scope <scope>", "作用域（global | volume | chapter）", "chapter")
  .option("--volume <number>", "目标卷号（scope=volume 时可选）")
  .option("--chapter <number>", "目标章号（scope=chapter 时可选，默认下一待写章）")
  .option("--remove <id>", "删除指定 ID 的导演指令")
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }

    const notes = await repo.readDirectorNotes();
    if (opts.remove) {
      const next = notes.filter((n) => n.id !== String(opts.remove));
      if (next.length === notes.length) {
        console.error(pc.yellow(`未找到指令 ID: ${opts.remove}`));
        return;
      }
      await repo.writeDirectorNotes(next);
      console.log(pc.green(`✔ 已删除导演指令 ${opts.remove}`));
      return;
    }

    if (opts.add) {
      const scope = parseEnumArg(opts.scope, "--scope", [
        "global",
        "volume",
        "chapter",
      ] as const);
      const runState = await repo.readRunState();
      const targetChapter =
        scope === "chapter"
          ? opts.chapter !== undefined
            ? parseIntArg(opts.chapter, "--chapter", 1, 2000)
            : runState.completedChapters + 1
          : undefined;
      const targetVolume =
        scope === "volume" && opts.volume !== undefined
          ? parseIntArg(opts.volume, "--volume", 1, 200)
          : undefined;
      const id = `dir_${Date.now().toString(36)}`;
      notes.push({
        id,
        scope,
        targetVolume,
        targetChapter,
        content: String(opts.add).trim(),
        status: "active",
        createdAt: new Date().toISOString(),
      });
      await repo.writeDirectorNotes(notes);
      console.log(pc.green(`✔ 已添加导演指令 [${id}] (${scope}${targetChapter ? ` ch.${targetChapter}` : ""}${targetVolume ? ` vol.${targetVolume}` : ""})`));
      return;
    }

    if (notes.length === 0) {
      console.log(pc.dim("当前暂无导演指令。使用 --add \"...\" --scope chapter|volume|global 添加。"));
      return;
    }
    console.log(pc.bold(`\n导演指令清单（共 ${notes.length} 条）：`));
    for (const n of notes) {
      const target =
        n.scope === "chapter"
          ? `第${n.targetChapter ?? "下"}章`
          : n.scope === "volume"
            ? `第${n.targetVolume ?? "当前"}卷`
            : "全书";
      const badge = n.status === "active" ? pc.green(n.status) : pc.dim(n.status);
      console.log(`  - [${n.id}] (${badge}/${n.scope}/${target}) ${n.content}`);
    }
  });

program
  .command("revise")
  .description("对已提交章节下达导演批注，执行定点精修（polish）或带意见重写（rewrite）")
  .argument("<projectDir>", "小说项目目录路径")
  .requiredOption("--chapter <number>", "目标章节号")
  .requiredOption("--note <text>", "导演修改意见")
  .option("--mode <mode>", "修订模式（polish | rewrite）", "polish")
  .option("--no-resync", "修订后不自动重同步设定档案")
  .option("-v, --verbose", "打印每次 LLM 调用明细", false)
  .action(async (projectDirArg: string, opts, cmd: Command) => {
    const projectDir = path.resolve(projectDirArg);
    const chapterNumber = parseIntArg(opts.chapter, "--chapter", 1, 2000);
    const mode = parseEnumArg(opts.mode, "--mode", ["polish", "rewrite"] as const);
    const explicitResyncSource = cmd.getOptionValueSource("resync");
    const resyncState =
      explicitResyncSource === "cli" ? Boolean(opts.resync) : undefined;
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }
    const config = await repo.readConfig();
    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);

    const res = await orchestrator.reviseCommittedChapter({
      chapterNumber,
      instruction: String(opts.note),
      mode,
      resyncState,
      onEvent: renderer,
    });
    console.log(
      pc.green(
        `\n✔ 第 ${res.chapterNumber} 章《${res.title}》修订完成（${res.wordCount} 字，综合分 ${res.finalScore}/100，状态重同步=${res.resynced ? "是" : "否"}）`,
      ),
    );
  });

program
  .command("resync")
  .description("人工手改章节正文后，重跑 Archivist 同步角色、伏笔、硬事实与摘要档案")
  .argument("<projectDir>", "小说项目目录路径")
  .option("--chapter <number>", "目标章节号（默认最新已提交章）")
  .option("-v, --verbose", "打印每次 LLM 调用明细", false)
  .action(async (projectDirArg: string, opts) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }
    const config = await repo.readConfig();
    const runState = await repo.readRunState();
    const chNum =
      opts.chapter !== undefined
        ? parseIntArg(opts.chapter, "--chapter", 1, 2000)
        : runState.completedChapters;
    if (!chNum || chNum < 1) {
      console.error(pc.red("项目中尚无已提交章节。"));
      process.exitCode = 1;
      return;
    }
    const renderer = createCliEventRenderer(Boolean(opts.verbose));
    const gateway = new OpenAICompatibleGateway(config, process.env, renderer);
    const orchestrator = new StoryOrchestrator(repo, gateway, renderer);
    const res = await orchestrator.resyncChapterState(chNum, renderer);
    console.log(pc.green(`✔ 第 ${res.chapterNumber} 章档案同步完成（模式：${res.mode}）`));
    for (const w of res.warnings) {
      console.log(pc.yellow(`  ⚠ ${w}`));
    }
  });

program
  .command("facts")
  .description("查看全书不可变硬事实档案（数字、时间戳、身份与道具归属）")
  .argument("<projectDir>", "小说项目目录路径")
  .action(async (projectDirArg: string) => {
    const projectDir = path.resolve(projectDirArg);
    const repo = new FileSystemNovelRepository(projectDir);
    if (!(await repo.exists())) {
      console.error(pc.red(`未在 ${projectDir} 找到 novel.config.yaml`));
      process.exitCode = 1;
      return;
    }
    const facts = await repo.readCanonicalFacts();
    if (facts.length === 0) {
      console.log(pc.dim("当前暂无硬事实记录。"));
      return;
    }
    console.log(pc.bold(`\n全书硬事实档案（共 ${facts.length} 条）：`));
    for (const f of facts) {
      console.log(formatCanonicalFactLine(f));
    }
  });

program
  .command("eval")
  .description("零成本自动化评测单本或多本小说的文风去 AI 味、长程一致性、节奏与成本基线")
  .argument("<projectDirs...>", "一个或多个小说项目目录路径")
  .option("--json", "输出结构化 JSON 格式报告")
  .option("--out <file>", "将评测报告写入指定文件")
  .action(async (projectDirArgs: string[], opts) => {
    const reports = [];
    for (const dirArg of projectDirArgs) {
      const repo = new FileSystemNovelRepository(path.resolve(dirArg));
      if (!(await repo.exists())) {
        console.error(pc.yellow(`跳过 ${dirArg}：未找到 novel.config.yaml`));
        continue;
      }
      reports.push(await evaluateNovelRepository(repo));
    }
    if (reports.length === 0) {
      console.error(pc.red("未找到可评测的有效墨工坊项目目录。"));
      process.exitCode = 1;
      return;
    }
    const output = opts.json
      ? JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2) + "\n"
      : reports.length === 1
        ? formatNovelEvalMarkdown(reports[0]!)
        : formatMultiNovelComparisonMarkdown(reports) +
          "\n---\n\n" +
          reports.map((r) => formatNovelEvalMarkdown(r)).join("\n---\n\n");

    if (opts.out) {
      const absOut = path.resolve(String(opts.out));
      await fs.writeFile(absOut, output, "utf8");
      console.log(pc.green(`✔ 已生成质量评测报告（共 ${reports.length} 本）→ ${absOut}`));
    } else {
      process.stdout.write(output);
    }
  });

export { program };

const invokedScript = process.argv[1] ? path.resolve(process.argv[1]) : "";
const currentModulePath = fileURLToPath(import.meta.url);
const isDirectCliExecution =
  invokedScript === currentModulePath ||
  path.basename(invokedScript) === "story-forge" ||
  invokedScript.endsWith(path.join("packages", "cli", "src", "index.ts")) ||
  invokedScript.endsWith(path.join("packages", "cli", "dist", "index.js"));

if (isDirectCliExecution) {
  program.parseAsync(process.argv).catch((err: unknown) => {
    console.error(pc.red(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  });
}
