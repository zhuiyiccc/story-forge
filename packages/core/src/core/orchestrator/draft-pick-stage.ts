import type {
  ChapterReviewLog,
  CriticReview,
  EngineEvent,
  NovelConfig,
  StyleLintReport,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { buildCandidateMessages, chooseAngles, type CandidatePromptInput } from "../../agents/candidate-writer.js";
import { cleanChapterOutput } from "../../agents/writer.js";
import { countChineseWords } from "../../quality/text-utils.js";
import { clearFactState } from "./fact-stage.js";
import { classifyChapterTier, resolveWriterRouteForChapter } from "../chapter-tier.js";
import { detectDraftSpoilerLeaks, type LockedSpoilerTerm } from "../spoiler-guard.js";

export interface DraftCandidate {
  index: number;
  body: string;
  words: number;
  /** Things code noticed; shown to the reader, never used to block */
  notes: string[];
  angle: number;
}

const MAX_CANDIDATES = 5;
const fileOf = (index: number) => `candidate-${index}.json`;
const PICK_FILE = "pick.json";

async function readCandidates(repo: NovelRepository, chapterNumber: number): Promise<DraftCandidate[]> {
  const files = await Promise.all(
    Array.from({ length: MAX_CANDIDATES }, (_, i) => repo.readTempFile(chapterNumber, fileOf(i + 1))),
  );
  return files.filter((f): f is string => Boolean(f)).map((f) => JSON.parse(f) as DraftCandidate);
}

async function readPick(
  repo: NovelRepository,
  chapterNumber: number,
): Promise<{ index: number; by: "user" | "code" } | null> {
  const raw = await repo.readTempFile(chapterNumber, PICK_FILE);
  return raw ? (JSON.parse(raw) as { index: number; by: "user" | "code" }) : null;
}

/** A full batch nobody has chosen from yet. */
export async function readWaitingDrafts(
  repo: NovelRepository,
  chapterNumber: number,
  count: number,
): Promise<DraftCandidate[] | null> {
  if (await readPick(repo, chapterNumber)) return null;
  const candidates = await readCandidates(repo, chapterNumber);
  return candidates.length >= count ? candidates : null;
}

export async function pickDraft(repo: NovelRepository, chapterNumber: number, index: number): Promise<void> {
  if (!(await readCandidates(repo, chapterNumber)).some((c) => c.index === index)) {
    throw new Error(`第 ${chapterNumber} 章没有第 ${index} 稿可选`);
  }
  await repo.writeTempFile(chapterNumber, PICK_FILE, JSON.stringify({ index, by: "user" }));
}

export async function clearSavedDrafts(repo: NovelRepository, chapterNumber: number): Promise<void> {
  await clearFactState(repo, chapterNumber);
  const files = [PICK_FILE, ...Array.from({ length: MAX_CANDIDATES }, (_, i) => fileOf(i + 1))];
  await Promise.all(
    files.map(async (f) => {
      if (await repo.readTempFile(chapterNumber, f)) await repo.writeTempFile(chapterNumber, f, "");
    }),
  );
}

export type DraftPickResult =
  | { status: "waiting"; count: number }
  | {
      status: "picked";
      body: string;
      lint: StyleLintReport;
      review: CriticReview;
      notes: string[];
      draftPick: NonNullable<ChapterReviewLog["draftPick"]>;
    };

export async function runDraftPickStage(params: {
  repo: NovelRepository;
  gateway: LLMGateway;
  emit: (event: EngineEvent) => void;
  config: NovelConfig;
  prompt: CandidatePromptInput;
  tier: ReturnType<typeof classifyChapterTier>["tier"];
  lint: (body: string) => StyleLintReport;
  lockedSpoilers: LockedSpoilerTerm[];
  /** Nobody is there to choose: take the draft with the fewest problems code can see */
  autoPick: boolean;
}): Promise<DraftPickResult> {
  const { repo, gateway, emit, config, lint } = params;
  const { chapterNumber } = params.prompt.beats;
  const count = config.style.craft.draftCandidates;

  let candidates = await readCandidates(repo, chapterNumber);
  const have = new Set(candidates.map((c) => c.index));
  let pick = await readPick(repo, chapterNumber);
  const missing = pick
    ? []
    : Array.from({ length: count }, (_, i) => i + 1).filter((i) => !have.has(i));

  if (missing.length > 0) {
    emit({ type: "stage_started", chapterNumber, stage: "DRAFT" });
    const recentLogs = await Promise.all(
      [chapterNumber - 1, chapterNumber - 2].filter((n) => n > 0).map((n) => repo.readReviewLog(n)),
    );
    const angles = chooseAngles(count, recentLogs.flatMap((l) => l?.draftPick?.angle ?? []));
    const { routeOverride } = resolveWriterRouteForChapter(config, params.tier);
    const settled = await Promise.allSettled(
      missing.map(async (index) => {
        const angle = angles[index - 1] ?? 0;
        const result = await gateway.complete({
          role: "writer",
          messages: buildCandidateMessages(params.prompt, angle),
          label: `writer:candidate-${index}:ch-${chapterNumber}`,
          ...(routeOverride ? { routeOverride } : {}),
        });
        const body = cleanChapterOutput(result.content);
        if (!body) throw new Error(`第 ${chapterNumber} 章第 ${index} 稿为空`);
        const report = lint(body);
        const candidate: DraftCandidate = {
          index,
          angle,
          body,
          words: countChineseWords(body),
          notes: [
            ...(result.finishReason === "length" ? ["达到输出上限，结尾可能不完整"] : []),
            ...detectDraftSpoilerLeaks(body, params.lockedSpoilers).map(
              (l) => `提到了「${l.term}」，原计划在${l.source}揭开`,
            ),
            ...(report.verdict === "HARD_FAIL"
              ? report.issues.filter((i) => i.severity === "hard").slice(0, 3).map((i) => i.detail)
              : []),
          ],
        };
        // Saved one by one, so a failed sibling never costs a finished draft
        await repo.writeTempFile(chapterNumber, fileOf(index), JSON.stringify(candidate));
      }),
    );
    const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
    if (failed) throw failed.reason;
    candidates = await readCandidates(repo, chapterNumber);
    emit({
      type: "stage_completed",
      chapterNumber,
      stage: "DRAFT",
      detail: `${candidates.length} 稿：${candidates.map((c) => `${c.words} 字`).join(" / ")}`,
    });
  }

  if (!pick && params.autoPick) {
    const best = [...candidates].sort(
      (a, b) => a.notes.length - b.notes.length || lint(b.body).score - lint(a.body).score,
    )[0]!;
    pick = { index: best.index, by: "code" };
    await repo.writeTempFile(chapterNumber, PICK_FILE, JSON.stringify(pick));
  }
  if (!pick) {
    emit({ type: "awaiting_pick", chapterNumber, kind: "drafts", count: candidates.length });
    return { status: "waiting", count: candidates.length };
  }

  const chosen = candidates.find((c) => c.index === pick.index);
  if (!chosen) throw new Error(`第 ${chapterNumber} 章选中的第 ${pick.index} 稿不存在`);
  const report = lint(chosen.body);
  return {
    status: "picked",
    body: chosen.body,
    lint: report,
    // No model judged this chapter; the log keeps its format with the text-check score.
    review: {
      pass: true,
      scoreBasis: "fallback",
      overallScore: report.score,
      naturalnessScore: report.score,
      continuityErrors: [],
      oocIssues: [],
      bloatIssues: [],
      naturalnessIssues: [],
      engagementIssues: [],
      beatCoverage: { coveredCount: params.prompt.beats.beats.length, missingBeats: [] },
      revisionInstructions: "",
    },
    notes: chosen.notes,
    draftPick: { by: pick.by, index: chosen.index, candidates: candidates.length, angle: chosen.angle },
  };
}
