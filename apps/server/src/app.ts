import { promises as fs } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import YAML from "yaml";
import { z } from "zod";
import {
  CanonicalFactSchema,
  ChapterBeatsSchema,
  CharacterStateSchema,
  DirectorNoteScopeSchema,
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
import {
  DefaultModelProfileSchema,
  ENV_VAR_NAME_REGEX,
  GlobalSettingsStore,
  PROVIDER_ID_REGEX,
  isUsableApiKey,
  type ProviderPreset,
} from "./settings-store.js";
export {
  BUILTIN_PROVIDER_PRESETS,
  GlobalSettingsStore,
  maskApiKey,
  upsertEnvFileVar,
  type DefaultModelProfile,
  type ProviderPreset,
  type ResolvedProviderInfo,
} from "./settings-store.js";
import {
  APP_VERSION,
  checkGithubReleaseUpdate,
  type UpdateCheckCache,
} from "./update-check.js";
export {
  APP_VERSION,
  GITHUB_OWNER,
  GITHUB_REPO,
  checkGithubReleaseUpdate,
  compareSemver,
  normalizeVersion,
  type ReleaseAsset,
  type UpdateCheckResult,
} from "./update-check.js";

export interface ServerAppOptions {
  novelsRootDir: string;
  webDistDir?: string;
  env?: Record<string, string | undefined>;
  envFilePath?: string;
  settingsFilePath?: string;
  gatewayFactory?: (config: NovelConfig) => LLMGateway;
  jobManager?: JobManager;
  appVersion?: string;
  updateFetcher?: typeof fetch;
  providerTestFetcher?: typeof fetch;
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
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
  maxBudgetUsd: z.number().positive().default(5),
});

const SaveProviderSettingsBodySchema = z.object({
  label: z.string().min(1).max(60),
  baseURL: z.string().url(),
  apiKeyEnv: z.string().regex(ENV_VAR_NAME_REGEX),
  suggestedModels: z.array(z.string().min(1)).default([]),
  pricingPer1M: z
    .object({
      inputCacheHit: z.number().nonnegative(),
      inputCacheMiss: z.number().nonnegative(),
      output: z.number().nonnegative(),
    })
    .optional(),
  isLocal: z.boolean().optional(),
  apiKey: z.string().max(500).optional(),
  clearKey: z.boolean().optional(),
});

const TestProviderBodySchema = z.object({
  providerId: z.string().optional(),
  baseURL: z.string().url().optional(),
  apiKey: z.string().max(500).optional(),
  apiKeyEnv: z.string().optional(),
  model: z.string().min(1),
});

const RunNovelBodySchema = z.object({
  chapters: z.number().int().min(1).max(100).default(1),
  resume: z.boolean().default(true),
  outlineOnly: z.boolean().default(false),
  directorNote: z.string().max(1500).optional(),
  maxBudgetUsd: z.number().positive().optional(),
});

const CreateDirectorNoteBodySchema = z.object({
  scope: DirectorNoteScopeSchema.default("chapter"),
  targetVolume: z.number().int().positive().optional(),
  targetChapter: z.number().int().positive().optional(),
  content: z.string().min(1).max(1500),
});

const ReviseChapterBodySchema = z.object({
  instruction: z.string().min(1).max(2000),
  mode: z.enum(["polish", "rewrite"]).default("polish"),
  resyncState: z.boolean().optional(),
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
  const appVersion = options.appVersion ?? APP_VERSION;
  const updateCacheRef: { current: UpdateCheckCache | null } = { current: null };
  const settingsFilePath =
    options.settingsFilePath ?? path.join(novelsRootDir, ".story-forge-providers.json");
  const settingsStore = new GlobalSettingsStore(settingsFilePath, options.envFilePath, env);

  const readWebBuildMeta = async (): Promise<{ buildId?: string; builtAt?: string }> => {
    if (!options.webDistDir) return {};
    const metaPath = path.join(path.resolve(options.webDistDir), "version.json");
    try {
      const raw = await fs.readFile(metaPath, "utf8");
      const parsed = JSON.parse(raw) as { buildId?: string; builtAt?: string };
      return {
        buildId: typeof parsed.buildId === "string" ? parsed.buildId : undefined,
        builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : undefined,
      };
    } catch {
      return {};
    }
  };

  app.use("/api/*", cors());

  const getRepo = (slug: string) =>
    new FileSystemNovelRepository(path.join(novelsRootDir, validateSlug(slug)));

  // 1. Health & runtime status (never exposes secret values)
  app.get("/api/health", async (c) => {
    const [buildMeta, providerState] = await Promise.all([
      readWebBuildMeta(),
      settingsStore.listProviders(),
    ]);
    const configuredRemoteProviders = providerState.providers
      .filter((p) => p.hasKey)
      .map((p) => p.id);
    const readyProviderIds = providerState.providers
      .filter((p) => p.envDetected)
      .map((p) => p.id);
    return c.json({
      ok: true,
      version: appVersion,
      buildId: buildMeta.buildId,
      builtAt: buildMeta.builtAt,
      platform: process.platform,
      arch: process.arch,
      novelsRootDir,
      envFilePath: providerState.envFilePath,
      hasDeepSeekKey: isUsableApiKey(env.DEEPSEEK_API_KEY),
      hasAnyProviderKey: configuredRemoteProviders.length > 0,
      configuredRemoteProviders,
      readyProviderIds,
      defaultFastProvider: providerState.defaults.fastProvider,
      defaultProProvider: providerState.defaults.proProvider,
      activeJobs: jobs.listSnapshots().filter((j) => j.status === "running"),
    });
  });

  // 1a. Remote GitHub release check (shared by Web/PWA & fallback checks)
  app.get("/api/update/check", async (c) => {
    const force = c.req.query("force") === "1" || c.req.query("force") === "true";
    const result = await checkGithubReleaseUpdate({
      currentVersion: appVersion,
      fetchImpl: options.updateFetcher,
      force,
      cacheRef: updateCacheRef,
    });
    return c.json(result);
  });

  // 1b. Multi-provider presets & live env detection (boolean + masked preview only, never leaks keys)
  app.get("/api/providers/presets", async (c) => {
    const { providers, defaults, envFilePath } = await settingsStore.listProviders();
    return c.json({ presets: providers, defaults, envFilePath });
  });

  // 1c. Global Model & API Key Settings Center
  app.get("/api/settings/providers", async (c) => {
    const data = await settingsStore.listProviders();
    return c.json(data);
  });

  app.put("/api/settings/providers/:id", async (c) => {
    const id = c.req.param("id");
    const raw = await c.req.json();
    const parsed = SaveProviderSettingsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "厂商配置校验失败", details: parsed.error.issues }, 400);
    }
    try {
      const provider = await settingsStore.saveProvider({ id, ...parsed.data });
      const all = await settingsStore.listProviders();
      return c.json({ ok: true, provider, ...all });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/settings/providers/:id", async (c) => {
    const id = c.req.param("id");
    try {
      await settingsStore.removeProvider(id);
      const all = await settingsStore.listProviders();
      return c.json({ ok: true, ...all });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.put("/api/settings/defaults", async (c) => {
    const raw = await c.req.json();
    const parsed = DefaultModelProfileSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "默认模型配置校验失败", details: parsed.error.issues }, 400);
    }
    const defaults = await settingsStore.saveDefaults(parsed.data);
    return c.json({ ok: true, defaults });
  });

  app.post("/api/settings/providers/test", async (c) => {
    const raw = await c.req.json();
    const parsed = TestProviderBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "测试参数校验失败", details: parsed.error.issues }, 400);
    }
    const result = await settingsStore.testConnection({
      ...parsed.data,
      fetchImpl: options.providerTestFetcher,
    });
    return c.json(result);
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

    const baseConfig = createDefaultNovelConfig({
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
    baseConfig.volumeClosingWindow = body.volumeClosingWindow;
    baseConfig.openEnding = body.openEnding;
    const config = await settingsStore.applyModelSelectionsToNovelConfig(baseConfig, {
      fastProvider: body.fastProvider,
      fastModel: body.fastModel,
      fastThinking: body.fastThinking,
      proProvider: body.proProvider,
      proModel: body.proModel,
      proThinking: body.proThinking,
    });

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

    const [
      config,
      runState,
      bookOutline,
      summaries,
      chars,
      fsList,
      canonicalFacts,
      directorNotes,
      timeline,
      warnings,
      volNums,
    ] = await Promise.all([
      repo.readConfig(),
      repo.readRunState(),
      repo.readBookOutline(),
      repo.readChapterSummaries(),
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readTimeline(),
      repo.readWarnings(),
      repo.listVolumeNumbers(),
    ]);

    const pendingBeats =
      runState.currentStage === "DRAFT" && runState.currentChapter > runState.completedChapters
        ? await repo.readChapterBeats(runState.currentChapter)
        : null;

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
      pendingOutlineChapter: pendingBeats ? runState.currentChapter : null,
      stats: {
        totalWords: summaries.reduce((acc, s) => acc + s.wordCount, 0),
        characterCount: chars.length,
        foreshadowingTotal: fsList.length,
        foreshadowingOpen: fsList.filter((f) => f.status === "open" || f.status === "hinted").length,
        foreshadowingResolved: fsList.filter((f) => f.status === "resolved").length,
        canonicalFactCount: canonicalFacts.filter((f) => f.status === "active").length,
        activeDirectorNotes: directorNotes.filter((n) => n.status === "active").length,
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

  // 9. Read Memory Ledger (Characters, Foreshadowing, Canonical Facts, Director Notes, Timeline, Audits, Volume Summaries)
  app.get("/api/novels/:slug/memory", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      timeline,
      audits,
      volumeSummaries,
    ] = await Promise.all([
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readTimeline(),
      repo.listAuditReports(),
      repo.readVolumeSummaries(),
    ]);

    return c.json({
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      timeline,
      audits,
      volumeSummaries,
    });
  });

  // 9b. Canonical Hard Facts Ledger (read & save)
  app.get("/api/novels/:slug/facts", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const facts = await repo.readCanonicalFacts();
    return c.json({ facts });
  });

  app.put("/api/novels/:slug/facts", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改硬事实账本" }, 409);
    }
    const raw = await c.req.json();
    const parsed = z.object({ facts: z.array(CanonicalFactSchema) }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "硬事实账本校验失败", details: parsed.error.issues }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await repo.writeCanonicalFacts(parsed.data.facts);
    return c.json({ ok: true, count: parsed.data.facts.length });
  });

  // 9c. Layered Director Notes CRUD (global / volume / chapter)
  app.get("/api/novels/:slug/director-notes", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const notes = await repo.readDirectorNotes();
    return c.json({ notes });
  });

  app.post("/api/novels/:slug/director-notes", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = CreateDirectorNoteBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "导演指令校验失败", details: parsed.error.issues }, 400);
    }
    const [notes, runState] = await Promise.all([repo.readDirectorNotes(), repo.readRunState()]);
    const targetChapter =
      parsed.data.scope === "chapter"
        ? (parsed.data.targetChapter ?? runState.completedChapters + 1)
        : undefined;
    const note = {
      id: `dir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      scope: parsed.data.scope,
      targetVolume: parsed.data.scope === "volume" ? parsed.data.targetVolume : undefined,
      targetChapter,
      content: parsed.data.content.trim(),
      status: "active" as const,
      createdAt: new Date().toISOString(),
    };
    notes.push(note);
    await repo.writeDirectorNotes(notes);
    return c.json({ ok: true, note, notes }, 201);
  });

  app.delete("/api/novels/:slug/director-notes/:id", async (c) => {
    const slug = c.req.param("slug");
    const noteId = c.req.param("id");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const notes = await repo.readDirectorNotes();
    const next = notes.filter((n) => n.id !== noteId);
    await repo.writeDirectorNotes(next);
    return c.json({ ok: true, notes: next });
  });

  // 9d. Read & Edit Chapter L3 Beats (for Outline-Gate human co-creation)
  app.get("/api/novels/:slug/chapters/:num/beats", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const beats = await repo.readChapterBeats(num);
    if (!beats) return c.json({ error: `第 ${num} 章细纲尚未生成` }, 404);
    return c.json({ beats });
  });

  app.put("/api/novels/:slug/chapters/:num/beats", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请等待完成或暂停后再编辑细纲" }, 409);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = (await c.req.json()) as Record<string, unknown>;
    const parsed = ChapterBeatsSchema.safeParse(raw?.beats ?? raw);
    if (!parsed.success) {
      return c.json({ error: "章节细纲校验失败", details: parsed.error.issues }, 400);
    }
    const normalized = { ...parsed.data, chapterNumber: num };
    await repo.writeChapterBeats(normalized);
    await repo.writeTempFile(num, "beats.json", JSON.stringify(normalized, null, 2));
    return c.json({ ok: true, beats: normalized });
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
      parsed.data.outlineOnly ? "plan" : "run",
      async ({ signal, emit }) => {
        const gateway = makeGateway(config);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const summary = await orchestrator.runChapters({
          chapters: parsed.data.chapters,
          resume: parsed.data.resume,
          outlineOnly: parsed.data.outlineOnly,
          directorNote: parsed.data.directorNote,
          onEvent: emit,
          signal,
        });
        if (summary.pausedAfterOutline && summary.plannedChapter) {
          return {
            message: `第 ${summary.plannedChapter} 章细纲已生成，等待导演审阅确认后起草正文`,
          };
        }
        return {
          stoppedEarly: summary.stoppedEarly,
          message: `完成 ${summary.chaptersCompletedThisRun} 章，总进度 ${summary.totalCompletedChapters}/${config.targetTotalChapters}`,
        };
      },
      parsed.data.outlineOnly ? 1 : parsed.data.chapters,
    );

    return c.json({ job: snapshot }, 202);
  });

  // 11b. Two-stage co-creation: plan next chapter outline only
  app.post("/api/novels/:slug/plan", async (c) => {
    const slug = c.req.param("slug");
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const directorNote =
      typeof raw?.directorNote === "string" && raw.directorNote.trim()
        ? raw.directorNote.trim()
        : undefined;
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "plan",
      async ({ signal, emit }) => {
        const gateway = makeGateway(config);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const summary = await orchestrator.runChapters({
          chapters: 1,
          resume: false,
          outlineOnly: true,
          directorNote,
          onEvent: emit,
          signal,
        });
        return {
          message: `第 ${summary.plannedChapter ?? summary.lastCompletedChapter + 1} 章细纲已规划完成`,
        };
      },
      1,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 11c. Director-feedback targeted chapter revision (polish or rewrite)
  app.post("/api/novels/:slug/chapters/:num/revise", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const parsed = ReviseChapterBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "修订参数校验失败", details: parsed.error.issues }, 400);
    }
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "revise",
      async ({ emit }) => {
        const gateway = makeGateway(config);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const res = await orchestrator.reviseCommittedChapter({
          chapterNumber: num,
          instruction: parsed.data.instruction,
          mode: parsed.data.mode,
          resyncState: parsed.data.resyncState,
          onEvent: emit,
        });
        return {
          message: `第 ${res.chapterNumber} 章《${res.title}》已完成${res.mode === "polish" ? "定点精修" : "带意见重写"}（${res.wordCount} 字，综合 ${res.finalScore}）`,
        };
      },
      1,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 11d. Resync Archivist state ledger after manual human chapter edit
  app.post("/api/novels/:slug/chapters/:num/resync", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "resync",
      async ({ emit }) => {
        const gateway = makeGateway(config);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const res = await orchestrator.resyncChapterState(num, emit);
        return {
          message: `第 ${res.chapterNumber} 章记忆账本已重同步（${res.mode === "full_state" ? "完整重建" : "摘要与索引刷新"}）`,
        };
      },
      1,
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
      const resolveCacheControl = (relativeFile: string): string => {
        const normalized = relativeFile.replace(/\\/g, "/");
        if (
          normalized === "index.html" ||
          normalized === "sw.js" ||
          normalized === "manifest.webmanifest" ||
          normalized === "version.json"
        ) {
          return "no-cache, no-store, must-revalidate";
        }
        if (normalized.startsWith("assets/")) {
          return "public, max-age=31536000, immutable";
        }
        return "no-cache";
      };

      if (candidate.startsWith(distRoot) && (await exists(candidate))) {
        const stat = await fs.stat(candidate);
        if (stat.isFile()) {
          const buf = await fs.readFile(candidate);
          return new Response(buf, {
            headers: {
              "Content-Type": getContentType(candidate),
              "Cache-Control": resolveCacheControl(relPath),
            },
          });
        }
      }
      const indexPath = path.join(distRoot, "index.html");
      if (await exists(indexPath)) {
        const html = await fs.readFile(indexPath, "utf8");
        return new Response(html, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache, no-store, must-revalidate",
          },
        });
      }
      return c.text("index.html not found", 404);
    });
  }

  return app;
}
