import type {
  ChapterBeats,
  ChapterSummary,
  EngineEvent,
  EngineEventListener,
  TimelineState,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { extractChapterStateDiff } from "../../agents/archivist.js";
import { countChineseWords } from "../../quality/text-utils.js";
import { mergeChapterStateDiff } from "../state-merger.js";
import { createEmptyWorldLedger } from "../world-ledger.js";
import { syncRunStateUsageOnly } from "./helpers.js";

export interface IngestExistingChaptersOptions {
  fromChapter?: number;
  toChapter?: number;
  resetLedgerBeforeIngest?: boolean;
  signal?: AbortSignal;
  onEvent?: EngineEventListener;
}

export interface IngestExistingChaptersResult {
  processedChapters: number;
  fromChapter: number;
  toChapter: number;
  stoppedEarly: boolean;
  totalCharacters: number;
  totalFactions: number;
  totalRegions: number;
  totalItems: number;
  totalCanonicalFacts: number;
  totalOpenForeshadowing: number;
}

export interface IngestServiceContext {
  repo: NovelRepository;
  gateway: LLMGateway;
  emit: (event: EngineEvent) => void;
}

/**
 * Incrementally extracts structured story state (factions, regions, characters,
 * inventory, hard facts, foreshadowing, timeline & compact chapter summaries)
 * from already-written or imported chapters so writers & AI share an accurate
 * low-token world state without re-reading tens of thousands of raw words.
 */
export async function executeIngestExistingChapters(
  ctx: IngestServiceContext,
  options: IngestExistingChaptersOptions = {},
): Promise<IngestExistingChaptersResult> {
  const { repo, gateway, emit } = ctx;
  const config = await repo.readConfig();
  const runState = await repo.readRunState();
  gateway.loadUsage(runState.usage);

  const existingNumbers = (await repo.listChapterNumbers()).sort((a, b) => a - b);
  if (existingNumbers.length === 0) {
    throw new Error("当前书库里还没有任何已有章节正文可供汇总提取。");
  }

  const minAvailable = existingNumbers[0]!;
  const maxAvailable = existingNumbers[existingNumbers.length - 1]!;
  const fromChapter = Math.max(minAvailable, options.fromChapter ?? minAvailable);
  const toChapter = Math.min(maxAvailable, options.toChapter ?? maxAvailable);
  const targetChapters = existingNumbers.filter((n) => n >= fromChapter && n <= toChapter);

  if (targetChapters.length === 0) {
    throw new Error(`第 ${fromChapter}–${toChapter} 章范围内未找到可提取的正文文件。`);
  }

  // Establish clean starting state for idempotent extraction
  let characters = await repo.readCharacters();
  let foreshadowing = await repo.readForeshadowing();
  let canonicalFacts = await repo.readCanonicalFacts();
  let timeline: TimelineState = await repo.readTimeline();
  let worldLedger = await repo.readWorldLedger();
  const allSummaries = await repo.readChapterSummaries();

  const firstTarget = targetChapters[0]!;
  if (options.resetLedgerBeforeIngest && firstTarget === 1) {
    characters = [];
    foreshadowing = [];
    canonicalFacts = [];
    worldLedger = createEmptyWorldLedger();
    timeline = {
      currentDay: 1,
      timeOfDay: "日间",
      seasonOrDate: timeline.seasonOrDate || "开篇",
      recentEvents: [],
    };
  } else if (firstTarget > 1) {
    const prevSnap = await repo.readSnapshotState(firstTarget - 1);
    if (prevSnap) {
      characters = prevSnap.characters;
      foreshadowing = prevSnap.foreshadowing;
      canonicalFacts = prevSnap.canonicalFacts;
      timeline = prevSnap.timeline;
      worldLedger = prevSnap.worldLedger ?? createEmptyWorldLedger();
    }
  }

  const summaryMap = new Map<number, ChapterSummary>(
    allSummaries.map((s) => [s.chapterNumber, s]),
  );

  let processedChapters = 0;
  let stoppedEarly = false;

  try {
    for (const chNum of targetChapters) {
      if (options.signal?.aborted) {
        stoppedEarly = true;
        emit({
          type: "warning",
          chapterNumber: chNum,
          message: `已收到停止信号，在汇总第 ${chNum} 章前安全暂停（已完成 ${processedChapters} 章，后续可继续）。`,
        });
        break;
      }

      const body = await repo.readChapterText(chNum);
      if (!body || !body.trim()) continue;

      const volumeNumber = Math.floor((chNum - 1) / Math.max(1, config.chaptersPerVolume)) + 1;
      const existingSummary = summaryMap.get(chNum);
      const savedBeats = await repo.readChapterBeats(chNum);
      const title = existingSummary?.title ?? savedBeats?.title ?? `第${chNum}章`;

      emit({
        type: "stage_started",
        chapterNumber: chNum,
        stage: "EXTRACT",
      });

      const syntheticBeats: ChapterBeats = savedBeats ?? {
        chapterNumber: chNum,
        volumeNumber,
        title,
        povCharacter: characters.find((c) => c.role === "protagonist")?.name ?? "主角",
        openingType: existingSummary?.openingType ?? "detail",
        endingType: existingSummary?.endingType ?? "reveal",
        emotionalBeat: existingSummary?.emotionalBeat ?? "buildup",
        conflictPattern: existingSummary?.conflictPattern ?? "已有正文汇总",
        featuredCharacters: characters.slice(0, 6).map((c) => c.id),
        beats: [
          {
            order: 1,
            sceneLocation: "正文现场",
            characters: characters.slice(0, 4).map((c) => c.name),
            action: `提取第 ${chNum} 章《${title}》既有事实、势力格局、人物物品与剧情脉络`,
            delta: "同步至设定档案",
          },
        ],
        doNotRecap: [],
        forbiddenClosingMotifs: [],
        secretsDoNotRevealYet: [],
        foreshadowingToPlant: [],
        foreshadowingToAdvanceOrResolve: [],
        targetWordRange: [1500, 4500],
      };

      const { diff, reasoning } = await extractChapterStateDiff({
        gateway,
        beats: syntheticBeats,
        finalBody: body,
        characters,
        foreshadowing,
        canonicalFacts,
        timeline,
        worldLedger,
      });

      if (reasoning) {
        await repo.writeReasoningLog(`ingest-archivist-ch-${chNum}`, reasoning);
      }

      const merged = mergeChapterStateDiff({
        chapterNumber: chNum,
        volumeNumber,
        wordCount: countChineseWords(body),
        beats: syntheticBeats,
        diff,
        characters,
        foreshadowing,
        canonicalFacts,
        timeline,
        worldLedger,
      });

      characters = merged.characters;
      foreshadowing = merged.foreshadowing;
      canonicalFacts = merged.canonicalFacts;
      timeline = merged.timeline;
      worldLedger = merged.worldLedger;
      summaryMap.set(chNum, merged.chapterSummary);

      const orderedSummaries = Array.from(summaryMap.values()).sort(
        (a, b) => a.chapterNumber - b.chapterNumber,
      );

      await Promise.all([
        repo.writeCharacters(characters),
        repo.writeForeshadowing(foreshadowing),
        repo.writeCanonicalFacts(canonicalFacts),
        repo.writeTimeline(timeline),
        repo.writeWorldLedger(worldLedger),
        repo.writeChapterSummaries(orderedSummaries),
      ]);
      await repo.upsertChapterSearchIndex(chNum, title, merged.chapterSummary.summary, body);
      await repo.saveSnapshot(chNum);
      await repo.pruneOldSnapshots(
        chNum,
        config.snapshotRetentionChapters ?? 25,
        config.chaptersPerVolume,
      );

      processedChapters += 1;

      const totalItems = characters.reduce((acc, c) => acc + c.inventory.length, 0);
      emit({
        type: "chapter_resynced",
        chapterNumber: chNum,
        detail: `已汇总第 ${chNum} 章《${title}》：累计 ${worldLedger.factions.length} 势力 / ${characters.length} 人物 / ${totalItems} 件活跃物品 / ${canonicalFacts.filter((f) => f.status === "active").length} 硬事实`,
      });
      emit({
        type: "stage_completed",
        chapterNumber: chNum,
        stage: "EXTRACT",
        detail: `汇总进度 ${processedChapters}/${targetChapters.length}`,
      });
    }
  } finally {
    await syncRunStateUsageOnly(repo, gateway);
  }

  const totalItems = characters.reduce((acc, c) => acc + c.inventory.length, 0);
  const totalOpenForeshadowing = foreshadowing.filter(
    (f) => f.status === "open" || f.status === "hinted",
  ).length;

  return {
    processedChapters,
    fromChapter: targetChapters[0]!,
    toChapter: targetChapters[Math.max(0, processedChapters - 1)] ?? targetChapters[0]!,
    stoppedEarly,
    totalCharacters: characters.length,
    totalFactions: worldLedger.factions.length,
    totalRegions: worldLedger.regions.length,
    totalItems,
    totalCanonicalFacts: canonicalFacts.filter((f) => f.status === "active").length,
    totalOpenForeshadowing,
  };
}
