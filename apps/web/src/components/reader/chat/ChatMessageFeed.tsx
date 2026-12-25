import type { RefObject } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Loader2,
  Plus,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import type {
  ChatCheckpoint,
  ChatProposal,
  ChatSession,
  ChatToolCallTrace,
} from "../../../types";
import type { ReaderPalette } from "../readerTheme";
import {
  contextRefKey,
  formatContextRefLabel,
  type SlashCardEntry,
  type StreamingToolState,
} from "./chatHelpers";
import { ProposalApprovalCard } from "./ProposalApprovalCard";

export interface ChatMessageFeedProps {
  loadingSession: boolean;
  activeSession: ChatSession | null;
  activeChapterNumber: number;
  palette: ReaderPalette;
  proposalMap: Map<string, ChatProposal>;
  checkpointMap: Map<string, ChatCheckpoint>;
  proposalBusyId: string | null;
  slashCards: SlashCardEntry[];
  slashBusy: boolean;
  streaming: boolean;
  streamingText: string;
  streamingThinking: string;
  streamingTools: StreamingToolState[];
  streamingDegraded: string | null;
  errorMsg: string | null;
  messagesEndRef: RefObject<HTMLDivElement | null>;
  onSelectQuickPrompt: (prompt: string) => void;
  onApplyProposal: (proposalId: string, acceptedHunkIds?: string[]) => void;
  onRejectProposal: (proposalId: string) => void;
  onRestoreCheckpoint: (checkpointId: string) => void;
  onInspectProposalInEditor?: (chapterNumber: number, firstParagraphIdx: number) => void;
  onAppendSlashContinuation?: (cardId: string, text: string) => void;
}

export function ChatMessageFeed({
  loadingSession,
  activeSession,
  activeChapterNumber,
  palette,
  proposalMap,
  checkpointMap,
  proposalBusyId,
  slashCards,
  slashBusy,
  streaming,
  streamingText,
  streamingThinking,
  streamingTools,
  streamingDegraded,
  errorMsg,
  messagesEndRef,
  onSelectQuickPrompt,
  onApplyProposal,
  onRejectProposal,
  onRestoreCheckpoint,
  onInspectProposalInEditor,
  onAppendSlashContinuation,
}: ChatMessageFeedProps) {
  return (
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
                onClick={() => onSelectQuickPrompt(prompt)}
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
              <div
                data-testid="chat-user-bubble"
                className={`max-w-[92%] space-y-1.5 rounded-2xl rounded-tr-sm px-3 py-2 ${palette.elevatedSurface}`}
              >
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
                  <span className={`inline-flex items-center gap-1 font-semibold ${palette.accentText}`}>
                    <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                    AI 副驾驶
                    {msg.model && <span className={`font-normal ${palette.muted}`}>· {msg.model}</span>}
                  </span>
                  {msg.usage && (
                    <span className={`tabular-nums ${palette.muted}`}>
                      {(msg.usage.promptTokens + msg.usage.completionTokens).toLocaleString()} tok
                    </span>
                  )}
                </div>

                {msg.degradedReason && (
                  <div className="mb-2 flex items-start gap-1.5 rounded-lg bg-amber-500/12 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
                      onApply={onApplyProposal}
                      onReject={onRejectProposal}
                      onRestore={onRestoreCheckpoint}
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
            <span className={`inline-flex items-center gap-1 font-semibold ${palette.accentText}`}>
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              {card.title}
            </span>
            <span className="rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px] font-medium">
              {card.badge}
            </span>
          </div>
          <div className="max-h-56 overflow-y-auto whitespace-pre-wrap leading-6">
            {card.body}
          </div>
          {card.continuationText && onAppendSlashContinuation && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                disabled={card.appended}
                onClick={() => onAppendSlashContinuation(card.id, card.continuationText!)}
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
          <div className={`mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold ${palette.accentText}`}>
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>AI 正在思考与检索…</span>
          </div>

          {streamingDegraded && (
            <div className="mb-2 rounded-lg bg-amber-500/12 px-2 py-1 text-[11px] text-amber-800 dark:text-amber-300">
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
        <div className="rounded-xl border border-rose-400/70 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      <div ref={messagesEndRef} />
    </div>
  );
}
