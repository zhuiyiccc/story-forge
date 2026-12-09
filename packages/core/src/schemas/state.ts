import { z } from "zod";
import {
  BookOutlineSchema,
  EmotionalBeatSchema,
  EndingTypeSchema,
  OpeningTypeSchema,
  VolumeOutlineSchema,
} from "./outline.js";

export const CharacterGenderSchema = z.enum(["male", "female", "unknown"]);

export const CharacterStatusSchema = z.enum([
  "alive",
  "injured",
  "missing",
  "dead",
  "captured",
]);

export const CharacterStateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  gender: CharacterGenderSchema.default("unknown"),
  aliases: z.array(z.string()).default([]),
  role: z.enum(["protagonist", "major", "supporting", "antagonist", "minor"]),
  status: CharacterStatusSchema.default("alive"),
  location: z.string().min(1),
  personalityCore: z.string().min(1),
  speechStyle: z.string().min(1),
  voiceSamples: z.array(z.string().min(1)).min(1).max(3),
  currentGoal: z.string().min(1),
  inventory: z.array(z.string()).default([]),
  knownFacts: z.array(z.string()).default([]),
  relationships: z.record(z.string(), z.string()).default({}),
  lastAppearedChapter: z.number().int().nonnegative().default(0),
});

export const ForeshadowingItemSchema = z.object({
  id: z.string().min(1),
  plantedChapter: z.number().int().positive(),
  summary: z.string().min(1),
  clues: z.array(z.string().min(1)).min(1),
  status: z.enum(["open", "hinted", "resolved", "abandoned"]),
  targetResolveVolume: z.number().int().positive().optional(),
  resolvedChapter: z.number().int().positive().optional(),
  resolutionNote: z.string().optional(),
});

export const TimelineStateSchema = z.object({
  currentDay: z.number().int().positive().default(1),
  timeOfDay: z.string().min(1).default("清晨"),
  seasonOrDate: z.string().min(1).default("深秋"),
  recentEvents: z
    .array(
      z.object({
        chapter: z.number().int().positive(),
        day: z.number().int().positive(),
        event: z.string().min(1),
      }),
    )
    .default([]),
});

export const ChapterSummarySchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  wordCount: z.number().int().positive(),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  emotionalBeat: EmotionalBeatSchema.optional(),
  conflictPattern: z.string().min(1),
  summary: z.string().min(1).max(600),
  keyEvents: z.array(z.string().min(1)).min(1).max(8),
  unresolvedThreads: z.array(z.string()).default([]),
  closingScenePattern: z.string().optional(),
});

export const VolumeSummarySchema = z.object({
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  chapterRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  summary: z.string().min(1),
  majorConsequences: z.array(z.string()).default([]),
});

export const StateExtractionDiffSchema = z.object({
  chapterSummary: z.object({
    summary: z.string().min(1).max(600),
    keyEvents: z.array(z.string().min(1)).min(1).max(8),
    unresolvedThreads: z.array(z.string()).default([]),
    closingScenePattern: z.string().optional(),
  }),
  characterUpdates: z
    .array(
      z.object({
        id: z.string().min(1),
        status: CharacterStatusSchema.optional(),
        location: z.string().optional(),
        currentGoal: z.string().optional(),
        inventoryAdd: z.array(z.string()).default([]),
        inventoryRemove: z.array(z.string()).default([]),
        knownFactsAdd: z.array(z.string()).default([]),
        relationshipUpdates: z.record(z.string(), z.string()).default({}),
      }),
    )
    .default([]),
  newCharacters: z
    .array(CharacterStateSchema.omit({ lastAppearedChapter: true }))
    .default([]),
  newForeshadowing: z
    .array(
      z.object({
        summary: z.string().min(1),
        clues: z.array(z.string().min(1)).min(1),
        targetResolveVolume: z.number().int().positive().optional(),
      }),
    )
    .max(2)
    .default([]),
  foreshadowingUpdates: z
    .array(
      z.object({
        id: z.string().min(1),
        status: z.enum(["hinted", "resolved", "abandoned"]),
        clueAdd: z.string().optional(),
        resolutionNote: z.string().optional(),
      }),
    )
    .default([]),
  timelineAdvance: z.object({
    daysElapsed: z.number().int().min(0).default(0),
    newTimeOfDay: z.string().min(1),
    majorEventNote: z.string().optional(),
  }),
});

export const InitialProjectBundleSchema = z.object({
  worldMarkdown: z.string().min(50),
  styleGuideMarkdown: z.string().min(50),
  bookOutline: BookOutlineSchema,
  firstVolumeOutline: VolumeOutlineSchema,
  initialCharacters: z.array(CharacterStateSchema).min(2),
  initialTimeline: TimelineStateSchema.omit({ recentEvents: true }),
  whitelistEntities: z.array(z.string()).default([]),
});

export type CharacterGender = z.infer<typeof CharacterGenderSchema>;
export type CharacterStatus = z.infer<typeof CharacterStatusSchema>;
export type CharacterState = z.infer<typeof CharacterStateSchema>;
export type ForeshadowingItem = z.infer<typeof ForeshadowingItemSchema>;
export type TimelineState = z.infer<typeof TimelineStateSchema>;
export type ChapterSummary = z.infer<typeof ChapterSummarySchema>;
export type VolumeSummary = z.infer<typeof VolumeSummarySchema>;
export type StateExtractionDiff = z.infer<typeof StateExtractionDiffSchema>;
export type InitialProjectBundle = z.infer<typeof InitialProjectBundleSchema>;
