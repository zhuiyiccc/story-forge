import type {
  BookOutline,
  ChapterBeats,
  ChapterSummary,
  CharacterState,
  ForeshadowingItem,
  TimelineState,
  VolumeOutline,
  VolumeSummary,
} from "../schemas/index.js";
import type { HistorySearchHit } from "../storage/novel-repository.js";

/**
 * Strictly static prefix shared across chapters AND across roles (Outliner / Writer / Critic).
 * Shared World Bible + Style Guide + L1 BookOutline MUST come FIRST so all three roles hit the
 * exact same DeepSeek automatic disk prefix cache; roleInstruction comes last.
 * NEVER inject chapter numbers, timestamps, or dynamic state here.
 */
export function buildStaticSystemPrefix(input: {
  roleInstruction: string;
  worldBible: string;
  styleGuide: string;
  bookOutline: BookOutline;
}): string {
  const volumeOverview = input.bookOutline.volumes
    .map(
      (v) =>
        `- 第${v.volumeNumber}卷《${v.title}》（第${v.chapterRange[0]}-${v.chapterRange[1]}章）：目标=${v.goal}；高潮=${v.climax}；转折=${v.keyTurningPoint}`,
    )
    .join("\n");

  return [
    "================ 固定设定：世界观与规则（World Bible） ================",
    input.worldBible.trim(),
    "",
    "================ 固定设定：文风规范（Style Guide） ================",
    input.styleGuide.trim(),
    "",
    "================ 固定设定：全书总纲与结局锚点（L1） ================",
    `核心卖点：${input.bookOutline.premise}`,
    `核心主题：${input.bookOutline.theme}`,
    `主角成长弧线：${input.bookOutline.protagonistArc}`,
    `结局锚点：${input.bookOutline.endingAnchor}`,
    "分卷总览：",
    volumeOverview,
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
}): string {
  const parts: string[] = [];

  if (input.volumeSummaries.length > 0) {
    parts.push("【前卷滚动总结】");
    for (const vs of input.volumeSummaries) {
      parts.push(
        `- 第${vs.volumeNumber}卷《${vs.title}》（${vs.chapterRange[0]}-${vs.chapterRange[1]}章）：${vs.summary}`,
      );
      if (vs.majorConsequences.length > 0) {
        parts.push(`  关键遗留后果：${vs.majorConsequences.join("；")}`);
      }
    }
    parts.push("");
  }

  parts.push(`【当前分卷大纲：第${input.volumeOutline.volumeNumber}卷《${input.volumeOutline.title}》】`);
  parts.push(`核心矛盾：${input.volumeOutline.mainConflict}`);
  if (input.volumeOutline.milestones.length > 0) {
    parts.push("关键里程碑：");
    for (const m of input.volumeOutline.milestones) {
      const fsText =
        m.mustResolveForeshadowing.length > 0
          ? `（需回收伏笔：${m.mustResolveForeshadowing.join(", ")}）`
          : "";
      parts.push(`- 约第${m.targetChapter}章：${m.event}${fsText}`);
    }
  }
  parts.push("分章简纲：");
  for (const sk of input.volumeOutline.chapterSketches) {
    parts.push(
      `- 第${sk.chapterNumber}章《${sk.workingTitle}》[${sk.conflictPattern}]：${sk.summary}`,
    );
  }

  return parts.join("\n");
}

export function formatFeaturedCharacters(
  allCharacters: CharacterState[],
  featuredNamesOrIds: string[],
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

  return selected
    .map((c) => {
      const genderLabel =
        c.gender === "male" ? "男" : c.gender === "female" ? "女" : "未注明";
      const lines = [
        `• ${c.name} (id: ${c.id} | 性别: ${genderLabel} | 角色: ${c.role} | 状态: ${c.status} | 位置: ${c.location})`,
        `  性格核心：${c.personalityCore}`,
        `  说话声线：${c.speechStyle}`,
        `  台词范例：${c.voiceSamples.map((s) => `「${s}」`).join(" / ")}`,
        `  当前目标：${c.currentGoal}`,
      ];
      if (c.inventory.length > 0) {
        lines.push(`  随身关键物：${c.inventory.join("、")}`);
      }
      if (c.knownFacts.length > 0) {
        lines.push(`  已知情报（认知边界，未列入者严禁提前知晓）：${c.knownFacts.slice(-10).join("；")}`);
      }
      const relEntries = Object.entries(c.relationships);
      if (relEntries.length > 0) {
        lines.push(
          `  关键关系：${relEntries
            .slice(0, 8)
            .map(([k, v]) => `${k}=${v}`)
            .join("；")}`,
        );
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
  relevantForeshadowing: ForeshadowingItem[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  historyHits?: HistorySearchHit[];
  beats?: ChapterBeats;
  rollingBanlist?: string[];
}): string {
  const sections: string[] = [];

  sections.push(
    `【当前时间线】第 ${input.timeline.currentDay} 天 · ${input.timeline.timeOfDay}（${input.timeline.seasonOrDate}）`,
  );

  sections.push("【出场角色当前档案与声线（最小必要注入）】");
  sections.push(formatFeaturedCharacters(input.characters, input.featuredNamesOrIds));

  if (input.relevantForeshadowing.length > 0) {
    sections.push("【相关未回收伏笔】");
    for (const fs of input.relevantForeshadowing) {
      sections.push(
        `- [${fs.id}]（第${fs.plantedChapter}章埋设，状态=${fs.status}）：${fs.summary}｜线索：${fs.clues.join("；")}`,
      );
    }
  }

  if (input.historyHits && input.historyHits.length > 0) {
    sections.push("【早期历史细节召回（按需检索）】");
    for (const hit of input.historyHits) {
      sections.push(`- 第${hit.chapterNumber}章《${hit.title}》：${hit.excerpt}`);
    }
  }

  if (input.recentSummaries.length > 0) {
    sections.push("【最近章节紧凑摘要】");
    for (const s of input.recentSummaries) {
      const closingTag = s.closingScenePattern ? `/尾场:${s.closingScenePattern}` : "";
      const emoTag = s.emotionalBeat ? `/情绪:${s.emotionalBeat}` : "";
      sections.push(
        `- 第${s.chapterNumber}章《${s.title}》[开篇:${s.openingType}/收尾:${s.endingType}${emoTag}${closingTag}/桥段:${s.conflictPattern}]：${s.summary}`,
      );
    }

    const recentClosings = input.recentSummaries
      .slice(-3)
      .map((s) => s.closingScenePattern)
      .filter((x): x is string => Boolean(x && x.trim()));
    if (recentClosings.length > 0) {
      sections.push(
        `【章末场景与道具禁复读】近 3 章收尾场景模板已使用：${recentClosings.join(" ｜ ")}。本章结尾必须换用不同空间与收尾动作（严禁反复用“回车内+写笔记本+收短信”模板收尾）！`,
      );
    }
  }

  if (input.previousChapterTail) {
    sections.push("【上一章结尾原文（仅用于衔接文气，严禁复述前情）】");
    sections.push(input.previousChapterTail);
  }

  if (input.beats) {
    sections.push(`【本章 L3 细纲：第${input.beats.chapterNumber}章《${input.beats.title}》】`);
    sections.push(
      `视角人物：${input.beats.povCharacter} | 开篇方式：${input.beats.openingType} | 收尾方式：${input.beats.endingType} | 情绪节拍：${input.beats.emotionalBeat} | 核心桥段：${input.beats.conflictPattern}`,
    );
    sections.push(`弹性字数参考：${input.beats.targetWordRange[0]}–${input.beats.targetWordRange[1]} 字（以把节拍写透、写活为准，既不凑字注水也不压成提纲）`);
    sections.push("核心节拍（按顺序展开，确保每个 delta 清晰落地）：");
    for (const beat of input.beats.beats) {
      sections.push(
        `  ${beat.order}. [${beat.sceneLocation}] 人物：${beat.characters.join("、")}｜行动：${beat.action}｜必须达成的变化(delta)：${beat.delta}`,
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
