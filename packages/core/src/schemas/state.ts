import { z } from "zod";
import {
  BookOutlineSchema,
  EmotionalBeatSchema,
  EndingTypeSchema,
  HookTypeSchema,
  LedgerDeltaSchema,
  OpeningTypeSchema,
  ResolutionTypeSchema,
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

export const DirectorNoteScopeSchema = z.enum(["global", "volume", "chapter"]);

export const DirectorNoteSchema = z.object({
  id: z.string().min(1),
  scope: DirectorNoteScopeSchema,
  targetVolume: z.number().int().positive().optional(),
  targetChapter: z.number().int().positive().optional(),
  content: z.string().min(1),
  status: z.enum(["active", "consumed", "archived"]).default("active"),
  createdAt: z.string(),
  consumedAtChapter: z.number().int().positive().optional(),
});

export const CanonicalFactCategorySchema = z.enum([
  "timeline",
  "number",
  "rule",
  "identity",
  "item_custody",
  "location",
]);

export const CanonicalFactSchema = z.object({
  id: z.string().min(1),
  category: CanonicalFactCategorySchema.default("number"),
  fact: z.string().min(1),
  sourceChapter: z.number().int().nonnegative(),
  status: z.enum(["active", "superseded", "expired"]).default("active"),
  supersededNote: z.string().optional(),
  pinned: z.boolean().optional(),
  entities: z.array(z.string()).optional(),
  expiresAtChapter: z.number().int().positive().optional(),
  expiresAtDay: z.number().int().positive().optional(),
});

export const CharacterActivityStateSchema = z.enum(["active", "dormant", "retired"]);

export const AntagonistTierSchema = z.enum(["minion", "elite", "boss"]);

export const AntagonistLifecycleSchema = z.enum(["active", "must_retire", "retired"]);

export const AntagonistClashOutcomeSchema = z.enum([
  "antagonist_won",
  "stalemate",
  "antagonist_defeated",
  "antagonist_retired",
]);

export const CharacterStateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  gender: CharacterGenderSchema.default("unknown"),
  aliases: z.array(z.string()).default([]),
  role: z.enum(["protagonist", "major", "supporting", "antagonist", "minor"]),
  status: CharacterStatusSchema.default("alive"),
  statusChangedAtChapter: z.number().int().nonnegative().optional(),
  activityState: CharacterActivityStateSchema.optional(),
  antagonistTier: AntagonistTierSchema.optional(),
  confrontationCount: z.number().int().nonnegative().optional(),
  defeatCount: z.number().int().nonnegative().optional(),
  antagonistLifecycle: AntagonistLifecycleSchema.optional(),
  faction: z.string().optional(),
  location: z.string().min(1),
  personalityCore: z.string().min(1),
  speechStyle: z.string().min(1),
  voiceSamples: z.array(z.string().min(1)).min(1).max(3),
  currentGoal: z.string().min(1),
  /** What they currently fear, misread or hide, in free words */
  inner: z.string().optional(),
  /** Events that changed who they are; personalityCore and speechStyle follow these */
  growth: z
    .array(z.object({ chapter: z.number().int().positive(), cause: z.string().min(1), change: z.string().min(1) }))
    .optional(),
  inventory: z.array(z.string()).default([]),
  archivedItems: z.array(z.string()).optional(),
  coreFacts: z.array(z.string()).optional(),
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
  hookType: HookTypeSchema.optional(),
  resolutionType: ResolutionTypeSchema.optional(),
  conflictPattern: z.string().min(1),
  summary: z.string().min(1).max(600),
  keyEvents: z.array(z.string().min(1)).min(1).max(8),
  unresolvedThreads: z.array(z.string()).default([]),
  closingScenePattern: z.string().optional(),
  endingState: z.string().optional(),
});

export const WorldFactionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  stance: z.enum(["ally", "hostile", "neutral", "fallen"]).default("neutral"),
  territory: z.string().default(""),
  powerLevel: z.string().default(""),
  notes: z.string().default(""),
  lastUpdatedVolume: z.number().int().nonnegative().default(1),
});

export const WorldRegionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  controller: z.string().default(""),
  status: z.string().default("active"),
  notes: z.string().default(""),
});

const PropHoldingSchema = z.object({
  /** Person or location holding this share */
  place: z.string().min(1),
  count: z.number().int().nonnegative(),
});

export const PropStateSchema = z.object({
  item: z.string().min(1),
  unit: z.string().default("件"),
  holdings: z.array(PropHoldingSchema).default([]),
  updatedAtChapter: z.number().int().nonnegative(),
});

/** End-of-chapter whereabouts of a countable prop, as told by the prose */
export const PropReportSchema = PropStateSchema.omit({ updatedAtChapter: true }).extend({
  gained: z.number().int().nonnegative().default(0),
  lost: z.number().int().nonnegative().default(0),
});

export const NumericResourceEntrySchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  owner: z.string().optional(),
  unit: z.string().default(""),
  current: z.number(),
  occupied: z.number().optional(),
  max: z.number().optional(),
  aliases: z.array(z.string().min(1)).default([]),
  notes: z.string().optional(),
  lastUpdatedChapter: z.number().int().nonnegative().default(0),
});

export const ReaderPromiseCategorySchema = z.enum([
  "mystery",
  "growth",
  "confrontation",
  "relationship",
  "milestone",
]);

export const ReaderPromiseItemSchema = z.object({
  id: z.string().min(1),
  category: ReaderPromiseCategorySchema.default("milestone"),
  promise: z.string().min(1),
  createdChapter: z.number().int().positive(),
  lastAdvancedChapter: z.number().int().positive(),
  targetWithinChapters: z.number().int().min(2).max(20).default(5),
  status: z.enum(["active", "fulfilled", "retired"]).default("active"),
  fulfilledChapter: z.number().int().positive().optional(),
  fulfillmentNote: z.string().optional(),
});

export const WorldLedgerSchema = z.object({
  currentStage: z.string().default(""),
  protagonistTier: z.string().default(""),
  powerLadderSummary: z.string().default(""),
  factions: z.array(WorldFactionSchema).default([]),
  regions: z.array(WorldRegionSchema).default([]),
  resources: z.array(NumericResourceEntrySchema).optional(),
  readerPromises: z.array(ReaderPromiseItemSchema).optional(),
  props: z.array(PropStateSchema).optional(),
  updatedAtVolume: z.number().int().nonnegative().default(0),
});

export const VolumeWorldProgressionSchema = z.object({
  currentStage: z.string().optional(),
  protagonistTier: z.string().optional(),
  powerLadderSummary: z.string().optional(),
  factionsUpsert: z.array(WorldFactionSchema).optional(),
  regionsUpsert: z.array(WorldRegionSchema).optional(),
  resourcesUpsert: z.array(NumericResourceEntrySchema).optional(),
});

export const VolumeSummarySchema = z.object({
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  chapterRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  summary: z.string().min(1),
  majorConsequences: z.array(z.string()).default([]),
  worldProgression: VolumeWorldProgressionSchema.optional(),
});

export const SagaSummarySchema = z.object({
  sagaNumber: z.number().int().positive(),
  title: z.string().min(1),
  volumeRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  chapterRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  summary: z.string().min(1),
  permanentWorldChanges: z.array(z.string()).default([]),
  keyCharacterArcs: z.array(z.string()).default([]),
});

const ExtractedNewCharacterSchema = CharacterStateSchema.omit({
  lastAppearedChapter: true,
  location: true,
  personalityCore: true,
  speechStyle: true,
  voiceSamples: true,
  currentGoal: true,
}).extend({
  location: z
    .string()
    .default("未知")
    .transform((s) => s.trim() || "未知"),
  personalityCore: z
    .string()
    .default("待观察")
    .transform((s) => s.trim() || "待观察"),
  speechStyle: z
    .string()
    .default("自然克制")
    .transform((s) => s.trim() || "自然克制"),
  voiceSamples: z
    .array(z.string())
    .default([])
    .transform((arr) => {
      const cleaned = arr
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 3);
      return cleaned.length > 0 ? cleaned : ["（暂未收录代表台词）"];
    }),
  currentGoal: z
    .string()
    .default("暂未明确")
    .transform((s) => s.trim() || "暂未明确"),
});

export const StateExtractionDiffSchema = z.object({
  chapterSummary: z.object({
    summary: z
      .string()
      .min(1)
      .transform((s) => (s.length > 600 ? s.slice(0, 600) : s)),
    keyEvents: z
      .array(z.string().min(1))
      .min(1)
      .transform((arr) => arr.slice(0, 8)),
    unresolvedThreads: z.array(z.string()).default([]),
    closingScenePattern: z.string().optional(),
    endingState: z.string().optional(),
  }),
  characterUpdates: z
    .array(
      z.object({
        id: z.string().min(1),
        gender: CharacterGenderSchema.optional(),
        status: CharacterStatusSchema.optional(),
        activityState: CharacterActivityStateSchema.optional(),
        antagonistTier: AntagonistTierSchema.optional(),
        clashOutcome: AntagonistClashOutcomeSchema.optional(),
        faction: z.string().optional(),
        location: z.string().optional(),
        currentGoal: z.string().optional(),
        inventoryAdd: z.array(z.string()).default([]),
        inventoryRemove: z.array(z.string()).default([]),
        coreFactsAdd: z.array(z.string()).optional(),
        coreFactsRemove: z.array(z.string()).optional(),
        inner: z.string().optional(),
        growth: z
          .object({
            cause: z.string().min(1),
            change: z.string().min(1),
            personalityNow: z.string().optional(),
            speechNow: z.string().optional(),
          })
          .nullish(),
        knownFactsAdd: z.array(z.string()).default([]),
        relationshipUpdates: z.record(z.string(), z.string()).default({}),
      }),
    )
    .default([]),
  newCharacters: z.array(ExtractedNewCharacterSchema).default([]),
  newForeshadowing: z
    .array(
      z
        .object({
          summary: z.string().min(1),
          clues: z.array(z.string()).default([]),
          targetResolveVolume: z.number().int().positive().optional(),
        })
        .transform((item) => {
          const cleanedClues = item.clues.map((c) => c.trim()).filter((c) => c.length > 0);
          return {
            ...item,
            clues: cleanedClues.length > 0 ? cleanedClues : [item.summary],
          };
        }),
    )
    .default([])
    .transform((arr) => arr.slice(0, 2)),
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
  canonicalFactsAdd: z
    .array(
      z.object({
        category: CanonicalFactCategorySchema.default("number"),
        fact: z.string().min(1),
        pinned: z.boolean().optional(),
        entities: z.array(z.string()).optional(),
        expiresInChapters: z.number().int().positive().optional(),
        expiresInDays: z.number().int().positive().optional(),
      }),
    )
    .optional()
    .transform((arr) => (arr ? arr.slice(0, 4) : undefined)),
  canonicalFactsSupersede: z
    .array(
      z.object({
        id: z.string().min(1),
        reason: z.string().min(1),
      }),
    )
    .optional(),
  ledgerUpdates: z.array(LedgerDeltaSchema).optional(),
  propReports: z.array(PropReportSchema).optional(),
  worldUpdates: VolumeWorldProgressionSchema.optional(),
  readerPromisesAdd: z
    .array(
      z.object({
        category: ReaderPromiseCategorySchema.default("milestone"),
        promise: z.string().min(1),
        targetWithinChapters: z.number().int().min(2).max(20).default(5),
      }),
    )
    .optional()
    .transform((arr) => (arr ? arr.slice(0, 2) : undefined)),
  readerPromisesUpdate: z
    .array(
      z.object({
        id: z.string().min(1),
        status: z.enum(["advanced", "fulfilled", "retired"]),
        note: z.string().optional(),
      }),
    )
    .optional(),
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
  initialWorldState: WorldLedgerSchema.optional(),
  initialWorldLedger: WorldLedgerSchema.optional(),
  whitelistEntities: z.array(z.string()).default([]),
});

export const StyleReferenceIntensitySchema = z.enum(["subtle", "balanced", "strong"]);

export const StyleReferenceMetricsSchema = z.object({
  wordCount: z.number().int().nonnegative(),
  avgSentenceLength: z.number().nonnegative(),
  shortSentenceRatio: z.number().min(0).max(1),
  dialogueRatio: z.number().min(0).max(1),
  avgParagraphLength: z.number().nonnegative(),
});

export const StyleReferenceSampleSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  excerpt: z.string().min(40).max(4000),
  metrics: StyleReferenceMetricsSchema.optional(),
});

export const StyleReferenceFingerprintSchema = z.object({
  sentenceRhythm: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  dictionTexture: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  dialogueStyle: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  narrativeDistance: z
    .string()
    .min(1)
    .transform((s) => s.trim().slice(0, 300)),
  doList: z
    .array(z.string().min(1).transform((s) => s.trim().slice(0, 160)))
    .default([])
    .transform((arr) => arr.slice(0, 8)),
  avoidList: z
    .array(z.string().min(1).transform((s) => s.trim().slice(0, 160)))
    .default([])
    .transform((arr) => arr.slice(0, 8)),
  source: z.enum(["deterministic", "llm"]).default("deterministic"),
  analyzedAt: z.string(),
});

export const StyleReferenceProfileSchema = z.object({
  enabled: z.boolean().default(false),
  intensity: StyleReferenceIntensitySchema.default("balanced"),
  samples: z.array(StyleReferenceSampleSchema).max(3).default([]),
  fingerprint: StyleReferenceFingerprintSchema.optional(),
  updatedAt: z.string(),
});

export const VoiceCastEntrySchema = z.object({
  voice: z.string().min(1).max(200),
  speed: z.number().min(0.6).max(2.0).optional(),
  instructions: z.string().max(400).optional(),
});

export const VoiceCastConfigSchema = z.object({
  enabled: z.boolean().default(false),
  narratorVoice: z.string().max(200).default(""),
  defaultMaleVoice: z.string().max(200).optional(),
  defaultFemaleVoice: z.string().max(200).optional(),
  characterVoices: z.record(z.string(), VoiceCastEntrySchema).default({}),
  updatedAt: z.string(),
});

export const ContextPinConfigSchema = z.object({
  pinnedFactionIds: z.array(z.string().min(1)).default([]),
  excludedFactionIds: z.array(z.string().min(1)).default([]),
  pinnedCharacterIds: z.array(z.string().min(1)).default([]),
  excludedCharacterIds: z.array(z.string().min(1)).default([]),
  pinnedFactIds: z.array(z.string().min(1)).default([]),
  excludedFactIds: z.array(z.string().min(1)).default([]),
  pinnedForeshadowingIds: z.array(z.string().min(1)).default([]),
  pinnedHistoryChapters: z.array(z.number().int().positive()).default([]),
  includeWorldBible: z.boolean().default(true),
  includeStyleGuide: z.boolean().default(true),
  includeWorldLedger: z.boolean().default(true),
  includeNumericLedger: z.boolean().default(true),
  includePreviousChapterTail: z.boolean().default(true),
  recentSummariesCount: z.number().int().min(0).max(20).default(6),
  customBriefingNote: z.string().max(2000).default(""),
  updatedAt: z.string().default(""),
});

export type ContextPinConfig = z.infer<typeof ContextPinConfigSchema>;

export type StyleReferenceIntensity = z.infer<typeof StyleReferenceIntensitySchema>;
export type StyleReferenceMetrics = z.infer<typeof StyleReferenceMetricsSchema>;
export type StyleReferenceSample = z.infer<typeof StyleReferenceSampleSchema>;
export type StyleReferenceFingerprint = z.infer<typeof StyleReferenceFingerprintSchema>;
export type StyleReferenceProfile = z.infer<typeof StyleReferenceProfileSchema>;
export type VoiceCastEntry = z.infer<typeof VoiceCastEntrySchema>;
export type VoiceCastConfig = z.infer<typeof VoiceCastConfigSchema>;

export type DirectorNoteScope = z.infer<typeof DirectorNoteScopeSchema>;
export type DirectorNote = z.infer<typeof DirectorNoteSchema>;
export type CanonicalFactCategory = z.infer<typeof CanonicalFactCategorySchema>;
export type CanonicalFact = z.infer<typeof CanonicalFactSchema>;
export type CharacterGender = z.infer<typeof CharacterGenderSchema>;
export type CharacterStatus = z.infer<typeof CharacterStatusSchema>;
export type CharacterActivityState = z.infer<typeof CharacterActivityStateSchema>;
export type AntagonistTier = z.infer<typeof AntagonistTierSchema>;
export type AntagonistLifecycle = z.infer<typeof AntagonistLifecycleSchema>;
export type AntagonistClashOutcome = z.infer<typeof AntagonistClashOutcomeSchema>;
export type CharacterState = z.infer<typeof CharacterStateSchema>;
export type ForeshadowingItem = z.infer<typeof ForeshadowingItemSchema>;
export type TimelineState = z.infer<typeof TimelineStateSchema>;
export type ChapterSummary = z.infer<typeof ChapterSummarySchema>;
export type NumericResourceEntry = z.infer<typeof NumericResourceEntrySchema>;
export type ReaderPromiseCategory = z.infer<typeof ReaderPromiseCategorySchema>;
export type ReaderPromiseItem = z.infer<typeof ReaderPromiseItemSchema>;
export type WorldFaction = z.infer<typeof WorldFactionSchema>;
export type WorldRegion = z.infer<typeof WorldRegionSchema>;
export type WorldLedger = z.infer<typeof WorldLedgerSchema>;
export type VolumeWorldProgression = z.infer<typeof VolumeWorldProgressionSchema>;
export type VolumeSummary = z.infer<typeof VolumeSummarySchema>;
export type SagaSummary = z.infer<typeof SagaSummarySchema>;
export type StateExtractionDiff = z.infer<typeof StateExtractionDiffSchema>;
export type InitialProjectBundle = z.infer<typeof InitialProjectBundleSchema>;
export type PropState = z.infer<typeof PropStateSchema>;
export type PropReport = z.infer<typeof PropReportSchema>;
