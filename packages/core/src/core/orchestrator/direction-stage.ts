import { z } from "zod";
import type { BookOutline, EngineEvent } from "../../schemas/index.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import {
  ChapterDirectionSchema,
  FarPointsSchema,
  proposeDirections,
  type ChapterDirection,
  type FarPoints,
  type ProposeDirectionsInput,
} from "../../agents/direction-planner.js";

const FILE = "directions.json";

const DirectionPickSchema = z.object({
  /** One direction, or several to combine */
  indexes: z.array(z.number().int().positive()).default([]),
  /** The author's own words; enough on their own */
  note: z.string().default(""),
  acceptFarPoints: z.boolean().default(false),
});
export type DirectionPick = z.infer<typeof DirectionPickSchema>;

const SavedDirectionsSchema = z.object({
  directions: z.array(ChapterDirectionSchema).default([]),
  farPoints: FarPointsSchema.optional(),
  rejected: z.array(z.string()).default([]),
  pick: DirectionPickSchema.optional(),
  /** Saved when the author steps back to re-pick from existing directions */
  previousPick: DirectionPickSchema.optional(),
  /** Optional key guidance provided when asking for a fresh batch of directions */
  redoGuidance: z.string().optional(),
});
type SavedDirections = z.infer<typeof SavedDirectionsSchema>;

export interface ChosenDirection {
  directions: ChapterDirection[];
  note: string;
}

export async function readDirections(repo: NovelRepository, chapterNumber: number): Promise<SavedDirections> {
  const raw = await repo.readTempFile(chapterNumber, FILE);
  return SavedDirectionsSchema.parse(raw ? JSON.parse(raw) : {});
}

const save = (repo: NovelRepository, chapterNumber: number, saved: SavedDirections) =>
  repo.writeTempFile(chapterNumber, FILE, JSON.stringify(saved));

export function applyFarPoints(outline: BookOutline, far: FarPoints): BookOutline {
  const changed = new Map(far.volumes.map((v) => [v.volumeNumber, v]));
  return {
    ...outline,
    endingAnchor: far.ending,
    volumes: outline.volumes.map((v) => ({ ...v, ...changed.get(v.volumeNumber) })),
  };
}

export async function pickDirection(repo: NovelRepository, chapterNumber: number, pick: DirectionPick): Promise<void> {
  const saved = await readDirections(repo, chapterNumber);
  if (pick.indexes.length === 0 && !pick.note.trim()) throw new Error("请选一个走向，或自己写一句");
  if (pick.indexes.some((i) => !saved.directions[i - 1])) throw new Error("没有这个走向");
  if (pick.acceptFarPoints && saved.farPoints) {
    await repo.writeBookOutline(applyFarPoints(await repo.readBookOutline(), saved.farPoints));
  }
  const { previousPick: _prev, redoGuidance: _guide, ...rest } = saved;
  await save(repo, chapterNumber, { ...rest, pick });
}

/** Steps back to the existing direction options without spending tokens regenerating them. */
export async function reopenDirections(repo: NovelRepository, chapterNumber: number): Promise<void> {
  const saved = await readDirections(repo, chapterNumber);
  if (saved.directions.length === 0) throw new Error("当前章节还没有可供返回的走向，请重新生成走向");
  const { pick, redoGuidance: _guide, ...rest } = saved;
  await save(repo, chapterNumber, {
    ...rest,
    ...(pick ? { previousPick: pick } : {}),
  });
}

/** Turns the whole batch down; the next run proposes others and is told what to avoid (and optional guidance). */
export async function rejectDirections(
  repo: NovelRepository,
  chapterNumber: number,
  guidance?: string,
): Promise<void> {
  const saved = await readDirections(repo, chapterNumber);
  const trimmedGuidance = guidance?.trim();
  await save(repo, chapterNumber, {
    directions: [],
    rejected: [...saved.rejected, ...saved.directions.map((d) => `${d.title}：${d.summary}`)].slice(-12),
    ...(trimmedGuidance ? { redoGuidance: trimmedGuidance } : {}),
  });
}

export async function runDirectionStage(params: {
  repo: NovelRepository;
  emit: (event: EngineEvent) => void;
  input: Omit<ProposeDirectionsInput, "rejected" | "redoGuidance">;
}): Promise<ChosenDirection | null> {
  const { repo, emit, input } = params;
  const { chapterNumber } = input;
  let saved = await readDirections(repo, chapterNumber);
  if (saved.directions.length === 0) {
    const { reasoning, ...proposed } = await proposeDirections({
      ...input,
      rejected: saved.rejected,
      redoGuidance: saved.redoGuidance,
    });
    if (reasoning) await repo.writeReasoningLog(`directions-ch-${chapterNumber}`, reasoning);
    saved = { ...proposed, rejected: saved.rejected };
    await save(repo, chapterNumber, saved);
  }
  if (!saved.pick) {
    emit({ type: "awaiting_pick", chapterNumber, kind: "directions", count: saved.directions.length });
    return null;
  }
  return {
    directions: saved.pick.indexes.map((i) => saved.directions[i - 1]!),
    note: saved.pick.note.trim(),
  };
}
