# 03. 核心数据结构（Zod Schema）与 Prompt 工程规范（v0.18.3）

> 本文档定义系统所有关键数据结构（TypeScript + Zod 规格）、前缀缓存友好型上下文拼装规范、结构化分流自修复管道，以及各核心节点的 Prompt 设计原则，与 `packages/core/src/schemas/` 当前实现保持同步。

---

## 1. 核心设计原则：增量 Diff 优于全量重写

在中长篇连载中，绝对不能让 LLM 每写完一章就重新输出整本 `characters.json` 或 `foreshadowing.json`（到第 40 章角色多起来后极易漏人或篡改旧数据）。
因此，**Archivist 只输出增量变更包（`StateExtractionDiff`）**，由 TypeScript 确定性代码校验并合并到持久化档案中，合并前自动将旧状态快照存至 `state/snapshots/ch-XXX/`。

---

## 2. 核心 Zod Schema 规格

### 2.1 配置与模型路由（`novel.config.yaml`）

```ts
import { z } from "zod";

export const ModelRouteSchema = z.object({
  provider: z.string().default("deepseek"), // 映射到 providers 配置
  model: z.string(),                        // 如 "deepseek-flash" / "deepseek-v4-pro"
  thinking: z.boolean().default(false),     // 是否启用思考模式（按模型支持）
  temperature: z.number().min(0).max(2).optional(), // 思考模式下自动忽略
  maxTokens: z.number().int().positive().default(8192),
});

export const NovelConfigSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  genre: z.string().min(1),                 // 如 "都市悬疑" / "低魔奇幻" / "近未来科幻"
  premise: z.string().min(1),
  targetTotalChapters: z.number().int().min(3).max(2000).default(60),
  chaptersPerVolume: z.number().int().min(3).max(100).default(20),
  serialMode: z.enum(["fixed", "ongoing"]).default("fixed"),
  sagaHorizonVolumes: z.number().int().min(2).max(10).default(4),
  snapshotRetentionChapters: z.number().int().min(5).max(200).default(25),
  auditIntervalChapters: z.number().int().min(3).max(15).default(5),
  volumeClosingWindow: z.number().int().min(1).max(3).default(1),
  openEnding: z.boolean().default(false),

  providers: z.record(z.object({
    baseURL: z.string().url(),
    apiKeyEnv: z.string().default("DEEPSEEK_API_KEY"),
    // 估算单价（USD / 1M tokens），用于本地费用监控与熔断
    pricingPer1M: z.object({
      inputCacheHit: z.number().nonnegative(),
      inputCacheMiss: z.number().nonnegative(),
      output: z.number().nonnegative(),
    }).optional(),
  })),

  models: z.object({
    architect: ModelRouteSchema,
    outliner: ModelRouteSchema,
    writer: ModelRouteSchema,
    critic: ModelRouteSchema,
    lineEditor: ModelRouteSchema,
    archivist: ModelRouteSchema,
    auditor: ModelRouteSchema,
  }),

  limits: z.object({
    maxRewritesPerChapter: z.number().int().min(0).max(4).default(2),
    maxBudgetUsd: z.number().positive().default(10),
    requestTimeoutMs: z.number().int().default(120_000),
    maxApiRetries: z.number().int().default(4),
  }),

  style: z.object({
    pov: z.enum(["third_limited", "first_person"]).default("third_limited"),
    narrativeMode: z.enum(["engaging_plot", "high_payoff", "literary_suspense"]).default("engaging_plot"),
    targetWords: z.object({
      min: z.number().int().min(800).default(2000),
      ideal: z.number().int().min(1000).default(2600),
      max: z.number().int().min(1200).default(3400),
    }),
    antiRepetition: z.object({
      lineEditorMode: z.enum(["surgical", "always", "off"]).default("surgical"),
      maxSafeTrimRatio: z.number().default(0.25),
      maxSafeExpandRatio: z.number().default(0.12),
      rollingBanWindowChapters: z.number().int().default(5),
      rollingBanTopK: z.number().int().default(18),
      intraNgramMaxCount: z.number().int().default(2),
      crossChapterJaccardLimit: z.number().default(0.65),
      maxTellingPer1kChars: z.number().default(2.5),
      maxExpositionWallChars: z.number().int().default(260),
      tier1HardBanLimit: z.number().int().default(0),
      tier2BudgetPerChapter: z.number().int().default(3),
      microTicBudgetPerChapter: z.number().int().default(6),
      endingEchoWindowChapters: z.number().int().default(10),
      extraBannedPhrases: z.array(z.string()).default([]),
      customWhitelistEntities: z.array(z.string()).default([]),
    }),
    antiDryness: z.object({
      minWordsPerBeat: z.number().int().default(380),
      maxConsecutiveShortSentences: z.number().int().default(8),
      maxSingleLectureDialogueChars: z.number().int().default(200),
    }),
  }),
});
```

### 2.2 三级大纲（L1 总纲 / L2 卷纲 / L3 细纲）

```ts
export const OpeningTypeSchema = z.enum([
  "action",      // 动作直切
  "dialogue",    // 对话切入
  "detail",      // 物件/关键细节
  "consequence", // 直接呈现结果
  "tension",     // 异常/危机突发
]);

export const EndingTypeSchema = z.enum([
  "hook_dialogue",   // 台词悬念
  "freeze_action",   // 动作定格
  "reveal",          // 信息揭露
  "reversal",        // 局势反转
  "quiet_aftermath", // 克制余韵（非鸡汤升华）
]);

export const EmotionalBeatSchema = z.enum([
  "buildup",        // 蓄压/铺垫/受阻
  "payoff",         // 阶段性反杀/解气突破
  "reversal",       // 意外反转/危机升级
  "breather",       // 人物温情/日常缓冲
  "climax_closure", // 卷高潮正面收束
]);

export const ResolutionTypeSchema = z.enum([
  "force_suppression",      // 正面硬实力压制破局
  "power_breakthrough",     // 能力/境界/技能突破破局
  "tactical_trap",          // 设局反制/战术陷阱
  "faction_leverage",       // 势力借势/多方博弈借力
  "evidence_rule_check",    // 实证揭露/规则机制反制
  "unseen_deterrence",      // 信息差威慑/气势震慑
  "cost_sacrifice",         // 险中求胜/筹码置换
  "stealth_infiltration",   // 潜行奇袭/暗线夺取
  "negotiation_deal",       // 谈判协商/条件破局
  "intellect_breakthrough", // 智谋破解/技术与洞察突破
]);

export const BookOutlineSchema = z.object({
  premise: z.string().min(1),               // 一句话核心卖点
  theme: z.string().min(1),                 // 核心主题
  protagonistArc: z.string().min(1),        // 主角全书成长弧线
  endingAnchor: z.string().min(1),          // 结局锚点（防止写着写着不知如何收尾）
  volumes: z.array(z.object({
    volumeNumber: z.number().int().positive(),
    title: z.string().min(1),
    chapterRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    goal: z.string().min(1),
    climax: z.string().min(1),
    keyTurningPoint: z.string().min(1),
  })).min(1),
});

export const VolumeOutlineSchema = z.object({
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  mainConflict: z.string().min(1),
  milestones: z.array(z.object({
    targetChapter: z.number().int().positive(),
    event: z.string().min(1),
    mustResolveForeshadowing: z.array(z.string()).default([]),
  })),
  chapterSketches: z.array(z.object({
    chapterNumber: z.number().int().positive(),
    workingTitle: z.string().min(1),
    summary: z.string().min(1),
    conflictPattern: z.string().min(1),
    resolutionType: ResolutionTypeSchema.optional(),
  })).min(1),
});

export const ChapterBeatSchema = z.object({
  order: z.number().int().positive(),
  sceneLocation: z.string().min(1),
  characters: z.array(z.string().min(1)).min(1),
  action: z.string().min(1),                // 本节拍发生的具体行动/冲突
  obstacle: z.string().optional(),          // 本拍阻力/反制
  turn: z.string().optional(),              // 本拍转折/信息差揭露
  subtext: z.string().optional(),           // 潜台词/人物隐含盘算
  delta: z.string().min(1),                 // 实质变化（放宽长度容错，支持精炼 4 字推进）
});

export const ChapterBeatsSchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  povCharacter: z.string().min(1),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  emotionalBeat: EmotionalBeatSchema.default("buildup"),
  resolutionType: ResolutionTypeSchema.optional(),
  conflictPattern: z.string().min(1),
  openingBridge: z.string().optional(),     // 上章尾段硬承接
  coreConflict: z.string().optional(),      // 本章核心对抗
  protagonistGoal: z.string().optional(),   // 主角明确目标
  midChapterTurn: z.string().optional(),    // 中段转折/变局
  payoffPoint: z.string().optional(),       // 阶段性爽点/战果兑现
  chapterHook: z.string().optional(),       // 章末钩子
  forbiddenClosingMotifs: z.array(z.string()).default([]),
  featuredCharacters: z.array(z.string().min(1)).min(1),
  retiredAntagonistIds: z.array(z.string().min(1)).optional(), // 本章彻底落幕出局的超限对手 ID
  plannedLedgerDeltas: z.array(LedgerDeltaSchema).optional(),  // 本章计划发生的数值资源变动
  beats: z.array(ChapterBeatSchema).min(2).max(6),             // Prompt 引导 3-5 拍，Schema 容错 2-6 拍
  contextGrounding: z.array(z.string().min(1)).optional(),     // 必讲前因白话铺垫清单（防谜语人）
  doNotRecap: z.array(z.string().min(1)).default([]),          // 禁复述清单（第 1 章允许空数组）
  secretsDoNotRevealYet: z.array(z.string()).default([]),
  foreshadowingToPlant: z.array(z.string()).default([]),
  foreshadowingToAdvanceOrResolve: z.array(z.string()).default([]),
  targetWordRange: z.tuple([z.number().int().positive(), z.number().int().positive()]),
});
```

### 2.3 动态状态档案（角色 / 硬事实 / 活世界 / 伏笔 / 时间线 / 摘要 / 协作配置）

```ts
export const CharacterStateSchema = z.object({
  id: z.string().min(1),                    // 稳定标识，如 "char_linye"
  name: z.string().min(1),
  gender: z.enum(["male", "female", "unknown"]).default("unknown"),
  aliases: z.array(z.string()).default([]),
  role: z.enum(["protagonist", "major", "supporting", "antagonist", "minor"]),
  status: z.enum(["alive", "injured", "missing", "dead", "captured"]).default("alive"),
  activityState: z.enum(["active", "dormant", "retired"]).optional(),
  antagonistTier: z.enum(["minion", "elite", "boss"]).optional(),
  confrontationCount: z.number().int().nonnegative().optional(),
  defeatCount: z.number().int().nonnegative().optional(),
  antagonistLifecycle: z.enum(["active", "must_retire", "retired"]).optional(),
  faction: z.string().optional(),
  location: z.string().min(1),
  personalityCore: z.string().min(1),       // 极简核心性格（防 OOC）
  speechStyle: z.string().min(1),           // 说话风格：句长、口语度、语气习惯、急躁/克制时的变化
  voiceSamples: z.array(z.string().min(1)).min(1).max(3), // 1-3 句标志性示范台词
  currentGoal: z.string().min(1),
  inventory: z.array(z.string()).default([]),
  archivedItems: z.array(z.string()).optional(), // 已移交/销毁/归档物品
  coreFacts: z.array(z.string()).optional(),     // 不可压缩的永久硬背景/身份铁律
  knownFacts: z.array(z.string()).default([]),   // 认知边界：明确知道的关键情报，防开天眼
  relationships: z.record(z.string(), z.string()).default({}),
  lastAppearedChapter: z.number().int().nonnegative().default(0),
});

export const CanonicalFactSchema = z.object({
  id: z.string().min(1),
  category: z.enum(["timeline", "number", "rule", "identity", "item_custody", "location"]).default("number"),
  fact: z.string().min(1),
  sourceChapter: z.number().int().nonnegative(),
  status: z.enum(["active", "superseded", "expired"]).default("active"),
  supersededNote: z.string().optional(),
  pinned: z.boolean().optional(),           // 永驻铁律，永不被上下文预算挤出
  entities: z.array(z.string()).optional(),
  expiresAtChapter: z.number().int().positive().optional(),
  expiresAtDay: z.number().int().positive().optional(),
});

export const WorldLedgerSchema = z.object({
  currentStage: z.string().default(""),
  protagonistTier: z.string().default(""),
  powerLadderSummary: z.string().default(""),
  factions: z.array(WorldFactionSchema).default([]),
  regions: z.array(WorldRegionSchema).default([]),
  resources: z.array(NumericResourceEntrySchema).optional(), // 核心数值资源槽（支持上限=占用+可用守恒池）
  updatedAtVolume: z.number().int().nonnegative().default(0),
});

export const ForeshadowingItemSchema = z.object({
  id: z.string().min(1),                    // 如 "fs_001"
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
  recentEvents: z.array(z.object({
    chapter: z.number().int().positive(),
    day: z.number().int().positive(),
    event: z.string().min(1),
  })).default([]),
});

export const ChapterSummarySchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  wordCount: z.number().int().positive(),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  emotionalBeat: EmotionalBeatSchema.optional(),
  resolutionType: ResolutionTypeSchema.optional(),
  conflictPattern: z.string().min(1),
  summary: z.string().min(1).max(600),      // 紧凑事实摘要（不写废话）
  keyEvents: z.array(z.string().min(1)).min(1).max(8),
  unresolvedThreads: z.array(z.string()).default([]),
  closingScenePattern: z.string().optional(),
  endingState: z.string().optional(),       // 章末现场锚点，供下一章硬承接
});
```

> 另包含扩展配置与协作 Schema（详见 `packages/core/src/schemas/state.ts` 与 `chat.ts`）：`SagaSummarySchema`（大篇章大事纪）、`ContextPinConfigSchema`（作家透明上下文置顶/排除）、`StyleReferenceProfileSchema`（样章文风克隆）、`VoiceCastConfigSchema`（多角色分声线听书）、`ChatSessionSchema / ChatProposalSchema / ChatCheckpointSchema`（Novel IDE 多会话、单/跨章改稿提案与原子回滚检查点）。

### 2.4 质检报告与增量状态抽取（Linter / Critic / Archivist / RunState）

```ts
export const LintIssueSchema = z.object({
  code: z.enum([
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
    "telegraphic_prose",        // 防过度省字数：连续极短流水账电报体
    "lecture_dialogue",         // 防 AI 汇报/说明书式超长对白
    "dry_summary_pacing",       // 防节拍展开过薄、退化为提纲扩写
    "micro_tic_over_budget",    // 冷面微动作癖超预算
    "ending_motif_repeat",      // 近 10 章章末意象复读
    "sensory_wall",             // 爽文模式静态景物堆砌墙
    "ledger_math_mismatch",     // 0-Token 正文数值与后台守恒真值冲突
  ]),
  severity: z.enum(["hard", "warn"]),
  channel: z.enum(["narration", "dialogue", "chapter"]), // 明确旁白/对白/整章通道
  paragraphIndex: z.number().int().nonnegative().optional(),
  snippet: z.string(),
  detail: z.string(),
});

export const StyleLintReportSchema = z.object({
  wordCount: z.number().int().nonnegative(),
  score: z.number().min(0).max(100),
  verdict: z.enum(["HARD_FAIL", "NEEDS_POLISH", "CLEAN"]),
  metrics: z.object({
    tier1Count: z.number().int(),
    tier2Count: z.number().int(),
    rollingBanHits: z.number().int(),
    intraRepeatPhrases: z.number().int(),
    crossChapterEchoCount: z.number().int(),
    tellingPer1kChars: z.number(),
    expositionWallCount: z.number().int(),
    telegraphicRuns: z.number().int(),
    lectureDialogueCount: z.number().int(),
    avgWordsPerBeat: z.number(),
  }),
  issues: z.array(LintIssueSchema),
});

// 正式分数由代码按问题清单推算（packages/core/src/quality/critic-scoring.ts），模型自评分只存入 modelScores 供对照
export const CriticReviewSchema = z.object({
  pass: z.boolean(),
  overallScore: z.number().min(0).max(100),
  naturalnessScore: z.number().min(0).max(100), // 活人对话与场景呼吸感评分
  clarityScore: z.number().min(0).max(100).optional(),    // 纯读者叙事清晰度（防谜语人/跳帧）
  engagementScore: z.number().min(0).max(100).optional(), // 矛盾张力与追读爽感评分
  continuityErrors: z.array(z.object({
    severity: z.enum(["critical", "minor"]),
    paragraphIndex: FlexibleParagraphIndexSchema.optional(), // 兼容 "P3" / "[P3]" 字符串自动转数字
    description: z.string(),
    fixSuggestion: z.string(),
  })).default([]),
  oocIssues: z.array(z.object({
    character: z.string(),
    description: z.string(),
  })).default([]),
  bloatIssues: z.array(z.object({
    paragraphIndex: FlexibleParagraphIndexSchema.default(0),
    type: z.enum(["recap", "semantic_repeat", "over_explaining", "filler_dialogue", "preachy_ending"]),
    quote: z.string(),
    trimAdvice: z.string(),
  })).default([]),
  naturalnessIssues: z.array(z.object({
    paragraphIndex: FlexibleParagraphIndexSchema.default(0),
    type: z.enum([
      "robotic_dialogue",       // 对白像 AI 汇报工作/交换提纲，缺乏活人语气与潜台词
      "telegraphic_summary",    // 描写过度省字数，退化为干瘪流水账/提纲腔
      "same_voice_characters",  // 不同角色说话腔调趋同，背离 speechStyle
      "missing_sensory_anchor", // 关键场面缺少具象画面感或节奏停顿（爽文模式下自动剥离）
    ]),
    quote: z.string(),
    polishAdvice: z.string(),
  })).default([]),
  engagementIssues: z.array(z.object({
    paragraphIndex: FlexibleParagraphIndexSchema.optional(),
    type: z.enum([
      "unclear_plot",
      "unexplained_jump",
      "riddle_speak",
      "sensory_bloat",
      "passive_protagonist",
      "weak_conflict",
      "missing_payoff",
      "broken_opening_seam",
      "late_payoff_drag",
    ]),
    quote: z.string().optional(),
    fixAdvice: z.string(),
  })).default([]),
  beatCoverage: z.object({
    coveredCount: z.number().int().nonnegative(),
    missingBeats: z.array(z.string()).default([]),
  }),
  revisionInstructions: z.string().default(""),
});

// 注：StateExtractionDiffSchema 在 v0.13.1 中内置超限自动裁剪（summary<=600、keyEvents<=8、
// newForeshadowing<=2、canonicalFactsAdd<=4）及新配角空字段安全兜底，同时支持 worldUpdates /
// ledgerUpdates / canonicalFactsAdd / canonicalFactsSupersede / clashOutcome 等增量字段。

export const StateExtractionDiffSchema = z.object({
  chapterSummary: ChapterSummarySchema.omit({
    chapterNumber: true,
    volumeNumber: true,
    title: true,
    wordCount: true,
    openingType: true,
    endingType: true,
    conflictPattern: true,
  }),
  characterUpdates: z.array(z.object({
    id: z.string(),
    status: CharacterStateSchema.shape.status.optional(),
    location: z.string().optional(),
    currentGoal: z.string().optional(),
    inventoryAdd: z.array(z.string()).default([]),
    inventoryRemove: z.array(z.string()).default([]),
    knownFactsAdd: z.array(z.string()).default([]),
    relationshipUpdates: z.record(z.string()).default({}),
  })).default([]),
  newCharacters: z.array(CharacterStateSchema.omit({ lastAppearedChapter: true })).default([]),
  newForeshadowing: z.array(z.object({
    summary: z.string(),
    clues: z.array(z.string()).min(1),
    targetResolveVolume: z.number().int().positive().optional(),
  })).default([]),
  foreshadowingUpdates: z.array(z.object({
    id: z.string(),
    status: z.enum(["hinted", "resolved", "abandoned"]),
    clueAdd: z.string().optional(),
    resolutionNote: z.string().optional(),
  })).default([]),
  timelineAdvance: z.object({
    daysElapsed: z.number().int().min(0).default(0),
    newTimeOfDay: z.string(),
    majorEventNote: z.string().optional(),
  }),
});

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

export const RunStateSchema = z.object({
  currentChapter: z.number().int().positive(),
  currentStage: RunStageSchema,
  completedChapters: z.number().int().nonnegative(),
  rewriteAttempt: z.number().int().nonnegative(),
  usage: z.object({
    totalPromptTokens: z.number().int().nonnegative(),
    totalCacheHitTokens: z.number().int().nonnegative(),
    totalCompletionTokens: z.number().int().nonnegative(),
    estimatedCostUsd: z.number().nonnegative(),
  }),
  updatedAt: z.string(),
});
```

---

## 3. DeepSeek 前缀缓存友好型上下文拼装规范

为了最大化 DeepSeek 自动前缀缓存命中率，所有主流程节点（Outliner / Writer / Critic）共用同一套前缀构建逻辑（`src/core/context-assembler.ts`）：

```text
Message 0 [system] — 绝对静态前缀（全书生命周期基本不变，高缓存命中）
  ├── 角色核心职责与文风纪律（含反啰嗦正反例与当前 narrativeMode 指导）
  ├── bible/world.md（世界观与硬规则）
  ├── bible/style-guide.md（人称、语感、禁区）
  ├── bible/style-reference.json（若启用样章文风克隆，注入抽象文风指纹）
  └── bible/book-outline.json（L1 精简总纲与结局锚点）

Message 1 [user] — 半静态卷级上下文（仅每卷切换或 Arc Audit 后变化）
  ├── outlines/vol-XX.json（当前卷纲）
  ├── summaries/sagas.json & summaries/volumes.json（大篇章大事纪 + 前卷滚动总结）
  └── state/world-ledger.json（活世界与势力/地域格局）

Message 2 [user] — 动态章节上下文（每章变化，受 state/context-pin.json 透明控制）
  ├── 出场与置顶角色精简档案（含 location/status/coreFacts/speechStyle/voiceSamples/knownFacts/inventory）
  ├── 核心数值资源状态参考（仅在已追踪资源且剧情涉及时注入）
  ├── 永驻（pinned）与相关硬事实档案 + 相关未回收伏笔
  ├── FTS5 召回的早期关键历史片段（Top 3，含 2 字中文精准命中）+ 作家钉选历史章
  ├── 最近 5–6 章结构化摘要 + 上一章末尾 ~1200 字原文（防章间断层）
  ├── 本章 L3 细纲（beats + contextGrounding + doNotRecap + openingType/endingType）+ 分层导演指令
  └── 旁白动态滚动禁用词表（recentOverusedPhrases，Top 18，仅约束旁白、豁免对白）
```

> **红线检查**：`Message 0` 内部严禁出现 `currentChapter`、日期时间、动态禁用词或角色当前状态，确保连续跑 20 章时前段上万 Token 持续命中缓存。

---

## 4. 结构化输出自修复与思考模型兼容封装（`src/llm/structured.ts` & `gateway.ts`）

所有输出 JSON 的节点（Architect / Outliner / Critic / Archivist / Auditor）统一走 `generateStructured<T>()`：

1. **自动剥离内联 `<think>...</think>`**：针对 DeepSeek R1 / QwQ / 硅基流动等将思考过程内联在 `content` 中的模型，`stripInlineThinkBlocks()` 先将思考块提取至 `reasoningContent`（落盘 `logs/reasoning/`），绝不污染 JSON 提取与正文定稿。
2. **智能 JSON 模式与网关降级**：默认传入 `response_format: { type: "json_object" }`；若第三方兼容网关返回 `400/422` 不支持 `response_format`，自动移除该参数无感重试。
3. **`null` 清洗 + 括号抽取 + 语法/语义分流自修复（Hybrid Repair）**：
   - `extractJsonText()` 抽取顶层 JSON 对象，`stripNullObjectProperties()` 递归剔除模型习惯性输出的 `"optionalField": null` 后再执行 `schema.safeParse()`；
   - **纯语法 / 普通类型错（`syntax` 分流）**：走轻量无上下文 2 消息 JSON 修复器（快且省 Token，标签 `*:syntax-repair-N`）；
   - **语义状态机门禁错（`semantic` 分流，`superRefine` 自定义错误）**：复用原始 `options.messages` 前缀（命中前缀缓存）仅追加最新失败输出与精准门禁报错（标签 `*:semantic-repair-N`，多次修复不堆叠历史草稿），确保模型能看到完整人物/卷纲/前情完成剧情级修正。

---

## 5. 各节点 Prompt 编写要点速查

- **Architect（宏观规划）**：保持全题材中性去偏置（不预设单一交易/悬疑腔），明确世界底层规则与能力边界（防止中后期战力/逻辑崩盘）；使用中性开书状态字段 `initialWorldState`（向后兼容旧键）并给出清晰的 `endingAnchor`（终局目标），避免无限注水。
- **Outliner（滚动细纲）**：强制输出 3–5 个含实质 `delta` 的节拍；显式输入近 3 章 `openingType / endingType / conflictPattern` 并下达硬禁用令；要求列出 `doNotRecap` 防止 Writer 复读前情。
- **细纲矛盾检查（`outline-checker.ts`）**：Outliner 在 `propTracks` 中列出可计数道具每拍后的数量与位置，由代码核对总数；随后用 Critic 模型检查道具、位置、时间与认知边界矛盾，发现问题则让 Outliner 修正一次，矛盾多于一处时再复查。仍未解决的写入 `unresolvedConflicts`，发出警告并提示 Writer 如何化解。
- **边写边选（`draftWorkflow: "pick"`，默认 `classic`）**：没写出来的都可以变，写出来的就是事实。
  1. **挑走向（`direction-planner.ts`）**：按人物处境给 4 个走向，附上会改变的事实和主角看不到的暗处动作。代码丢掉与账本冲突的走向（死人出场、用了没有的东西），并比对最近几章的冲突、结尾和地点；不合格的补一次。作者可以选一个、合并几个，或只写一句自己的想法。
  2. **远处**：只有结局和各卷的目标、高潮、转折（`book-outline`），不排各章简纲，也不跑 ArcAudit。每 `auditIntervalChapters` 章附带一次修改建议，作者同意才写入。
  3. **起终点（`frame-planner.ts`）**：按选定的走向定开场、结尾、必须成真的结果、不能违背的事实和不能揭开的秘密，存为两拍的 `ChapterBeats`。
  4. **挑稿（`candidate-writer.ts`、`draft-pick-stage.ts`）**：并行写 `draftCandidates` 稿（默认 3 稿），每稿切入方式不同，并避开最近两章用过的方式；温度都用写手的默认值（实测升到 1.25 会写出不通的句子）。不放范文，也不使用样章，以免各章写得雷同。
  5. **对账（`fact-checker.ts`、`fact-stage.ts`）**：抽取事实的同时核对正文。道具数量和死人复活由代码判断；其余先让模型逐项列出主要人物用了什么、谁知道什么、出处是哪条，代码再查：主要人物的物品既不在账本里、正文也没写怎么得到，就算冲突；其他说法只认正文里真有的原句和账本里真有的记录。“谁不该知道什么”仍可能漏报。初查常有误报，再由 critic 逐条复核，两边能同时成立的丢掉。仍有冲突就不归档，作者逐处选择改正文、改账本，或标为没冲突（两边都不动）。
  6. **定稿**：对账后一定停下来，显示对账结果和全文。作者可以直接改，或选中一段让 AI 精修，确认后才归档；改过正文会重新抽取事实并再核对一次，没改则不重复花费。`full_auto` 不停。
  - 人物用 `inner`（此刻怕什么、误会什么、瞒着谁）和 `growth`（哪件事让他变了什么）随剧情变化，`personalityCore` 和 `speechStyle` 跟着更新。
  - `full_auto` 选第一个走向和问题最少的一稿，冲突自动改一次，仍有疑问就发警告；不会改远处。
- **道具台账（`prop-ledger.ts`）**：Archivist 用 `propReports` 报告章末每件可数道具在谁手里、有几个；代码与上一章对账，数量不符时写入警告，不阻断写作。两种写法都会对账。道具全部写明在别人手里时，从旧主人的随身清单里去掉。
- **Writer（正文撰写）**：不塞整本设定集，但必须注入出场角色的 `speechStyle` 与 `voiceSamples`；用三组短小对比范例（太啰嗦 / 太干瘪电报体 / 恰当有画面）校准语感；明示**旁白严控废话与心理翻译，对白允许活人停顿、反问、嘴硬与潜台词**，既不凑字数也不写成提纲。
- **Critic（逻辑、注水与人味评审）**：扮演挑刺编辑，核对四件事：① 连续性与认知边界（防“开天眼”/瞬移/死人复活）；② 节拍覆盖度；③ `bloatIssues`（真废话：前情复述、车轱辘话、说教尾句）；④ `naturalnessIssues`（防过度省字数：对白是否像 AI 汇报工作、角色是否千人一面、场景是否干瘪成流水账）。
- **LineEditor（定点手术式精修编辑）**：**仅在存在病灶时触发，且未标出问题的鲜活段落严禁改写**；废除强制压缩字数比例 KPI。对 `bloatIssues / Linter 套话复读` 做精准减法，对 `naturalnessIssues` 做活人化润色（贴合角色 `speechStyle`、补回具体动作/画面停顿），严禁误删自然口语、情绪潜台词、感官细节或 `beats` 核心事实。
- **Archivist（记忆沉淀）**：要求严格区分“事实已发生”和“角色猜测”；更新 `knownFacts` 时只记录该角色**亲眼所见或亲耳听闻**的新情报；严禁擅自创造未出现在正文里的伏笔。
- **Arc Auditor（周期校准）**：每 5~10 章触发，审视近 N 章摘要与 `foreshadowing.json`、`VolumeOutline` 的偏差，输出对接下来 5 章卷纲微调建议、必须安排回收的临期伏笔 ID，以及近期重复桥段预警。
