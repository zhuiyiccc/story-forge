export type ReadingTheme = "light" | "sepia" | "dark";
export type FontSize = "sm" | "md" | "lg";
export type ReadingWidth = "narrow" | "standard" | "wide";
export type ReadingLeading = "compact" | "comfortable" | "relaxed";
export type NarrativeMode = "engaging_plot" | "high_payoff" | "literary_suspense";
export type SerialMode = "fixed" | "ongoing";
export type BeatWeight = "brief" | "normal" | "spotlight";
export type HookType =
  | "cognitive_twist"
  | "reward_tease"
  | "relational_shift"
  | "dilemma"
  | "escalation"
  | "lingering_aftermath";
export type OutlinerBakeoffMode = "off" | "key_chapters" | "always";
export type KeyChapterWriterUpgrade = "off" | "explicit_route" | "auto_pro";
export type DraftWorkflow = "classic" | "pick";
export type AutonomyMode = "director_every_chapter" | "director_key_chapters" | "full_auto";
export type ReaderPromiseCategory =
  | "mystery"
  | "growth"
  | "confrontation"
  | "relationship"
  | "milestone";

export interface CraftStrategyConfigData {
  autonomyMode?: AutonomyMode;
  outlinerBakeoff: OutlinerBakeoffMode;
  keyChapterWriterUpgrade: KeyChapterWriterUpgrade;
  draftWorkflow?: DraftWorkflow;
  draftCandidates?: number;
}

export interface DirectionPickSelection {
  indexes: number[];
  note: string;
  acceptFarPoints: boolean;
}

export type PendingPickData = { chapterNumber: number } & (
  | {
      kind: "directions";
      directions: Array<{
        title: string;
        summary: string;
        offstage: string;
        offPlan: boolean;
        changes: string[];
        notes: string[];
      }>;
      farPoints?: {
        reason: string;
        currentEnding: string;
        ending: string;
        volumes: Array<{ volumeNumber: number; goal: string; climax: string; keyTurningPoint: string }>;
      };
      previousPick?: DirectionPickSelection;
    }
  | {
      kind: "drafts";
      title: string;
      candidates: Array<{ index: number; body: string; words: number; notes: string[] }>;
      canBackToDirections?: boolean;
      guidance?: string;
    }
  | {
      kind: "facts";
      title: string;
      conflicts: Array<{ id: string; quote: string; record: string; problem: string }>;
      canBackToDrafts?: boolean;
      canBackToDirections?: boolean;
    }
  | {
      kind: "final";
      title: string;
      body: string;
      settled: Array<{ problem: string; decision: "fix" | "keep" | "ignore" }>;
      warnings: string[];
      canBackToDrafts?: boolean;
      canBackToDirections?: boolean;
    }
);

export type PickAnswerData =
  | { kind: "directions"; indexes: number[]; note: string; acceptFarPoints: boolean }
  | { kind: "drafts"; index: number }
  | { kind: "facts"; decisions: Array<"fix" | "keep" | "ignore"> }
  | { kind: "final"; body: string }
  | { kind: "recheck"; body: string }
  | { kind: "back"; to: "directions" | "drafts" }
  | { kind: "redo"; what: "directions" | "drafts"; guidance?: string };

export interface DraftRefineHunkData {
  id: string;
  mode: "replace" | "insert_after" | "delete";
  paragraphStart: number;
  paragraphEnd: number;
  beforeText: string;
  afterText: string;
  reason?: string;
}

export interface DraftRefineChatMessageInput {
  role: "user" | "assistant";
  content: string;
}

export interface DraftRefineChatResponse {
  ok: boolean;
  reply: string;
  hunks: DraftRefineHunkData[];
  previewBody: string;
  wordCountBefore: number;
  wordCountAfter: number;
  model: string;
}

export interface ReaderPromiseItemData {
  id: string;
  category: ReaderPromiseCategory;
  promise: string;
  createdChapter: number;
  lastAdvancedChapter: number;
  targetWithinChapters: number;
  status: "active" | "fulfilled" | "retired";
  fulfilledChapter?: number;
  fulfillmentNote?: string;
}

export interface StoryProposalItem {
  id: string;
  angleLabel: string;
  suggestedTitle: string;
  suggestedGenre: string;
  recommendedNarrativeMode: NarrativeMode;
  hookPitch: string;
  worldFlavor: string;
  protagonistSetup: string;
  conflictAndRevealStrategy: string;
  openingThreeChapters: string[];
  volumeArcs: string[];
  toneKeywords: string[];
}

export interface LiveStreamPreview {
  chapterNumber: number;
  stage: "DRAFT" | "POLISH";
  attempt?: number;
  label?: string;
  text: string;
  charCount: number;
  streaming: boolean;
  updatedAt: string;
}

export interface JobSnapshot {
  jobId: string;
  slug: string;
  kind: "init" | "run" | "plan" | "revise" | "resync" | "ingest";
  status: "running" | "completed" | "failed" | "stopped";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  targetChapters?: number;
  stopRequested: boolean;
  livePreview?: LiveStreamPreview | null;
}

export interface DirectorNoteItem {
  id: string;
  scope: "global" | "volume" | "chapter";
  targetVolume?: number;
  targetChapter?: number;
  content: string;
  status: "active" | "consumed" | "archived";
  createdAt: string;
  consumedAtChapter?: number;
}

export interface CanonicalFactItem {
  id: string;
  category: "timeline" | "number" | "rule" | "identity" | "item_custody" | "location";
  fact: string;
  sourceChapter: number;
  status: "active" | "superseded" | "expired";
  supersededNote?: string;
  pinned?: boolean;
  entities?: string[];
}

export interface WorldFactionItem {
  id: string;
  name: string;
  stance: "ally" | "hostile" | "neutral" | "fallen";
  territory: string;
  powerLevel: string;
  notes: string;
  lastUpdatedVolume: number;
}

export interface WorldRegionItem {
  id: string;
  name: string;
  controller: string;
  status: string;
  notes: string;
}

export interface NumericResourceEntryItem {
  key: string;
  label: string;
  owner?: string;
  unit: string;
  current: number;
  occupied?: number;
  max?: number;
  aliases: string[];
  notes?: string;
  lastUpdatedChapter: number;
}

export interface WorldLedgerData {
  currentStage: string;
  protagonistTier: string;
  powerLadderSummary: string;
  factions: WorldFactionItem[];
  regions: WorldRegionItem[];
  resources?: NumericResourceEntryItem[];
  readerPromises?: ReaderPromiseItemData[];
  props?: Array<{
    item: string;
    unit: string;
    holdings: Array<{ place: string; count: number }>;
    updatedAtChapter: number;
  }>;
  updatedAtVolume: number;
}

export interface ItemCustodyHolderItem {
  characterId: string;
  characterName: string;
  role: string;
  status: string;
  location: string;
  faction?: string;
  itemRawName: string;
  state: "active" | "archived";
}

export interface ItemCustodyEntryItem {
  normalizedKey: string;
  displayName: string;
  activeCount: number;
  archivedCount: number;
  holders: ItemCustodyHolderItem[];
  relatedFacts: Array<{ id: string; fact: string; sourceChapter: number }>;
}

export interface ContextPinConfigData {
  pinnedFactionIds: string[];
  excludedFactionIds: string[];
  pinnedCharacterIds: string[];
  excludedCharacterIds: string[];
  pinnedFactIds: string[];
  excludedFactIds: string[];
  pinnedForeshadowingIds: string[];
  pinnedHistoryChapters: number[];
  includeWorldBible: boolean;
  includeStyleGuide: boolean;
  includeWorldLedger: boolean;
  includeNumericLedger: boolean;
  includePreviousChapterTail: boolean;
  recentSummariesCount: number;
  customBriefingNote: string;
  updatedAt: string;
}

export interface ContextPreviewSectionData {
  id: string;
  group: "existing" | "upcoming";
  title: string;
  summary: string;
  content: string;
  charCount: number;
  estimatedTokens: number;
  enabled: boolean;
  itemCount: number;
}

export interface ContextPreviewPayload {
  targetChapter: number;
  volumeNumber: number;
  existingSections: ContextPreviewSectionData[];
  upcomingSections: ContextPreviewSectionData[];
  totals: {
    existingChars: number;
    upcomingChars: number;
    totalChars: number;
    existingTokens: number;
    upcomingTokens: number;
    totalTokens: number;
    existingRatio: number;
  };
  pinConfig: ContextPinConfigData;
  combinedPromptPreview: string;
}

export interface SagaSummaryItem {
  sagaNumber: number;
  title: string;
  volumeRange: [number, number];
  chapterRange: [number, number];
  summary: string;
  permanentWorldChanges: string[];
  keyCharacterArcs: string[];
}

export interface ChapterBeatItem {
  order: number;
  weight?: BeatWeight;
  sceneLocation: string;
  characters: string[];
  action: string;
  obstacle?: string;
  turn?: string;
  subtext?: string;
  delta: string;
}

export interface ChapterBeatsData {
  chapterNumber: number;
  volumeNumber: number;
  title: string;
  povCharacter: string;
  openingType: string;
  endingType: string;
  emotionalBeat?: string;
  emotionalArc?: string;
  premiseEcho?: string;
  hookType?: HookType;
  conflictPattern: string;
  openingBridge?: string;
  coreConflict?: string;
  protagonistGoal?: string;
  midChapterTurn?: string;
  payoffPoint?: string;
  chapterHook?: string;
  offstage?: string;
  agreedChanges?: string[];
  contextGrounding?: string[];
  forbiddenClosingMotifs?: string[];
  featuredCharacters: string[];
  beats: ChapterBeatItem[];
  doNotRecap: string[];
  secretsDoNotRevealYet?: string[];
  foreshadowingToPlant?: string[];
  foreshadowingToAdvanceOrResolve?: string[];
  targetWordRange: [number, number];
}

export interface HealthInfo {
  ok: boolean;
  version: string;
  buildId?: string;
  builtAt?: string;
  platform?: string;
  arch?: string;
  novelsRootDir: string;
  envFilePath?: string;
  lanEnabled?: boolean;
  isLoopback?: boolean;
  hasDeepSeekKey: boolean;
  hasAnyProviderKey?: boolean;
  configuredRemoteProviders?: string[];
  readyProviderIds?: string[];
  defaultFastProvider?: string;
  defaultProProvider?: string;
  activeJobs: JobSnapshot[];
}

export interface RemoteReleaseAsset {
  name: string;
  downloadUrl: string;
  size: number;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt?: string;
  assets: RemoteReleaseAsset[];
  checkedAt: string;
  error?: string;
}

export interface DesktopUpdateState {
  status:
    | "idle"
    | "checking"
    | "available"
    | "downloading"
    | "downloaded"
    | "up_to_date"
    | "error";
  mode: "native" | "self_replace" | "installer";
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  releaseUrl: string;
  downloadUrl?: string;
  downloadedFilePath?: string;
  detail?: string;
  autoInstallOnReady?: boolean;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  checkedAt?: string;
  error?: string;
}

export interface ReadingProgress {
  chapterNumber: number;
  chapterTitle?: string;
  scrollPercent: number;
  paragraphIndex: number;
  audioParagraphIndex?: number;
  maxChapterRead: number;
  updatedAt: string;
}

export interface NovelListItem {
  slug: string;
  title: string;
  genre: string;
  premise: string;
  completedChapters: number;
  targetTotalChapters: number;
  totalWords: number;
  openForeshadowing: number;
  estimatedCostUsd: number;
  maxBudgetUsd: number;
  updatedAt: string;
  coverUrl?: string | null;
  readingProgress?: ReadingProgress | null;
  job: JobSnapshot | null;
}

export interface NetworkQrInfo {
  port: number;
  lanEnabled?: boolean;
  localUrl: string;
  lanUrls: string[];
  preferredUrl: string;
  pairingUrl?: string;
  pairingCode?: string;
  qrSvg: string;
}

export interface LibrarySettingsInfo {
  currentDir: string;
  defaultDir: string;
  isCustom: boolean;
  novelCount: number;
}

export type FolderConflictPolicy = "skip" | "rename" | "overwrite";

export interface ScannedProjectItem {
  sourceDir: string;
  folderName: string;
  slug: string;
  title: string;
  genre: string;
  completedChapters: number;
  totalWords: number;
  alreadyExists: boolean;
}

export interface FolderScanResult {
  folderPath: string;
  kind: "single_project" | "multi_project" | "loose_chapters" | "empty";
  isSameAsLibrary: boolean;
  projects: ScannedProjectItem[];
  looseFiles: Array<{ relativePath: string; fileName: string; wordCount: number }>;
  totalLooseWords: number;
  suggestedTitle?: string;
  suggestedSlug?: string;
}

export interface ImportedNovelResult {
  slug: string;
  title: string;
  sourceSlug?: string;
  mode: "project_copy" | "loose_chapters";
  chaptersCount: number;
  totalWords: number;
  status: "imported" | "skipped";
  reason?: string;
}

export interface ImageProviderPreset {
  id: string;
  label: string;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  defaultSize: string;
  docUrl?: string;
}

export interface ImageSettingsData {
  presetId: string;
  baseURL: string;
  apiKeyEnv: string;
  model: string;
  coverSize: string;
  sceneSize: string;
  styleSuffix: string;
}

export interface GlobalImageSettingsPayload {
  settings: ImageSettingsData;
  hasKey: boolean;
  keyMasked: string;
  presets: ImageProviderPreset[];
}

export type TtsProtocol = "openai" | "dashscope";

export interface TtsVoiceOption {
  id: string;
  label: string;
}

export interface TtsProviderPreset {
  id: string;
  label: string;
  protocol: TtsProtocol;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  defaultVoice: string;
  suggestedVoices: TtsVoiceOption[];
  isLocal?: boolean;
  supportsInstructions?: boolean;
  docUrl?: string;
  hasKey: boolean;
  keyMasked: string;
}

export interface TtsSettingsData {
  presetId: string;
  protocol: TtsProtocol;
  baseURL: string;
  apiKeyEnv: string;
  model: string;
  voice: string;
  instructions: string;
}

export interface GlobalTtsSettingsPayload {
  settings: TtsSettingsData;
  hasKey: boolean;
  keyMasked: string;
  isConfigured: boolean;
  presets: TtsProviderPreset[];
}

export interface ChapterIllustrationInfo {
  url: string;
  caption?: string;
  prompt?: string;
  model?: string;
  createdAt: string;
}

export interface ChapterDiffRecord {
  chapterNumber: number;
  beforeBody: string;
  afterBody: string;
  source: "line_editor" | "director_polish" | "director_rewrite" | "manual_edit" | "ai_chat";
  beforeScore?: number;
  afterScore?: number;
  note?: string;
  recordedAt: string;
}

export interface SearchHitItem {
  chapterNumber: number;
  title: string;
  excerpt: string;
  score: number;
  matchCount?: number;
}

export interface ChapterListItem {
  chapterNumber: number;
  volumeNumber: number;
  title: string;
  wordCount: number;
  openingType: string;
  endingType: string;
  emotionalBeat?: string;
  hookType?: HookType;
  conflictPattern: string;
  summary: string;
  keyEvents?: string[];
  unresolvedThreads?: string[];
  closingScenePattern?: string;
  endingState?: string;
  finalScore: number | null;
  linterScore: number | null;
  criticScore: number | null;
  naturalnessScore: number | null;
  clarityScore?: number | null;
  engagementScore?: number | null;
  hookPullScore?: number | null;
  lineEditorDecision: string | null;
}

export interface NovelOverview {
  config: {
    slug: string;
    title: string;
    genre: string;
    premise: string;
    targetTotalChapters: number;
    chaptersPerVolume: number;
    serialMode?: SerialMode;
    sagaHorizonVolumes?: number;
    volumeClosingWindow: number;
    openEnding: boolean;
    limits: { maxBudgetUsd: number; maxRewritesPerChapter: number };
    style: {
      pov: string;
      narrativeMode?: NarrativeMode;
      targetWords: { min: number; ideal: number; max: number };
      craft?: CraftStrategyConfigData;
    };
  };
  runState: {
    currentChapter: number;
    currentStage: string;
    completedChapters: number;
    rewriteAttempt: number;
    usage: {
      totalPromptTokens: number;
      totalCacheHitTokens: number;
      totalCompletionTokens: number;
      estimatedCostUsd: number;
    };
    updatedAt: string;
  };
  bookOutline: {
    premise: string;
    theme: string;
    protagonistArc: string;
    endingAnchor: string;
    volumes: Array<{
      volumeNumber: number;
      title: string;
      chapterRange: [number, number];
      goal: string;
      climax: string;
      keyTurningPoint: string;
    }>;
  };
  volumeNumbers: number[];
  timeline: {
    currentDay: number;
    timeOfDay: string;
    seasonOrDate: string;
    recentEvents: Array<{ chapter: number; day: number; event: string }>;
  };
  chapters: ChapterListItem[];
  media?: {
    coverUrl: string | null;
    coverMeta?: { file: string; prompt?: string; model?: string; createdAt: string } | null;
    chapterImages: Record<number, ChapterIllustrationInfo>;
  };
  pendingOutlineChapter?: number | null;
  stats: {
    totalWords: number;
    characterCount: number;
    foreshadowingTotal: number;
    foreshadowingOpen: number;
    foreshadowingResolved: number;
    canonicalFactCount?: number;
    activeDirectorNotes?: number;
  };
  warnings: string[];
  readingProgress?: ReadingProgress | null;
  job: JobSnapshot | null;
}

export interface LintReport {
  wordCount: number;
  score: number;
  verdict: "HARD_FAIL" | "NEEDS_POLISH" | "CLEAN";
  metrics: {
    tier1Count: number;
    tier2Count: number;
    rollingBanHits: number;
    intraRepeatPhrases: number;
    crossChapterEchoCount: number;
    tellingPer1kChars: number;
    expositionWallCount: number;
    telegraphicRuns: number;
    lectureDialogueCount: number;
    avgWordsPerBeat: number;
    microTicCount?: number;
    endingMotifEchoCount?: number;
  };
  issues: Array<{
    code: string;
    severity: "hard" | "warn";
    channel: string;
    paragraphIndex?: number;
    snippet: string;
    detail: string;
  }>;
}

export interface ChapterDetail {
  chapterNumber: number;
  title: string;
  body: string;
  summary: ChapterListItem | null;
  beats: ChapterBeatsData | null;
  review: {
    attempts: number;
    prePolishLint: LintReport;
    postPolishLint?: LintReport;
    lineEditorApplied: boolean;
    lineEditorDecision: string;
    wordCountBeforePolish: number;
    wordCountAfterPolish: number;
    finalScore: number;
    /** Set when the chapter was chosen from several drafts; no critic ran on it */
    draftPick?: { by: "user" | "code"; index: number; candidates: number };
    warnings: string[];
    criticReview: {
      pass: boolean;
      overallScore: number;
      naturalnessScore: number;
      clarityScore?: number;
      engagementScore?: number;
      hookPullScore?: number;
      continuityErrors: Array<{
        severity: string;
        paragraphIndex?: number;
        description: string;
        fixSuggestion: string;
      }>;
      oocIssues: Array<{ character: string; description: string }>;
      bloatIssues: Array<{
        paragraphIndex: number;
        type: string;
        quote: string;
        trimAdvice: string;
      }>;
      naturalnessIssues: Array<{
        paragraphIndex: number;
        type: string;
        quote: string;
        polishAdvice: string;
      }>;
      engagementIssues?: Array<{
        paragraphIndex?: number;
        type: string;
        quote?: string;
        fixAdvice: string;
      }>;
      revisionInstructions: string;
    };
  } | null;
  hasDiff?: boolean;
  illustration?: ChapterIllustrationInfo | null;
}

export interface ProviderConfigItem {
  baseURL: string;
  apiKeyEnv: string;
  pricingPer1M?: {
    inputCacheHit: number;
    inputCacheMiss: number;
    output: number;
  };
}

export interface ModelRouteItem {
  provider: string;
  model: string;
  thinking: boolean;
  temperature?: number;
  maxTokens: number;
}

export interface ProviderPreset {
  id: string;
  label: string;
  baseURL: string;
  apiKeyEnv: string;
  suggestedModels: string[];
  pricingPer1M?: {
    inputCacheHit: number;
    inputCacheMiss: number;
    output: number;
  };
  isLocal?: boolean;
  isBuiltin?: boolean;
  hasKey?: boolean;
  keyMasked?: string;
  docUrl?: string;
  envDetected: boolean;
}

export interface DefaultModelProfile {
  fastProvider: string;
  fastModel: string;
  fastThinking: boolean;
  writerProvider: string;
  writerModel: string;
  writerThinking: boolean;
  proProvider: string;
  proModel: string;
  proThinking: boolean;
}

export interface GlobalProvidersPayload {
  providers: ProviderPreset[];
  defaults: DefaultModelProfile;
  envFilePath?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  replyPreview?: string;
  error?: string;
}

export interface BiblePayload {
  worldMarkdown: string;
  styleGuideMarkdown: string;
  bookOutline: NovelOverview["bookOutline"];
  volumes: Array<{
    volumeNumber: number;
    title: string;
    mainConflict: string;
    milestones: Array<{ targetChapter: number; event: string; mustResolveForeshadowing: string[] }>;
    chapterSketches: Array<{
      chapterNumber: number;
      workingTitle: string;
      summary: string;
      conflictPattern: string;
    }>;
  }>;
  config: {
    providers: Record<string, ProviderConfigItem>;
    models: Record<
      "architect" | "outliner" | "writer" | "critic" | "lineEditor" | "archivist" | "auditor",
      ModelRouteItem
    > & {
      writerKeyChapter?: ModelRouteItem;
    };
    style?: {
      pov?: string;
      narrativeMode?: NarrativeMode;
      craft?: CraftStrategyConfigData;
    };
  };
  configYaml: string;
}

export interface CharacterItem {
  id: string;
  name: string;
  gender?: "male" | "female" | "unknown";
  aliases: string[];
  role: string;
  status: string;
  activityState?: "active" | "dormant" | "retired";
  faction?: string;
  location: string;
  personalityCore: string;
  speechStyle: string;
  voiceSamples: string[];
  currentGoal: string;
  /** What they fear, misread or hide right now */
  inner?: string;
  /** Which event changed them, and how */
  growth?: Array<{ chapter: number; cause: string; change: string }>;
  inventory: string[];
  archivedItems?: string[];
  coreFacts?: string[];
  knownFacts: string[];
  relationships: Record<string, string>;
  lastAppearedChapter: number;
}

export interface ForeshadowingItem {
  id: string;
  plantedChapter: number;
  summary: string;
  clues: string[];
  status: "open" | "hinted" | "resolved" | "abandoned";
  targetResolveVolume?: number;
  resolvedChapter?: number;
  resolutionNote?: string;
}

export interface AuditReport {
  auditedAtChapter: number;
  driftAssessment: string;
  summary: string;
  overdueForeshadowingIds: string[];
  foreshadowingIdsToClose?: Array<{ id: string; status: string; reason: string }>;
  repeatedPatternsWarning: string[];
  bannedConflictPatterns?: string[];
  pacingAdjustments: string[];
}

export interface MemoryPayload {
  characters: CharacterItem[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFactItem[];
  directorNotes?: DirectorNoteItem[];
  timeline: NovelOverview["timeline"];
  audits: AuditReport[];
  chapterSummaries?: ChapterListItem[];
  volumeSummaries: Array<{
    volumeNumber: number;
    title: string;
    chapterRange: [number, number];
    summary: string;
    majorConsequences: string[];
  }>;
  sagaSummaries?: SagaSummaryItem[];
  worldLedger?: WorldLedgerData;
  contextPin?: ContextPinConfigData;
  itemCustody?: ItemCustodyEntryItem[];
  snapshotChapters?: number[];
}

export interface StreamBufferedEvent {
  seq: number;
  jobId?: string;
  timestamp: string;
  event: Record<string, unknown> & { type: string };
}

export type StyleReferenceIntensity = "subtle" | "balanced" | "strong";

export interface StyleReferenceMetricsData {
  wordCount: number;
  avgSentenceLength: number;
  shortSentenceRatio: number;
  dialogueRatio: number;
  avgParagraphLength: number;
}

export interface StyleReferenceSampleData {
  id: string;
  label: string;
  excerpt: string;
  metrics?: StyleReferenceMetricsData;
}

export interface StyleReferenceFingerprintData {
  sentenceRhythm: string;
  dictionTexture: string;
  dialogueStyle: string;
  narrativeDistance: string;
  doList: string[];
  avoidList: string[];
  source: "deterministic" | "llm";
  analyzedAt: string;
}

export interface StyleReferenceProfileData {
  enabled: boolean;
  intensity: StyleReferenceIntensity;
  samples: StyleReferenceSampleData[];
  fingerprint?: StyleReferenceFingerprintData;
  updatedAt: string;
}

export interface VoiceCastEntryData {
  voice: string;
  speed?: number;
  instructions?: string;
}

export interface VoiceCastConfigData {
  enabled: boolean;
  narratorVoice: string;
  defaultMaleVoice?: string;
  defaultFemaleVoice?: string;
  characterVoices: Record<string, VoiceCastEntryData>;
  updatedAt: string;
}

export interface VoiceCastCharacterHint {
  id: string;
  name: string;
  aliases: string[];
  gender?: "male" | "female" | "other" | "unknown";
  role: string;
}

export interface VoiceCastPayload {
  voiceCast: VoiceCastConfigData;
  suggestedCast: VoiceCastConfigData;
  availableVoices: TtsVoiceOption[];
  characters: VoiceCastCharacterHint[];
}

export type InlineRewriteAction = "expand" | "tighten" | "dialogue" | "sensory" | "custom";

export type ContinueWritingMode = "paragraph" | "scene" | "finish_chapter";

export interface ContinueWritingResponse {
  ok: boolean;
  chapterNumber: number;
  mode: ContinueWritingMode;
  continuation: string;
  wordCount: number;
  contextTokensEstimate: number;
  usedExistingSummary: {
    factionsCount: number;
    charactersCount: number;
    factsCount: number;
    summariesCount: number;
  };
}

export interface ConsistencyIssueItem {
  code:
    | "dead_character_acting"
    | "missing_or_captured_character_acting"
    | "archived_item_used"
    | "wrong_item_holder"
    | "fallen_faction_active"
    | "numeric_ledger_mismatch";
  severity: "error" | "warn" | "info";
  paragraphIndex: number;
  entityName: string;
  snippet: string;
  detail: string;
  suggestion: string;
}

export interface ConsistencyCheckReportData {
  chapterNumber: number;
  verdict: "CLEAN" | "WARNING" | "CONFLICT";
  score: number;
  issues: ConsistencyIssueItem[];
  checkedStats: {
    paragraphCount: number;
    charactersChecked: number;
    activeItemsChecked: number;
    archivedItemsChecked: number;
    factionsChecked: number;
    numericResourcesChecked: number;
  };
}

export interface InlineRewriteResponse {
  ok: boolean;
  chapterNumber: number;
  action: InlineRewriteAction;
  originalText: string;
  rewrittenText: string;
  startOffset: number;
  endOffset: number;
  wordCountBefore: number;
  wordCountAfter: number;
  previewFullBody: string;
}

// ============================================================================
// Novel IDE: Chat, Proposals, Checkpoints, Diagnostics & Workspace Tabs
// ============================================================================

export type ChatMode = "ask" | "edit" | "agent";

export type ChatContextRef =
  | { kind: "chapter"; chapterNumber: number; label?: string }
  | {
      kind: "selection";
      chapterNumber: number;
      paragraphStart: number;
      paragraphEnd: number;
      text: string;
      label?: string;
    }
  | { kind: "character"; characterId: string; name: string }
  | { kind: "faction"; factionId: string; name: string }
  | { kind: "fact"; factId: string; label?: string }
  | { kind: "foreshadowing"; foreshadowingId: string; label?: string }
  | {
      kind: "outline";
      scope: "book" | "volume" | "chapter";
      volumeNumber?: number;
      chapterNumber?: number;
      label?: string;
    }
  | { kind: "file"; fileKey: "world_bible" | "style_guide"; label?: string };

export interface ChapterEditHunk {
  id: string;
  mode: "replace" | "insert_after" | "delete";
  paragraphStart: number;
  paragraphEnd: number;
  beforeText: string;
  afterText: string;
  reason?: string;
}

export interface MultiChapterEditEntry {
  chapterNumber: number;
  beforeTitle: string;
  afterTitle: string;
  beforeBody: string;
  afterBody: string;
  hunks: ChapterEditHunk[];
}

export type ChatProposalPayload =
  | {
      target: "chapter";
      chapterNumber: number;
      beforeTitle: string;
      afterTitle: string;
      beforeBody: string;
      afterBody: string;
      hunks: ChapterEditHunk[];
    }
  | {
      target: "multi_chapter";
      chapters: MultiChapterEditEntry[];
    }
  | {
      target: "chapter_beats";
      chapterNumber: number;
      beforeJson: string;
      afterJson: string;
    }
  | {
      target: "world_bible";
      beforeText: string;
      afterText: string;
    }
  | {
      target: "style_guide";
      beforeText: string;
      afterText: string;
    }
  | {
      target: "memory";
      entityType: "character" | "foreshadowing" | "canonical_fact" | "director_note";
      operation: "upsert" | "delete";
      entityLabel: string;
      beforeJson: string;
      afterJson: string;
    };

export interface ChatProposal {
  id: string;
  status: "pending" | "applied" | "rejected" | "superseded";
  summary: string;
  payload: ChatProposalPayload;
  createdAt: string;
  appliedAt?: string;
  rejectedAt?: string;
  checkpointId?: string;
  acceptedHunkIds?: string[];
}

export interface ChatToolCallTrace {
  id: string;
  name: string;
  argumentsSummary: string;
  resultSummary: string;
  ok: boolean;
  durationMs: number;
}

export interface ChatMessageRecord {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: ChatMode;
  contextRefs?: ChatContextRef[];
  reasoning?: string;
  toolTraces?: ChatToolCallTrace[];
  proposalIds?: string[];
  model?: string;
  degradedReason?: string;
  usage?: {
    promptTokens: number;
    cacheHitTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
  };
  createdAt: string;
}

export interface ChatCheckpoint {
  id: string;
  sessionId: string;
  proposalId: string;
  summary: string;
  target: "chapter" | "multi_chapter" | "chapter_beats" | "world_bible" | "style_guide" | "memory";
  chapterNumber?: number;
  entityType?: "character" | "foreshadowing" | "canonical_fact" | "director_note";
  beforeTitle?: string;
  beforeContent: string;
  multiChapterSnapshots?: Array<{
    chapterNumber: number;
    beforeTitle: string;
    beforeContent: string;
  }>;
  createdAt: string;
  restoredAt?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  mode: ChatMode;
  modelOverride?: ModelRouteItem;
  messages: ChatMessageRecord[];
  proposals: ChatProposal[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  mode: ChatMode;
  messageCount: number;
  pendingProposalCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatModelOption {
  id: string;
  label: string;
  group: "novel" | "provider";
  route: ModelRouteItem;
  isDefault?: boolean;
}

export type ChatStreamEvent =
  | { type: "chat_meta"; sessionId: string; userMessageId: string; mode: ChatMode; model: string }
  | { type: "chat_thinking_delta"; delta: string }
  | { type: "chat_text_delta"; delta: string }
  | { type: "chat_tool_start"; id: string; name: string; argumentsSummary: string }
  | {
      type: "chat_tool_result";
      id: string;
      name: string;
      ok: boolean;
      resultSummary: string;
      durationMs: number;
    }
  | { type: "chat_proposal"; proposal: ChatProposal }
  | { type: "chat_degraded"; reason: string }
  | {
      type: "chat_done";
      message: ChatMessageRecord;
      proposals: ChatProposal[];
      sessionTitle: string;
    }
  | { type: "chat_error"; message: string };

export interface IdeDiagnosticItem {
  id: string;
  source: "linter" | "consistency";
  code: string;
  severity: "error" | "warn";
  paragraphIndex?: number;
  snippet: string;
  detail: string;
  suggestion?: string;
}

export interface ChapterDiagnosticsResponse {
  ok: boolean;
  chapterNumber: number;
  lintReport: LintReport | null;
  consistencyReport: ConsistencyCheckReportData | null;
  items: IdeDiagnosticItem[];
}

export type IdeWorkspaceTab =
  | { id: string; kind: "chapter"; chapterNumber: number; title: string }
  | { id: "world_bible"; kind: "world_bible"; title: string }
  | { id: "style_guide"; kind: "style_guide"; title: string }
  | { id: string; kind: "chapter_beats"; chapterNumber: number; title: string };

export interface CharacterVoiceEvalData {
  name: string;
  role: string;
  dialogueLines: number;
  dialogueShare: number;
  avgUtteranceChars: number;
  questionRatio: number;
  exclamationRatio: number;
  lexicalDiversity: number;
  sampleLine?: string;
}

export interface CharacterPresenceEvalData {
  name: string;
  role: string;
  activityState: string;
  chaptersAppeared: number;
  appearanceRate: number;
  mentionCount: number;
  dialogueLines: number;
  firstChapter: number | null;
  lastChapter: number | null;
}

export interface NovelEvalReportData {
  slug: string;
  title: string;
  genre: string;
  narrativeMode: string;
  serialMode: string;
  evaluatedAt: string;
  chaptersEvaluated: number;
  targetTotalChapters: number;
  totalWords: number;
  avgWordsPerChapter: number;
  quality: {
    avgFreshLintScore: number;
    minFreshLintScore: number;
    avgFinalScore: number | null;
    avgCriticOverall: number | null;
    avgNaturalness: number | null;
    avgClarity: number | null;
    avgEngagement: number | null;
    lineEditorAppliedRate: number;
    avgLineEditorLintGain: number | null;
    per10kWords: {
      tier1Cliches: number;
      tier2Cliches: number;
      microTics: number;
      crossChapterEchoes: number;
      endingMotifEchoes: number;
      expositionWalls: number;
      telegraphicRuns: number;
      lectureDialogues: number;
    };
  };
  consistency: {
    totalCharacters: number;
    activeCharacters: number;
    dormantCharacters: number;
    retiredCharacters: number;
    coreFactsCoverageRate: number;
    foreshadowingTotal: number;
    foreshadowingOpen: number;
    foreshadowingResolved: number;
    foreshadowingResolutionRate: number;
    canonicalFactsActive: number;
    canonicalFactsPinned: number;
    volumeSummariesCount: number;
    sagaSummariesCount: number;
    worldLedgerFactions: number;
    worldLedgerRegions: number;
    auditReportsCount: number;
    styleReferenceEnabled: boolean;
  };
  pacing: {
    emotionalBeatCounts: Record<string, number>;
    maxConsecutiveBuildup: number;
    payoffOrReversalRatio: number;
  };
  cost: {
    totalPromptTokens: number;
    totalCacheHitTokens: number;
    totalCompletionTokens: number;
    promptCacheHitRate: number;
    estimatedCostUsd: number;
    costPerChapterUsd: number;
    costPer10kWordsUsd: number;
  };
  voiceDistinctiveness: {
    score: number;
    attributedDialogueLines: number;
    totalDialogueLines: number;
    attributionRate: number;
    speakers: CharacterVoiceEvalData[];
  };
  characterPresence: CharacterPresenceEvalData[];
  weakestChapters: Array<{ chapterNumber: number; title: string; score: number; topIssue: string }>;
  findings: string[];
}

/** Chapters removed from the end of the book, kept so they can be put back */
export interface DeletedChapters {
  id: string;
  fromChapter: number;
  toChapter: number;
  titles: string[];
  deletedAt: string;
}
