import { z } from "zod";
import type {
  CanonicalFact,
  ChapterBeats,
  CharacterState,
  StateExtractionDiff,
  TimelineState,
  WorldLedger,
} from "../schemas/index.js";
import type { LLMGateway } from "../llm/gateway.js";
import { generateStructured } from "../llm/structured.js";
import { selectRelevantCanonicalFacts } from "../core/memory-selector.js";
import { reconcileProps } from "../core/prop-ledger.js";

export interface LedgerRecord {
  id: string;
  text: string;
  /** What to drop from the ledger if the author keeps the prose instead */
  source?: { factId: string } | { characterId: string; coreFact: string };
}

export interface FactConflict {
  id: string;
  /** Exact words from the prose; empty when only the numbers disagree */
  quote: string;
  record: string;
  problem: string;
  source?: LedgerRecord["source"];
}

const STATUS: Record<CharacterState["status"], string> = {
  alive: "活着",
  injured: "受伤",
  missing: "失踪",
  dead: "已死",
  captured: "被抓",
};

/** Everything already written down that this chapter could contradict, one numbered line each. */
export function buildFactSheet(input: {
  body: string;
  beats: ChapterBeats;
  characters: readonly CharacterState[];
  canonicalFacts: readonly CanonicalFact[];
  timeline: TimelineState;
  worldLedger?: WorldLedger | null;
}): LedgerRecord[] {
  const { body, beats } = input;
  const names = new Map(input.characters.map((c) => [c.id, c.name]));
  const rows: Array<Omit<LedgerRecord, "id">> = [
    { text: `上一章结束时是第 ${input.timeline.currentDay} 天，${input.timeline.timeOfDay}` },
  ];
  for (const c of input.characters) {
    const inPlay =
      beats.featuredCharacters.includes(c.id) || [c.name, ...c.aliases].some((n) => n && body.includes(n));
    if (!inPlay) continue;
    const gender = c.gender === "male" ? "，男" : c.gender === "female" ? "，女" : "";
    rows.push({
      text: `${c.name}${gender}，${STATUS[c.status]}，上一章结束时在${c.location}${c.inventory.length ? `，随身物品：${c.inventory.join("、")}` : ""}`,
    });
    for (const f of c.coreFacts ?? []) {
      rows.push({ text: `${c.name}：${f}`, source: { characterId: c.id, coreFact: f } });
    }
    if (c.knownFacts.length) rows.push({ text: `${c.name}已经知道：${c.knownFacts.slice(-8).join("；")}` });
    const rel = Object.entries(c.relationships).slice(-6);
    if (rel.length) rows.push({ text: `${c.name}的关系：${rel.map(([k, v]) => `${names.get(k) ?? k}=${v}`).join("；")}` });
  }
  for (const p of input.worldLedger?.props ?? []) {
    rows.push({ text: `${p.item}：${p.holdings.map((h) => `${h.place} ${h.count}${p.unit}`).join("、")}` });
  }
  const facts = selectRelevantCanonicalFacts({
    facts: [...input.canonicalFacts],
    queryTexts: [body.slice(0, 3000), ...beats.featuredCharacters],
    maxTotal: 30,
  });
  for (const f of facts) rows.push({ text: f.fact, source: { factId: f.id } });
  for (const f of beats.contextGrounding ?? []) rows.push({ text: f });
  return rows.map((r, i) => ({ ...r, id: `F${i + 1}` }));
}

const Sourced = z.object({
  who: z.string().default(""),
  what: z.string().min(1),
  quote: z.string(),
  from: z.string().default(""),
  how: z.string().default(""),
});
const CheckSchema = z.object({
  uses: z.array(Sourced).default([]),
  knows: z.array(Sourced).default([]),
  opening: z.object({ quote: z.string(), order: z.enum(["later", "same", "earlier"]) }).nullish().catch(null),
  conflicts: z
    .array(z.object({ quote: z.string(), record: z.string(), problem: z.string().min(1) }))
    .default([]),
});
const CHECK_HINT = `{
  "uses": [{ "who": "谁", "what": "兵器、工具或要紧物件", "quote": "正文原句，一字不改", "from": "F2", "how": "" }],
  "knows": [{ "who": "谁", "what": "说出或用到的别人的秘密、没公开的事", "quote": "正文原句", "from": "本章", "how": "正文里写他怎么得知的另一句原句" }],
  "opening": { "quote": "正文里最早写明时间的原句", "order": "later" },
  "conflicts": [{ "quote": "正文原句", "record": "F3", "problem": "一句话说明哪里对不上" }]
}`;

const squash = (s: string) => s.replace(/\s+/g, "");

/** The model points, code verifies: a conflict counts only with a real quote and a real record. */
export async function findFactConflicts(input: {
  gateway: LLMGateway;
  chapterNumber: number;
  body: string;
  records: readonly LedgerRecord[];
  agreedChanges: readonly string[];
  /** Names of the characters whose belongings are checked */
  leads: readonly string[];
  /** Everyone the ledger keeps a record of */
  people: readonly string[];
}): Promise<FactConflict[]> {
  const result = await generateStructured({
    gateway: input.gateway,
    role: "archivist",
    messages: [
      {
        role: "system",
        content:
          "你核对小说正文和已经写下的事实，先逐项列，再找冲突。uses：每个人用到或带上的兵器、工具、钥匙、地图、法器，一件不漏；衣服、烟杆、灯这类日常东西不列。knows：每个人说出或用到的别人的秘密、能力、行踪，一件不漏。from 填写着他本来就有、本来就知道的那条事实的编号；没有这样的事实就填「本章」，并在 how 里抄出正文写他怎么得到、看见、听说或推断出来的那一句，找不到就留空。别人知道不等于他知道；带在身上不等于写了怎么得到。opening.order：正文开场比上一章结束时晚填 later，紧接着填 same，倒回去了填 earlier。conflicts：死人出场、人不可能在那里、身份关系说错、和某条事实相反；正文里交代了经过的变化、第一次提到的旧事、人物自己的猜测都不算，文笔好坏不要管。没有就返回空数组。只输出 JSON。",
      },
      {
        role: "user",
        content: [
          `【已经写下的事实】\n${input.records.map((r) => `${r.id} ${r.text}`).join("\n")}`,
          ...(input.agreedChanges.length ? [`【本章说好要变的，不算冲突】\n${input.agreedChanges.map((c) => `- ${c}`).join("\n")}`] : []),
          `【第 ${input.chapterNumber} 章正文】\n${input.body}`,
          `输出：${CHECK_HINT}`,
        ].join("\n\n"),
      },
    ],
    schema: CheckSchema,
    schemaHint: CHECK_HINT,
    label: `fact-check:ch-${input.chapterNumber}`,
  });
  const byId = new Map(input.records.map((r) => [r.id, r]));
  const text = squash(input.body);
  const real = (quote: string) => squash(quote).length >= 4 && text.includes(squash(quote));
  const { uses, knows, opening, conflicts } = result.data;
  const found: FactConflict[] = [];
  const add = (c: FactConflict) => {
    if (!found.some((f) => f.quote === c.quote)) found.push(c);
  };
  for (const c of conflicts) {
    const record = byId.get(c.record.trim());
    const quote = c.quote.trim();
    if (!record || !real(quote)) continue;
    add({
      id: `${record.text}|${squash(quote)}`,
      quote,
      record: record.text,
      problem: c.problem,
      ...(record.source ? { source: record.source } : {}),
    });
  }
  // The model lists; a line stands only on a ledger entry or on words that really are in the chapter.
  const inLedger = (from: string) => byId.has(from.trim());
  const cited = (how: string) => how.split(/[，。！？；：…“”‘’\n]+/).some((part) => squash(part).length >= 5 && real(part));
  for (const { who, what, quote, from, how } of uses) {
    // A bystander's pipe is colour; a lead's bow that nobody ever gave him is a mistake.
    if (!input.leads.includes(who.trim()) || !real(quote) || inLedger(from)) continue;
    if (/递给|交给|塞给|借给|接过|捡起|夺过|买下/.test(quote)) continue;
    if (cited(how) && !squash(quote).includes(squash(how)) && !squash(how).includes(squash(quote))) continue;
    add({ id: `use|${squash(quote)}`, quote: quote.trim(), record: "前文与设定档案里未记录这件东西", problem: `${who}用了「${what}」，没写从哪来` });
  }
  for (const { who, what, quote, from, how } of knows) {
    // Nameless extras have no ledger of their own to contradict.
    if (!input.people.includes(who.trim()) || !real(quote) || inLedger(from) || cited(how)) continue;
    add({ id: `know|${squash(quote)}`, quote: quote.trim(), record: "前文与设定档案里未记录这个人知晓此事", problem: `${who}知道「${what}」，没写怎么知道的` });
  }
  const start = input.records[0];
  if (opening?.order === "earlier" && start && real(opening.quote)) {
    add({ id: `time|${squash(opening.quote)}`, quote: opening.quote.trim(), record: start.text, problem: "时间倒回去了" });
  }
  return found.length > 0 ? confirmConflicts({ ...input, conflicts: found }) : found;
}

const ConfirmSchema = z.object({
  verdicts: z.array(z.object({ n: z.number().int(), bothTrue: z.boolean() })),
});
const CONFIRM_HINT = `{ "verdicts": [{ "n": 1, "bothTrue": false }] }`;

/** The first pass over-reports. A second reader drops every claim whose two sides can both be true. */
export async function confirmConflicts(input: {
  gateway: LLMGateway;
  chapterNumber: number;
  body: string;
  conflicts: readonly FactConflict[];
}): Promise<FactConflict[]> {
  const paragraphs = input.body.split(/\n+/).filter((p) => p.trim());
  const around = (quote: string) => {
    const at = paragraphs.findIndex((p) => squash(p).includes(squash(quote)));
    return at < 0 ? quote : paragraphs.slice(Math.max(0, at - 1), at + 2).join("\n");
  };
  const result = await generateStructured({
    gateway: input.gateway,
    role: "critic",
    messages: [
      {
        role: "system",
        content:
          "有人说小说正文和已写的事实冲突，你来复核，他常常说错。每一条只问：正文这句和那条事实能不能同时成立？能就填 true，例如正文只是少说了几样、说得笼统、换了说法、时间上有先后，或者东西是随手可得的。只有必然有一边是错的才填 false；主要人物拿出一件从没提过的兵器或要紧物件、说出一个他不可能知道的秘密，也填 false。只输出 JSON。",
      },
      {
        role: "user",
        content: `${input.conflicts
          .map((c, i) => `【${i + 1}】\n正文：${around(c.quote)}\n指的是这句：${c.quote}\n事实：${c.record}\n他说：${c.problem}`)
          .join("\n\n")}\n\n输出：${CONFIRM_HINT}`,
      },
    ],
    schema: ConfirmSchema,
    schemaHint: CONFIRM_HINT,
    label: `fact-confirm:ch-${input.chapterNumber}`,
  });
  // Anything it skipped stays for the author.
  return input.conflicts.filter((_, i) => !result.data.verdicts.some((v) => v.n === i + 1 && v.bothTrue));
}

/** Contradictions arithmetic alone can prove from the extracted changes. */
export function findLedgerConflicts(input: {
  chapterNumber: number;
  diff: StateExtractionDiff;
  characters: readonly CharacterState[];
  worldLedger?: WorldLedger | null;
}): FactConflict[] {
  const conflicts: FactConflict[] = [];
  for (const report of input.diff.propReports ?? []) {
    const { warnings } = reconcileProps(input.worldLedger?.props ?? [], [report], input.chapterNumber);
    const before = input.worldLedger?.props?.find((p) => p.item === report.item);
    if (warnings.length === 0 || !before) continue;
    const now = report.holdings.reduce((n, h) => n + h.count, 0);
    conflicts.push({
      id: `prop:${report.item}:${now}`,
      quote: "",
      record: `${before.item}：${before.holdings.map((h) => `${h.place} ${h.count}${before.unit}`).join("、")}`,
      problem: `正文里的「${report.item}」一共 ${now}${before.unit}，和上一章对不上，也没写多出或少掉的原因`,
    });
  }
  for (const upd of input.diff.characterUpdates) {
    const c = input.characters.find((x) => x.id === upd.id || x.name === upd.id);
    if (c?.status === "dead" && upd.status && upd.status !== "dead") {
      conflicts.push({
        id: `revive:${c.id}`,
        quote: "",
        record: `${c.name}已死`,
        problem: `${c.name}在正文里又活了`,
      });
    }
  }
  return conflicts;
}

const RepairSchema = z.object({
  edits: z.array(z.object({ paragraph: z.number().int().positive(), text: z.string().min(1) })).default([]),
});
const REPAIR_HINT = `{ "edits": [{ "paragraph": 12, "text": "改好的整段" }] }`;

/** Rewrites only the paragraphs a conflict lives in; everything else stays word for word. */
export async function repairFactConflicts(input: {
  gateway: LLMGateway;
  chapterNumber: number;
  body: string;
  conflicts: readonly FactConflict[];
}): Promise<string> {
  const paragraphs = input.body.split(/\n+/).filter((p) => p.trim());
  const result = await generateStructured({
    gateway: input.gateway,
    role: "lineEditor",
    messages: [
      {
        role: "system",
        content: "你改正小说正文里和事实对不上的地方。只改必须改的段落，保持原来的语气，其余一字不动。只输出 JSON。",
      },
      {
        role: "user",
        content: [
          `【要改的地方】\n${input.conflicts.map((c) => `- ${c.quote ? `「${c.quote}」：` : ""}${c.problem}。事实是：${c.record}`).join("\n")}`,
          `【正文，每段前是段号】\n${paragraphs.map((p, i) => `[${i + 1}] ${p}`).join("\n")}`,
          `只输出改动的段落，text 里不带段号：${REPAIR_HINT}`,
        ].join("\n\n"),
      },
    ],
    schema: RepairSchema,
    schemaHint: REPAIR_HINT,
    label: `fact-repair:ch-${input.chapterNumber}`,
  });
  for (const e of result.data.edits.slice(0, input.conflicts.length * 3)) {
    if (paragraphs[e.paragraph - 1] !== undefined) {
      paragraphs[e.paragraph - 1] = e.text.replace(/^\[\d+\]\s*/, "").trim();
    }
  }
  return paragraphs.join("\n\n");
}
