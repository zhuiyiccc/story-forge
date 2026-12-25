import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Cpu, MessageSquarePlus, Trash2 } from "lucide-react";
import { api } from "../../api";
import type {
  ChapterListItem,
  ChatCheckpoint,
  ChatContextRef,
  ChatMessageRecord,
  ChatMode,
  ChatModelOption,
  ChatProposal,
  ChatSession,
  ChatSessionSummary,
  MemoryPayload,
  ModelRouteItem,
} from "../../types";
import {
  filterSlashCommands,
  parseSlashCommand,
  type SlashCommandDef,
} from "../../utils/slashCommands";
import type { ReaderPalette } from "./readerTheme";
import {
  buildMentionCandidates,
  contextRefKey,
  MODE_META,
  type SlashCardEntry,
  type StreamingToolState,
} from "./chat/chatHelpers";
import { ChatMessageFeed } from "./chat/ChatMessageFeed";
import { ChatComposer } from "./chat/ChatComposer";

export interface IncomingChatInjection {
  nonce: number;
  ref?: ChatContextRef;
  prompt?: string;
  mode?: ChatMode;
}

export interface IdeChatPanelHandle {
  applyProposal: (proposalId: string, acceptedHunkIds?: string[]) => Promise<void>;
  rejectProposal: (proposalId: string) => Promise<void>;
}

interface IdeChatPanelProps {
  slug: string;
  chapters: ChapterListItem[];
  activeChapterNumber: number;
  activeChapterTitle?: string;
  activeChapterBody?: string;
  palette: ReaderPalette;
  incoming?: IncomingChatInjection | null;
  onPendingProposalsChange?: (proposals: ChatProposal[], busyId: string | null) => void;
  onInspectProposalInEditor?: (chapterNumber: number, firstParagraphIdx: number) => void;
  onAppendContinuation?: (text: string) => void;
  onProposalApplied?: (payload: {
    target: ChatProposal["payload"]["target"];
    chapterNumber?: number;
    updatedBody?: string;
    updatedTitle?: string;
    updatedChapters?: Array<{ chapterNumber: number; title: string; body: string }>;
  }) => void;
  onCheckpointRestored?: (checkpoint: ChatCheckpoint) => void;
}

export const IdeChatPanel = forwardRef<IdeChatPanelHandle, IdeChatPanelProps>(
  function IdeChatPanel(
    {
      slug,
      chapters,
      activeChapterNumber,
      activeChapterTitle,
      activeChapterBody,
      palette,
      incoming,
      onPendingProposalsChange,
      onInspectProposalInEditor,
      onAppendContinuation,
      onProposalApplied,
      onCheckpointRestored,
    },
    ref,
  ) {
    const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
    const [activeSession, setActiveSession] = useState<ChatSession | null>(null);
    const [checkpoints, setCheckpoints] = useState<ChatCheckpoint[]>([]);
    const [loadingSession, setLoadingSession] = useState(true);

    const [mode, setMode] = useState<ChatMode>("edit");
    const [modelOptions, setModelOptions] = useState<ChatModelOption[]>([]);
    const [selectedModelId, setSelectedModelId] = useState<string>("default");
    const [memoryData, setMemoryData] = useState<MemoryPayload | null>(null);

    const [inputText, setInputText] = useState("");
    const [contextRefs, setContextRefs] = useState<ChatContextRef[]>([]);
    const [mentionOpen, setMentionOpen] = useState(false);
    const [mentionQuery, setMentionQuery] = useState("");
    const [mentionIdx, setMentionIdx] = useState(0);
    const [slashOpen, setSlashOpen] = useState(false);
    const [slashQuery, setSlashQuery] = useState("");
    const [slashIdx, setSlashIdx] = useState(0);
    const [slashBusy, setSlashBusy] = useState(false);
    const [slashCards, setSlashCards] = useState<SlashCardEntry[]>([]);

    const [streaming, setStreaming] = useState(false);
    const [streamingText, setStreamingText] = useState("");
    const [streamingThinking, setStreamingThinking] = useState("");
    const [streamingTools, setStreamingTools] = useState<StreamingToolState[]>([]);
    const [streamingDegraded, setStreamingDegraded] = useState<string | null>(null);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [proposalBusyId, setProposalBusyId] = useState<string | null>(null);

    const abortRef = useRef<AbortController | null>(null);
    const messagesEndRef = useRef<HTMLDivElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    const loadSessionDetail = useCallback(
      async (sessionId: string) => {
        const res = await api.getChat(slug, sessionId);
        setActiveSession(res.session);
        setCheckpoints(res.checkpoints);
        setMode(res.session.mode);
      },
      [slug],
    );

    // Initial load: sessions + model options + memory (for @ mentions)
    useEffect(() => {
      let cancelled = false;
      setLoadingSession(true);
      setErrorMsg(null);

      Promise.all([
        api.listChats(slug),
        api
          .getChatModels(slug)
          .catch(() => ({ defaultRoute: null, options: [] as ChatModelOption[] })),
        api.getMemory(slug).catch(() => null),
      ])
        .then(async ([listRes, modelRes, memRes]) => {
          if (cancelled) return;
          setSessions(listRes.sessions);
          setModelOptions(modelRes.options);
          setSelectedModelId("default");
          setMemoryData(memRes);

          if (listRes.sessions.length > 0) {
            await loadSessionDetail(listRes.sessions[0]!.id);
          } else {
            const created = await api.createChat(slug, { title: "新对话", mode: "edit" });
            if (cancelled) return;
            setActiveSession(created.session);
            setCheckpoints([]);
            setSessions([
              {
                id: created.session.id,
                title: created.session.title,
                mode: created.session.mode,
                messageCount: 0,
                pendingProposalCount: 0,
                createdAt: created.session.createdAt,
                updatedAt: created.session.updatedAt,
              },
            ]);
          }
        })
        .catch((err) => {
          if (!cancelled) setErrorMsg(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setLoadingSession(false);
        });

      return () => {
        cancelled = true;
      };
    }, [slug, loadSessionDetail]);

    // Handle external injection (e.g., reader selection -> "@选区", diagnostics -> "AI 修复")
    useEffect(() => {
      if (!incoming) return;
      if (incoming.mode) setMode(incoming.mode);
      if (incoming.ref) {
        const key = contextRefKey(incoming.ref);
        setContextRefs((prev) => {
          if (prev.some((r) => contextRefKey(r) === key)) return prev;
          return [...prev, incoming.ref!];
        });
      }
      if (incoming.prompt) {
        setInputText(incoming.prompt);
      }
      setTimeout(() => textareaRef.current?.focus(), 40);
    }, [incoming]);

    // Auto-scroll to bottom on new messages / streaming delta / slash cards
    useEffect(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }, [activeSession?.messages.length, streamingText, streamingTools.length, slashCards.length]);

    const slashCandidates = useMemo<SlashCommandDef[]>(
      () => filterSlashCommands(slashQuery),
      [slashQuery],
    );

    const mentionCandidates = useMemo(
      () =>
        buildMentionCandidates({
          chapters,
          activeChapterNumber,
          memoryData,
          query: mentionQuery,
        }),
      [chapters, activeChapterNumber, memoryData, mentionQuery],
    );

    const pickSlashCommand = (cmd: SlashCommandDef) => {
      setInputText(cmd.needsArg ? `/${cmd.name} ` : `/${cmd.name}`);
      setSlashOpen(false);
      setSlashQuery("");
      textareaRef.current?.focus();
    };

    const executeSlashCommand = async (rawText: string): Promise<boolean> => {
      const parsed = parseSlashCommand(rawText);
      if (!parsed) return false;

      const { command, arg } = parsed;
      setInputText("");
      setSlashOpen(false);
      setErrorMsg(null);
      setSlashBusy(true);

      const cardId = `slash_${Date.now()}`;
      const now = new Date().toISOString();

      try {
        if (command.name === "check") {
          const res = await api.runChapterDiagnostics(
            slug,
            activeChapterNumber,
            activeChapterBody,
          );
          const lines: string[] = [
            `第 ${activeChapterNumber} 章 0-Token 诊断结果：文风 ${res.lintReport?.score ?? "-"} / 100 · 一致性 ${res.consistencyReport?.score ?? 100} / 100 · 共 ${res.items.length} 条提示`,
          ];
          for (const it of res.items.slice(0, 8)) {
            const pTag = it.paragraphIndex !== undefined ? `[P${it.paragraphIndex + 1}] ` : "";
            lines.push(`- ${pTag}${it.detail}${it.suggestion ? `（建议：${it.suggestion}）` : ""}`);
          }
          if (res.items.length === 0) {
            lines.push("未发现文风或设定一致性冲突，本章状态干净。");
          }
          setSlashCards((prev) => [
            ...prev,
            {
              id: cardId,
              commandText: rawText,
              title: `/${command.name} · ${command.label}`,
              badge: command.badge,
              status: "ok",
              body: lines.join("\n"),
              createdAt: now,
            },
          ]);
        } else if (command.name === "eval") {
          const res = await api.getNovelEval(slug);
          setSlashCards((prev) => [
            ...prev,
            {
              id: cardId,
              commandText: rawText,
              title: `/${command.name} · ${command.label}`,
              badge: command.badge,
              status: "ok",
              body: res.markdown.slice(0, 1800),
              createdAt: now,
            },
          ]);
        } else if (command.name === "continue") {
          const bodyForContinue = activeChapterBody ?? "";
          const res = await api.continueChapter(slug, activeChapterNumber, {
            title: activeChapterTitle || `第${activeChapterNumber}章`,
            currentBody: bodyForContinue,
            mode: "paragraph",
            writerIntent: arg || undefined,
          });
          setSlashCards((prev) => [
            ...prev,
            {
              id: cardId,
              commandText: rawText,
              title: `/${command.name} · 续写建议（+${res.wordCount} 字）`,
              badge: command.badge,
              status: "ok",
              body: res.continuation,
              continuationText: res.continuation,
              createdAt: now,
            },
          ]);
        } else if (command.name === "outline") {
          const res = await api.planNextChapter(slug, arg ? { directorNote: arg } : undefined);
          setSlashCards((prev) => [
            ...prev,
            {
              id: cardId,
              commandText: rawText,
              title: `/${command.name} · 二段式细纲任务已启动`,
              badge: command.badge,
              status: "ok",
              body: `后台任务 ${res.job.jobId} 已启动，正在生成下一章 L3 细纲。完成后可在「自动创作」或左侧细纲标签中审阅。`,
              createdAt: now,
            },
          ]);
        } else if (command.name === "resync") {
          const res = await api.resyncChapter(slug, activeChapterNumber);
          setSlashCards((prev) => [
            ...prev,
            {
              id: cardId,
              commandText: rawText,
              title: `/${command.name} · 第 ${activeChapterNumber} 章记忆档案重建已启动`,
              badge: command.badge,
              status: "ok",
              body: `后台任务 ${res.job.jobId} 正在基于上一章快照幂等重建人物、物品、硬事实与伏笔档案。`,
              createdAt: now,
            },
          ]);
        } else if (command.name === "revise") {
          if (!arg) {
            throw new Error("请在 /revise 后填写具体修改意见，例如：/revise 压缩开篇描写加快节奏");
          }
          const res = await api.reviseChapter(slug, activeChapterNumber, {
            instruction: arg,
            mode: "polish",
          });
          setSlashCards((prev) => [
            ...prev,
            {
              id: cardId,
              commandText: rawText,
              title: `/${command.name} · 导演精修任务已启动`,
              badge: command.badge,
              status: "ok",
              body: `后台任务 ${res.job.jobId} 正在按指令「${arg}」对第 ${activeChapterNumber} 章执行定点精修。`,
              createdAt: now,
            },
          ]);
        }
      } catch (err) {
        setSlashCards((prev) => [
          ...prev,
          {
            id: cardId,
            commandText: rawText,
            title: `/${command.name} · 执行失败`,
            badge: "Error",
            status: "error",
            body: err instanceof Error ? err.message : String(err),
            createdAt: now,
          },
        ]);
      } finally {
        setSlashBusy(false);
      }
      return true;
    };

    const addContextRef = (ref: ChatContextRef) => {
      const key = contextRefKey(ref);
      setContextRefs((prev) =>
        prev.some((r) => contextRefKey(r) === key) ? prev : [...prev, ref],
      );
      setInputText((prev) =>
        prev.replace(/(?:^|\s)@[^\s@]*$/, (m) => (m.startsWith(" ") ? " " : "")),
      );
      setMentionOpen(false);
      setMentionQuery("");
      textareaRef.current?.focus();
    };

    const handleCreateSession = async () => {
      try {
        const created = await api.createChat(slug, { title: "新对话", mode });
        setActiveSession(created.session);
        setCheckpoints([]);
        setSessions((prev) => [
          {
            id: created.session.id,
            title: created.session.title,
            mode: created.session.mode,
            messageCount: 0,
            pendingProposalCount: 0,
            createdAt: created.session.createdAt,
            updatedAt: created.session.updatedAt,
          },
          ...prev,
        ]);
        setContextRefs([]);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    };

    const handleDeleteSession = async () => {
      if (!activeSession) return;
      try {
        await api.deleteChat(slug, activeSession.id);
        const remaining = sessions.filter((s) => s.id !== activeSession.id);
        setSessions(remaining);
        if (remaining.length > 0) {
          await loadSessionDetail(remaining[0]!.id);
        } else {
          await handleCreateSession();
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    };

    const handleSend = async () => {
      const text = inputText.trim();
      if (!text || streaming || slashBusy || !activeSession) return;

      if (text.startsWith("/") && parseSlashCommand(text)) {
        await executeSlashCommand(text);
        return;
      }

      const selectedModelOption = modelOptions.find((o) => o.id === selectedModelId);
      const modelOverride: ModelRouteItem | undefined =
        selectedModelOption && !selectedModelOption.isDefault
          ? selectedModelOption.route
          : undefined;

      const optimisticUser: ChatMessageRecord = {
        id: `tmp_user_${Date.now()}`,
        role: "user",
        content: text,
        mode,
        ...(contextRefs.length > 0 ? { contextRefs } : {}),
        createdAt: new Date().toISOString(),
      };

      const refsToSend = [...contextRefs];
      setInputText("");
      setContextRefs([]);
      setErrorMsg(null);
      setStreaming(true);
      setStreamingText("");
      setStreamingThinking("");
      setStreamingTools([]);
      setStreamingDegraded(null);

      setActiveSession((prev) =>
        prev ? { ...prev, messages: [...prev.messages, optimisticUser] } : prev,
      );

      const ac = new AbortController();
      abortRef.current = ac;

      try {
        await api.streamChatMessage(
          slug,
          activeSession.id,
          {
            content: text,
            mode,
            contextRefs: refsToSend.length > 0 ? refsToSend : undefined,
            activeChapterNumber,
            modelOverride,
          },
          {
            signal: ac.signal,
            onEvent: (ev) => {
              if (ev.type === "chat_thinking_delta") {
                setStreamingThinking((prev) => prev + ev.delta);
              } else if (ev.type === "chat_text_delta") {
                setStreamingText((prev) => prev + ev.delta);
              } else if (ev.type === "chat_tool_start") {
                setStreamingTools((prev) => [
                  ...prev,
                  {
                    id: ev.id,
                    name: ev.name,
                    argumentsSummary: ev.argumentsSummary,
                    done: false,
                  },
                ]);
              } else if (ev.type === "chat_tool_result") {
                setStreamingTools((prev) =>
                  prev.map((t) =>
                    t.id === ev.id
                      ? {
                          ...t,
                          done: true,
                          ok: ev.ok,
                          resultSummary: ev.resultSummary,
                          durationMs: ev.durationMs,
                        }
                      : t,
                  ),
                );
              } else if (ev.type === "chat_degraded") {
                setStreamingDegraded(ev.reason);
              } else if (ev.type === "chat_done") {
                setActiveSession((prev) => {
                  if (!prev) return prev;
                  const withoutTmp = prev.messages.filter((m) => m.id !== optimisticUser.id);
                  const mergedProposals = [
                    ...prev.proposals,
                    ...ev.proposals.filter((np) => !prev.proposals.some((ep) => ep.id === np.id)),
                  ];
                  return {
                    ...prev,
                    title: ev.sessionTitle,
                    mode,
                    messages: [...withoutTmp, optimisticUser, ev.message],
                    proposals: mergedProposals,
                    updatedAt: new Date().toISOString(),
                  };
                });
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === activeSession.id
                      ? {
                          ...s,
                          title: ev.sessionTitle,
                          mode,
                          messageCount: s.messageCount + 2,
                          pendingProposalCount: s.pendingProposalCount + ev.proposals.length,
                          updatedAt: new Date().toISOString(),
                        }
                      : s,
                  ),
                );
              } else if (ev.type === "chat_error") {
                setErrorMsg(ev.message);
              }
            },
          },
        );
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
        setStreamingText("");
        setStreamingThinking("");
        setStreamingTools([]);
        setStreamingDegraded(null);
      }
    };

    const handleApplyProposal = useCallback(
      async (proposalId: string, acceptedHunkIds?: string[]) => {
        if (!activeSession) return;
        setProposalBusyId(proposalId);
        setErrorMsg(null);
        try {
          const res = await api.applyChatProposal(slug, activeSession.id, proposalId, {
            acceptedHunkIds,
          });
          setActiveSession((prev) =>
            prev
              ? {
                  ...prev,
                  proposals: prev.proposals.map((p) => (p.id === proposalId ? res.proposal : p)),
                }
              : prev,
          );
          setCheckpoints((prev) => [res.checkpoint, ...prev]);
          onProposalApplied?.({
            target: res.proposal.payload.target,
            chapterNumber:
              res.proposal.payload.target === "chapter" ||
              res.proposal.payload.target === "chapter_beats"
                ? res.proposal.payload.chapterNumber
                : undefined,
            updatedBody: res.updatedChapter?.body,
            updatedTitle: res.updatedChapter?.title,
            updatedChapters: res.updatedChapters,
          });
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        } finally {
          setProposalBusyId(null);
        }
      },
      [activeSession, slug, onProposalApplied],
    );

    const handleRejectProposal = useCallback(
      async (proposalId: string) => {
        if (!activeSession) return;
        setProposalBusyId(proposalId);
        setErrorMsg(null);
        try {
          const res = await api.rejectChatProposal(slug, activeSession.id, proposalId);
          setActiveSession((prev) =>
            prev
              ? {
                  ...prev,
                  proposals: prev.proposals.map((p) => (p.id === proposalId ? res.proposal : p)),
                }
              : prev,
          );
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        } finally {
          setProposalBusyId(null);
        }
      },
      [activeSession, slug],
    );

    useImperativeHandle(
      ref,
      () => ({
        applyProposal: handleApplyProposal,
        rejectProposal: handleRejectProposal,
      }),
      [handleApplyProposal, handleRejectProposal],
    );

    useEffect(() => {
      const pending = (activeSession?.proposals ?? []).filter((p) => p.status === "pending");
      onPendingProposalsChange?.(pending, proposalBusyId);
    }, [activeSession?.proposals, proposalBusyId, onPendingProposalsChange]);

    const handleRestoreCheckpoint = async (checkpointId: string) => {
      if (!activeSession) return;
      setProposalBusyId(checkpointId);
      setErrorMsg(null);
      try {
        const res = await api.restoreChatCheckpoint(slug, activeSession.id, checkpointId);
        setCheckpoints((prev) =>
          prev.map((c) => (c.id === checkpointId ? res.checkpoint : c)),
        );
        setActiveSession((prev) =>
          prev
            ? {
                ...prev,
                proposals: prev.proposals.map((p) =>
                  p.id === res.checkpoint.proposalId ? { ...p, status: "superseded" } : p,
                ),
              }
            : prev,
        );
        onCheckpointRestored?.(res.checkpoint);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setProposalBusyId(null);
      }
    };

    const proposalMap = useMemo(() => {
      const map = new Map<string, ChatProposal>();
      for (const p of activeSession?.proposals ?? []) {
        map.set(p.id, p);
      }
      return map;
    }, [activeSession?.proposals]);

    const checkpointMap = useMemo(() => {
      const map = new Map<string, ChatCheckpoint>();
      for (const c of checkpoints) {
        map.set(c.id, c);
      }
      return map;
    }, [checkpoints]);

    const handleInputChange = (val: string) => {
      setInputText(val);
      const slashMatch = val.match(/^\/([^\s]*)$/);
      if (slashMatch) {
        setSlashOpen(true);
        setSlashQuery(slashMatch[1] ?? "");
        setSlashIdx(0);
        setMentionOpen(false);
        return;
      } else if (slashOpen) {
        setSlashOpen(false);
      }
      const match = val.match(/(?:^|\s)@([^\s@]*)$/);
      if (match) {
        setMentionOpen(true);
        setMentionQuery(match[1] ?? "");
        setMentionIdx(0);
      } else if (mentionOpen) {
        setMentionOpen(false);
      }
    };

    return (
      <div data-testid="ide-chat-panel" className="flex h-full min-h-0 flex-col">
        {/* Session Selector & Controls */}
        <div className={`flex items-center gap-1.5 border-b px-2.5 py-2 ${palette.border}`}>
          <select
            aria-label="切换对话会话"
            value={activeSession?.id ?? ""}
            onChange={(e) => {
              if (e.target.value) void loadSessionDetail(e.target.value);
            }}
            className={`min-w-0 flex-1 truncate rounded-lg border px-2 py-1 text-xs font-medium focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.messageCount})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleCreateSession()}
            disabled={streaming}
            title="新建对话"
            aria-label="新建对话"
            className={`rounded-lg border p-1.5 hover:bg-stone-500/10 disabled:opacity-45 ${palette.border}`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5 text-amber-600" />
          </button>
          <button
            type="button"
            onClick={() => void handleDeleteSession()}
            disabled={streaming || !activeSession}
            title="删除当前对话"
            aria-label="删除当前对话"
            className={`rounded-lg border p-1.5 hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-45 ${palette.border}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Mode Switcher + Quick Model Picker */}
        <div className={`space-y-1.5 border-b px-2.5 py-2 ${palette.border}`}>
          <div className="flex items-center justify-between gap-1.5">
            <div className={`inline-flex rounded-lg border p-0.5 text-[11px] ${palette.border} ${palette.surface}`}>
              {MODE_META.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={streaming}
                  onClick={() => setMode(m.id)}
                  aria-pressed={mode === m.id}
                  title={m.desc}
                  className={`rounded-md px-2 py-0.5 font-semibold transition ${
                    mode === m.id
                      ? palette.activeSegBtn
                      : `${palette.muted} hover:bg-stone-500/10`
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className={`truncate text-[10px] ${palette.muted}`}>
              {MODE_META.find((m) => m.id === mode)?.desc}
            </span>
          </div>

          {modelOptions.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <select
                aria-label="切换对话模型"
                value={selectedModelId}
                disabled={streaming}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className={`min-w-0 flex-1 truncate rounded-lg border px-2 py-1 text-[11px] focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
              >
                {modelOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Messages Feed */}
        <ChatMessageFeed
          loadingSession={loadingSession}
          activeSession={activeSession}
          activeChapterNumber={activeChapterNumber}
          palette={palette}
          proposalMap={proposalMap}
          checkpointMap={checkpointMap}
          proposalBusyId={proposalBusyId}
          slashCards={slashCards}
          slashBusy={slashBusy}
          streaming={streaming}
          streamingText={streamingText}
          streamingThinking={streamingThinking}
          streamingTools={streamingTools}
          streamingDegraded={streamingDegraded}
          errorMsg={errorMsg}
          messagesEndRef={messagesEndRef}
          onSelectQuickPrompt={(prompt) => {
            setInputText(prompt);
            textareaRef.current?.focus();
          }}
          onApplyProposal={(id, hunks) => void handleApplyProposal(id, hunks)}
          onRejectProposal={(id) => void handleRejectProposal(id)}
          onRestoreCheckpoint={(cid) => void handleRestoreCheckpoint(cid)}
          onInspectProposalInEditor={onInspectProposalInEditor}
          onAppendSlashContinuation={
            onAppendContinuation
              ? (cardId, text) => {
                  onAppendContinuation(text);
                  setSlashCards((prev) =>
                    prev.map((c) => (c.id === cardId ? { ...c, appended: true } : c)),
                  );
                }
              : undefined
          }
        />

        {/* Composer Footer */}
        <ChatComposer
          palette={palette}
          textareaRef={textareaRef}
          inputText={inputText}
          contextRefs={contextRefs}
          slashOpen={slashOpen}
          slashCandidates={slashCandidates}
          slashIdx={slashIdx}
          mentionOpen={mentionOpen}
          mentionCandidates={mentionCandidates}
          mentionIdx={mentionIdx}
          streaming={streaming}
          canSend={Boolean(inputText.trim() && activeSession)}
          onInputChange={handleInputChange}
          onCloseSlash={() => setSlashOpen(false)}
          onCloseMention={() => setMentionOpen(false)}
          onSetSlashIdx={setSlashIdx}
          onSetMentionIdx={setMentionIdx}
          onPickSlashCommand={pickSlashCommand}
          onAddContextRef={addContextRef}
          onRemoveContextRef={(key) =>
            setContextRefs((prev) => prev.filter((r) => contextRefKey(r) !== key))
          }
          onToggleMentionPopover={() => {
            setSlashOpen(false);
            setMentionOpen((v) => !v);
            setMentionQuery("");
            setMentionIdx(0);
          }}
          onToggleSlashPopover={() => {
            setMentionOpen(false);
            setSlashOpen((v) => !v);
            setSlashQuery("");
            setSlashIdx(0);
          }}
          onSend={() => void handleSend()}
          onStop={() => abortRef.current?.abort()}
        />
      </div>
    );
  },
);
