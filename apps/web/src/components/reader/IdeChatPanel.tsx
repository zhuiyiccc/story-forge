import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  AtSign,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileDiff,
  Loader2,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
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
  ChatToolCallTrace,
  MemoryPayload,
  ModelRouteItem,
} from "../../types";
import { computeInlineDiff } from "../../utils/textDiff";
import {
  filterSlashCommands,
  parseSlashCommand,
  type SlashCommandDef,
} from "../../utils/slashCommands";
import type { ReaderPalette } from "./readerTheme";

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
  }) => void;
  onCheckpointRestored?: (checkpoint: ChatCheckpoint) => void;
}

interface SlashCardEntry {
  id: string;
  commandText: string;
  title: string;
  badge: string;
  status: "ok" | "error";
  body: string;
  continuationText?: string;
  appended?: boolean;
  createdAt: string;
}

interface MentionCandidate {
  key: string;
  group: string;
  label: string;
  sublabel?: string;
  ref: ChatContextRef;
}

const MODE_META: Array<{ id: ChatMode; label: string; desc: string }> = [
  { id: "ask", label: "Ask", desc: "只读查书与讨论剧情" },
  { id: "edit", label: "Edit", desc: "生成正文/设定修改提案（Diff 审批）" },
  { id: "agent", label: "Agent", desc: "全书联动查证 + 跨文件修改提案" },
];

function formatContextRefLabel(ref: ChatContextRef): string {
  switch (ref.kind) {
    case "chapter":
      return `@第${ref.chapterNumber}章${ref.label ? ` ${ref.label}` : ""}`;
    case "selection":
      return `@第${ref.chapterNumber}章 P${ref.paragraphStart + 1}${ref.paragraphEnd > ref.paragraphStart ? `-P${ref.paragraphEnd + 1}` : ""}选区`;
    case "character":
      return `@角色:${ref.name}`;
    case "faction":
      return `@势力:${ref.name}`;
    case "fact":
      return `@硬事实:${ref.label ?? ref.factId}`;
    case "foreshadowing":
      return `@伏笔:${ref.label ?? ref.foreshadowingId}`;
    case "outline":
      return ref.scope === "book"
        ? "@全书总纲"
        : ref.scope === "volume"
          ? `@第${ref.volumeNumber ?? 1}卷纲`
          : `@第${ref.chapterNumber ?? 1}章细纲`;
    case "file":
      return ref.fileKey === "world_bible" ? "@世界观(world.md)" : "@文风手册";
  }
}

function contextRefKey(ref: ChatContextRef): string {
  switch (ref.kind) {
    case "chapter":
      return `ch:${ref.chapterNumber}`;
    case "selection":
      return `sel:${ref.chapterNumber}:${ref.paragraphStart}:${ref.paragraphEnd}:${ref.text.slice(0, 16)}`;
    case "character":
      return `char:${ref.characterId}`;
    case "faction":
      return `fac:${ref.factionId}`;
    case "fact":
      return `fact:${ref.factId}`;
    case "foreshadowing":
      return `fs:${ref.foreshadowingId}`;
    case "outline":
      return `out:${ref.scope}:${ref.volumeNumber ?? 0}:${ref.chapterNumber ?? 0}`;
    case "file":
      return `file:${ref.fileKey}`;
  }
}

function ProposalApprovalCard({
  proposal,
  checkpoint,
  busy,
  palette,
  onApply,
  onReject,
  onRestore,
  onInspectInEditor,
}: {
  proposal: ChatProposal;
  checkpoint?: ChatCheckpoint;
  busy: boolean;
  palette: ReaderPalette;
  onApply: (proposalId: string, acceptedHunkIds?: string[]) => void;
  onReject: (proposalId: string) => void;
  onRestore: (checkpointId: string) => void;
  onInspectInEditor?: (chapterNumber: number, firstParagraphIdx: number) => void;
}) {
  const [selectedHunkIds, setSelectedHunkIds] = useState<string[]>(() =>
    proposal.payload.target === "chapter" ? proposal.payload.hunks.map((h) => h.id) : [],
  );
  const [expanded, setExpanded] = useState(proposal.status === "pending");

  const toggleHunk = (id: string) => {
    setSelectedHunkIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const targetBadge =
    proposal.payload.target === "chapter"
      ? `第 ${proposal.payload.chapterNumber} 章正文`
      : proposal.payload.target === "chapter_beats"
        ? `第 ${proposal.payload.chapterNumber} 章细纲`
        : proposal.payload.target === "world_bible"
          ? "世界观 world.md"
          : proposal.payload.target === "style_guide"
            ? "文风手册"
            : `设定档案 · ${proposal.payload.entityLabel}`;

  const statusBadge =
    proposal.status === "applied"
      ? { text: "已应用", cls: "bg-emerald-500/15 text-emerald-700" }
      : proposal.status === "rejected"
        ? { text: "已拒绝", cls: "bg-stone-500/15 text-stone-500" }
        : proposal.status === "superseded"
          ? { text: "已撤销", cls: "bg-amber-500/15 text-amber-700" }
          : { text: "待审批", cls: "bg-sky-500/15 text-sky-700" };

  return (
    <div
      data-testid={`chat-proposal-${proposal.id}`}
      className={`mt-2 overflow-hidden rounded-xl border text-xs ${
        proposal.status === "pending"
          ? "border-amber-400/80 bg-amber-500/[0.04]"
          : `${palette.border} ${palette.bg}`
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
          )}
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span className="truncate">{proposal.summary}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <span className="rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px] font-medium">
            {targetBadge}
          </span>
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}>
            {statusBadge.text}
          </span>
        </div>
      </div>

      {expanded && (
        <div className={`space-y-2 border-t px-3 py-2.5 ${palette.border}`}>
          {proposal.payload.target === "chapter" ? (
            <div className="space-y-2">
              {proposal.payload.beforeTitle !== proposal.payload.afterTitle && (
                <div className="rounded-lg border border-amber-300/60 bg-amber-500/5 px-2.5 py-1.5 text-[11px]">
                  <span className="font-semibold">标题变更：</span>
                  <span className="line-through opacity-65">{proposal.payload.beforeTitle}</span>
                  {" → "}
                  <span className="font-semibold text-emerald-700">
                    {proposal.payload.afterTitle}
                  </span>
                </div>
              )}
              {proposal.payload.hunks.map((hunk) => {
                const checked = selectedHunkIds.includes(hunk.id);
                const spans =
                  hunk.mode === "replace"
                    ? computeInlineDiff(hunk.beforeText, hunk.afterText)
                    : hunk.mode === "delete"
                      ? [{ kind: "del" as const, text: hunk.beforeText }]
                      : [{ kind: "ins" as const, text: hunk.afterText }];
                return (
                  <div
                    key={hunk.id}
                    className={`rounded-lg border p-2 ${palette.border} ${palette.card}`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                        {proposal.status === "pending" && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleHunk(hunk.id)}
                            className="h-3.5 w-3.5 rounded accent-amber-600"
                          />
                        )}
                        <span className="font-mono text-[10px] text-amber-700">
                          P{hunk.paragraphStart + 1}
                          {hunk.paragraphEnd > hunk.paragraphStart
                            ? `–P${hunk.paragraphEnd + 1}`
                            : ""}
                        </span>
                        <span className="opacity-75">
                          {hunk.mode === "replace"
                            ? "替换"
                            : hunk.mode === "insert_after"
                              ? "段后插入"
                              : "删除"}
                        </span>
                      </label>
                      {hunk.reason && (
                        <span className={`truncate text-[10px] ${palette.muted}`}>
                          {hunk.reason}
                        </span>
                      )}
                    </div>
                    <div className="reader-serif max-h-44 overflow-y-auto whitespace-pre-wrap rounded bg-stone-500/5 p-2 text-[12px] leading-6">
                      {spans.map((sp, idx) =>
                        sp.kind === "same" ? (
                          <span key={idx}>{sp.text}</span>
                        ) : sp.kind === "del" ? (
                          <del
                            key={idx}
                            className="rounded bg-rose-500/20 px-0.5 text-rose-700 line-through"
                          >
                            {sp.text}
                          </del>
                        ) : (
                          <ins
                            key={idx}
                            className="rounded bg-emerald-500/20 px-0.5 text-emerald-800 no-underline"
                          >
                            {sp.text}
                          </ins>
                        ),
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-stone-500/5 p-2 font-mono text-[11px] leading-5">
              {proposal.payload.target === "world_bible" ||
              proposal.payload.target === "style_guide"
                ? proposal.payload.afterText.slice(0, 1400)
                : proposal.payload.afterJson.slice(0, 1400)}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            {proposal.status === "pending" &&
              proposal.payload.target === "chapter" &&
              onInspectInEditor && (
                <button
                  type="button"
                  onClick={() => {
                    if (proposal.payload.target !== "chapter") return;
                    const firstP = proposal.payload.hunks[0]?.paragraphStart ?? 0;
                    onInspectInEditor(proposal.payload.chapterNumber, firstP);
                  }}
                  className={`mr-auto inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:border-amber-400 hover:bg-amber-500/10 ${palette.border}`}
                >
                  <FileDiff className="h-3 w-3 text-amber-600" />
                  正文内 Diff
                </button>
              )}
            {proposal.status === "pending" && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onReject(proposal.id)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-stone-500/10 disabled:opacity-45 ${palette.border}`}
                >
                  <X className="h-3 w-3" />
                  拒绝
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    (proposal.payload.target === "chapter" && selectedHunkIds.length === 0)
                  }
                  onClick={() =>
                    onApply(
                      proposal.id,
                      proposal.payload.target === "chapter" ? selectedHunkIds : undefined,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                >
                  {busy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  审批并应用
                </button>
              </>
            )}

            {proposal.status === "applied" && proposal.checkpointId && !checkpoint?.restoredAt && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onRestore(proposal.checkpointId!)}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-500/20 disabled:opacity-45"
              >
                <RotateCcw className="h-3 w-3" />
                撤销本次修改
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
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
  const [streamingTools, setStreamingTools] = useState<
    Array<{
      id: string;
      name: string;
      argumentsSummary: string;
      done: boolean;
      ok?: boolean;
      resultSummary?: string;
      durationMs?: number;
    }>
  >([]);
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
      api.getChatModels(slug).catch(() => ({ defaultRoute: null, options: [] as ChatModelOption[] })),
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

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    const items: MentionCandidate[] = [
      {
        key: "file:world_bible",
        group: "项目设定",
        label: "世界观设定 (world.md)",
        ref: { kind: "file", fileKey: "world_bible", label: "世界观设定" },
      },
      {
        key: "file:style_guide",
        group: "项目设定",
        label: "文风手册 (style-guide.md)",
        ref: { kind: "file", fileKey: "style_guide", label: "文风手册" },
      },
      {
        key: "out:book",
        group: "大纲细纲",
        label: "全书总纲",
        ref: { kind: "outline", scope: "book", label: "全书总纲" },
      },
      {
        key: `out:ch:${activeChapterNumber}`,
        group: "大纲细纲",
        label: `第 ${activeChapterNumber} 章细纲`,
        ref: {
          kind: "outline",
          scope: "chapter",
          chapterNumber: activeChapterNumber,
          label: `第${activeChapterNumber}章细纲`,
        },
      },
    ];

    for (const ch of chapters) {
      items.push({
        key: `ch:${ch.chapterNumber}`,
        group: "章节正文",
        label: `第${ch.chapterNumber}章 ${ch.title}`,
        sublabel: `${ch.wordCount}字`,
        ref: { kind: "chapter", chapterNumber: ch.chapterNumber, label: ch.title },
      });
    }

    if (memoryData) {
      for (const c of memoryData.characters.slice(0, 40)) {
        items.push({
          key: `char:${c.id}`,
          group: "人物档案",
          label: c.name,
          sublabel: `${c.role} · ${c.status}`,
          ref: { kind: "character", characterId: c.id, name: c.name },
        });
      }
      for (const f of (memoryData.worldLedger?.factions ?? []).slice(0, 20)) {
        items.push({
          key: `fac:${f.id}`,
          group: "势力格局",
          label: f.name,
          sublabel: f.stance,
          ref: { kind: "faction", factionId: f.id, name: f.name },
        });
      }
      for (const fsItem of memoryData.foreshadowing
        .filter((f) => f.status !== "resolved")
        .slice(0, 20)) {
        items.push({
          key: `fs:${fsItem.id}`,
          group: "未回收伏笔",
          label: fsItem.summary.slice(0, 28),
          sublabel: `第${fsItem.plantedChapter}章埋设`,
          ref: {
            kind: "foreshadowing",
            foreshadowingId: fsItem.id,
            label: fsItem.summary.slice(0, 18),
          },
        });
      }
      for (const fact of (memoryData.canonicalFacts ?? [])
        .filter((f) => f.status === "active")
        .slice(0, 20)) {
        items.push({
          key: `fact:${fact.id}`,
          group: "硬事实",
          label: fact.fact.slice(0, 28),
          sublabel: fact.category,
          ref: { kind: "fact", factId: fact.id, label: fact.fact.slice(0, 18) },
        });
      }
    }

    const q = mentionQuery.trim().toLowerCase();
    if (!q) return items.slice(0, 18);
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q) ||
          (it.sublabel?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 14);
  }, [chapters, activeChapterNumber, memoryData, mentionQuery]);

  const addContextRef = (ref: ChatContextRef) => {
    const key = contextRefKey(ref);
    setContextRefs((prev) => (prev.some((r) => contextRefKey(r) === key) ? prev : [...prev, ref]));
    // Strip trailing "@query" from textarea if triggered via typing
    setInputText((prev) => prev.replace(/(?:^|\s)@[^\s@]*$/, (m) => (m.startsWith(" ") ? " " : "")));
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

  return (
    <div
      data-testid="ide-chat-panel"
      className="flex h-full min-h-0 flex-col"
    >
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
          <div className={`inline-flex rounded-lg border p-0.5 text-[11px] ${palette.border}`}>
            {MODE_META.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={streaming}
                onClick={() => setMode(m.id)}
                title={m.desc}
                className={`rounded-md px-2 py-0.5 font-semibold transition ${
                  mode === m.id
                    ? "bg-stone-900 text-white"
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
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 text-xs">
        {loadingSession ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin text-amber-600" />
          </div>
        ) : !activeSession || activeSession.messages.length === 0 ? (
          <div className={`space-y-3 rounded-xl border border-dashed p-4 ${palette.border}`}>
            <div className="flex items-center gap-2 font-semibold">
              <Sparkles className="h-4 w-4 text-amber-600" />
              <span>墨工坊 AI 写作副驾驶</span>
            </div>
            <p className={`leading-relaxed ${palette.muted}`}>
              输入 <kbd className="rounded border px-1 font-mono text-[10px]">@</kbd>{" "}
              引用任意章节、人物、势力、硬事实或伏笔。AI 可主动检索全书防吃书，所有正文与设定改动均生成红绿 Diff 提案供你审批落盘。
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                `检查第 ${activeChapterNumber} 章的节奏和伏笔衔接`,
                `润色第 ${activeChapterNumber} 章对话，让人物更有辨识度`,
                "帮我查一下主角目前随身带了哪些关键物品",
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setInputText(prompt);
                    textareaRef.current?.focus();
                  }}
                  className={`rounded-lg border px-2 py-1 text-left text-[11px] transition hover:border-amber-400 hover:bg-amber-500/5 ${palette.border}`}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          activeSession.messages.map((msg) => (
            <div
              key={msg.id}
              className={`space-y-1.5 ${msg.role === "user" ? "flex flex-col items-end" : ""}`}
            >
              {msg.role === "user" ? (
                <div className="max-w-[92%] space-y-1.5 rounded-2xl rounded-tr-sm bg-stone-900 px-3 py-2 text-white">
                  {msg.contextRefs && msg.contextRefs.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {msg.contextRefs.map((ref) => (
                        <span
                          key={contextRefKey(ref)}
                          className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-medium text-amber-200"
                        >
                          {formatContextRefLabel(ref)}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                </div>
              ) : (
                <div className={`w-full rounded-2xl rounded-tl-sm border p-3 ${palette.border} ${palette.bg}`}>
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                      <Bot className="h-3.5 w-3.5" />
                      AI 副驾驶
                      {msg.model && <span className={`font-normal ${palette.muted}`}>· {msg.model}</span>}
                    </span>
                    {msg.usage && (
                      <span className={palette.muted}>
                        {(msg.usage.promptTokens + msg.usage.completionTokens).toLocaleString()} tok
                      </span>
                    )}
                  </div>

                  {msg.degradedReason && (
                    <div className="mb-2 flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-800">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{msg.degradedReason}</span>
                    </div>
                  )}

                  {msg.reasoning && (
                    <details className={`mb-2 rounded-lg border px-2 py-1 text-[11px] ${palette.border}`}>
                      <summary className={`cursor-pointer font-medium ${palette.muted}`}>
                        查看思考过程（{msg.reasoning.length} 字）
                      </summary>
                      <div className={`mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap ${palette.muted}`}>
                        {msg.reasoning}
                      </div>
                    </details>
                  )}

                  {msg.toolTraces && msg.toolTraces.length > 0 && (
                    <div className="mb-2 space-y-1">
                      {msg.toolTraces.map((tr: ChatToolCallTrace) => (
                        <div
                          key={tr.id}
                          className={`flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${palette.border} ${palette.card}`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-1 truncate">
                            {tr.ok ? (
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                            ) : (
                              <AlertTriangle className="h-3 w-3 shrink-0 text-rose-600" />
                            )}
                            <span className="font-mono text-[10px] opacity-75">{tr.name}</span>
                            <span className="truncate font-medium">{tr.resultSummary}</span>
                          </span>
                          <span className={`shrink-0 text-[10px] ${palette.muted}`}>
                            {tr.durationMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="whitespace-pre-wrap leading-6">{msg.content}</div>

                  {msg.proposalIds?.map((pid) => {
                    const prop = proposalMap.get(pid);
                    if (!prop) return null;
                    return (
                      <ProposalApprovalCard
                        key={prop.id}
                        proposal={prop}
                        checkpoint={prop.checkpointId ? checkpointMap.get(prop.checkpointId) : undefined}
                        busy={
                          proposalBusyId === prop.id ||
                          (Boolean(prop.checkpointId) && proposalBusyId === prop.checkpointId)
                        }
                        palette={palette}
                        onApply={(id, hunks) => void handleApplyProposal(id, hunks)}
                        onReject={(id) => void handleRejectProposal(id)}
                        onRestore={(cid) => void handleRestoreCheckpoint(cid)}
                        onInspectInEditor={onInspectProposalInEditor}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}

        {/* Slash Command Action Cards */}
        {slashCards.map((card) => (
          <div
            key={card.id}
            data-testid={`ide-slash-card-${card.id}`}
            className={`w-full space-y-2 rounded-2xl border p-3 ${
              card.status === "error"
                ? "border-rose-300 bg-rose-500/5"
                : "border-amber-400/70 bg-amber-500/[0.04]"
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                <Terminal className="h-3.5 w-3.5 text-amber-600" />
                {card.title}
              </span>
              <span className="rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px] font-medium">
                {card.badge}
              </span>
            </div>
            <div className="max-h-56 overflow-y-auto whitespace-pre-wrap leading-6">
              {card.body}
            </div>
            {card.continuationText && onAppendContinuation && (
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  disabled={card.appended}
                  onClick={() => {
                    onAppendContinuation(card.continuationText!);
                    setSlashCards((prev) =>
                      prev.map((c) => (c.id === card.id ? { ...c, appended: true } : c)),
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {card.appended ? (
                    <>
                      <Check className="h-3 w-3" />
                      已追加至本章末尾
                    </>
                  ) : (
                    <>
                      <Plus className="h-3 w-3" />
                      追加到本章末尾
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        ))}

        {slashBusy && (
          <div className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs ${palette.border} ${palette.bg}`}>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
            <span>正在执行斜杠命令…</span>
          </div>
        )}

        {/* Live Streaming Assistant Bubble */}
        {streaming && (
          <div className={`w-full rounded-2xl rounded-tl-sm border border-amber-400/70 p-3 ${palette.bg}`}>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-700">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>AI 正在思考与检索…</span>
            </div>

            {streamingDegraded && (
              <div className="mb-2 rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] text-amber-800">
                {streamingDegraded}
              </div>
            )}

            {streamingThinking && (
              <div className={`mb-2 max-h-24 overflow-y-auto rounded bg-stone-500/5 p-2 text-[11px] ${palette.muted}`}>
                {streamingThinking}
              </div>
            )}

            {streamingTools.length > 0 && (
              <div className="mb-2 space-y-1">
                {streamingTools.map((t) => (
                  <div
                    key={t.id}
                    className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${palette.border} ${palette.card}`}
                  >
                    {t.done ? (
                      t.ok ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="h-3 w-3 shrink-0 text-rose-600" />
                      )
                    ) : (
                      <Wrench className="h-3 w-3 shrink-0 animate-pulse text-amber-600" />
                    )}
                    <span className="font-mono text-[10px] opacity-75">{t.name}</span>
                    <span className="truncate">
                      {t.done ? t.resultSummary : t.argumentsSummary}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {streamingText && (
              <div className="whitespace-pre-wrap leading-6">{streamingText}</div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-rose-300 bg-rose-500/10 px-3 py-2 text-rose-700">
            {errorMsg}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Composer Footer with @ Mention & / Slash Command Popovers */}
      <div className={`relative border-t p-2.5 ${palette.border} ${palette.card}`}>
        {/* / Slash Command Picker Popover */}
        {slashOpen && (
          <div
            data-testid="ide-slash-popover"
            className={`absolute inset-x-2.5 bottom-full z-30 mb-1.5 max-h-64 overflow-y-auto rounded-xl border p-1.5 shadow-xl ${palette.border} ${palette.card}`}
          >
            <div className={`flex items-center justify-between px-2 py-1 text-[10px] ${palette.muted}`}>
              <span>斜杠快捷命令（↑↓ 选择，Enter 填入）</span>
              <button
                type="button"
                onClick={() => setSlashOpen(false)}
                className="hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            {slashCandidates.length === 0 ? (
              <p className={`px-2 py-2 text-xs ${palette.muted}`}>没有匹配的斜杠命令</p>
            ) : (
              slashCandidates.map((cmd, idx) => (
                <button
                  key={cmd.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickSlashCommand(cmd);
                  }}
                  className={`flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                    idx === slashIdx
                      ? "bg-amber-500/15 font-semibold text-amber-900"
                      : "hover:bg-stone-500/10"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] font-bold text-amber-700">
                        {cmd.usage}
                      </span>
                      <span className="truncate font-medium">{cmd.label}</span>
                    </div>
                    <p className={`truncate text-[10px] font-normal ${palette.muted}`}>
                      {cmd.description}
                    </p>
                  </div>
                  <span className="shrink-0 rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px]">
                    {cmd.badge}
                  </span>
                </button>
              ))
            )}
          </div>
        )}

        {/* @ Mention Picker Popover */}
        {mentionOpen && (
          <div
            data-testid="ide-mention-popover"
            className={`absolute inset-x-2.5 bottom-full z-30 mb-1.5 max-h-60 overflow-y-auto rounded-xl border p-1.5 shadow-xl ${palette.border} ${palette.card}`}
          >
            <div className={`flex items-center justify-between px-2 py-1 text-[10px] ${palette.muted}`}>
              <span>选择要挂载的 @上下文（↑↓ 选择，Enter 确认）</span>
              <button
                type="button"
                onClick={() => setMentionOpen(false)}
                className="hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            {mentionCandidates.length === 0 ? (
              <p className={`px-2 py-2 text-xs ${palette.muted}`}>没有匹配的章节或实体</p>
            ) : (
              mentionCandidates.map((cand, idx) => (
                <button
                  key={cand.key}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addContextRef(cand.ref);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                    idx === mentionIdx
                      ? "bg-amber-500/15 font-semibold text-amber-800"
                      : "hover:bg-stone-500/10"
                  }`}
                >
                  <span className="truncate">{cand.label}</span>
                  <span className={`shrink-0 text-[10px] ${palette.muted}`}>
                    {cand.group}
                    {cand.sublabel ? ` · ${cand.sublabel}` : ""}
                  </span>
                </button>
              ))
            )}
          </div>
        )}

        {/* Attached @ Context Chips */}
        {contextRefs.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1">
            {contextRefs.map((ref) => {
              const key = contextRefKey(ref);
              return (
                <span
                  key={key}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                >
                  <span className="max-w-[160px] truncate">{formatContextRefLabel(ref)}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setContextRefs((prev) => prev.filter((r) => contextRefKey(r) !== key))
                    }
                    aria-label="移除上下文引用"
                    className="rounded hover:bg-amber-500/20"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={3}
          value={inputText}
          onChange={(e) => {
            const val = e.target.value;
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
          }}
          onKeyDown={(e) => {
            if (slashOpen && slashCandidates.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSlashIdx((i) => (i + 1) % slashCandidates.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSlashIdx((i) => (i - 1 + slashCandidates.length) % slashCandidates.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                const picked = slashCandidates[slashIdx];
                if (picked) pickSlashCommand(picked);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setSlashOpen(false);
                return;
              }
            }
            if (mentionOpen && mentionCandidates.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setMentionIdx((i) => (i + 1) % mentionCandidates.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                const picked = mentionCandidates[mentionIdx];
                if (picked) addContextRef(picked.ref);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMentionOpen(false);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder="直接与 AI 讨论或改稿… 输入 @ 引用上下文，或输入 / 召唤快捷命令（Enter 发送）"
          className={`w-full resize-none rounded-xl border px-3 py-2 text-xs leading-5 focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
        />

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setSlashOpen(false);
                setMentionOpen((v) => !v);
                setMentionQuery("");
                setMentionIdx(0);
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-stone-500/10 ${palette.border}`}
            >
              <AtSign className="h-3 w-3 text-amber-600" />
              上下文
            </button>
            <button
              type="button"
              onClick={() => {
                setMentionOpen(false);
                setSlashOpen((v) => !v);
                setSlashQuery("");
                setSlashIdx(0);
              }}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-stone-500/10 ${palette.border}`}
              title="打开斜杠快捷命令（/check, /eval, /continue, /outline, /resync, /revise）"
            >
              <Terminal className="h-3 w-3 text-amber-600" />
              / 命令
            </button>
          </div>

          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
            >
              <Square className="h-3 w-3 fill-current" />
              停止
            </button>
          ) : (
            <button
              type="button"
              disabled={!inputText.trim() || !activeSession}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-45"
            >
              <Send className="h-3 w-3" />
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  );
});
