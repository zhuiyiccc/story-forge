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

export const ChapterReviewLogSchema = z.object({
  chapterNumber: z.number().int().positive(),
  title: z.string(),
  attempts: z.number().int().positive(),
  /** The text check of the archived chapter; its score is the chapter's score */
  lint: StyleLintReportSchema,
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
export type ChapterReviewLog = z.infer<typeof ChapterReviewLogSchema>;
