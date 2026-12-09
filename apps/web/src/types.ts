export type ReadingTheme = "light" | "sepia" | "dark";
export type FontSize = "sm" | "md" | "lg";

export interface JobSnapshot {
  jobId: string;
  slug: string;
  kind: "init" | "run";
  status: "running" | "completed" | "failed" | "stopped";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  targetChapters?: number;
  stopRequested: boolean;
}

export interface HealthInfo {
  ok: boolean;
  version: string;
  novelsRootDir: string;
  hasDeepSeekKey: boolean;
  activeJobs: JobSnapshot[];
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
  job: JobSnapshot | null;
}

export interface ChapterListItem {
  chapterNumber: number;
  volumeNumber: number;
  title: string;
  wordCount: number;
  openingType: string;
  endingType: string;
  emotionalBeat?: string;
  conflictPattern: string;
  summary: string;
  closingScenePattern?: string;
  finalScore: number | null;
  linterScore: number | null;
  criticScore: number | null;
  naturalnessScore: number | null;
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
    volumeClosingWindow: number;
    openEnding: boolean;
    limits: { maxBudgetUsd: number; maxRewritesPerChapter: number };
    style: { pov: string; targetWords: { min: number; ideal: number; max: number } };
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
  stats: {
    totalWords: number;
    characterCount: number;
    foreshadowingTotal: number;
    foreshadowingOpen: number;
    foreshadowingResolved: number;
  };
  warnings: string[];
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
  beats: {
    povCharacter: string;
    openingType: string;
    endingType: string;
    emotionalBeat?: string;
    conflictPattern: string;
    featuredCharacters: string[];
    beats: Array<{
      order: number;
      sceneLocation: string;
      characters: string[];
      action: string;
      delta: string;
    }>;
    doNotRecap: string[];
  } | null;
  review: {
    attempts: number;
    prePolishLint: LintReport;
    postPolishLint?: LintReport;
    lineEditorApplied: boolean;
    lineEditorDecision: string;
    wordCountBeforePolish: number;
    wordCountAfterPolish: number;
    finalScore: number;
    warnings: string[];
    criticReview: {
      pass: boolean;
      overallScore: number;
      naturalnessScore: number;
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
      revisionInstructions: string;
    };
  } | null;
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
  envDetected: boolean;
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
    >;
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
  location: string;
  personalityCore: string;
  speechStyle: string;
  voiceSamples: string[];
  currentGoal: string;
  inventory: string[];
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
  pacingAdjustments: string[];
}

export interface MemoryPayload {
  characters: CharacterItem[];
  foreshadowing: ForeshadowingItem[];
  timeline: NovelOverview["timeline"];
  audits: AuditReport[];
  volumeSummaries: Array<{
    volumeNumber: number;
    title: string;
    chapterRange: [number, number];
    summary: string;
    majorConsequences: string[];
  }>;
}

export interface StreamBufferedEvent {
  seq: number;
  timestamp: string;
  event: Record<string, unknown> & { type: string };
}
