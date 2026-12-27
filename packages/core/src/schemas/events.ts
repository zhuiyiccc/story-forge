import type { AgentRole } from "./config.js";
import type { CriticReview, StyleLintReport } from "./quality.js";
import type { RunStage, UsageStats } from "./run-state.js";

export type PickKind = "directions" | "drafts" | "facts" | "final";

export type EngineEvent =
  | { type: "init_started"; title: string; genre: string }
  | { type: "init_completed"; title: string; volumes: number; characters: number }
  | { type: "chapter_started"; chapterNumber: number; resumedFrom?: RunStage }
  | { type: "stage_started"; chapterNumber: number; stage: RunStage; attempt?: number }
  | { type: "stage_completed"; chapterNumber: number; stage: RunStage; detail?: string }
  | {
      type: "text_stream_start";
      chapterNumber: number;
      stage: "DRAFT" | "POLISH";
      attempt?: number;
      label?: string;
    }
  | {
      type: "text_stream_delta";
      chapterNumber: number;
      stage: "DRAFT" | "POLISH";
      delta: string;
      accumulatedChars: number;
    }
  | {
      type: "text_stream_end";
      chapterNumber: number;
      stage: "DRAFT" | "POLISH";
      totalChars: number;
    }
  | {
      type: "lint_completed";
      chapterNumber: number;
      phase: "draft" | "post_polish";
      report: StyleLintReport;
    }
  | { type: "critic_completed"; chapterNumber: number; review: CriticReview }
  | {
      type: "polish_decision";
      chapterNumber: number;
      decision: "applied" | "skipped_clean" | "skipped_off" | "reverted_guard";
      beforeWords: number;
      afterWords: number;
      reason: string;
    }
  | {
      type: "llm_call_completed";
      role: AgentRole;
      model: string;
      promptTokens: number;
      cacheHitTokens: number;
      completionTokens: number;
      estimatedCostUsd: number;
      durationMs: number;
      totalUsage: UsageStats;
    }
  | {
      type: "chapter_committed";
      chapterNumber: number;
      title: string;
      wordCount: number;
      finalScore: number;
    }
  | {
      type: "outline_awaiting_approval";
      chapterNumber: number;
      title: string;
      reason?: string;
    }
  | {
      type: "awaiting_pick";
      chapterNumber: number;
      kind: PickKind;
      count: number;
    }
  | {
      type: "chapter_revised";
      chapterNumber: number;
      title: string;
      mode: "polish" | "rewrite";
      wordCount: number;
      finalScore: number;
    }
  | {
      type: "chapter_resynced";
      chapterNumber: number;
      detail: string;
    }
  | {
      type: "saga_extended";
      fromVolume: number;
      toVolume: number;
      newTotalChapters: number;
    }
  | {
      type: "saga_compressed";
      sagaNumber: number;
      volumeRange: [number, number];
    }
  | { type: "warning"; chapterNumber?: number; message: string }
  | { type: "budget_exceeded"; spentUsd: number; limitUsd: number };

export type EngineEventListener = (event: EngineEvent) => void;
