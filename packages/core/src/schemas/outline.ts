import { z } from "zod";
import { NarrativeModeSchema } from "./config.js";

export const StoryProposalSchema = z.object({
  id: z.string().min(1),
  angleLabel: z.string().min(1),
  suggestedTitle: z.string().min(1),
  suggestedGenre: z.string().min(1),
  recommendedNarrativeMode: NarrativeModeSchema.default("engaging_plot"),
  hookPitch: z.string().min(1),
  worldFlavor: z.string().min(1),
  protagonistSetup: z.string().min(1),
  conflictAndRevealStrategy: z.string().min(1),
  openingThreeChapters: z.array(z.string().min(1)).min(1).max(3),
  volumeArcs: z.array(z.string().min(1)).min(1).max(10),
  toneKeywords: z.array(z.string().min(1)).min(2).max(6),
});

export const StoryProposalBatchSchema = z.object({
  proposals: z.array(StoryProposalSchema).min(2).max(4),
});

export const OpeningTypeSchema = z.enum([
  "action",
  "dialogue",
  "detail",
  "consequence",
  "tension",
]);

export const EndingTypeSchema = z.enum([
  "hook_dialogue",
  "freeze_action",
  "reveal",
  "reversal",
  "quiet_aftermath",
]);

export const EmotionalBeatSchema = z.enum([
  "buildup",        // 蓄压/铺垫/受阻
  "payoff",         // 阶段性反杀/解气突破
  "reversal",       // 意外反转/危机升级
  "breather",       // 人物温情/日常缓冲
  "climax_closure", // 卷高潮正面清算与收束
]);

export const BookOutlineVolumeSchema = z.object({
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  chapterRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  goal: z.string().min(1),
  climax: z.string().min(1),
  keyTurningPoint: z.string().min(1),
});

export const BookOutlineSchema = z.object({
  premise: z.string().min(1),
  theme: z.string().min(1),
  protagonistArc: z.string().min(1),
  endingAnchor: z.string().min(1),
  volumes: z.array(BookOutlineVolumeSchema).min(1),
});

export const BookOutlineSagaExtensionSchema = z.object({
  updatedProtagonistArc: z.string().optional(),
  updatedEndingAnchor: z.string().optional(),
  newVolumes: z.array(BookOutlineVolumeSchema).min(1).max(10),
});

export const VolumeOutlineSchema = z.object({
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  mainConflict: z.string().min(1),
  milestones: z.array(
    z.object({
      targetChapter: z.number().int().positive(),
      event: z.string().min(1),
      mustResolveForeshadowing: z.array(z.string()).default([]),
    }),
  ),
  chapterSketches: z
    .array(
      z.object({
        chapterNumber: z.number().int().positive(),
        workingTitle: z.string().min(1),
        summary: z.string().min(1),
        conflictPattern: z.string().min(1),
      }),
    )
    .min(1),
});

export const ChapterBeatSchema = z.object({
  order: z.number().int().positive(),
  sceneLocation: z.string().min(1),
  characters: z.array(z.string().min(1)).min(1),
  action: z.string().min(1),
  obstacle: z.string().optional(),
  turn: z.string().optional(),
  subtext: z.string().optional(),
  delta: z.string().min(6),
});

export const ChapterBeatsSchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  povCharacter: z.string().min(1),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  emotionalBeat: EmotionalBeatSchema.default("buildup"),
  conflictPattern: z.string().min(1),
  openingBridge: z.string().optional(),
  coreConflict: z.string().optional(),
  protagonistGoal: z.string().optional(),
  midChapterTurn: z.string().optional(),
  payoffPoint: z.string().optional(),
  chapterHook: z.string().optional(),
  forbiddenClosingMotifs: z.array(z.string()).default([]),
  featuredCharacters: z.array(z.string().min(1)).min(1),
  beats: z.array(ChapterBeatSchema).min(3).max(5),
  contextGrounding: z.array(z.string().min(1)).optional(),
  doNotRecap: z.array(z.string().min(1)).min(1),
  secretsDoNotRevealYet: z.array(z.string()).default([]),
  foreshadowingToPlant: z.array(z.string()).default([]),
  foreshadowingToAdvanceOrResolve: z.array(z.string()).default([]),
  targetWordRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
});

export const ArcAuditReportSchema = z.object({
  auditedAtChapter: z.number().int().positive(),
  driftAssessment: z.enum(["on_track", "minor_drift", "major_drift"]),
  summary: z.string().min(1),
  overdueForeshadowingIds: z.array(z.string()).default([]),
  foreshadowingIdsToClose: z
    .array(
      z.object({
        id: z.string().min(1),
        status: z.enum(["resolved", "abandoned"]),
        reason: z.string().min(1),
      }),
    )
    .default([]),
  repeatedPatternsWarning: z.array(z.string()).default([]),
  bannedConflictPatterns: z.array(z.string()).default([]),
  pacingAdjustments: z.array(z.string()).default([]),
  updatedUpcomingSketches: z
    .array(
      z.object({
        chapterNumber: z.number().int().positive(),
        workingTitle: z.string().min(1),
        summary: z.string().min(1),
        conflictPattern: z.string().min(1),
      }),
    )
    .default([]),
});

export type StoryProposal = z.infer<typeof StoryProposalSchema>;
export type StoryProposalBatch = z.infer<typeof StoryProposalBatchSchema>;
export type OpeningType = z.infer<typeof OpeningTypeSchema>;
export type EndingType = z.infer<typeof EndingTypeSchema>;
export type EmotionalBeat = z.infer<typeof EmotionalBeatSchema>;
export type BookOutlineVolume = z.infer<typeof BookOutlineVolumeSchema>;
export type BookOutline = z.infer<typeof BookOutlineSchema>;
export type BookOutlineSagaExtension = z.infer<typeof BookOutlineSagaExtensionSchema>;
export type VolumeOutline = z.infer<typeof VolumeOutlineSchema>;
export type ChapterBeat = z.infer<typeof ChapterBeatSchema>;
export type ChapterBeats = z.infer<typeof ChapterBeatsSchema>;
export type ArcAuditReport = z.infer<typeof ArcAuditReportSchema>;
