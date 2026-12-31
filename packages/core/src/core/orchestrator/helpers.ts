import {
  type EngineEventListener,
  type PickKind,
  type RunStage,
  type StyleLintReport,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";

export interface RunOptions {
  chapters?: number;
  resume?: boolean;
  /** Optional one-shot director instruction applied to the next chapter in this run */
  directorNote?: string;
  onEvent?: EngineEventListener;
  signal?: AbortSignal;
}

export interface RunSummary {
  chaptersCompletedThisRun: number;
  lastCompletedChapter: number;
  totalCompletedChapters: number;
  stoppedEarly?: boolean;
  /** What the author has to decide about `plannedChapter` before it can go on */
  awaitingPick?: PickKind;
  plannedChapter?: number;
}

export interface ReviseCommittedChapterOptions {
  chapterNumber: number;
  instruction: string;
  mode?: "polish" | "rewrite";
  resyncState?: boolean;
  onEvent?: EngineEventListener;
}

export interface ReviseCommittedChapterResult {
  chapterNumber: number;
  title: string;
  mode: "polish" | "rewrite";
  wordCount: number;
  finalScore: number;
  lintReport: StyleLintReport;
  resynced: boolean;
}

export interface ResyncChapterStateResult {
  chapterNumber: number;
  mode: "full_state" | "summary_only";
  warnings: string[];
}

export interface ExtendNovelOptions {
  addVolumes?: number;
  newTargetTotalChapters?: number;
  serialMode?: "fixed" | "ongoing";
  directionHint?: string;
  planNextSagaNow?: boolean;
  onEvent?: EngineEventListener;
}

export interface ExtendNovelResult {
  previousTargetTotalChapters: number;
  targetTotalChapters: number;
  serialMode: "fixed" | "ongoing";
  plannedVolumes: number;
  addedPlannedVolumes: number;
}

export const STAGE_ORDER: Record<RunStage, number> = {
  OUTLINE: 0,
  DRAFT: 1,
  EXTRACT: 2,
  COMMIT: 3,
};

export async function syncRunStateUsageOnly(
  repo: NovelRepository,
  gateway: LLMGateway,
): Promise<void> {
  const latest = await repo.readRunState();
  const usage = gateway.getUsage();
  if (
    usage.totalPromptTokens !== latest.usage.totalPromptTokens ||
    usage.totalCompletionTokens !== latest.usage.totalCompletionTokens ||
    usage.estimatedCostUsd !== latest.usage.estimatedCostUsd
  ) {
    await repo.writeRunState({
      ...latest,
      usage,
      updatedAt: new Date().toISOString(),
    });
  }
}
