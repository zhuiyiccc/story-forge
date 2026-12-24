import crypto from "node:crypto";
import type { ChatProposal } from "../../schemas/index.js";
import type { NovelRepository } from "../../storage/novel-repository.js";
import { buildWriterBriefingMarkdown } from "../../core/context-composer.js";
import {
  checkChapterConsistency,
  resolveConsistencyStateForChapter,
} from "../../quality/consistency-checker.js";
import { lintChapter } from "../../quality/style-linter.js";
import { countChineseWords, splitParagraphs } from "../../quality/text-utils.js";

export interface ExecuteChatToolResult {
  ok: boolean;
  resultText: string;
  resultSummary: string;
  proposal?: ChatProposal;
}

export function makeChatToolId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

export async function executeReadOnlyChatTool(
  repo: NovelRepository,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ExecuteChatToolResult | null> {
  switch (toolName) {
    case "search_novel_history": {
      const rawKeywords = Array.isArray(args.keywords)
        ? args.keywords.map((k) => String(k).trim()).filter(Boolean)
        : [];
      if (rawKeywords.length === 0) {
        return { ok: false, resultText: "请提供至少一个检索关键词。", resultSummary: "缺少关键词" };
      }
      const limit = Math.min(15, Math.max(1, Number(args.limit) || 6));
      const hits = await repo.searchHistory(rawKeywords, Number.MAX_SAFE_INTEGER, limit);
      if (hits.length === 0) {
        return {
          ok: true,
          resultText: `未在已写正文中检索到包含「${rawKeywords.join("、")}」的片段。`,
          resultSummary: `检索「${rawKeywords.join("/")}」→ 0 条命中`,
        };
      }
      const lines = hits.map(
        (h) => `- 第 ${h.chapterNumber} 章《${h.title}》：${h.excerpt.replace(/\n+/g, " ")}`,
      );
      return {
        ok: true,
        resultText: `全书检索命中 ${hits.length} 条：\n${lines.join("\n")}`,
        resultSummary: `检索「${rawKeywords.join("/")}」→ 命中 ${hits.length} 章`,
      };
    }

    case "read_chapter": {
      const num = Number(args.chapterNumber);
      if (!Number.isInteger(num) || num <= 0) {
        return { ok: false, resultText: "chapterNumber 必须为正整数。", resultSummary: "章号无效" };
      }
      const [body, summaries] = await Promise.all([
        repo.readChapterText(num),
        repo.readChapterSummaries(),
      ]);
      if (body === null) {
        return {
          ok: false,
          resultText: `第 ${num} 章不存在。`,
          resultSummary: `第 ${num} 章不存在`,
        };
      }
      const summary = summaries.find((s) => s.chapterNumber === num);
      const paragraphs = splitParagraphs(body);
      const start = Math.max(
        0,
        Number.isInteger(Number(args.paragraphStart)) ? Number(args.paragraphStart) : 0,
      );
      const maxEnd = Math.min(paragraphs.length - 1, start + 79);
      const end =
        args.paragraphEnd !== undefined && Number.isInteger(Number(args.paragraphEnd))
          ? Math.min(paragraphs.length - 1, Math.max(start, Number(args.paragraphEnd)))
          : maxEnd;
      const numbered = paragraphs
        .slice(start, end + 1)
        .map((p, idx) => `[P${start + idx}] ${p}`)
        .join("\n\n");
      const header = `第 ${num} 章《${summary?.title ?? `第${num}章`}》（共 ${paragraphs.length} 段，${countChineseWords(body)} 字，展示 P${start}–P${end}）`;
      const sumLine = summary?.summary ? `\n章节摘要：${summary.summary}` : "";
      return {
        ok: true,
        resultText: `${header}${sumLine}\n\n${numbered}`,
        resultSummary: `读取第 ${num} 章（P${start}–P${end}/${paragraphs.length} 段）`,
      };
    }

    case "read_writer_briefing": {
      const [
        config,
        timeline,
        worldLedger,
        characters,
        foreshadowing,
        canonicalFacts,
        summaries,
        volumeSummaries,
      ] = await Promise.all([
        repo.readConfig(),
        repo.readTimeline(),
        repo.readWorldLedger(),
        repo.readCharacters(),
        repo.readForeshadowing(),
        repo.readCanonicalFacts(),
        repo.readChapterSummaries(),
        repo.readVolumeSummaries(),
      ]);
      const totalWords = summaries.reduce((acc, s) => acc + (s.wordCount ?? 0), 0);
      const md = buildWriterBriefingMarkdown({
        title: config.title,
        genre: config.genre,
        completedChapters: summaries.length,
        targetTotalChapters: config.targetTotalChapters,
        totalWords,
        timeline,
        worldLedger,
        characters,
        foreshadowing,
        canonicalFacts,
        chapterSummaries: summaries,
        volumeSummaries,
      });
      return {
        ok: true,
        resultText: md,
        resultSummary: `读取态势总览（${characters.length} 角色 / ${canonicalFacts.length} 硬事实）`,
      };
    }

    case "read_character_detail": {
      const characters = await repo.readCharacters();
      const query = String(args.query ?? "").trim();
      if (!query) {
        const list = characters.map(
          (c) =>
            `- ${c.name} (${c.id})｜${c.role}｜状态:${c.status}｜位置:${c.location}｜随身物:${(c.inventory ?? []).slice(0, 6).join("、") || "无"}`,
        );
        return {
          ok: true,
          resultText: `共 ${characters.length} 名角色：\n${list.join("\n")}`,
          resultSummary: `列出 ${characters.length} 名角色`,
        };
      }
      const qLower = query.toLowerCase();
      const matched = characters.filter(
        (c) =>
          c.id.toLowerCase() === qLower ||
          c.name.includes(query) ||
          (c.aliases ?? []).some((a) => a.includes(query)),
      );
      if (matched.length === 0) {
        return {
          ok: true,
          resultText: `未找到名为「${query}」的角色档案。`,
          resultSummary: `未找到角色「${query}」`,
        };
      }
      return {
        ok: true,
        resultText: JSON.stringify(matched.slice(0, 3), null, 2),
        resultSummary: `读取角色「${matched.map((m) => m.name).join("、")}」档案`,
      };
    }

    case "read_outline_and_beats": {
      const scope = String(args.scope ?? "book");
      if (scope === "book") {
        const outline = await repo.readBookOutline();
        return {
          ok: true,
          resultText: JSON.stringify(outline, null, 2),
          resultSummary: `读取总纲（${outline.volumes.length} 卷）`,
        };
      }
      if (scope === "volume") {
        const vol = Number(args.volumeNumber) || 1;
        const vo = await repo.readVolumeOutline(vol);
        if (!vo) {
          return {
            ok: false,
            resultText: `第 ${vol} 卷大纲尚未生成。`,
            resultSummary: `第 ${vol} 卷不存在`,
          };
        }
        return {
          ok: true,
          resultText: JSON.stringify(vo, null, 2),
          resultSummary: `读取第 ${vol} 卷卷纲`,
        };
      }
      const chNum = Number(args.chapterNumber);
      if (!Number.isInteger(chNum) || chNum <= 0) {
        return { ok: false, resultText: "chapterNumber 必须为正整数。", resultSummary: "章号无效" };
      }
      const beats = await repo.readChapterBeats(chNum);
      if (!beats) {
        return { ok: true, resultText: `第 ${chNum} 章尚无 L3 细纲。`, resultSummary: `第 ${chNum} 章无细纲` };
      }
      return {
        ok: true,
        resultText: JSON.stringify(beats, null, 2),
        resultSummary: `读取第 ${chNum} 章细纲（${beats.beats.length} 拍）`,
      };
    }

    case "run_chapter_diagnostics": {
      const chNum = Number(args.chapterNumber);
      if (!Number.isInteger(chNum) || chNum <= 0) {
        return { ok: false, resultText: "chapterNumber 必须为正整数。", resultSummary: "章号无效" };
      }
      const body = await repo.readChapterText(chNum);
      if (body === null) {
        return { ok: false, resultText: `第 ${chNum} 章不存在。`, resultSummary: `第 ${chNum} 章不存在` };
      }
      const [config, beats] = await Promise.all([
        repo.readConfig(),
        repo.readChapterBeats(chNum),
      ]);
      const resolvedState = await resolveConsistencyStateForChapter(
        repo,
        chNum,
        config.chaptersPerVolume,
      );
      const lint = lintChapter({
        body,
        styleConfig: config.style,
        beatCount: beats?.beats.length,
        beatWeights: beats?.beats.map((b) => b.weight ?? "normal"),
        whitelistEntities: resolvedState.characters.map((c) => c.name),
      });
      const consistency = checkChapterConsistency({
        chapterNumber: chNum,
        body,
        characters: resolvedState.characters,
        worldLedger: resolvedState.worldLedger,
        canonicalFacts: resolvedState.canonicalFacts,
        foreshadowing: resolvedState.foreshadowing,
        stateAsOfChapter: resolvedState.stateAsOfChapter,
        chapterVolumeNumber: resolvedState.chapterVolumeNumber,
        usedHistoricalSnapshot: resolvedState.usedHistoricalSnapshot,
      });
      return {
        ok: true,
        resultText: JSON.stringify(
          {
            chapterNumber: chNum,
            lint: { score: lint.score, verdict: lint.verdict, issues: lint.issues },
            consistency: {
              score: consistency.score,
              verdict: consistency.verdict,
              issues: consistency.issues,
            },
          },
          null,
          2,
        ),
        resultSummary: `第 ${chNum} 章体检：文风 ${lint.score} 分 / 一致性 ${consistency.issues.length} 项`,
      };
    }

    default:
      return null;
  }
}
