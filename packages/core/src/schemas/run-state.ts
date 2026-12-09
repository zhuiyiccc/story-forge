import { z } from "zod";

export const RunStageSchema = z.enum([
  "AUDIT",
  "OUTLINE",
  "DRAFT",
  "LINT",
  "CRITIC",
  "POLISH",
  "EXTRACT",
  "COMMIT",
]);

export const UsageStatsSchema = z.object({
  totalPromptTokens: z.number().int().nonnegative().default(0),
  totalCacheHitTokens: z.number().int().nonnegative().default(0),
  totalCompletionTokens: z.number().int().nonnegative().default(0),
  estimatedCostUsd: z.number().nonnegative().default(0),
});

export const RunStateSchema = z.object({
  currentChapter: z.number().int().positive().default(1),
  currentStage: RunStageSchema.default("OUTLINE"),
  completedChapters: z.number().int().nonnegative().default(0),
  rewriteAttempt: z.number().int().nonnegative().default(0),
  usage: UsageStatsSchema.prefault({}),
  updatedAt: z.string(),
});

export type RunStage = z.infer<typeof RunStageSchema>;
export type UsageStats = z.infer<typeof UsageStatsSchema>;
export type RunState = z.infer<typeof RunStateSchema>;
