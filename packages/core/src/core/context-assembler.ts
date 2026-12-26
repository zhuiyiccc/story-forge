import { formatOutlineConflicts, formatPropTracksForPrompt } from "../agents/outline-checker.js";
import {
  BEAT_WEIGHT_LABELS,
  HOOK_TYPE_LABELS,
  RESOLUTION_TYPE_LABELS,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type NarrativeMode,
  type SagaSummary,
  type StyleReferenceProfile,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
  type WorldLedger,
} from "../schemas/index.js";
import type { HistorySearchHit } from "../storage/novel-repository.js";
import { formatNarrativeModeSystemDirective } from "./narrative-mode.js";
import { selectRelevantCanonicalFacts } from "./memory-selector.js";
import { formatNumericLedgerForPrompt } from "./numeric-ledger.js";
import { isTransientStateFact } from "./state-merger.js";
import { formatStyleReferenceForPrompt } from "./style-reference.js";
import { formatWorldLedgerForPrompt } from "./world-ledger.js";
import {
  stripLateRevealWorldBibleBlocks,
  type StaticPrefixAudience,
} from "./spoiler-guard.js";

/**
 * Strictly static prefix shared across chapters AND across roles (Outliner / Writer / Critic).
 * Shared World Bible + Style Guide + L1 BookOutline MUST come FIRST so all three roles hit the
 * exact same DeepSeek automatic disk prefix cache; roleInstruction comes last.
 * When `audience` is a chapter-level role (`outliner`/`writer`/`critic`/`co_writer`), late-game
 * spoilers (`endingAnchor`, future volumes' climax/keyTurningPoint, and explicitly marked late-reveal
 * World Bible secrets) are physically omitted in a volume-stable way so models cannot leak them early
 * while preserving cross-role & cross-chapter disk prefix caching within the volume.
 */
export function buildStaticSystemPrefix(input: {
  roleInstruction: string;
  worldBible: string;
  styleGuide: string;
  styleReference?: StyleReferenceProfile | null;
  bookOutline: BookOutline;
  narrativeMode?: NarrativeMode;
  audience?: StaticPrefixAudience;
  currentVolumeNumber?: number;
}): string {
  const audience = input.audience;
  const isChapterScopedRole =
    audience === "outliner" ||
    audience === "writer" ||
    audience === "critic" ||
    audience === "co_writer";
  const currentVolNum = input.currentVolumeNumber;
  const volumes = input.bookOutline.volumes;
  const effectiveWorldBible = isChapterScopedRole
    ? stripLateRevealWorldBibleBlocks(input.worldBible, {
        currentVolumeNumber: currentVolNum ?? 1,
        totalVolumes: volumes.length,
        audience,
      })
    : input.worldBible.trim();

  const volumeOverviewLines: string[] = [];
  if (isChapterScopedRole) {
    // Physical spoiler isolation: chapter-level roles see only past + current volume titles/goals
    // (never future volumes' climax/keyTurningPoint or verbatim current-volume twist inscriptions).
    const maxVisibleVol = currentVolNum ?? 1;
    const scopedVolumes = volumes.filter((v) => v.volumeNumber <= maxVisibleVol);
    const activeSlice = scopedVolumes.length > 0 ? scopedVolumes : volumes.slice(0, 1);
    if (activeSlice.length > 8) {
      const folded = activeSlice.slice(0, activeSlice.length - 6);
      const firstV = folded[0]?.volumeNumber ?? 1;
      const lastV = folded[folded.length - 1]?.volumeNumber ?? folded.length;
      volumeOverviewLines.push(
        `- 早期已归档卷（第${firstV}-${lastV}卷）：${folded.map((v) => `第${v.volumeNumber}卷《${v.title}》`).join(" → ")}`,
      );
    }
    const tailSlice = activeSlice.length > 8 ? activeSlice.slice(-6) : activeSlice;
    for (const v of tailSlice) {
      const goalText =
        v.volumeNumber < maxVisibleVol && v.goal.length > 64
          ? `${v.goal.slice(0, 62)}…`
          : v.goal;
      volumeOverviewLines.push(
        `- 第${v.volumeNumber}卷《${v.title}》（第${v.chapterRange[0]}-${v.chapterRange[1]}章）：阶段目标=${goalText}`,
      );
    }
  } else {
    if (volumes.length > 16) {
      const folded = volumes.slice(0, volumes.length - 10);
      const firstV = folded[0]?.volumeNumber ?? 1;
      const lastV = folded[folded.length - 1]?.volumeNumber ?? folded.length;
      volumeOverviewLines.push(
        `- 早期已归档卷（第${firstV}-${lastV}卷）：${folded.map((v) => `第${v.volumeNumber}卷《${v.title}》`).join(" → ")}`,
      );
    }
    const visibleStartIdx = volumes.length > 16 ? volumes.length - 10 : 0;
    for (let idx = visibleStartIdx; idx < volumes.length; idx++) {
      const v = volumes[idx]!;
      // For long serials (> 8 planned volumes), keep older archived volumes ultra-compact
      // and render the latest 6 volumes in full detail so the static prefix stays O(1) & cacheable.
      if (volumes.length > 8 && idx < volumes.length - 6) {
        const shortGoal = v.goal.length > 60 ? `${v.goal.slice(0, 58)}…` : v.goal;
        volumeOverviewLines.push(
          `- 第${v.volumeNumber}卷《${v.title}》（第${v.chapterRange[0]}-${v.chapterRange[1]}章）：${shortGoal}`,
        );
      } else {
        volumeOverviewLines.push(
          `- 第${v.volumeNumber}卷《${v.title}》（第${v.chapterRange[0]}-${v.chapterRange[1]}章）：目标=${v.goal}；高潮=${v.climax}；转折=${v.keyTurningPoint}`,
        );
      }
    }
  }
  const volumeOverview = volumeOverviewLines.join("\n");

  const styleReferenceBlock = formatStyleReferenceForPrompt(input.styleReference);
  // Keep static prefix 100% byte-identical across Outliner/Writer/Critic in EVERY volume (including final volume)
  const includeEndingAnchor = !isChapterScopedRole;

  return [
    "================ 固定设定：世界观与规则（World Bible） ================",
    effectiveWorldBible,
    "",
    "================ 固定设定：文风规范（Style Guide） ================",
    input.styleGuide.trim(),
    ...(styleReferenceBlock
      ? [
          "",
          "================ 固定设定：参考样章文风锚点（Style Reference） ================",
          styleReferenceBlock,
        ]
      : []),
    "",
    "================ 固定设定：全书主旨与当前阶段蓝图（L1） ================",
    `核心卖点：${input.bookOutline.premise}`,
    `核心主题：${input.bookOutline.theme}`,
    `主角成长弧线：${input.bookOutline.protagonistArc}`,
    ...(includeEndingAnchor ? [`结局锚点：${input.bookOutline.endingAnchor}`] : []),
    "分卷总览：",
    volumeOverview,
    "",
    "================ 固定设定：叙事清晰度与爽感节奏准则 ================",
    formatNarrativeModeSystemDirective(input.narrativeMode),
    "",
    "================ 当前节点职责与纪律 ================",
    input.roleInstruction.trim(),
  ].join("\n");
}

/**
 * Semi-static volume context: stable within a volume, only changes on volume switch or arc audit.
 */
export function buildVolumeContextMessage(input: {
  volumeOutline: VolumeOutline;
  volumeSummaries: VolumeSummary[];
  sagaSummaries?: SagaSummary[];
  /** Optional for backward compatibility; core chapter roles omit this here and render it once in dynamicCtx to keep volumeMsg cache-stable. */
  worldLedger?: WorldLedger | null;
  /** When set, trims the full-volume sketch list to a local sliding window around this chapter to reduce prompt crowding & spoiler drift. */
  focusChapterNumber?: number;
  /** Number of preceding chapter sketches to include when `focusChapterNumber` is set (default 1). */
  sketchWindowBefore?: number;
  /** Number of following chapter sketches to include when `focusChapterNumber` is set (default 1). */
  sketchWindowAfter?: number;
  /** When true (e.g. for Outliner), retains all volume milestones even when sketches are windowed. */
  keepAllMilestones?: boolean;
}): string {
  const parts: string[] = [];

  if (input.sagaSummaries && input.sagaSummaries.length > 0) {
    const sagas = input.sagaSummaries;
    if (sagas.length > 3) {
      const olderSagas = sagas.slice(0, sagas.length - 3);
      parts.push("【远古篇章极简索引（超长篇金字塔压缩）】");
      for (const s of olderSagas) {
        const changes =
          s.permanentWorldChanges.length > 0
            ? `｜永久格局：${s.permanentWorldChanges.slice(0, 2).join("；")}`
            : "";
        parts.push(
          `- 第${s.sagaNumber}篇《${s.title}》（第${s.volumeRange[0]}-${s.volumeRange[1]}卷）${changes}`,
        );
      }
      parts.push("");
    }
    const recentSagas = sagas.slice(-3);
    parts.push("【历史大篇章大事纪（压缩长程记忆）】");
    for (const s of recentSagas) {
      parts.push(
        `- 第${s.sagaNumber}篇《${s.title}》（第${s.volumeRange[0]}-${s.volumeRange[1]}卷 / 第${s.chapterRange[0]}-${s.chapterRange[1]}章）：${s.summary}`,
      );
      if (s.permanentWorldChanges.length > 0) {
        parts.push(`  不可逆格局变化：${s.permanentWorldChanges.join("；")}`);
      }
      if (s.keyCharacterArcs.length > 0) {
        parts.push(`  核心人物命运：${s.keyCharacterArcs.join("；")}`);
      }
    }
    parts.push("");
  }

  const sagaCoveredEnd = (input.sagaSummaries ?? []).reduce(
    (max, s) => Math.max(max, s.volumeRange[1]),
    0,
  );
  const recentVolSummaries = input.volumeSummaries.filter(
    (vs) =>
      vs.volumeNumber > sagaCoveredEnd ||
      vs.volumeNumber >= input.volumeOutline.volumeNumber - 2,
  );

  if (recentVolSummaries.length > 0) {
    parts.push("【近期前卷滚动总结】");
    for (const vs of recentVolSummaries) {
      parts.push(
        `- 第${vs.volumeNumber}卷《${vs.title}》（${vs.chapterRange[0]}-${vs.chapterRange[1]}章）：${vs.summary}`,
      );
      if (vs.majorConsequences.length > 0) {
        parts.push(`  关键遗留后果：${vs.majorConsequences.join("；")}`);
      }
    }
    parts.push("");
  }

  const ledgerText = formatWorldLedgerForPrompt(input.worldLedger);
  if (ledgerText) {
    parts.push("【当前世界局势与势力格局（随卷演进）】");
    parts.push(ledgerText);
    parts.push("");
  }

  parts.push(`【当前分卷大纲：第${input.volumeOutline.volumeNumber}卷《${input.volumeOutline.title}》】`);
  parts.push(`核心矛盾：${input.volumeOutline.mainConflict}`);
  const focusChapter = input.focusChapterNumber;
  const visibleMilestones =
    focusChapter !== undefined && !input.keepAllMilestones
      ? input.volumeOutline.milestones.filter(
          (m) => m.targetChapter >= focusChapter - 1 && m.targetChapter <= focusChapter + 4,
        )
      : input.volumeOutline.milestones;
  if (visibleMilestones.length > 0) {
    parts.push(
      focusChapter !== undefined && !input.keepAllMilestones ? "近期关键里程碑：" : "关键里程碑：",
    );
    for (const m of visibleMilestones) {
      const fsText =
        m.mustResolveForeshadowing.length > 0
          ? `（需回收伏笔：${m.mustResolveForeshadowing.join(", ")}）`
          : "";
      parts.push(`- 约第${m.targetChapter}章：${m.event}${fsText}`);
    }
  }
  const winBefore = Math.max(0, input.sketchWindowBefore ?? 1);
  const winAfter = Math.max(0, input.sketchWindowAfter ?? 1);
  const visibleSketches =
    focusChapter !== undefined
      ? input.volumeOutline.chapterSketches.filter(
          (sk) =>
            sk.chapterNumber >= focusChapter - winBefore &&
            sk.chapterNumber <= focusChapter + winAfter,
        )
      : input.volumeOutline.chapterSketches;
  if (visibleSketches.length > 0) {
    parts.push(focusChapter !== undefined ? "相邻章节简纲（聚焦当下，避免远期干扰）：" : "分章简纲：");
    for (const sk of visibleSketches) {
      parts.push(
        `- 第${sk.chapterNumber}章《${sk.workingTitle}》[${sk.conflictPattern}]：${sk.summary}`,
      );
    }
  }

  return parts.join("\n");
}

export interface FormatFeaturedCharactersOptions {
  audience?: "outliner" | "writer" | "critic";
  /** Characters directly involved in the current chapter sketch/beats; secondary candidates in large Outliner casts use compact cards. */
  primaryRefs?: string[];
}

export function formatFeaturedCharacters(
  allCharacters: CharacterState[],
  featuredNamesOrIds: string[],
  options?: FormatFeaturedCharactersOptions,
): string {
  const targetSet = new Set(featuredNamesOrIds.map((s) => s.trim()));
  let selected = allCharacters.filter(
    (c) =>
      targetSet.has(c.id) ||
      targetSet.has(c.name) ||
      c.aliases.some((a) => targetSet.has(a)),
  );
  if (selected.length === 0) {
    selected = allCharacters.filter((c) => c.role === "protagonist" || c.role === "major").slice(0, 6);
  }

  const audience = options?.audience;
  const isWriter = audience === "writer";
  const primarySet = new Set(
    (options?.primaryRefs ?? []).map((s) => s.trim()).filter(Boolean),
  );
  const useTieredOutlinerCards =
    audience === "outliner" && selected.length > 6 && primarySet.size > 0;
  const isPrimaryChar = (c: CharacterState) =>
    c.role === "protagonist" ||
    primarySet.has(c.id) ||
    primarySet.has(c.name) ||
    c.aliases.some((a) => primarySet.has(a));

  const maxInv = isWriter ? 12 : 18;
  const maxKnown = isWriter ? 6 : 10;

  return selected
    .map((c) => {
      const genderLabel =
        c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未注明";
      const factionTag = c.faction ? ` | 势力: ${c.faction}` : "";
      const antagTag =
        c.role === "antagonist"
          ? ` | 反派阶位: ${c.antagonistTier ?? "elite"} | 已挫败: ${c.defeatCount ?? 0}次 | 退场状态: ${c.antagonistLifecycle ?? "active"}`
          : "";
      const header = `• ${c.name} (id: ${c.id} | 性别: ${genderLabel} | 角色: ${c.role}${factionTag}${antagTag} | 状态: ${c.status} | 位置: ${c.location})`;

      if (useTieredOutlinerCards && !isPrimaryChar(c)) {
        const compactLines = [
          header,
          `  性格与声线：${c.personalityCore}｜${c.speechStyle}｜目标：${c.currentGoal}`,
        ];
        if (c.coreFacts && c.coreFacts.length > 0) {
          const cleanImmutableCore = c.coreFacts.filter((f) => !isTransientStateFact(f));
          if (cleanImmutableCore.length > 0) {
            compactLines.push(`  恒定事实：${cleanImmutableCore.join("；")}`);
          }
        }
        return compactLines.join("\n");
      }

      const lines = [
        header,
        `  性格核心：${c.personalityCore}`,
        `  说话声线：${c.speechStyle}`,
        `  台词范例：${c.voiceSamples.map((s) => `「${s}」`).join(" / ")}`,
        `  当前目标：${c.currentGoal}`,
      ];
      if (c.inventory.length > 0) {
        const activeInv = c.inventory
          .filter((item) => !/(?:已交出|已丢弃|已掰断|已销毁|已退还|已注销)/.test(item))
          .slice(-maxInv);
        if (activeInv.length > 0) {
          lines.push(`  随身关键物：${activeInv.join("、")}`);
        }
      }
      if (c.coreFacts && c.coreFacts.length > 0) {
        const cleanImmutableCore = c.coreFacts.filter((f) => !isTransientStateFact(f));
        if (cleanImmutableCore.length > 0) {
          lines.push(`  核心恒定事实（永久锁定）：${cleanImmutableCore.join("；")}`);
        }
      }
      if (c.knownFacts.length > 0) {
        lines.push(`  已知近期动态：${c.knownFacts.slice(-maxKnown).join("；")}`);
      }
      const relEntries = Object.entries(c.relationships);
      if (relEntries.length > 0) {
        const idToName = new Map(allCharacters.map((ch) => [ch.id, ch.name]));
        const resolvedMap = new Map<string, string>();
        for (const [k, v] of relEntries) {
          const targetName = idToName.get(k) ?? k;
          if (targetName === c.name) continue;
          // Later entries override earlier ones for the same resolved character name
          if (resolvedMap.has(targetName)) {
            resolvedMap.delete(targetName);
          }
          resolvedMap.set(targetName, v);
        }
        const recentPairs = Array.from(resolvedMap.entries()).slice(-(isWriter ? 6 : 8));
        if (recentPairs.length > 0) {
          lines.push(
            `  关键关系：${recentPairs.map(([k, v]) => `${k}=${v}`).join("；")}`,
          );
        }
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

export function formatDynamicChapterContext(input: {
  chapterNumber: number;
  timeline: TimelineState;
  characters: CharacterState[];
  featuredNamesOrIds: string[];
  /** Optional subset of core characters directly in focus for Outliner tiered card rendering. */
  primaryCharacterRefs?: string[];
  relevantForeshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFact[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  historyHits?: HistorySearchHit[];
  beats?: ChapterBeats;
  worldLedger?: WorldLedger | null;
  rollingBanlist?: string[];
  directorDirectivesText?: string;
  /** Optional role hint; "writer" produces a leaner, less crowded creative briefing focused on the current chapter. */
  audience?: "outliner" | "writer" | "critic";
}): string {
  const isWriter = input.audience === "writer";
  const sections: string[] = [];

  // Resolve exact active entity references (character names/aliases/locations/factions + beat locations)
  const featuredRefSet = new Set(input.featuredNamesOrIds.map((s) => s.trim()));
  const activeFeaturedChars = input.characters.filter(
    (c) =>
      featuredRefSet.has(c.id) ||
      featuredRefSet.has(c.name) ||
      c.aliases.some((a) => featuredRefSet.has(a)),
  );
  const entityRefs = Array.from(
    new Set(
      [
        ...activeFeaturedChars.flatMap((c) => [
          c.name,
          ...c.aliases,
          c.faction ?? "",
          c.location,
        ]),
        ...(input.beats ? input.beats.beats.map((b) => b.sceneLocation) : []),
      ]
        .map((s) => s.trim())
        .filter((s) => s.length >= 2),
    ),
  );

  if (input.directorDirectivesText?.trim()) {
    sections.push(`【人类导演指令（最高优先级，必须落实）】\n${input.directorDirectivesText.trim()}`);
  }

  sections.push(
    `【当前时间线】第 ${input.timeline.currentDay} 天 · ${input.timeline.timeOfDay}（${input.timeline.seasonOrDate}）`,
  );

  // Render live WorldLedger (factions/regions/stage) ONCE here without duplicating resources
  const worldLedgerText = formatWorldLedgerForPrompt(input.worldLedger, {
    includeResources: false,
    maxFactions: isWriter ? 8 : 14,
    maxRegions: isWriter ? 6 : 10,
    focusNames: entityRefs,
  });
  if (worldLedgerText) {
    sections.push(`【当前世界局势与势力格局】\n${worldLedgerText}`);
  }

  // Bound numeric resources to <= 12 focused/recent entries while always retaining plannedLedgerDeltas targets
  const rawResources = input.worldLedger?.resources ?? [];
  const plannedKeys = new Set((input.beats?.plannedLedgerDeltas ?? []).map((d) => d.key));
  const boundedResources =
    rawResources.length <= 12
      ? rawResources
      : [...rawResources]
          .sort((a, b) => {
            const aPlan = plannedKeys.has(a.key) ? 1 : 0;
            const bPlan = plannedKeys.has(b.key) ? 1 : 0;
            if (aPlan !== bPlan) return bPlan - aPlan;
            const aOwn = entityRefs.some((ref) => a.owner === ref || a.label.includes(ref)) ? 1 : 0;
            const bOwn = entityRefs.some((ref) => b.owner === ref || b.label.includes(ref)) ? 1 : 0;
            if (aOwn !== bOwn) return bOwn - aOwn;
            return (b.lastUpdatedChapter ?? 0) - (a.lastUpdatedChapter ?? 0);
          })
          .slice(0, 12);

  const numericLedgerBlock = formatNumericLedgerForPrompt(
    boundedResources,
    input.beats?.plannedLedgerDeltas,
    input.chapterNumber,
  );
  if (numericLedgerBlock) {
    sections.push(numericLedgerBlock);
  }

  const factQueryTexts: string[] = [
    ...input.featuredNamesOrIds,
    ...(input.beats
      ? [
          input.beats.title,
          input.beats.coreConflict ?? "",
          ...input.beats.beats.map((b) => `${b.sceneLocation} ${b.action}`),
        ]
      : []),
    ...input.relevantForeshadowing.slice(0, 6).map((f) => f.summary),
    ...input.recentSummaries.slice(-2).map((s) => s.summary),
  ];
  const selectedCanonical = selectRelevantCanonicalFacts({
    facts: input.canonicalFacts ?? [],
    queryTexts: factQueryTexts,
    entityRefs,
    maxTotal: isWriter ? 16 : 36,
  });
  if (selectedCanonical.length > 0) {
    sections.push(
      (isWriter
        ? "【本章关联硬事实（保持一致，切勿前后矛盾）】\n"
        : "【全书不可变硬事实档案（永驻核心铁律 + 本章关联硬事实，严禁前后打架）】\n") +
        selectedCanonical
          .map(
            (f) =>
              `- [${f.id}/${f.category}${f.pinned ? "/永驻" : ""}]（第${f.sourceChapter}章确立）：${f.fact}`,
          )
          .join("\n"),
    );
  }

  sections.push(
    "【出场角色当前档案与声线（未列入「已知近期动态」的情报严禁提前知晓；读者看不见此后台卡片）】",
  );
  sections.push(
    formatFeaturedCharacters(input.characters, input.featuredNamesOrIds, {
      audience: input.audience,
      primaryRefs: input.primaryCharacterRefs,
    }),
  );

  const visibleForeshadowing = isWriter
    ? input.relevantForeshadowing.slice(0, 10)
    : input.relevantForeshadowing;
  if (visibleForeshadowing.length > 0) {
    sections.push("【相关未回收伏笔】");
    for (const fs of visibleForeshadowing) {
      const recentClues = fs.clues.slice(-3);
      const omittedCount = fs.clues.length - recentClues.length;
      const clueText =
        recentClues.join("；") + (omittedCount > 0 ? `（另省去更早 ${omittedCount} 条旧线索）` : "");
      sections.push(
        `- [${fs.id}]（第${fs.plantedChapter}章埋设，状态=${fs.status}）：${fs.summary}｜线索：${clueText}`,
      );
    }
  }

  if (input.historyHits && input.historyHits.length > 0) {
    sections.push("【早期历史细节召回（按需检索）】");
    for (const hit of input.historyHits) {
      sections.push(`- 第${hit.chapterNumber}章《${hit.title}》：${hit.excerpt}`);
    }
  }

  const visibleSummaries = isWriter ? input.recentSummaries.slice(-4) : input.recentSummaries;
  if (visibleSummaries.length > 0) {
    sections.push("【最近章节紧凑摘要】");
    for (let idx = 0; idx < visibleSummaries.length; idx++) {
      const s = visibleSummaries[idx]!;
      const keepEndState = !isWriter || idx >= visibleSummaries.length - 2;
      const endStateTag = keepEndState && s.endingState ? `｜章末现场：${s.endingState}` : "";
      if (isWriter) {
        sections.push(`- 第${s.chapterNumber}章《${s.title}》：${s.summary}${endStateTag}`);
      } else {
        const closingTag = s.closingScenePattern ? `/尾场:${s.closingScenePattern}` : "";
        const emoTag = s.emotionalBeat ? `/情绪:${s.emotionalBeat}` : "";
        const hookTag = s.hookType ? `/钩子:${s.hookType}` : "";
        sections.push(
          `- 第${s.chapterNumber}章《${s.title}》[开篇:${s.openingType}/收尾:${s.endingType}${emoTag}${hookTag}${closingTag}/桥段:${s.conflictPattern}]：${s.summary}${endStateTag}`,
        );
      }
    }

    const recentClosings = input.recentSummaries
      .slice(-6)
      .map((s) => s.closingScenePattern)
      .filter((x): x is string => Boolean(x && x.trim()));
    if (recentClosings.length > 0) {
      sections.push(
        `【章末收尾意象避让（近 6 章）】近期已使用：${recentClosings.join(" ｜ ")}。本章结尾请换用不同的空间、动作与落点意象。`,
      );
    }
  }

  if (input.previousChapterTail) {
    const lastSummary = input.recentSummaries[input.recentSummaries.length - 1];
    const handoffHints: string[] = [];
    if (lastSummary?.endingState) {
      handoffHints.push(`上章章末现场锚点：${lastSummary.endingState}`);
    }
    if (lastSummary && lastSummary.unresolvedThreads.length > 0) {
      handoffHints.push(`上章遗留待接线索：${lastSummary.unresolvedThreads.slice(0, 3).join("；")}`);
    }
    sections.push(
      [
        "【上一章结尾原文与必须承接的现场（硬衔接约束：禁止无视上章未完动作、对白、局面或约定直接硬切，但也严禁复述前情）】",
        ...(handoffHints.length > 0 ? [handoffHints.join("\n"), ""] : []),
        input.previousChapterTail,
      ].join("\n"),
    );
  }

  if (input.beats) {
    sections.push(`【本章 L3 细纲：第${input.beats.chapterNumber}章《${input.beats.title}》】`);
    if (isWriter) {
      sections.push(
        `视角人物：${input.beats.povCharacter} | 开篇切入：${input.beats.openingType} | 结尾落点：${input.beats.endingType} | 本章基调：${input.beats.emotionalBeat}`,
      );
    } else {
      const resLabel = input.beats.resolutionType
        ? ` | 破局机制：${RESOLUTION_TYPE_LABELS[input.beats.resolutionType]} (${input.beats.resolutionType})`
        : "";
      sections.push(
        `视角人物：${input.beats.povCharacter} | 开篇方式：${input.beats.openingType} | 收尾方式：${input.beats.endingType} | 情绪节拍：${input.beats.emotionalBeat}${resLabel} | 核心桥段：${input.beats.conflictPattern}`,
      );
    }
    if (input.beats.emotionalArc) {
      sections.push(`本章情绪流向（供人物心理与氛围自然起伏）：${input.beats.emotionalArc}`);
    }
    if (input.beats.premiseEcho) {
      sections.push(`主线母题自然呼应（点到即止，切忌生硬喊口号）：${input.beats.premiseEcho}`);
    }
    if (input.beats.retiredAntagonistIds && input.beats.retiredAntagonistIds.length > 0) {
      sections.push(
        `【本章强制落幕出局的阶段性对手（硬门禁：必须在本章正文中让其彻底落幕出局，贴合本书题材如溃败/驱逐/撤换/破产/收押/身死等，严禁留尾巴拖延拉扯）】：${input.beats.retiredAntagonistIds.join("、")}`,
      );
    }
    if (input.beats.openingBridge) {
      sections.push(`承上衔接方案（第 1 拍必须落实）：${input.beats.openingBridge}`);
    }
    if (input.beats.coreConflict) {
      sections.push(`本章核心矛盾与成败后果（开章即亮明）：${input.beats.coreConflict}`);
    }
    if (input.beats.protagonistGoal) {
      sections.push(`主角本章主动目标：${input.beats.protagonistGoal}`);
    }
    if (input.beats.midChapterTurn) {
      sections.push(`中段加速/推进节点（40%–60%处必须爆发，禁止拖到结尾）：${input.beats.midChapterTurn}`);
    }
    if (input.beats.payoffPoint) {
      sections.push(`本章爽点/情绪兑现点（正面写透、给足回报）：${input.beats.payoffPoint}`);
    }
    if (input.beats.chapterHook) {
      const hookFlavor = input.beats.hookType
        ? `（钩子风味：${HOOK_TYPE_LABELS[input.beats.hookType]}）`
        : "";
      sections.push(`本章章末钩子/下章驱动力${hookFlavor}：${input.beats.chapterHook}`);
    }
    if (input.beats.chapterContract) {
      const cc = input.beats.chapterContract;
      const deliverables =
        cc.requiredDeliverables.length > 0
          ? `｜必达交付物（正文不可写漏）：${cc.requiredDeliverables.join("；")}`
          : "";
      sections.push(
        `【本章交付契约】收尾位置：${cc.endLocation}（${cc.nextChapterHandoffStatus}）｜交接：${cc.handoffNote}${deliverables}`,
      );
    }
    const propTracksCue = formatPropTracksForPrompt(input.beats.propTracks);
    if (propTracksCue) sections.push(propTracksCue);
    if (input.beats.unresolvedConflicts && input.beats.unresolvedConflicts.length > 0) {
      sections.push(
        `【细纲存疑处（若确有矛盾，正文按箭头后的办法化解，不要照抄矛盾）】\n${formatOutlineConflicts(input.beats.unresolvedConflicts)}`,
      );
    }
    if (input.beats.forbiddenClosingMotifs && input.beats.forbiddenClosingMotifs.length > 0) {
      sections.push(`本章禁用收尾意象：${input.beats.forbiddenClosingMotifs.join("、")}`);
    }
    sections.push(`弹性字数参考：${input.beats.targetWordRange[0]}–${input.beats.targetWordRange[1]} 字（有详有略，以把重点戏写透、写活为准，既不凑字注水也不压成提纲）`);
    if (input.beats.contextGrounding && input.beats.contextGrounding.length > 0) {
      sections.push(
        `【本章来龙去脉白话铺垫清单（纯读者视角必讲前因，正文中必须用 1–3 句白话自然讲透，严禁省略跳步）】：\n` +
          input.beats.contextGrounding.map((g) => `  - ${g}`).join("\n"),
      );
    }
    sections.push("核心节拍（按顺序展开，顺着镜头轻重自然变速，确保每个阻力、转折、潜台词与 delta 清晰落地）：");
    for (const beat of input.beats.beats) {
      const weightTag = beat.weight ? `[${BEAT_WEIGHT_LABELS[beat.weight]}]` : "";
      const extras = [
        beat.obstacle ? `阻力/反制：${beat.obstacle}` : "",
        beat.turn ? `本拍转折：${beat.turn}` : "",
        beat.subtext ? `潜台词/隐含意图：${beat.subtext}` : "",
      ]
        .filter(Boolean)
        .join("｜");
      sections.push(
        `  ${beat.order}. ${weightTag}[${beat.sceneLocation}] 人物：${beat.characters.join("、")}｜目标与碰撞：${beat.action}${extras ? `｜${extras}` : ""}｜必须达成的变化(delta)：${beat.delta}`,
      );
    }
    sections.push(`严禁复述/科普清单（读者已知，直接跳过）：${input.beats.doNotRecap.join("；")}`);
    if (input.beats.secretsDoNotRevealYet.length > 0) {
      sections.push(`严禁提前剧透清单：${input.beats.secretsDoNotRevealYet.join("；")}`);
    }
    if (input.beats.foreshadowingToPlant.length > 0) {
      sections.push(`本章需自然埋设的新伏笔：${input.beats.foreshadowingToPlant.join("；")}`);
    }
    if (input.beats.foreshadowingToAdvanceOrResolve.length > 0) {
      sections.push(`本章需推进/回收的伏笔：${input.beats.foreshadowingToAdvanceOrResolve.join("；")}`);
    }
  }

  if (input.rollingBanlist && input.rollingBanlist.length > 0) {
    sections.push(
      `【旁白动态禁用词（近几章旁白高频复用，本章旁白禁止再次出现；人物引号内自然口语豁免）】：${input.rollingBanlist.join("、")}`,
    );
  }

  return sections.join("\n\n");
}
