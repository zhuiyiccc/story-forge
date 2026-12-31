import type { ChapterBeats } from "../../schemas/index.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { confirmBeats, isBeatsConfirmed, reopenBeats, requestNewBeats } from "./beats-stage.js";
import type { ChapterDirection, FarPoints } from "../../agents/direction-planner.js";
import { formatChange } from "../../agents/direction-planner.js";
import type { FactConflict } from "../../agents/fact-checker.js";
import {
  pickDirection,
  readDirections,
  rejectDirections,
  reopenDirections,
  type DirectionPick,
} from "./direction-stage.js";
import {
  clearSavedDrafts,
  hasSavedDraftBatch,
  pickDraft,
  prepareRedoDrafts,
  readDraftRedo,
  readWaitingDrafts,
  reopenDrafts,
  type DraftCandidate,
} from "./draft-pick-stage.js";
import {
  confirmFinalDraft,
  decideFacts,
  readFactState,
  readFinalDraft,
  recheckFinalDraft,
  type FactDecision,
} from "./fact-stage.js";

/** The one thing the author has to decide before the next step, if any. */
export type PendingPick = { chapterNumber: number } & (
  | {
      kind: "directions";
      directions: Array<Omit<ChapterDirection, "changes"> & { changes: string[] }>;
      farPoints?: FarPoints & { currentEnding: string };
      previousPick?: DirectionPick;
    }
  | {
      kind: "beats";
      title: string;
      beats: ChapterBeats;
      /** Shown beside the chapter outline, so the author can see whether it still heads there */
      outline: { volumeGoal: string; ending: string };
      canBackToDirections: boolean;
    }
  | {
      kind: "drafts";
      title: string;
      candidates: DraftCandidate[];
      canBackToDirections: boolean;
      guidance?: string;
    }
  | {
      kind: "facts";
      title: string;
      conflicts: FactConflict[];
      canBackToDrafts: boolean;
      canBackToDirections: boolean;
    }
  | {
      kind: "final";
      title: string;
      body: string;
      settled: Array<{ problem: string; decision: FactDecision }>;
      warnings: string[];
      canBackToDrafts: boolean;
      canBackToDirections: boolean;
    }
);

export type PickAnswer =
  | ({ kind: "directions" } & DirectionPick)
  /** The chapter outline as the author wants it, edited or not */
  | { kind: "beats"; beats: ChapterBeats }
  | { kind: "drafts"; index: number }
  | { kind: "facts"; decisions: FactDecision[] }
  /** The text to archive, with whatever the author changed in it (edited text triggers a fresh fact check first) */
  | { kind: "final"; body: string }
  /** Save refined text and explicitly re-run fact check, pausing back at final (or facts if conflicts found) */
  | { kind: "recheck"; body: string }
  /** Step back to an earlier stage without regenerating existing options */
  | { kind: "back"; to: "directions" | "beats" | "drafts" }
  /** Nothing here is good enough: new directions, a new outline of the same direction, or new drafts, with optional key guidance */
  | { kind: "redo"; what: "directions" | "beats" | "drafts"; guidance?: string };

export async function readPendingPick(repo: NovelRepository): Promise<PendingPick | null> {
  const [config, state] = await Promise.all([repo.readConfig(), repo.readRunState()]);
  const chapterNumber = state.completedChapters + 1;
  if (state.currentChapter !== chapterNumber) return null;

  const savedDirections = await readDirections(repo, chapterNumber);
  if (state.currentStage === "OUTLINE") {
    if (savedDirections.directions.length === 0 || savedDirections.pick) return null;
    return {
      kind: "directions",
      chapterNumber,
      directions: savedDirections.directions.map((d) => ({ ...d, changes: d.changes.map(formatChange) })),
      ...(savedDirections.farPoints
        ? { farPoints: { ...savedDirections.farPoints, currentEnding: (await repo.readBookOutline()).endingAnchor } }
        : {}),
      ...(savedDirections.previousPick ? { previousPick: savedDirections.previousPick } : {}),
    };
  }
  if (state.currentStage !== "DRAFT") return null;

  const canBackToDirections = savedDirections.directions.length > 0;
  const beats = await repo.readChapterBeats(chapterNumber);
  const title = beats?.title ?? `第 ${chapterNumber} 章`;
  const expectedCount = config.style.craft.draftCandidates;
  const candidates = await readWaitingDrafts(repo, chapterNumber, expectedCount);
  if (candidates) {
    const redoMeta = await readDraftRedo(repo, chapterNumber);
    return {
      kind: "drafts",
      chapterNumber,
      title,
      candidates,
      canBackToDirections,
      ...(redoMeta?.guidance ? { guidance: redoMeta.guidance } : {}),
    };
  }
  if (beats && !(await isBeatsConfirmed(repo, chapterNumber))) {
    const outline = await repo.readBookOutline();
    return {
      kind: "beats",
      chapterNumber,
      title,
      beats,
      outline: {
        volumeGoal: outline.volumes.find((v) => v.volumeNumber === beats.volumeNumber)?.goal ?? "",
        ending: outline.endingAnchor,
      },
      canBackToDirections,
    };
  }
  const canBackToDrafts = await hasSavedDraftBatch(repo, chapterNumber, expectedCount);
  const facts = await readFactState(repo, chapterNumber);
  if (facts && facts.conflicts.length > 0 && !facts.decisions) {
    return {
      kind: "facts",
      chapterNumber,
      title,
      conflicts: facts.conflicts,
      canBackToDrafts,
      canBackToDirections,
    };
  }
  const final = await readFinalDraft(repo, chapterNumber);
  return final
    ? {
        kind: "final",
        chapterNumber,
        title,
        ...final,
        canBackToDrafts,
        canBackToDirections,
      }
    : null;
}

/** Records the answer; the next resumed run carries on from it (for `back`, no LLM run is needed). */
export async function answerPick(repo: NovelRepository, chapterNumber: number, answer: PickAnswer): Promise<void> {
  const pending = await readPendingPick(repo);
  const matchesKind =
    answer.kind === "redo" ||
    answer.kind === "back" ||
    (answer.kind === "recheck" && pending?.kind === "final") ||
    answer.kind === pending?.kind;
  if (pending?.chapterNumber !== chapterNumber || !matchesKind) {
    throw new Error(`第 ${chapterNumber} 章现在没有等你做的这个选择`);
  }

  if (answer.kind === "directions") return pickDirection(repo, chapterNumber, answer);
  if (answer.kind === "beats") return confirmBeats(repo, chapterNumber, answer.beats);
  if (answer.kind === "drafts") return pickDraft(repo, chapterNumber, answer.index);
  if (answer.kind === "facts") return decideFacts(repo, chapterNumber, answer.decisions);
  if (answer.kind === "final") return confirmFinalDraft(repo, chapterNumber, answer.body);
  if (answer.kind === "recheck") return recheckFinalDraft(repo, chapterNumber, answer.body);

  if (answer.kind === "back") {
    if (answer.to === "drafts") {
      if (pending.kind !== "facts" && pending.kind !== "final") {
        throw new Error("当前阶段无法退回到挑稿");
      }
      const config = await repo.readConfig();
      await reopenDrafts(repo, chapterNumber, config.style.craft.draftCandidates);
      return;
    }
    if (pending.kind === "directions") {
      throw new Error("当前已在挑走向阶段");
    }
    if (answer.to === "beats" && pending.kind === "beats") {
      throw new Error("当前已在定细纲阶段");
    }
    await clearSavedDrafts(repo, chapterNumber);
    if (answer.to === "beats") return reopenBeats(repo, chapterNumber);
    await reopenDirections(repo, chapterNumber);
    await repo.writeRunState({ ...(await repo.readRunState()), currentStage: "OUTLINE" });
    return;
  }

  if (answer.what === "drafts") {
    if (pending.kind === "directions" || pending.kind === "beats") throw new Error("还没有写出稿子");
    await prepareRedoDrafts(repo, chapterNumber, answer.guidance);
    return;
  }
  if (answer.what === "beats" && pending.kind === "directions") throw new Error("还没有细纲");
  await clearSavedDrafts(repo, chapterNumber);
  if (answer.what === "beats") await requestNewBeats(repo, chapterNumber, answer.guidance);
  else await rejectDirections(repo, chapterNumber, answer.guidance);
  await repo.writeRunState({ ...(await repo.readRunState()), currentStage: "OUTLINE" });
}
