# 03. 核心数据结构（Zod Schema）与 Prompt 工程规范（v0.7.1）

> 本文档定义系统所有关键数据结构（TypeScript + Zod 规格）、前缀缓存友好型上下文拼装规范，以及各核心节点的 Prompt 设计原则，与 `packages/core/src/schemas/` 当前实现保持同步。

---

## 1. 核心设计原则：增量 Diff 优于全量重写

在中长篇连载中，绝对不能让 LLM 每写完一章就重新输出整本 `characters.json` 或 `foreshadowing.json`（到第 40 章角色多起来后极易漏人或篡改旧数据）。
因此，**Archivist 只输出增量变更包（`StateExtractionDiff`）**，由 TypeScript 确定性代码校验并合并到持久化账本中，合并前自动将旧状态快照存至 `state/snapshots/ch-XXX/`。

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

export const BookOutlineSchema = z.object({
  premise: z.string(),                      // 一句话核心卖点
  theme: z.string(),                        // 核心主题
  protagonistArc: z.string(),               // 主角全书成长弧线
  endingAnchor: z.string(),                 // 结局锚点（防止写着写着不知如何收尾）
  volumes: z.array(z.object({
    volumeNumber: z.number().int().positive(),
    title: z.string(),
    chapterRange: z.tuple([z.number().int(), z.number().int()]),
    goal: z.string(),
    climax: z.string(),
    keyTurningPoint: z.string(),
  })).min(1),
});

export const VolumeOutlineSchema = z.object({
  volumeNumber: z.number().int().positive(),
  title: z.string(),
  mainConflict: z.string(),
  milestones: z.array(z.object({
    targetChapter: z.number().int().positive(),
    event: z.string(),
    mustResolveForeshadowing: z.array(z.string()).default([]),
  })),
  chapterSketches: z.array(z.object({
    chapterNumber: z.number().int().positive(),
    workingTitle: z.string(),
    summary: z.string(),
    conflictPattern: z.string(),
  })),
});

export const ChapterBeatSchema = z.object({
  order: z.number().int().positive(),
  sceneLocation: z.string(),
  characters: z.array(z.string()).min(1),
  action: z.string(),                       // 本节拍发生的具体行动/冲突
  delta: z.string().min(8),                 // 强制：必须产出实质变化（局势/关系/认知/物品）
});

export const ChapterBeatsSchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string().min(1),
  povCharacter: z.string(),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  conflictPattern: z.string(),
  featuredCharacters: z.array(z.string()).min(1),
  beats: z.array(ChapterBeatSchema).min(3).max(5), // 3-5 个实质节拍，保障事件密度
  doNotRecap: z.array(z.string()).min(1),          // 明确禁止重复科普/复述的已知信息
  secretsDoNotRevealYet: z.array(z.string()).default([]), // 本章严禁提前剧透的秘密
  foreshadowingToPlant: z.array(z.string()).default([]),
  foreshadowingToAdvanceOrResolve: z.array(z.string()).default([]),
  targetWordRange: z.tuple([z.number().int(), z.number().int()]),
});
```

### 2.3 动态状态账本（角色 / 伏笔 / 时间线 / 摘要）

```ts
export const CharacterStateSchema = z.object({
  id: z.string(),                           // 稳定标识，如 "char_linye"
  name: z.string(),
  aliases: z.array(z.string()).default([]),
  role: z.enum(["protagonist", "major", "supporting", "antagonist", "minor"]),
  status: z.enum(["alive", "injured", "missing", "dead", "captured"]),
  location: z.string(),
  personalityCore: z.string(),              // 极简核心性格（防 OOC）
  speechStyle: z.string(),                  // 说话风格：句长、口语度、语气习惯、急躁/克制时的变化
  voiceSamples: z.array(z.string()).min(1).max(3), // 1-3 句标志性示范台词，防千人一面与 AI 汇报腔
  currentGoal: z.string(),
  inventory: z.array(z.string()).default([]),
  knownFacts: z.array(z.string()).default([]), // 认知边界：明确知道的关键情报，防开天眼
  relationships: z.record(z.string()).default({}), // { charId: "简短关系描述" }
  lastAppearedChapter: z.number().int().nonnegative(),
});

export const ForeshadowingItemSchema = z.object({
  id: z.string(),                           // 如 "fs_001"
  plantedChapter: z.number().int().positive(),
  summary: z.string(),
  clues: z.array(z.string()).min(1),
  status: z.enum(["open", "hinted", "resolved", "abandoned"]),
  targetResolveVolume: z.number().int().positive().optional(),
  resolvedChapter: z.number().int().positive().optional(),
  resolutionNote: z.string().optional(),
});

export const TimelineStateSchema = z.object({
  currentDay: z.number().int().positive(),
  timeOfDay: z.string(),                    // 如 "深夜" / "次日清晨"
  seasonOrDate: z.string(),
  recentEvents: z.array(z.object({
    chapter: z.number().int().positive(),
    day: z.number().int().positive(),
    event: z.string(),
  })).max(30),
});

export const ChapterSummarySchema = z.object({
  chapterNumber: z.number().int().positive(),
  volumeNumber: z.number().int().positive(),
  title: z.string(),
  wordCount: z.number().int().positive(),
  openingType: OpeningTypeSchema,
  endingType: EndingTypeSchema,
  conflictPattern: z.string(),
  summary: z.string().max(400),             // 紧凑事实摘要（不写废话）
  keyEvents: z.array(z.string()).min(1).max(6),
  unresolvedThreads: z.array(z.string()).default([]),
});
```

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

export const CriticReviewSchema = z.object({
  pass: z.boolean(),
  overallScore: z.number().min(0).max(100),
  naturalnessScore: z.number().min(0).max(100), // 活人对话与场景呼吸感评分
  continuityErrors: z.array(z.object({
    severity: z.enum(["critical", "minor"]),
    paragraphIndex: z.number().int().nonnegative().optional(),
    description: z.string(),
    fixSuggestion: z.string(),
  })),
  oocIssues: z.array(z.object({
    character: z.string(),
    description: z.string(),
  })),
  bloatIssues: z.array(z.object({
    paragraphIndex: z.number().int().nonnegative(),
    type: z.enum(["recap", "semantic_repeat", "over_explaining", "filler_dialogue", "preachy_ending"]),
    quote: z.string(),
    trimAdvice: z.string(),
  })),
  naturalnessIssues: z.array(z.object({
    paragraphIndex: z.number().int().nonnegative(),
    type: z.enum([
      "robotic_dialogue",       // 对白像 AI 汇报工作/交换提纲，缺乏活人语气与潜台词
      "telegraphic_summary",    // 描写过度省字数，退化为干瘪流水账/提纲腔
      "same_voice_characters",  // 不同角色说话腔调趋同，背离 speechStyle
      "missing_sensory_anchor", // 关键场面缺少具象画面感或节奏停顿
    ]),
    quote: z.string(),
    polishAdvice: z.string(),
  })),
  beatCoverage: z.object({
    coveredCount: z.number().int(),
    missingBeats: z.array(z.string()),
  }),
  revisionInstructions: z.string(),         // 若 !pass，给 Writer 的精准返工指令
});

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
  ├── 角色核心职责与文风纪律（含反啰嗦正反例）
  ├── bible/world.md（世界观与硬规则）
  ├── bible/style-guide.md（人称、语感、禁区）
  └── bible/book-outline.json（L1 精简总纲与结局锚点）

Message 1 [user] — 半静态卷级上下文（仅每卷切换或 Arc Audit 后变化）
  ├── outlines/vol-XX.json（当前卷纲）
  └── summaries/volumes.json（前卷滚动总结）

Message 2 [user] — 动态章节上下文（每章变化，严格按需最小化注入）
  ├── 出场角色精简档案（仅 featuredCharacters，含 location/status/speechStyle/voiceSamples/knownFacts）
  ├── 相关未回收伏笔（仅与本章/本卷相关的 open/hinted 项）
  ├── FTS5 召回的早期关键历史片段（Top 3，仅在命中关键词时注入）
  ├── 最近 5 章结构化摘要 + 上一章末尾 ~800 字原文
  ├── 本章 L3 细纲（beats + doNotRecap + openingType/endingType）
  └── 旁白动态滚动禁用词表（recentOverusedPhrases，Top 18，仅约束旁白、豁免对白）
```

> **红线检查**：`Message 0` 内部严禁出现 `currentChapter`、日期时间、动态禁用词或角色当前状态，确保连续跑 20 章时前段上万 Token 持续命中缓存。

---

## 4. 结构化输出自修复与思考模型兼容封装（`src/llm/structured.ts` & `gateway.ts`）

所有输出 JSON 的节点（Architect / Outliner / Critic / Archivist / Auditor）统一走 `generateStructured<T>()`：

1. **自动剥离内联 `<think>...</think>`**：针对 DeepSeek R1 / QwQ / 硅基流动等将思考过程内联在 `content` 中的模型，`stripInlineThinkBlocks()` 先将思考块提取至 `reasoningContent`（落盘 `logs/reasoning/`），绝不污染 JSON 提取与正文定稿。
2. **智能 JSON 模式与网关降级**：默认传入 `response_format: { type: "json_object" }`；若第三方兼容网关返回 `400/422` 不支持 `response_format`，自动移除该参数无感重试。
3. **括号平衡抽取 + Zod 自动修复**：`extractJsonText()` 忽略字符串字面量内的花括号提取顶层 JSON 对象并执行 `schema.safeParse()`；若校验失败，自动将「原始输出 + Zod 错误路径明细」送回同一模型（最多重试 2 次）精准修正后才流入状态账本。

---

## 5. 各节点 Prompt 编写要点速查

- **Architect（宏观规划）**：强调世界规则必须有“硬代价与硬限制”（防止中后期战力/逻辑崩盘）；明确给出 `endingAnchor`（终局目标），避免无限注水。
- **Outliner（滚动细纲）**：强制输出 3–5 个含实质 `delta` 的节拍；显式输入近 3 章 `openingType / endingType / conflictPattern` 并下达硬禁用令；要求列出 `doNotRecap` 防止 Writer 复读前情。
- **Writer（正文撰写）**：不塞整本设定集，但必须注入出场角色的 `speechStyle` 与 `voiceSamples`；用三组短小对比范例（太啰嗦 / 太干瘪电报体 / 恰当有画面）校准语感；明示**旁白严控废话与心理翻译，对白允许活人停顿、反问、嘴硬与潜台词**，既不凑字数也不写成提纲。
- **Critic（逻辑、注水与人味评审）**：扮演挑刺编辑，核对四件事：① 连续性与认知边界（防“开天眼”/瞬移/死人复活）；② 节拍覆盖度；③ `bloatIssues`（真废话：前情复述、车轱辘话、说教尾句）；④ `naturalnessIssues`（防过度省字数：对白是否像 AI 汇报工作、角色是否千人一面、场景是否干瘪成流水账）。
- **LineEditor（定点手术式精修编辑）**：**仅在存在病灶时触发，且未标出问题的鲜活段落严禁改写**；废除强制压缩字数比例 KPI。对 `bloatIssues / Linter 套话复读` 做精准减法，对 `naturalnessIssues` 做活人化润色（贴合角色 `speechStyle`、补回具体动作/画面停顿），严禁误删自然口语、情绪潜台词、感官细节或 `beats` 核心事实。
- **Archivist（记忆沉淀）**：要求严格区分“事实已发生”和“角色猜测”；更新 `knownFacts` 时只记录该角色**亲眼所见或亲耳听闻**的新情报；严禁擅自创造未出现在正文里的伏笔。
- **Arc Auditor（周期校准）**：每 5~10 章触发，审视近 N 章摘要与 `foreshadowing.json`、`VolumeOutline` 的偏差，输出对接下来 5 章卷纲微调建议、必须安排回收的临期伏笔 ID，以及近期重复桥段预警。
