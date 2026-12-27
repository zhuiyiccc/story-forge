import type {
  EngineEvent,
  NovelConfig,
  VolumeOutline,
} from "../../schemas/index.js";
import type { LLMGateway } from "../../llm/gateway.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import {
  extendBookOutlineSaga,
  generateNextVolumeOutline,
} from "../../agents/architect.js";
import {
  summarizeCompletedSaga,
  summarizeCompletedVolume,
} from "../../agents/archivist.js";
import { selectRelevantForeshadowing } from "../memory-selector.js";
import { mergeWorldLedgerUpdate } from "../world-ledger.js";
import {
  syncRunStateUsageOnly,
  type ExtendNovelOptions,
  type ExtendNovelResult,
} from "./helpers.js";

export interface VolumePlannerDeps {
  repo: NovelRepository;
  gateway: LLMGateway;
  emit: (event: EngineEvent) => void;
}

/**
 * Idempotently archives a completed volume into `volumes.json`, updates `world-ledger.json`,
 * and triggers hierarchical Saga compression whenever `sagaHorizonVolumes` completed volumes accumulate.
 * Safe to call immediately upon committing a volume-end chapter AND on entering volume N+1.
 */
export async function archiveCompletedVolumeIfNeeded(
  deps: VolumePlannerDeps,
  config: NovelConfig,
  completedVolumeNumber: number,
): Promise<void> {
  if (completedVolumeNumber < 1) return;
  const { repo, gateway, emit } = deps;
  const volumeSummaries = await repo.readVolumeSummaries();
  const sagaSummaries = await repo.readSagaSummaries();
  let worldLedger = await repo.readWorldLedger();
  const sagaHorizon = Math.max(2, config.sagaHorizonVolumes ?? 4);

  if (!volumeSummaries.some((v) => v.volumeNumber === completedVolumeNumber)) {
    const completedOutline = await repo.readVolumeOutline(completedVolumeNumber);
    if (completedOutline) {
      const chapterSummaries = await repo.readChapterSummaries();
      const inVol = chapterSummaries.filter((s) => s.volumeNumber === completedVolumeNumber);
      if (inVol.length > 0) {
        const { summary, reasoning } = await summarizeCompletedVolume({
          gateway,
          volumeOutline: completedOutline,
          chapterSummaries,
          currentWorldLedger: worldLedger,
        });
        if (reasoning) {
          await repo.writeReasoningLog(`vol-summary-${completedVolumeNumber}`, reasoning);
        }
        volumeSummaries.push(summary);
        volumeSummaries.sort((a, b) => a.volumeNumber - b.volumeNumber);
        await repo.writeVolumeSummaries(volumeSummaries);
        if (summary.worldProgression) {
          worldLedger = mergeWorldLedgerUpdate(
            worldLedger,
            summary.worldProgression,
            completedVolumeNumber,
          );
          await repo.writeWorldLedger(worldLedger);
        }
      }
    }
  }

  // Hierarchical Saga Compression: every `sagaHorizonVolumes` completed volumes, compress older block
  const lastCompressedVol = sagaSummaries.reduce(
    (max, s) => Math.max(max, s.volumeRange[1]),
    0,
  );
  const uncompressedVols = volumeSummaries
    .filter((v) => v.volumeNumber > lastCompressedVol)
    .sort((a, b) => a.volumeNumber - b.volumeNumber);
  if (uncompressedVols.length >= sagaHorizon) {
    const batchToCompress = uncompressedVols.slice(0, sagaHorizon);
    const nextSagaNum = sagaSummaries.length + 1;
    const { sagaSummary, reasoning } = await summarizeCompletedSaga({
      gateway,
      sagaNumber: nextSagaNum,
      volumes: batchToCompress,
      currentWorldLedger: worldLedger,
    });
    if (reasoning) {
      await repo.writeReasoningLog(`saga-summary-${nextSagaNum}`, reasoning);
    }
    sagaSummaries.push(sagaSummary);
    await repo.writeSagaSummaries(sagaSummaries);
    emit({
      type: "saga_compressed",
      sagaNumber: sagaSummary.sagaNumber,
      volumeRange: sagaSummary.volumeRange,
    });
  }
}

export async function ensureVolumeOutline(
  deps: VolumePlannerDeps,
  config: NovelConfig,
  volumeNumber: number,
): Promise<VolumeOutline> {
  const { repo, gateway, emit } = deps;
  const sagaHorizon = Math.max(2, config.sagaHorizonVolumes ?? 4);

  // 1. Ensure previous volume was archived (fallback for books completed before immediate volume-end archiving)
  if (volumeNumber > 1) {
    await archiveCompletedVolumeIfNeeded(deps, config, volumeNumber - 1);
  }

  const existing = await repo.readVolumeOutline(volumeNumber);
  if (existing) return existing;

  const volumeSummaries = await repo.readVolumeSummaries();
  const sagaSummaries = await repo.readSagaSummaries();
  const worldLedger = await repo.readWorldLedger();

  let bookOutline = await repo.readBookOutline();
  const worldBible = await repo.readWorldBible();
  const foreshadowing = await repo.readForeshadowing();

  const openFsText = selectRelevantForeshadowing({
    foreshadowing,
    currentVolume: volumeNumber,
    maxItems: 25,
  })
    .map((f) => `- ${f.id}（第${f.plantedChapter}章，目标卷=${f.targetResolveVolume ?? "未定"}）：${f.summary}`)
    .join("\n");

  // 3. Rolling Saga Extension: if entering a volume beyond planned L1 bookOutline.volumes, plan next Saga
  const maxPlannedVol = bookOutline.volumes.reduce(
    (max, v) => Math.max(max, v.volumeNumber),
    0,
  );
  if (volumeNumber > maxPlannedVol) {
    const totalPossibleVols = Math.max(
      volumeNumber,
      Math.ceil(config.targetTotalChapters / config.chaptersPerVolume),
    );
    const fromVolume = maxPlannedVol + 1;
    const toVolume = Math.min(totalPossibleVols, fromVolume + sagaHorizon - 1);
    const { extension, reasoning } = await extendBookOutlineSaga({
      gateway,
      worldBible,
      bookOutline,
      sagaSummaries,
      recentVolumeSummaries: volumeSummaries,
      worldLedger,
      openForeshadowingSummary: openFsText,
      fromVolume,
      toVolume,
      chaptersPerVolume: config.chaptersPerVolume,
      targetTotalChapters: config.targetTotalChapters,
      serialMode: config.serialMode,
      narrativeMode: config.style.narrativeMode,
    });
    if (reasoning) {
      await repo.writeReasoningLog(`architect-saga-v${fromVolume}-${toVolume}`, reasoning);
    }
    const existingVolMap = new Map(bookOutline.volumes.map((v) => [v.volumeNumber, v]));
    for (const nv of extension.newVolumes) {
      existingVolMap.set(nv.volumeNumber, nv);
    }
    bookOutline = {
      ...bookOutline,
      protagonistArc: extension.updatedProtagonistArc?.trim() || bookOutline.protagonistArc,
      endingAnchor: extension.updatedEndingAnchor?.trim() || bookOutline.endingAnchor,
      volumes: Array.from(existingVolMap.values()).sort(
        (a, b) => a.volumeNumber - b.volumeNumber,
      ),
    };
    await repo.writeBookOutline(bookOutline);
    emit({
      type: "saga_extended",
      fromVolume,
      toVolume,
      newTotalChapters: config.targetTotalChapters,
    });
  }

  if (config.style.craft.draftWorkflow === "pick") {
    const far = bookOutline.volumes.find((v) => v.volumeNumber === volumeNumber);
    const openOutline: VolumeOutline = {
      volumeNumber,
      title: far?.title ?? `第 ${volumeNumber} 卷`,
      mainConflict: far?.goal ?? bookOutline.endingAnchor,
      milestones: [],
      chapterSketches: [],
    };
    await repo.writeVolumeOutline(openOutline);
    return openOutline;
  }

  const startChapter = (volumeNumber - 1) * config.chaptersPerVolume + 1;
  const endChapter = Math.min(config.targetTotalChapters, volumeNumber * config.chaptersPerVolume);

  const { volumeOutline, reasoning } = await generateNextVolumeOutline({
    gateway,
    worldBible,
    bookOutline,
    volumeSummaries,
    sagaSummaries,
    worldLedger,
    volumeNumber,
    startChapter,
    endChapter,
    openForeshadowingSummary: openFsText,
    narrativeMode: config.style.narrativeMode,
  });
  if (reasoning) {
    await repo.writeReasoningLog(`architect-vol-${volumeNumber}`, reasoning);
  }

  await repo.writeVolumeOutline(volumeOutline);
  return volumeOutline;
}

/**
 * Dynamically extends an existing novel's target chapters / serialMode and optionally rolls out
 * the next Saga in bookOutline.volumes immediately (supports scaling 100 -> 500 -> 1000+ chapters).
 */
export async function executeExtendNovel(
  deps: VolumePlannerDeps,
  options: ExtendNovelOptions,
): Promise<ExtendNovelResult> {
  const { repo, gateway, emit } = deps;
  const config = await repo.readConfig();
  const runState = await repo.readRunState();
  gateway.loadUsage(runState.usage);

  const prevTarget = config.targetTotalChapters;
  let nextTarget = prevTarget;
  if (typeof options.newTargetTotalChapters === "number") {
    nextTarget = Math.max(
      runState.completedChapters,
      Math.min(2000, Math.floor(options.newTargetTotalChapters)),
    );
  } else if (typeof options.addVolumes === "number" && options.addVolumes > 0) {
    nextTarget = Math.min(
      2000,
      prevTarget + Math.floor(options.addVolumes) * config.chaptersPerVolume,
    );
  }

  const nextSerialMode = options.serialMode ?? config.serialMode ?? "fixed";
  const updatedConfig: NovelConfig = {
    ...config,
    targetTotalChapters: Math.max(3, nextTarget),
    serialMode: nextSerialMode,
  };
  await repo.writeConfig(updatedConfig);

  let bookOutline = await repo.readBookOutline();
  const maxPlannedVol = bookOutline.volumes.reduce(
    (max, v) => Math.max(max, v.volumeNumber),
    0,
  );

  // If the last planned volume was previously capped at an unaligned `prevTarget`, expand its `chapterRange[1]`
  // up to its natural volume boundary so `resolveVolumeClosingContext` unlocks from premature `volume_closing`.
  if (updatedConfig.targetTotalChapters > prevTarget && maxPlannedVol > 0) {
    let outlineRangeAdjusted = false;
    const normalizedVolumes = bookOutline.volumes.map((v) => {
      if (v.volumeNumber !== maxPlannedVol) return v;
      const naturalVolEnd = Math.min(
        updatedConfig.targetTotalChapters,
        v.volumeNumber * updatedConfig.chaptersPerVolume,
      );
      if (v.chapterRange[1] < naturalVolEnd) {
        outlineRangeAdjusted = true;
        return {
          ...v,
          chapterRange: [v.chapterRange[0], naturalVolEnd] as [number, number],
        };
      }
      return v;
    });
    if (outlineRangeAdjusted) {
      bookOutline = { ...bookOutline, volumes: normalizedVolumes };
      await repo.writeBookOutline(bookOutline);
    }
  }

  const totalNeededVols = Math.ceil(
    updatedConfig.targetTotalChapters / updatedConfig.chaptersPerVolume,
  );
  let addedPlannedVolumes = 0;

  try {
    if (options.planNextSagaNow && totalNeededVols > maxPlannedVol) {
      const sagaHorizon = Math.max(2, updatedConfig.sagaHorizonVolumes ?? 4);
      const fromVolume = maxPlannedVol + 1;
      const toVolume = Math.min(totalNeededVols, fromVolume + sagaHorizon - 1);
      const [worldBible, volumeSummaries, sagaSummaries, initialWorldLedger, foreshadowing] =
        await Promise.all([
          repo.readWorldBible(),
          repo.readVolumeSummaries(),
          repo.readSagaSummaries(),
          repo.readWorldLedger(),
          repo.readForeshadowing(),
        ]);
      let worldLedger = initialWorldLedger;

      // If the final previously planned volume is already completed, summarize it first so the new Saga inherits its payoff & WorldLedger
      const lastPlannedVolMeta = bookOutline.volumes.find((v) => v.volumeNumber === maxPlannedVol);
      const lastPlannedEndCh =
        lastPlannedVolMeta?.chapterRange[1] ?? maxPlannedVol * updatedConfig.chaptersPerVolume;
      if (
        maxPlannedVol >= 1 &&
        runState.completedChapters >= lastPlannedEndCh &&
        !volumeSummaries.some((v) => v.volumeNumber === maxPlannedVol)
      ) {
        const prevOutline = await repo.readVolumeOutline(maxPlannedVol);
        if (prevOutline) {
          const chapterSummaries = await repo.readChapterSummaries();
          const { summary, reasoning: sumReasoning } = await summarizeCompletedVolume({
            gateway,
            volumeOutline: prevOutline,
            chapterSummaries,
            currentWorldLedger: worldLedger,
          });
          if (sumReasoning) {
            await repo.writeReasoningLog(`vol-summary-${maxPlannedVol}`, sumReasoning);
          }
          volumeSummaries.push(summary);
          await repo.writeVolumeSummaries(volumeSummaries);
          if (summary.worldProgression) {
            worldLedger = mergeWorldLedgerUpdate(
              worldLedger,
              summary.worldProgression,
              maxPlannedVol,
            );
            await repo.writeWorldLedger(worldLedger);
          }
        }
      }

      const openFsText = selectRelevantForeshadowing({
        foreshadowing,
        currentVolume: fromVolume,
        maxItems: 25,
      })
        .map((f) => `- ${f.id}（第${f.plantedChapter}章）：${f.summary}`)
        .join("\n");

      const { extension, reasoning } = await extendBookOutlineSaga({
        gateway,
        worldBible,
        bookOutline,
        sagaSummaries,
        recentVolumeSummaries: volumeSummaries,
        worldLedger,
        openForeshadowingSummary: openFsText,
        fromVolume,
        toVolume,
        chaptersPerVolume: updatedConfig.chaptersPerVolume,
        targetTotalChapters: updatedConfig.targetTotalChapters,
        serialMode: updatedConfig.serialMode,
        userDirectionHint: options.directionHint,
        narrativeMode: updatedConfig.style.narrativeMode,
      });
      if (reasoning) {
        await repo.writeReasoningLog(`architect-saga-v${fromVolume}-${toVolume}`, reasoning);
      }
      const existingVolMap = new Map(bookOutline.volumes.map((v) => [v.volumeNumber, v]));
      for (const nv of extension.newVolumes) {
        existingVolMap.set(nv.volumeNumber, nv);
      }
      bookOutline = {
        ...bookOutline,
        protagonistArc: extension.updatedProtagonistArc?.trim() || bookOutline.protagonistArc,
        endingAnchor: extension.updatedEndingAnchor?.trim() || bookOutline.endingAnchor,
        volumes: Array.from(existingVolMap.values()).sort(
          (a, b) => a.volumeNumber - b.volumeNumber,
        ),
      };
      await repo.writeBookOutline(bookOutline);
      addedPlannedVolumes = bookOutline.volumes.length - maxPlannedVol;

      emit({
        type: "saga_extended",
        fromVolume,
        toVolume,
        newTotalChapters: updatedConfig.targetTotalChapters,
      });
    }
  } finally {
    await syncRunStateUsageOnly(repo, gateway);
  }

  return {
    previousTargetTotalChapters: prevTarget,
    targetTotalChapters: updatedConfig.targetTotalChapters,
    serialMode: updatedConfig.serialMode,
    plannedVolumes: bookOutline.volumes.length,
    addedPlannedVolumes,
  };
}
