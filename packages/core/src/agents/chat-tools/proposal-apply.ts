import type {
  ChapterBeats,
  ChatCheckpoint,
  ChatProposal,
  StyleLintReport,
} from "../../schemas/index.js";
import {
  CanonicalFactSchema,
  ChapterBeatsSchema,
  CharacterStateSchema,
  DirectorNoteSchema,
  ForeshadowingItemSchema,
} from "../../schemas/index.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import {
  checkChapterConsistency,
  resolveConsistencyStateForChapter,
  type ConsistencyCheckReport,
} from "../../quality/consistency-checker.js";
import { lintChapter } from "../../quality/style-linter.js";
import { countChineseWords } from "../../quality/text-utils.js";
import { applyChapterHunks } from "./proposal-builders.js";
import { makeChatToolId } from "./read-handlers.js";

export interface ApplyProposalResult {
  proposal: ChatProposal;
  checkpoint: ChatCheckpoint;
  updatedChapter?: {
    chapterNumber: number;
    title: string;
    body: string;
    lintReport: StyleLintReport;
    consistencyReport: ConsistencyCheckReport;
  };
  updatedChapters?: Array<{
    chapterNumber: number;
    title: string;
    body: string;
  }>;
}

export async function applyChatProposal(params: {
  repo: NovelRepository;
  sessionId: string;
  proposal: ChatProposal;
  acceptedHunkIds?: string[];
}): Promise<ApplyProposalResult> {
  const { repo, sessionId, proposal, acceptedHunkIds } = params;
  if (proposal.status !== "pending") {
    throw new Error(`提案 ${proposal.id} 当前状态为 ${proposal.status}，无法重复应用。`);
  }

  const now = new Date().toISOString();
  const checkpointId = makeChatToolId("ckpt");
  const payload = proposal.payload;

  if (payload.target === "chapter") {
    const currentBody = (await repo.readChapterText(payload.chapterNumber)) ?? payload.beforeBody;
    const summaries = await repo.readChapterSummaries();
    const existingSum = summaries.find((s) => s.chapterNumber === payload.chapterNumber);
    const currentTitle = existingSum?.title ?? payload.beforeTitle;

    const nextBody =
      acceptedHunkIds && acceptedHunkIds.length > 0
        ? applyChapterHunks(currentBody, payload.hunks, acceptedHunkIds)
        : applyChapterHunks(currentBody, payload.hunks);
    const nextTitle = payload.afterTitle || currentTitle;

    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: "chapter",
      chapterNumber: payload.chapterNumber,
      beforeTitle: currentTitle,
      beforeContent: currentBody,
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);
    await repo.writeChapterText(payload.chapterNumber, nextTitle, nextBody);

    if (existingSum) {
      const nextWordCount = countChineseWords(nextBody);
      if (existingSum.title !== nextTitle || existingSum.wordCount !== nextWordCount) {
        const nextSummaries = summaries.map((s) =>
          s.chapterNumber === payload.chapterNumber
            ? { ...s, title: nextTitle, wordCount: nextWordCount }
            : s,
        );
        await repo.writeChapterSummaries(nextSummaries);
      }
    }

    await repo.upsertChapterSearchIndex(
      payload.chapterNumber,
      nextTitle,
      existingSum?.summary ?? "",
      nextBody,
    );
    await repo.writeChapterDiff({
      chapterNumber: payload.chapterNumber,
      beforeBody: currentBody,
      afterBody: nextBody,
      source: "ai_chat",
      note: proposal.summary,
      recordedAt: now,
    });

    const [config, beats] = await Promise.all([
      repo.readConfig(),
      repo.readChapterBeats(payload.chapterNumber),
    ]);
    const resolvedState = await resolveConsistencyStateForChapter(
      repo,
      payload.chapterNumber,
      config.chaptersPerVolume,
    );
    const lintReport = lintChapter({
      body: nextBody,
      styleConfig: config.style,
      beatCount: beats?.beats.length,
      beatWeights: beats?.beats.map((b) => b.weight ?? "normal"),
      whitelistEntities: resolvedState.characters.map((c) => c.name),
    });
    const consistencyReport = checkChapterConsistency({
      chapterNumber: payload.chapterNumber,
      body: nextBody,
      characters: resolvedState.characters,
      worldLedger: resolvedState.worldLedger,
      ledgerAfterResources: resolvedState.ledgerAfterResources,
      canonicalFacts: resolvedState.canonicalFacts,
      foreshadowing: resolvedState.foreshadowing,
      stateAsOfChapter: resolvedState.stateAsOfChapter,
      chapterVolumeNumber: resolvedState.chapterVolumeNumber,
      usedHistoricalSnapshot: resolvedState.usedHistoricalSnapshot,
    });

    const updatedProposal: ChatProposal = {
      ...proposal,
      status: "applied",
      appliedAt: now,
      checkpointId,
      acceptedHunkIds: acceptedHunkIds ?? payload.hunks.map((h) => h.id),
    };
    return {
      proposal: updatedProposal,
      checkpoint,
      updatedChapter: {
        chapterNumber: payload.chapterNumber,
        title: nextTitle,
        body: nextBody,
        lintReport,
        consistencyReport,
      },
    };
  }

  if (payload.target === "multi_chapter") {
    const acceptedSet =
      acceptedHunkIds && acceptedHunkIds.length > 0 ? new Set(acceptedHunkIds) : null;
    const summaries = await repo.readChapterSummaries();
    let summariesDirty = false;
    let nextSummaries = [...summaries];
    const snapshots: Array<{
      chapterNumber: number;
      beforeTitle: string;
      beforeContent: string;
    }> = [];
    const appliedHunkIds: string[] = [];
    const updatedChapters: Array<{ chapterNumber: number; title: string; body: string }> = [];

    for (const chEdit of payload.chapters) {
      const selectedHunks = acceptedSet
        ? chEdit.hunks.filter((h) => acceptedSet.has(h.id))
        : chEdit.hunks;
      if (selectedHunks.length === 0) continue;

      const currentBody = (await repo.readChapterText(chEdit.chapterNumber)) ?? chEdit.beforeBody;
      const existingSum = nextSummaries.find((s) => s.chapterNumber === chEdit.chapterNumber);
      const currentTitle = existingSum?.title ?? chEdit.beforeTitle;
      snapshots.push({
        chapterNumber: chEdit.chapterNumber,
        beforeTitle: currentTitle,
        beforeContent: currentBody,
      });

      const nextBody = applyChapterHunks(currentBody, selectedHunks);
      const nextTitle = chEdit.afterTitle || currentTitle;
      appliedHunkIds.push(...selectedHunks.map((h) => h.id));

      await repo.writeChapterText(chEdit.chapterNumber, nextTitle, nextBody);
      if (existingSum) {
        summariesDirty = true;
        nextSummaries = nextSummaries.map((s) =>
          s.chapterNumber === chEdit.chapterNumber
            ? { ...s, title: nextTitle, wordCount: countChineseWords(nextBody) }
            : s,
        );
      }
      await repo.upsertChapterSearchIndex(
        chEdit.chapterNumber,
        nextTitle,
        existingSum?.summary ?? "",
        nextBody,
      );
      await repo.writeChapterDiff({
        chapterNumber: chEdit.chapterNumber,
        beforeBody: currentBody,
        afterBody: nextBody,
        source: "ai_chat",
        note: `[跨章联动] ${proposal.summary}`,
        recordedAt: now,
      });
      updatedChapters.push({
        chapterNumber: chEdit.chapterNumber,
        title: nextTitle,
        body: nextBody,
      });
    }

    if (snapshots.length === 0) {
      throw new Error("请至少勾选一处跨章修改块再应用。");
    }

    if (summariesDirty) {
      await repo.writeChapterSummaries(nextSummaries);
    }

    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: "multi_chapter",
      beforeContent: JSON.stringify(
        snapshots.map((s) => ({ chapterNumber: s.chapterNumber, title: s.beforeTitle })),
      ),
      multiChapterSnapshots: snapshots,
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);

    return {
      proposal: {
        ...proposal,
        status: "applied",
        appliedAt: now,
        checkpointId,
        acceptedHunkIds: appliedHunkIds,
      },
      checkpoint,
      updatedChapters,
    };
  }

  if (payload.target === "world_bible" || payload.target === "style_guide") {
    const currentText =
      payload.target === "world_bible"
        ? await repo.readWorldBible().catch(() => "")
        : await repo.readStyleGuide().catch(() => "");
    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: payload.target,
      beforeContent: currentText,
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);
    if (payload.target === "world_bible") {
      await repo.writeWorldBible(payload.afterText);
    } else {
      await repo.writeStyleGuide(payload.afterText);
    }
    return {
      proposal: { ...proposal, status: "applied", appliedAt: now, checkpointId },
      checkpoint,
    };
  }

  if (payload.target === "chapter_beats") {
    const existing = await repo.readChapterBeats(payload.chapterNumber);
    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: "chapter_beats",
      chapterNumber: payload.chapterNumber,
      beforeContent: existing ? JSON.stringify(existing, null, 2) : "",
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);
    const nextBeats = ChapterBeatsSchema.parse(JSON.parse(payload.afterJson) as ChapterBeats);
    await repo.writeChapterBeats(nextBeats);
    return {
      proposal: { ...proposal, status: "applied", appliedAt: now, checkpointId },
      checkpoint,
    };
  }

  // target === "memory"
  const parsedAfter = JSON.parse(payload.afterJson) as unknown;
  const targetEntityId =
    payload.entityId ||
    (typeof parsedAfter === "object" &&
    parsedAfter !== null &&
    !Array.isArray(parsedAfter) &&
    typeof (parsedAfter as Record<string, unknown>).id === "string"
      ? String((parsedAfter as Record<string, unknown>).id)
      : undefined);

  if (payload.entityType === "character") {
    const liveList = await repo.readCharacters();
    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: "memory",
      entityType: payload.entityType,
      beforeContent: JSON.stringify(liveList, null, 2),
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);

    if (Array.isArray(parsedAfter)) {
      await repo.writeCharacters(parsedAfter.map((x) => CharacterStateSchema.parse(x)));
    } else if (payload.operation === "delete") {
      const nextList = liveList.filter(
        (c) =>
          !(
            (targetEntityId && c.id === targetEntityId) ||
            (!targetEntityId && c.name === payload.entityLabel)
          ),
      );
      await repo.writeCharacters(nextList);
    } else {
      const entity = CharacterStateSchema.parse(parsedAfter);
      const idx = liveList.findIndex(
        (c) => c.id === entity.id || (targetEntityId && c.id === targetEntityId) || c.name === entity.name,
      );
      const nextList = [...liveList];
      if (idx >= 0) nextList[idx] = entity;
      else nextList.push(entity);
      await repo.writeCharacters(nextList);
    }
    return {
      proposal: { ...proposal, status: "applied", appliedAt: now, checkpointId },
      checkpoint,
    };
  }

  if (payload.entityType === "foreshadowing") {
    const liveList = await repo.readForeshadowing();
    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: "memory",
      entityType: payload.entityType,
      beforeContent: JSON.stringify(liveList, null, 2),
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);

    if (Array.isArray(parsedAfter)) {
      await repo.writeForeshadowing(parsedAfter.map((x) => ForeshadowingItemSchema.parse(x)));
    } else if (payload.operation === "delete") {
      const nextList = targetEntityId ? liveList.filter((f) => f.id !== targetEntityId) : liveList;
      await repo.writeForeshadowing(nextList);
    } else {
      const entity = ForeshadowingItemSchema.parse(parsedAfter);
      const idx = liveList.findIndex(
        (f) => f.id === entity.id || (targetEntityId && f.id === targetEntityId),
      );
      const nextList = [...liveList];
      if (idx >= 0) nextList[idx] = entity;
      else nextList.push(entity);
      await repo.writeForeshadowing(nextList);
    }
    return {
      proposal: { ...proposal, status: "applied", appliedAt: now, checkpointId },
      checkpoint,
    };
  }

  if (payload.entityType === "canonical_fact") {
    const liveList = await repo.readCanonicalFacts();
    const checkpoint: ChatCheckpoint = {
      id: checkpointId,
      sessionId,
      proposalId: proposal.id,
      summary: proposal.summary,
      target: "memory",
      entityType: payload.entityType,
      beforeContent: JSON.stringify(liveList, null, 2),
      createdAt: now,
    };
    await repo.saveChatCheckpoint(checkpoint);

    if (Array.isArray(parsedAfter)) {
      await repo.writeCanonicalFacts(parsedAfter.map((x) => CanonicalFactSchema.parse(x)));
    } else if (payload.operation === "delete") {
      const nextList = targetEntityId ? liveList.filter((f) => f.id !== targetEntityId) : liveList;
      await repo.writeCanonicalFacts(nextList);
    } else {
      const entity = CanonicalFactSchema.parse(parsedAfter);
      const idx = liveList.findIndex(
        (f) => f.id === entity.id || (targetEntityId && f.id === targetEntityId),
      );
      const nextList = [...liveList];
      if (idx >= 0) nextList[idx] = entity;
      else nextList.push(entity);
      await repo.writeCanonicalFacts(nextList);
    }
    return {
      proposal: { ...proposal, status: "applied", appliedAt: now, checkpointId },
      checkpoint,
    };
  }

  const liveNotes = await repo.readDirectorNotes();
  const checkpoint: ChatCheckpoint = {
    id: checkpointId,
    sessionId,
    proposalId: proposal.id,
    summary: proposal.summary,
    target: "memory",
    entityType: payload.entityType,
    beforeContent: JSON.stringify(liveNotes, null, 2),
    createdAt: now,
  };
  await repo.saveChatCheckpoint(checkpoint);

  if (Array.isArray(parsedAfter)) {
    await repo.writeDirectorNotes(parsedAfter.map((x) => DirectorNoteSchema.parse(x)));
  } else if (payload.operation === "delete") {
    const nextNotes = targetEntityId ? liveNotes.filter((n) => n.id !== targetEntityId) : liveNotes;
    await repo.writeDirectorNotes(nextNotes);
  } else {
    const entity = DirectorNoteSchema.parse(parsedAfter);
    const idx = liveNotes.findIndex(
      (n) => n.id === entity.id || (targetEntityId && n.id === targetEntityId),
    );
    const nextNotes = [...liveNotes];
    if (idx >= 0) nextNotes[idx] = entity;
    else nextNotes.push(entity);
    await repo.writeDirectorNotes(nextNotes);
  }

  return {
    proposal: { ...proposal, status: "applied", appliedAt: now, checkpointId },
    checkpoint,
  };
}

export async function restoreChatCheckpoint(
  repo: NovelRepository,
  checkpoint: ChatCheckpoint,
): Promise<ChatCheckpoint> {
  const now = new Date().toISOString();
  if (checkpoint.target === "chapter" && checkpoint.chapterNumber) {
    const title = checkpoint.beforeTitle ?? `第${checkpoint.chapterNumber}章`;
    await repo.writeChapterText(checkpoint.chapterNumber, title, checkpoint.beforeContent);
    const summaries = await repo.readChapterSummaries();
    const existingSum = summaries.find((s) => s.chapterNumber === checkpoint.chapterNumber);
    if (existingSum) {
      const nextWordCount = countChineseWords(checkpoint.beforeContent);
      if (existingSum.title !== title || existingSum.wordCount !== nextWordCount) {
        await repo.writeChapterSummaries(
          summaries.map((s) =>
            s.chapterNumber === checkpoint.chapterNumber
              ? { ...s, title, wordCount: nextWordCount }
              : s,
          ),
        );
      }
    }
    await repo.upsertChapterSearchIndex(
      checkpoint.chapterNumber,
      title,
      existingSum?.summary ?? "",
      checkpoint.beforeContent,
    );
  } else if (checkpoint.target === "multi_chapter" && checkpoint.multiChapterSnapshots?.length) {
    const summaries = await repo.readChapterSummaries();
    let nextSummaries = [...summaries];
    let summariesDirty = false;
    for (const snap of checkpoint.multiChapterSnapshots) {
      await repo.writeChapterText(snap.chapterNumber, snap.beforeTitle, snap.beforeContent);
      const existingSum = nextSummaries.find((s) => s.chapterNumber === snap.chapterNumber);
      if (existingSum) {
        summariesDirty = true;
        nextSummaries = nextSummaries.map((s) =>
          s.chapterNumber === snap.chapterNumber
            ? {
                ...s,
                title: snap.beforeTitle,
                wordCount: countChineseWords(snap.beforeContent),
              }
            : s,
        );
      }
      await repo.upsertChapterSearchIndex(
        snap.chapterNumber,
        snap.beforeTitle,
        existingSum?.summary ?? "",
        snap.beforeContent,
      );
    }
    if (summariesDirty) {
      await repo.writeChapterSummaries(nextSummaries);
    }
  } else if (checkpoint.target === "world_bible") {
    await repo.writeWorldBible(checkpoint.beforeContent);
  } else if (checkpoint.target === "style_guide") {
    await repo.writeStyleGuide(checkpoint.beforeContent);
  } else if (checkpoint.target === "chapter_beats" && checkpoint.chapterNumber) {
    if (checkpoint.beforeContent.trim()) {
      await repo.writeChapterBeats(
        ChapterBeatsSchema.parse(JSON.parse(checkpoint.beforeContent)),
      );
    }
  } else if (checkpoint.target === "memory" && checkpoint.entityType) {
    const arr = JSON.parse(checkpoint.beforeContent) as unknown[];
    if (checkpoint.entityType === "character") {
      await repo.writeCharacters(arr.map((x) => CharacterStateSchema.parse(x)));
    } else if (checkpoint.entityType === "foreshadowing") {
      await repo.writeForeshadowing(arr.map((x) => ForeshadowingItemSchema.parse(x)));
    } else if (checkpoint.entityType === "canonical_fact") {
      await repo.writeCanonicalFacts(arr.map((x) => CanonicalFactSchema.parse(x)));
    } else {
      await repo.writeDirectorNotes(arr.map((x) => DirectorNoteSchema.parse(x)));
    }
  }

  const updated: ChatCheckpoint = {
    ...checkpoint,
    restoredAt: now,
  };
  await repo.saveChatCheckpoint(updated);
  return updated;
}
