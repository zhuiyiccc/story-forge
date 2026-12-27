import { z } from "zod";

export const LintIssueCodeSchema = z.enum([
  "truncated_ending",
  "word_count_low",
  "word_count_high",
  "tier1_cliche",
  "tier2_cliche_over_budget",
  "rolling_ban_hit",
  "intra_ngram_repeat",
  "sentence_opener_repeat",
  "cross_chapter_echo",
  "telling_density_high",
  "exposition_wall",
  "cliche_ending_wrap",
  "telegraphic_prose",
  "lecture_dialogue",
  "dry_summary_pacing",
  "micro_tic_over_budget",
  "ending_motif_repeat",
  "sensory_wall",
  "ledger_math_mismatch",
]);

export const LintIssueSchema = z.object({
  code: LintIssueCodeSchema,
  severity: z.enum(["hard", "warn"]),
  channel: z.enum(["narration", "dialogue", "chapter"]),
  paragraphIndex: z.number().int().nonnegative().optional(),
  snippet: z.string(),
  detail: z.string(),
});

export const StyleLintReportSchema = z.object({
  wordCount: z.number().int().nonnegative(),
  score: z.number().min(0).max(100),
  verdict: z.enum(["HARD_FAIL", "NEEDS_POLISH", "CLEAN"]),
  metrics: z.object({
    tier1Count: z.number().int().nonnegative(),
    tier2Count: z.number().int().nonnegative(),
    rollingBanHits: z.number().int().nonnegative(),
    intraRepeatPhrases: z.number().int().nonnegative(),
    crossChapterEchoCount: z.number().int().nonnegative(),
    tellingPer1kChars: z.number().nonnegative(),
    expositionWallCount: z.number().int().nonnegative(),
    telegraphicRuns: z.number().int().nonnegative(),
    lectureDialogueCount: z.number().int().nonnegative(),
    avgWordsPerBeat: z.number().nonnegative(),
    microTicCount: z.number().int().nonnegative().default(0),
    endingMotifEchoCount: z.number().int().nonnegative().default(0),
    sensoryWallCount: z.number().int().nonnegative().optional(),
    ledgerMismatchCount: z.number().int().nonnegative().optional(),
  }),
  issues: z.array(LintIssueSchema),
});

export const EngagementIssueTypeSchema = z.enum([
  "unclear_plot",
  "unexplained_jump",
  "riddle_speak",
  "sensory_bloat",
  "passive_protagonist",
  "weak_conflict",
  "missing_payoff",
  "broken_opening_seam",
  "late_payoff_drag",
  "weak_opening_hook",
  "flat_spotlight",
  "missing_emotional_pulse",
  "weak_chapter_hook",
]);

/** Engagement issue types that call for localized dramatic elevation (deepening a flat scene/hook) rather than trimming */
export const ELEVATION_ENGAGEMENT_ISSUE_TYPES: ReadonlySet<
  z.infer<typeof EngagementIssueTypeSchema>
> = new Set([
  "weak_opening_hook",
  "flat_spotlight",
  "missing_emotional_pulse",
  "weak_chapter_hook",
]);

function coerceParagraphIndex(val: unknown): unknown {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.max(0, Math.trunc(val));
  }
  if (typeof val === "string") {
    const match = val.trim().match(/^\[?P?(\d+)\]?$/i);
    if (match?.[1]) {
      return Number.parseInt(match[1], 10);
    }
  }
  return val;
}

const FlexibleParagraphIndexSchema = z.preprocess(
  coerceParagraphIndex,
  z.number().int().nonnegative(),
);

const ADVICE_KEYS = ["fixSuggestion", "polishAdvice", "fixAdvice", "trimAdvice"] as const;

/** Models mix up the per-list advice key names; accept any of them instead of paying for a repair call. */
function withAdviceKey<T extends z.ZodRawShape>(key: (typeof ADVICE_KEYS)[number], schema: z.ZodObject<T>) {
  return z.preprocess((val) => {
    if (typeof val !== "object" || val === null || key in val) return val;
    const issue = val as Record<string, unknown>;
    const alias = ADVICE_KEYS.find((k) => typeof issue[k] === "string");
    return alias ? { ...issue, [key]: issue[alias] } : val;
  }, schema);
}

export const CriticReviewSchema = z.object({
  pass: z.boolean(),
  overallScore: z.number().min(0).max(100),
  naturalnessScore: z.number().min(0).max(100),
  clarityScore: z.number().min(0).max(100).optional(),
  engagementScore: z.number().min(0).max(100).optional(),
  hookPullScore: z.number().min(0).max(100).optional(),
  continuityErrors: z
    .array(
      withAdviceKey("fixSuggestion", z.object({
        severity: z.enum(["critical", "minor"]),
        paragraphIndex: FlexibleParagraphIndexSchema.optional(),
        description: z.string(),
        fixSuggestion: z.string(),
      })),
    )
    .default([]),
  oocIssues: z
    .array(
      z.object({
        character: z.string(),
        description: z.string(),
      }),
    )
    .default([]),
  bloatIssues: z
    .array(
      withAdviceKey("trimAdvice", z.object({
        paragraphIndex: FlexibleParagraphIndexSchema.default(0),
        type: z.enum([
          "recap",
          "semantic_repeat",
          "over_explaining",
          "filler_dialogue",
          "preachy_ending",
        ]),
        quote: z.string(),
        trimAdvice: z.string(),
      })),
    )
    .default([]),
  naturalnessIssues: z
    .array(
      withAdviceKey("polishAdvice", z.object({
        paragraphIndex: FlexibleParagraphIndexSchema.default(0),
        type: z.enum([
          "robotic_dialogue",
          "telegraphic_summary",
          "same_voice_characters",
          "missing_sensory_anchor",
        ]),
        quote: z.string(),
        polishAdvice: z.string(),
      })),
    )
    .default([]),
  engagementIssues: z
    .array(
      withAdviceKey("fixAdvice", z.object({
        paragraphIndex: FlexibleParagraphIndexSchema.optional(),
        type: EngagementIssueTypeSchema,
        quote: z.string().optional(),
        fixAdvice: z.string(),
      })),
    )
    .default([]),
  beatCoverage: z.object({
    coveredCount: z.number().int().nonnegative(),
    missingBeats: z.array(z.string()).default([]),
  }),
  revisionInstructions: z.string().default(""),
  /** How the official scores were produced; absent on logs that still hold raw model scores. */
  scoreBasis: z.enum(["issues", "fallback"]).optional(),
  /** Raw scores reported by the Critic model, kept for comparison only. */
  modelScores: z
    .object({
      overallScore: z.number(),
      naturalnessScore: z.number(),
      clarityScore: z.number().optional(),
      engagementScore: z.number().optional(),
      hookPullScore: z.number().optional(),
    })
    .optional(),
});

export const ChapterReviewLogSchema = z.object({
  chapterNumber: z.number().int().positive(),
  title: z.string(),
  attempts: z.number().int().positive(),
  prePolishLint: StyleLintReportSchema,
  criticReview: CriticReviewSchema,
  lineEditorApplied: z.boolean(),
  lineEditorDecision: z.enum(["applied", "skipped_clean", "skipped_off", "reverted_guard"]),
  postPolishLint: StyleLintReportSchema.optional(),
  wordCountBeforePolish: z.number().int().nonnegative(),
  wordCountAfterPolish: z.number().int().nonnegative(),
  finalScore: z.number(),
  /** Set when the chapter was chosen from several drafts */
  draftPick: z
    .object({
      by: z.enum(["user", "code"]),
      index: z.number().int().positive(),
      candidates: z.number().int().positive(),
      /** Which way into the chapter this draft took; the next chapters avoid it */
      angle: z.number().int().nonnegative().optional(),
    })
    .optional(),
  warnings: z.array(z.string()).default([]),
  recordedAt: z.string(),
});

export type LintIssueCode = z.infer<typeof LintIssueCodeSchema>;
export type LintIssue = z.infer<typeof LintIssueSchema>;
export type StyleLintReport = z.infer<typeof StyleLintReportSchema>;
export type EngagementIssueType = z.infer<typeof EngagementIssueTypeSchema>;
export type CriticReview = z.infer<typeof CriticReviewSchema>;
export type ChapterReviewLog = z.infer<typeof ChapterReviewLogSchema>;

export function countElevationIssues(review?: CriticReview): number {
  if (!review?.engagementIssues || review.engagementIssues.length === 0) return 0;
  return review.engagementIssues.filter((e) => ELEVATION_ENGAGEMENT_ISSUE_TYPES.has(e.type)).length;
}

export function hasElevationTargets(review?: CriticReview): boolean {
  return countElevationIssues(review) > 0;
}
