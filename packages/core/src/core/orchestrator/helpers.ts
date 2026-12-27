import {
  hasElevationTargets,
  type ArcAuditReport,
  type AutonomyMode,
  type CharacterState,
  type CriticReview,
  type EngineEventListener,
  type ForeshadowingItem,
  type PickKind,
  type RunStage,
  type StyleLintReport,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";

export interface RunOptions {
  chapters?: number;
  resume?: boolean;
  /** Two-stage co-creation: pause after generating L3 beats so human director can review/edit before drafting */
  outlineOnly?: boolean;
  /** Optional per-run override of craft.autonomyMode (L2 director_every_chapter | L3 director_key_chapters | L4 full_auto) */
  autonomyMode?: AutonomyMode;
  /** Optional one-shot director instruction applied to the next chapter in this run */
  directorNote?: string;
  onEvent?: EngineEventListener;
  signal?: AbortSignal;
}

export interface RunSummary {
  chaptersCompletedThisRun: number;
  lastCompletedChapter: number;
  totalCompletedChapters: number;
  stoppedEarly?: boolean;
  pausedAfterOutline?: boolean;
  /** What the author has to decide about `plannedChapter` before it can go on */
  awaitingPick?: PickKind;
  plannedChapter?: number;
  pauseReason?: string;
}

export interface ReviseCommittedChapterOptions {
  chapterNumber: number;
  instruction: string;
  mode?: "polish" | "rewrite";
  resyncState?: boolean;
  onEvent?: EngineEventListener;
}

export interface ReviseCommittedChapterResult {
  chapterNumber: number;
  title: string;
  mode: "polish" | "rewrite";
  wordCount: number;
  finalScore: number;
  lintReport: StyleLintReport;
  criticReview?: CriticReview;
  resynced: boolean;
}

export interface ResyncChapterStateResult {
  chapterNumber: number;
  mode: "full_state" | "summary_only";
  warnings: string[];
}

export interface ExtendNovelOptions {
  addVolumes?: number;
  newTargetTotalChapters?: number;
  serialMode?: "fixed" | "ongoing";
  directionHint?: string;
  planNextSagaNow?: boolean;
  onEvent?: EngineEventListener;
}

export interface ExtendNovelResult {
  previousTargetTotalChapters: number;
  targetTotalChapters: number;
  serialMode: "fixed" | "ongoing";
  plannedVolumes: number;
  addedPlannedVolumes: number;
}

export const STAGE_ORDER: Record<RunStage, number> = {
  AUDIT: 0,
  OUTLINE: 1,
  DRAFT: 2,
  LINT: 3,
  CRITIC: 4,
  POLISH: 5,
  EXTRACT: 6,
  COMMIT: 7,
};

export function computeCompositeScore(lint: StyleLintReport, critic?: CriticReview): number {
  if (!critic) return lint.score;
  // Derived overall scores already aggregate every dimension; weighting the dimensions again would dilute them.
  if (critic.scoreBasis === "issues") {
    return Math.round(lint.score * 0.2 + critic.overallScore * 0.8);
  }
  if (
    typeof critic.clarityScore === "number" &&
    typeof critic.engagementScore === "number" &&
    typeof critic.hookPullScore === "number"
  ) {
    return Math.round(
      lint.score * 0.2 +
        critic.overallScore * 0.22 +
        critic.naturalnessScore * 0.14 +
        critic.clarityScore * 0.16 +
        critic.engagementScore * 0.14 +
        critic.hookPullScore * 0.14,
    );
  }
  if (typeof critic.clarityScore === "number" && typeof critic.engagementScore === "number") {
    return Math.round(
      lint.score * 0.25 +
        critic.overallScore * 0.25 +
        critic.naturalnessScore * 0.15 +
        critic.clarityScore * 0.175 +
        critic.engagementScore * 0.175,
    );
  }
  return Math.round(lint.score * 0.35 + critic.overallScore * 0.4 + critic.naturalnessScore * 0.25);
}

/**
 * Allows extra safe expansion headroom when LineEditor is asked to deepen a flat spotlight,
 * emotional pulse, or chapter hook rather than only trimming bloat.
 */
export function resolveEffectiveMaxExpandRatio(
  baseMaxSafeExpandRatio: number,
  critic?: CriticReview,
): number {
  return hasElevationTargets(critic) ? Math.max(baseMaxSafeExpandRatio, 0.22) : baseMaxSafeExpandRatio;
}

export interface LineEditorGuardInput {
  beforeLint: StyleLintReport;
  candidateLint: StyleLintReport;
  wordCountBefore: number;
  wordCountAfter: number;
  maxSafeTrimRatio: number;
  maxSafeExpandRatio: number;
  maxScoreDrop: number;
  targetMinWords?: number;
  beforeHardGateViolations?: number;
  candidateHardGateViolations?: number;
  candidateHardGateReason?: string;
}

export interface LineEditorGuardResult {
  allow: boolean;
  reason?: string;
}

export function evaluateLineEditorGuard(input: LineEditorGuardInput): LineEditorGuardResult {
  const {
    beforeLint,
    candidateLint,
    wordCountBefore,
    wordCountAfter,
    maxSafeTrimRatio,
    maxSafeExpandRatio,
    maxScoreDrop,
    targetMinWords,
  } = input;

  const trimRatio =
    wordCountBefore > 0 ? (wordCountBefore - wordCountAfter) / wordCountBefore : 0;
  const expandRatio =
    wordCountBefore > 0 ? (wordCountAfter - wordCountBefore) / wordCountBefore : 0;
  const safeMaxExpandedWords = Math.max(
    Math.ceil(wordCountBefore * (1 + maxSafeExpandRatio)),
    targetMinWords && wordCountBefore < targetMinWords
      ? Math.ceil(targetMinWords * (1 + maxSafeExpandRatio))
      : 0,
  );

  if (candidateLint.issues.some((i) => i.code === "truncated_ending")) {
    return { allow: false, reason: "精修稿疑似截断" };
  }
  if (trimRatio > maxSafeTrimRatio) {
    return {
      allow: false,
      reason: `精修过度缩水 ${(trimRatio * 100).toFixed(1)}% > 上限 ${(maxSafeTrimRatio * 100).toFixed(0)}%（防削成干瘪提纲）`,
    };
  }
  if (expandRatio > maxSafeExpandRatio && wordCountAfter > safeMaxExpandedWords) {
    return {
      allow: false,
      reason: `精修违规扩写 +${(expandRatio * 100).toFixed(1)}%`,
    };
  }
  if (candidateLint.metrics.tier1Count > beforeLint.metrics.tier1Count) {
    return {
      allow: false,
      reason: `精修引入禁用 Tier-1 AI 套话 (${beforeLint.metrics.tier1Count} → ${candidateLint.metrics.tier1Count})`,
    };
  }
  const beforeLedgerErrs = beforeLint.issues.filter((i) => i.code === "ledger_math_mismatch").length;
  const afterLedgerErrs = candidateLint.issues.filter((i) => i.code === "ledger_math_mismatch").length;
  if (afterLedgerErrs > beforeLedgerErrs) {
    return {
      allow: false,
      reason: `精修改错核心数值状态 (${beforeLedgerErrs} → ${afterLedgerErrs})`,
    };
  }
  const beforeHardViolations = input.beforeHardGateViolations ?? 0;
  const candidateHardViolations = input.candidateHardGateViolations ?? 0;
  if (candidateHardViolations > beforeHardViolations) {
    return {
      allow: false,
      reason: input.candidateHardGateReason
        ? `精修破坏硬门禁契约/剧透隔离（${input.candidateHardGateReason}）`
        : `精修新增硬门禁违规 (${beforeHardViolations} → ${candidateHardViolations})`,
    };
  }
  if (candidateLint.verdict === "HARD_FAIL" && beforeLint.verdict !== "HARD_FAIL") {
    return {
      allow: false,
      reason: `精修后降级为 HARD_FAIL (${beforeLint.score} → ${candidateLint.score})`,
    };
  }
  if (candidateLint.score < beforeLint.score - maxScoreDrop) {
    return {
      allow: false,
      reason: `精修后 Linter 得分下降 (${beforeLint.score} → ${candidateLint.score})`,
    };
  }
  return { allow: true };
}

export function applyAuditForeshadowingClosures(
  items: ForeshadowingItem[],
  audit: ArcAuditReport | undefined,
  chapterNumber: number,
): ForeshadowingItem[] {
  if (!audit || audit.foreshadowingIdsToClose.length === 0) {
    return items.map((i) => ({ ...i, clues: [...i.clues] }));
  }
  const closeMap = new Map(audit.foreshadowingIdsToClose.map((c) => [c.id, c]));
  return items.map((orig) => {
    const item = { ...orig, clues: [...orig.clues] };
    const closeCmd = closeMap.get(item.id);
    if (closeCmd && (item.status === "open" || item.status === "hinted")) {
      item.status = closeCmd.status;
      if (closeCmd.status === "resolved") {
        item.resolvedChapter = chapterNumber - 1;
      }
      item.resolutionNote = `[ArcAudit ch.${chapterNumber}] ${closeCmd.reason}`;
    }
    return item;
  });
}

export function buildResolvedSearchKeywords(input: {
  rawTerms?: Array<string | undefined>;
  featuredCharRefs?: string[];
  foreshadowingRefs?: string[];
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
}): string[] {
  const out = new Set<string>();
  const addPhraseOrTokens = (text?: string) => {
    if (!text) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    for (const part of trimmed.split(/[，。！？；：、“”‘’（）()【】[\]\n\r\t]+/)) {
      const clean = part.trim();
      if (!clean) continue;
      const len = Array.from(clean).length;
      if (len >= 2 && len <= 12) {
        out.add(clean);
      } else if (len > 12) {
        out.add(Array.from(clean).slice(0, 10).join(""));
      }
    }
  };

  for (const ref of input.featuredCharRefs ?? []) {
    const cleanRef = ref.trim();
    if (!cleanRef) continue;
    const matched = input.characters.find(
      (c) => c.id === cleanRef || c.name === cleanRef || c.aliases.includes(cleanRef),
    );
    if (matched) {
      out.add(matched.name);
      for (const alias of matched.aliases) {
        if (Array.from(alias.trim()).length >= 2) out.add(alias.trim());
      }
    } else if (!/^(?:char|npc|role)_[a-z0-9_-]+$/i.test(cleanRef)) {
      addPhraseOrTokens(cleanRef);
    }
  }

  for (const fsRef of input.foreshadowingRefs ?? []) {
    const cleanRef = fsRef.trim();
    if (!cleanRef) continue;
    const matchedFs = input.foreshadowing.find((f) => f.id === cleanRef);
    if (matchedFs) {
      for (const clue of matchedFs.clues) {
        addPhraseOrTokens(clue);
      }
      addPhraseOrTokens(matchedFs.summary);
    } else if (!/^fs_[a-z0-9_-]+$/i.test(cleanRef)) {
      addPhraseOrTokens(cleanRef);
    }
  }

  for (const term of input.rawTerms ?? []) {
    addPhraseOrTokens(term);
  }

  return Array.from(out).slice(0, 18);
}

export async function syncRunStateUsageOnly(
  repo: NovelRepository,
  gateway: LLMGateway,
): Promise<void> {
  const latest = await repo.readRunState();
  const usage = gateway.getUsage();
  if (
    usage.totalPromptTokens !== latest.usage.totalPromptTokens ||
    usage.totalCompletionTokens !== latest.usage.totalCompletionTokens ||
    usage.estimatedCostUsd !== latest.usage.estimatedCostUsd
  ) {
    await repo.writeRunState({
      ...latest,
      usage,
      updatedAt: new Date().toISOString(),
    });
  }
}
