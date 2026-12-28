import { promises as fs } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import {
  ArcAuditReportSchema,
  BookOutlineSchema,
  CanonicalFactSchema,
  ChapterBeatsSchema,
  ChapterReviewLogSchema,
  ChapterSummarySchema,
  CharacterStateSchema,
  ChatCheckpointSchema,
  ChatSessionSchema,
  ContextPinConfigSchema,
  DirectorNoteSchema,
  ForeshadowingItemSchema,
  NovelConfigSchema,
  RunStateSchema,
  SagaSummarySchema,
  StyleReferenceProfileSchema,
  TimelineStateSchema,
  VoiceCastConfigSchema,
  VolumeOutlineSchema,
  VolumeSummarySchema,
  WorldLedgerSchema,
  type ArcAuditReport,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterReviewLog,
  type ChapterSummary,
  type CharacterState,
  type ChatCheckpoint,
  type ChatSession,
  type ChatSessionSummary,
  type ContextPinConfig,
  type DirectorNote,
  type ForeshadowingItem,
  type NovelConfig,
  type RunState,
  type SagaSummary,
  type StyleReferenceProfile,
  type TimelineState,
  type VoiceCastConfig,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import { z } from "zod";
import { createDefaultContextPinConfig } from "../core/context-composer.js";
import { createEmptyStyleReferenceProfile } from "../core/style-reference.js";
import { createEmptyWorldLedger } from "../core/world-ledger.js";
import {
  backupChapters,
  listDeletedChapters,
  pruneDeletedChapters,
  removeDeletedChapters,
  restoreChapterFiles,
  type DeletedChapters,
} from "./deleted-chapters.js";
import { buildEpubBufferAsync, type EpubImageAsset } from "../export/epub.js";
import { buildDocxBufferAsync, buildWebNovelSubmissionText } from "../export/docx.js";

export interface MediaAssetEntry {
  file: string;
  mediaType: string;
  prompt?: string;
  caption?: string;
  model?: string;
  createdAt: string;
}

export interface NovelMediaManifest {
  cover?: MediaAssetEntry;
  chapterImages: Record<string, MediaAssetEntry>;
}

export interface ChapterDiffRecord {
  chapterNumber: number;
  beforeBody: string;
  afterBody: string;
  source: "line_editor" | "director_polish" | "director_rewrite" | "manual_edit" | "ai_chat";
  beforeScore?: number;
  afterScore?: number;
  note?: string;
  recordedAt: string;
}

export interface HistorySearchHit {
  chapterNumber: number;
  title: string;
  excerpt: string;
  score: number;
}

export interface ChapterTempWorkspace {
  beats?: ChapterBeats;
  draft?: string;
  polished?: string;
  rewriteAttempt?: number;
}

export interface SnapshotState {
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  timeline: TimelineState;
  chapterSummaries: ChapterSummary[];
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  worldLedger?: WorldLedger;
}

export interface NovelRepository {
  readonly rootDir: string;
  exists(): Promise<boolean>;
  initStructure(): Promise<void>;

  readConfig(): Promise<NovelConfig>;
  writeConfig(config: NovelConfig): Promise<void>;

  readWorldBible(): Promise<string>;
  writeWorldBible(markdown: string): Promise<void>;

  readStyleGuide(): Promise<string>;
  writeStyleGuide(markdown: string): Promise<void>;

  readStyleReference(): Promise<StyleReferenceProfile>;
  writeStyleReference(profile: StyleReferenceProfile): Promise<void>;

  readVoiceCast(): Promise<VoiceCastConfig>;
  writeVoiceCast(cast: VoiceCastConfig): Promise<void>;

  readBookOutline(): Promise<BookOutline>;
  writeBookOutline(outline: BookOutline): Promise<void>;

  readVolumeOutline(volumeNumber: number): Promise<VolumeOutline | null>;
  writeVolumeOutline(outline: VolumeOutline): Promise<void>;

  readChapterBeats(chapterNumber: number): Promise<ChapterBeats | null>;
  writeChapterBeats(beats: ChapterBeats): Promise<void>;

  readCharacters(): Promise<CharacterState[]>;
  writeCharacters(characters: CharacterState[]): Promise<void>;

  readForeshadowing(): Promise<ForeshadowingItem[]>;
  writeForeshadowing(items: ForeshadowingItem[]): Promise<void>;

  readCanonicalFacts(): Promise<CanonicalFact[]>;
  writeCanonicalFacts(facts: CanonicalFact[]): Promise<void>;

  readDirectorNotes(): Promise<DirectorNote[]>;
  writeDirectorNotes(notes: DirectorNote[]): Promise<void>;

  readTimeline(): Promise<TimelineState>;
  writeTimeline(timeline: TimelineState): Promise<void>;

  readRunState(): Promise<RunState>;
  writeRunState(state: RunState): Promise<void>;

  readChapterSummaries(): Promise<ChapterSummary[]>;
  appendChapterSummary(summary: ChapterSummary): Promise<void>;
  writeChapterSummaries(summaries: ChapterSummary[]): Promise<void>;

  readVolumeSummaries(): Promise<VolumeSummary[]>;
  writeVolumeSummaries(summaries: VolumeSummary[]): Promise<void>;

  readSagaSummaries(): Promise<SagaSummary[]>;
  writeSagaSummaries(sagas: SagaSummary[]): Promise<void>;

  readWorldLedger(): Promise<WorldLedger>;
  writeWorldLedger(ledger: WorldLedger): Promise<void>;

  readContextPinConfig(): Promise<ContextPinConfig>;
  writeContextPinConfig(config: ContextPinConfig): Promise<void>;

  readChapterText(chapterNumber: number): Promise<string | null>;
  writeChapterText(chapterNumber: number, title: string, body: string): Promise<void>;
  listChapterNumbers(): Promise<number[]>;

  writeReviewLog(log: ChapterReviewLog): Promise<void>;
  readReviewLog(chapterNumber: number): Promise<ChapterReviewLog | null>;

  readChapterDiff(chapterNumber: number): Promise<ChapterDiffRecord | null>;
  writeChapterDiff(diff: ChapterDiffRecord): Promise<void>;

  readMediaManifest(): Promise<NovelMediaManifest>;
  writeMediaManifest(manifest: NovelMediaManifest): Promise<void>;
  readAssetFile(fileName: string): Promise<Buffer | null>;
  writeAssetFile(fileName: string, data: Buffer): Promise<void>;
  deleteAssetFile(fileName: string): Promise<void>;
  listVolumeNumbers(): Promise<number[]>;

  writeAuditReport(report: ArcAuditReport): Promise<void>;
  listAuditReports(): Promise<ArcAuditReport[]>;
  writeReasoningLog(label: string, content: string): Promise<void>;
  appendWarning(message: string): Promise<void>;
  readWarnings(): Promise<string[]>;

  // Temp staging for crash recovery
  readTempFile(chapterNumber: number, name: string): Promise<string | null>;
  writeTempFile(chapterNumber: number, name: string, content: string): Promise<void>;
  clearTempDir(chapterNumber: number): Promise<void>;

  // Snapshots & Rollback
  saveSnapshot(chapterNumber: number): Promise<void>;
  readSnapshotState(chapterNumber: number): Promise<SnapshotState | null>;
  listSnapshotChapters(): Promise<number[]>;
  pruneOldSnapshots(
    currentChapter: number,
    retentionChapters: number,
    chaptersPerVolume: number,
  ): Promise<number>;
  /** Removes every chapter after the target; what it removes is kept and can be restored */
  rollbackToChapter(targetChapter: number): Promise<void>;
  listDeletedChapters(): Promise<DeletedChapters[]>;
  restoreDeletedChapters(id: string): Promise<DeletedChapters>;

  // History Search (SQLite FTS5 incremental upsert + multi-signal hybrid recall)
  rebuildSearchIndex(): Promise<void>;
  upsertChapterSearchIndex(
    chapterNumber: number,
    title: string,
    summaryText: string,
    body: string,
  ): Promise<void>;
  searchHistory(keywords: string[], excludeAfterChapter: number, limit?: number): Promise<HistorySearchHit[]>;

  // IDE Chat sessions & checkpoints
  listChatSessions(): Promise<ChatSessionSummary[]>;
  readChatSession(sessionId: string): Promise<ChatSession | null>;
  writeChatSession(session: ChatSession): Promise<void>;
  deleteChatSession(sessionId: string): Promise<boolean>;
  saveChatCheckpoint(checkpoint: ChatCheckpoint): Promise<void>;
  readChatCheckpoint(checkpointId: string): Promise<ChatCheckpoint | null>;
  listChatCheckpoints(sessionId: string): Promise<ChatCheckpoint[]>;

  // Export manuscript
  exportManuscript(format: "txt" | "md" | "webnovel"): Promise<string>;
  exportEpub(): Promise<Buffer>;
  exportDocx(): Promise<Buffer>;

  // Release any cached OS handles (e.g. SQLite WAL search index)
  close?(): void;
}

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function atomicWrite(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
  );
  try {
    await fs.writeFile(tmpPath, content, "utf8");
    await fs.rename(tmpPath, targetPath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): Array<Record<string, unknown>>;
  };
  close(): void;
}

async function openNodeSqlite(dbPath: string): Promise<SqliteDatabaseLike | null> {
  try {
    const mod = (await import("node:sqlite")) as {
      DatabaseSync?: new (location: string) => SqliteDatabaseLike;
    };
    if (!mod.DatabaseSync) return null;
    const db = new mod.DatabaseSync(dbPath);
    try {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
    } catch {
      // ignore pragma warnings on exotic filesystems
    }
    return db;
  } catch {
    return null;
  }
}

const MAX_OPEN_SQLITE_REPOS = 16;
const SQLITE_IDLE_CLOSE_MS = 30_000;
const openSqliteReposLru = new Set<FileSystemNovelRepository>();

function isPathInsideOrEqual(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const normBase = process.platform === "win32" ? resolvedBase.toLowerCase() : resolvedBase;
  const normTarget = process.platform === "win32" ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = path.relative(normBase, normTarget);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Release cached SQLite WAL connections held by open `FileSystemNovelRepository` instances.
 * Essential on Windows NTFS before removing/overwriting novel directories or test temp folders.
 */
export function closeAllNovelRepositories(dirPrefix?: string): number {
  let closed = 0;
  for (const repo of Array.from(openSqliteReposLru)) {
    if (!dirPrefix || isPathInsideOrEqual(repo.rootDir, dirPrefix)) {
      repo.close();
      closed += 1;
    }
  }
  return closed;
}

export class FileSystemNovelRepository implements NovelRepository {
  private sqliteDb: SqliteDatabaseLike | null = null;
  private sqliteDbPath: string | null = null;
  private sqliteIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private summariesCache: { mtimeMs: number; size: number; items: ChapterSummary[] } | null = null;

  constructor(public readonly rootDir: string) {}

  private clearSqliteIdleTimer(): void {
    if (this.sqliteIdleTimer) {
      clearTimeout(this.sqliteIdleTimer);
      this.sqliteIdleTimer = null;
    }
  }

  private touchSqliteIdleTimer(): void {
    this.clearSqliteIdleTimer();
    const timer = setTimeout(() => {
      this.close();
    }, SQLITE_IDLE_CLOSE_MS);
    timer.unref?.();
    this.sqliteIdleTimer = timer;
  }

  close(): void {
    this.clearSqliteIdleTimer();
    openSqliteReposLru.delete(this);
    if (this.sqliteDb) {
      try {
        this.sqliteDb.close();
      } catch {
        // ignore close errors
      }
      this.sqliteDb = null;
      this.sqliteDbPath = null;
    }
  }

  private async getOrOpenSqliteDb(dbPath: string): Promise<SqliteDatabaseLike | null> {
    if (this.sqliteDb && this.sqliteDbPath === dbPath) {
      if (await fileExists(dbPath)) {
        openSqliteReposLru.delete(this);
        openSqliteReposLru.add(this);
        this.touchSqliteIdleTimer();
        return this.sqliteDb;
      }
      this.close();
    } else if (this.sqliteDb) {
      this.close();
    }

    const db = await openNodeSqlite(dbPath);
    if (!db) return null;

    if (openSqliteReposLru.size >= MAX_OPEN_SQLITE_REPOS) {
      const oldest = openSqliteReposLru.values().next().value;
      oldest?.close();
    }
    this.sqliteDb = db;
    this.sqliteDbPath = dbPath;
    openSqliteReposLru.add(this);
    this.touchSqliteIdleTimer();
    return db;
  }

  private p(...parts: string[]): string {
    return path.join(this.rootDir, ...parts);
  }

  async exists(): Promise<boolean> {
    return fileExists(this.p("novel.config.yaml"));
  }

  async initStructure(): Promise<void> {
    const dirs = [
      this.p("bible"),
      this.p("outlines", "chapters"),
      this.p("state", "snapshots"),
      this.p("state", "chats", "checkpoints"),
      this.p("summaries"),
      this.p("chapters"),
      this.p("logs", "reviews"),
      this.p("logs", "diffs"),
      this.p("logs", "audits"),
      this.p("logs", "reasoning"),
      this.p("assets"),
      this.p(".tmp"),
    ];
    await Promise.all(dirs.map((d) => fs.mkdir(d, { recursive: true })));
  }

  async readConfig(): Promise<NovelConfig> {
    const raw = await fs.readFile(this.p("novel.config.yaml"), "utf8");
    return NovelConfigSchema.parse(YAML.parse(raw));
  }

  async writeConfig(config: NovelConfig): Promise<void> {
    const validated = NovelConfigSchema.parse(config);
    await atomicWrite(this.p("novel.config.yaml"), YAML.stringify(validated));
  }

  async readWorldBible(): Promise<string> {
    return fs.readFile(this.p("bible", "world.md"), "utf8");
  }

  async writeWorldBible(markdown: string): Promise<void> {
    await atomicWrite(this.p("bible", "world.md"), markdown.trim() + "\n");
  }

  async readStyleGuide(): Promise<string> {
    return fs.readFile(this.p("bible", "style-guide.md"), "utf8");
  }

  async writeStyleGuide(markdown: string): Promise<void> {
    await atomicWrite(this.p("bible", "style-guide.md"), markdown.trim() + "\n");
  }

  async readStyleReference(): Promise<StyleReferenceProfile> {
    const filePath = this.p("bible", "style-reference.json");
    if (!(await fileExists(filePath))) return createEmptyStyleReferenceProfile();
    try {
      const data = JSON.parse(await fs.readFile(filePath, "utf8")) as unknown;
      const parsed = StyleReferenceProfileSchema.safeParse(data);
      return parsed.success ? parsed.data : createEmptyStyleReferenceProfile();
    } catch {
      return createEmptyStyleReferenceProfile();
    }
  }

  async writeStyleReference(profile: StyleReferenceProfile): Promise<void> {
    const validated = StyleReferenceProfileSchema.parse(profile);
    await atomicWrite(
      this.p("bible", "style-reference.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readVoiceCast(): Promise<VoiceCastConfig> {
    const empty: VoiceCastConfig = {
      enabled: false,
      narratorVoice: "",
      characterVoices: {},
      updatedAt: new Date(0).toISOString(),
    };
    const filePath = this.p("state", "voice-cast.json");
    if (!(await fileExists(filePath))) return empty;
    try {
      const data = JSON.parse(await fs.readFile(filePath, "utf8")) as unknown;
      const parsed = VoiceCastConfigSchema.safeParse(data);
      return parsed.success ? parsed.data : empty;
    } catch {
      return empty;
    }
  }

  async writeVoiceCast(cast: VoiceCastConfig): Promise<void> {
    const validated = VoiceCastConfigSchema.parse(cast);
    await atomicWrite(
      this.p("state", "voice-cast.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readBookOutline(): Promise<BookOutline> {
    const raw = await fs.readFile(this.p("bible", "book-outline.json"), "utf8");
    return BookOutlineSchema.parse(JSON.parse(raw));
  }

  async writeBookOutline(outline: BookOutline): Promise<void> {
    const validated = BookOutlineSchema.parse(outline);
    await atomicWrite(this.p("bible", "book-outline.json"), JSON.stringify(validated, null, 2) + "\n");
  }

  async readVolumeOutline(volumeNumber: number): Promise<VolumeOutline | null> {
    const filePath = this.p("outlines", `vol-${pad2(volumeNumber)}.json`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    return VolumeOutlineSchema.parse(JSON.parse(raw));
  }

  async writeVolumeOutline(outline: VolumeOutline): Promise<void> {
    const validated = VolumeOutlineSchema.parse(outline);
    await atomicWrite(
      this.p("outlines", `vol-${pad2(outline.volumeNumber)}.json`),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readChapterBeats(chapterNumber: number): Promise<ChapterBeats | null> {
    const filePath = this.p("outlines", "chapters", `ch-${pad3(chapterNumber)}.json`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    return ChapterBeatsSchema.parse(JSON.parse(raw));
  }

  async writeChapterBeats(beats: ChapterBeats): Promise<void> {
    const validated = ChapterBeatsSchema.parse(beats);
    await atomicWrite(
      this.p("outlines", "chapters", `ch-${pad3(beats.chapterNumber)}.json`),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readCharacters(): Promise<CharacterState[]> {
    const filePath = this.p("state", "characters.json");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return z.array(CharacterStateSchema).parse(JSON.parse(raw));
  }

  async writeCharacters(characters: CharacterState[]): Promise<void> {
    const validated = z.array(CharacterStateSchema).parse(characters);
    await atomicWrite(this.p("state", "characters.json"), JSON.stringify(validated, null, 2) + "\n");
  }

  async readForeshadowing(): Promise<ForeshadowingItem[]> {
    const filePath = this.p("state", "foreshadowing.json");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return z.array(ForeshadowingItemSchema).parse(JSON.parse(raw));
  }

  async writeForeshadowing(items: ForeshadowingItem[]): Promise<void> {
    const validated = z.array(ForeshadowingItemSchema).parse(items);
    await atomicWrite(
      this.p("state", "foreshadowing.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readCanonicalFacts(): Promise<CanonicalFact[]> {
    const filePath = this.p("state", "canonical-facts.json");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return z.array(CanonicalFactSchema).parse(JSON.parse(raw));
  }

  async writeCanonicalFacts(facts: CanonicalFact[]): Promise<void> {
    const validated = z.array(CanonicalFactSchema).parse(facts);
    await atomicWrite(
      this.p("state", "canonical-facts.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readDirectorNotes(): Promise<DirectorNote[]> {
    const filePath = this.p("state", "director-notes.json");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return z.array(DirectorNoteSchema).parse(JSON.parse(raw));
  }

  async writeDirectorNotes(notes: DirectorNote[]): Promise<void> {
    const validated = z.array(DirectorNoteSchema).parse(notes);
    await atomicWrite(
      this.p("state", "director-notes.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readTimeline(): Promise<TimelineState> {
    const filePath = this.p("state", "timeline.json");
    if (!(await fileExists(filePath))) {
      return TimelineStateSchema.parse({});
    }
    const raw = await fs.readFile(filePath, "utf8");
    return TimelineStateSchema.parse(JSON.parse(raw));
  }

  async writeTimeline(timeline: TimelineState): Promise<void> {
    const validated = TimelineStateSchema.parse(timeline);
    await atomicWrite(this.p("state", "timeline.json"), JSON.stringify(validated, null, 2) + "\n");
  }

  async readRunState(): Promise<RunState> {
    const filePath = this.p("state", "run-state.json");
    if (!(await fileExists(filePath))) {
      return RunStateSchema.parse({ updatedAt: new Date().toISOString() });
    }
    const raw = await fs.readFile(filePath, "utf8");
    return RunStateSchema.parse(JSON.parse(raw));
  }

  async writeRunState(state: RunState): Promise<void> {
    const validated = RunStateSchema.parse({
      ...state,
      updatedAt: new Date().toISOString(),
    });
    await atomicWrite(this.p("state", "run-state.json"), JSON.stringify(validated, null, 2) + "\n");
  }

  async readChapterSummaries(): Promise<ChapterSummary[]> {
    const filePath = this.p("summaries", "chapters.jsonl");
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(filePath);
    } catch {
      this.summariesCache = null;
      return [];
    }
    if (
      this.summariesCache &&
      this.summariesCache.mtimeMs === stat.mtimeMs &&
      this.summariesCache.size === stat.size
    ) {
      return this.summariesCache.items.map((item) => ({
        ...item,
        keyEvents: [...item.keyEvents],
        unresolvedThreads: [...item.unresolvedThreads],
      }));
    }
    const raw = await fs.readFile(filePath, "utf8");
    const lines = raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed = lines.map((line) => ChapterSummarySchema.parse(JSON.parse(line)));
    this.summariesCache = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      items: parsed,
    };
    return parsed.map((item) => ({
      ...item,
      keyEvents: [...item.keyEvents],
      unresolvedThreads: [...item.unresolvedThreads],
    }));
  }

  async appendChapterSummary(summary: ChapterSummary): Promise<void> {
    const existing = await this.readChapterSummaries();
    const filtered = existing.filter((s) => s.chapterNumber !== summary.chapterNumber);
    filtered.push(ChapterSummarySchema.parse(summary));
    filtered.sort((a, b) => a.chapterNumber - b.chapterNumber);
    await this.writeChapterSummaries(filtered);
  }

  async writeChapterSummaries(summaries: ChapterSummary[]): Promise<void> {
    const validated = summaries
      .map((s) => ChapterSummarySchema.parse(s))
      .sort((a, b) => a.chapterNumber - b.chapterNumber);
    const content = validated.map((s) => JSON.stringify(s)).join("\n") + (validated.length ? "\n" : "");
    const filePath = this.p("summaries", "chapters.jsonl");
    await atomicWrite(filePath, content);
    try {
      const stat = await fs.stat(filePath);
      this.summariesCache = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        items: validated,
      };
    } catch {
      this.summariesCache = null;
    }
  }

  async readVolumeSummaries(): Promise<VolumeSummary[]> {
    const filePath = this.p("summaries", "volumes.json");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return z.array(VolumeSummarySchema).parse(JSON.parse(raw));
  }

  async writeVolumeSummaries(summaries: VolumeSummary[]): Promise<void> {
    const validated = z.array(VolumeSummarySchema).parse(summaries);
    await atomicWrite(
      this.p("summaries", "volumes.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readSagaSummaries(): Promise<SagaSummary[]> {
    const filePath = this.p("summaries", "sagas.json");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return z.array(SagaSummarySchema).parse(JSON.parse(raw));
  }

  async writeSagaSummaries(sagas: SagaSummary[]): Promise<void> {
    const validated = z
      .array(SagaSummarySchema)
      .parse(sagas)
      .sort((a, b) => a.sagaNumber - b.sagaNumber);
    await atomicWrite(
      this.p("summaries", "sagas.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readWorldLedger(): Promise<WorldLedger> {
    const filePath = this.p("state", "world-ledger.json");
    if (!(await fileExists(filePath))) return createEmptyWorldLedger();
    const raw = await fs.readFile(filePath, "utf8");
    return WorldLedgerSchema.parse(JSON.parse(raw));
  }

  async writeWorldLedger(ledger: WorldLedger): Promise<void> {
    const validated = WorldLedgerSchema.parse(ledger);
    await atomicWrite(
      this.p("state", "world-ledger.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readContextPinConfig(): Promise<ContextPinConfig> {
    const filePath = this.p("state", "context-pin.json");
    if (!(await fileExists(filePath))) return createDefaultContextPinConfig();
    const raw = await fs.readFile(filePath, "utf8");
    return ContextPinConfigSchema.parse(JSON.parse(raw));
  }

  async writeContextPinConfig(config: ContextPinConfig): Promise<void> {
    const validated = ContextPinConfigSchema.parse({
      ...config,
      updatedAt: new Date().toISOString(),
    });
    await atomicWrite(
      this.p("state", "context-pin.json"),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readChapterText(chapterNumber: number): Promise<string | null> {
    const filePath = this.p("chapters", `ch-${pad3(chapterNumber)}.md`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    // Strip leading "# 第X章 ..." heading when returning pure body text
    const lines = raw.split("\n");
    if (lines[0]?.startsWith("# ")) {
      return lines.slice(1).join("\n").trim();
    }
    return raw.trim();
  }

  private async readChapterHeadingTitle(chapterNumber: number): Promise<string | null> {
    const filePath = this.p("chapters", `ch-${pad3(chapterNumber)}.md`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    const firstLine = raw.split("\n")[0]?.trim() ?? "";
    if (!firstLine.startsWith("# ")) return null;
    const stripped = firstLine.slice(2).trim();
    const withoutPrefix = stripped.replace(/^第\s*\d+\s*章[\s：:.-]*/u, "").trim();
    return withoutPrefix || stripped || null;
  }

  async writeChapterText(chapterNumber: number, title: string, body: string): Promise<void> {
    const heading = `# 第${chapterNumber}章 ${title}`;
    const full = `${heading}\n\n${body.trim()}\n`;
    await atomicWrite(this.p("chapters", `ch-${pad3(chapterNumber)}.md`), full);
  }

  async listChapterNumbers(): Promise<number[]> {
    const dir = this.p("chapters");
    if (!(await fileExists(dir))) return [];
    const entries = await fs.readdir(dir);
    const nums: number[] = [];
    for (const entry of entries) {
      const m = entry.match(/^ch-(\d+)\.md$/);
      if (m?.[1]) nums.push(Number.parseInt(m[1], 10));
    }
    return nums.sort((a, b) => a - b);
  }

  async listVolumeNumbers(): Promise<number[]> {
    const dir = this.p("outlines");
    if (!(await fileExists(dir))) return [];
    const entries = await fs.readdir(dir);
    const nums: number[] = [];
    for (const entry of entries) {
      const m = entry.match(/^vol-(\d+)\.json$/);
      if (m?.[1]) nums.push(Number.parseInt(m[1], 10));
    }
    return nums.sort((a, b) => a - b);
  }

  async writeReviewLog(log: ChapterReviewLog): Promise<void> {
    const validated = ChapterReviewLogSchema.parse(log);
    await atomicWrite(
      this.p("logs", "reviews", `ch-${pad3(log.chapterNumber)}.json`),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async readReviewLog(chapterNumber: number): Promise<ChapterReviewLog | null> {
    const filePath = this.p("logs", "reviews", `ch-${pad3(chapterNumber)}.json`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    return ChapterReviewLogSchema.parse(JSON.parse(raw));
  }

  async writeAuditReport(report: ArcAuditReport): Promise<void> {
    const validated = ArcAuditReportSchema.parse(report);
    await atomicWrite(
      this.p("logs", "audits", `audit-ch-${pad3(report.auditedAtChapter)}.json`),
      JSON.stringify(validated, null, 2) + "\n",
    );
  }

  async listAuditReports(): Promise<ArcAuditReport[]> {
    const dir = this.p("logs", "audits");
    if (!(await fileExists(dir))) return [];
    const entries = (await fs.readdir(dir))
      .filter((f) => /^audit-ch-\d+\.json$/.test(f))
      .sort((a, b) => {
        const na = Number.parseInt(a.match(/\d+/)?.[0] ?? "0", 10);
        const nb = Number.parseInt(b.match(/\d+/)?.[0] ?? "0", 10);
        return na - nb;
      });
    const reports: ArcAuditReport[] = [];
    for (const file of entries) {
      const raw = await fs.readFile(path.join(dir, file), "utf8");
      reports.push(ArcAuditReportSchema.parse(JSON.parse(raw)));
    }
    return reports;
  }

  async writeReasoningLog(label: string, content: string): Promise<void> {
    const safeLabel = label.replace(/[^a-zA-Z0-9._-]/g, "_");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await atomicWrite(this.p("logs", "reasoning", `${stamp}-${safeLabel}.txt`), content + "\n");
  }

  async readChapterDiff(chapterNumber: number): Promise<ChapterDiffRecord | null> {
    const filePath = this.p("logs", "diffs", `ch-${pad3(chapterNumber)}.json`);
    if (!(await fileExists(filePath))) return null;
    try {
      return JSON.parse(await fs.readFile(filePath, "utf8")) as ChapterDiffRecord;
    } catch {
      return null;
    }
  }

  async writeChapterDiff(diff: ChapterDiffRecord): Promise<void> {
    await atomicWrite(
      this.p("logs", "diffs", `ch-${pad3(diff.chapterNumber)}.json`),
      `${JSON.stringify(diff, null, 2)}\n`,
    );
  }

  async readMediaManifest(): Promise<NovelMediaManifest> {
    const filePath = this.p("assets", "media-manifest.json");
    if (!(await fileExists(filePath))) {
      return { chapterImages: {} };
    }
    try {
      const raw = JSON.parse(await fs.readFile(filePath, "utf8")) as Partial<NovelMediaManifest>;
      return {
        cover: raw.cover,
        chapterImages: raw.chapterImages ?? {},
      };
    } catch {
      return { chapterImages: {} };
    }
  }

  async writeMediaManifest(manifest: NovelMediaManifest): Promise<void> {
    await atomicWrite(
      this.p("assets", "media-manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  }

  private sanitizeAssetName(fileName: string): string {
    const trimmed = fileName.trim();
    const safeName = path.basename(trimmed);
    if (
      !safeName ||
      safeName !== trimmed ||
      safeName === "." ||
      safeName === ".." ||
      safeName.startsWith(".") ||
      safeName.toLowerCase() === "media-manifest.json"
    ) {
      throw new Error(`Invalid asset filename: "${fileName}"`);
    }
    return safeName;
  }

  async readAssetFile(fileName: string): Promise<Buffer | null> {
    let safeName: string;
    try {
      safeName = this.sanitizeAssetName(fileName);
    } catch {
      return null;
    }
    const filePath = this.p("assets", safeName);
    if (!(await fileExists(filePath))) return null;
    return fs.readFile(filePath);
  }

  async writeAssetFile(fileName: string, data: Buffer): Promise<void> {
    const safeName = this.sanitizeAssetName(fileName);
    const dir = this.p("assets");
    await fs.mkdir(dir, { recursive: true });
    const targetPath = path.join(dir, safeName);
    const tmpPath = path.join(dir, `.${safeName}.${process.pid}.${Date.now()}.tmp`);
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, targetPath);
  }

  async deleteAssetFile(fileName: string): Promise<void> {
    let safeName: string;
    try {
      safeName = this.sanitizeAssetName(fileName);
    } catch {
      return;
    }
    await fs.rm(this.p("assets", safeName), { force: true });
  }

  async appendWarning(message: string): Promise<void> {
    const line = `[${new Date().toISOString()}] ${message}\n`;
    const filePath = this.p("logs", "warnings.log");
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.appendFile(filePath, line, "utf8");
  }

  async readWarnings(): Promise<string[]> {
    const filePath = this.p("logs", "warnings.log");
    if (!(await fileExists(filePath))) return [];
    const raw = await fs.readFile(filePath, "utf8");
    return raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  }

  async readTempFile(chapterNumber: number, name: string): Promise<string | null> {
    const filePath = this.p(".tmp", `ch-${pad3(chapterNumber)}`, name);
    if (!(await fileExists(filePath))) return null;
    return fs.readFile(filePath, "utf8");
  }

  async writeTempFile(chapterNumber: number, name: string, content: string): Promise<void> {
    await atomicWrite(this.p(".tmp", `ch-${pad3(chapterNumber)}`, name), content);
  }

  async clearTempDir(chapterNumber: number): Promise<void> {
    const dir = this.p(".tmp", `ch-${pad3(chapterNumber)}`);
    if (await fileExists(dir)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  async saveSnapshot(chapterNumber: number): Promise<void> {
    const snapDir = this.p("state", "snapshots", `ch-${pad3(chapterNumber)}`);
    await fs.mkdir(snapDir, { recursive: true });
    const cfg = await this.readConfig().catch(() => null);
    const chaptersPerVolume = Math.max(1, cfg?.chaptersPerVolume ?? 15);
    const activeVol =
      chapterNumber <= 0 ? 1 : Math.ceil(chapterNumber / chaptersPerVolume);
    const activeVolFile = `vol-${pad2(activeVol)}.json`;

    const filesToCopy: Array<[string, string]> = [
      [this.p("bible", "book-outline.json"), path.join(snapDir, "book-outline.json")],
      [this.p("outlines", activeVolFile), path.join(snapDir, activeVolFile)],
      [this.p("state", "characters.json"), path.join(snapDir, "characters.json")],
      [this.p("state", "foreshadowing.json"), path.join(snapDir, "foreshadowing.json")],
      [this.p("state", "canonical-facts.json"), path.join(snapDir, "canonical-facts.json")],
      [this.p("state", "timeline.json"), path.join(snapDir, "timeline.json")],
      [this.p("state", "world-ledger.json"), path.join(snapDir, "world-ledger.json")],
      [this.p("summaries", "chapters.jsonl"), path.join(snapDir, "chapters.jsonl")],
      [this.p("summaries", "volumes.json"), path.join(snapDir, "volumes.json")],
      [this.p("summaries", "sagas.json"), path.join(snapDir, "sagas.json")],
    ];
    for (const [src, dest] of filesToCopy) {
      if (await fileExists(src)) {
        const content = await fs.readFile(src, "utf8");
        await atomicWrite(dest, content);
      }
    }
  }

  async listSnapshotChapters(): Promise<number[]> {
    const dir = this.p("state", "snapshots");
    if (!(await fileExists(dir))) return [];
    const entries = await fs.readdir(dir);
    const nums: number[] = [];
    for (const entry of entries) {
      const m = entry.match(/^ch-(\d+)$/);
      if (m?.[1]) nums.push(Number.parseInt(m[1], 10));
    }
    return nums.sort((a, b) => a - b);
  }

  async pruneOldSnapshots(
    currentChapter: number,
    retentionChapters: number,
    chaptersPerVolume: number,
  ): Promise<number> {
    const keepWindow = Math.max(5, retentionChapters);
    const volSize = Math.max(1, chaptersPerVolume);
    const snaps = await this.listSnapshotChapters();
    let pruned = 0;
    for (const ch of snaps) {
      if (ch === 0) continue; // always keep baseline
      if (ch > currentChapter - keepWindow) continue; // keep recent per-chapter window
      if (ch % volSize === 0) continue; // keep volume-boundary milestone snapshots
      await fs.rm(this.p("state", "snapshots", `ch-${pad3(ch)}`), {
        recursive: true,
        force: true,
      });
      pruned += 1;
    }
    return pruned;
  }

  async readSnapshotState(chapterNumber: number): Promise<SnapshotState | null> {
    if (chapterNumber < 0) return null;
    const snapDir = this.p("state", "snapshots", `ch-${pad3(chapterNumber)}`);
    if (!(await fileExists(snapDir))) return null;

    const readJson = async <T>(name: string, schema: z.ZodType<T>, fallback: T): Promise<T> => {
      const fp = path.join(snapDir, name);
      if (!(await fileExists(fp))) return fallback;
      const raw = await fs.readFile(fp, "utf8");
      return schema.parse(JSON.parse(raw));
    };

    const characters = await readJson("characters.json", z.array(CharacterStateSchema), []);
    const foreshadowing = await readJson("foreshadowing.json", z.array(ForeshadowingItemSchema), []);
    const canonicalFacts = await readJson("canonical-facts.json", z.array(CanonicalFactSchema), []);
    const timeline = await readJson(
      "timeline.json",
      TimelineStateSchema,
      TimelineStateSchema.parse({}),
    );
    const volumeSummaries = await readJson("volumes.json", z.array(VolumeSummarySchema), []);
    const sagaSummaries = await readJson("sagas.json", z.array(SagaSummarySchema), []);
    const worldLedger = await readJson(
      "world-ledger.json",
      WorldLedgerSchema,
      createEmptyWorldLedger(),
    );

    let chapterSummaries: ChapterSummary[] = [];
    const sumPath = path.join(snapDir, "chapters.jsonl");
    if (await fileExists(sumPath)) {
      const raw = await fs.readFile(sumPath, "utf8");
      chapterSummaries = raw
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => ChapterSummarySchema.parse(JSON.parse(line)));
    }

    return {
      characters,
      foreshadowing,
      canonicalFacts,
      timeline,
      chapterSummaries,
      volumeSummaries,
      sagaSummaries,
      worldLedger,
    };
  }

  async rollbackToChapter(targetChapter: number): Promise<void> {
    if (targetChapter < 0) {
      throw new Error("targetChapter must be >= 0");
    }
    const snapDir = this.p("state", "snapshots", `ch-${pad3(targetChapter)}`);
    if (!(await fileExists(snapDir))) {
      const available = await this.listSnapshotChapters();
      const nearestHint =
        available.length > 0
          ? ` Available snapshot chapters: [${available.slice(-12).join(", ")}].`
          : "";
      throw new Error(
        `Snapshot for chapter ${targetChapter} not found at ${snapDir}. Cannot rollback safely.${nearestHint}`,
      );
    }

    const doomed = (await this.listChapterNumbers()).filter((n) => n > targetChapter);
    if (doomed.length > 0) {
      const titles = new Map((await this.readChapterSummaries()).map((s) => [s.chapterNumber, s.title]));
      const images = Object.entries((await this.readMediaManifest()).chapterImages).filter(
        ([chapter]) => Number(chapter) > targetChapter,
      );
      await backupChapters(
        this.rootDir,
        {
          fromChapter: doomed[0]!,
          toChapter: doomed.at(-1)!,
          titles: doomed.map((n) => titles.get(n) ?? `第${n}章`),
        },
        Object.fromEntries(images),
      );
      await pruneDeletedChapters(this.rootDir);
    }

    const restoreMap: Array<[string, string]> = [
      [path.join(snapDir, "book-outline.json"), this.p("bible", "book-outline.json")],
      [path.join(snapDir, "characters.json"), this.p("state", "characters.json")],
      [path.join(snapDir, "foreshadowing.json"), this.p("state", "foreshadowing.json")],
      [path.join(snapDir, "canonical-facts.json"), this.p("state", "canonical-facts.json")],
      [path.join(snapDir, "timeline.json"), this.p("state", "timeline.json")],
      [path.join(snapDir, "world-ledger.json"), this.p("state", "world-ledger.json")],
      [path.join(snapDir, "chapters.jsonl"), this.p("summaries", "chapters.jsonl")],
      [path.join(snapDir, "volumes.json"), this.p("summaries", "volumes.json")],
      [path.join(snapDir, "sagas.json"), this.p("summaries", "sagas.json")],
    ];
    for (const [src, dest] of restoreMap) {
      if (await fileExists(src)) {
        const content = await fs.readFile(src, "utf8");
        await atomicWrite(dest, content);
      } else if (
        (src.endsWith("canonical-facts.json") || src.endsWith("sagas.json")) &&
        (await fileExists(dest))
      ) {
        await atomicWrite(dest, "[]\n");
      } else if (src.endsWith("world-ledger.json") && (await fileExists(dest))) {
        await atomicWrite(dest, JSON.stringify(createEmptyWorldLedger(), null, 2) + "\n");
      }
    }

    // Restore snapshotted active volume outline(s) if present in snapDir
    const snapEntries = await fs.readdir(snapDir);
    for (const entry of snapEntries) {
      if (/^vol-\d+\.json$/.test(entry)) {
        const content = await fs.readFile(path.join(snapDir, entry), "utf8");
        await atomicWrite(this.p("outlines", entry), content);
      }
    }

    // Defensively ensure summaries/chapters.jsonl and summaries/volumes.json never retain entries past targetChapter
    const cfg = await this.readConfig().catch(() => null);
    const chaptersPerVolume = Math.max(1, cfg?.chaptersPerVolume ?? 15);
    const maxKeepVolume =
      targetChapter <= 0 ? 1 : Math.ceil(targetChapter / chaptersPerVolume);
    const maxCompletedVolume =
      targetChapter <= 0 ? 0 : Math.floor(targetChapter / chaptersPerVolume);

    this.summariesCache = null;
    const restoredSummaries = await this.readChapterSummaries();
    await this.writeChapterSummaries(
      restoredSummaries.filter((s) => s.chapterNumber <= targetChapter),
    );
    const restoredVolSummaries = await this.readVolumeSummaries();
    if (restoredVolSummaries.some((v) => v.volumeNumber > maxCompletedVolume)) {
      await this.writeVolumeSummaries(
        restoredVolSummaries.filter((v) => v.volumeNumber <= maxCompletedVolume),
      );
    }

    // Helper to scan a directory and delete files/folders whose numeric index exceeds threshold
    const removeEntriesAfter = async (
      dirPath: string,
      pattern: RegExp,
      threshold: number,
      recursive = false,
    ): Promise<void> => {
      if (!(await fileExists(dirPath))) return;
      const entries = await fs.readdir(dirPath);
      for (const name of entries) {
        const m = name.match(pattern);
        if (!m?.[1]) continue;
        const num = Number.parseInt(m[1], 10);
        if (Number.isInteger(num) && num > threshold) {
          await fs.rm(path.join(dirPath, name), { recursive, force: true });
        }
      }
    };

    await Promise.all([
      removeEntriesAfter(this.p("chapters"), /^ch-(\d+)\.md$/, targetChapter),
      removeEntriesAfter(this.p("outlines", "chapters"), /^ch-(\d+)\.json$/, targetChapter),
      removeEntriesAfter(this.p("outlines"), /^vol-(\d+)\.json$/, maxKeepVolume),
      removeEntriesAfter(this.p("logs", "reviews"), /^ch-(\d+)\.json$/, targetChapter),
      removeEntriesAfter(this.p("logs", "diffs"), /^ch-(\d+)\.json$/, targetChapter),
      removeEntriesAfter(this.p("logs", "audits"), /^audit-ch-(\d+)\.json$/, targetChapter),
      removeEntriesAfter(this.p("state", "snapshots"), /^ch-(\d+)$/, targetChapter, true),
    ]);

    // Prune chapter illustrations > targetChapter from media-manifest.json
    const mediaPath = this.p("assets", "media-manifest.json");
    if (await fileExists(mediaPath)) {
      const manifest = await this.readMediaManifest();
      let mediaChanged = false;
      const coverFile = manifest.cover?.file;
      for (const [key, entry] of Object.entries(manifest.chapterImages)) {
        const chNum = Number.parseInt(key, 10);
        if (Number.isInteger(chNum) && chNum > targetChapter) {
          delete manifest.chapterImages[key];
          mediaChanged = true;
          if (entry.file && entry.file !== coverFile) {
            await this.deleteAssetFile(entry.file).catch(() => {});
          }
        }
      }
      if (mediaChanged) {
        await this.writeMediaManifest(manifest);
      }
    }

    // Clamp or clear reading-progress.json so it never points at rolled-back chapters
    const progressPath = this.p("state", "reading-progress.json");
    if (await fileExists(progressPath)) {
      if (targetChapter === 0) {
        await fs.rm(progressPath, { force: true });
      } else {
        try {
          const rawProg = JSON.parse(await fs.readFile(progressPath, "utf8")) as {
            chapterNumber?: number;
            chapterTitle?: string;
            scrollPercent?: number;
            paragraphIndex?: number;
            audioParagraphIndex?: number;
            maxChapterRead?: number;
            updatedAt?: string;
          };
          if (
            (rawProg.chapterNumber ?? 0) > targetChapter ||
            (rawProg.maxChapterRead ?? 0) > targetChapter
          ) {
            const clampedChapter = Math.min(rawProg.chapterNumber ?? targetChapter, targetChapter);
            const clampedProg = {
              chapterNumber: clampedChapter,
              scrollPercent:
                (rawProg.chapterNumber ?? 0) > targetChapter ? 0 : (rawProg.scrollPercent ?? 0),
              paragraphIndex:
                (rawProg.chapterNumber ?? 0) > targetChapter ? 0 : (rawProg.paragraphIndex ?? 0),
              maxChapterRead: Math.min(rawProg.maxChapterRead ?? targetChapter, targetChapter),
              updatedAt: new Date().toISOString(),
            };
            await atomicWrite(progressPath, `${JSON.stringify(clampedProg, null, 2)}\n`);
          }
        } catch {
          await fs.rm(progressPath, { force: true });
        }
      }
    }

    // Reactivate director notes that were consumed in chapters > targetChapter
    const notes = await this.readDirectorNotes();
    let notesChanged = false;
    const updatedNotes = notes.map((n) => {
      if (n.status === "consumed" && (n.consumedAtChapter ?? 0) > targetChapter) {
        notesChanged = true;
        const { consumedAtChapter: _dropped, ...rest } = n;
        return { ...rest, status: "active" as const };
      }
      return n;
    });
    if (notesChanged) {
      await this.writeDirectorNotes(updatedNotes);
    }

    // Clean any in-progress temp dirs
    await fs.rm(this.p(".tmp"), { recursive: true, force: true });
    await fs.mkdir(this.p(".tmp"), { recursive: true });

    const prevRunState = await this.readRunState();
    await this.writeRunState({
      currentChapter: targetChapter + 1,
      currentStage: "OUTLINE",
      completedChapters: targetChapter,
      rewriteAttempt: 0,
      usage: prevRunState.usage,
      updatedAt: new Date().toISOString(),
    });

    await this.rebuildSearchIndex();
  }

  listDeletedChapters(): Promise<DeletedChapters[]> {
    return listDeletedChapters(this.rootDir);
  }

  async restoreDeletedChapters(id: string): Promise<DeletedChapters> {
    const record = (await this.listDeletedChapters()).find((d) => d.id === id);
    if (!record) throw new Error("找不到这份备份");
    const last = (await this.listChapterNumbers()).at(-1) ?? 0;
    if (last !== record.fromChapter - 1) {
      throw new Error(
        last >= record.fromChapter
          ? `已经有新的第 ${record.fromChapter} 章了，先删掉它才能恢复`
          : `先恢复第 ${last + 1} 章，才能接着恢复第 ${record.fromChapter} 章`,
      );
    }
    const [{ usage }, notes] = await Promise.all([this.readRunState(), this.readDirectorNotes()]);
    const images = await restoreChapterFiles(this.rootDir, id);
    this.summariesCache = null;
    // What was spent, and any note written since, still counts.
    await this.writeRunState({ ...(await this.readRunState()), usage, updatedAt: new Date().toISOString() });
    const restoredNotes = await this.readDirectorNotes();
    const known = new Set(restoredNotes.map((n) => n.id));
    await this.writeDirectorNotes([...restoredNotes, ...notes.filter((n) => !known.has(n.id))]);
    if (Object.keys(images).length > 0) {
      const manifest = await this.readMediaManifest();
      await this.writeMediaManifest({
        ...manifest,
        chapterImages: { ...manifest.chapterImages, ...images },
      });
    }
    await this.rebuildSearchIndex();
    await removeDeletedChapters(this.rootDir, id);
    return record;
  }

  async rebuildSearchIndex(): Promise<void> {
    const dbPath = this.p("state", "index.sqlite");
    const [summaries, chapterNums] = await Promise.all([
      this.readChapterSummaries(),
      this.listChapterNumbers(),
    ]);
    const summaryMap = new Map(summaries.map((s) => [s.chapterNumber, s]));
    const rowsToInsert: Array<[number, string, string, string]> = [];
    for (const num of chapterNums) {
      const body = (await this.readChapterText(num)) ?? "";
      const sum = summaryMap.get(num);
      rowsToInsert.push([
        num,
        sum?.title ?? `第${num}章`,
        sum ? `${sum.summary}\n${sum.keyEvents.join("；")}` : "",
        body,
      ]);
    }

    const db = await this.getOrOpenSqliteDb(dbPath);
    if (!db) return;

    let inTx = false;
    try {
      db.exec("BEGIN IMMEDIATE;");
      inTx = true;
      db.exec(`
        DROP TABLE IF EXISTS chapter_fts;
        CREATE VIRTUAL TABLE chapter_fts USING fts5(
          chapter_number UNINDEXED,
          title,
          summary,
          body,
          tokenize = 'trigram'
        );
      `);

      const insertStmt = db.prepare(
        "INSERT INTO chapter_fts (chapter_number, title, summary, body) VALUES (?, ?, ?, ?)",
      );

      for (const row of rowsToInsert) {
        insertStmt.run(row[0], row[1], row[2], row[3]);
      }
      db.exec("COMMIT;");
      inTx = false;
    } catch {
      if (inTx) {
        try {
          db.exec("ROLLBACK;");
        } catch {
          // ignore rollback error
        }
      }
      this.close();
      // Fallback gracefully if trigram tokenizer or sqlite FTS5 is unavailable in current build
    }
  }

  async upsertChapterSearchIndex(
    chapterNumber: number,
    title: string,
    summaryText: string,
    body: string,
  ): Promise<void> {
    const dbPath = this.p("state", "index.sqlite");
    if (!(await fileExists(dbPath))) {
      await this.rebuildSearchIndex();
      return;
    }
    const db = await this.getOrOpenSqliteDb(dbPath);
    if (!db) return;
    let inTx = false;
    try {
      db.exec("BEGIN IMMEDIATE;");
      inTx = true;
      db.prepare("DELETE FROM chapter_fts WHERE CAST(chapter_number AS INTEGER) = ?").run(
        chapterNumber,
      );
      db.prepare(
        "INSERT INTO chapter_fts (chapter_number, title, summary, body) VALUES (?, ?, ?, ?)",
      ).run(chapterNumber, title, summaryText, body);
      db.exec("COMMIT;");
      inTx = false;
    } catch {
      if (inTx) {
        try {
          db.exec("ROLLBACK;");
        } catch {
          // ignore rollback error
        }
      }
      this.close();
      await this.rebuildSearchIndex();
    }
  }

  async searchHistory(
    keywords: string[],
    excludeAfterChapter: number,
    limit = 3,
  ): Promise<HistorySearchHit[]> {
    const minLen = keywords.length === 1 ? 1 : 2;
    const rawKeywords = keywords
      .map((k) => k.trim())
      .filter((k) => Array.from(k).length >= minLen)
      .slice(0, 16);
    if (rawKeywords.length === 0) return [];

    // Expand long multi-word / compound terms into clean sub-tokens for stronger CJK & Western name recall
    const expandedSet = new Set<string>();
    for (const kw of rawKeywords) {
      if (Array.from(kw).length <= 24) {
        expandedSet.add(kw);
      }
      for (const part of kw.split(/[·•・\-\s,，。！？、；：“”‘’（）()【】[\]]+/)) {
        const trimmed = part.trim();
        const cpLen = Array.from(trimmed).length;
        if (cpLen >= 2 && cpLen <= 12) {
          expandedSet.add(trimmed);
        }
      }
    }
    const cleanKeywords = Array.from(expandedSet).slice(0, 18);
    if (cleanKeywords.length === 0) return [];

    const trigramKeywords = cleanKeywords
      .filter((k) => Array.from(k).length >= 3)
      .slice(0, 12);
    const shortKeywords = cleanKeywords
      .filter((k) => Array.from(k).length < 3)
      .slice(0, 8);

    const candidateMap = new Map<number, HistorySearchHit>();
    let sqliteQueriedOk = false;

    // Signal 1: SQLite FTS5 hybrid recall (trigram MATCH for >=3 chars + bounded parameterized LIKE for 1-2 char CJK names/terms)
    const dbPath = this.p("state", "index.sqlite");
    if (await fileExists(dbPath)) {
      const db = await this.getOrOpenSqliteDb(dbPath);
      if (db) {
        try {
          if (trigramKeywords.length > 0) {
            const query = trigramKeywords
              .map((k) => `"${k.replace(/"/g, "")}"`)
              .join(" OR ");
            const rows = db
              .prepare(
                `SELECT chapter_number, title, snippet(chapter_fts, 3, '【', '】', '…', 24) as excerpt, bm25(chapter_fts) as rank
                 FROM chapter_fts
                 WHERE chapter_fts MATCH ? AND CAST(chapter_number AS INTEGER) <= ?
                 ORDER BY rank
                 LIMIT ?`,
              )
              .all(query, excludeAfterChapter, limit * 3);

            for (const row of rows) {
              const chNum = Number(row.chapter_number);
              const bm25Score = Math.max(0.5, Math.abs(Number(row.rank ?? 0)));
              candidateMap.set(chNum, {
                chapterNumber: chNum,
                title: String(row.title ?? ""),
                excerpt: String(row.excerpt ?? ""),
                score: bm25Score,
              });
            }
          }

          if (shortKeywords.length > 0) {
            const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
            const clauses: string[] = [];
            const titleSummaryBoostClauses: string[] = [];
            const whereParams: unknown[] = [excludeAfterChapter];
            const boostParams: unknown[] = [];
            for (const kw of shortKeywords) {
              const pat = `%${escapeLike(kw)}%`;
              clauses.push(
                "(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')",
              );
              whereParams.push(pat, pat, pat);
              titleSummaryBoostClauses.push(
                "(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\')",
              );
              boostParams.push(pat, pat);
            }
            const maxShortScanRows = Math.max(64, limit * 16);
            const shortRows = db
              .prepare(
                `SELECT chapter_number, title, summary, body
                 FROM chapter_fts
                 WHERE CAST(chapter_number AS INTEGER) <= ? AND (${clauses.join(" OR ")})
                 ORDER BY CASE WHEN (${titleSummaryBoostClauses.join(" OR ")}) THEN 0 ELSE 1 END,
                          CAST(chapter_number AS INTEGER) DESC
                 LIMIT ?`,
              )
              .all(...whereParams, ...boostParams, maxShortScanRows);

            for (const row of shortRows) {
              const chNum = Number(row.chapter_number);
              const title = String(row.title ?? "");
              const summary = String(row.summary ?? "");
              const body = String(row.body ?? "");
              const combined = `${body}\n${summary}\n${title}`;

              let hitScore = 0;
              let firstIdx = -1;
              let matchedKw = shortKeywords[0]!;
              for (const kw of shortKeywords) {
                let pos = 0;
                let occ = 0;
                while (occ < 8) {
                  const idx = combined.indexOf(kw, pos);
                  if (idx === -1) break;
                  if (firstIdx === -1) {
                    firstIdx = idx;
                    matchedKw = kw;
                  }
                  occ += 1;
                  pos = idx + kw.length;
                }
                if (occ > 0) {
                  hitScore += 2 + Math.min(3, occ * 0.5);
                }
              }
              if (hitScore > 0) {
                const existing = candidateMap.get(chNum);
                if (existing) {
                  existing.score += hitScore;
                } else {
                  const start = Math.max(0, firstIdx - 36);
                  const rawSlice = combined
                    .slice(start, start + 140)
                    .replace(/\s+/g, " ")
                    .trim();
                  const highlighted = rawSlice.replace(matchedKw, `【${matchedKw}】`);
                  candidateMap.set(chNum, {
                    chapterNumber: chNum,
                    title,
                    excerpt: `${start > 0 ? "…" : ""}${highlighted}…`,
                    score: hitScore,
                  });
                }
              }
            }
          }
          sqliteQueriedOk = true;
        } catch {
          sqliteQueriedOk = false;
          this.close();
        }
      }
    }

    // Signal 2: Multi-keyword co-occurrence over compact chapter summaries (fast even at 1000+ chapters!)
    const summaries = (await this.readChapterSummaries()).filter(
      (s) => s.chapterNumber <= excludeAfterChapter,
    );
    for (const s of summaries) {
      const summaryCorpus = `${s.title}\n${s.summary}\n${s.keyEvents.join(" ")}\n${s.unresolvedThreads.join(" ")}`;
      let distinctHits = 0;
      let summaryScore = 0;
      for (const kw of cleanKeywords) {
        if (summaryCorpus.includes(kw)) {
          distinctHits += 1;
          summaryScore += Array.from(kw).length >= 3 ? 3 : 1.5;
        }
      }
      if (distinctHits > 0) {
        const coOccurrenceBoost = distinctHits >= 2 ? distinctHits * 2.5 : 0;
        const existing = candidateMap.get(s.chapterNumber);
        if (existing) {
          existing.score += summaryScore + coOccurrenceBoost;
        } else {
          candidateMap.set(s.chapterNumber, {
            chapterNumber: s.chapterNumber,
            title: s.title,
            excerpt: `${s.summary.slice(0, 140)}${s.keyEvents.length > 0 ? `（关键：${s.keyEvents.slice(0, 2).join("；")}）` : ""}`,
            score: summaryScore + coOccurrenceBoost,
          });
        }
      }
    }

    if (candidateMap.size > 0 || sqliteQueriedOk) {
      return Array.from(candidateMap.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    }

    // Signal 3: Pure TS body fallback when SQLite FTS5 is unavailable and summaries didn't directly hit
    const hits: HistorySearchHit[] = [];
    for (const s of summaries) {
      const body = (await this.readChapterText(s.chapterNumber)) ?? "";
      const corpus = `${s.title}\n${s.summary}\n${s.keyEvents.join(" ")}\n${body}`;
      let score = 0;
      let firstMatchIdx = -1;
      for (const kw of cleanKeywords) {
        const idx = corpus.indexOf(kw);
        if (idx !== -1) {
          score += kw.length;
          if (firstMatchIdx === -1) firstMatchIdx = idx;
        }
      }
      if (score > 0) {
        const start = Math.max(0, firstMatchIdx - 40);
        const excerpt = corpus.slice(start, start + 180).replace(/\s+/g, " ").trim();
        hits.push({
          chapterNumber: s.chapterNumber,
          title: s.title,
          excerpt,
          score,
        });
      }
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  async exportManuscript(format: "txt" | "md" | "webnovel"): Promise<string> {
    const config = await this.readConfig();
    const summaries = await this.readChapterSummaries();
    const summaryMap = new Map(summaries.map((s) => [s.chapterNumber, s]));
    const chapterNums = await this.listChapterNumbers();

    if (format === "webnovel") {
      const bookOutline = await this.readBookOutline().catch(() => null);
      const volTitleMap = new Map(
        (bookOutline?.volumes ?? []).map((v) => [v.volumeNumber, v.title]),
      );
      const chapters = [];
      for (const num of chapterNums) {
        const body = (await this.readChapterText(num)) ?? "";
        const sum = summaryMap.get(num);
        const volumeNumber =
          sum?.volumeNumber ?? Math.floor((num - 1) / config.chaptersPerVolume) + 1;
        const resolvedTitle =
          sum?.title ?? (await this.readChapterHeadingTitle(num)) ?? `第${num}章`;
        chapters.push({
          chapterNumber: num,
          volumeNumber,
          volumeTitle: volTitleMap.get(volumeNumber),
          title: resolvedTitle,
          body,
        });
      }
      return buildWebNovelSubmissionText({
        title: config.title,
        genre: config.genre,
        premise: config.premise,
        chapters,
      });
    }

    const parts: string[] = [];
    if (format === "md") {
      parts.push(`# ${config.title}\n`);
    } else {
      parts.push(`《${config.title}》\n`);
    }

    for (const num of chapterNums) {
      const body = (await this.readChapterText(num)) ?? "";
      const title =
        summaryMap.get(num)?.title ?? (await this.readChapterHeadingTitle(num)) ?? `第${num}章`;
      if (format === "md") {
        parts.push(`\n## 第${num}章 ${title}\n\n${body}\n`);
      } else {
        parts.push(`\n第${num}章 ${title}\n\n${body}\n`);
      }
    }

    return parts.join("\n").trim() + "\n";
  }

  private assertSafeChatId(id: string): string {
    const trimmed = id.trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(trimmed)) {
      throw new Error(`Invalid chat identifier: "${id}"`);
    }
    return trimmed;
  }

  async listChatSessions(): Promise<ChatSessionSummary[]> {
    const dir = this.p("state", "chats");
    if (!(await fileExists(dir))) return [];
    const entries = await fs.readdir(dir);
    const summaries: ChatSessionSummary[] = [];
    for (const file of entries) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(dir, file), "utf8");
        const parsed = ChatSessionSchema.parse(JSON.parse(raw));
        summaries.push({
          id: parsed.id,
          title: parsed.title,
          mode: parsed.mode,
          messageCount: parsed.messages.length,
          pendingProposalCount: parsed.proposals.filter((p) => p.status === "pending").length,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
        });
      } catch {
        // skip corrupted or non-session files
      }
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async readChatSession(sessionId: string): Promise<ChatSession | null> {
    const safeId = this.assertSafeChatId(sessionId);
    const filePath = this.p("state", "chats", `${safeId}.json`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    return ChatSessionSchema.parse(JSON.parse(raw));
  }

  async writeChatSession(session: ChatSession): Promise<void> {
    const validated = ChatSessionSchema.parse(session);
    const safeId = this.assertSafeChatId(validated.id);
    await atomicWrite(
      this.p("state", "chats", `${safeId}.json`),
      `${JSON.stringify(validated, null, 2)}\n`,
    );
  }

  async deleteChatSession(sessionId: string): Promise<boolean> {
    const safeId = this.assertSafeChatId(sessionId);
    const filePath = this.p("state", "chats", `${safeId}.json`);
    if (!(await fileExists(filePath))) return false;
    await fs.unlink(filePath);
    return true;
  }

  async saveChatCheckpoint(checkpoint: ChatCheckpoint): Promise<void> {
    const validated = ChatCheckpointSchema.parse(checkpoint);
    const safeId = this.assertSafeChatId(validated.id);
    await atomicWrite(
      this.p("state", "chats", "checkpoints", `${safeId}.json`),
      `${JSON.stringify(validated, null, 2)}\n`,
    );
  }

  async readChatCheckpoint(checkpointId: string): Promise<ChatCheckpoint | null> {
    const safeId = this.assertSafeChatId(checkpointId);
    const filePath = this.p("state", "chats", "checkpoints", `${safeId}.json`);
    if (!(await fileExists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    return ChatCheckpointSchema.parse(JSON.parse(raw));
  }

  async listChatCheckpoints(sessionId: string): Promise<ChatCheckpoint[]> {
    const safeSessionId = this.assertSafeChatId(sessionId);
    const dir = this.p("state", "chats", "checkpoints");
    if (!(await fileExists(dir))) return [];
    const entries = await fs.readdir(dir);
    const results: ChatCheckpoint[] = [];
    for (const file of entries) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(dir, file), "utf8");
        const parsed = ChatCheckpointSchema.parse(JSON.parse(raw));
        if (parsed.sessionId === safeSessionId) {
          results.push(parsed);
        }
      } catch {
        // skip invalid
      }
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async exportEpub(): Promise<Buffer> {
    const [config, bookOutline, summaries, chapterNums, media] = await Promise.all([
      this.readConfig(),
      this.readBookOutline().catch(() => null),
      this.readChapterSummaries(),
      this.listChapterNumbers(),
      this.readMediaManifest(),
    ]);
    const summaryMap = new Map(summaries.map((s) => [s.chapterNumber, s]));
    const volTitleMap = new Map(
      (bookOutline?.volumes ?? []).map((v) => [v.volumeNumber, v.title]),
    );

    const loadImageAsset = async (
      entry?: MediaAssetEntry,
    ): Promise<EpubImageAsset | undefined> => {
      if (!entry) return undefined;
      const data = await this.readAssetFile(entry.file);
      if (!data) return undefined;
      const ext = path.extname(entry.file).replace(/^\./, "").toLowerCase() || "png";
      return {
        data,
        mediaType:
          entry.mediaType ||
          (ext === "jpg" || ext === "jpeg"
            ? "image/jpeg"
            : ext === "webp"
              ? "image/webp"
              : "image/png"),
        ext: ext === "jpeg" ? "jpg" : ext,
        caption: entry.caption,
      };
    };

    const coverImage = await loadImageAsset(media.cover);

    const chapters = [];
    for (const num of chapterNums) {
      const body = (await this.readChapterText(num)) ?? "";
      const sum = summaryMap.get(num);
      const volumeNumber =
        sum?.volumeNumber ?? Math.floor((num - 1) / config.chaptersPerVolume) + 1;
      const illustration = await loadImageAsset(media.chapterImages[String(num)]);
      const resolvedTitle =
        sum?.title ?? (await this.readChapterHeadingTitle(num)) ?? `第${num}章`;
      chapters.push({
        chapterNumber: num,
        volumeNumber,
        volumeTitle: volTitleMap.get(volumeNumber),
        title: resolvedTitle,
        body,
        illustration,
      });
    }

    return buildEpubBufferAsync({
      title: config.title,
      genre: config.genre,
      premise: config.premise,
      slug: config.slug,
      coverImage,
      chapters,
    });
  }

  async exportDocx(): Promise<Buffer> {
    const [config, bookOutline, summaries, chapterNums] = await Promise.all([
      this.readConfig(),
      this.readBookOutline().catch(() => null),
      this.readChapterSummaries(),
      this.listChapterNumbers(),
    ]);
    const summaryMap = new Map(summaries.map((s) => [s.chapterNumber, s]));
    const volTitleMap = new Map(
      (bookOutline?.volumes ?? []).map((v) => [v.volumeNumber, v.title]),
    );

    const chapters = [];
    for (const num of chapterNums) {
      const body = (await this.readChapterText(num)) ?? "";
      const sum = summaryMap.get(num);
      const volumeNumber =
        sum?.volumeNumber ?? Math.floor((num - 1) / config.chaptersPerVolume) + 1;
      const resolvedTitle =
        sum?.title ?? (await this.readChapterHeadingTitle(num)) ?? `第${num}章`;
      chapters.push({
        chapterNumber: num,
        volumeNumber,
        volumeTitle: volTitleMap.get(volumeNumber),
        title: resolvedTitle,
        body,
      });
    }

    return buildDocxBufferAsync({
      title: config.title,
      genre: config.genre,
      premise: config.premise,
      chapters,
    });
  }
}
