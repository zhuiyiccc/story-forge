import { useEffect, useRef, useState } from "react";
import {
  Check,
  Cpu,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { api } from "../../api";
import type { ChatModelOption, DraftRefineHunkData } from "../../types";
import { applyDraftRefineHunks } from "../../utils/applyDraftHunks";

export interface DraftChatEntry {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  selectedSnippet?: string;
  hunks?: DraftRefineHunkData[];
  wordDelta?: number;
  applied?: boolean;
  /** Snapshot right before this message's hunks were applied, for one-click undo */
  beforeApplyBody?: string;
}

const QUICK_PROMPTS = [
  { label: "压缩节奏", prompt: "把拖沓和重复解释的句子压紧，保留核心动作、潜台词和关键事实。" },
  { label: "打磨对白", prompt: "把僵硬或像在讲道理的人物对话改得更口语自然，贴合各自性格与潜台词。" },
  { label: "强化结尾", prompt: "打磨最后两段，增强情绪余韵或悬念钩子，让读者想接着看下一章。" },
  { label: "先诊断不改", prompt: "先帮我挑出这一章最影响读感的 2–3 处问题，先讨论暂不改动正文。" },
] as const;

function readStoredChat(storageKey: string): DraftChatEntry[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DraftChatEntry[]).slice(-30) : [];
  } catch {
    return [];
  }
}

export function clearStoredDraftChat(slug: string, chapterNumber: number): void {
  try {
    localStorage.removeItem(`sf_final_chat_${slug}_${chapterNumber}`);
  } catch {
    // ignore storage errors
  }
}

export interface DraftRefineChatPanelProps {
  slug: string;
  chapterNumber: number;
  chapterTitle: string;
  body: string;
  selectedText: string;
  selectionStart?: number;
  selectionEnd?: number;
  disabled?: boolean;
  onClearSelection?: () => void;
  onApplyBody: (nextBody: string) => void;
}

export function DraftRefineChatPanel({
  slug,
  chapterNumber,
  chapterTitle,
  body,
  selectedText,
  selectionStart,
  selectionEnd,
  disabled,
  onClearSelection,
  onApplyBody,
}: DraftRefineChatPanelProps) {
  const storageKey = `sf_final_chat_${slug}_${chapterNumber}`;
  const [entries, setEntries] = useState<DraftChatEntry[]>(() => readStoredChat(storageKey));
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<ChatModelOption[]>([]);
  const [selectedModelId, setSelectedModelId] = useState("default");
  const [checkedHunksByMsg, setCheckedHunksByMsg] = useState<Record<string, Record<string, boolean>>>({});
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setEntries(readStoredChat(storageKey));
    setError(null);
  }, [storageKey]);

  useEffect(() => {
    try {
      if (entries.length > 0) {
        // Persist chat without bulky beforeApplyBody snapshots to avoid quota issues
        const compact = entries.slice(-24).map(({ beforeApplyBody: _snap, ...rest }) => rest);
        localStorage.setItem(storageKey, JSON.stringify(compact));
      } else {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // ignore storage errors
    }
  }, [storageKey, entries]);

  useEffect(() => {
    let cancelled = false;
    api
      .getChatModels(slug)
      .then((res) => {
        if (!cancelled) setModelOptions(res.options);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [entries.length, sending]);

  const activeSelected = selectedText.trim();

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending || disabled || !body.trim()) return;

    const userEntry: DraftChatEntry = {
      id: `u_${Date.now().toString(36)}`,
      role: "user",
      content: text,
      ...(activeSelected.length >= 2 ? { selectedSnippet: activeSelected.slice(0, 80) } : {}),
    };
    const nextHistory = [...entries, userEntry];
    setEntries(nextHistory);
    if (!overrideText) setInput("");
    setSending(true);
    setError(null);

    try {
      const chosenOption =
        selectedModelId !== "default"
          ? modelOptions.find((o) => o.id === selectedModelId)
          : undefined;
      const res = await api.refineDraftChat(slug, {
        chapterNumber,
        title: chapterTitle,
        body,
        messages: nextHistory.slice(-12).map((m) => ({ role: m.role, content: m.content })),
        ...(activeSelected.length >= 2
          ? {
              selectedText,
              selectionStart,
              selectionEnd,
            }
          : {}),
        ...(chosenOption ? { modelOverride: chosenOption.route } : {}),
      });

      const assistantId = `a_${Date.now().toString(36)}`;
      const assistantEntry: DraftChatEntry = {
        id: assistantId,
        role: "assistant",
        content: res.reply,
        model: res.model,
        hunks: res.hunks,
        wordDelta: res.wordCountAfter - res.wordCountBefore,
        applied: false,
      };
      setEntries((prev) => [...prev, assistantEntry]);
      if (res.hunks.length > 0) {
        const initChecks: Record<string, boolean> = {};
        for (const h of res.hunks) initChecks[h.id] = true;
        setCheckedHunksByMsg((prev) => ({ ...prev, [assistantId]: initChecks }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleApplyEntry = (entry: DraftChatEntry) => {
    if (!entry.hunks || entry.hunks.length === 0) return;
    setError(null);
    const checks = checkedHunksByMsg[entry.id];
    const acceptedIds = checks
      ? new Set(Object.entries(checks).filter(([, on]) => on).map(([id]) => id))
      : undefined;
    if (acceptedIds && acceptedIds.size === 0) {
      setError("请至少勾选一处修改建议再应用。");
      return;
    }
    const res = applyDraftRefineHunks(body, entry.hunks, acceptedIds);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const snapshotBefore = body;
    onApplyBody(res.nextBody);
    setEntries((prev) =>
      prev.map((m) =>
        m.id === entry.id ? { ...m, applied: true, beforeApplyBody: snapshotBefore } : m,
      ),
    );
  };

  const handleUndoEntry = (entry: DraftChatEntry) => {
    if (!entry.beforeApplyBody) return;
    onApplyBody(entry.beforeApplyBody);
    setEntries((prev) =>
      prev.map((m) =>
        m.id === entry.id ? { ...m, applied: false, beforeApplyBody: undefined } : m,
      ),
    );
  };

  const toggleHunk = (msgId: string, hunkId: string) => {
    setCheckedHunksByMsg((prev) => {
      const current = prev[msgId] ?? {};
      const wasChecked = current[hunkId] ?? true;
      return {
        ...prev,
        [msgId]: { ...current, [hunkId]: !wasChecked },
      };
    });
  };

  return (
    <aside
      aria-label="AI 对话精修"
      className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-stone-200 bg-[#faf8f4] lg:h-[calc(60vh+36px)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-stone-200 bg-white px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageSquare className="h-4 w-4 shrink-0 text-amber-700" />
          <span className="truncate text-xs font-bold text-stone-900">AI 对话精修</span>
        </div>
        <div className="flex items-center gap-1.5">
          {modelOptions.length > 0 && (
            <label className="inline-flex items-center gap-1 text-[11px] text-stone-500">
              <Cpu className="h-3 w-3 shrink-0 text-stone-400" />
              <select
                aria-label="对话精修模型"
                value={selectedModelId}
                disabled={sending || disabled}
                onChange={(e) => setSelectedModelId(e.target.value)}
                className="max-w-[140px] truncate rounded-md border border-stone-200 bg-white px-1.5 py-0.5 text-[11px] text-stone-700"
              >
                <option value="default">默认精修模型</option>
                {modelOptions
                  .filter((o) => o.id !== "default")
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {entries.length > 0 && (
            <button
              type="button"
              disabled={sending}
              onClick={() => {
                setEntries([]);
                setError(null);
              }}
              aria-label="清空精修对话"
              title="清空精修对话"
              className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Quick Prompts */}
      <div className="flex flex-wrap gap-1 border-b border-stone-200/80 bg-white/80 px-3 py-2">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q.label}
            type="button"
            disabled={sending || disabled}
            onClick={() => void handleSend(q.prompt)}
            className="rounded-full border border-stone-200 bg-[#faf8f4] px-2 py-0.5 text-[11px] font-medium text-stone-700 transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900 disabled:opacity-40"
          >
            {q.label}
          </button>
        ))}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3 text-xs">
        {entries.length === 0 && (
          <div className="rounded-xl border border-dashed border-stone-300 bg-white/80 p-3.5 leading-5 text-stone-600">
            <p className="font-semibold text-stone-800">直接用自然语言指挥 AI 改稿</p>
            <p className="mt-1">
              可整章讨论或局部精修（支持多轮来回调整），也可以先在左侧划选一段再提问。AI 会给出段落级 Diff，你确认后才改动正文。
            </p>
            <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-stone-500">
              <li>“把第 2 段和第 3 段节奏压紧，删去心理独白”</li>
              <li>“让林霜这段语气更冷淡克制，别直接摊牌”</li>
              <li>“结尾两段不够钩人，给我换个带悬念的收尾”</li>
            </ul>
          </div>
        )}

        {entries.map((entry) => (
          <div
            key={entry.id}
            className={
              entry.role === "user"
                ? "ml-6 rounded-xl bg-stone-900 px-3 py-2 text-white"
                : "mr-2 space-y-2 rounded-xl border border-stone-200 bg-white p-3 text-stone-800"
            }
          >
            {entry.role === "user" && entry.selectedSnippet && (
              <div className="mb-1.5 rounded bg-white/10 px-2 py-1 text-[11px] text-amber-200">
                选中片段：{entry.selectedSnippet}
                {entry.selectedSnippet.length >= 80 ? "…" : ""}
              </div>
            )}
            <p className="whitespace-pre-wrap leading-5">{entry.content}</p>
            {entry.role === "assistant" && entry.model && (
              <div className="text-[10px] text-stone-400">模型：{entry.model}</div>
            )}

            {entry.role === "assistant" && entry.hunks && entry.hunks.length > 0 && (
              <div className="space-y-2 rounded-lg border border-stone-200 bg-[#faf8f4] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-stone-800">
                    <Sparkles className="h-3 w-3 text-amber-700" />
                    修改建议（{entry.hunks.length} 处）
                  </span>
                  {typeof entry.wordDelta === "number" && (
                    <span className="font-mono text-stone-500">
                      {entry.wordDelta >= 0 ? `+${entry.wordDelta}` : entry.wordDelta} 字
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {entry.hunks.map((h) => {
                    const checked = checkedHunksByMsg[entry.id]?.[h.id] ?? true;
                    const paraLabel =
                      h.paragraphStart === h.paragraphEnd
                        ? `第 ${h.paragraphStart + 1} 段`
                        : `第 ${h.paragraphStart + 1}–${h.paragraphEnd + 1} 段`;
                    const modeLabel =
                      h.mode === "delete" ? "删除" : h.mode === "insert_after" ? "段后插入" : "替换";
                    return (
                      <div
                        key={h.id}
                        className="rounded-lg border border-stone-200/90 bg-white p-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-1.5 font-medium text-stone-800">
                            {entry.hunks!.length > 1 && !entry.applied && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleHunk(entry.id, h.id)}
                              />
                            )}
                            <span>
                              {paraLabel} · {modeLabel}
                            </span>
                          </label>
                          {h.reason && <span className="truncate text-stone-500">{h.reason}</span>}
                        </div>
                        {h.mode !== "insert_after" && h.beforeText && (
                          <div className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap rounded border-l-2 border-rose-400 bg-rose-50/70 px-2 py-1 leading-5 text-rose-900">
                            - {h.beforeText}
                          </div>
                        )}
                        {h.mode !== "delete" && h.afterText && (
                          <div className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap rounded border-l-2 border-emerald-500 bg-emerald-50/70 px-2 py-1 leading-5 text-emerald-950">
                            + {h.afterText}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {entry.applied ? (
                    <>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                        <Check className="h-3.5 w-3.5" />
                        已应用到正文
                      </span>
                      {entry.beforeApplyBody && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => handleUndoEntry(entry)}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                        >
                          <Undo2 className="h-3 w-3" />
                          撤销此次应用
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled || sending}
                      onClick={() => handleApplyEntry(entry)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      应用到正文
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div className="mr-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />
            AI 正在阅读全文并生成精修建议…
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
            {error}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="border-t border-stone-200 bg-white p-2.5">
        {activeSelected.length >= 2 && (
          <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] text-amber-900 ring-1 ring-amber-200">
            <span className="truncate">已聚焦左侧选中片段（{activeSelected.length} 字）</span>
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                aria-label="取消选中片段聚焦"
                title="取消聚焦"
                className="shrink-0 rounded p-0.5 hover:bg-amber-100"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            disabled={sending || disabled}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                !sending &&
                !disabled
              ) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="输入修改想法或提问…（Enter 发送，Shift+Enter 换行）"
            aria-label="精修对话输入框"
            className="min-h-[42px] flex-1 resize-none rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs leading-5 text-stone-800 focus:border-amber-600 focus:outline-none disabled:bg-stone-50"
          />
          <button
            type="button"
            disabled={sending || disabled || !input.trim() || !body.trim()}
            onClick={() => void handleSend()}
            aria-label="发送精修指令"
            title="发送精修指令"
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-amber-700 px-3 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            发送
          </button>
        </div>
      </div>
    </aside>
  );
}
