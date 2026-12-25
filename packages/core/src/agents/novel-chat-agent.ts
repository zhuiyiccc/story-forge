import crypto from "node:crypto";
import {
  UnsupportedToolsError,
  type ChatMessage,
  type LLMGateway,
} from "../llm/gateway.js";
import type {
  ChatContextRef,
  ChatMessageRecord,
  ChatMode,
  ChatProposal,
  ChatSession,
  ChatStreamEvent,
  ChatToolCallTrace,
  ModelRoute,
  ProviderConfig,
} from "../schemas/index.js";
import type { NovelRepository } from "../storage/novel-repository.js";
import { buildWriterBriefingMarkdown, estimateTokens } from "../core/context-composer.js";
import { splitParagraphs } from "../quality/text-utils.js";
import { executeChatToolCall, getChatToolDefinitions } from "./chat-tools.js";

const MAX_EXPLICIT_REF_TOKENS = 12_000;
const MAX_HISTORY_MESSAGES = 14;
const MAX_TOOL_ROUNDS = 6;

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

function summarizeArgs(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "{}") return "无参数";
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const parts: string[] = [];
    for (const [k, v] of Object.entries(parsed)) {
      if (k === "hunks" && Array.isArray(v)) {
        parts.push(`hunks: ${v.length} 处`);
      } else if (k === "edits" && Array.isArray(v)) {
        parts.push(`edits: ${v.length} 章`);
      } else if (k === "afterText" && typeof v === "string") {
        parts.push(`afterText: ${v.length} 字`);
      } else {
        const s = typeof v === "string" ? v : JSON.stringify(v);
        parts.push(`${k}=${s.length > 36 ? `${s.slice(0, 36)}…` : s}`);
      }
    }
    return parts.join(", ").slice(0, 140) || "参数已传入";
  } catch {
    return trimmed.slice(0, 120);
  }
}

async function resolveContextRefsBlock(
  repo: NovelRepository,
  refs: ChatContextRef[],
): Promise<string> {
  if (refs.length === 0) return "";
  const sections: string[] = [];
  let usedTokens = 0;

  const pushSection = (header: string, content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const tok = estimateTokens(trimmed);
    const remaining = MAX_EXPLICIT_REF_TOKENS - usedTokens;
    if (remaining <= 120) return;
    if (tok <= remaining) {
      sections.push(`### ${header}\n${trimmed}`);
      usedTokens += tok;
    } else {
      const approxChars = Math.max(200, Math.floor(remaining * 1.2));
      sections.push(
        `### ${header}（已按上下文预算截断）\n${trimmed.slice(0, approxChars)}…`,
      );
      usedTokens = MAX_EXPLICIT_REF_TOKENS;
    }
  };

  for (const ref of refs) {
    if (usedTokens >= MAX_EXPLICIT_REF_TOKENS) break;

    if (ref.kind === "selection") {
      pushSection(
        `@选区（第 ${ref.chapterNumber} 章 P${ref.paragraphStart}–P${ref.paragraphEnd}）`,
        ref.text,
      );
      continue;
    }

    if (ref.kind === "chapter") {
      const body = await repo.readChapterText(ref.chapterNumber);
      if (body !== null) {
        const numbered = splitParagraphs(body)
          .map((p, idx) => `[P${idx}] ${p}`)
          .join("\n\n");
        pushSection(
          `@第 ${ref.chapterNumber} 章${ref.label ? `《${ref.label}》` : ""}`,
          numbered,
        );
      }
      continue;
    }

    if (ref.kind === "character") {
      const chars = await repo.readCharacters();
      const target = chars.find((c) => c.id === ref.characterId || c.name === ref.name);
      if (target) {
        pushSection(`@角色：${target.name}`, JSON.stringify(target, null, 2));
      }
      continue;
    }

    if (ref.kind === "faction") {
      const ledger = await repo.readWorldLedger();
      const target = ledger.factions.find((f) => f.id === ref.factionId || f.name === ref.name);
      if (target) {
        pushSection(`@势力：${target.name}`, JSON.stringify(target, null, 2));
      }
      continue;
    }

    if (ref.kind === "fact") {
      const facts = await repo.readCanonicalFacts();
      const target = facts.find((f) => f.id === ref.factId);
      if (target) {
        pushSection(`@硬事实 (${target.category})`, JSON.stringify(target, null, 2));
      }
      continue;
    }

    if (ref.kind === "foreshadowing") {
      const fsItems = await repo.readForeshadowing();
      const target = fsItems.find((f) => f.id === ref.foreshadowingId);
      if (target) {
        pushSection(`@伏笔 (${target.status})`, JSON.stringify(target, null, 2));
      }
      continue;
    }

    if (ref.kind === "outline") {
      if (ref.scope === "book") {
        const outline = await repo.readBookOutline();
        pushSection("@全书总纲", JSON.stringify(outline, null, 2));
      } else if (ref.scope === "volume") {
        const vol = ref.volumeNumber ?? 1;
        const vo = await repo.readVolumeOutline(vol);
        if (vo) pushSection(`@第 ${vol} 卷大纲`, JSON.stringify(vo, null, 2));
      } else if (ref.chapterNumber) {
        const beats = await repo.readChapterBeats(ref.chapterNumber);
        if (beats) pushSection(`@第 ${ref.chapterNumber} 章细纲`, JSON.stringify(beats, null, 2));
      }
      continue;
    }

    if (ref.kind === "file") {
      const content =
        ref.fileKey === "world_bible"
          ? await repo.readWorldBible().catch(() => "")
          : await repo.readStyleGuide().catch(() => "");
      pushSection(
        ref.fileKey === "world_bible" ? "@世界观设定 (world.md)" : "@文风手册 (style-guide.md)",
        content,
      );
    }
  }

  if (sections.length === 0) return "";
  return `【作家显式 @引用的上下文】\n${sections.join("\n\n")}`;
}

function buildModeSystemInstruction(mode: ChatMode, degradedNoTools = false): string {
  if (degradedNoTools) {
    return `当前模式：【纯上下文对话（当前模型节点不支持 Function Calling 工具调用）】
- 请直接基于下方提供的【全书核心态势快照】与【作家 @引用的上下文】用自然流畅的中文回答讨论、诊断问题或给出可直接复制的改写段落与修改建议。
- 严禁在回复中伪造或输出任何 JSON / XML 工具调用代码块（如 read_chapter / propose_chapter_edit）。`;
  }
  if (mode === "ask") {
    return `当前模式：【Ask · 编剧讨论（只读）】
- 你只能查阅全书信息并和作家讨论剧情、人设、节奏、伏笔漏洞或细节考据，不要调用写入类工具。
- 涉及前文细节、人物随身物品、历史事件时，优先调用 search_novel_history / read_chapter / read_character_detail 核实后再回答，严禁凭空编造未发生的前文！`;
  }
  if (mode === "edit") {
    return `当前模式：【Edit · 精修编辑】
- 当作家要求润色、改写、扩写、删改某章正文或设定文档时：先用 read_chapter 确认准确段落索引（[P0], [P1]...），然后调用 propose_chapter_edit 或 propose_bible_edit 提交结构化修改提案（Diff 审批），不要直接把整章正文贴在聊天框里让作家手工复制。
- 提交提案后，用简洁明了的中文概括改了哪几处、为何这样改，提醒作家点击「应用」确认落盘。`;
  }
  return `当前模式：【Agent · 全书协作】
- 你可以综合调用只读查书工具与写提案工具（propose_chapter_edit / propose_multi_chapter_edit / propose_beats_update / propose_memory_update / propose_bible_edit），一次协作完成查前文 + 改正文（单章或跨多章联动）+ 同步细纲/角色/伏笔/硬事实/导演指令。
- 需要跨多章统一修改人名、称呼、道具或伏笔前后呼应时，优先调用 propose_multi_chapter_edit 一次性提交多章 Diff 队列（支持作家统一审批与整批撤销）。
- 所有写入类工具均会生成待审批 Diff 提案，绝不会静默覆盖作家手稿。
- 动手改稿前务必先查证相关章节与设定档案，避免吃书、物品错位或违背人物认知边界。`;
}

export interface RunNovelChatTurnInput {
  repo: NovelRepository;
  gateway: LLMGateway;
  session: ChatSession;
  userText: string;
  mode: ChatMode;
  contextRefs?: ChatContextRef[];
  activeChapterNumber?: number;
  routeOverride?: ModelRoute;
  providerOverride?: ProviderConfig;
  signal?: AbortSignal;
  maxToolRounds?: number;
  onEvent?: (event: ChatStreamEvent) => void;
  /** Optional serialized session writer (e.g. per-session server mutex) to avoid lost proposal state updates during streaming */
  persistSession?: (updater: (latest: ChatSession) => ChatSession) => Promise<ChatSession>;
}

export interface RunNovelChatTurnResult {
  session: ChatSession;
  userMessage: ChatMessageRecord;
  assistantMessage: ChatMessageRecord;
  newProposals: ChatProposal[];
}

export async function runNovelChatTurn(
  input: RunNovelChatTurnInput,
): Promise<RunNovelChatTurnResult> {
  const {
    repo,
    gateway,
    session,
    userText,
    mode,
    contextRefs = [],
    activeChapterNumber,
    routeOverride,
    providerOverride,
    signal,
    maxToolRounds = MAX_TOOL_ROUNDS,
    onEvent,
  } = input;

  const now = new Date().toISOString();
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

  const effectiveRoute =
    routeOverride ?? session.modelOverride ?? config.models.assistant ?? config.models.writer;
  const userMessage: ChatMessageRecord = {
    id: makeId("msg"),
    role: "user",
    content: userText.trim(),
    mode,
    ...(contextRefs.length > 0 ? { contextRefs } : {}),
    createdAt: now,
  };

  onEvent?.({
    type: "chat_meta",
    sessionId: session.id,
    userMessageId: userMessage.id,
    mode,
    model: effectiveRoute.model,
  });

  // Compact briefing for system prompt (cache-friendly static/semi-static prefix)
  const totalWords = summaries.reduce((acc, s) => acc + (s.wordCount ?? 0), 0);
  const briefingMd = buildWriterBriefingMarkdown({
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

  const buildSystemPrompt = (degradedNoTools = false) =>
    `你是「墨工坊（Story Forge）」小说 IDE 的常驻 AI 共创编剧与编辑助手，正在辅助作家创作《${config.title}》（题材：${config.genre}，叙事模式：${config.style.narrativeMode}）。

【核心铁律】
1. 事实优先：涉及前文剧情、角色位置/生死/随身物品、势力版图与硬事实，必须以当前态势与工具查到的原文为准，严禁编造虚构前文。
2. 回答务实高效：直接给结论、分析或结构化修改提案，不废话、不说教。
3. ${buildModeSystemInstruction(mode, degradedNoTools)}
${activeChapterNumber ? `4. 作家当前在编辑器中聚焦的章节是：第 ${activeChapterNumber} 章。` : ""}

【当前全书核心态势快照】
${briefingMd.slice(0, 6000)}`;

  const refBlock = await resolveContextRefsBlock(repo, contextRefs);
  const recentHistory = session.messages.slice(-MAX_HISTORY_MESSAGES);
  const llmMessages: ChatMessage[] = [{ role: "system", content: buildSystemPrompt(false) }];

  for (const m of recentHistory) {
    llmMessages.push({
      role: m.role,
      content: m.content,
    });
  }

  const finalUserPrompt = refBlock
    ? `${refBlock}\n\n【作家本次消息】\n${userText.trim()}`
    : userText.trim();
  llmMessages.push({ role: "user", content: finalUserPrompt });

  const tools = getChatToolDefinitions(mode);
  const toolTraces: ChatToolCallTrace[] = [];
  const newProposals: ChatProposal[] = [];

  let totalPromptTokens = 0;
  let totalCacheHitTokens = 0;
  let totalCompletionTokens = 0;
  let totalCostUsd = 0;
  let finalText = "";
  let accumulatedReasoning = "";
  let usedModel = effectiveRoute.model;
  let degradedReason: string | undefined;

  let toolsEnabledForTurn = tools.length > 0;

  for (let round = 0; round < maxToolRounds; round++) {
    if (signal?.aborted) {
      throw new Error("对话已由用户中止");
    }

    let roundText = "";
    let result;
    try {
      result = await gateway.complete({
        role: "assistant",
        messages: llmMessages,
        routeOverride: effectiveRoute,
        providerOverride,
        tools: toolsEnabledForTurn ? tools : undefined,
        toolChoice: toolsEnabledForTurn ? "auto" : undefined,
        stream: true,
        signal,
        label: `ide-chat-r${round + 1}`,
        onReasoningDelta: (delta) => {
          accumulatedReasoning += delta;
          onEvent?.({ type: "chat_thinking_delta", delta });
        },
        onDelta: (delta) => {
          roundText += delta;
          onEvent?.({ type: "chat_text_delta", delta });
        },
      });
    } catch (err) {
      if (err instanceof UnsupportedToolsError && toolsEnabledForTurn) {
        toolsEnabledForTurn = false;
        llmMessages[0] = { role: "system", content: buildSystemPrompt(true) };
        degradedReason = `当前模型 (${effectiveRoute.model}) 或中转节点不支持 Function Calling，已自动降级为纯上下文对话模式。`;
        onEvent?.({ type: "chat_degraded", reason: degradedReason });
        // Retry this round without tools
        round -= 1;
        continue;
      }
      throw err;
    }

    usedModel = result.model;
    totalPromptTokens += result.promptTokens;
    totalCacheHitTokens += result.cacheHitTokens;
    totalCompletionTokens += result.completionTokens;
    totalCostUsd += result.estimatedCostUsd;
    if (result.reasoningContent && !accumulatedReasoning) {
      accumulatedReasoning = result.reasoningContent;
    }

    const roundContent = result.content || roundText;
    if (roundContent) {
      finalText = finalText ? `${finalText}\n\n${roundContent}` : roundContent;
    }

    if (!result.toolCalls || result.toolCalls.length === 0) {
      break;
    }

    llmMessages.push({
      role: "assistant",
      content: roundContent || null,
      // DeepSeek-Reasoner requires `reasoning_content` to be echoed back on assistant tool_calls messages
      ...(result.reasoningContent !== undefined
        ? { reasoning_content: result.reasoningContent }
        : {}),
      tool_calls: result.toolCalls,
    });

    for (const tc of result.toolCalls) {
      if (signal?.aborted) {
        throw new Error("对话已由用户中止");
      }
      const argSummary = summarizeArgs(tc.function.arguments);
      onEvent?.({
        type: "chat_tool_start",
        id: tc.id,
        name: tc.function.name,
        argumentsSummary: argSummary,
      });
      const started = Date.now();
      const exec = await executeChatToolCall({
        repo,
        toolName: tc.function.name,
        rawArgs: tc.function.arguments,
        mode,
      });
      const durationMs = Date.now() - started;

      toolTraces.push({
        id: tc.id,
        name: tc.function.name,
        argumentsSummary: argSummary,
        resultSummary: exec.resultSummary,
        ok: exec.ok,
        durationMs,
      });
      onEvent?.({
        type: "chat_tool_result",
        id: tc.id,
        name: tc.function.name,
        ok: exec.ok,
        resultSummary: exec.resultSummary,
        durationMs,
      });

      if (exec.proposal) {
        newProposals.push(exec.proposal);
        onEvent?.({ type: "chat_proposal", proposal: exec.proposal });
      }

      llmMessages.push({
        role: "tool",
        tool_call_id: tc.id,
        name: tc.function.name,
        content: exec.resultText,
      });
    }

    // If this was the last allowed round and no visible summary text was emitted yet, force one final synthesis call without tools
    if (round === maxToolRounds - 1) {
      toolsEnabledForTurn = false;
      const synth = await gateway.complete({
        role: "assistant",
        messages: [
          ...llmMessages,
          {
            role: "user",
            content: "工具调用已达本轮上限，请基于以上查询与提案结果直接给出简明最终答复。",
          },
        ],
        routeOverride: effectiveRoute,
        providerOverride,
        stream: true,
        signal,
        label: "ide-chat-final-synth",
        onDelta: (delta) => {
          onEvent?.({ type: "chat_text_delta", delta });
        },
      });
      totalPromptTokens += synth.promptTokens;
      totalCacheHitTokens += synth.cacheHitTokens;
      totalCompletionTokens += synth.completionTokens;
      totalCostUsd += synth.estimatedCostUsd;
      if (synth.content) {
        finalText = finalText ? `${finalText}\n\n${synth.content}` : synth.content;
      }
    }
  }

  const assistantMessage: ChatMessageRecord = {
    id: makeId("msg"),
    role: "assistant",
    content: finalText.trim() || (newProposals.length > 0 ? "已生成修改提案，请查看下方 Diff 并确认应用。" : "（未生成文本回复）"),
    mode,
    ...(accumulatedReasoning.trim() ? { reasoning: accumulatedReasoning.trim() } : {}),
    ...(toolTraces.length > 0 ? { toolTraces } : {}),
    ...(newProposals.length > 0 ? { proposalIds: newProposals.map((p) => p.id) } : {}),
    model: usedModel,
    ...(degradedReason ? { degradedReason } : {}),
    usage: {
      promptTokens: totalPromptTokens,
      cacheHitTokens: totalCacheHitTokens,
      completionTokens: totalCompletionTokens,
      estimatedCostUsd: totalCostUsd,
    },
    createdAt: new Date().toISOString(),
  };

  const buildMergedSession = (latest: ChatSession): ChatSession => {
    const isInitialTurn =
      latest.messages.length === 0 &&
      (!latest.title || latest.title === "新对话" || latest.title.startsWith("新对话 "));
    const mergedTitle = isInitialTurn
      ? userText.trim().replace(/\s+/g, " ").slice(0, 22) || "新对话"
      : latest.title;
    return {
      ...latest,
      title: mergedTitle,
      mode,
      ...(routeOverride ? { modelOverride: routeOverride } : {}),
      messages: [...latest.messages, userMessage, assistantMessage],
      proposals: [...latest.proposals, ...newProposals],
      updatedAt: new Date().toISOString(),
    };
  };

  let updatedSession: ChatSession;
  if (input.persistSession) {
    updatedSession = await input.persistSession(buildMergedSession);
  } else {
    const latestOnDisk = await repo.readChatSession(session.id).catch(() => null);
    updatedSession = buildMergedSession(latestOnDisk ?? session);
    await repo.writeChatSession(updatedSession);
  }
  const nextTitle = updatedSession.title;

  onEvent?.({
    type: "chat_done",
    message: assistantMessage,
    proposals: newProposals,
    sessionTitle: nextTitle,
  });

  return {
    session: updatedSession,
    userMessage,
    assistantMessage,
    newProposals,
  };
}
