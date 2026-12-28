import { promises as fs } from "node:fs";
import path from "node:path";
import type { Hono } from "hono";
import YAML from "yaml";
import { z } from "zod";
import {
  AutonomyModeSchema,
  ContinueWritingModeSchema,
  FileSystemNovelRepository,
  InlineRewriteActionSchema,
  KeyChapterWriterUpgradeSchema,
  DraftWorkflowSchema,
  ModelRouteSchema,
  NarrativeModeSchema,
  NovelConfigSchema,
  OutlinerBakeoffModeSchema,
  ProviderConfigSchema,
  StoryOrchestrator,
  StoryProposalSchema,
  StyleReferenceProfileSchema,
  VoiceCastConfigSchema,
  analyzeStyleSamplesDeterministic,
  analyzeStyleSamplesWithLLM,
  autoSuggestVoiceCast,
  continueWritingWithContext,
  countChineseWords,
  createDefaultNovelConfig,
  enrichStyleReferenceSamples,
  evaluateNovelRepository,
  extractEntityWhitelist,
  formatNovelEvalMarkdown,
  generateStoryProposals,
  lintChapter,
  locateSelectionSpan,
  packZipAsync,
  reshapeStyleGuideForMode,
  resolveActiveDirectorNotes,
  rewriteParagraphSelection,
  type ZipEntry,
} from "@story-forge/core";
import {
  importManuscriptToNovel,
  splitManuscriptIntoChapters,
} from "../draft-importer.js";
import {
  ALLOWED_PROJECT_ROOT_ENTRIES,
  assertSafeNovelTargetDir,
  importLocalFolder,
  importUploadedFolderFiles,
  scanLocalFolder,
} from "../folder-importer.js";
import { PROVIDER_ID_REGEX } from "../settings-store.js";
import {
  ReadingProgressSchema,
  SLUG_REGEX,
  mapWithConcurrency,
  mergeIncrementalUsage,
  type ServerRouteContext,
} from "./context.js";

const CreateNovelBodySchema = z.object({
  slug: z.string().regex(SLUG_REGEX, "slug 只能包含小写字母、数字和连字符"),
  title: z.string().min(1),
  genre: z.string().min(1),
  premise: z.string().min(5),
  targetTotalChapters: z.number().int().min(3).max(2000).default(30),
  chaptersPerVolume: z.number().int().min(3).max(100).default(15),
  serialMode: z.enum(["fixed", "ongoing"]).default("fixed"),
  volumeClosingWindow: z.number().int().min(1).max(3).default(1),
  openEnding: z.boolean().default(false),
  pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
  narrativeMode: NarrativeModeSchema.default("engaging_plot"),
  draftWorkflow: DraftWorkflowSchema.default("pick"),
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  writerProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  writerModel: z.string().min(1).optional(),
  writerThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
  maxBudgetUsd: z.number().positive().default(5),
  selectedProposal: StoryProposalSchema.optional(),
});

const ExtendNovelBodySchema = z.object({
  addVolumes: z.number().int().min(1).max(50).optional(),
  newTargetTotalChapters: z.number().int().min(3).max(2000).optional(),
  serialMode: z.enum(["fixed", "ongoing"]).optional(),
  directionHint: z.string().max(1500).optional(),
  planNextSagaNow: z.boolean().default(false),
});

const GenerateProposalsBodySchema = z.object({
  idea: z.string().min(4, "请至少输入 4 个字的创意方向"),
  genre: z.string().max(60).optional(),
  title: z.string().max(100).optional(),
  targetTotalChapters: z.number().int().min(3).max(2000).default(60),
  chaptersPerVolume: z.number().int().min(3).max(100).default(15),
  count: z.number().int().min(2).max(4).default(3),
  refinementHint: z.string().max(600).optional(),
  preferredNarrativeMode: NarrativeModeSchema.optional(),
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
});

const RenameNovelBodySchema = z.object({
  title: z.string().min(1).max(100),
});

const UpdateStyleBodySchema = z.object({
  narrativeMode: NarrativeModeSchema.optional(),
  pov: z.enum(["third_limited", "first_person"]).optional(),
  craft: z
    .object({
      autonomyMode: AutonomyModeSchema.optional(),
      outlinerBakeoff: OutlinerBakeoffModeSchema.optional(),
      keyChapterWriterUpgrade: KeyChapterWriterUpgradeSchema.optional(),
      draftWorkflow: DraftWorkflowSchema.optional(),
      draftCandidates: z.number().int().min(2).max(5).optional(),
    })
    .optional(),
});

const ReshapeStyleGuideBodySchema = z.object({
  narrativeMode: NarrativeModeSchema.optional(),
  customHint: z.string().max(800).optional(),
  saveToNovel: z.boolean().default(true),
});

const ImportDraftBodySchema = z.object({
  slug: z.string().regex(SLUG_REGEX, "slug 只能包含小写字母、数字和连字符"),
  title: z.string().min(1).max(100),
  genre: z.string().min(1).max(60),
  premise: z.string().min(5).max(2000),
  rawText: z.string().min(20),
  targetTotalChapters: z.number().int().min(3).max(2000).default(60),
  chaptersPerVolume: z.number().int().min(3).max(100).default(15),
  pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
  maxBudgetUsd: z.number().positive().default(5),
  worldMarkdown: z.string().optional(),
  styleGuideMarkdown: z.string().optional(),
  fastProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  fastModel: z.string().min(1).optional(),
  fastThinking: z.boolean().optional(),
  writerProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  writerModel: z.string().min(1).optional(),
  writerThinking: z.boolean().optional(),
  proProvider: z.string().regex(PROVIDER_ID_REGEX).optional(),
  proModel: z.string().min(1).optional(),
  proThinking: z.boolean().optional(),
});

const ScanFolderBodySchema = z.object({
  folderPath: z.string().min(1).max(1000),
});

const ImportLocalFolderBodySchema = z.object({
  folderPath: z.string().min(1).max(1000),
  selectedSlugs: z.array(z.string().min(1)).optional(),
  conflictPolicy: z.enum(["skip", "rename", "overwrite"]).default("skip"),
  looseTitle: z.string().max(100).optional(),
  looseSlug: z.string().max(60).optional(),
  looseGenre: z.string().max(60).optional(),
  loosePremise: z.string().max(2000).optional(),
  targetTotalChapters: z.number().int().min(3).max(2000).optional(),
  chaptersPerVolume: z.number().int().min(3).max(100).optional(),
  pov: z.enum(["third_limited", "first_person"]).optional(),
  maxBudgetUsd: z.number().positive().optional(),
});

const ImportFolderFilesBodySchema = z.object({
  files: z
    .array(
      z.object({
        relativePath: z.string().min(1).max(500),
        contentBase64: z.string(),
      }),
    )
    .min(1)
    .max(2500),
  conflictPolicy: z.enum(["skip", "rename", "overwrite"]).default("skip"),
  looseTitle: z.string().max(100).optional(),
  looseSlug: z.string().max(60).optional(),
  looseGenre: z.string().max(60).optional(),
  loosePremise: z.string().max(2000).optional(),
  targetTotalChapters: z.number().int().min(3).max(2000).optional(),
  chaptersPerVolume: z.number().int().min(3).max(100).optional(),
  pov: z.enum(["third_limited", "first_person"]).optional(),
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

const CreateChapterBodySchema = z.object({
  chapterNumber: z.number().int().min(1).optional(),
  title: z.string().min(1, "请输入章节标题").max(120),
  body: z.string().min(1, "章节正文不能为空"),
});

const ContinueChapterBodySchema = z.object({
  title: z.string().max(120).optional(),
  currentBody: z.string().max(40000).default(""),
  mode: ContinueWritingModeSchema.default("paragraph"),
  writerIntent: z.string().max(1500).optional(),
});

const InlineRewriteBodySchema = z
  .object({
    selectedText: z.string().min(4, "请至少选中 4 个字符再进行局部精修").max(3000, "单次局部精修最多支持 3000 字"),
    startOffset: z.number().int().min(0).optional(),
    endOffset: z.number().int().min(1).optional(),
    action: InlineRewriteActionSchema.default("expand"),
    instruction: z.string().max(1000).optional(),
    body: z.string().max(120_000).optional(),
  })
  .refine(
    (data) => data.action !== "custom" || Boolean(data.instruction?.trim()),
    { message: "自定义精修模式需要填写具体修改指令", path: ["instruction"] },
  );

const UpdateModelsBodySchema = z.object({
  providers: z.record(z.string(), ProviderConfigSchema),
  models: z.object({
    architect: ModelRouteSchema,
    outliner: ModelRouteSchema,
    writer: ModelRouteSchema,
    writerKeyChapter: ModelRouteSchema.nullable().optional(),
    critic: ModelRouteSchema,
    lineEditor: ModelRouteSchema,
    archivist: ModelRouteSchema,
    auditor: ModelRouteSchema,
  }),
});

export function registerNovelRoutes(app: Hono, ctx: ServerRouteContext): void {
  const { env, jobs, makeGateway, settingsStore, extendingSlugs } = ctx;

  // 2. List all novels in bookshelf
  app.get("/api/novels", async (c) => {
    const activeDir = ctx.getActiveNovelsRootDir();
    await fs.mkdir(activeDir, { recursive: true });
    const entries = await fs.readdir(activeDir, { withFileTypes: true });
    const list: Array<Record<string, unknown>> = [];

    for (const entry of entries) {
      if (!entry.isDirectory() || !SLUG_REGEX.test(entry.name)) continue;
      const repo = ctx.getRepo(entry.name);
      if (!(await repo.exists())) continue;
      try {
        const [config, runState, summaries, fsList, media, readingProgress] = await Promise.all([
          repo.readConfig(),
          repo.readRunState(),
          repo.readChapterSummaries(),
          repo.readForeshadowing(),
          repo.readMediaManifest(),
          ctx.readReadingProgress(entry.name),
        ]);
        const totalWords = summaries.reduce((acc, s) => acc + s.wordCount, 0);
        const openForeshadowing = fsList.filter(
          (f) => f.status === "open" || f.status === "hinted",
        ).length;
        const job = jobs.getSnapshot(entry.name);
        const coverUrl = media.cover
          ? `/api/novels/${entry.name}/assets/${encodeURIComponent(media.cover.file)}?v=${encodeURIComponent(media.cover.createdAt)}`
          : null;
        list.push({
          slug: entry.name,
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
          coverUrl,
          readingProgress,
          job: job && job.jobId !== "idle" ? job : null,
        });
      } catch {
        // skip corrupted directories gracefully
      }
    }

    list.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
    return c.json({ novels: list });
  });

  // 2b. Generate 3 distinct category outline proposals from a rough idea for user selection & tweaking
  app.post("/api/novels/proposals", async (c) => {
    const raw = await c.req.json();
    const parsed = GenerateProposalsBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "大纲提案参数校验失败", details: parsed.error.issues }, 400);
    }
    const body = parsed.data;
    const baseConfig = createDefaultNovelConfig({
      slug: "proposal-draft",
      title: body.title?.trim() || "未命名企划",
      genre: body.genre?.trim() || "待定",
      premise: body.idea.trim(),
      targetTotalChapters: body.targetTotalChapters,
      chaptersPerVolume: body.chaptersPerVolume,
      baseURL: env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      fastModel: body.fastModel ?? env.STORY_MODEL_FAST ?? "deepseek-chat",
      proModel: body.proModel ?? env.STORY_MODEL_PRO ?? "deepseek-reasoner",
      maxBudgetUsd: 2,
    });
    const config = await settingsStore.applyModelSelectionsToNovelConfig(baseConfig, {
      fastProvider: body.fastProvider,
      fastModel: body.fastModel,
      fastThinking: body.fastThinking,
      proProvider: body.proProvider,
      proModel: body.proModel,
      proThinking: body.proThinking,
    });
    // Use fast/outliner route with high creative temperature for snappy (~10s) diverse proposals
    config.models.outliner.temperature = config.models.outliner.thinking ? undefined : 0.82;
    config.models.outliner.maxTokens = Math.max(config.models.outliner.maxTokens, 4096);

    try {
      const gateway = makeGateway(config);
      const { proposals } = await generateStoryProposals({
        gateway,
        idea: body.idea,
        genre: body.genre,
        title: body.title,
        targetTotalChapters: body.targetTotalChapters,
        chaptersPerVolume: body.chaptersPerVolume,
        count: body.count,
        refinementHint: body.refinementHint,
        preferredNarrativeMode: body.preferredNarrativeMode,
        role: "outliner",
      });
      return c.json({ proposals, usage: gateway.getUsage() });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : `生成大纲提案失败：${String(err)}` },
        500,
      );
    }
  });

  // 3. Create & async-init a new novel
  app.post("/api/novels", async (c) => {
    const raw = await c.req.json();
    const parsed = CreateNovelBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const body = parsed.data;
    const repo = ctx.getRepo(body.slug);
    try {
      await assertSafeNovelTargetDir(repo.rootDir);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 403);
    }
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
      serialMode: body.serialMode,
      pov: body.pov,
      narrativeMode: body.narrativeMode,
      baseURL: env.STORY_DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      fastModel: body.fastModel ?? env.STORY_MODEL_FAST ?? "deepseek-chat",
      writerModel: body.writerModel ?? body.fastModel ?? env.STORY_MODEL_FAST ?? "deepseek-chat",
      writerThinking: body.writerThinking,
      proModel: body.proModel ?? env.STORY_MODEL_PRO ?? "deepseek-reasoner",
      maxBudgetUsd: body.maxBudgetUsd,
    });
    baseConfig.volumeClosingWindow = body.volumeClosingWindow;
    baseConfig.openEnding = body.openEnding;
    baseConfig.style.craft.draftWorkflow = "pick";
    const config = await settingsStore.applyModelSelectionsToNovelConfig(baseConfig, {
      fastProvider: body.fastProvider,
      fastModel: body.fastModel,
      fastThinking: body.fastThinking,
      writerProvider: body.writerProvider,
      writerModel: body.writerModel,
      writerThinking: body.writerThinking,
      proProvider: body.proProvider,
      proModel: body.proModel,
      proThinking: body.proThinking,
    });

    const snapshot = jobs.startJob(body.slug, "init", async ({ forceSignal, emit }) => {
      const gateway = makeGateway(config);
      gateway.setAbortSignal?.(forceSignal);
      const orchestrator = new StoryOrchestrator(repo, gateway, emit);
      await orchestrator.initProject(config, emit, {
        selectedProposal: body.selectedProposal,
      });
      return { message: `《${config.title}》初始化完成` };
    });

    return c.json({ job: snapshot, slug: body.slug }, 202);
  });

  // 3b. Preview manuscript chapter splitting before importing
  app.post("/api/novels/import/preview", async (c) => {
    const raw = (await c.req.json()) as { rawText?: string };
    const chapters = splitManuscriptIntoChapters(String(raw?.rawText ?? ""));
    return c.json({
      count: chapters.length,
      totalWords: chapters.reduce((acc, ch) => acc + ch.wordCount, 0),
      chapters: chapters.map((ch, idx) => ({
        index: idx + 1,
        title: ch.title,
        wordCount: ch.wordCount,
        excerpt: ch.body.replace(/\s+/g, " ").slice(0, 90),
      })),
    });
  });

  // 3c. Import an existing TXT/MD manuscript into a ready-to-continue novel repository
  app.post("/api/novels/import", async (c) => {
    const parsed = ImportDraftBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "导入参数校验失败", details: parsed.error.issues }, 400);
    }
    const body = parsed.data;
    const repo = ctx.getRepo(body.slug);
    try {
      await assertSafeNovelTargetDir(repo.rootDir);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 403);
    }
    if (await repo.exists()) {
      return c.json({ error: `小说标识 "${body.slug}" 已存在` }, 409);
    }
    const chapters = splitManuscriptIntoChapters(body.rawText);
    if (chapters.length === 0) {
      return c.json({ error: "未识别到有效正文内容" }, 400);
    }
    const result = await importManuscriptToNovel({
      repo,
      slug: body.slug,
      title: body.title,
      genre: body.genre,
      premise: body.premise,
      chapters,
      targetTotalChapters: body.targetTotalChapters,
      chaptersPerVolume: body.chaptersPerVolume,
      pov: body.pov,
      maxBudgetUsd: body.maxBudgetUsd,
      worldMarkdown: body.worldMarkdown,
      styleGuideMarkdown: body.styleGuideMarkdown,
      configureConfig: (base) =>
        settingsStore.applyModelSelectionsToNovelConfig(base, {
          fastProvider: body.fastProvider,
          fastModel: body.fastModel,
          fastThinking: body.fastThinking,
          writerProvider: body.writerProvider,
          writerModel: body.writerModel,
          writerThinking: body.writerThinking,
          proProvider: body.proProvider,
          proModel: body.proModel,
          proThinking: body.proThinking,
        }),
    });
    return c.json({ ok: true, slug: body.slug, ...result }, 201);
  });

  // 3c-2. Scan a local folder to detect Story Forge project(s) or loose .txt/.md chapters
  app.post("/api/novels/import/folder/scan", async (c) => {
    const parsed = ScanFolderBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "请提供有效的文件夹路径" }, 400);
    }
    const pathCheck = ctx.assertHostPathAllowed(parsed.data.folderPath);
    if (!pathCheck.ok) {
      return c.json({ error: pathCheck.error }, pathCheck.status);
    }
    try {
      const result = await scanLocalFolder(pathCheck.resolved, ctx.getActiveNovelsRootDir());
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // 3c-3. Import from a local folder (single Story Forge project, multi-project novels/ dir, or loose chapter files)
  app.post("/api/novels/import/folder", async (c) => {
    const parsed = ImportLocalFolderBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "文件夹导入参数校验失败", details: parsed.error.issues }, 400);
    }
    const pathCheck = ctx.assertHostPathAllowed(parsed.data.folderPath);
    if (!pathCheck.ok) {
      return c.json({ error: pathCheck.error }, pathCheck.status);
    }
    try {
      const result = await importLocalFolder({
        ...parsed.data,
        folderPath: pathCheck.resolved,
        targetNovelsRootDir: ctx.getActiveNovelsRootDir(),
        configureConfig: (base) => settingsStore.applyModelSelectionsToNovelConfig(base, {}),
        sanitizeImportedConfig: (cfg) =>
          settingsStore.validateOrSanitizeNovelProviders(cfg, "sanitize"),
        isSlugBusy: (slug) => ctx.isNovelBusy(slug),
      });
      for (const imp of result.imported) {
        ctx.evictRepo(imp.slug);
      }
      return c.json({ ok: true, ...result }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg }, msg.includes("正在运行后台") ? 409 : 400);
    }
  });

  // 3c-4. Import folder uploaded from a web browser (webkitdirectory)
  app.post("/api/novels/import/folder-files", async (c) => {
    const parsed = ImportFolderFilesBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "上传文件夹参数校验失败", details: parsed.error.issues }, 400);
    }
    if (parsed.data.conflictPolicy === "overwrite" && !ctx.isLoopbackClient(c)) {
      return c.json(
        { error: "安全限制：局域网设备禁止使用覆盖模式导入，请在电脑本机操作或改用自动重命名。" },
        403,
      );
    }
    try {
      const result = await importUploadedFolderFiles({
        ...parsed.data,
        targetNovelsRootDir: ctx.getActiveNovelsRootDir(),
        configureConfig: (base) => settingsStore.applyModelSelectionsToNovelConfig(base, {}),
        sanitizeImportedConfig: (cfg) =>
          settingsStore.validateOrSanitizeNovelProviders(cfg, "sanitize"),
        isSlugBusy: (slug) => ctx.isNovelBusy(slug),
      });
      for (const imp of result.imported) {
        ctx.evictRepo(imp.slug);
      }
      return c.json({ ok: true, ...result }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg }, msg.includes("正在运行后台") ? 409 : 400);
    }
  });

  // 3d. Rename a novel title
  app.patch("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "任务运行期间暂不可重命名，请先停止任务" }, 409);
    }
    const parsed = RenameNovelBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "无效书名", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "任务运行期间暂不可重命名，请先停止任务" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      const config = await repo.readConfig();
      config.title = parsed.data.title.trim();
      await repo.writeConfig(config);
      return c.json({ ok: true, slug, title: config.title });
    });
  });

  // 3e. Delete a novel project safely
  app.delete("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "任务运行期间禁止删除，请先停止任务" }, 409);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "任务运行期间禁止删除，请先停止任务" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      ctx.evictRepo(slug);
      await fs.rm(repo.rootDir, { recursive: true, force: true });
      jobs.deleteNovel(slug);
      return c.json({ ok: true, deleted: slug });
    });
  });

  // 3f. Export full novel project backup (.zip)
  app.get("/api/novels/:slug/backup", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const config = await repo.readConfig();
    const entries: ZipEntry[] = [];

    const walk = async (absDir: string, relPrefix: string, depth = 0) => {
      const items = await fs.readdir(absDir, { withFileTypes: true });
      for (const item of items) {
        if (item.isSymbolicLink()) continue;
        if (item.name === ".tmp" || item.name.startsWith("index.sqlite")) continue;
        if (depth === 0 && !ALLOWED_PROJECT_ROOT_ENTRIES.has(item.name)) continue;
        const abs = path.join(absDir, item.name);
        const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        if (item.isDirectory()) {
          await walk(abs, rel, depth + 1);
        } else if (item.isFile()) {
          const data = await fs.readFile(abs);
          entries.push({ name: `${slug}/${rel}`, data });
        }
      }
    };

    await walk(repo.rootDir, "");
    const zipBuf = await packZipAsync(entries);
    const encoded = encodeURIComponent(`${config.title}-backup.zip`);
    return new Response(new Uint8Array(zipBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${slug}-backup.zip"; filename*=UTF-8''${encoded}`,
      },
    });
  });

  // 4. Get full novel overview
  app.get("/api/novels/:slug", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = ctx.getRepo(slug);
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
      media,
      readingProgress,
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
      repo.readMediaManifest(),
      ctx.readReadingProgress(slug),
    ]);

    const pendingBeats =
      runState.currentStage === "DRAFT" && runState.currentChapter > runState.completedChapters
        ? await repo.readChapterBeats(runState.currentChapter)
        : null;

    const chapters = await mapWithConcurrency(summaries, 32, async (s) => {
      const review = await repo.readReviewLog(s.chapterNumber);
      return {
        ...s,
        finalScore: review?.finalScore ?? null,
        linterScore: (review?.postPolishLint ?? review?.prePolishLint)?.score ?? null,
        criticScore: review?.criticReview.overallScore ?? null,
        naturalnessScore: review?.criticReview.naturalnessScore ?? null,
        clarityScore: review?.criticReview.clarityScore ?? null,
        engagementScore: review?.criticReview.engagementScore ?? null,
        hookPullScore: review?.criticReview.hookPullScore ?? null,
        lineEditorDecision: review?.lineEditorDecision ?? null,
      };
    });

    const job = jobs.getSnapshot(slug);
    const coverUrl = media.cover
      ? `/api/novels/${slug}/assets/${encodeURIComponent(media.cover.file)}?v=${encodeURIComponent(media.cover.createdAt)}`
      : null;
    const chapterImages: Record<
      number,
      { url: string; caption?: string; prompt?: string; model?: string; createdAt: string }
    > = {};
    for (const [k, entry] of Object.entries(media.chapterImages)) {
      const chNum = Number.parseInt(k, 10);
      if (Number.isInteger(chNum)) {
        chapterImages[chNum] = {
          url: `/api/novels/${slug}/assets/${encodeURIComponent(entry.file)}?v=${encodeURIComponent(entry.createdAt)}`,
          caption: entry.caption,
          prompt: entry.prompt,
          model: entry.model,
          createdAt: entry.createdAt,
        };
      }
    }

    return c.json({
      config,
      runState,
      bookOutline,
      volumeNumbers: volNums,
      timeline,
      chapters,
      media: {
        coverUrl,
        coverMeta: media.cover ?? null,
        chapterImages,
      },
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
      readingProgress,
      job: job && job.jobId !== "idle" ? job : null,
    });
  });

  // 4b. Read / save per-novel reading progress (shared across desktop & mobile LAN clients)
  app.get("/api/novels/:slug/reading-progress", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = ctx.getRepo(slug);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Invalid slug" }, 400);
    }
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const readingProgress = await ctx.readReadingProgress(slug);
    return c.json({ readingProgress });
  });

  app.put("/api/novels/:slug/reading-progress", async (c) => {
    const slug = c.req.param("slug");
    let repo: FileSystemNovelRepository;
    try {
      repo = ctx.getRepo(slug);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Invalid slug" }, 400);
    }
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = await c.req.json().catch(() => null);
    const parsed = ReadingProgressSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "阅读进度参数无效", details: parsed.error.issues }, 400);
    }
    const readingProgress = await ctx.writeReadingProgress(slug, parsed.data);
    return c.json({ ok: true, readingProgress });
  });

  // 5. Read single chapter with beats & full review report
  app.get("/api/novels/:slug/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [body, beats, review, summaries, diff, media] = await Promise.all([
      repo.readChapterText(num),
      repo.readChapterBeats(num),
      repo.readReviewLog(num),
      repo.readChapterSummaries(),
      repo.readChapterDiff(num),
      repo.readMediaManifest(),
    ]);
    if (body === null) return c.json({ error: `第 ${num} 章不存在` }, 404);

    const summary = summaries.find((s) => s.chapterNumber === num) ?? null;
    const chImg = media.chapterImages[String(num)];
    return c.json({
      chapterNumber: num,
      title: summary?.title ?? beats?.title ?? `第${num}章`,
      body,
      summary,
      beats,
      review,
      hasDiff: Boolean(diff),
      illustration: chImg
        ? {
            url: `/api/novels/${slug}/assets/${encodeURIComponent(chImg.file)}?v=${encodeURIComponent(chImg.createdAt)}`,
            caption: chImg.caption,
            prompt: chImg.prompt,
            model: chImg.model,
            createdAt: chImg.createdAt,
          }
        : null,
    });
  });

  // 5b. Read chapter before/after polish/revision diff
  app.get("/api/novels/:slug/chapters/:num/diff", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const diff = await repo.readChapterDiff(num);
    return c.json({ diff });
  });

  // 5c. Batched offline chapter bundle for PWA IndexedDB caching (supports range & delta sync)
  app.get("/api/novels/:slug/offline-bundle", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const fromRaw = Number.parseInt(c.req.query("from") ?? "1", 10);
    const toRaw = Number.parseInt(c.req.query("to") ?? "0", 10);
    const sinceRaw = Number.parseInt(c.req.query("sinceChapter") ?? "0", 10);
    const limitRaw = Number.parseInt(c.req.query("limit") ?? "100", 10);

    const limit = Number.isInteger(limitRaw) ? Math.max(1, Math.min(200, limitRaw)) : 100;
    const [config, summaries, media] = await Promise.all([
      repo.readConfig(),
      repo.readChapterSummaries(),
      repo.readMediaManifest(),
    ]);

    const sorted = [...summaries].sort((a, b) => a.chapterNumber - b.chapterNumber);
    const minCh = Math.max(
      1,
      Number.isInteger(fromRaw) && fromRaw > 0 ? fromRaw : 1,
      Number.isInteger(sinceRaw) && sinceRaw > 0 ? sinceRaw + 1 : 1,
    );
    const maxCh = Number.isInteger(toRaw) && toRaw >= minCh ? toRaw : Number.POSITIVE_INFINITY;

    const targetSummaries = sorted
      .filter((s) => s.chapterNumber >= minCh && s.chapterNumber <= maxCh)
      .slice(0, limit);

    const chapters = (
      await mapWithConcurrency(targetSummaries, 16, async (summary) => {
        const num = summary.chapterNumber;
        const body = await repo.readChapterText(num);
        if (body === null) return null;
        const chImg = media.chapterImages[String(num)];
        return {
          chapterNumber: num,
          title: summary.title || `第${num}章`,
          body,
          summary,
          beats: null,
          review: null,
          hasDiff: false,
          illustration: chImg
            ? {
                url: `/api/novels/${slug}/assets/${encodeURIComponent(chImg.file)}?v=${encodeURIComponent(chImg.createdAt)}`,
                caption: chImg.caption,
                prompt: chImg.prompt,
                model: chImg.model,
                createdAt: chImg.createdAt,
              }
            : null,
        };
      })
    ).filter((x): x is NonNullable<typeof x> => x !== null);

    const lastBundled = chapters[chapters.length - 1]?.chapterNumber ?? 0;
    const totalChapters = sorted.length;
    const remaining = sorted.filter(
      (s) => s.chapterNumber > lastBundled && s.chapterNumber <= maxCh,
    ).length;

    return c.json({
      slug,
      title: config.title,
      totalChapters,
      bundledCount: chapters.length,
      hasMore: remaining > 0,
      nextFromChapter: remaining > 0 ? lastBundled + 1 : null,
      chapters,
    });
  });

  // 5d. Create a new human-authored / co-written chapter directly from the Writer Desk
  app.post("/api/novels/:slug/chapters", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再新建章节" }, 409);
    }
    const parsed = CreateChapterBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "新建章节参数校验失败", details: parsed.error.issues },
        400,
      );
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再新建章节" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

      const [config, runState, existingNums, summaries, chars] = await Promise.all([
        repo.readConfig(),
        repo.readRunState(),
        repo.listChapterNumbers(),
        repo.readChapterSummaries(),
        repo.readCharacters(),
      ]);

      const maxExisting = existingNums.reduce((m, n) => Math.max(m, n), 0);
      const nextNum =
        parsed.data.chapterNumber ?? Math.max(runState.completedChapters, maxExisting) + 1;
      if (existingNums.includes(nextNum)) {
        return c.json({ error: `第 ${nextNum} 章已存在，请直接在编辑器中修改` }, 409);
      }

      const title = parsed.data.title.trim();
      const body = parsed.data.body.trim();
      const wordCount = Math.max(1, countChineseWords(body));
      const volumeNumber = Math.floor((nextNum - 1) / Math.max(1, config.chaptersPerVolume)) + 1;

      await repo.writeChapterText(nextNum, title, body);

      const whitelist = extractEntityWhitelist(
        chars,
        config.style.antiRepetition.customWhitelistEntities,
      );
      const lintReport = lintChapter({
        body,
        styleConfig: config.style,
        beatCount: 4,
        whitelistEntities: whitelist,
      });

      const snippet = body.replace(/\s+/g, " ").slice(0, 220);
      const nextSummaries = [
        ...summaries.filter((s) => s.chapterNumber !== nextNum),
        {
          chapterNumber: nextNum,
          volumeNumber,
          title,
          wordCount,
          openingType: "detail" as const,
          endingType: "reveal" as const,
          emotionalBeat: "buildup" as const,
          conflictPattern: "作家手写共创",
          summary: snippet || `作家新建第 ${nextNum} 章《${title}》`,
          keyEvents: [`撰写第 ${nextNum} 章《${title}》`],
          unresolvedThreads: [],
        },
      ].sort((a, b) => a.chapterNumber - b.chapterNumber);

      await repo.writeChapterSummaries(nextSummaries);
      await repo.upsertChapterSearchIndex(nextNum, title, snippet, body);

      const newCompleted = Math.max(runState.completedChapters, nextNum);
      if (newCompleted > config.targetTotalChapters) {
        await repo.writeConfig({
          ...config,
          targetTotalChapters: Math.min(2000, newCompleted + config.chaptersPerVolume),
        });
      }

      await repo.writeRunState({
        ...runState,
        completedChapters: newCompleted,
        currentChapter: newCompleted + 1,
        currentStage: "OUTLINE",
        rewriteAttempt: 0,
        updatedAt: new Date().toISOString(),
      });
      await repo.saveSnapshot(nextNum);

      return c.json(
        {
          ok: true,
          chapterNumber: nextNum,
          title,
          wordCount,
          lintReport,
        },
        201,
      );
    });
  });

  // 6c. Writer Desk context-aware AI continuation (uses saved ContextPinConfig + full existing world state)
  app.post("/api/novels/:slug/chapters/:num/continue", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再调用 AI 续写" }, 409);
    }
    const parsed = ContinueChapterBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "续写参数校验失败", details: parsed.error.issues },
        400,
      );
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [
      config,
      runState,
      worldBible,
      styleGuide,
      styleReference,
      bookOutline,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      timeline,
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      allChapterSummaries,
      contextPin,
    ] = await Promise.all([
      repo.readConfig(),
      repo.readRunState(),
      repo.readWorldBible(),
      repo.readStyleGuide(),
      repo.readStyleReference(),
      repo.readBookOutline(),
      repo.readVolumeSummaries(),
      repo.readSagaSummaries(),
      repo.readWorldLedger(),
      repo.readTimeline(),
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readChapterSummaries(),
      repo.readContextPinConfig(),
    ]);

    const volumeNumber = Math.floor((num - 1) / Math.max(1, config.chaptersPerVolume)) + 1;
    const [volumeOutline, beats, prevChapterBody] = await Promise.all([
      repo.readVolumeOutline(volumeNumber),
      repo.readChapterBeats(num),
      num > 1 ? repo.readChapterText(num - 1) : Promise.resolve(null),
    ]);

    const existingSum = allChapterSummaries.find((s) => s.chapterNumber === num);
    const chapterTitle =
      parsed.data.title?.trim() || existingSum?.title || beats?.title || `第${num}章`;
    const { text: directorDirectivesText } = resolveActiveDirectorNotes(
      directorNotes,
      num,
      volumeNumber,
    );

    try {
      const gateway = makeGateway(config);
      gateway.loadUsage(runState.usage);
      const result = await continueWritingWithContext({
        gateway,
        chapterNumber: num,
        volumeNumber,
        chapterTitle,
        currentBody: parsed.data.currentBody,
        mode: parsed.data.mode,
        writerIntent: parsed.data.writerIntent?.trim() || undefined,
        worldBible,
        styleGuide,
        styleReference,
        bookOutline,
        volumeOutline,
        volumeSummaries,
        sagaSummaries,
        worldLedger,
        timeline,
        characters,
        foreshadowing,
        canonicalFacts,
        allChapterSummaries: allChapterSummaries.filter((s) => s.chapterNumber < num),
        previousChapterTail: prevChapterBody ? prevChapterBody.slice(-1200) : undefined,
        beats,
        directorDirectivesText,
        narrativeMode: config.style.narrativeMode,
        pinConfig: contextPin,
      });

      await ctx.withNovelLock(slug, async () => {
        const latestRunState = await repo.readRunState();
        await repo.writeRunState({
          ...latestRunState,
          usage: mergeIncrementalUsage(latestRunState.usage, runState.usage, gateway.getUsage()),
          updatedAt: new Date().toISOString(),
        });
      });

      return c.json({
        ok: true,
        chapterNumber: num,
        mode: parsed.data.mode,
        continuation: result.continuation,
        wordCount: result.wordCount,
        contextTokensEstimate: result.contextTokensEstimate,
        usedExistingSummary: result.usedExistingSummary,
      });
    } catch (err) {
      return c.json(
        { error: `AI 带上下文续写失败：${err instanceof Error ? err.message : String(err)}` },
        502,
      );
    }
  });

  // 6. Save manual human edit to a chapter + run 0-token StyleLinter
  app.put("/api/novels/:slug/chapters/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在生成或扩容章节，请等待完成或暂停后再编辑" }, 409);
    }
    const parsed = UpdateChapterBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在生成或扩容章节，请等待完成或暂停后再编辑" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      const [config, summaries, chars, beats, prevBody] = await Promise.all([
        repo.readConfig(),
        repo.readChapterSummaries(),
        repo.readCharacters(),
        repo.readChapterBeats(num),
        repo.readChapterText(num),
      ]);
      const existingSum = summaries.find((s) => s.chapterNumber === num);
      const title = parsed.data.title ?? existingSum?.title ?? beats?.title ?? `第${num}章`;

      await repo.writeChapterText(num, title, parsed.data.body);
      if (prevBody !== null && prevBody !== parsed.data.body) {
        await repo.writeChapterDiff({
          chapterNumber: num,
          beforeBody: prevBody,
          afterBody: parsed.data.body,
          source: "manual_edit",
          recordedAt: new Date().toISOString(),
        });
      }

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
      await repo.upsertChapterSearchIndex(
        num,
        title,
        existingSum?.summary ?? "",
        parsed.data.body,
      );

      return c.json({
        ok: true,
        chapterNumber: num,
        title,
        lintReport,
      });
    });
  });

  // 6b. Reader inline AI co-writing (selection / paragraph-level surgical rewrite with before/after preview)
  app.post("/api/novels/:slug/chapters/:num/inline-rewrite", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请等待完成或暂停后再进行局部精修" }, 409);
    }
    const parsed = InlineRewriteBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? "局部精修参数校验失败",
          details: parsed.error.issues,
        },
        400,
      );
    }

    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [savedBody, config, worldBible, styleGuide, styleReference, chars, beats, summaries, runState] =
      await Promise.all([
        repo.readChapterText(num),
        repo.readConfig(),
        repo.readWorldBible(),
        repo.readStyleGuide(),
        repo.readStyleReference(),
        repo.readCharacters(),
        repo.readChapterBeats(num),
        repo.readChapterSummaries(),
        repo.readRunState(),
      ]);

    const body = parsed.data.body !== undefined ? parsed.data.body : savedBody;
    if (body === null) {
      return c.json({ error: `第 ${num} 章不存在` }, 404);
    }

    const span = locateSelectionSpan(
      body,
      parsed.data.selectedText,
      parsed.data.startOffset,
      parsed.data.endOffset,
    );
    if (!span) {
      return c.json({ error: "无法在本章正文中定位所选片段，请刷新章节后重试" }, 400);
    }

    const existingSum = summaries.find((s) => s.chapterNumber === num);
    const chapterTitle = existingSum?.title ?? beats?.title ?? `第${num}章`;
    const contextBefore = body.slice(Math.max(0, span.startOffset - 450), span.startOffset);
    const contextAfter = body.slice(span.endOffset, Math.min(body.length, span.endOffset + 450));

    try {
      const gateway = makeGateway(config);
      gateway.loadUsage(runState.usage);
      const result = await rewriteParagraphSelection({
        gateway,
        chapterNumber: num,
        chapterTitle,
        genre: config.genre,
        pov: config.style.pov,
        worldBible,
        styleGuide,
        styleReference,
        narrativeMode: config.style.narrativeMode,
        characters: chars,
        featuredCharacters: beats?.featuredCharacters,
        contextBefore,
        selectedText: span.matchedText,
        contextAfter,
        action: parsed.data.action,
        instruction: parsed.data.instruction?.trim() || undefined,
      });

      await ctx.withNovelLock(slug, async () => {
        const latestRunState = await repo.readRunState();
        await repo.writeRunState({
          ...latestRunState,
          usage: mergeIncrementalUsage(latestRunState.usage, runState.usage, gateway.getUsage()),
          updatedAt: new Date().toISOString(),
        });
      });

      if (!result.rewrittenText) {
        return c.json({ error: "模型未返回有效改写内容，请重试或换一个指令" }, 502);
      }

      const previewFullBody =
        body.slice(0, span.startOffset) + result.rewrittenText + body.slice(span.endOffset);

      return c.json({
        ok: true,
        chapterNumber: num,
        action: parsed.data.action,
        originalText: span.matchedText,
        rewrittenText: result.rewrittenText,
        startOffset: span.startOffset,
        endOffset: span.endOffset,
        wordCountBefore: result.wordCountBefore,
        wordCountAfter: result.wordCountAfter,
        previewFullBody,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  // 7. Read Bible, Outlines & Config YAML
  app.get("/api/novels/:slug/bible", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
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
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改设定或配置" }, 409);
    }
    const parsed = UpdateBibleBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改设定或配置" }, 409);
      }
      const repo = ctx.getRepo(slug);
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
          const safeCfg = await settingsStore.validateOrSanitizeNovelProviders(parsedCfg, "reject");
          await repo.writeConfig(safeCfg);
        } catch (err) {
          return c.json(
            { error: `YAML 配置校验失败：${err instanceof Error ? err.message : String(err)}` },
            400,
          );
        }
      }

      return c.json({ ok: true });
    });
  });

  // 8b. Update Multi-Provider & Per-Role Model Routing visually
  app.put("/api/novels/:slug/models", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改模型路由" }, 409);
    }
    const parsed = UpdateModelsBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "模型路由配置校验失败", details: parsed.error.issues }, 400);
    }

    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改模型路由" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      const existing = await repo.readConfig();

      // Ensure every referenced provider exists in providers map
      const normalizedModels: Record<string, unknown> = {};
      for (const [role, route] of Object.entries(parsed.data.models)) {
        if (!route) continue;
        if (!parsed.data.providers[route.provider]) {
          return c.json(
            { error: `角色 "${role}" 引用了未定义的 Provider "${route.provider}"` },
            400,
          );
        }
        normalizedModels[role] = route;
      }

      try {
        const nextConfig = NovelConfigSchema.parse({
          ...existing,
          providers: parsed.data.providers,
          models: normalizedModels,
        });
        const safeConfig = await settingsStore.validateOrSanitizeNovelProviders(
          nextConfig,
          "reject",
        );
        await repo.writeConfig(safeConfig);
        return c.json({ ok: true, config: safeConfig });
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    });
  });

  // 8c. Update novel narrative mode / style preferences
  app.put("/api/novels/:slug/style", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改叙事模式" }, 409);
    }
    const parsed = UpdateStyleBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "叙事模式参数校验失败", details: parsed.error.issues }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const existing = await repo.readConfig();
    const nextConfig = NovelConfigSchema.parse({
      ...existing,
      style: {
        ...existing.style,
        ...(parsed.data.narrativeMode ? { narrativeMode: parsed.data.narrativeMode } : {}),
        ...(parsed.data.pov ? { pov: parsed.data.pov } : {}),
        ...(parsed.data.craft
          ? {
              craft: {
                ...existing.style.craft,
                ...(parsed.data.craft.autonomyMode
                  ? { autonomyMode: parsed.data.craft.autonomyMode }
                  : {}),
                ...(parsed.data.craft.outlinerBakeoff
                  ? { outlinerBakeoff: parsed.data.craft.outlinerBakeoff }
                  : {}),
                ...(parsed.data.craft.keyChapterWriterUpgrade
                  ? { keyChapterWriterUpgrade: parsed.data.craft.keyChapterWriterUpgrade }
                  : {}),
                ...(parsed.data.craft.draftWorkflow
                  ? { draftWorkflow: parsed.data.craft.draftWorkflow }
                  : {}),
                ...(parsed.data.craft.draftCandidates !== undefined
                  ? { draftCandidates: parsed.data.craft.draftCandidates }
                  : {}),
              },
            }
          : {}),
      },
    });
    await repo.writeConfig(nextConfig);
    return c.json({ ok: true, style: nextConfig.style });
  });

  // 8c-1b. Reshape existing novel's style-guide.md to match a target NarrativeMode
  app.post("/api/novels/:slug/style/reshape-guide", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再重塑文风手册" }, 409);
    }
    const raw = await c.req.json().catch(() => ({}));
    const parsed = ReshapeStyleGuideBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "文风重塑参数校验失败", details: parsed.error.issues }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [existingConfig, currentStyleGuide, worldBible, characters] = await Promise.all([
      repo.readConfig(),
      repo.readStyleGuide().catch(() => ""),
      repo.readWorldBible().catch(() => ""),
      repo.readCharacters().catch(() => []),
    ]);

    const targetMode = parsed.data.narrativeMode ?? existingConfig.style.narrativeMode;
    const characterSummary = characters
      .slice(0, 6)
      .map((ch) => `- ${ch.name}（${ch.role}）：${ch.speechStyle}`)
      .join("\n");

    const gatewayConfig = NovelConfigSchema.parse({
      ...existingConfig,
      models: {
        ...existingConfig.models,
        outliner: {
          ...existingConfig.models.outliner,
          maxTokens: Math.max(existingConfig.models.outliner.maxTokens, 4096),
        },
      },
    });

    try {
      const gateway = makeGateway(gatewayConfig);
      const { styleGuideMarkdown } = await reshapeStyleGuideForMode({
        gateway,
        title: existingConfig.title,
        genre: existingConfig.genre,
        premise: existingConfig.premise,
        pov: existingConfig.style.pov,
        targetMode,
        currentStyleGuide,
        worldBible,
        characterSummary,
        customHint: parsed.data.customHint,
        role: "outliner",
      });

      let updatedStyle = existingConfig.style;
      if (parsed.data.saveToNovel) {
        await repo.writeStyleGuide(styleGuideMarkdown);
        if (parsed.data.narrativeMode && parsed.data.narrativeMode !== existingConfig.style.narrativeMode) {
          const nextConfig = NovelConfigSchema.parse({
            ...existingConfig,
            style: {
              ...existingConfig.style,
              narrativeMode: targetMode,
            },
          });
          await repo.writeConfig(nextConfig);
          updatedStyle = nextConfig.style;
        }
      }

      return c.json({
        ok: true,
        targetMode,
        saved: parsed.data.saveToNovel,
        styleGuideMarkdown,
        style: updatedStyle,
        usage: gateway.getUsage(),
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : `重塑文风手册失败：${String(err)}` },
        500,
      );
    }
  });

  // 8c-2. Style Reference Cloning (reference excerpts & authorial style fingerprint)
  app.get("/api/novels/:slug/style-reference", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const profile = await repo.readStyleReference();
    return c.json({ profile });
  });

  app.put("/api/novels/:slug/style-reference", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug)) {
      return c.json({ error: "当前正在运行生成任务，请先暂停后再修改参考样章文风" }, 409);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const candidate = (raw?.profile ?? raw) as Record<string, unknown> | null;
    const parsed = StyleReferenceProfileSchema.safeParse({
      ...(candidate ?? {}),
      updatedAt: new Date().toISOString(),
    });
    if (!parsed.success) {
      return c.json({ error: "样章文风配置校验失败", details: parsed.error.issues }, 400);
    }
    const enrichedSamples = enrichStyleReferenceSamples(parsed.data.samples);
    const fingerprint =
      parsed.data.fingerprint ??
      (enrichedSamples.length > 0 ? analyzeStyleSamplesDeterministic(enrichedSamples) : undefined);
    const nextProfile = {
      ...parsed.data,
      samples: enrichedSamples,
      fingerprint,
      updatedAt: new Date().toISOString(),
    };
    await repo.writeStyleReference(nextProfile);
    return c.json({ ok: true, profile: nextProfile });
  });

  app.post("/api/novels/:slug/style-reference/analyze", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = (await c.req.json().catch(() => ({}))) as {
      mode?: "deterministic" | "llm";
      profile?: unknown;
    };
    const mode = raw.mode === "llm" ? "llm" : "deterministic";
    const existing = await repo.readStyleReference();
    const sourceProfile = raw.profile
      ? StyleReferenceProfileSchema.safeParse({
          ...(raw.profile as Record<string, unknown>),
          updatedAt: new Date().toISOString(),
        })
      : { success: true as const, data: existing };
    if (!sourceProfile.success) {
      return c.json({ error: "样章数据格式有误", details: sourceProfile.error.issues }, 400);
    }
    const enrichedSamples = enrichStyleReferenceSamples(sourceProfile.data.samples);
    if (enrichedSamples.length === 0) {
      return c.json({ error: "请先添加至少一段 40 字以上的参考样章后再提炼文风指纹" }, 400);
    }
    try {
      let fingerprint;
      if (mode === "llm") {
        const config = await repo.readConfig();
        const gateway = makeGateway(config);
        const res = await analyzeStyleSamplesWithLLM({ gateway, samples: enrichedSamples });
        fingerprint = res.fingerprint;
      } else {
        fingerprint = analyzeStyleSamplesDeterministic(enrichedSamples);
      }
      const nextProfile = {
        ...sourceProfile.data,
        samples: enrichedSamples,
        fingerprint,
        updatedAt: new Date().toISOString(),
      };
      await repo.writeStyleReference(nextProfile);
      return c.json({ ok: true, profile: nextProfile });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // 8c-3. Multi-Voice AI Audiobook Voice Cast Configuration
  app.get("/api/novels/:slug/voice-cast", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const [voiceCast, characters, ttsSettings] = await Promise.all([
      repo.readVoiceCast(),
      repo.readCharacters(),
      settingsStore.getTtsSettings(),
    ]);
    const activePreset =
      ttsSettings.presets.find((p) => p.id === ttsSettings.settings.presetId) ??
      ttsSettings.presets[0];
    const availableVoices = activePreset?.suggestedVoices ?? [];
    const suggestedCast = autoSuggestVoiceCast({
      characters,
      availableVoices,
      defaultNarratorVoice: ttsSettings.settings.voice,
    });
    return c.json({
      voiceCast,
      suggestedCast,
      availableVoices,
      characters: characters.map((ch) => ({
        id: ch.id,
        name: ch.name,
        aliases: ch.aliases,
        gender: ch.gender,
        role: ch.role,
      })),
    });
  });

  app.put("/api/novels/:slug/voice-cast", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const candidate = (raw?.voiceCast ?? raw) as Record<string, unknown> | null;
    const parsed = VoiceCastConfigSchema.safeParse({
      ...(candidate ?? {}),
      updatedAt: new Date().toISOString(),
    });
    if (!parsed.success) {
      return c.json({ error: "多角色配音配置校验失败", details: parsed.error.issues }, 400);
    }
    await repo.writeVoiceCast(parsed.data);
    return c.json({ ok: true, voiceCast: parsed.data });
  });

  // 8c-4. Automated 0-Token Quality & Consistency Eval Report
  app.get("/api/novels/:slug/eval", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const report = await evaluateNovelRepository(repo);
    return c.json({
      report,
      markdown: formatNovelEvalMarkdown(report),
    });
  });

  // 8d. Extend target chapters / serialMode / optionally roll out next Saga outline (supports 500-2000 chapters)
  app.post("/api/novels/:slug/extend", async (c) => {
    const slug = c.req.param("slug");
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先等待结束或安全暂停后再调整篇幅" }, 409);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = ExtendNovelBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "扩容参数校验失败", details: parsed.error.issues }, 400);
    }
    extendingSlugs.add(slug);
    try {
      const config = await repo.readConfig();
      const gateway = makeGateway(config);
      const orchestrator = new StoryOrchestrator(repo, gateway);
      const result = await orchestrator.extendNovel({
        addVolumes: parsed.data.addVolumes,
        newTargetTotalChapters: parsed.data.newTargetTotalChapters,
        serialMode: parsed.data.serialMode,
        directionHint: parsed.data.directionHint,
        planNextSagaNow: parsed.data.planNextSagaNow,
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    } finally {
      extendingSlugs.delete(slug);
    }
  });

  // 16. Export TXT / WebNovel Submission / Markdown / Word (.docx) / EPUB 3 download
  app.get("/api/novels/:slug/export", async (c) => {
    const slug = c.req.param("slug");
    const rawFmt = c.req.query("format");
    const format =
      rawFmt === "md"
        ? "md"
        : rawFmt === "epub"
          ? "epub"
          : rawFmt === "docx"
            ? "docx"
            : rawFmt === "webnovel"
              ? "webnovel"
              : "txt";
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const config = await repo.readConfig();

    if (format === "epub") {
      const filename = encodeURIComponent(`${config.title}.epub`);
      const epubBuf = await repo.exportEpub();
      return new Response(new Uint8Array(epubBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/epub+zip",
          "Content-Disposition": `attachment; filename="${config.slug}.epub"; filename*=UTF-8''${filename}`,
        },
      });
    }

    if (format === "docx") {
      const filename = encodeURIComponent(`${config.title}.docx`);
      const docxBuf = await repo.exportDocx();
      return new Response(new Uint8Array(docxBuf), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${config.slug}.docx"; filename*=UTF-8''${filename}`,
        },
      });
    }

    const ext = format === "md" ? "md" : "txt";
    const fileLabel = format === "webnovel" ? `${config.title}_投稿排版.txt` : `${config.title}.${ext}`;
    const filename = encodeURIComponent(fileLabel);
    const content = await repo.exportManuscript(format);
    return new Response(content, {
      status: 200,
      headers: {
        "Content-Type":
          format === "md" ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${config.slug}${format === "webnovel" ? "-submission" : ""}.${ext}"; filename*=UTF-8''${filename}`,
      },
    });
  });
}
