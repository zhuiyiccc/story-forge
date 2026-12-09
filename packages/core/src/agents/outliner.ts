import {
  ChapterBeatsSchema,
  type ArcAuditReport,
  type BookOutline,
  type CanonicalFact,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type NovelConfig,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
} from "../schemas/index.js";
import type { HistorySearchHit } from "../storage/novel-repository.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import {
  buildStaticSystemPrefix,
  buildVolumeContextMessage,
  formatDynamicChapterContext,
} from "../core/context-assembler.js";
import {
  formatClosingModeDirective,
  type VolumeClosingContext,
} from "../core/closing-mode.js";
import { OUTLINER_SYSTEM_PROMPT } from "../prompts/role-prompts.js";

const CHAPTER_BEATS_HINT = `{
  "chapterNumber": 1,
  "volumeNumber": 1,
  "title": "精炼有画面感的章节名",
  "povCharacter": "本章主视角人物姓名",
  "openingType": "action | dialogue | detail | consequence | tension",
  "endingType": "hook_dialogue | freeze_action | reveal | reversal | quiet_aftermath",
  "emotionalBeat": "buildup | payoff | reversal | breather | climax_closure",
  "conflictPattern": "本章核心冲突模式简述",
  "chapterHook": "本章具体的悬念落点或反转支点(具象动作/信息差，严禁空泛标签)",
  "forbiddenClosingMotifs": ["本章避开的近期收尾空间与道具意象"],
  "featuredCharacters": ["出场人物姓名或id"],
  "beats": [
    {
      "order": 1,
      "sceneLocation": "具体地点",
      "characters": ["人物A", "人物B"],
      "action": "本节拍发生的具体动作或交锋",
      "obstacle": "对手反制、环境限制或人情阻力(至少核心节拍必须填写)",
      "turn": "本节拍内的意外转折、反杀或信息差揭露(全章至少2拍要有清晰turn)",
      "subtext": "人物没说出口的算计、顾忌或情绪暗流",
      "delta": "必须达成的实质变化（局势/关系/认知/物品，不少于10字）"
    }
  ],
  "doNotRecap": ["本章严禁重复科普或复述的已知前情/设定（至少1条）"],
  "secretsDoNotRevealYet": ["本章严禁提前揭露的后续秘密"],
  "foreshadowingToPlant": ["本章计划自然埋设的新伏笔简述"],
  "foreshadowingToAdvanceOrResolve": ["计划推进或回收的既有伏笔ID及方式"],
  "targetWordRange": [2200, 3200]
}`;

export interface GenerateBeatsInput {
  gateway: LLMGateway;
  config: NovelConfig;
  worldBible: string;
  styleGuide: string;
  bookOutline: BookOutline;
  volumeOutline: VolumeOutline;
  volumeSummaries: VolumeSummary[];
  chapterNumber: number;
  timeline: TimelineState;
  characters: CharacterState[];
  foreshadowing: ForeshadowingItem[];
  canonicalFacts?: CanonicalFact[];
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  historyHits?: HistorySearchHit[];
  latestAudit?: ArcAuditReport;
  closingContext?: VolumeClosingContext;
  directorDirectivesText?: string;
}

export async function generateChapterBeats(
  input: GenerateBeatsInput,
): Promise<{ beats: ChapterBeats; reasoning?: string }> {
  const staticPrefix = buildStaticSystemPrefix({
    roleInstruction: OUTLINER_SYSTEM_PROMPT,
    worldBible: input.worldBible,
    styleGuide: input.styleGuide,
    bookOutline: input.bookOutline,
  });

  const volumeMsg = buildVolumeContextMessage({
    volumeOutline: input.volumeOutline,
    volumeSummaries: input.volumeSummaries,
  });

  const last5 = input.recentSummaries.slice(-5);
  const last3 = last5.slice(-3);
  const bannedOpenings = Array.from(new Set(last3.slice(-2).map((s) => s.openingType)));
  const bannedEndings = Array.from(new Set(last3.slice(-2).map((s) => s.endingType)));
  const recentPatterns = last5.map((s) => s.conflictPattern);
  const recentEmotions = last5.map((s) => s.emotionalBeat ?? "buildup");
  const recentClosingMotifs = input.recentSummaries
    .slice(-6)
    .map((s) => s.closingScenePattern)
    .filter((x): x is string => Boolean(x && x.trim()));

  const sketch = input.volumeOutline.chapterSketches.find(
    (sk) => sk.chapterNumber === input.chapterNumber,
  );

  const openFs = input.foreshadowing.filter((f) => f.status === "open" || f.status === "hinted");
  const allActiveNames = input.characters
    .filter((c) => c.status !== "dead")
    .slice(0, 8)
    .map((c) => c.id);

  const dynamicCtx = formatDynamicChapterContext({
    chapterNumber: input.chapterNumber,
    timeline: input.timeline,
    characters: input.characters,
    featuredNamesOrIds: allActiveNames,
    relevantForeshadowing: openFs.slice(0, 12),
    canonicalFacts: input.canonicalFacts,
    recentSummaries: input.recentSummaries.slice(-6),
    previousChapterTail: input.previousChapterTail,
    historyHits: input.historyHits,
    directorDirectivesText: input.directorDirectivesText,
  });

  const directives: string[] = [
    `请规划第 ${input.chapterNumber} 章（第 ${input.volumeOutline.volumeNumber} 卷）的 L3 结构化细纲。`,
    sketch
      ? `卷纲对应简纲：《${sketch.workingTitle}》[${sketch.conflictPattern}] — ${sketch.summary}`
      : `卷纲未精确列出本章简纲，请承接上一章自然推进本卷核心矛盾「${input.volumeOutline.mainConflict}」。`,
    `弹性字数范围请设为：[${input.config.style.targetWords.min}, ${input.config.style.targetWords.max}]。`,
  ];

  if (bannedOpenings.length > 0) {
    directives.push(`【开篇轮换硬禁令】本章 openingType 严禁选用：${bannedOpenings.join("、")}`);
  }
  if (bannedEndings.length > 0) {
    directives.push(`【收尾轮换硬禁令】本章 endingType 严禁选用：${bannedEndings.join("、")}`);
  }
  if (recentPatterns.length > 0) {
    directives.push(`【桥段多样性】近 ${recentPatterns.length} 章已用冲突模式：${recentPatterns.join(" → ")}，本章必须主动变奏，禁止换皮重复相同流程。`);
  }
  if (recentClosingMotifs.length > 0) {
    directives.push(
      `【收尾意象硬避让】近 6 章收尾空间/动作已使用：${recentClosingMotifs.join(" ｜ ")}。请在 forbiddenClosingMotifs 中列出须避开的意象，并为本章设计完全不同空间与动作落点的 chapterHook。`,
    );
  }
  if (input.closingContext?.mode === "normal" && recentEmotions.length >= 2) {
    const tail2 = recentEmotions.slice(-2);
    const tail3 = recentEmotions.slice(-3);
    const hasRecentPayoffOrReversal = tail3.some((e) => e === "payoff" || e === "reversal");
    const hasRecentBreather = recentEmotions.some((e) => e === "breather");

    if (tail2.every((e) => e === "buildup")) {
      directives.push(
        "【情绪波浪硬调节】最近已连续 2+ 章处于蓄压/受阻（buildup），本章 emotionalBeat 禁止继续选 buildup！请安排 payoff（主角主动反制、小高潮破局）或 reversal（对手出招引发格局翻盘）！",
      );
    } else if (tail3.length >= 3 && !hasRecentPayoffOrReversal) {
      directives.push(
        "【张力兑现调节】近 3 章均未出现明显反杀（payoff）或反转（reversal），本章请设计一处可感的情报反制或局势反转。",
      );
    } else if (recentEmotions.length >= 4 && !hasRecentBreather) {
      directives.push(
        "【呼吸感调节】近 4+ 章全程高压紧绷，本章可优先选用 breather（或在高压间隙嵌入 1 个生活毛边/人物关系升温节拍），让角色人味与情感代价真正落地。",
      );
    }
  }
  if (input.closingContext) {
    const closingDirective = formatClosingModeDirective(input.closingContext, "outliner");
    if (closingDirective) {
      directives.push("", closingDirective);
    }
  }
  if (input.latestAudit) {
    const openIds = new Set(openFs.map((f) => f.id));
    const stillOverdue = input.latestAudit.overdueForeshadowingIds.filter((id) => openIds.has(id));
    if (stillOverdue.length > 0) {
      directives.push(
        `【周期校准催收（源自第 ${input.latestAudit.auditedAtChapter} 章复盘）】请优先在本章安排推进/回收以下仍未解决的临期伏笔：${stillOverdue.join("、")}`,
      );
    }
    if (input.latestAudit.bannedConflictPatterns && input.latestAudit.bannedConflictPatterns.length > 0) {
      directives.push(
        `【周期复盘桥段硬禁令】严禁再次使用以下同质化桥段模板：${input.latestAudit.bannedConflictPatterns.join("；")}`,
      );
    }
    if (input.latestAudit.repeatedPatternsWarning.length > 0) {
      directives.push(
        `【重复套路警示】${input.latestAudit.repeatedPatternsWarning.slice(0, 3).join("；")}`,
      );
    }
    if (input.latestAudit.pacingAdjustments.length > 0) {
      directives.push(`【节奏校准建议】${input.latestAudit.pacingAdjustments.join("；")}`);
    }
  }

  directives.push("", "严格按以下 JSON 结构输出：", CHAPTER_BEATS_HINT);

  const result = await generateStructured({
    gateway: input.gateway,
    role: "outliner",
    messages: [
      { role: "system", content: staticPrefix },
      { role: "user", content: volumeMsg },
      { role: "user", content: `${dynamicCtx}\n\n【本次策划任务】\n${directives.join("\n")}` },
    ],
    schema: ChapterBeatsSchema,
    schemaHint: CHAPTER_BEATS_HINT,
    label: `outliner:ch-${input.chapterNumber}`,
  });

  // Normalize exact chapter/volume numbers & enforce closing-mode invariants defensively
  const normalized: ChapterBeats = {
    ...result.data,
    chapterNumber: input.chapterNumber,
    volumeNumber: input.volumeOutline.volumeNumber,
    emotionalBeat:
      input.closingContext && input.closingContext.mode !== "normal"
        ? "climax_closure"
        : result.data.emotionalBeat,
    foreshadowingToPlant:
      input.closingContext?.mode === "book_finale" && !input.closingContext.openEnding
        ? []
        : result.data.foreshadowingToPlant,
    forbiddenClosingMotifs: Array.from(
      new Set([...(result.data.forbiddenClosingMotifs ?? []), ...recentClosingMotifs]),
    ),
  };

  return {
    beats: normalized,
    reasoning: result.reasoningContent,
  };
}
