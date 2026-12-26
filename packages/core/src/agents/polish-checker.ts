import { z } from "zod";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { splitParagraphs } from "../quality/text-utils.js";

/**
 * The LineEditor runs after the last Critic review, so nothing else would notice a contradiction
 * it introduces. This compares both versions and undoes only the offending edits.
 */

export interface PolishEdit {
  /** Unchanged paragraphs that precede this edit */
  kept: string[];
  before: string[];
  after: string[];
}

/** Paragraph-level diff. `tail` holds the unchanged paragraphs after the last edit. */
export function diffPolish(
  beforeBody: string,
  afterBody: string,
): { edits: PolishEdit[]; tail: string[] } {
  const a = splitParagraphs(beforeBody);
  const b = splitParagraphs(afterBody);
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const edits: PolishEdit[] = [];
  let current: PolishEdit = { kept: [], before: [], after: [] };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      if (current.before.length > 0 || current.after.length > 0) {
        edits.push(current);
        current = { kept: [], before: [], after: [] };
      }
      current.kept.push(a[i]!);
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      current.before.push(a[i++]!);
    } else {
      current.after.push(b[j++]!);
    }
  }
  if (current.before.length > 0 || current.after.length > 0) {
    edits.push(current);
    return { edits, tail: [] };
  }
  return { edits, tail: current.kept };
}

/** Rebuilds the polished body with the given edits (1-based) restored to their original text. */
export function revertPolishEdits(
  diff: { edits: PolishEdit[]; tail: string[] },
  revertIds: ReadonlySet<number>,
): string {
  return [
    ...diff.edits.flatMap((e, idx) => [...e.kept, ...(revertIds.has(idx + 1) ? e.before : e.after)]),
    ...diff.tail,
  ].join("\n\n");
}

const PolishCheckSchema = z.object({
  // Required on purpose: an off-format answer must not read as "no conflicts".
  conflicts: z.array(
    z.object({
      editIds: z.array(z.number().int().positive()).min(1),
      problem: z.string().min(1),
    }),
  ),
});

const CHECK_HINT = `{
  "conflicts": [
    { "editIds": [<造成矛盾的改动编号>], "problem": "改动后的哪句话与正文哪句话不能同时成立" }
  ]
}`;

const CHECK_SYSTEM_PROMPT = `你是小说连续性校对。正文审稿通过后又做了一轮精修，你只负责找出精修新造成的事实矛盾。

逐处核对每个改动与全文其余部分：
1. 可计数道具：从头逐段重算数量、位置和持有人，尤其是改动里新增的存放、取出、交接动作，后文是否仍然成立。
2. 人物位置、在场与先后顺序。
3. 时间、伤势等状态。
4. 角色是否说出了他不可能知道的事。

原文本来就有的矛盾不报。文风、节奏、好坏不报。只报两句话确实不能同时成立的情况。editIds 只列必须撤销的改动。没有新矛盾就返回空数组。严格输出合法纯 JSON。`;

/** Includes reasoning. A useful answer took ~6k; without a cap one check rambled to 24k and never answered. */
const CHECK_MAX_TOKENS = 10_000;

export interface PolishCheckResult {
  body: string;
  reverted: Array<{ editIds: number[]; problem: string }>;
}

export async function revertConflictingPolishEdits(input: {
  gateway: LLMGateway;
  chapterNumber: number;
  beforeBody: string;
  afterBody: string;
}): Promise<PolishCheckResult> {
  const diff = diffPolish(input.beforeBody, input.afterBody);
  if (diff.edits.length === 0) return { body: input.afterBody, reverted: [] };

  const marked = [
    ...diff.edits.flatMap((e, idx) => [
      ...e.kept,
      `<改动${idx + 1}>\n${e.after.join("\n\n") || "（此处原文被删除）"}\n</改动${idx + 1}>`,
    ]),
    ...diff.tail,
  ].join("\n\n");
  const originals = diff.edits
    .map((e, idx) => `改动${idx + 1} 原文：\n${e.before.join("\n\n") || "（原文没有这一段，是新增的）"}`)
    .join("\n\n");

  const result = await generateStructured({
    gateway: input.gateway,
    // Routed to the Critic model: a lighter model missed these contradictions in trials.
    role: "critic",
    messages: [
      { role: "system", content: CHECK_SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          "【精修后的全文（改动处已标出）】",
          marked,
          "",
          "【各处改动的原文】",
          originals,
          "",
          "请按以下 JSON 结构输出：",
          CHECK_HINT,
        ].join("\n"),
      },
    ],
    schema: PolishCheckSchema,
    schemaHint: CHECK_HINT,
    maxTokensOverride: CHECK_MAX_TOKENS,
    // A retry after truncation would cost more than the check is worth.
    maxRepairAttempts: 0,
    label: `polish-check:ch-${input.chapterNumber}`,
  });

  const reverted = result.data.conflicts
    .map((c) => ({ ...c, editIds: c.editIds.filter((id) => id <= diff.edits.length) }))
    .filter((c) => c.editIds.length > 0);
  if (reverted.length === 0) return { body: input.afterBody, reverted };
  return {
    body: revertPolishEdits(diff, new Set(reverted.flatMap((c) => c.editIds))),
    reverted,
  };
}
