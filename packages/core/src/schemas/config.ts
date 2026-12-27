import { z } from "zod";

export const ModelRouteSchema = z.object({
  provider: z.string().default("deepseek"),
  model: z.string().min(1),
  thinking: z.boolean().default(false),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().positive().default(8192),
});

export const ProviderConfigSchema = z.object({
  baseURL: z.string().url(),
  apiKeyEnv: z.string().default("DEEPSEEK_API_KEY"),
  pricingPer1M: z
    .object({
      inputCacheHit: z.number().nonnegative(),
      inputCacheMiss: z.number().nonnegative(),
      output: z.number().nonnegative(),
    })
    .optional(),
});

export const AntiRepetitionConfigSchema = z.object({
  lineEditorMode: z.enum(["surgical", "always", "off"]).default("surgical"),
  maxSafeTrimRatio: z.number().min(0.05).max(0.6).default(0.25),
  maxSafeExpandRatio: z.number().min(0).max(0.5).default(0.12),
  rollingBanWindowChapters: z.number().int().min(1).max(20).default(5),
  rollingBanTopK: z.number().int().min(0).max(50).default(18),
  intraNgramMaxCount: z.number().int().min(2).max(10).default(2),
  crossChapterJaccardLimit: z.number().min(0.3).max(0.95).default(0.65),
  maxTellingPer1kChars: z.number().positive().default(2.5),
  maxExpositionWallChars: z.number().int().min(120).default(260),
  tier1HardBanLimit: z.number().int().min(0).default(0),
  tier2BudgetPerChapter: z.number().int().min(0).default(3),
  microTicBudgetPerChapter: z.number().int().min(1).default(6),
  endingEchoWindowChapters: z.number().int().min(1).max(20).default(10),
  extraBannedPhrases: z.array(z.string()).default([]),
  customWhitelistEntities: z.array(z.string()).default([]),
});

export const AntiDrynessConfigSchema = z.object({
  minWordsPerBeat: z.number().int().min(150).default(380),
  maxConsecutiveShortSentences: z.number().int().min(4).default(8),
  maxSingleLectureDialogueChars: z.number().int().min(100).default(200),
});

export const NarrativeModeSchema = z.enum([
  "engaging_plot",
  "high_payoff",
  "literary_suspense",
]);

export const OutlinerBakeoffModeSchema = z.enum(["off", "key_chapters", "always"]);

export const KeyChapterWriterUpgradeSchema = z.enum([
  "off",
  "explicit_route",
  "auto_pro",
]);

export const AutonomyModeSchema = z.enum([
  "director_every_chapter", // L2 精雕导演模式：每章细纲后暂停等待拍板
  "director_key_chapters",  // L3 关键章导演模式（推荐）：开篇/里程碑/卷高潮停在细纲等待拍板，普通章连跑
  "full_auto",              // L4 全自动巡航模式：连续自动推进（依靠信息隔离与状态契约兜底）
]);

export const DraftWorkflowSchema = z.enum(["classic", "pick"]);

export const CraftStrategyConfigSchema = z.object({
  /** Writing autonomy level: L2 per-chapter director, L3 key-chapter director (recommended), or L4 full auto */
  autonomyMode: AutonomyModeSchema.default("director_key_chapters"),
  /** Two-angle low-cost Outliner bake-off before expanding full L3 beats */
  outlinerBakeoff: OutlinerBakeoffModeSchema.default("key_chapters"),
  /** Model upgrade strategy when drafting/revising key chapters (Golden 3, milestones, volume climax) */
  keyChapterWriterUpgrade: KeyChapterWriterUpgradeSchema.default("explicit_route"),
  /** classic: one draft, reviewed and repaired. pick: several drafts from a start/end frame, the reader picks one */
  draftWorkflow: DraftWorkflowSchema.default("classic"),
  draftCandidates: z.number().int().min(2).max(5).default(3),
});

export const StyleConfigSchema = z.object({
  pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
  narrativeMode: NarrativeModeSchema.default("engaging_plot"),
  targetWords: z
    .object({
      min: z.number().int().min(800).default(2000),
      ideal: z.number().int().min(1000).default(2600),
      max: z.number().int().min(1200).default(3400),
    })
    .prefault({}),
  antiRepetition: AntiRepetitionConfigSchema.prefault({}),
  antiDryness: AntiDrynessConfigSchema.prefault({}),
  craft: CraftStrategyConfigSchema.prefault({}),
});

export const NovelConfigSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  genre: z.string().min(1),
  premise: z.string().min(1),
  targetTotalChapters: z.number().int().min(3).max(2000).default(60),
  chaptersPerVolume: z.number().int().min(3).max(100).default(20),
  serialMode: z.enum(["fixed", "ongoing"]).default("fixed"),
  sagaHorizonVolumes: z.number().int().min(2).max(10).default(4),
  snapshotRetentionChapters: z.number().int().min(5).max(200).default(25),
  auditIntervalChapters: z.number().int().min(3).max(15).default(5),
  volumeClosingWindow: z.number().int().min(1).max(3).default(1),
  openEnding: z.boolean().default(false),
  providers: z.record(z.string(), ProviderConfigSchema),
  models: z.object({
    architect: ModelRouteSchema,
    outliner: ModelRouteSchema,
    writer: ModelRouteSchema,
    writerKeyChapter: ModelRouteSchema.optional(),
    critic: ModelRouteSchema,
    lineEditor: ModelRouteSchema,
    archivist: ModelRouteSchema,
    auditor: ModelRouteSchema,
    assistant: ModelRouteSchema.optional(),
  }),
  limits: z
    .object({
      maxRewritesPerChapter: z.number().int().min(0).max(4).default(2),
      maxBudgetUsd: z.number().positive().default(10),
      requestTimeoutMs: z.number().int().min(10_000).default(120_000),
      maxApiRetries: z.number().int().min(0).max(8).default(4),
    })
    .prefault({}),
  style: StyleConfigSchema.prefault({}),
});

export type ModelRoute = z.infer<typeof ModelRouteSchema>;
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;
export type AntiRepetitionConfig = z.infer<typeof AntiRepetitionConfigSchema>;
export type AntiDrynessConfig = z.infer<typeof AntiDrynessConfigSchema>;
export type NarrativeMode = z.infer<typeof NarrativeModeSchema>;
export type OutlinerBakeoffMode = z.infer<typeof OutlinerBakeoffModeSchema>;
export type KeyChapterWriterUpgrade = z.infer<typeof KeyChapterWriterUpgradeSchema>;
export type AutonomyMode = z.infer<typeof AutonomyModeSchema>;
export type CraftStrategyConfig = z.infer<typeof CraftStrategyConfigSchema>;
export type StyleConfig = z.infer<typeof StyleConfigSchema>;
export type NovelConfig = z.infer<typeof NovelConfigSchema>;
export type AgentRole = keyof NovelConfig["models"];

export interface CreateDefaultConfigOptions {
  slug: string;
  title: string;
  genre: string;
  premise: string;
  targetTotalChapters?: number;
  chaptersPerVolume?: number;
  serialMode?: "fixed" | "ongoing";
  pov?: "third_limited" | "first_person";
  narrativeMode?: NarrativeMode;
  baseURL?: string;
  fastModel?: string;
  writerModel?: string;
  writerThinking?: boolean;
  proModel?: string;
  maxBudgetUsd?: number;
}

export function createDefaultNovelConfig(
  opts: CreateDefaultConfigOptions,
): NovelConfig {
  const fastModel = opts.fastModel ?? "deepseek-chat";
  const writerModel = opts.writerModel ?? fastModel;
  const isWriterThinking = opts.writerThinking ?? writerModel.includes("reasoner");
  const proModel = opts.proModel ?? "deepseek-reasoner";
  const isProThinking = proModel.includes("reasoner");

  return NovelConfigSchema.parse({
    slug: opts.slug,
    title: opts.title,
    genre: opts.genre,
    premise: opts.premise,
    targetTotalChapters: opts.targetTotalChapters ?? 60,
    chaptersPerVolume: opts.chaptersPerVolume ?? 20,
    serialMode: opts.serialMode ?? "fixed",
    sagaHorizonVolumes: 4,
    snapshotRetentionChapters: 25,
    auditIntervalChapters: 5,
    volumeClosingWindow: 1,
    openEnding: false,
    providers: {
      deepseek: {
        baseURL: opts.baseURL ?? "https://api.deepseek.com",
        apiKeyEnv: "DEEPSEEK_API_KEY",
        pricingPer1M: {
          inputCacheHit: 0.028,
          inputCacheMiss: 0.27,
          output: 1.1,
        },
      },
    },
    models: {
      architect: {
        provider: "deepseek",
        model: proModel,
        thinking: isProThinking,
        temperature: isProThinking ? undefined : 0.7,
        maxTokens: isProThinking ? 24576 : 8192,
      },
      outliner: {
        provider: "deepseek",
        model: fastModel,
        thinking: false,
        temperature: 0.65,
        maxTokens: 8192,
      },
      writer: {
        provider: "deepseek",
        model: writerModel,
        thinking: isWriterThinking,
        temperature: isWriterThinking ? undefined : 0.85,
        maxTokens: isWriterThinking ? 16384 : 8192,
      },
      critic: {
        provider: "deepseek",
        model: proModel,
        thinking: isProThinking,
        temperature: isProThinking ? undefined : 0.3,
        maxTokens: isProThinking ? 24576 : 4096,
      },
      lineEditor: {
        provider: "deepseek",
        model: fastModel,
        thinking: false,
        temperature: 0.55,
        maxTokens: 8192,
      },
      archivist: {
        provider: "deepseek",
        model: fastModel,
        thinking: false,
        temperature: 0.2,
        maxTokens: 6144,
      },
      auditor: {
        provider: "deepseek",
        model: proModel,
        thinking: isProThinking,
        temperature: isProThinking ? undefined : 0.4,
        maxTokens: isProThinking ? 16384 : 4096,
      },
    },
    limits: {
      maxRewritesPerChapter: 2,
      maxBudgetUsd: opts.maxBudgetUsd ?? 10,
      requestTimeoutMs: 120_000,
      maxApiRetries: 4,
    },
    style: {
      pov: opts.pov ?? "third_limited",
      narrativeMode: opts.narrativeMode ?? "engaging_plot",
    },
  });
}
export type DraftWorkflow = z.infer<typeof DraftWorkflowSchema>;
