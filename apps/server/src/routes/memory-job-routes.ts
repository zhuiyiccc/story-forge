import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  AutonomyModeSchema,
  CanonicalFactSchema,
  ChapterBeatsSchema,
  CharacterStateSchema,
  ContextPinConfigSchema,
  DirectorNoteScopeSchema,
  ForeshadowingItemSchema,
  ModelRouteSchema,
  StoryOrchestrator,
  TimelineStateSchema,
  WorldLedgerSchema,
  assembleTransparentContextPreview,
  buildItemCustodyLedger,
  buildWriterBriefingMarkdown,
  checkChapterConsistency,
  lintChapter,
  answerPick,
  readPendingPick,
  refineDraftWithChat,
  resolveActiveDirectorNotes,
  resolveConsistencyStateForChapter,
  type ProviderConfig,
} from "@story-forge/core";
import type { BufferedEvent } from "../job-manager.js";
import { mergeIncrementalUsage, validateSlug, type ServerRouteContext } from "./context.js";

const RunNovelBodySchema = z.object({
  chapters: z.number().int().min(1).max(200).default(1),
  resume: z.boolean().default(true),
  outlineOnly: z.boolean().default(false),
  autonomyMode: AutonomyModeSchema.optional(),
  directorNote: z.string().max(1500).optional(),
  maxBudgetUsd: z.number().positive().max(1000).optional(),
});

const AnswerPickBodySchema = z.object({
  chapterNumber: z.number().int().positive(),
  answer: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("directions"),
      indexes: z.array(z.number().int().positive()).max(4).default([]),
      note: z.string().max(1500).default(""),
      acceptFarPoints: z.boolean().default(false),
    }),
    z.object({ kind: z.literal("drafts"), index: z.number().int().positive() }),
    z.object({ kind: z.literal("facts"), decisions: z.array(z.enum(["fix", "keep", "ignore"])).min(1) }),
    z.object({ kind: z.literal("final"), body: z.string().min(1).max(120_000) }),
    z.object({ kind: z.literal("recheck"), body: z.string().min(1).max(120_000) }),
    z.object({ kind: z.literal("back"), to: z.enum(["directions", "drafts"]) }),
    z.object({
      kind: z.literal("redo"),
      what: z.enum(["directions", "drafts"]),
      guidance: z.string().max(1500).optional(),
    }),
  ]),
});

const RefineDraftChatBodySchema = z.object({
  chapterNumber: z.number().int().positive(),
  title: z.string().max(120).optional(),
  body: z.string().min(1, "当前正文不能为空").max(120_000),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(8000),
      }),
    )
    .min(1)
    .max(30),
  selectedText: z.string().max(4000).optional(),
  selectionStart: z.number().int().min(0).optional(),
  selectionEnd: z.number().int().min(1).optional(),
  modelOverride: ModelRouteSchema.optional(),
});

const PICK_MESSAGES = {
  directions: "想好了几个走向，等你挑",
  drafts: "写好了几稿，等你挑",
  facts: "有几处和已写的事实对不上，等你决定",
  final: "对完账了，等你定稿",
} as const;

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

const RollbackBodySchema = z.object({
  targetChapter: z.number().int().min(0),
  /** The last chapter the author saw when choosing; refuses to delete chapters written since */
  expectedLastChapter: z.number().int().min(1).optional(),
});

const IngestStateBodySchema = z.object({
  fromChapter: z.number().int().min(1).optional(),
  toChapter: z.number().int().min(1).optional(),
  resetLedgerBeforeIngest: z.boolean().default(false),
});

const UpdateChapterSummaryBodySchema = z.object({
  title: z.string().min(1).max(120).optional(),
  summary: z.string().min(1).max(600),
  keyEvents: z.array(z.string().min(1)).min(1).max(8),
  unresolvedThreads: z.array(z.string()).default([]),
  closingScenePattern: z.string().max(80).optional(),
  endingState: z.string().max(300).optional(),
});

const ConsistencyCheckBodySchema = z.object({
  body: z.string().optional(),
});

export function registerMemoryAndJobRoutes(app: Hono, ctx: ServerRouteContext): void {
  const { jobs, makeGateway, extendingSlugs } = ctx;

  // 9. Read Memory Ledger (Characters, Foreshadowing, Canonical Facts, Director Notes, Timeline, Audits, Volume/Saga Summaries, World Ledger)
  app.get("/api/novels/:slug/memory", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      timeline,
      audits,
      chapterSummaries,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      contextPin,
      snapshotChapters,
    ] = await Promise.all([
      repo.readCharacters(),
      repo.readForeshadowing(),
      repo.readCanonicalFacts(),
      repo.readDirectorNotes(),
      repo.readTimeline(),
      repo.listAuditReports(),
      repo.readChapterSummaries(),
      repo.readVolumeSummaries(),
      repo.readSagaSummaries(),
      repo.readWorldLedger(),
      repo.readContextPinConfig(),
      repo.listSnapshotChapters(),
    ]);

    return c.json({
      characters,
      foreshadowing,
      canonicalFacts,
      directorNotes,
      timeline,
      audits,
      chapterSummaries,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
      contextPin,
      itemCustody: buildItemCustodyLedger(characters, canonicalFacts),
      snapshotChapters,
    });
  });

  // 9a-1. Writer Briefing Markdown & Item Custody Snapshot
  app.get("/api/novels/:slug/briefing", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [
      config,
      runState,
      timeline,
      worldLedger,
      characters,
      canonicalFacts,
      foreshadowing,
      chapterSummaries,
      volumeSummaries,
    ] = await Promise.all([
      repo.readConfig(),
      repo.readRunState(),
      repo.readTimeline(),
      repo.readWorldLedger(),
      repo.readCharacters(),
      repo.readCanonicalFacts(),
      repo.readForeshadowing(),
      repo.readChapterSummaries(),
      repo.readVolumeSummaries(),
    ]);

    const totalWords = chapterSummaries.reduce((acc, s) => acc + s.wordCount, 0);
    const markdown = buildWriterBriefingMarkdown({
      title: config.title,
      genre: config.genre,
      completedChapters: runState.completedChapters,
      targetTotalChapters: config.targetTotalChapters,
      totalWords,
      timeline,
      worldLedger,
      characters,
      canonicalFacts,
      foreshadowing,
      chapterSummaries,
      volumeSummaries,
    });

    return c.json({
      markdown,
      itemCustody: buildItemCustodyLedger(characters, canonicalFacts),
      completedChapters: runState.completedChapters,
      totalWords,
    });
  });

  // 9a-3. Save Foreshadowing Ledger
  app.put("/api/novels/:slug/foreshadowing", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改伏笔追踪" }, 409);
    }
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = z
      .object({ foreshadowing: z.array(ForeshadowingItemSchema) })
      .safeParse(raw?.foreshadowing ? raw : { foreshadowing: raw });
    if (!parsed.success) {
      return c.json({ error: "伏笔追踪校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改伏笔追踪" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      await repo.writeForeshadowing(parsed.data.foreshadowing);
      return c.json({ ok: true, foreshadowing: parsed.data.foreshadowing });
    });
  });

  // 9a-4. Save Timeline State
  app.put("/api/novels/:slug/timeline", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改时间线" }, 409);
    }
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = TimelineStateSchema.safeParse(raw?.timeline ?? raw);
    if (!parsed.success) {
      return c.json({ error: "时间线校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改时间线" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      await repo.writeTimeline(parsed.data);
      return c.json({ ok: true, timeline: parsed.data });
    });
  });

  // 9a-4b. Update a chapter's Previously-On summary (summary, keyEvents, unresolvedThreads, endingState)
  app.put("/api/novels/:slug/summaries/:num", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再编辑前情摘要" }, 409);
    }
    const parsed = UpdateChapterSummaryBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "前情摘要校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再编辑前情摘要" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

      const summaries = await repo.readChapterSummaries();
      const idx = summaries.findIndex((s) => s.chapterNumber === num);
      if (idx < 0) {
        return c.json({ error: `第 ${num} 章摘要不存在` }, 404);
      }

      const prev = summaries[idx]!;
      const updated = {
        ...prev,
        title: parsed.data.title?.trim() || prev.title,
        summary: parsed.data.summary.trim(),
        keyEvents: parsed.data.keyEvents.map((e) => e.trim()).filter(Boolean),
        unresolvedThreads: parsed.data.unresolvedThreads.map((t) => t.trim()).filter(Boolean),
        closingScenePattern:
          parsed.data.closingScenePattern !== undefined
            ? parsed.data.closingScenePattern.trim() || undefined
            : prev.closingScenePattern,
        endingState:
          parsed.data.endingState !== undefined
            ? parsed.data.endingState.trim() || undefined
            : prev.endingState,
      };
      summaries[idx] = updated;
      await repo.writeChapterSummaries(summaries);

      const body = await repo.readChapterText(num);
      if (body !== null) {
        await repo.upsertChapterSearchIndex(num, updated.title, updated.summary, body);
      }
      return c.json({ ok: true, summary: updated });
    });
  });

  // 9a-4c. 0-Token Ledger Consistency Conflict Check (works on saved chapter or live unsaved draft body)
  app.post("/api/novels/:slug/chapters/:num/consistency-check", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const parsed = ConsistencyCheckBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "一致性体检参数校验失败", details: parsed.error.issues }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [savedBody, resolvedState] = await Promise.all([
      repo.readChapterText(num),
      resolveConsistencyStateForChapter(repo, num),
    ]);

    const bodyToCheck =
      parsed.data.body !== undefined ? parsed.data.body : (savedBody ?? "");
    if (!bodyToCheck.trim()) {
      return c.json({ error: "章节正文为空，无法执行一致性体检" }, 400);
    }

    const report = checkChapterConsistency({
      chapterNumber: num,
      body: bodyToCheck,
      characters: resolvedState.characters,
      worldLedger: resolvedState.worldLedger,
      ledgerAfterResources: resolvedState.ledgerAfterResources,
      canonicalFacts: resolvedState.canonicalFacts,
      foreshadowing: resolvedState.foreshadowing,
      stateAsOfChapter: resolvedState.stateAsOfChapter,
      chapterVolumeNumber: resolvedState.chapterVolumeNumber,
      usedHistoricalSnapshot: resolvedState.usedHistoricalSnapshot,
    });

    return c.json({ ok: true, report });
  });

  // 9a-4d. Unified 0-Token IDE Diagnostics (StyleLinter + Ledger Consistency combined)
  app.post("/api/novels/:slug/chapters/:num/diagnostics", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const parsed = ConsistencyCheckBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "诊断参数校验失败", details: parsed.error.issues }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [config, savedBody, beats] = await Promise.all([
      repo.readConfig(),
      repo.readChapterText(num),
      repo.readChapterBeats(num),
    ]);
    const resolvedState = await resolveConsistencyStateForChapter(
      repo,
      num,
      config.chaptersPerVolume,
    );

    const bodyToCheck =
      parsed.data.body !== undefined ? parsed.data.body : (savedBody ?? "");
    if (!bodyToCheck.trim()) {
      return c.json({
        ok: true,
        chapterNumber: num,
        lintReport: null,
        consistencyReport: null,
        items: [],
      });
    }

    const lintReport = lintChapter({
      body: bodyToCheck,
      styleConfig: config.style,
      beatCount: beats?.beats.length,
      beatWeights: beats?.beats.map((b) => b.weight ?? "normal"),
      whitelistEntities: resolvedState.characters.map((ch) => ch.name),
    });
    const consistencyReport = checkChapterConsistency({
      chapterNumber: num,
      body: bodyToCheck,
      characters: resolvedState.characters,
      worldLedger: resolvedState.worldLedger,
      ledgerAfterResources: resolvedState.ledgerAfterResources,
      canonicalFacts: resolvedState.canonicalFacts,
      foreshadowing: resolvedState.foreshadowing,
      stateAsOfChapter: resolvedState.stateAsOfChapter,
      chapterVolumeNumber: resolvedState.chapterVolumeNumber,
      usedHistoricalSnapshot: resolvedState.usedHistoricalSnapshot,
    });

    const items = [
      ...consistencyReport.issues.map((issue, idx) => ({
        id: `cons_${idx}_${issue.code}`,
        source: "consistency" as const,
        code: issue.code,
        severity: issue.severity === "error" ? ("error" as const) : ("warn" as const),
        paragraphIndex: issue.paragraphIndex,
        snippet: issue.snippet,
        detail: issue.detail,
        suggestion: issue.suggestion,
      })),
      ...lintReport.issues.map((issue, idx) => ({
        id: `lint_${idx}_${issue.code}`,
        source: "linter" as const,
        code: issue.code,
        severity: issue.severity === "hard" ? ("error" as const) : ("warn" as const),
        paragraphIndex: issue.paragraphIndex,
        snippet: issue.snippet,
        detail: issue.detail,
        suggestion: undefined as string | undefined,
      })),
    ];

    return c.json({
      ok: true,
      chapterNumber: num,
      lintReport,
      consistencyReport,
      items,
    });
  });

  // 9a-5. Read & Save Writer Context Pin Config
  app.get("/api/novels/:slug/context-pin", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const contextPin = await repo.readContextPinConfig();
    return c.json({ contextPin });
  });

  app.put("/api/novels/:slug/context-pin", async (c) => {
    const slug = c.req.param("slug");
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = ContextPinConfigSchema.safeParse(raw?.contextPin ?? raw);
    if (!parsed.success) {
      return c.json({ error: "上下文编排配置校验失败", details: parsed.error.issues }, 400);
    }
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    await repo.writeContextPinConfig(parsed.data);
    const saved = await repo.readContextPinConfig();
    return c.json({ ok: true, contextPin: saved });
  });

  // 9a-6. Transparent AI Context Preview (Existing Content vs Upcoming Plot + Token Budget)
  app.post("/api/novels/:slug/context-preview", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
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
      savedPin,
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

    const requestedChapter =
      typeof raw?.targetChapter === "number" &&
      Number.isInteger(raw.targetChapter) &&
      raw.targetChapter >= 1
        ? raw.targetChapter
        : runState.completedChapters + 1;
    const volumeNumber = Math.floor((requestedChapter - 1) / Math.max(1, config.chaptersPerVolume)) + 1;

    let effectivePin = savedPin;
    if (raw?.pinConfig && typeof raw.pinConfig === "object") {
      const parsedPin = ContextPinConfigSchema.safeParse(raw.pinConfig);
      if (parsedPin.success) {
        effectivePin = parsedPin.data;
      }
    }

    const adHocNote =
      typeof raw?.directorNote === "string" && raw.directorNote.trim()
        ? raw.directorNote.trim()
        : undefined;
    const { text: directorDirectivesText } = resolveActiveDirectorNotes(
      directorNotes,
      requestedChapter,
      volumeNumber,
      adHocNote,
    );

    const [volumeOutline, beats, prevChapterBody] = await Promise.all([
      repo.readVolumeOutline(volumeNumber),
      repo.readChapterBeats(requestedChapter),
      requestedChapter > 1 ? repo.readChapterText(requestedChapter - 1) : Promise.resolve(null),
    ]);

    const preview = assembleTransparentContextPreview({
      targetChapter: requestedChapter,
      volumeNumber,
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
      allChapterSummaries,
      previousChapterTail: prevChapterBody ? prevChapterBody.slice(-1200) : undefined,
      beats,
      directorDirectivesText,
      narrativeMode: config.style.narrativeMode,
      pinConfig: effectivePin,
    });

    return c.json({ preview });
  });

  // 9a-2. Save Living World & Faction Ledger
  app.put("/api/novels/:slug/world-ledger", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改势力与世界态势" }, 409);
    }
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = WorldLedgerSchema.safeParse(raw?.worldLedger ?? raw);
    if (!parsed.success) {
      return c.json({ error: "世界与势力态势校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改势力与世界态势" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      await repo.writeWorldLedger(parsed.data);
      return c.json({ ok: true, worldLedger: parsed.data });
    });
  });

  // 9b. Canonical Hard Facts Ledger (read & save)
  app.get("/api/novels/:slug/facts", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const facts = await repo.readCanonicalFacts();
    return c.json({ facts });
  });

  app.put("/api/novels/:slug/facts", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改硬事实档案" }, 409);
    }
    const raw = await c.req.json();
    const parsed = z.object({ facts: z.array(CanonicalFactSchema) }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "硬事实档案校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改硬事实档案" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      await repo.writeCanonicalFacts(parsed.data.facts);
      return c.json({ ok: true, count: parsed.data.facts.length });
    });
  });

  // 9c. Layered Director Notes CRUD (global / volume / chapter)
  app.get("/api/novels/:slug/director-notes", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const notes = await repo.readDirectorNotes();
    return c.json({ notes });
  });

  app.post("/api/novels/:slug/director-notes", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const parsed = CreateDirectorNoteBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "导演指令校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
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
  });

  app.delete("/api/novels/:slug/director-notes/:id", async (c) => {
    const slug = c.req.param("slug");
    const noteId = c.req.param("id");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    return ctx.withNovelLock(slug, async () => {
      const notes = await repo.readDirectorNotes();
      const next = notes.filter((n) => n.id !== noteId);
      await repo.writeDirectorNotes(next);
      return c.json({ ok: true, notes: next });
    });
  });

  // 9d. Read & Edit Chapter L3 Beats (for Outline-Gate human co-creation)
  app.get("/api/novels/:slug/chapters/:num/beats", async (c) => {
    const slug = c.req.param("slug");
    const num = Number.parseInt(c.req.param("num"), 10);
    if (!Number.isInteger(num) || num < 1) {
      return c.json({ error: "无效章节号" }, 400);
    }
    const repo = ctx.getRepo(slug);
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
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请等待完成或暂停后再编辑细纲" }, 409);
    }
    const raw = (await c.req.json()) as Record<string, unknown>;
    const candidate =
      raw && typeof raw.beats === "object" && raw.beats !== null && !Array.isArray(raw.beats)
        ? raw.beats
        : raw;
    const parsed = ChapterBeatsSchema.safeParse(candidate);
    if (!parsed.success) {
      return c.json({ error: "章节细纲校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请等待完成或暂停后再编辑细纲" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      const normalized = { ...parsed.data, chapterNumber: num };
      const existing = await repo.readChapterBeats(num);
      if (existing && JSON.stringify(existing.beats) !== JSON.stringify(normalized.beats)) {
        // Notes derived from the old beats would mislead the Writer once a human edits the beats.
        for (const key of ["propTracks", "unresolvedConflicts"] as const) {
          if (JSON.stringify(existing[key]) === JSON.stringify(normalized[key])) delete normalized[key];
        }
      }
      await repo.writeChapterBeats(normalized);
      await repo.writeTempFile(num, "beats.json", JSON.stringify(normalized, null, 2));
      return c.json({ ok: true, beats: normalized });
    });
  });

  // 10. Save Character updates
  app.put("/api/novels/:slug/characters", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改人物档案" }, 409);
    }
    const raw = await c.req.json();
    const parsed = z.object({ characters: z.array(CharacterStateSchema) }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "人物档案校验失败", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "当前正在运行生成或扩容任务，请先暂停后再修改人物档案" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      await repo.writeCharacters(parsed.data.characters);
      return c.json({ ok: true, count: parsed.data.characters.length });
    });
  });

  // 11. Start async chapter generation job
  app.post("/api/novels/:slug/run", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
      return c.json({ error: "该小说已有正在运行的生成任务" }, 409);
    }

    const parsed = RunNovelBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "参数校验失败", details: parsed.error.issues }, 400);
    }

    const config = await repo.readConfig();
    if (parsed.data.maxBudgetUsd !== undefined) {
      if (!ctx.isLoopbackClient(c) && parsed.data.maxBudgetUsd > config.limits.maxBudgetUsd) {
        return c.json(
          { error: "安全限制：局域网设备不可上调超过小说当前配置的预算上限，请在电脑本机调整。" },
          403,
        );
      }
      config.limits.maxBudgetUsd = parsed.data.maxBudgetUsd;
    }

    const snapshot = jobs.startJob(
      slug,
      parsed.data.outlineOnly ? "plan" : "run",
      async ({ signal, forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const summary = await orchestrator.runChapters({
          chapters: parsed.data.chapters,
          resume: parsed.data.resume,
          outlineOnly: parsed.data.outlineOnly,
          autonomyMode: parsed.data.autonomyMode,
          directorNote: parsed.data.directorNote,
          onEvent: emit,
          signal,
        });
        if (summary.pausedAfterOutline && summary.plannedChapter) {
          return {
            message: summary.pauseReason
              ? `第 ${summary.plannedChapter} 章细纲已生成（${summary.pauseReason}），等待审阅确认后起草正文`
              : `第 ${summary.plannedChapter} 章细纲已生成，等待导演审阅确认后起草正文`,
          };
        }
        if (summary.awaitingPick) {
          return { message: `第 ${summary.plannedChapter} 章${PICK_MESSAGES[summary.awaitingPick]}` };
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

  // 11a. The choice the author has to make before the next step, if any
  app.get("/api/novels/:slug/pick", async (c) => {
    const repo = ctx.getRepo(c.req.param("slug"));
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    return c.json({ pick: await readPendingPick(repo) });
  });

  // Records the answer. The next resumed run continues from there.
  app.post("/api/novels/:slug/pick", async (c) => {
    const slug = c.req.param("slug");
    const parsed = AnswerPickBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "选择参数校验失败", details: parsed.error.issues }, 400);
    }
    if (ctx.isNovelBusy(slug)) return c.json({ error: "该小说已有正在运行的任务" }, 409);
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) return c.json({ error: "该小说已有正在运行的任务" }, 409);
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      try {
        await answerPick(repo, parsed.data.chapterNumber, parsed.data.answer);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
      }
      return c.json({ ok: true, pick: await readPendingPick(repo) });
    });
  });

  // 11a-2. Multi-turn conversational AI draft refinement during the final-review step
  app.post("/api/novels/:slug/pick/refine-chat", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "当前正在运行后台任务，请等待完成后再进行对话精修" }, 409);
    }
    const parsed = RefineDraftChatBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message ?? "对话精修参数校验失败",
          details: parsed.error.issues,
        },
        400,
      );
    }

    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);

    const [
      config,
      worldBible,
      styleGuide,
      styleReference,
      beats,
      characters,
      summaries,
      worldLedger,
      runState,
    ] = await Promise.all([
      repo.readConfig(),
      repo.readWorldBible(),
      repo.readStyleGuide(),
      repo.readStyleReference(),
      repo.readChapterBeats(parsed.data.chapterNumber),
      repo.readCharacters(),
      repo.readChapterSummaries(),
      repo.readWorldLedger(),
      repo.readRunState(),
    ]);

    let providerOverride: ProviderConfig | undefined;
    const routeOverride = parsed.data.modelOverride;
    if (routeOverride && !config.providers[routeOverride.provider]) {
      const resolved = await ctx.settingsStore.getProviderConfig(routeOverride.provider);
      if (!resolved) {
        return c.json(
          { error: `未找到模型提供商「${routeOverride.provider}」的配置，请先在模型设置中配置。` },
          400,
        );
      }
      providerOverride = resolved;
    }

    const chapterTitle =
      parsed.data.title?.trim() || beats?.title || `第 ${parsed.data.chapterNumber} 章`;

    try {
      const gateway = makeGateway(config);
      gateway.loadUsage(runState.usage);
      const result = await refineDraftWithChat({
        gateway,
        chapterNumber: parsed.data.chapterNumber,
        chapterTitle,
        genre: config.genre,
        pov: config.style.pov,
        narrativeMode: config.style.narrativeMode,
        worldBible,
        styleGuide,
        styleReference,
        beats,
        characters,
        recentSummaries: summaries,
        worldLedger,
        body: parsed.data.body,
        messages: parsed.data.messages,
        selectedText: parsed.data.selectedText,
        selectionStart: parsed.data.selectionStart,
        selectionEnd: parsed.data.selectionEnd,
        routeOverride,
        providerOverride,
      });

      const finalUsage = gateway.getUsage();
      await ctx.withNovelLock(slug, async () => {
        const latestRunState = await repo.readRunState();
        await repo.writeRunState({
          ...latestRunState,
          usage: mergeIncrementalUsage(latestRunState.usage, runState.usage, finalUsage),
          updatedAt: new Date().toISOString(),
        });
      });

      return c.json({
        ok: true,
        reply: result.reply,
        hunks: result.hunks,
        previewBody: result.previewBody,
        wordCountBefore: result.wordCountBefore,
        wordCountAfter: result.wordCountAfter,
        model: result.model,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : `对话精修失败：${String(err)}` },
        500,
      );
    }
  });

  // 11b. Two-stage co-creation: plan next chapter outline only
  app.post("/api/novels/:slug/plan", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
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
      async ({ signal, forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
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
          message: summary.awaitingPick
            ? `第 ${summary.plannedChapter} 章${PICK_MESSAGES[summary.awaitingPick]}`
            : `第 ${summary.plannedChapter ?? summary.lastCompletedChapter + 1} 章细纲已规划完成`,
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
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (ctx.isNovelBusy(slug)) {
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
      async ({ forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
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
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "该小说已有正在运行的任务" }, 409);
    }
    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "resync",
      async ({ forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const res = await orchestrator.resyncChapterState(num, emit);
        return {
          message: `第 ${res.chapterNumber} 章记忆档案已重同步（${res.mode === "full_state" ? "完整重建" : "摘要与索引刷新"}）`,
        };
      },
      1,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 11e. Batch-ingest existing / imported chapters to summarize factions, characters, items, facts & plot arcs
  app.post("/api/novels/:slug/ingest-state", async (c) => {
    const slug = c.req.param("slug");
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    if (jobs.isRunning(slug) || extendingSlugs.has(slug)) {
      return c.json({ error: "该小说已有正在运行的任务，请等待完成或暂停后再汇总" }, 409);
    }
    const parsed = IngestStateBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: "汇总参数校验失败", details: parsed.error.issues }, 400);
    }
    const existingChapters = await repo.listChapterNumbers();
    if (existingChapters.length === 0) {
      return c.json({ error: "当前书库没有已有章节可供提取汇总" }, 400);
    }
    const fromCh = parsed.data.fromChapter ?? existingChapters[0]!;
    const toCh = parsed.data.toChapter ?? existingChapters[existingChapters.length - 1]!;
    if (fromCh > toCh) {
      return c.json({ error: "起始章号不能大于结束章号" }, 400);
    }
    const targetCount = existingChapters.filter((n) => n >= fromCh && n <= toCh).length;
    if (targetCount === 0) {
      return c.json({ error: `第 ${fromCh}–${toCh} 章范围内没有可提取的正文` }, 400);
    }

    const config = await repo.readConfig();
    const snapshot = jobs.startJob(
      slug,
      "ingest",
      async ({ signal, forceSignal, emit }) => {
        const gateway = makeGateway(config);
        gateway.setAbortSignal?.(forceSignal);
        const orchestrator = new StoryOrchestrator(repo, gateway, emit);
        const res = await orchestrator.ingestExistingChapters({
          fromChapter: fromCh,
          toChapter: toCh,
          resetLedgerBeforeIngest: parsed.data.resetLedgerBeforeIngest,
          signal,
          onEvent: emit,
        });
        return {
          stoppedEarly: res.stoppedEarly,
          message: `已汇总 ${res.processedChapters} 章（第 ${res.fromChapter}–${res.toChapter} 章）：沉淀 ${res.totalFactions} 势力、${res.totalCharacters} 人物、${res.totalItems} 活跃物品、${res.totalCanonicalFacts} 硬事实、${res.totalOpenForeshadowing} 未收伏笔`,
        };
      },
      targetCount,
    );
    return c.json({ job: snapshot }, 202);
  });

  // 12. Gracefully stop running job after current chapter (or force-abort stuck LLM call on second click / ?force=1)
  app.post("/api/novels/:slug/stop", (c) => {
    const slug = c.req.param("slug");
    const snap = jobs.getSnapshot(slug);
    const force = c.req.query("force") === "1" || Boolean(snap?.stopRequested);
    const ok = jobs.requestStop(slug, force);
    if (!ok) {
      return c.json({ ok: false, message: "当前没有运行中的任务" }, 404);
    }
    return c.json({
      ok: true,
      forced: force,
      message: force
        ? "已发送强制中断信号，正在立即取消当前模型请求并保留已完成阶段。"
        : "已发送安全停止信号，将在当前章节原子提交后停止（再次点击可立即中断模型请求）。",
    });
  });

  // 13. SSE live stream for novel job events (with replay on reconnect, sequential queue & leak-free cleanup)
  app.get("/api/novels/:slug/stream", (c) => {
    const slug = validateSlug(c.req.param("slug"));
    return streamSSE(c, async (stream) => {
      let closed = false;
      let replayFlushed = false;
      const pendingDuringReplay: BufferedEvent[] = [];
      let writeQueue: BufferedEvent[] = [];
      let draining = false;
      let unsubscribeFn: (() => void) | null = null;

      const markClosed = () => {
        if (closed) return;
        closed = true;
        writeQueue = [];
        unsubscribeFn?.();
        unsubscribeFn = null;
      };

      const writeFrame = async (item: BufferedEvent) => {
        if (closed) return;
        try {
          await stream.writeSSE({
            id: String(item.seq),
            event: "engine",
            data: JSON.stringify(item),
          });
        } catch {
          markClosed();
        }
      };

      const drainQueue = async () => {
        if (draining || closed) return;
        draining = true;
        try {
          while (!closed && writeQueue.length > 0) {
            const next = writeQueue.shift()!;
            await writeFrame(next);
          }
        } finally {
          draining = false;
        }
      };

      const enqueueEvent = (item: BufferedEvent) => {
        if (closed) return;
        // Coalesce consecutive transient token deltas if a slow mobile client falls behind (> 64 queued frames)
        if (writeQueue.length > 64 && item.event.type === "text_stream_delta") {
          const last = writeQueue[writeQueue.length - 1];
          if (
            last &&
            last.event.type === "text_stream_delta" &&
            last.event.chapterNumber === item.event.chapterNumber &&
            last.event.stage === item.event.stage
          ) {
            writeQueue[writeQueue.length - 1] = {
              ...item,
              event: {
                ...item.event,
                delta: last.event.delta + item.event.delta,
              },
            };
            return;
          }
        }
        writeQueue.push(item);
        void drainQueue();
      };

      stream.onAbort(markClosed);

      try {
        const snapshot = jobs.getSnapshot(slug);
        await stream.writeSSE({
          event: "snapshot",
          data: JSON.stringify({ job: snapshot && snapshot.jobId !== "idle" ? snapshot : null }),
        });

        const sub = jobs.subscribe(slug, (item) => {
          if (closed) return;
          if (!replayFlushed) {
            pendingDuringReplay.push(item);
            return;
          }
          enqueueEvent(item);
        });
        unsubscribeFn = sub.unsubscribe;

        let lastReplayedSeq = 0;
        for (const item of sub.replay) {
          if (closed) break;
          lastReplayedSeq = Math.max(lastReplayedSeq, item.seq);
          await writeFrame(item);
        }
        replayFlushed = true;
        for (const queued of pendingDuringReplay.splice(0)) {
          if (closed) break;
          if (queued.seq > lastReplayedSeq) {
            await writeFrame(queued);
          }
        }
        void drainQueue();

        while (!closed) {
          await stream.sleep(15_000);
          if (!closed) {
            await stream.writeSSE({ event: "ping", data: String(Date.now()) });
          }
        }
      } catch {
        // Client disconnected or stream aborted
      } finally {
        markClosed();
      }
    });
  });

  // Chapters removed by a rollback, and which chapters can still be rolled back to
  app.get("/api/novels/:slug/deleted-chapters", async (c) => {
    const repo = ctx.getRepo(c.req.param("slug"));
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const [items, snapshotChapters] = await Promise.all([
      repo.listDeletedChapters(),
      repo.listSnapshotChapters(),
    ]);
    return c.json({ items, snapshotChapters });
  });

  app.post("/api/novels/:slug/deleted-chapters/:id/restore", async (c) => {
    const slug = c.req.param("slug");
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "任务运行期间不能恢复章节，请先停止任务" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      try {
        return c.json({ ok: true, restored: await repo.restoreDeletedChapters(c.req.param("id")) });
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    });
  });

  // 14. Rollback to chapter snapshot
  app.post("/api/novels/:slug/rollback", async (c) => {
    const slug = c.req.param("slug");
    if (ctx.isNovelBusy(slug)) {
      return c.json({ error: "任务运行或扩容期间禁止回滚，请先停止任务" }, 409);
    }
    const parsed = RollbackBodySchema.safeParse(await c.req.json());
    if (!parsed.success) {
      return c.json({ error: "无效回滚参数", details: parsed.error.issues }, 400);
    }
    return ctx.withNovelLock(slug, async () => {
      if (ctx.isNovelBusy(slug)) {
        return c.json({ error: "任务运行或扩容期间禁止回滚，请先停止任务" }, 409);
      }
      const repo = ctx.getRepo(slug);
      if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
      try {
        const last = (await repo.listChapterNumbers()).at(-1);
        const expected = parsed.data.expectedLastChapter;
        if (expected !== undefined && expected !== last) {
          return c.json({ error: "章节有变化，请刷新后再删" }, 409);
        }
        await repo.rollbackToChapter(parsed.data.targetChapter);
        return c.json({ ok: true, rolledBackTo: parsed.data.targetChapter });
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    });
  });

  // 15. Search novel history (FTS5 / fallback + exact match counts & rich excerpts)
  app.get("/api/novels/:slug/search", async (c) => {
    const slug = c.req.param("slug");
    const q = (c.req.query("q") ?? "").trim();
    const limit = Math.min(30, Math.max(1, Number.parseInt(c.req.query("limit") ?? "20", 10) || 20));
    if (!q) return c.json({ hits: [] });
    const repo = ctx.getRepo(slug);
    if (!(await repo.exists())) return c.json({ error: "小说不存在" }, 404);
    const keywords = q.split(/\s+/).filter(Boolean);
    const rawHits = await repo.searchHistory(keywords, 9999, limit);

    const enriched = await Promise.all(
      rawHits.map(async (hit) => {
        const body = (await repo.readChapterText(hit.chapterNumber)) ?? "";
        let matchCount = 0;
        let firstIdx = -1;
        for (const kw of keywords) {
          let pos = 0;
          while ((pos = body.indexOf(kw, pos)) !== -1) {
            if (firstIdx === -1) firstIdx = pos;
            matchCount += 1;
            pos += kw.length;
          }
        }
        const excerpt =
          firstIdx >= 0
            ? body.slice(Math.max(0, firstIdx - 36), firstIdx + 140).replace(/\s+/g, " ").trim()
            : hit.excerpt;
        return {
          ...hit,
          matchCount,
          excerpt,
        };
      }),
    );
    return c.json({ hits: enriched });
  });
}
