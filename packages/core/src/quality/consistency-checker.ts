import type {
  CanonicalFact,
  CharacterState,
  ForeshadowingItem,
  NumericResourceEntry,
  WorldLedger,
} from "../schemas/index.js";
import type { NovelRepository } from "../storage/novel-repository.js";
import { verifyProseAgainstLedger } from "../core/numeric-ledger.js";
import { createEmptyWorldLedger } from "../core/world-ledger.js";
import { normalizeInventoryName, splitParagraphs } from "./text-utils.js";

export type ConsistencyIssueSeverity = "error" | "warn" | "info";

export type ConsistencyIssueCode =
  | "dead_character_acting"
  | "missing_or_captured_character_acting"
  | "archived_item_used"
  | "wrong_item_holder"
  | "fallen_faction_active"
  | "numeric_ledger_mismatch"
  | "premature_spoiler_leak"
  | "chapter_contract_conflict";

export interface ConsistencyIssue {
  code: ConsistencyIssueCode;
  severity: ConsistencyIssueSeverity;
  paragraphIndex: number;
  entityName: string;
  snippet: string;
  detail: string;
  suggestion: string;
}

export interface ConsistencyCheckInput {
  chapterNumber: number;
  body: string;
  characters: CharacterState[];
  worldLedger?: WorldLedger | null;
  /**
   * Optional post-chapter numeric resource balances (e.g. after applying `plannedLedgerDeltas` during generation,
   * or from `snapshot ch-N` / current ledger when auditing an already-committed chapter N).
   * Allows prose in chapter N to legitimately state either the pre-delta or post-delta balance.
   */
  ledgerAfterResources?: NumericResourceEntry[];
  canonicalFacts?: CanonicalFact[];
  foreshadowing?: ForeshadowingItem[];
  /**
   * The chapter timeline point that `characters` / `worldLedger` represent.
   * When checking a historical chapter N against a newer ledger (stateAsOfChapter >= N),
   * temporal guards prevent future deaths/captures/factions/resources from retroactively flagging chapter N.
   */
  stateAsOfChapter?: number;
  /** Optional volume number of `chapterNumber` so future-volume fallen factions are not applied retroactively. */
  chapterVolumeNumber?: number;
  /** Whether the supplied state was loaded from an exact pre-chapter snapshot (ch-(N-1)). */
  usedHistoricalSnapshot?: boolean;
}

export interface ConsistencyCheckReport {
  chapterNumber: number;
  verdict: "CLEAN" | "WARNING" | "CONFLICT";
  score: number;
  issues: ConsistencyIssue[];
  stateAsOfChapter?: number;
  usedHistoricalSnapshot?: boolean;
  checkedStats: {
    paragraphCount: number;
    charactersChecked: number;
    activeItemsChecked: number;
    archivedItemsChecked: number;
    factionsChecked: number;
    numericResourcesChecked: number;
  };
}

export interface ResolvedConsistencyState {
  characters: CharacterState[];
  worldLedger: WorldLedger;
  ledgerAfterResources?: NumericResourceEntry[];
  canonicalFacts: CanonicalFact[];
  foreshadowing: ForeshadowingItem[];
  stateAsOfChapter: number;
  chapterVolumeNumber: number;
  usedHistoricalSnapshot: boolean;
}

/**
 * Loads the temporally accurate world state for auditing `chapterNumber`:
 * - For already-committed chapters (N <= completedChapters), prefers the exact pre-chapter
 *   snapshot `ch-(N-1)` so deaths, item transfers, fallen factions, and resource deltas from
 *   later chapters never leak backward into chapter N.
 * - Falls back cleanly to latest state with `stateAsOfChapter = completedChapters` when no
 *   exact pre-chapter snapshot exists (e.g. pruned snapshots or imported drafts), allowing
 *   `checkChapterConsistency`'s deterministic temporal guards to filter retroactive statuses.
 */
export async function resolveConsistencyStateForChapter(
  repo: NovelRepository,
  chapterNumber: number,
  chaptersPerVolume?: number,
): Promise<ResolvedConsistencyState> {
  const [runState, config] = await Promise.all([
    repo.readRunState(),
    chaptersPerVolume === undefined ? repo.readConfig() : Promise.resolve(null),
  ]);
  const perVol = Math.max(1, chaptersPerVolume ?? config?.chaptersPerVolume ?? 20);
  const chapterVolumeNumber = Math.floor((Math.max(1, chapterNumber) - 1) / perVol) + 1;

  if (chapterNumber < runState.completedChapters && chapterNumber >= 1) {
    const preChapterSnapshot = await repo.readSnapshotState(chapterNumber - 1);
    if (preChapterSnapshot) {
      const postLedger =
        (await repo.readSnapshotState(chapterNumber))?.worldLedger ?? (await repo.readWorldLedger());
      return {
        characters: preChapterSnapshot.characters,
        worldLedger: preChapterSnapshot.worldLedger ?? createEmptyWorldLedger(),
        ...(postLedger?.resources ? { ledgerAfterResources: postLedger.resources } : {}),
        canonicalFacts: preChapterSnapshot.canonicalFacts,
        foreshadowing: preChapterSnapshot.foreshadowing,
        stateAsOfChapter: chapterNumber - 1,
        chapterVolumeNumber,
        usedHistoricalSnapshot: true,
      };
    }
  }

  const [characters, worldLedger, canonicalFacts, foreshadowing] = await Promise.all([
    repo.readCharacters(),
    repo.readWorldLedger(),
    repo.readCanonicalFacts(),
    repo.readForeshadowing(),
  ]);

  if (chapterNumber === runState.completedChapters && chapterNumber >= 1) {
    const preSnap = await repo.readSnapshotState(chapterNumber - 1);
    if (preSnap) {
      const preActiveByCharId = new Map<string, Set<string>>();
      for (const preChar of preSnap.characters) {
        const norms = new Set<string>();
        for (const raw of preChar.inventory ?? []) {
          const norm = normalizeInventoryName(raw.trim());
          if (norm) norms.add(norm);
        }
        preActiveByCharId.set(preChar.id, norms);
      }

      const mergedCharacters = characters.map((ch) => {
        const preNorms = preActiveByCharId.get(ch.id);
        if (!preNorms || preNorms.size === 0 || !ch.archivedItems?.length) return ch;
        const activeInThisChapter: string[] = [];
        const stillArchived: string[] = [];
        for (const raw of ch.archivedItems) {
          const clean = raw.replace(/[（(][^）)]*[）)]$/g, "").trim();
          const norm = normalizeInventoryName(clean);
          if (norm && preNorms.has(norm)) {
            activeInThisChapter.push(clean);
          } else {
            stillArchived.push(raw);
          }
        }
        if (activeInThisChapter.length === 0) return ch;
        return {
          ...ch,
          inventory: [...new Set([...(ch.inventory ?? []), ...activeInThisChapter])],
          archivedItems: stillArchived,
        };
      });

      const preResources = preSnap.worldLedger?.resources;
      return {
        characters: mergedCharacters,
        worldLedger:
          preResources && preResources.length > 0
            ? { ...worldLedger, resources: preResources }
            : worldLedger,
        ...(worldLedger.resources?.length ? { ledgerAfterResources: worldLedger.resources } : {}),
        canonicalFacts,
        foreshadowing,
        stateAsOfChapter: runState.completedChapters,
        chapterVolumeNumber,
        usedHistoricalSnapshot: false,
      };
    }
  }

  return {
    characters,
    worldLedger,
    canonicalFacts,
    foreshadowing,
    stateAsOfChapter: runState.completedChapters,
    chapterVolumeNumber,
    usedHistoricalSnapshot: false,
  };
}

const MEMORY_CONTEXT_REGEX =
  /(?:想起|记得|回忆|当年|曾经|生前|死去|死后|遗物|遗书|坟|墓|祭奠|提起|说起|提及|谈起|追忆|听说|传闻|已故|阵亡|殉职|遇害|失踪|被俘|关押|囚禁|覆灭|旧部|残部|前任|昔日|当初)/;

const ACTIVE_SPEECH_OR_ACTION_REGEX =
  /(?:说道|笑道|冷笑|沉声道|低声道|开口|问道|答道|喊道|哼道|摇头|点头|抬头|皱眉|起身|转身|大步|迈步|走来|走进|推门|推开|伸手|抬手|拍案|拍了拍|拿出|掏出|递给|递出|抽刀|拔剑|喝道|命令|下令|盯着|看了一眼|笑了笑|：“|：「|：“)/;

const ITEM_PULL_OUT_REGEX =
  /(?:掏出|取出|摸出|拿出|抽出|亮出|递出|递给|举起|按下|扣开|翻开|展开|戴上|握紧|拍在桌上|甩出|晃了晃)/;

const FACTION_ACTIVE_ACTION_REGEX =
  /(?:下令|派人|派出|封锁|控制|接管|围住|围剿|通缉|发来|发出|宣称|强占|征收|勒令|调动|增援|把守|巡逻|驻守)/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSnippet(para: string, matchIdx: number, len: number): string {
  const start = Math.max(0, matchIdx - 22);
  const end = Math.min(para.length, matchIdx + len + 48);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < para.length ? "…" : "";
  return `${prefix}${para.slice(start, end)}${suffix}`;
}

function isMemoryMention(para: string, matchIdx: number): boolean {
  const before = para.slice(Math.max(0, matchIdx - 24), matchIdx);
  const around = para.slice(Math.max(0, matchIdx - 14), Math.min(para.length, matchIdx + 20));
  return MEMORY_CONTEXT_REGEX.test(before) || MEMORY_CONTEXT_REGEX.test(around);
}

/**
 * 0-Token deterministic consistency checker that audits chapter prose against the novel's
 * living ledgers (character statuses, active/archived item custody, fallen factions, and
 * numeric resource conservation).
 */
export function checkChapterConsistency(
  input: ConsistencyCheckInput,
): ConsistencyCheckReport {
  const paragraphs = splitParagraphs(input.body);
  const issues: ConsistencyIssue[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (issue: ConsistencyIssue) => {
    const key = `${issue.code}:${issue.entityName}:${issue.paragraphIndex}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    issues.push(issue);
  };

  // 1. Dead / Missing / Captured characters acting directly in scene
  for (const ch of input.characters) {
    if (ch.status !== "dead" && ch.status !== "missing" && ch.status !== "captured") {
      continue;
    }
    // Temporal guard: never apply a future (or same-chapter exit) death/capture/missing status retroactively.
    if (
      typeof ch.statusChangedAtChapter === "number" &&
      input.chapterNumber <= ch.statusChangedAtChapter
    ) {
      continue;
    }
    // Legacy compatibility (when statusChangedAtChapter wasn't recorded yet):
    // if the character still appeared in a later chapter, they were not dead/missing/captured before this chapter.
    if (ch.lastAppearedChapter > input.chapterNumber) {
      continue;
    }
    // When auditing a historical chapter where the character last appeared using a newer ledger
    // (stateAsOfChapter > chapterNumber), speaking/acting earlier in that chapter before exiting is valid.
    if (
      ch.lastAppearedChapter === input.chapterNumber &&
      typeof input.stateAsOfChapter === "number" &&
      input.stateAsOfChapter > input.chapterNumber
    ) {
      continue;
    }
    const name = ch.name.trim();
    if (name.length < 2) continue;
    const nameRe = new RegExp(escapeRegExp(name), "g");

    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      const para = paragraphs[pIdx]!;
      let m: RegExpExecArray | null;
      nameRe.lastIndex = 0;
      while ((m = nameRe.exec(para)) !== null) {
        if (isMemoryMention(para, m.index)) continue;
        const after = para.slice(m.index + name.length, m.index + name.length + 22);
        if (!ACTIVE_SPEECH_OR_ACTION_REGEX.test(after)) continue;

        if (ch.status === "dead") {
          pushUnique({
            code: "dead_character_acting",
            severity: "error",
            paragraphIndex: pIdx,
            entityName: name,
            snippet: buildSnippet(para, m.index, name.length),
            detail: `角色「${name}」在本章之前的人物档案状态为【已故 (dead)】，但在第 ${pIdx + 1} 段似乎正以活人身份对话或行动。`,
            suggestion: `若为回忆/幻觉请补明时间语境；若该角色实际系在后续章节才阵亡，请核对历史快照且切勿将最新档案改回存活，避免破坏后续剧情。`,
          });
        } else {
          const stLabel = ch.status === "captured" ? "被俘 (captured)" : "失踪 (missing)";
          pushUnique({
            code: "missing_or_captured_character_acting",
            severity: "warn",
            paragraphIndex: pIdx,
            entityName: name,
            snippet: buildSnippet(para, m.index, name.length),
            detail: `角色「${name}」当前状态为【${stLabel}】（位置：${ch.location}），却在第 ${pIdx + 1} 段直接行动/发言。`,
            suggestion: `请确认是否已交代其脱困/现身过程，并在写完后同步更新角色状态。`,
          });
        }
        break;
      }
    }
  }

  // Build active vs archived item maps across all characters
  const activeHoldersByNorm = new Map<string, Array<{ char: CharacterState; raw: string }>>();
  let activeItemsChecked = 0;
  let archivedItemsChecked = 0;

  for (const ch of input.characters) {
    for (const raw of ch.inventory ?? []) {
      const clean = raw.trim();
      const norm = normalizeInventoryName(clean);
      if (norm.length < 3) continue;
      activeItemsChecked += 1;
      const arr = activeHoldersByNorm.get(norm) ?? [];
      arr.push({ char: ch, raw: clean });
      activeHoldersByNorm.set(norm, arr);
    }
  }

  // 2. Archived / lost / handed-over item pulled out as active personal item
  const archivedOnlyItems = new Map<string, { raw: string; formerOwners: string[] }>();
  for (const ch of input.characters) {
    for (const raw of ch.archivedItems ?? []) {
      const clean = raw.replace(/[（(][^）)]*[）)]$/g, "").trim();
      const norm = normalizeInventoryName(clean);
      if (norm.length < 3) continue;
      archivedItemsChecked += 1;
      if (activeHoldersByNorm.has(norm)) continue; // transferred to someone else, handled by wrong_item_holder
      const prev = archivedOnlyItems.get(norm);
      if (prev) {
        if (!prev.formerOwners.includes(ch.name)) prev.formerOwners.push(ch.name);
      } else {
        archivedOnlyItems.set(norm, { raw: clean, formerOwners: [ch.name] });
      }
    }
  }

  for (const [norm, info] of archivedOnlyItems.entries()) {
    const itemRe = new RegExp(escapeRegExp(norm), "g");
    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      const para = paragraphs[pIdx]!;
      let m: RegExpExecArray | null;
      itemRe.lastIndex = 0;
      while ((m = itemRe.exec(para)) !== null) {
        if (isMemoryMention(para, m.index)) continue;
        const windowBefore = para.slice(Math.max(0, m.index - 18), m.index);
        if (!ITEM_PULL_OUT_REGEX.test(windowBefore)) continue;
        pushUnique({
          code: "archived_item_used",
          severity: "error",
          paragraphIndex: pIdx,
          entityName: info.raw,
          snippet: buildSnippet(para, m.index, norm.length),
          detail: `物品「${info.raw}」已从 ${info.formerOwners.join("、")} 的活跃随身物中归档/移出（当前无人活跃持有），但在第 ${pIdx + 1} 段被再次掏出/动用。`,
          suggestion: `请核对前文是否已重新取回该物品；若仍由某角色持有，请在「态势总览 → 物品总表」重新登记。`,
        });
        break;
      }
    }
  }

  // 3. Item owned exclusively by Character A, but Character B pulls it out in prose
  const allNames = input.characters
    .map((c) => c.name.trim())
    .filter((n) => n.length >= 2);
  for (const [norm, holders] of activeHoldersByNorm.entries()) {
    const holderIds = new Set(holders.map((h) => h.char.id));
    const holderNames = holders.map((h) => h.char.name);
    const displayItem = holders[0]!.raw;

    for (const otherChar of input.characters) {
      if (holderIds.has(otherChar.id)) continue;
      const otherName = otherChar.name.trim();
      if (otherName.length < 2) continue;

      const pattern = new RegExp(
        `${escapeRegExp(otherName)}[^。！？\\n]{0,14}(?:掏出|取出|摸出|拿出|亮出|递出|甩出)[^。！？\\n]{0,12}${escapeRegExp(norm)}`,
      );
      for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
        const para = paragraphs[pIdx]!;
        const hit = para.match(pattern);
        if (!hit || hit.index === undefined) continue;
        // Avoid false positive if the actual holder's name also appears right between otherName and item
        if (holderNames.some((hn) => hit[0].includes(hn))) continue;
        // Also skip if another non-holder is the subject inside the match
        if (allNames.some((n) => n !== otherName && hit[0].slice(otherName.length).includes(n))) {
          continue;
        }
        pushUnique({
          code: "wrong_item_holder",
          severity: "warn",
          paragraphIndex: pIdx,
          entityName: `${otherName} / ${displayItem}`,
          snippet: buildSnippet(para, hit.index, hit[0].length),
          detail: `物品「${displayItem}」目前登记在【${holderNames.join("、")}】名下，但第 ${pIdx + 1} 段写成了由「${otherName}」掏出/亮出。`,
          suggestion: `若前文或本章已发生道具转交，请在「态势总览 → 物品总表」执行一键转移；否则请修正持有人描写。`,
        });
      }
    }
  }

  // 4. Fallen factions still acting as active organizations
  const factions = input.worldLedger?.factions ?? [];
  for (const fac of factions) {
    if (fac.stance !== "fallen") continue;
    if (
      typeof input.chapterVolumeNumber === "number" &&
      fac.lastUpdatedVolume > input.chapterVolumeNumber
    ) {
      continue;
    }
    const fname = fac.name.trim();
    if (fname.length < 2) continue;
    const facRe = new RegExp(escapeRegExp(fname), "g");
    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      const para = paragraphs[pIdx]!;
      let m: RegExpExecArray | null;
      facRe.lastIndex = 0;
      while ((m = facRe.exec(para)) !== null) {
        if (isMemoryMention(para, m.index)) continue;
        const after = para.slice(m.index + fname.length, m.index + fname.length + 20);
        if (!FACTION_ACTIVE_ACTION_REGEX.test(after)) continue;
        pushUnique({
          code: "fallen_faction_active",
          severity: "warn",
          paragraphIndex: pIdx,
          entityName: fname,
          snippet: buildSnippet(para, m.index, fname.length),
          detail: `势力「${fname}」在当前世界态势中已标记为【覆灭 (fallen)】，但在第 ${pIdx + 1} 段似乎仍在直接发号施令或调动人手。`,
          suggestion: `若指其残部/旧部活动，建议在文中写明「${fname}残部」；若该势力死灰复燃，请更新其势力立场。`,
        });
        break;
      }
    }
  }

  // 5. Numeric resource ledger consistency check (skip resources whose balance was updated in a later chapter)
  const resources = (input.worldLedger?.resources ?? []).filter(
    (res) => res.lastUpdatedChapter <= input.chapterNumber,
  );
  const afterResources = input.ledgerAfterResources
    ? input.ledgerAfterResources.filter((res) => res.lastUpdatedChapter <= input.chapterNumber)
    : resources;
  if (resources.length > 0 || afterResources.length > 0) {
    const mismatches = verifyProseAgainstLedger(
      paragraphs,
      resources.length > 0 ? resources : afterResources,
      afterResources.length > 0 ? afterResources : resources,
    );
    for (const mm of mismatches) {
      pushUnique({
        code: "numeric_ledger_mismatch",
        severity: "error",
        paragraphIndex: mm.paragraphIndex,
        entityName: "关键数值资源",
        snippet: mm.snippet,
        detail: mm.detail,
        suggestion: "请核对正文中的数值描写，或在「活世界与资源」同步更新该资源最新余量/上限。",
      });
    }
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warn").length;
  const score = Math.max(0, 100 - errorCount * 20 - warnCount * 8);
  const verdict: ConsistencyCheckReport["verdict"] =
    errorCount > 0 ? "CONFLICT" : warnCount > 0 ? "WARNING" : "CLEAN";

  return {
    chapterNumber: input.chapterNumber,
    verdict,
    score,
    ...(typeof input.stateAsOfChapter === "number"
      ? { stateAsOfChapter: input.stateAsOfChapter }
      : {}),
    ...(typeof input.usedHistoricalSnapshot === "boolean"
      ? { usedHistoricalSnapshot: input.usedHistoricalSnapshot }
      : {}),
    issues: issues.sort((a, b) => {
      const sevRank = (s: ConsistencyIssueSeverity) => (s === "error" ? 0 : s === "warn" ? 1 : 2);
      const ds = sevRank(a.severity) - sevRank(b.severity);
      return ds !== 0 ? ds : a.paragraphIndex - b.paragraphIndex;
    }),
    checkedStats: {
      paragraphCount: paragraphs.length,
      charactersChecked: input.characters.length,
      activeItemsChecked,
      archivedItemsChecked,
      factionsChecked: factions.length,
      numericResourcesChecked: resources.length,
    },
  };
}
