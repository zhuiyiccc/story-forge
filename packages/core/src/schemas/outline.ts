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
  openingThreeChapters: z
    .array(z.string().min(1))
    .min(1)
    .transform((arr) => arr.slice(0, 3)),
  volumeArcs: z
    .array(z.string().min(1))
    .min(1)
    .transform((arr) => arr.slice(0, 10)),
  toneKeywords: z
    .array(z.string().min(1))
    .min(1)
    .transform((arr) => arr.slice(0, 6)),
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
  "climax_closure", // 卷高潮正面决胜与收束
]);

export const BeatWeightSchema = z.enum(["brief", "normal", "spotlight"]);

export const BEAT_WEIGHT_LABELS: Record<z.infer<typeof BeatWeightSchema>, string> = {
  brief: "快切过渡",
  normal: "常规展开",
  spotlight: "重点特写",
};

export const HookTypeSchema = z.enum([
  "cognitive_twist",
  "reward_tease",
  "relational_shift",
  "dilemma",
  "escalation",
  "lingering_aftermath",
]);

export const HOOK_TYPE_LABELS: Record<z.infer<typeof HookTypeSchema>, string> = {
  cognitive_twist: "认知反转/信息颠覆",
  reward_tease: "收获或破局临门一脚",
  relational_shift: "人物关系/立场异动",
  dilemma: "两难抉择/进退取舍",
  escalation: "局势升级/新变数逼近",
  lingering_aftermath: "余韵留白/暗涌回味",
};

export const ResolutionTypeSchema = z.enum([
  "force_suppression",      // 正面硬实力压制破局
  "power_breakthrough",     // 能力/境界/技能突破破局
  "tactical_trap",          // 设局反制/战术陷阱
  "faction_leverage",       // 势力借势/多方博弈借力
  "evidence_rule_check",    // 实证揭露/规则机制反制
  "unseen_deterrence",      // 信息差威慑/气势震慑
  "cost_sacrifice",         // 代价置换/险中求胜
  "stealth_infiltration",   // 潜行奇袭/暗线夺取
  "negotiation_deal",       // 谈判协商/条件破局
  "intellect_breakthrough", // 智谋破解/技术与洞察突破
]);

export const RESOLUTION_TYPE_LABELS: Record<z.infer<typeof ResolutionTypeSchema>, string> = {
  force_suppression: "正面硬实力压制",
  power_breakthrough: "能力突破/机制克制",
  tactical_trap: "设局反制/战术破局",
  faction_leverage: "阵营借势/多方博弈",
  evidence_rule_check: "实证揭露/规则反制",
  unseen_deterrence: "信息差威慑/气势压制",
  cost_sacrifice: "代价置换/险中求胜",
  stealth_infiltration: "潜行奇袭/暗线夺取",
  negotiation_deal: "谈判协商/条件破局",
  intellect_breakthrough: "智谋破解/技术与洞察突破",
};

export const LedgerDeltaSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  owner: z.string().optional(),
  unit: z.string().default(""),
  currentDelta: z.number().default(0),
  occupiedDelta: z.number().optional(),
  maxDelta: z.number().optional(),
  initializeAt: z
    .object({
      current: z.number(),
      occupied: z.number().optional(),
      max: z.number().optional(),
    })
    .optional(),
  aliases: z.array(z.string().min(1)).optional(),
  reason: z.string().min(1),
});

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
        resolutionType: ResolutionTypeSchema.optional(),
      }),
    )
    // Empty in the pick workflow, where each chapter's course is chosen when it is written
    .default([]),
});

/** The classic workflow plans every chapter of a volume up front. */
export const requireChapterSketches = (
  outline: { chapterSketches: unknown[] },
  ctx: z.RefinementCtx,
  path: PropertyKey[] = [],
) => {
  if (outline.chapterSketches.length === 0) {
    ctx.addIssue({ code: "custom", path: [...path, "chapterSketches"], message: "chapterSketches 不能为空" });
  }
};

export const ChapterAngleOptionSchema = z.object({
  angleName: z.string().min(1),
  coreHook: z.string().min(1),
  spotlightIdea: z.string().min(1),
  emotionalShift: z.string().min(1),
  endingHookIdea: z.string().min(1),
  strengthsAndRisks: z.string().min(1),
});

export const ChapterAngleBakeoffSchema = z.object({
  options: z.tuple([ChapterAngleOptionSchema, ChapterAngleOptionSchema]),
  selectedIndex: z.union([z.literal(0), z.literal(1)]),
  selectionReason: z.string().min(1),
});

export const ChapterBeatSchema = z.object({
  order: z.number().int().positive(),
  weight: BeatWeightSchema.optional(),
  sceneLocation: z.string().min(1),
  characters: z.array(z.string().min(1)).min(1),
  action: z.string().min(1),
  obstacle: z.string().optional(),
  turn: z.string().optional(),
  subtext: z.string().optional(),
  delta: z.string().min(1),
});

export const ChapterStateContractSchema = z.object({
  /** Protagonist / POV location at the end of this chapter */
  endLocation: z.string().min(1),
  /** Whether this chapter intentionally transitions to a new location or jumps time */
  allowsSceneJump: z.boolean().default(false),
  /** Whether chapter ending stays aligned with next chapter sketch or explicitly requests next sketch replan */
  nextChapterHandoffStatus: z.enum(["aligned", "replan_next_sketch"]).default("aligned"),
  /** Concise handoff explanation for next chapter (or why next chapter should adapt) */
  handoffNote: z.string().min(1),
  /** Key verifiable deliverables fulfilled by this chapter */
  requiredDeliverables: z.array(z.string().min(1)).default([]),
});

/** Where a countable, plot-relevant prop is after each beat that moves it. */
export const PropTrackSchema = z.object({
  item: z.string().min(1),
  unit: z.string().default("件"),
  states: z
    .array(
      z.object({
        /** 0 = chapter opening */
        afterBeat: z.number().int().nonnegative(),
        /** Every place or holder, including props handed to other characters */
        holdings: z.array(
          z.object({ place: z.string().min(1), count: z.number().int().nonnegative() }),
        ),
        /** Newly found (+) or destroyed (-) units since the previous state; transfers are 0 */
        totalChange: z.number().int().default(0),
      }),
    )
    .min(1),
});
export type PropTrack = z.infer<typeof PropTrackSchema>;

/** Two statements in the outline that cannot both hold. */
export const OutlineConflictSchema = z.object({
  beatOrders: z.array(z.number().int()).default([]),
  problem: z.string().min(1),
  fix: z.string().min(1),
});
export type OutlineConflict = z.infer<typeof OutlineConflictSchema>;

export const ChapterBeatsSchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  povCharacter: z.string().min(1),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  emotionalBeat: EmotionalBeatSchema.default("buildup"),
  emotionalArc: z.string().optional(),
  premiseEcho: z.string().optional(),
  hookType: HookTypeSchema.optional(),
  resolutionType: ResolutionTypeSchema.optional(),
  conflictPattern: z.string().min(1),
  openingBridge: z.string().optional(),
  coreConflict: z.string().optional(),
  protagonistGoal: z.string().optional(),
  midChapterTurn: z.string().optional(),
  payoffPoint: z.string().optional(),
  chapterHook: z.string().optional(),
  /** What happens out of the protagonist's sight, for later chapters to pick up */
  offstage: z.string().optional(),
  /** Fact changes the author approved by choosing this direction */
  agreedChanges: z.array(z.string()).optional(),
  chapterContract: ChapterStateContractSchema.optional(),
  forbiddenClosingMotifs: z.array(z.string()).default([]),
  featuredCharacters: z.array(z.string().min(1)).min(1),
  retiredAntagonistIds: z.array(z.string().min(1)).optional(),
  plannedLedgerDeltas: z.array(LedgerDeltaSchema).optional(),
  propTracks: z.array(PropTrackSchema).optional(),
  /** Contradictions still reported after the repair pass; the Writer is told how to resolve them */
  unresolvedConflicts: z.array(OutlineConflictSchema).optional(),
  beats: z
    .array(ChapterBeatSchema)
    .min(2)
    .max(6, "节拍超过 6 拍上限，请合并相邻的次要节拍，并保留最后一拍的章末钩子"),
  contextGrounding: z.array(z.string().min(1)).optional(),
  doNotRecap: z.array(z.string().min(1)).default([]),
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
        resolutionType: ResolutionTypeSchema.optional(),
      }),
    )
    .default([]),
});

export type StoryProposal = z.infer<typeof StoryProposalSchema>;
export type StoryProposalBatch = z.infer<typeof StoryProposalBatchSchema>;
export type OpeningType = z.infer<typeof OpeningTypeSchema>;
export type EndingType = z.infer<typeof EndingTypeSchema>;
export type EmotionalBeat = z.infer<typeof EmotionalBeatSchema>;
export type BeatWeight = z.infer<typeof BeatWeightSchema>;
export type HookType = z.infer<typeof HookTypeSchema>;
export type ResolutionType = z.infer<typeof ResolutionTypeSchema>;
export type LedgerDelta = z.infer<typeof LedgerDeltaSchema>;
export type BookOutlineVolume = z.infer<typeof BookOutlineVolumeSchema>;
export type BookOutline = z.infer<typeof BookOutlineSchema>;
export type BookOutlineSagaExtension = z.infer<typeof BookOutlineSagaExtensionSchema>;
export type VolumeOutline = z.infer<typeof VolumeOutlineSchema>;
export type ChapterAngleOption = z.infer<typeof ChapterAngleOptionSchema>;
export type ChapterAngleBakeoff = z.infer<typeof ChapterAngleBakeoffSchema>;
export type ChapterBeat = z.infer<typeof ChapterBeatSchema>;
export type ChapterStateContract = z.infer<typeof ChapterStateContractSchema>;
export type ChapterBeats = z.infer<typeof ChapterBeatsSchema>;
export type ArcAuditReport = z.infer<typeof ArcAuditReportSchema>;
