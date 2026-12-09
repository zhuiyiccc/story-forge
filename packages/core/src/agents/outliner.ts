import {
  ChapterBeatsSchema,
  type ArcAuditReport,
  type BookOutline,
  type ChapterBeats,
  type ChapterSummary,
  type CharacterState,
  type ForeshadowingItem,
  type NovelConfig,
  type TimelineState,
  type VolumeOutline,
  type VolumeSummary,
} from "../schemas/index.js";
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
  "featuredCharacters": ["出场人物姓名或id"],
  "beats": [
    {
      "order": 1,
      "sceneLocation": "具体地点",
      "characters": ["人物A", "人物B"],
      "action": "本节拍发生的具体动作或交锋",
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
  recentSummaries: ChapterSummary[];
  previousChapterTail?: string;
  latestAudit?: ArcAuditReport;
  closingContext?: VolumeClosingContext;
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

  const last3 = input.recentSummaries.slice(-3);
  const bannedOpenings = Array.from(new Set(last3.slice(-2).map((s) => s.openingType)));
  const bannedEndings = Array.from(new Set(last3.slice(-2).map((s) => s.endingType)));
  const recentPatterns = last3.map((s) => s.conflictPattern);
  const recentEmotions = last3.map((s) => s.emotionalBeat ?? "buildup");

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
    relevantForeshadowing: openFs.slice(0, 10),
    recentSummaries: input.recentSummaries.slice(-5),
    previousChapterTail: input.previousChapterTail,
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
    directives.push(`【桥段多样性】近 3 章已用冲突模式：${recentPatterns.join(" → ")}，本章请主动变奏。`);
  }
  if (
    input.closingContext?.mode === "normal" &&
    recentEmotions.length >= 2 &&
    recentEmotions.slice(-2).every((e) => e === "buildup")
  ) {
    directives.push(
      "【情绪张弛调节】最近已连续多章处于蓄压/受阻状态（buildup），本章 emotionalBeat 请优先安排 payoff（阶段性反杀/解气突破）或 breather（人物温情缓冲），避免全书一直闷压无释放！",
    );
  }
  if (input.closingContext) {
    const closingDirective = formatClosingModeDirective(input.closingContext, "outliner");
    if (closingDirective) {
      directives.push("", closingDirective);
    }
  }
  if (input.latestAudit) {
    if (input.latestAudit.overdueForeshadowingIds.length > 0) {
      directives.push(
        `【周期校准催收】请优先在本章或近期安排推进/回收以下临期伏笔：${input.latestAudit.overdueForeshadowingIds.join("、")}`,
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
  };

  return {
    beats: normalized,
    reasoning: result.reasoningContent,
  };
}
