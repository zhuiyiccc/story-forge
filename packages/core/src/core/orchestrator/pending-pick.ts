import type { NovelRepository } from "../../storage/novel-repository.js";
import type { ChapterDirection, FarPoints } from "../../agents/direction-planner.js";
import { formatChange } from "../../agents/direction-planner.js";
import type { FactConflict } from "../../agents/fact-checker.js";
import { pickDirection, readDirections, rejectDirections, type DirectionPick } from "./direction-stage.js";
import {
  clearSavedDrafts,
  pickDraft,
  readWaitingDrafts,
  type DraftCandidate,
} from "./draft-pick-stage.js";
import { confirmFinalDraft, decideFacts, readFactState, readFinalDraft, type FactDecision } from "./fact-stage.js";

/** The one thing the author has to decide before the next step, if any. */
export type PendingPick = { chapterNumber: number } & (
  | {
      kind: "directions";
      directions: Array<Omit<ChapterDirection, "changes"> & { changes: string[] }>;
      farPoints?: FarPoints & { currentEnding: string };
    }
  | { kind: "drafts"; title: string; candidates: DraftCandidate[] }
  | { kind: "facts"; title: string; conflicts: FactConflict[] }
  | {
      kind: "final";
      title: string;
      body: string;
      settled: Array<{ problem: string; decision: FactDecision }>;
      warnings: string[];
    }
);

export type PickAnswer =
  | ({ kind: "directions" } & DirectionPick)
  | { kind: "drafts"; index: number }
  | { kind: "facts"; decisions: FactDecision[] }
  /** The text to archive, with whatever the author changed in it */
  | { kind: "final"; body: string }
  /** Nothing here is good enough: new directions, or new drafts of the same direction */
  | { kind: "redo"; what: "directions" | "drafts" };

export async function readPendingPick(repo: NovelRepository): Promise<PendingPick | null> {
  const [config, state] = await Promise.all([repo.readConfig(), repo.readRunState()]);
  const chapterNumber = state.completedChapters + 1;
  if (config.style.craft.draftWorkflow !== "pick" || state.currentChapter !== chapterNumber) return null;

  if (state.currentStage === "OUTLINE") {
    const saved = await readDirections(repo, chapterNumber);
    if (saved.directions.length === 0 || saved.pick) return null;
    return {
      kind: "directions",
      chapterNumber,
      directions: saved.directions.map((d) => ({ ...d, changes: d.changes.map(formatChange) })),
      ...(saved.farPoints
        ? { farPoints: { ...saved.farPoints, currentEnding: (await repo.readBookOutline()).endingAnchor } }
        : {}),
    };
  }
  if (state.currentStage !== "DRAFT") return null;
  const title = (await repo.readChapterBeats(chapterNumber))?.title ?? `第 ${chapterNumber} 章`;
  const candidates = await readWaitingDrafts(repo, chapterNumber, config.style.craft.draftCandidates);
  if (candidates) return { kind: "drafts", chapterNumber, title, candidates };
  const facts = await readFactState(repo, chapterNumber);
  if (facts && facts.conflicts.length > 0 && !facts.decisions) {
    return { kind: "facts", chapterNumber, title, conflicts: facts.conflicts };
  }
  const final = await readFinalDraft(repo, chapterNumber);
  return final ? { kind: "final", chapterNumber, title, ...final } : null;
}

/** Records the answer; the next resumed run carries on from it. */
export async function answerPick(repo: NovelRepository, chapterNumber: number, answer: PickAnswer): Promise<void> {
  const pending = await readPendingPick(repo);
  if (pending?.chapterNumber !== chapterNumber || (answer.kind !== "redo" && answer.kind !== pending.kind)) {
    throw new Error(`第 ${chapterNumber} 章现在没有等你做的这个选择`);
  }
  if (answer.kind === "directions") return pickDirection(repo, chapterNumber, answer);
  if (answer.kind === "drafts") return pickDraft(repo, chapterNumber, answer.index);
  if (answer.kind === "facts") return decideFacts(repo, chapterNumber, answer.decisions);
  if (answer.kind === "final") return confirmFinalDraft(repo, chapterNumber, answer.body);
  if (answer.what === "drafts") {
    if (pending.kind === "directions") throw new Error("还没有写出稿子");
    return clearSavedDrafts(repo, chapterNumber);
  }
  await clearSavedDrafts(repo, chapterNumber);
  await rejectDirections(repo, chapterNumber);
  await repo.writeRunState({ ...(await repo.readRunState()), currentStage: "OUTLINE" });
}
