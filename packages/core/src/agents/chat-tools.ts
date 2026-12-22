import crypto from "node:crypto";
import type { LLMToolDefinition } from "../llm/gateway.js";
import type {
  CanonicalFact,
  ChapterBeats,
  ChapterEditHunk,
  CharacterState,
  ChatCheckpoint,
  ChatMode,
  ChatProposal,
  DirectorNote,
  ForeshadowingItem,
  StyleLintReport,
} from "../schemas/index.js";
import {
  CanonicalFactSchema,
  ChapterBeatsSchema,
  CharacterStateSchema,
  DirectorNoteSchema,
  ForeshadowingItemSchema,
} from "../schemas/index.js";
import type { NovelRepository } from "../storage/novel-repository.js";
import { buildWriterBriefingMarkdown } from "../core/context-composer.js";
import { checkChapterConsistency, type ConsistencyCheckReport } from "../quality/consistency-checker.js";
import { lintChapter } from "../quality/style-linter.js";
import { countChineseWords, splitParagraphs } from "../quality/text-utils.js";

const READ_ONLY_TOOLS: LLMToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_novel_history",
      description:
        "在全书已写章节正文中进行全文关键词检索（SQLite FTS5 + 二字中文词组混合召回），用于核实前文剧情、物品去向、角色对话或伏笔出处。",
      parameters: {
        type: "object",
        properties: {
          keywords: {
            type: "array",
            items: { type: "string" },
            description: "1-5 个中文或英文检索关键词（如人名、道具名、地名或事件词）",
          },
          limit: {
            type: "integer",
            description: "最多返回条数，默认 6，最大 15",
          },
        },
        required: ["keywords"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_chapter",
      description:
        "读取指定章节的正文（按段落编号展示，方便精准定位与局部修改）及其客观摘要。",
      parameters: {
        type: "object",
        properties: {
          chapterNumber: {
            type: "integer",
            description: "章节号（从 1 开始）",
          },
          paragraphStart: {
            type: "integer",
            description: "可选，起始段落索引（0-based，包含）",
          },
          paragraphEnd: {
            type: "integer",
            description: "可选，结束段落索引（0-based，包含）；不传则返回全章（最多 80 段）",
          },
        },
        required: ["chapterNumber"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_writer_briefing",
      description:
        "读取当前全书态势总览（时间线、势力格局、关键资源状态、全书物品归属、活跃人物、未回收伏笔与近期前情脉络）。",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_character_detail",
      description: "按角色名或 ID 查询角色的完整档案（核心事实、随身/归档物品、人际关系、认知边界、状态与位置）。",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "角色姓名、别名或 ID（留空则列出全部角色摘要）",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_outline_and_beats",
      description: "查询本书总纲、指定卷的卷纲，或指定章的 L3 细纲（Beats）。",
      parameters: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["book", "volume", "chapter"],
            description: "查询粒度：book(总纲) / volume(卷纲) / chapter(单章细纲)",
          },
          volumeNumber: {
            type: "integer",
            description: "scope=volume 时必填，卷号（从 1 开始）",
          },
          chapterNumber: {
            type: "integer",
            description: "scope=chapter 时必填，章号（从 1 开始）",
          },
        },
        required: ["scope"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_chapter_diagnostics",
      description:
        "对指定章节运行 0-Token 双向文风 Linter 与全书设定一致性体检（检测 AI 腔、复读、已故角色出场、物品错位、数值守恒冲突等），返回带段落号的问题清单。",
      parameters: {
        type: "object",
        properties: {
          chapterNumber: {
            type: "integer",
            description: "要体检的章节号",
          },
        },
        required: ["chapterNumber"],
      },
    },
  },
];

const PROPOSE_CHAPTER_EDIT_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_chapter_edit",
    description:
      "为指定章节提出结构化正文修改提案（绝不直接覆盖手稿，会在界面生成红绿 Diff 供作家审阅并一键 Apply）。修改前请先用 read_chapter 确认准确段落索引。",
    parameters: {
      type: "object",
      properties: {
        chapterNumber: { type: "integer", description: "目标章节号" },
        summary: { type: "string", description: "一句话说明本次修改意图" },
        newTitle: { type: "string", description: "可选，如需修改章节标题时填写" },
        hunks: {
          type: "array",
          description: "一个或多个按段落定位的修改块（0-based 段落索引）",
          items: {
            type: "object",
            properties: {
              mode: {
                type: "string",
                enum: ["replace", "insert_after", "delete"],
                description: "replace=替换 [paragraphStart..paragraphEnd] 段落；insert_after=在 paragraphEnd 后插入新段落；delete=删除该区间段落",
              },
              paragraphStart: { type: "integer", description: "0-based 起始段落索引" },
              paragraphEnd: { type: "integer", description: "0-based 结束段落索引（包含）" },
              afterText: {
                type: "string",
                description: "替换或插入的新正文（多段用换行分隔；mode=delete 时传空字符串）",
              },
              reason: { type: "string", description: "可选，说明该块修改理由" },
            },
            required: ["mode", "paragraphStart", "paragraphEnd", "afterText"],
          },
        },
      },
      required: ["chapterNumber", "summary", "hunks"],
    },
  },
};

const PROPOSE_BIBLE_EDIT_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_bible_edit",
    description:
      "提议修改世界观文档（world_bible）或文风规范手册（style_guide），生成 Diff 供作家审批。",
    parameters: {
      type: "object",
      properties: {
        fileKey: {
          type: "string",
          enum: ["world_bible", "style_guide"],
          description: "目标设定文档",
        },
        summary: { type: "string", description: "修改说明" },
        afterText: { type: "string", description: "修改后的完整 Markdown 内容" },
      },
      required: ["fileKey", "summary", "afterText"],
    },
  },
};

const PROPOSE_BEATS_UPDATE_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_beats_update",
    description: "提议更新指定章节的 L3 细纲（需提供完整合法的细纲字段或局部覆盖字段），生成审批提案。",
    parameters: {
      type: "object",
      properties: {
        chapterNumber: { type: "integer", description: "目标章节号" },
        summary: { type: "string", description: "细纲改动说明" },
        patch: {
          type: "object",
          description:
            "要更新的细纲字段（如 title, chapterGoal, openingBridge, coreConflict, protagonistGoal, midChapterTurn, payoffPoint, chapterHook, beats 等）",
        },
      },
      required: ["chapterNumber", "summary", "patch"],
    },
  },
};

const PROPOSE_MEMORY_UPDATE_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_memory_update",
    description:
      "提议新增或更新设定档案（角色档案、伏笔、硬事实或导演指令），生成审批提案供作家确认落盘。",
    parameters: {
      type: "object",
      properties: {
        entityType: {
          type: "string",
          enum: ["character", "foreshadowing", "canonical_fact", "director_note"],
        },
        operation: {
          type: "string",
          enum: ["upsert", "delete"],
        },
        summary: { type: "string", description: "变更说明" },
        data: {
          type: "object",
          description: "待新增/更新的完整或局部对象（delete 时至少包含 id 或 name）",
        },
      },
      required: ["entityType", "operation", "summary", "data"],
    },
  },
};

export function getChatToolDefinitions(mode: ChatMode): LLMToolDefinition[] {
  if (mode === "ask") {
    return [...READ_ONLY_TOOLS];
  }
  if (mode === "edit") {
    return [...READ_ONLY_TOOLS, PROPOSE_CHAPTER_EDIT_TOOL, PROPOSE_BIBLE_EDIT_TOOL];
  }
  return [
    ...READ_ONLY_TOOLS,
    PROPOSE_CHAPTER_EDIT_TOOL,
    PROPOSE_BIBLE_EDIT_TOOL,
    PROPOSE_BEATS_UPDATE_TOOL,
    PROPOSE_MEMORY_UPDATE_TOOL,
  ];
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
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
  // Sort descending by paragraphStart so earlier splices don't shift indices of remaining hunks
  const sorted = [...activeHunks].sort((a, b) => {
    if (b.paragraphStart !== a.paragraphStart) return b.paragraphStart - a.paragraphStart;
    return b.paragraphEnd - a.paragraphEnd;
  });

  for (const hunk of sorted) {
    const newParas = splitParagraphs(hunk.afterText);
    if (hunk.mode === "insert_after") {
      if (paragraphs.length === 0) {
        paragraphs.push(...newParas);
      } else {
        const insertAt = Math.min(paragraphs.length, Math.max(0, hunk.paragraphEnd + 1));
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

    const start = Math.max(0, Math.min(hunk.paragraphStart, paragraphs.length - 1));
    const end = Math.max(start, Math.min(hunk.paragraphEnd, paragraphs.length - 1));
    const deleteCount = end - start + 1;
    if (hunk.mode === "delete") {
      paragraphs.splice(start, deleteCount);
    } else {
      paragraphs.splice(start, deleteCount, ...newParas);
    }
  }

  return paragraphs.join("\n\n");
}

export interface ExecuteChatToolResult {
  ok: boolean;
  resultText: string;
  resultSummary: string;
  proposal?: ChatProposal;
}

export async function executeChatToolCall(params: {
  repo: NovelRepository;
  toolName: string;
  rawArgs: string;
  mode: ChatMode;
}): Promise<ExecuteChatToolResult> {
  const { repo, toolName, rawArgs, mode } = params;
  let args: Record<string, unknown>;
  try {
    args = rawArgs.trim() ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  } catch (err) {
    return {
      ok: false,
      resultText: `参数 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      resultSummary: "参数解析失败",
    };
  }

  // Enforce mode permissions even if model hallucinates a write tool in ask mode
  const allowedNames = new Set(getChatToolDefinitions(mode).map((t) => t.function.name));
  if (!allowedNames.has(toolName)) {
    return {
      ok: false,
      resultText: `当前模式 (${mode}) 不允许调用工具 ${toolName}。`,
      resultSummary: `权限拦截 (${mode})`,
    };
  }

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
      const start = Math.max(0, Number.isInteger(Number(args.paragraphStart)) ? Number(args.paragraphStart) : 0);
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
          return { ok: false, resultText: `第 ${vol} 卷大纲尚未生成。`, resultSummary: `第 ${vol} 卷不存在` };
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
      const [config, characters, worldLedger, canonicalFacts, foreshadowing, beats] =
        await Promise.all([
          repo.readConfig(),
          repo.readCharacters(),
          repo.readWorldLedger(),
          repo.readCanonicalFacts(),
          repo.readForeshadowing(),
          repo.readChapterBeats(chNum),
        ]);
      const lint = lintChapter({
        body,
        styleConfig: config.style,
        beatCount: beats?.beats.length,
        whitelistEntities: characters.map((c) => c.name),
      });
      const consistency = checkChapterConsistency({
        chapterNumber: chNum,
        body,
        characters,
        worldLedger,
        canonicalFacts,
        foreshadowing,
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
          beforeParagraphs.length > 0
            ? Math.min(pEnd, beforeParagraphs.length - 1)
            : 0;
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
        id: makeId("prop"),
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
        id: makeId("prop"),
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
        id: makeId("prop"),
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

    case "propose_memory_update": {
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
        const beforeJson = JSON.stringify(list, null, 2);
        const targetId = String(data.id ?? "").trim();
        const targetName = String(data.name ?? "").trim();
        const idx = list.findIndex(
          (c) => (targetId && c.id === targetId) || (targetName && c.name === targetName),
        );
        const nextList = [...list];
        let label = targetName || targetId || "角色";
        if (operation === "delete") {
          if (idx < 0) {
            return { ok: false, resultText: `未找到待删除角色「${label}」。`, resultSummary: "未找到角色" };
          }
          label = nextList[idx]!.name;
          nextList.splice(idx, 1);
        } else {
          const base: Partial<CharacterState> =
            idx >= 0
              ? nextList[idx]!
              : {
                  id: targetId || makeId("char"),
                  name: targetName || "未命名角色",
                  role: "supporting",
                  status: "alive",
                  location: "未知",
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
          if (idx >= 0) nextList[idx] = parsed.data;
          else nextList.push(parsed.data);
        }
        const proposal: ChatProposal = {
          id: makeId("prop"),
          status: "pending",
          summary: summaryText,
          payload: {
            target: "memory",
            entityType: "character",
            operation,
            entityLabel: label,
            beforeJson,
            afterJson: JSON.stringify(nextList, null, 2),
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
        const beforeJson = JSON.stringify(list, null, 2);
        const targetId = String(data.id ?? "").trim();
        const idx = targetId ? list.findIndex((f) => f.id === targetId) : -1;
        const nextList = [...list];
        let label = String(data.summary ?? data.clue ?? targetId ?? "伏笔").slice(0, 24);
        if (operation === "delete") {
          if (idx < 0) return { ok: false, resultText: "未找到待删除伏笔。", resultSummary: "未找到伏笔" };
          label = nextList[idx]!.summary.slice(0, 24);
          nextList.splice(idx, 1);
        } else {
          const base: Partial<ForeshadowingItem> =
            idx >= 0
              ? nextList[idx]!
              : {
                  id: targetId || makeId("fs"),
                  plantedChapter: Number(data.plantedChapter ?? data.introducedChapter) || 1,
                  summary: String(data.summary ?? data.clue ?? "新增伏笔"),
                  clues: Array.isArray(data.clues)
                    ? data.clues.map(String)
                    : data.clue
                      ? [String(data.clue)]
                      : [],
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
          if (idx >= 0) nextList[idx] = parsed.data;
          else nextList.push(parsed.data);
        }
        const proposal: ChatProposal = {
          id: makeId("prop"),
          status: "pending",
          summary: summaryText,
          payload: {
            target: "memory",
            entityType: "foreshadowing",
            operation,
            entityLabel: label,
            beforeJson,
            afterJson: JSON.stringify(nextList, null, 2),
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
        const beforeJson = JSON.stringify(list, null, 2);
        const targetId = String(data.id ?? "").trim();
        const idx = targetId ? list.findIndex((f) => f.id === targetId) : -1;
        const nextList = [...list];
        let label = String(data.fact ?? targetId ?? "硬事实").slice(0, 24);
        if (operation === "delete") {
          if (idx < 0) return { ok: false, resultText: "未找到待删除硬事实。", resultSummary: "未找到硬事实" };
          label = nextList[idx]!.fact.slice(0, 24);
          nextList.splice(idx, 1);
        } else {
          const base: Partial<CanonicalFact> =
            idx >= 0
              ? nextList[idx]!
              : {
                  id: targetId || makeId("fact"),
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
          if (idx >= 0) nextList[idx] = parsed.data;
          else nextList.push(parsed.data);
        }
        const proposal: ChatProposal = {
          id: makeId("prop"),
          status: "pending",
          summary: summaryText,
          payload: {
            target: "memory",
            entityType: "canonical_fact",
            operation,
            entityLabel: label,
            beforeJson,
            afterJson: JSON.stringify(nextList, null, 2),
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
      const beforeJson = JSON.stringify(notes, null, 2);
      const targetId = String(data.id ?? "").trim();
      const idx = targetId ? notes.findIndex((n) => n.id === targetId) : -1;
      const nextNotes = [...notes];
      let label = String(data.content ?? data.instruction ?? targetId ?? "导演指令").slice(0, 24);
      if (operation === "delete") {
        if (idx < 0) return { ok: false, resultText: "未找到待删除导演指令。", resultSummary: "未找到导演指令" };
        label = nextNotes[idx]!.content.slice(0, 24);
        nextNotes.splice(idx, 1);
      } else {
        const base: Partial<DirectorNote> =
          idx >= 0
            ? nextNotes[idx]!
            : {
                id: targetId || makeId("dir"),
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
        if (idx >= 0) nextNotes[idx] = parsed.data;
        else nextNotes.push(parsed.data);
      }
      const proposal: ChatProposal = {
        id: makeId("prop"),
        status: "pending",
        summary: summaryText,
        payload: {
          target: "memory",
          entityType: "director_note",
          operation,
          entityLabel: label,
          beforeJson,
          afterJson: JSON.stringify(nextNotes, null, 2),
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

    default:
      return {
        ok: false,
        resultText: `未知工具: ${toolName}`,
        resultSummary: `未知工具: ${toolName}`,
      };
  }
}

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
  const checkpointId = makeId("ckpt");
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

    if (existingSum && existingSum.title !== nextTitle) {
      const nextSummaries = summaries.map((s) =>
        s.chapterNumber === payload.chapterNumber
          ? { ...s, title: nextTitle, wordCount: countChineseWords(nextBody) }
          : s,
      );
      await repo.writeChapterSummaries(nextSummaries);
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

    const [config, characters, worldLedger, canonicalFacts, foreshadowing, beats] =
      await Promise.all([
        repo.readConfig(),
        repo.readCharacters(),
        repo.readWorldLedger(),
        repo.readCanonicalFacts(),
        repo.readForeshadowing(),
        repo.readChapterBeats(payload.chapterNumber),
      ]);
    const lintReport = lintChapter({
      body: nextBody,
      styleConfig: config.style,
      beatCount: beats?.beats.length,
      whitelistEntities: characters.map((c) => c.name),
    });
    const consistencyReport = checkChapterConsistency({
      chapterNumber: payload.chapterNumber,
      body: nextBody,
      characters,
      worldLedger,
      canonicalFacts,
      foreshadowing,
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

  // memory
  let currentJson = "[]";
  if (payload.entityType === "character") {
    currentJson = JSON.stringify(await repo.readCharacters(), null, 2);
  } else if (payload.entityType === "foreshadowing") {
    currentJson = JSON.stringify(await repo.readForeshadowing(), null, 2);
  } else if (payload.entityType === "canonical_fact") {
    currentJson = JSON.stringify(await repo.readCanonicalFacts(), null, 2);
  } else {
    currentJson = JSON.stringify(await repo.readDirectorNotes(), null, 2);
  }

  const checkpoint: ChatCheckpoint = {
    id: checkpointId,
    sessionId,
    proposalId: proposal.id,
    summary: proposal.summary,
    target: "memory",
    entityType: payload.entityType,
    beforeContent: currentJson,
    createdAt: now,
  };
  await repo.saveChatCheckpoint(checkpoint);

  const parsedAfter = JSON.parse(payload.afterJson) as unknown[];
  if (payload.entityType === "character") {
    await repo.writeCharacters(parsedAfter.map((x) => CharacterStateSchema.parse(x)));
  } else if (payload.entityType === "foreshadowing") {
    await repo.writeForeshadowing(parsedAfter.map((x) => ForeshadowingItemSchema.parse(x)));
  } else if (payload.entityType === "canonical_fact") {
    await repo.writeCanonicalFacts(parsedAfter.map((x) => CanonicalFactSchema.parse(x)));
  } else {
    await repo.writeDirectorNotes(parsedAfter.map((x) => DirectorNoteSchema.parse(x)));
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
    await repo.upsertChapterSearchIndex(
      checkpoint.chapterNumber,
      title,
      existingSum?.summary ?? "",
      checkpoint.beforeContent,
    );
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
