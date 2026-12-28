import type {
  CanonicalFact,
  ChapterBeats,
  CharacterState,
  EngineEvent,
  ForeshadowingItem,
  StateExtractionDiff,
  TimelineState,
  WorldLedger,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { extractChapterStateDiff } from "../../agents/archivist.js";
import {
  buildFactSheet,
  findFactConflicts,
  findLedgerConflicts,
  repairFactConflicts,
  type FactConflict,
} from "../../agents/fact-checker.js";
import type { VolumeClosingContext } from "../closing-mode.js";

const FILE = "facts.json";

/** fix: change the prose; keep: the prose wins over the ledger; ignore: nothing was wrong, both stay */
export type FactDecision = "fix" | "keep" | "ignore";

interface SavedFacts {
  draftIndex: number;
  body: string;
  diff?: StateExtractionDiff;
  conflicts: FactConflict[];
  /** One per conflict, in order */
  decisions?: FactDecision[];
  kept: FactConflict[];
  repairs: number;
  warnings: string[];
  /** Contradictions the author already ruled on */
  settled?: Array<{ problem: string; decision: FactDecision }>;
  /** The author has read the finished text and let it go */
  confirmed?: boolean;
}

export async function readFactState(repo: NovelRepository, chapterNumber: number): Promise<SavedFacts | null> {
  const raw = await repo.readTempFile(chapterNumber, FILE);
  return raw ? (JSON.parse(raw) as SavedFacts) : null;
}

export async function clearFactState(repo: NovelRepository, chapterNumber: number): Promise<void> {
  if (await repo.readTempFile(chapterNumber, FILE)) await repo.writeTempFile(chapterNumber, FILE, "");
}

export async function decideFacts(
  repo: NovelRepository,
  chapterNumber: number,
  decisions: FactDecision[],
): Promise<void> {
  const saved = await readFactState(repo, chapterNumber);
  if (!saved || saved.conflicts.length !== decisions.length) throw new Error("请为每一处冲突选择处理方式");
  await repo.writeTempFile(chapterNumber, FILE, JSON.stringify({ ...saved, decisions }));
}

/** The checked text waiting for the author's last look. */
export async function readFinalDraft(
  repo: NovelRepository,
  chapterNumber: number,
): Promise<{ body: string; settled: NonNullable<SavedFacts["settled"]>; warnings: string[] } | null> {
  const s = await readFactState(repo, chapterNumber);
  if (!s?.diff || s.conflicts.length > 0 || s.confirmed) return null;
  return { body: s.body, settled: s.settled ?? [], warnings: s.warnings };
}

export async function confirmFinalDraft(repo: NovelRepository, chapterNumber: number, body: string): Promise<void> {
  const saved = await readFactState(repo, chapterNumber);
  if (!saved || !body.trim()) throw new Error("正文不能为空");
  const next: SavedFacts = { ...saved, confirmed: true, warnings: [] };
  if (body.trim() !== saved.body.trim()) {
    next.body = body.trim();
    // The ledger must be read out of the words that get archived.
    delete next.diff;
  } else next.warnings = saved.warnings;
  await repo.writeTempFile(chapterNumber, FILE, JSON.stringify(next));
}

/** Saves refined prose and schedules a fresh fact check without archiving yet. */
export async function recheckFinalDraft(repo: NovelRepository, chapterNumber: number, body: string): Promise<void> {
  const saved = await readFactState(repo, chapterNumber);
  if (!saved || !body.trim()) throw new Error("正文不能为空");
  const next: SavedFacts = {
    ...saved,
    body: body.trim(),
    conflicts: [],
    warnings: [],
    confirmed: false,
  };
  delete next.diff;
  delete next.decisions;
  await repo.writeTempFile(chapterNumber, FILE, JSON.stringify(next));
}

/** Where the author kept the prose, the older record gives way. */
function dropOverruledRecords(diff: StateExtractionDiff, kept: FactConflict[], chapterNumber: number): StateExtractionDiff {
  const next = structuredClone(diff);
  for (const { source } of kept) {
    if (!source) continue;
    if ("factId" in source) {
      if (next.canonicalFactsSupersede?.some((s) => s.id === source.factId)) continue;
      next.canonicalFactsSupersede = [
        ...(next.canonicalFactsSupersede ?? []),
        { id: source.factId, reason: `第 ${chapterNumber} 章的写法经作者确认，以正文为准` },
      ];
      continue;
    }
    let upd = next.characterUpdates.find((u) => u.id === source.characterId);
    if (!upd) {
      upd = { id: source.characterId, inventoryAdd: [], inventoryRemove: [], knownFactsAdd: [], relationshipUpdates: {} };
      next.characterUpdates.push(upd);
    }
    upd.coreFactsRemove = [...(upd.coreFactsRemove ?? []), source.coreFact];
  }
  return next;
}

export async function runFactStage(params: {
  repo: NovelRepository;
  gateway: LLMGateway;
  emit: (event: EngineEvent) => void;
  chapterNumber: number;
  draftIndex: number;
  body: string;
  beats: ChapterBeats;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts: CanonicalFact[];
  timeline: TimelineState;
  worldLedger?: WorldLedger | null;
  closingContext: VolumeClosingContext;
}): Promise<{ body: string; diff: StateExtractionDiff; warnings: string[] } | null> {
  const { repo, gateway, emit, chapterNumber, beats, characters, worldLedger } = params;
  const saved = await readFactState(repo, chapterNumber);
  const state: SavedFacts =
    saved?.draftIndex === params.draftIndex
      ? saved
      : { draftIndex: params.draftIndex, body: params.body, conflicts: [], kept: [], repairs: 0, warnings: [] };
  const save = () => repo.writeTempFile(chapterNumber, FILE, JSON.stringify(state));

  for (;;) {
    if (!state.diff) {
      let checkWarningAdded = false;
      emit({ type: "stage_started", chapterNumber, stage: "EXTRACT" });
      const records = buildFactSheet({ ...params, body: state.body });
      const [extracted, claimed] = await Promise.all([
        extractChapterStateDiff({ ...params, finalBody: state.body, living: true }),
        findFactConflicts({
          gateway,
          chapterNumber,
          body: state.body,
          records,
          agreedChanges: beats.agreedChanges ?? [],
          people: characters.map((c) => c.name),
          leads: characters
            .filter((c) => beats.featuredCharacters.some((n) => n === c.id || n === c.name || c.aliases.includes(n)))
            .map((c) => c.name),
        }).catch((err: unknown) => {
          // An unreadable answer must not trap a finished chapter; budget, abort and network errors still propagate.
          if (!(err instanceof Error) || !err.message.startsWith("Structured generation failed")) throw err;
          const message = `第 ${chapterNumber} 章的事实核对没能完成，请自己留意人物、物品和时间`;
          state.warnings.push(message);
          checkWarningAdded = true;
          emit({ type: "warning", chapterNumber, message });
          return [] as FactConflict[];
        }),
      ]);
      if (extracted.reasoning) await repo.writeReasoningLog(`archivist-ch-${chapterNumber}`, extracted.reasoning);
      const kept = new Set(state.kept.map((k) => k.id));
      state.diff = extracted.diff;
      state.conflicts = [
        ...findLedgerConflicts({ chapterNumber, diff: extracted.diff, characters, worldLedger }),
        ...claimed,
      ].filter((c) => !kept.has(c.id));
      if (checkWarningAdded && state.confirmed) {
        // Don't silently archive if a post-edit re-check could not finish cleanly; let the author inspect the warning.
        state.confirmed = false;
      }
      emit({
        type: "stage_completed",
        chapterNumber,
        stage: "EXTRACT",
        detail: state.conflicts.length > 0 ? `对账查出 ${state.conflicts.length} 处矛盾` : "对账没查出矛盾",
      });
      await save();
    }

    if (state.conflicts.length === 0) {
      if (!state.confirmed) {
        emit({ type: "awaiting_pick", chapterNumber, kind: "final", count: state.settled?.length ?? 0 });
        return null;
      }
      return {
        body: state.body,
        diff: dropOverruledRecords(state.diff, state.kept, chapterNumber),
        warnings: state.warnings,
      };
    }
    if (!state.decisions) {
      emit({ type: "awaiting_pick", chapterNumber, kind: "facts", count: state.conflicts.length });
      return null;
    }

    state.settled = [
      ...(state.settled ?? []),
      ...state.conflicts.map((c, i) => ({ problem: c.problem, decision: state.decisions![i]! })),
    ];
    const toFix = state.conflicts.filter((_, i) => state.decisions![i] === "fix");
    const toKeep = state.conflicts.flatMap((c, i) => {
      if (state.decisions![i] === "fix") return [];
      return [state.decisions![i] === "keep" ? c : { ...c, source: undefined }];
    });
    if (toFix.length > 0) {
      state.body = await repairFactConflicts({ gateway, chapterNumber, body: state.body, conflicts: toFix });
      state.repairs += 1;
      // The words changed, so what they say has to be read again.
      delete state.diff;
      delete state.confirmed;
    }
    state.kept.push(...toKeep);
    state.conflicts = [];
    delete state.decisions;
    await save();
  }
}
