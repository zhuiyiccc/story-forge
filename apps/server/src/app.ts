import { promises as fs } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import YAML from "yaml";
import { z } from "zod";
import {
  CharacterStateSchema,
  FileSystemNovelRepository,
  ModelRouteSchema,
  NovelConfigSchema,
  OpenAICompatibleGateway,
  ProviderConfigSchema,
  StoryOrchestrator,
  createDefaultNovelConfig,
  extractEntityWhitelist,
  lintChapter,
  type LLMGateway,
  type NovelConfig,
} from "@story-forge/core";
import { JobManager } from "./job-manager.js";

export interface ServerAppOptions {
  novelsRootDir: string;
  webDistDir?: string;
  env?: Record<string, string | undefined>;
  gatewayFactory?: (config: NovelConfig) => LLMGateway;
  jobManager?: JobManager;
}

const SLUG_REGEX = /^[a-z0-9-]+$/;

const CreateNovelBodySchema = z.object({
  slug: z.string().regex(SLUG_REGEX, "slug 只能包含小写字母、数字和连字符"),
  title: z.string().min(1),
  genre: z.string().min(1),
  premise: z.string().min(5),
  targetTotalChapters: z.number().int().min(3).max(500).default(30),
  chaptersPerVolume: z.number().int().min(3).max(50).default(15),
  volumeClosingWindow: z.number().int().min(1).max(3).default(1),
  openEnding: z.boolean().default(false),
  pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
  fastModel: z.string().min(1).optional(),
  proModel: z.string().min(1).optional(),
  maxBudgetUsd: z.number().positive().default(5),
});

const RunNovelBodySchema = z.object({
  chapters: z.number().int().min(1).max(100).default(1),
  resume: z.boolean().default(true),
  maxBudgetUsd: z.number().positive().optional(),
});

const UpdateBibleBodySchema = z.object({
  worldMarkdown: z.string().min(10).optional(),
  styleGuideMarkdown: z.string().min(10).optional(),
  configYaml: z.string().min(10).optional(),
});

const UpdateChapterBodySchema = z.object({
  title: z.string().min(1).optional(),
  body: z.string().min(1),
});

const RollbackBodySchema = z.object({
  targetChapter: z.number().int().min(0),
});

const UpdateModelsBodySchema = z.object({
  providers: z.record(z.string(), ProviderConfigSchema),
  models: z.object({
    architect: ModelRouteSchema,
    outliner: ModelRouteSchema,
    writer: ModelRouteSchema,
    critic: ModelRouteSchema,
    lineEditor: ModelRouteSchema,
    archivist: ModelRouteSchema,
    auditor: ModelRouteSchema,
  }),
});

export interface ProviderPreset {
  id: string;
  label: string;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  pricingPer1M?: {
    inputCacheHit: number;
    inputCacheMiss: number;
    output: number;
  };
  isLocal?: boolean;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek 官方",
    baseURL: "https://api.deepseek.com",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
    pricingPer1M: { inputCacheHit: 0.028, inputCacheMiss: 0.27, output: 1.1 },
  },
  {
    id: "qwen",
    label: "通义千问 (阿里云百炼)",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    suggestedModels: ["qwen-plus", "qwen-max", "qwen3-235b-a22b"],
  },
  {
    id: "moonshot",
    label: "Kimi (月之暗面)",
    baseURL: "https://api.moonshot.cn/v1",
    apiKeyEnv: "MOONSHOT_API_KEY",
    suggestedModels: ["kimi-k2-0711-preview", "moonshot-v1-32k"],
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "ZHIPU_API_KEY",
    suggestedModels: ["glm-4-plus", "glm-4-air"],
  },
  {
    id: "openrouter",
    label: "OpenRouter (Claude/Gemini/GPT 聚合)",
    baseURL: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    suggestedModels: ["anthropic/claude-sonnet-4", "google/gemini-2.5-pro", "openai/gpt-4.1"],
  },
  {
    id: "ollama",
    label: "Ollama 本地模型（零费用离线）",
    baseURL: "http://127.0.0.1:11434/v1",
    apiKeyEnv: "OLLAMA_API_KEY",
    suggestedModels: ["qwen2.5:14b", "deepseek-r1:14b"],
    pricingPer1M: { inputCacheHit: 0, inputCacheMiss: 0, output: 0 },
    isLocal: true,
  },
];

function validateSlug(slug: string): string {
  if (!SLUG_REGEX.test(slug)) {
    throw new Error(`Invalid novel slug: "${slug}"`);
  }
  return slug;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
  };
  return map[ext] ?? "application/octet-stream";
}

export function createServerApp(options: ServerAppOptions): Hono {
  const app = new Hono();
  const novelsRootDir = path.resolve(options.novelsRootDir);
  const env = options.env ?? process.env;
  const jobs = options.jobManager ?? new JobManager();
  const makeGateway =
    options.gatewayFactory ?? ((cfg: NovelConfig) => new OpenAICompatibleGateway(cfg, env));

  app.use("/api/*", cors());

  const getRepo = (slug: string) =>
    new FileSystemNovelRepository(path.join(novelsRootDir, validateSlug(slug)));

  // 1. Health & runtime status (never exposes secret values)
  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      version: "0.3.1",
      novelsRootDir,
      hasDeepSeekKey: Boolean(env.DEEPSEEK_API_KEY && env.DEEPSEEK_API_KEY.trim().length > 10),
      activeJobs: jobs.listSnapshots().filter((j) => j.status === "running"),
    });
  });

  // 1b. Multi-provider presets & live env detection (boolean only, never leaks keys)
  app.get("/api/providers/presets", (c) => {
    const presets = PROVIDER_PRESETS.map((p) => ({
      ...p,
      envDetected: Boolean(p.isLocal || (env[p.apiKeyEnv] && env[p.apiKeyEnv]!.trim().length > 6)),
    }));
    return c.json({ presets });
  });

  // 2. List all novels in bookshelf
  app.get("/api/novels", async (c) => {
    await fs.mkdir(novelsRootDir, { recursive: true });
    const entries = await fs.readdir(novelsRootDir, { withFileTypes: true });
    const list: Array<Record<string, unknown>> = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || !SLUG_REGEX.test(entry.name)) continue;
      const repo = getRepo(entry.name);
      if (!(await repo.exists())) continue;
      try {
        const [config, runState, summaries, fsList] = await Promise.all([
          repo.readConfig(),
          repo.readRunState(),
          repo.readChapterSummaries(),
          repo.readForeshadowing(),
        ]);
        const totalWords = summaries.reduce((acc, s) => acc + s.wordCount, 0);
        const openForeshadowing = fsList.filter(
          (f) => f.status === "open" || f.status === "hinted",
        ).length;
        const job = jobs.getSnapshot(entry.name);
        list.push({
          slug: config.slug,
          title: config.title,
          genre: config.genre,
          premise: config.premise,
          completedChapters: runState.completedChapters,
          targetTotalChapters: config.targetTotalChapters,
          totalWords,
          openForeshadowing,
          estimatedCostUsd: runState.usage.estimatedCostUsd,
          maxBudgetUsd: config.limits.maxBudgetUsd,
          updatedAt: runState.updatedAt,
          job: job && job.jobId !== "idle" ? job : null,
        });
      } catch {
        // skip corrupted directories gracefully
      }
    }

    list.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
    return c.json({ novels: list });
  });

  // 3. Create & async-init a new novel
  app.post("/api/novels", async (c) => {
    const raw = await c.req.json();
    const parsed = CreateNovelBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const body = parsed.data;
    const repo = getRepo(body.slug);
    if (await repo.exists()) {
      return c.json({ error: `小说标识 "${body.slug}" 已存在` }, 409);
    }
    if (jobs.isRunning(body.slug)) {
      return c.json({ error: `小说 "${body.slug}" 正在初始化中` }, 409);
    }

    const config = createDefaultNovelConfig({
      slug: body.slug,
      title: body.title,
      genre: body.genre,
      premise: body.premise,
      targetTotalChapters: body.targetTotalChapters,
      chaptersPerVolume: body.chaptersPerVolume,
      pov: body.pov,
      baseURL: env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      fastModel: body.fastModel ?? env.STORY_MODEL_FAST ?? "deepseek-chat",
      proModel: body.proModel ?? env.STORY_MODEL_PRO ?? "deepseek-reasoner",
      maxBudgetUsd: body.maxBudgetUsd,
    });
    config.volumeClosingWindow = body.volumeClosingWindow;
    config.openEnding = body.openEnding;

    const snapshot = jobs.startJob(body.slug, "init", async ({ emit }) => {
      const gateway = makeGateway(config);
      const orchestrator = new StoryOrchestrator(repo, gateway, emit);
      await orchestrator.initProject(config, emit);
      return { message: `《${config.title}》初始化完成` };
    });

    return c.json({ job: snapshot, slug: body.slug }, 202);
  });

  // 4. Get full novel overview
  app.get("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = getRepo(slug);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Invalid slug" }, 400);
    }
    if (!(await repo.exists())) {
      return c.json({ error: "小说不存在" }, 404);
    }

    const [config, runState, bookOutline, summaries, chars, fsList, timeline, warnings, volNums] =
      await Promise.all([
        repo.readConfig(),
        repo.readRunState(),
        repo.readBookOutline(),
        repo.readChapterSummaries(),
        repo.readCharacters(),
        repo.readForeshadowing(),
        repo.readTimeline(),
        repo.readWarnings(),
        repo.listVolumeNumbers(),
      ]);

    const chapters = await Promise.all(
      summaries.map(async (s) => {
        const review = await repo.readReviewLog(s.chapterNumber);
        return {
          ...s,
          finalScore: review?.finalScore ?? null,
          linterScore: (review?.postPolishLint ?? review?.prePolishLint)?.score ?? null,
          criticScore: review?.criticReview.overallScore ?? null,
          naturalnessScore: review?.criticReview.naturalnessScore ?? null,
          lineEditorDecision: review?.lineEditorDecision ?? null,
        };
      }),
    );

    const job = jobs.getSnapshot(slug);
    return c.json({
      config,
      runState,
      bookOutline,
      volumeNumbers: volNums,
      timeline,
      chapters,
      stats: {
        totalWords: summaries.reduce((acc, s) => acc + s.wordCount, 0),
        characterCount: chars.length,
        foreshadowingTotal: fsList.length,
        foreshadowingOpen: fsList.filter((f) => f.status === "open" || f.status === "hinted").length,
        foreshadowingResolved: fsList.filter((f) => f.status === "resolved").length,
      },
      warnings,
      job: job && job.jobId !== "idle" ? job : null,
    });
  });

  // 5. Read single chapter with beats & full review report
  app.get("/api/novels/:slug/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [body, beats, review, summaries] = await Promise.all([
      repo.readChapterText(num),
      repo.readChapterBeats(num),
      repo.readReviewLog(num),
      repo.readChapterSummaries(),
    ]);
    if (body === null) return c.json({ error: `第 ${num} 章不存在` }, 404);

    const summary = summaries.find((s) => s.chapterNumber === num) ?? null;
    return c.json({
      chapterNumber: num,
      title: summary?.title ?? beats?.title ?? `第${num}章`,
      body,
      summary,
      beats,
      review,
    });
  });

  // 6. Save manual human edit to a chapter + run 0-token StyleLinter
  app.put("/api/novels/:slug/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在生成章节，请等待完成或暂停后再编辑" }, 409);
    }
    const parsed = UpdateChapterBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const [config, summaries, chars, beats] = await Promise.all([
      repo.readConfig(),
      repo.readChapterSummaries(),
      repo.readCharacters(),
      repo.readChapterBeats(num),
    ]);
    const existingSum = summaries.find((s) => s.chapterNumber === num);
    const title = parsed.data.title ?? existingSum?.title ?? beats?.title ?? `第${num}章`;

    await repo.writeChapterText(num, title, parsed.data.body);
    await repo.rebuildSearchIndex();

    const whitelist = extractEntityWhitelist(
      chars,
      config.style.antiRepetition.customWhitelistEntities,
    );
    const lintReport = lintChapter({
      body: parsed.data.body,
      styleConfig: config.style,
      beatCount: beats?.beats.length ?? 4,
      whitelistEntities: whitelist,
    });

    if (existingSum) {
      existingSum.title = title;
      existingSum.wordCount = lintReport.wordCount;
      await repo.writeChapterSummaries(summaries);
    }

    return c.json({
      ok: true,
      chapterNumber: num,
      title,
      lintReport,
    });
  });

  // 7. Read Bible, Outlines & Config YAML
  app.get("/api/novels/:slug/bible", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [worldMarkdown, styleGuideMarkdown, bookOutline, config, volNums] = await Promise.all([
      repo.readWorldBible(),
      repo.readStyleGuide(),
      repo.readBookOutline(),
      repo.readConfig(),
      repo.listVolumeNumbers(),
    ]);

    const volumes = (
      await Promise.all(volNums.map((v) => repo.readVolumeOutline(v)))
    ).filter(Boolean);

    return c.json({
      worldMarkdown,
      styleGuideMarkdown,
      bookOutline,
      volumes,
      config,
      configYaml: YAML.stringify(config),
    });
  });

  // 8. Save edits to World Bible, Style Guide, or Config YAML
  app.put("/api/novels/:slug/bible", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改设定或配置" }, 409);
    }
    const parsed = UpdateBibleBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    if (parsed.data.worldMarkdown !== undefined) {
      await repo.writeWorldBible(parsed.data.worldMarkdown);
    }
    if (parsed.data.styleGuideMarkdown !== undefined) {
      await repo.writeStyleGuide(parsed.data.styleGuideMarkdown);
    }
    if (parsed.data.configYaml !== undefined) {
      try {
        const parsedCfg = NovelConfigSchema.parse(YAML.parse(parsed.data.configYaml));
        if (parsedCfg.slug !== slug) {
          return c.json({ error: "不能修改配置文件中的 slug 标识" }, 400);
        }
        await repo.writeConfig(parsedCfg);
      } catch (err) {
        return c.json(
          { error: `YAML 配置校验失败：${err instanceof Error ? err.message : String(err)}` },
          400,
        );
      }
    }

    return c.json({ ok: true });
  });

  // 8b. Update Multi-Provider & Per-Role Model Routing visually
  app.put("/api/novels/:slug/models", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改模型路由" }, 409);
    }
    const parsed = UpdateModelsBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "模型路由配置校验失败", details: parsed.error.issues }, 400);
    }

    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const existing = await repo.readConfig();

    // Ensure every referenced provider exists in providers map
    for (const [role, route] of Object.entries(parsed.data.models)) {
      if (!parsed.data.providers[route.provider]) {
        return c.json(
          { error: `角色 "${role}" 引用了未定义的 Provider "${route.provider}"` },
          400,
        );
      }
    }

    const nextConfig = NovelConfigSchema.parse({
      ...existing,
      providers: parsed.data.providers,
      models: parsed.data.models,
    });
    await repo.writeConfig(nextConfig);
    return c.json({ ok: true, config: nextConfig });
  });

  // 9. Read Memory Ledger (Characters, Foreshadowing, Timeline, Audits, Volume Summaries)
  app.get("/api/novels/:slug/memory", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [characters, foreshadowing, timeline, audits, volumeSummaries] = await Promise.all([
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readTimeline(),
      repo.listAuditReports(),
      repo.readVolumeSummaries(),
    ]);

    return c.json({ characters, foreshadowing, timeline, audits, volumeSummaries });
  });

  // 10. Save Character updates
  app.put("/api/novels/:slug/characters", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改人物档案" }, 409);
    }
    const raw = await c.req.json();
    const parsed = z.object({ characters: z.array(CharacterStateSchema) }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "人物档案校验失败", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await repo.writeCharacters(parsed.data.characters);
    return c.json({ ok: true, count: parsed.data.characters.length });
  });

  // 11. Start async chapter generation job
  app.post("/api/novels/:slug/run", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug)) {
      return c.json({ error: "该小说已有正在运行的生成任务" }, 409);
    }

    const parsed = RunNovelBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const config = await repo.readConfig();
    if (parsed.data.maxBudgetUsd !== undefined) {
      config.limits.maxBudgetUsd = parsed.data.maxBudgetUsd;
    }

    const snapshot = jobs.startJob(
      slug,
      "run",
      async ({ signal, emit }) => {
        const gateway = makeGateway(config);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const summary = await orchestrator.runChapters({
          chapters: parsed.data.chapters,
          resume: parsed.data.resume,
          onEvent: emit,
          signal,
        });
        return {
          stoppedEarly: summary.stoppedEarly,
          message: `完成 ${summary.chaptersCompletedThisRun} 章，总进度 ${summary.totalCompletedChapters}/${config.targetTotalChapters}`,
        };
      },
      parsed.data.chapters,
    );

    return c.json({ job: snapshot }, 202);
  });

  // 12. Gracefully stop running job after current chapter
  app.post("/api/novels/:slug/stop", (c) => {
    const slug = c.req.param("slug");
    const ok = jobs.requestStop(slug);
    if (!ok) {
      return c.json({ ok: false, message: "当前没有运行中的任务" }, 404);
    }
    return c.json({
      ok: true,
      message: "已发送安全停止信号，将在当前章节原子提交后停止。",
    });
  });

  // 13. SSE live stream for novel job events (with replay on reconnect!)
  app.get("/api/novels/:slug/stream", (c) => {
    const slug = c.req.param("slug");
    return streamSSE(c, async (stream) => {
      const snapshot = jobs.getSnapshot(slug);
      await stream.writeSSE({
        event: "snapshot",
        data: JSON.stringify({ job: snapshot && snapshot.jobId !== "idle" ? snapshot : null }),
      });

      let closed = false;
      const { replay, unsubscribe } = jobs.subscribe(slug, (item) => {
        if (closed) return;
        void stream.writeSSE({
          id: String(item.seq),
          event: "engine",
          data: JSON.stringify(item),
        });
      });

      for (const item of replay) {
        await stream.writeSSE({
          id: String(item.seq),
          event: "engine",
          data: JSON.stringify(item),
        });
      }

      stream.onAbort(() => {
        closed = true;
        unsubscribe();
      });

      while (!closed) {
        await stream.sleep(15_000);
        if (!closed) {
          await stream.writeSSE({ event: "ping", data: String(Date.now()) });
        }
      }
    });
  });

  // 14. Rollback to chapter snapshot
  app.post("/api/novels/:slug/rollback", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "任务运行期间禁止回滚，请先停止任务" }, 409);
    }
    const parsed = RollbackBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "无效回滚参数", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    try {
      await repo.rollbackToChapter(parsed.data.targetChapter);
      return c.json({ ok: true, rolledBackTo: parsed.data.targetChapter });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 15. Search novel history (FTS5 / fallback)
  app.get("/api/novels/:slug/search", async (c) => {
    const slug = c.req.param("slug");
    const q = (c.req.query("q") ?? "").trim();
    if (!q) return c.json({ hits: [] });
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const keywords = q.split(/\s+/).filter(Boolean);
    const hits = await repo.searchHistory(keywords, 9999, 10);
    return c.json({ hits });
  });

  // 16. Export TXT / Markdown / EPUB 3 download
  app.get("/api/novels/:slug/export", async (c) => {
    const slug = c.req.param("slug");
    const rawFmt = c.req.query("format");
    const format = rawFmt === "md" ? "md" : rawFmt === "epub" ? "epub" : "txt";
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const config = await repo.readConfig();
    const filename = encodeURIComponent(`${config.title}.${format}`);

    if (format === "epub") {
      const epubBuf = await repo.exportEpub();
      return new Response(new Uint8Array(epubBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/epub+zip",
          "Content-Disposition": `attachment; filename="${config.slug}.epub"; filename*=UTF-8''${filename}`,
        },
      });
    }

    const content = await repo.exportManuscript(format);
    return new Response(content, {
      status: 200,
      headers: {
        "Content-Type":
          format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${config.slug}.${format}"; filename*=UTF-8''${filename}`,
      },
    });
  });

  // 17. Serve built SPA + PWA static files in production / unified single-port mode
  if (options.webDistDir) {
    const distRoot = path.resolve(options.webDistDir);
    app.get("*", async (c) => {
      if (c.req.path.startsWith("/api/")) {
        return c.json({ error: "Not Found" }, 404);
      }
      if (!(await exists(distRoot))) {
        return c.text(
          "Web frontend not built yet. Run `npm run build` or start Vite dev server (`npm run dev:web`).",
          503,
        );
      }
      const relPath = c.req.path === "/" ? "index.html" : c.req.path.replace(/^\/+/, "");
      const candidate = path.resolve(distRoot, relPath);
      if (candidate.startsWith(distRoot) && (await exists(candidate))) {
        const stat = await fs.stat(candidate);
        if (stat.isFile()) {
          const buf = await fs.readFile(candidate);
          return new Response(buf, {
            headers: { "Content-Type": getContentType(candidate) },
          });
        }
      }
      const indexPath = path.join(distRoot, "index.html");
      if (await exists(indexPath)) {
        const html = await fs.readFile(indexPath, "utf8");
        return c.html(html);
      }
      return c.text("index.html not found", 404);
    });
  }

  return app;
}
