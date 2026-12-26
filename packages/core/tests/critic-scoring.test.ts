import { describe, expect, it } from "vitest";
import {
  CRITIC_REWRITE_GATES,
  CriticReviewSchema,
  LOCAL_FIX_MIN_OVERALL,
  computeCompositeScore,
  rescoreLegacyReview,
  scoreCriticReview,
  type ChapterReviewLog,
  type CriticReview,
} from "../src/index.js";

function review(overrides: Record<string, unknown> = {}): CriticReview {
  return CriticReviewSchema.parse({
    pass: true,
    overallScore: 86,
    naturalnessScore: 85,
    clarityScore: 86,
    engagementScore: 85,
    hookPullScore: 84,
    beatCoverage: { coveredCount: 4, missingBeats: [] },
    ...overrides,
  });
}
const engagement = (...types: string[]) => types.map((type) => ({ type, fixAdvice: "x" }));
const continuity = (...severities: string[]) =>
  severities.map((severity) => ({ severity, description: "x", fixSuggestion: "x" }));

describe("deterministic critic scoring", () => {
  it("separates clean and flawed drafts that received identical model scores", () => {
    const clean = scoreCriticReview(review());
    const flawed = scoreCriticReview(
      review({
        continuityErrors: continuity("minor", "minor"),
        engagementIssues: engagement("unclear_plot", "unexplained_jump", "weak_chapter_hook"),
      }),
    );
    expect(clean.overallScore).toBe(96);
    expect(clean.overallScore - flawed.overallScore).toBeGreaterThanOrEqual(5);
    expect(flawed.modelScores?.overallScore).toBe(86);
  });

  it("only lowers the dimension an issue belongs to", () => {
    const scored = scoreCriticReview(review({ engagementIssues: engagement("riddle_speak") }));
    expect(scored.clarityScore).toBe(88);
    expect(scored.engagementScore).toBe(96);
    expect(scored.hookPullScore).toBe(96);
  });

  it("keeps failing model scores as a veto and ignores inflated ones", () => {
    expect(scoreCriticReview(review({ clarityScore: 62 })).clarityScore).toBe(62);
    const severe = scoreCriticReview(
      review({
        clarityScore: 99,
        engagementIssues: engagement("riddle_speak", "riddle_speak", "unexplained_jump", "unclear_plot"),
      }),
    );
    expect(severe.clarityScore).toBeLessThan(CRITIC_REWRITE_GATES.clarity);
  });

  it("allows a local fix for one critical error on an otherwise ordinary draft, not for several", () => {
    const issues = {
      engagementIssues: engagement("unexplained_jump", "weak_chapter_hook"),
      naturalnessIssues: [{ type: "robotic_dialogue", quote: "x", polishAdvice: "x" }],
    };
    const one = scoreCriticReview(review({ ...issues, continuityErrors: continuity("critical", "minor") }));
    const three = scoreCriticReview(
      review({ ...issues, continuityErrors: continuity("critical", "critical", "critical") }),
    );
    expect(one.overallScore).toBeGreaterThanOrEqual(LOCAL_FIX_MIN_OVERALL);
    expect(three.overallScore).toBeLessThan(LOCAL_FIX_MIN_OVERALL);
  });

  it("accepts the advice under a sibling list's key name, but not a missing one", () => {
    const parse = (issue: object) =>
      CriticReviewSchema.safeParse({
        pass: true,
        overallScore: 80,
        naturalnessScore: 80,
        beatCoverage: { coveredCount: 1 },
        engagementIssues: [{ type: "unclear_plot", ...issue }],
      });
    expect(parse({ fixSuggestion: "补一句" }).data?.engagementIssues[0]?.fixAdvice).toBe("补一句");
    expect(parse({ fixAdvice: "a", fixSuggestion: "b" }).data?.engagementIssues[0]?.fixAdvice).toBe("a");
    expect(parse({}).success).toBe(false);
  });

  it("ranks one critical error below many minor issues", () => {
    const critical = scoreCriticReview(
      review({
        continuityErrors: continuity("critical", "minor", "minor", "minor"),
        engagementIssues: engagement("unclear_plot", "unexplained_jump", "weak_conflict"),
      }),
    );
    const manyMinor = scoreCriticReview(
      review({
        continuityErrors: continuity(...Array(7).fill("minor")),
        oocIssues: [{ character: "x", description: "x" }],
        engagementIssues: engagement("weak_chapter_hook", "missing_emotional_pulse", "flat_spotlight", "unclear_plot"),
      }),
    );
    expect(critical.overallScore).toBeLessThan(manyMinor.overallScore);
  });

  it("does not let a perfect lint score hide a weak review in the composite", () => {
    const weak = scoreCriticReview(review({ continuityErrors: continuity("critical", "critical") }));
    const lint = { score: 100 } as Parameters<typeof computeCompositeScore>[0];
    expect(computeCompositeScore(lint, weak)).toBe(Math.round(20 + weak.overallScore * 0.8));
  });

  it("does not invent scores for dimensions the Critic never assessed", () => {
    const scored = scoreCriticReview(
      review({ hookPullScore: undefined, engagementIssues: engagement("unclear_plot") }),
    );
    expect(scored.hookPullScore).toBeUndefined();
    expect(scored.overallScore).toBe(94);
  });

  it("is idempotent, and rescoring leaves new logs and issue-less fallbacks untouched", () => {
    const scored = scoreCriticReview(review({ clarityScore: 62 }));
    expect(scoreCriticReview(scored)).toEqual(scored);

    const asLog = (criticReview: CriticReview) => ({ criticReview }) as ChapterReviewLog;
    expect(rescoreLegacyReview(asLog(scored))).toBe(scored);
    const fallback = review({ pass: false, overallScore: 52 });
    expect(rescoreLegacyReview(asLog(fallback))).toBe(fallback);
    expect(rescoreLegacyReview(asLog(review())).overallScore).toBe(96);
  });
});
