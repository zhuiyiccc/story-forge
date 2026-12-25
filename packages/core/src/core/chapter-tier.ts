import type {
  AutonomyMode,
  ChapterBeats,
  CraftStrategyConfig,
  ModelRoute,
  NovelConfig,
  VolumeOutline,
} from "../schemas/index.js";
import type { VolumeClosingContext } from "./closing-mode.js";

export type ChapterTier = "standard" | "key";

export const AUTONOMY_MODE_LABELS: Record<AutonomyMode, string> = {
  director_every_chapter: "L2 精雕导演（每章审细纲）",
  director_key_chapters: "L3 关键章导演（推荐）",
  full_auto: "L4 全自动巡航",
};

export interface OutlinePauseDecision {
  pause: boolean;
  reason?: string;
}

/**
 * Deterministically decides whether execution should pause after generating L3 beats
 * so the human director can review/edit the outline before drafting prose.
 */
export function shouldPauseAfterOutline(input: {
  autonomyMode?: AutonomyMode;
  tier: ChapterTier;
  tierReasons?: string[];
  outlineOnly?: boolean;
}): OutlinePauseDecision {
  if (input.outlineOnly) {
    return { pause: true, reason: "单章细纲预览（--outline-only）" };
  }
  const mode = input.autonomyMode ?? "director_key_chapters";
  if (mode === "director_every_chapter") {
    return { pause: true, reason: "L2 精雕导演模式：每章细纲完成后等待拍板" };
  }
  if (mode === "director_key_chapters" && input.tier === "key") {
    const why =
      input.tierReasons && input.tierReasons.length > 0
        ? input.tierReasons.join(" / ")
        : "关键章";
    return {
      pause: true,
      reason: `L3 关键章导演模式：本章为关键章（${why}），细纲已生成等待拍板`,
    };
  }
  return { pause: false };
}

export interface ChapterTierClassification {
  tier: ChapterTier;
  reasons: string[];
}

export interface ClassifyChapterTierInput {
  chapterNumber: number;
  volumeOutline?: VolumeOutline | null;
  closingContext?: VolumeClosingContext | null;
  beats?: Pick<ChapterBeats, "emotionalBeat"> | null;
}

/**
 * Deterministically identifies high-leverage chapters ("key") where extra creative
 * investment (two-angle Outliner bake-off or stronger Writer route) yields outsized
 * impact on reader retention across any genre.
 */
export function classifyChapterTier(input: ClassifyChapterTierInput): ChapterTierClassification {
  const reasons: string[] = [];

  if (input.chapterNumber <= 3) {
    reasons.push(`黄金开篇第${input.chapterNumber}章`);
  }

  if (input.closingContext && input.closingContext.mode !== "normal") {
    reasons.push(
      input.closingContext.mode === "book_finale"
        ? "全书终局收官章"
        : `第${input.closingContext.volumeNumber}卷高潮收官章`,
    );
  }

  if (input.volumeOutline?.milestones?.some((m) => m.targetChapter === input.chapterNumber)) {
    reasons.push("分卷核心里程碑章");
  }

  if (input.beats?.emotionalBeat === "climax_closure") {
    reasons.push("卷高潮收束节拍");
  }

  return {
    tier: reasons.length > 0 ? "key" : "standard",
    reasons,
  };
}

export function shouldRunOutlinerBakeoff(
  strategy: CraftStrategyConfig["outlinerBakeoff"] | undefined,
  tier: ChapterTier,
): boolean {
  const mode = strategy ?? "key_chapters";
  if (mode === "off") return false;
  if (mode === "always") return true;
  return tier === "key";
}

export interface ResolvedWriterRoute {
  routeOverride?: ModelRoute;
  upgraded: boolean;
  source: "writer" | "writerKeyChapter" | "architect_pro";
  effectiveModel: string;
}

/**
 * Resolves whether a chapter should use the default `writer` route or an upgraded
 * high-craft model route for key chapters, respecting explicit budget safety defaults.
 */
export function resolveWriterRouteForChapter(
  config: Pick<NovelConfig, "models" | "style">,
  tier: ChapterTier,
): ResolvedWriterRoute {
  const baseWriter = config.models.writer;
  const upgradeMode = config.style.craft?.keyChapterWriterUpgrade ?? "explicit_route";

  if (tier !== "key" || upgradeMode === "off") {
    return {
      upgraded: false,
      source: "writer",
      effectiveModel: baseWriter.model,
    };
  }

  if (config.models.writerKeyChapter) {
    const explicit = config.models.writerKeyChapter;
    const isDifferent =
      explicit.provider !== baseWriter.provider ||
      explicit.model !== baseWriter.model ||
      explicit.thinking !== baseWriter.thinking;
    return {
      routeOverride: explicit,
      upgraded: isDifferent,
      source: "writerKeyChapter",
      effectiveModel: explicit.model,
    };
  }

  if (upgradeMode === "auto_pro") {
    const pro = config.models.architect;
    const isDifferent =
      pro.provider !== baseWriter.provider ||
      pro.model !== baseWriter.model ||
      pro.thinking !== baseWriter.thinking;
    if (isDifferent) {
      const upgradedRoute: ModelRoute = {
        ...pro,
        maxTokens: Math.max(pro.maxTokens, baseWriter.maxTokens),
        temperature: pro.thinking ? undefined : (baseWriter.temperature ?? 0.8),
      };
      return {
        routeOverride: upgradedRoute,
        upgraded: true,
        source: "architect_pro",
        effectiveModel: upgradedRoute.model,
      };
    }
  }

  return {
    upgraded: false,
    source: "writer",
    effectiveModel: baseWriter.model,
  };
}
