import {
  ELEVATION_ENGAGEMENT_ISSUE_TYPES,
  type ChapterBeats,
  type CharacterState,
  type CriticReview,
  type NarrativeMode,
  type StyleLintReport,
  type StyleReferenceProfile,
  type WorldLedger,
} from "../schemas/index.js";
import { stripInlineThinkBlocks, type LLMGateway } from "../llm/gateway.js";
import { formatFeaturedCharacters } from "../core/context-assembler.js";
import {
  formatNarrativeModeRoleDirective,
  formatNarrativeModeSystemDirective,
} from "../core/narrative-mode.js";
import { formatNumericLedgerForPrompt } from "../core/numeric-ledger.js";
import { formatStyleReferenceForPrompt } from "../core/style-reference.js";
import { LINE_EDITOR_SYSTEM_PROMPT } from "../prompts/role-prompts.js";
import { splitParagraphs } from "../quality/text-utils.js";

export interface PolishChapterInput {
  gateway: LLMGateway;
  beats: ChapterBeats;
  characters: CharacterState[];
  draftBody: string;
  lintReport: StyleLintReport;
  criticReview: CriticReview;
  rollingBanlist: string[];
  narrativeMode?: NarrativeMode;
  styleReference?: StyleReferenceProfile | null;
  worldLedger?: WorldLedger | null;
  directorInstruction?: string;
  onStreamDelta?: (delta: string, accumulated: string) => void;
}

function cleanPolishedOutput(raw: string): string {
  let text = stripInlineThinkBlocks(raw).content;
  const fenced = text.match(/^```(?:markdown|md|txt)?\s*([\s\S]*?)\s*```$/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  const lines = text.split("\n");
  if (lines[0] && /^(?:#\s*)?第\s*\d+\s*章/.test(lines[0].trim())) {
    text = lines.slice(1).join("\n").trim();
  }
  // Remove accidental [P0] tags or stray Markdown bold markers (**text**)
  return text
    .replace(/^\[P\d+\]\s*/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .trim();
}

export async function polishChapter(
  input: PolishChapterInput,
): Promise<{ body: string; reasoning?: string }> {
  const numberedDraft = splitParagraphs(input.draftBody)
    .map((p, idx) => `[P${idx}] ${p}`)
    .join("\n\n");

  const coreFacts = input.beats.beats
    .map((b) => `${b.order}. ${b.action} → 关键变化：${b.delta}`)
    .join("\n");

  const surgeryList: string[] = [];
  // Prioritize critical/minor continuity errors & OOC voice fixes FIRST so they are never dropped
  for (const err of input.criticReview.continuityErrors) {
    const pLoc = err.paragraphIndex !== undefined ? `P${err.paragraphIndex}` : "局部";
    const tag = err.severity === "critical" ? "必须修复/逻辑硬伤" : "连续性小瑕疵修正";
    surgeryList.push(`- [${tag}] (${pLoc}) ${err.description} → 修改建议：${err.fixSuggestion}`);
  }
  for (const ooc of input.criticReview.oocIssues) {
    surgeryList.push(
      `- [修正OOC/声线跑偏] (${ooc.character}) ${ooc.description} → 请严格对照上方该角色的 speechStyle 与 voiceSamples 改写其台词或举止，切勿留用原句。`,
    );
  }
  for (const eng of input.criticReview.engagementIssues ?? []) {
    const pLoc = eng.paragraphIndex !== undefined ? `P${eng.paragraphIndex}` : "局部";
    const quotePart = eng.quote ? `原句：「${eng.quote}」→ ` : "";
    if (ELEVATION_ENGAGEMENT_ISSUE_TYPES.has(eng.type)) {
      surgeryList.push(
        `- [追读升华/${eng.type}] (${pLoc}) ${quotePart}${eng.fixAdvice}（请在该局部适度放慢镜头、写透情绪张力/焦点画面或钩子落点，切勿简单删字敷衍）`,
      );
    } else {
      surgeryList.push(`- [清晰度与爽感/${eng.type}] (${pLoc}) ${quotePart}${eng.fixAdvice}`);
    }
  }
  for (const n of input.criticReview.naturalnessIssues) {
    surgeryList.push(
      `- [保人味/${n.type}] (P${n.paragraphIndex}) 原句：「${n.quote}」→ 润色建议：${n.polishAdvice}`,
    );
  }
  for (const b of input.criticReview.bloatIssues) {
    surgeryList.push(
      `- [去废话/${b.type}] (P${b.paragraphIndex}) 原句：「${b.quote}」→ 建议：${b.trimAdvice}`,
    );
  }
  for (const iss of input.lintReport.issues) {
    const pLoc = iss.paragraphIndex !== undefined ? `P${iss.paragraphIndex}` : "整章";
    surgeryList.push(`- [Linter/${iss.code}] (${pLoc}) ${iss.detail}｜片段：「${iss.snippet}」`);
  }
  if (!input.criticReview.pass && input.criticReview.revisionInstructions.trim()) {
    surgeryList.push(
      `- [审稿编辑兜底综合指令] ${input.criticReview.revisionInstructions.trim()}`,
    );
  }

  const featuredVoices = formatFeaturedCharacters(
    input.characters,
    input.beats.featuredCharacters,
  );

  const styleRefCue = formatStyleReferenceForPrompt(input.styleReference);
  const ledgerCue = formatNumericLedgerForPrompt(
    input.worldLedger?.resources ?? [],
    input.beats.plannedLedgerDeltas,
    input.beats.chapterNumber,
  );

  const hasRepeatOrBanLint = input.lintReport.issues.some(
    (iss) =>
      iss.code === "intra_ngram_repeat" ||
      iss.code === "rolling_ban_hit" ||
      iss.code === "micro_tic_over_budget",
  );

  const userPrompt = [
    `【不可删改的本章核心事件底线（第${input.beats.chapterNumber}章《${input.beats.title}》）】`,
    coreFacts,
    ...(input.beats.emotionalArc ? [`本章情绪流向参考：${input.beats.emotionalArc}`] : []),
    ...(input.beats.payoffPoint ? [`核心爽点/情绪兑现底线：${input.beats.payoffPoint}`] : []),
    ...(input.beats.chapterHook ? [`章末钩子落点参考：${input.beats.chapterHook}`] : []),
    ...(ledgerCue ? ["", ledgerCue] : []),
    "",
    formatNarrativeModeSystemDirective(input.narrativeMode),
    formatNarrativeModeRoleDirective(input.narrativeMode, "lineEditor"),
    ...(styleRefCue
      ? ["", "【参考样章文风锚点（精修时保持该文风质感与节奏，切勿洗成平淡 AI 腔）】", styleRefCue]
      : []),
    "",
    "【出场角色声线参考（润色对白与修正 OOC 时务必严格贴合）】",
    featuredVoices,
    "",
    input.directorInstruction?.trim()
      ? `【人类导演本轮精修要求（最高优先级）】\n${input.directorInstruction.trim()}\n`
      : "",
    input.rollingBanlist.length > 0
      ? `【旁白近期禁词（替换套话时避免踩入）】${input.rollingBanlist.join("、")}\n`
      : "",
    ...(hasRepeatOrBanLint
      ? [
          "【去复读操作警告】替换下方高频重复短语/近期禁词时，严禁把原词全量替换成另一个单一短语（例如把 7 次「瘦高修士」全改成 5 次「瘦高个儿」仍然超标），请用「他/那人」、省略主语及不同现场特征分散轮换，确保任何新替换短语全章同样不超过 2 次。",
          "",
        ]
      : []),
    "【本次定点手术病灶清单（请逐项彻底修复以下标出的段落/句段，尤其不可漏掉逻辑硬伤与 OOC；其余自然段落原封不动保留）】",
    surgeryList.length > 0 ? surgeryList.join("\n") : "无明确硬伤，仅做极轻度的语感顺滑。",
    "",
    "================ 待精修原稿（输出时请去掉 [P0] 编号标记） ================",
    numberedDraft,
    "",
    "请直接输出精修后的完整章节正文（保留未标出病灶的鲜活段落，不要输出 [P0] 编号、章节标题或任何说明）：",
  ].join("\n");

  const result = await input.gateway.complete({
    role: "lineEditor",
    messages: [
      { role: "system", content: LINE_EDITOR_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    label: `lineEditor:ch-${input.beats.chapterNumber}`,
    ...(input.onStreamDelta ? { stream: true, onDelta: input.onStreamDelta } : {}),
  });

  return {
    body: cleanPolishedOutput(result.content),
    reasoning: result.reasoningContent,
  };
}
