import type {
  CanonicalFact,
  ChapterEditHunk,
  CharacterState,
  ChatProposal,
  DirectorNote,
  ForeshadowingItem,
  MultiChapterEditEntry,
} from "../../schemas/index.js";
import {
  CanonicalFactSchema,
  ChapterBeatsSchema,
  CharacterStateSchema,
  DirectorNoteSchema,
  ForeshadowingItemSchema,
} from "../../schemas/index.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { splitParagraphs } from "../../quality/text-utils.js";
import { makeChatToolId, type ExecuteChatToolResult } from "./read-handlers.js";

function normalizeParagraphSequence(paras: readonly string[]): string {
  return paras
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n\n");
}

function locateMatchingParagraphRange(
  paragraphs: readonly string[],
  expectedParas: readonly string[],
  hintStart: number,
): { start: number; end: number } | null {
  if (expectedParas.length === 0 || paragraphs.length < expectedParas.length) {
    return null;
  }
  const expectedNorm = normalizeParagraphSequence(expectedParas);
  if (!expectedNorm) return null;

  const spanLen = expectedParas.length;
  // Fast path: check exact hinted position first
  if (hintStart >= 0 && hintStart + spanLen <= paragraphs.length) {
    const sliceNorm = normalizeParagraphSequence(
      paragraphs.slice(hintStart, hintStart + spanLen),
    );
    if (sliceNorm === expectedNorm) {
      return { start: hintStart, end: hintStart + spanLen - 1 };
    }
  }

  // Fallback: relocate to nearest matching contiguous paragraph sequence (handles prior hunk insertions/deletions)
  let bestMatch: { start: number; end: number; distance: number } | null = null;
  for (let i = 0; i <= paragraphs.length - spanLen; i++) {
    const sliceNorm = normalizeParagraphSequence(paragraphs.slice(i, i + spanLen));
    if (sliceNorm === expectedNorm) {
      const distance = Math.abs(i - hintStart);
      if (!bestMatch || distance < bestMatch.distance) {
        bestMatch = { start: i, end: i + spanLen - 1, distance };
      }
    }
  }
  return bestMatch ? { start: bestMatch.start, end: bestMatch.end } : null;
}

export function applyChapterHunks(
  beforeBody: string,
  hunks: ChapterEditHunk[],
  acceptedHunkIds?: string[],
): string {
  const acceptedSet = acceptedHunkIds ? new Set(acceptedHunkIds) : null;
  const activeHunks = hunks.filter((h) => !acceptedSet || acceptedSet.has(h.id));
  if (activeHunks.length === 0) return beforeBody;

  const paragraphs = splitParagraphs(beforeBody);

  // Resolve and validate actual target positions against `beforeText` before splicing
  const resolved = activeHunks.map((hunk) => {
    const expectedParas = splitParagraphs(hunk.beforeText);
    if (hunk.mode === "insert_after") {
      if (paragraphs.length === 0) {
        return { hunk, start: 0, end: -1 };
      }
      if (expectedParas.length > 0) {
        const matched = locateMatchingParagraphRange(paragraphs, expectedParas, hunk.paragraphStart);
        if (matched) {
          return { hunk, start: matched.start, end: matched.end };
        }
      }
      const clampedEnd = Math.min(paragraphs.length - 1, Math.max(-1, hunk.paragraphEnd));
      return { hunk, start: Math.max(0, clampedEnd), end: clampedEnd };
    }

    if (paragraphs.length === 0) {
      if (expectedParas.length > 0) {
        throw new Error(
          `第 ${hunk.paragraphStart + 1} 段原文已发生变更（当前正文为空），请基于最新正文重新生成修改提案。`,
        );
      }
      return { hunk, start: 0, end: -1 };
    }

    if (expectedParas.length > 0) {
      const matched = locateMatchingParagraphRange(paragraphs, expectedParas, hunk.paragraphStart);
      if (!matched) {
        throw new Error(
          `第 ${hunk.paragraphStart + 1} 段原文已发生变更，与该提案基线冲突，请基于最新正文重新生成修改提案。`,
        );
      }
      return { hunk, start: matched.start, end: matched.end };
    }

    const start = Math.max(0, Math.min(hunk.paragraphStart, paragraphs.length - 1));
    const end = Math.max(start, Math.min(hunk.paragraphEnd, paragraphs.length - 1));
    return { hunk, start, end };
  });

  // Sort descending by resolved start index so earlier splices don't shift indices of remaining hunks
  const sorted = [...resolved].sort((a, b) => {
    if (b.start !== a.start) return b.start - a.start;
    return b.end - a.end;
  });

  for (const { hunk, start, end } of sorted) {
    const newParas = splitParagraphs(hunk.afterText);
    if (hunk.mode === "insert_after") {
      if (paragraphs.length === 0) {
        paragraphs.push(...newParas);
      } else {
        const insertAt = Math.min(paragraphs.length, Math.max(0, end + 1));
        paragraphs.splice(insertAt, 0, ...newParas);
      }
      continue;
    }

    if (paragraphs.length === 0) {
      if (hunk.mode === "replace" && newParas.length > 0) {
        paragraphs.push(...newParas);
      }
      continue;
    }

    const deleteCount = Math.max(1, end - start + 1);
    if (hunk.mode === "delete") {
      paragraphs.splice(start, deleteCount);
    } else {
      paragraphs.splice(start, deleteCount, ...newParas);
    }
  }

  return paragraphs.join("\n\n");
}

async function buildMemoryUpdateProposal(
  repo: NovelRepository,
  args: Record<string, unknown>,
): Promise<ExecuteChatToolResult> {
  const entityType = args.entityType as
    | "character"
    | "foreshadowing"
    | "canonical_fact"
    | "director_note";
  const operation = args.operation === "delete" ? "delete" : "upsert";
  const data = (args.data && typeof args.data === "object"
    ? args.data
    : {}) as Record<string, unknown>;
  const summaryText = String(args.summary ?? "").trim() || `更新设定档案 (${entityType})`;

  if (entityType === "character") {
    const list = await repo.readCharacters();
    const targetId = String(data.id ?? "").trim();
    const targetName = String(data.name ?? "").trim();
    const idx = list.findIndex(
      (c) => (targetId && c.id === targetId) || (targetName && c.name === targetName),
    );
    const existingItem = idx >= 0 ? list[idx]! : null;
    const beforeJson = existingItem ? JSON.stringify(existingItem, null, 2) : "";
    let resolvedId = existingItem?.id ?? targetId;
    let afterJson = "";
    let label = targetName || targetId || "角色";
    if (operation === "delete") {
      if (!existingItem) {
        return { ok: false, resultText: `未找到待删除角色「${label}」。`, resultSummary: "未找到角色" };
      }
      label = existingItem.name;
      resolvedId = existingItem.id;
      afterJson = JSON.stringify({ deleted: true, id: resolvedId, name: label }, null, 2);
    } else {
      const base: Partial<CharacterState> =
        existingItem ?? {
          id: targetId || makeChatToolId("char"),
          name: targetName || "未命名角色",
          role: "supporting",
          status: "alive",
          location: "未知",
          personalityCore: "待补充性格特征",
          speechStyle: "自然平实",
          voiceSamples: ["先看看情况再说。"],
          currentGoal: "推进当前行动",
          lastAppearedChapter: 1,
        };
      const parsed = CharacterStateSchema.safeParse({ ...base, ...data });
      if (!parsed.success) {
        return {
          ok: false,
          resultText: `角色字段校验失败：${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；")}`,
          resultSummary: "角色校验失败",
        };
      }
      label = parsed.data.name;
      resolvedId = parsed.data.id;
      afterJson = JSON.stringify(parsed.data, null, 2);
    }
    const proposal: ChatProposal = {
      id: makeChatToolId("prop"),
      status: "pending",
      summary: summaryText,
      payload: {
        target: "memory",
        entityType: "character",
        operation,
        entityLabel: label,
        entityId: resolvedId,
        beforeJson,
        afterJson,
      },
      createdAt: new Date().toISOString(),
    };
    return {
      ok: true,
      resultText: `已生成角色「${label}」变更提案（ID: ${proposal.id}），等待作家审批。`,
      resultSummary: `提议${operation === "delete" ? "删除" : "更新"}角色「${label}」`,
      proposal,
    };
  }

  if (entityType === "foreshadowing") {
    const list = await repo.readForeshadowing();
    const targetId = String(data.id ?? "").trim();
    const idx = targetId ? list.findIndex((f) => f.id === targetId) : -1;
    const existingItem = idx >= 0 ? list[idx]! : null;
    const beforeJson = existingItem ? JSON.stringify(existingItem, null, 2) : "";
    let resolvedId = existingItem?.id ?? targetId;
    let afterJson = "";
    let label = String(data.summary ?? data.clue ?? targetId ?? "伏笔").slice(0, 24);
    if (operation === "delete") {
      if (!existingItem) return { ok: false, resultText: "未找到待删除伏笔。", resultSummary: "未找到伏笔" };
      label = existingItem.summary.slice(0, 24);
      resolvedId = existingItem.id;
      afterJson = JSON.stringify({ deleted: true, id: resolvedId, summary: label }, null, 2);
    } else {
      const fallbackSummary = String(data.summary ?? data.clue ?? "新增伏笔").trim() || "新增伏笔";
      const base: Partial<ForeshadowingItem> =
        existingItem ?? {
          id: targetId || makeChatToolId("fs"),
          plantedChapter: Number(data.plantedChapter ?? data.introducedChapter) || 1,
          summary: fallbackSummary,
          clues:
            Array.isArray(data.clues) && data.clues.length > 0
              ? data.clues.map(String)
              : data.clue
                ? [String(data.clue)]
                : [fallbackSummary],
          status: "open",
        };
      const parsed = ForeshadowingItemSchema.safeParse({ ...base, ...data });
      if (!parsed.success) {
        return {
          ok: false,
          resultText: `伏笔字段校验失败：${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；")}`,
          resultSummary: "伏笔校验失败",
        };
      }
      label = parsed.data.summary.slice(0, 24);
      resolvedId = parsed.data.id;
      afterJson = JSON.stringify(parsed.data, null, 2);
    }
    const proposal: ChatProposal = {
      id: makeChatToolId("prop"),
      status: "pending",
      summary: summaryText,
      payload: {
        target: "memory",
        entityType: "foreshadowing",
        operation,
        entityLabel: label,
        entityId: resolvedId,
        beforeJson,
        afterJson,
      },
      createdAt: new Date().toISOString(),
    };
    return {
      ok: true,
      resultText: `已生成伏笔「${label}」变更提案（ID: ${proposal.id}），等待作家审批。`,
      resultSummary: `提议更新伏笔「${label}」`,
      proposal,
    };
  }

  if (entityType === "canonical_fact") {
    const list = await repo.readCanonicalFacts();
    const targetId = String(data.id ?? "").trim();
    const idx = targetId ? list.findIndex((f) => f.id === targetId) : -1;
    const existingItem = idx >= 0 ? list[idx]! : null;
    const beforeJson = existingItem ? JSON.stringify(existingItem, null, 2) : "";
    let resolvedId = existingItem?.id ?? targetId;
    let afterJson = "";
    let label = String(data.fact ?? targetId ?? "硬事实").slice(0, 24);
    if (operation === "delete") {
      if (!existingItem) return { ok: false, resultText: "未找到待删除硬事实。", resultSummary: "未找到硬事实" };
      label = existingItem.fact.slice(0, 24);
      resolvedId = existingItem.id;
      afterJson = JSON.stringify({ deleted: true, id: resolvedId, fact: label }, null, 2);
    } else {
      const base: Partial<CanonicalFact> =
        existingItem ?? {
          id: targetId || makeChatToolId("fact"),
          category: "rule",
          sourceChapter: Number(data.sourceChapter) || 1,
          status: "active",
          entities: [],
          pinned: false,
        };
      const parsed = CanonicalFactSchema.safeParse({ ...base, ...data });
      if (!parsed.success) {
        return {
          ok: false,
          resultText: `硬事实字段校验失败：${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；")}`,
          resultSummary: "硬事实校验失败",
        };
      }
      label = parsed.data.fact.slice(0, 24);
      resolvedId = parsed.data.id;
      afterJson = JSON.stringify(parsed.data, null, 2);
    }
    const proposal: ChatProposal = {
      id: makeChatToolId("prop"),
      status: "pending",
      summary: summaryText,
      payload: {
        target: "memory",
        entityType: "canonical_fact",
        operation,
        entityLabel: label,
        entityId: resolvedId,
        beforeJson,
        afterJson,
      },
      createdAt: new Date().toISOString(),
    };
    return {
      ok: true,
      resultText: `已生成硬事实「${label}」变更提案（ID: ${proposal.id}），等待作家审批。`,
      resultSummary: `提议更新硬事实「${label}」`,
      proposal,
    };
  }

  // director_note
  const notes = await repo.readDirectorNotes();
  const targetId = String(data.id ?? "").trim();
  const idx = targetId ? notes.findIndex((n) => n.id === targetId) : -1;
  const existingNote = idx >= 0 ? notes[idx]! : null;
  const beforeJson = existingNote ? JSON.stringify(existingNote, null, 2) : "";
  let resolvedId = existingNote?.id ?? targetId;
  let afterJson = "";
  let label = String(data.content ?? data.instruction ?? targetId ?? "导演指令").slice(0, 24);
  if (operation === "delete") {
    if (!existingNote) return { ok: false, resultText: "未找到待删除导演指令。", resultSummary: "未找到导演指令" };
    label = existingNote.content.slice(0, 24);
    resolvedId = existingNote.id;
    afterJson = JSON.stringify({ deleted: true, id: resolvedId, content: label }, null, 2);
  } else {
    const base: Partial<DirectorNote> =
      existingNote ?? {
        id: targetId || makeChatToolId("dir"),
        scope: "global",
        content: String(data.content ?? data.instruction ?? ""),
        status: "active",
        createdAt: new Date().toISOString(),
      };
    const parsed = DirectorNoteSchema.safeParse({ ...base, ...data });
    if (!parsed.success) {
      return {
        ok: false,
        resultText: `导演指令校验失败：${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；")}`,
        resultSummary: "导演指令校验失败",
      };
    }
    label = parsed.data.content.slice(0, 24);
    resolvedId = parsed.data.id;
    afterJson = JSON.stringify(parsed.data, null, 2);
  }
  const proposal: ChatProposal = {
    id: makeChatToolId("prop"),
    status: "pending",
    summary: summaryText,
    payload: {
      target: "memory",
      entityType: "director_note",
      operation,
      entityLabel: label,
      entityId: resolvedId,
      beforeJson,
      afterJson,
    },
    createdAt: new Date().toISOString(),
  };
  return {
    ok: true,
    resultText: `已生成导演指令「${label}」变更提案（ID: ${proposal.id}），等待作家审批。`,
    resultSummary: `提议更新导演指令「${label}」`,
    proposal,
  };
}

export async function executeProposalChatTool(
  repo: NovelRepository,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ExecuteChatToolResult | null> {
  switch (toolName) {
    case "propose_chapter_edit": {
      const chNum = Number(args.chapterNumber);
      if (!Number.isInteger(chNum) || chNum <= 0) {
        return { ok: false, resultText: "chapterNumber 必须为正整数。", resultSummary: "章号无效" };
      }
      const summaryText = String(args.summary ?? "").trim() || `修改第 ${chNum} 章正文`;
      const rawHunks = Array.isArray(args.hunks) ? args.hunks : [];
      if (rawHunks.length === 0) {
        return { ok: false, resultText: "hunks 不能为空。", resultSummary: "缺少修改块" };
      }
      const [beforeBody, summaries] = await Promise.all([
        repo.readChapterText(chNum),
        repo.readChapterSummaries(),
      ]);
      if (beforeBody === null) {
        return { ok: false, resultText: `第 ${chNum} 章不存在。`, resultSummary: `第 ${chNum} 章不存在` };
      }
      const existingSum = summaries.find((s) => s.chapterNumber === chNum);
      const beforeTitle = existingSum?.title ?? `第${chNum}章`;
      const afterTitle = String(args.newTitle ?? "").trim() || beforeTitle;
      const beforeParagraphs = splitParagraphs(beforeBody);

      const normalizedHunks: ChapterEditHunk[] = [];
      for (let i = 0; i < rawHunks.length; i++) {
        const h = rawHunks[i] as Record<string, unknown>;
        const hunkMode =
          h.mode === "insert_after" || h.mode === "delete" ? h.mode : "replace";
        const pStart = Math.max(0, Number(h.paragraphStart) || 0);
        const pEnd = Math.max(pStart, Number(h.paragraphEnd ?? pStart) || pStart);
        const clampedStart =
          beforeParagraphs.length > 0 ? Math.min(pStart, beforeParagraphs.length - 1) : 0;
        const clampedEnd =
          beforeParagraphs.length > 0 ? Math.min(pEnd, beforeParagraphs.length - 1) : 0;
        const beforeSlice =
          hunkMode === "insert_after"
            ? ""
            : beforeParagraphs.slice(clampedStart, clampedEnd + 1).join("\n\n");
        const afterText = String(h.afterText ?? "").trim();
        normalizedHunks.push({
          id: `hunk_${i + 1}`,
          mode: hunkMode,
          paragraphStart: clampedStart,
          paragraphEnd: clampedEnd,
          beforeText: beforeSlice,
          afterText: hunkMode === "delete" ? "" : afterText,
          reason: h.reason ? String(h.reason).trim() : undefined,
        });
      }

      const afterBody = applyChapterHunks(beforeBody, normalizedHunks);
      const proposal: ChatProposal = {
        id: makeChatToolId("prop"),
        status: "pending",
        summary: summaryText,
        payload: {
          target: "chapter",
          chapterNumber: chNum,
          beforeTitle,
          afterTitle,
          beforeBody,
          afterBody,
          hunks: normalizedHunks,
        },
        createdAt: new Date().toISOString(),
      };
      return {
        ok: true,
        resultText: `已生成第 ${chNum} 章正文修改提案（ID: ${proposal.id}，共 ${normalizedHunks.length} 处修改块），等待作家审阅 Diff 并点击应用。`,
        resultSummary: `提议修改第 ${chNum} 章（${normalizedHunks.length} 处）`,
        proposal,
      };
    }

    case "propose_multi_chapter_edit": {
      const summaryText = String(args.summary ?? "").trim() || "跨章联动修改正文";
      const rawEdits = Array.isArray(args.edits) ? args.edits : [];
      if (rawEdits.length === 0) {
        return { ok: false, resultText: "edits 不能为空。", resultSummary: "缺少章节修改列表" };
      }
      if (rawEdits.length > 12) {
        return {
          ok: false,
          resultText: "单次跨章提案最多支持 12 章，请分批提交。",
          resultSummary: "超过单批上限 (12 章)",
        };
      }
      const summaries = await repo.readChapterSummaries();
      const entries: MultiChapterEditEntry[] = [];
      const seenChapters = new Set<number>();

      for (const rawEdit of rawEdits) {
        const item = (rawEdit && typeof rawEdit === "object"
          ? rawEdit
          : {}) as Record<string, unknown>;
        const chNum = Number(item.chapterNumber);
        if (!Number.isInteger(chNum) || chNum <= 0) {
          return { ok: false, resultText: `存在无效章号: ${String(item.chapterNumber)}`, resultSummary: "章号无效" };
        }
        if (seenChapters.has(chNum)) {
          return { ok: false, resultText: `第 ${chNum} 章在 edits 中重复出现，请合并为同一项。`, resultSummary: "重复章号" };
        }
        seenChapters.add(chNum);
        const rawHunks = Array.isArray(item.hunks) ? item.hunks : [];
        if (rawHunks.length === 0) {
          return { ok: false, resultText: `第 ${chNum} 章的 hunks 不能为空。`, resultSummary: "缺少修改块" };
        }
        const beforeBody = await repo.readChapterText(chNum);
        if (beforeBody === null) {
          return { ok: false, resultText: `第 ${chNum} 章不存在。`, resultSummary: `第 ${chNum} 章不存在` };
        }
        const existingSum = summaries.find((s) => s.chapterNumber === chNum);
        const beforeTitle = existingSum?.title ?? `第${chNum}章`;
        const afterTitle = String(item.newTitle ?? "").trim() || beforeTitle;
        const beforeParagraphs = splitParagraphs(beforeBody);

        const normalizedHunks: ChapterEditHunk[] = [];
        for (let i = 0; i < rawHunks.length; i++) {
          const h = rawHunks[i] as Record<string, unknown>;
          const hunkMode =
            h.mode === "insert_after" || h.mode === "delete" ? h.mode : "replace";
          const pStart = Math.max(0, Number(h.paragraphStart) || 0);
          const pEnd = Math.max(pStart, Number(h.paragraphEnd ?? pStart) || pStart);
          const clampedStart =
            beforeParagraphs.length > 0 ? Math.min(pStart, beforeParagraphs.length - 1) : 0;
          const clampedEnd =
            beforeParagraphs.length > 0 ? Math.min(pEnd, beforeParagraphs.length - 1) : 0;
          const beforeSlice =
            hunkMode === "insert_after"
              ? ""
              : beforeParagraphs.slice(clampedStart, clampedEnd + 1).join("\n\n");
          const afterText = String(h.afterText ?? "").trim();
          normalizedHunks.push({
            id: `ch${chNum}_hunk_${i + 1}`,
            mode: hunkMode,
            paragraphStart: clampedStart,
            paragraphEnd: clampedEnd,
            beforeText: beforeSlice,
            afterText: hunkMode === "delete" ? "" : afterText,
            reason: h.reason ? String(h.reason).trim() : undefined,
          });
        }

        const afterBody = applyChapterHunks(beforeBody, normalizedHunks);
        entries.push({
          chapterNumber: chNum,
          beforeTitle,
          afterTitle,
          beforeBody,
          afterBody,
          hunks: normalizedHunks,
        });
      }

      entries.sort((a, b) => a.chapterNumber - b.chapterNumber);
      const totalHunks = entries.reduce((sum, e) => sum + e.hunks.length, 0);
      const proposal: ChatProposal = {
        id: makeChatToolId("prop"),
        status: "pending",
        summary: summaryText,
        payload: {
          target: "multi_chapter",
          chapters: entries,
        },
        createdAt: new Date().toISOString(),
      };
      const chNumsStr = entries.map((e) => `第${e.chapterNumber}章`).join("、");
      return {
        ok: true,
        resultText: `已生成跨章联动修改提案（ID: ${proposal.id}，涵盖 ${chNumsStr} 共 ${entries.length} 章 / ${totalHunks} 处修改块），等待作家审阅 Diff 并点击审批应用。`,
        resultSummary: `提议跨章修改 ${entries.length} 章（${totalHunks} 处）`,
        proposal,
      };
    }

    case "propose_bible_edit": {
      const fileKey = args.fileKey === "style_guide" ? "style_guide" : "world_bible";
      const summaryText =
        String(args.summary ?? "").trim() ||
        `修改${fileKey === "world_bible" ? "世界观" : "文风手册"}`;
      const afterText = String(args.afterText ?? "").trim();
      if (!afterText) {
        return { ok: false, resultText: "afterText 不能为空。", resultSummary: "内容为空" };
      }
      const beforeText =
        fileKey === "world_bible"
          ? await repo.readWorldBible().catch(() => "")
          : await repo.readStyleGuide().catch(() => "");
      const proposal: ChatProposal = {
        id: makeChatToolId("prop"),
        status: "pending",
        summary: summaryText,
        payload: {
          target: fileKey,
          beforeText,
          afterText,
        },
        createdAt: new Date().toISOString(),
      };
      return {
        ok: true,
        resultText: `已生成「${fileKey === "world_bible" ? "世界观" : "文风手册"}」修改提案（ID: ${proposal.id}），等待作家审阅确认。`,
        resultSummary: `提议修改${fileKey === "world_bible" ? "世界观" : "文风手册"}`,
        proposal,
      };
    }

    case "propose_beats_update": {
      const chNum = Number(args.chapterNumber);
      if (!Number.isInteger(chNum) || chNum <= 0) {
        return { ok: false, resultText: "chapterNumber 必须为正整数。", resultSummary: "章号无效" };
      }
      const patch = (args.patch && typeof args.patch === "object"
        ? args.patch
        : {}) as Record<string, unknown>;
      const existing = await repo.readChapterBeats(chNum);
      const mergedRaw = {
        ...(existing ?? {
          chapterNumber: chNum,
          volumeNumber: 1,
          title: `第${chNum}章`,
          chapterGoal: "推进主线冲突",
          mood: "buildup",
          povCharacter: "主角",
          featuredCharacters: [],
          beats: [],
        }),
        ...patch,
        chapterNumber: chNum,
      };
      const parsed = ChapterBeatsSchema.safeParse(mergedRaw);
      if (!parsed.success) {
        return {
          ok: false,
          resultText: `细纲字段校验失败：${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；")}`,
          resultSummary: "细纲校验失败",
        };
      }
      const proposal: ChatProposal = {
        id: makeChatToolId("prop"),
        status: "pending",
        summary: String(args.summary ?? "").trim() || `更新第 ${chNum} 章细纲`,
        payload: {
          target: "chapter_beats",
          chapterNumber: chNum,
          beforeJson: existing ? JSON.stringify(existing, null, 2) : "",
          afterJson: JSON.stringify(parsed.data, null, 2),
        },
        createdAt: new Date().toISOString(),
      };
      return {
        ok: true,
        resultText: `已生成第 ${chNum} 章 L3 细纲修改提案（ID: ${proposal.id}），等待作家审阅确认。`,
        resultSummary: `提议更新第 ${chNum} 章细纲`,
        proposal,
      };
    }

    case "propose_memory_update":
      return buildMemoryUpdateProposal(repo, args);

    default:
      return null;
  }
}
