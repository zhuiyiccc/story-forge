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
  await save(repo, chapterNumber, { ...saved, pick });
}

/** Turns the whole batch down; the next run proposes others and is told what to avoid. */
export async function rejectDirections(repo: NovelRepository, chapterNumber: number): Promise<void> {
  const saved = await readDirections(repo, chapterNumber);
  await save(repo, chapterNumber, {
    directions: [],
    rejected: [...saved.rejected, ...saved.directions.map((d) => `${d.title}：${d.summary}`)].slice(-12),
  });
}

export async function runDirectionStage(params: {
  repo: NovelRepository;
  emit: (event: EngineEvent) => void;
  autoPick: boolean;
  input: Omit<ProposeDirectionsInput, "rejected">;
}): Promise<ChosenDirection | null> {
  const { repo, emit, input } = params;
  const { chapterNumber } = input;
  let saved = await readDirections(repo, chapterNumber);
  if (saved.directions.length === 0) {
    const { reasoning, ...proposed } = await proposeDirections({ ...input, rejected: saved.rejected });
    if (reasoning) await repo.writeReasoningLog(`directions-ch-${chapterNumber}`, reasoning);
    saved = { ...proposed, rejected: saved.rejected };
    await save(repo, chapterNumber, saved);
  }
  if (!saved.pick && params.autoPick) {
    // Far points stay as they are: changing the ending is the author's call.
    saved = { ...saved, pick: { indexes: [1], note: "", acceptFarPoints: false } };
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
