import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
} from "lucide-react";
import type { PendingPickData, PickAnswerData } from "../../types";
import { confirmDialog } from "../../utils/appFeedback";
import { splitDraftParagraphs } from "../../utils/applyDraftHunks";
import { InlineRewriteModal } from "../reader/InlineRewriteModal";
import { DraftRefineChatPanel, clearStoredDraftChat } from "./DraftRefineChatPanel";
import { RedoGuidanceBox } from "./RedoGuidanceBox";

type FinalPick = Extract<PendingPickData, { kind: "final" }>;

const DECISION_LABELS = { fix: "已改正文", keep: "保留正文，改账本", ignore: "已忽略" } as const;

/** Unsaved edits survive a reload, but only while they belong to the same checked text. */
function readEdits(key: string, base: string): string {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as { base: string; text: string } | null;
    return saved?.base === base ? saved.text : base;
  } catch {
    return base;
  }
}

export function clearFinalDraftLocalState(slug: string, chapterNumber: number): void {
  try {
    localStorage.removeItem(`sf_final_draft_${slug}_${chapterNumber}`);
  } catch {
    // ignore storage errors
  }
  clearStoredDraftChat(slug, chapterNumber);
}

export interface FinalDraftCardProps {
  slug: string;
  pick: FinalPick;
  busy: boolean;
  onAnswer: (answer: PickAnswerData) => void;
}

export function FinalDraftCard({ slug, pick, busy, onAnswer }: FinalDraftCardProps) {
  const key = `sf_final_draft_${slug}_${pick.chapterNumber}`;
  const [text, setText] = useState(() => readEdits(key, pick.body));
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [showRedoBox, setShowRedoBox] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const edited = text.trim() !== pick.body.trim();
  const selected = selection ? text.slice(selection.start, selection.end) : "";
  const stats = useMemo(() => {
    const paras = splitDraftParagraphs(text);
    const words = text.replace(/\s+/g, "").length;
    return { paragraphs: paras.length, words };
  }, [text]);

  useEffect(() => {
    try {
      if (edited) localStorage.setItem(key, JSON.stringify({ base: pick.body, text }));
      else localStorage.removeItem(key);
    } catch {
      // Storage may be full or blocked; editing still works.
    }
  }, [key, edited, text, pick.body]);

  // Touch handles and scripts move a selection without the key or mouse events React's onSelect relies on.
  useEffect(() => {
    const onChange = () => {
      const el = areaRef.current;
      if (el && document.activeElement === el) setSelection({ start: el.selectionStart, end: el.selectionEnd });
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, []);

  const applyAiReplacement = (nextBody: string) => {
    if (nextBody === text) return;
    setUndoStack((prev) => [...prev.slice(-19), text]);
    setText(nextBody);
    setSelection(null);
  };

  const handleStepBack = async (to: "drafts" | "directions") => {
    if (edited) {
      const ok = await confirmDialog({
        title: to === "drafts" ? "退回到挑稿阶段？" : "退回到挑走向阶段？",
        message: "当前定稿框中有尚未保存的手动或 AI 精修改动，退回后这些修改会被丢弃。",
        confirmLabel: to === "drafts" ? "确认退回挑稿" : "确认退回挑走向",
        cancelLabel: "留在定稿",
        tone: "warning",
      });
      if (!ok) return;
    }
    clearFinalDraftLocalState(slug, pick.chapterNumber);
    onAnswer({ kind: "back", to });
  };

  const handleRedoDrafts = async (guidance: string) => {
    if (edited) {
      const ok = await confirmDialog({
        title: "放弃当前稿件并重写新稿？",
        message: "当前定稿框中的修改将被清空，AI 会根据你的新要求重新生成一批候选稿。",
        confirmLabel: "确认重写新稿",
        cancelLabel: "取消",
        tone: "warning",
      });
      if (!ok) return;
    }
    setShowRedoBox(false);
    clearFinalDraftLocalState(slug, pick.chapterNumber);
    onAnswer({
      kind: "redo",
      what: "drafts",
      ...(guidance ? { guidance } : {}),
    });
  };

  return (
    <section aria-label="定稿" className="rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-stone-900">
            第 {pick.chapterNumber} 章《{pick.title}》对完账了，定稿前再看一遍
          </h3>
          <p className="mt-0.5 text-xs text-stone-600">
            可直接手改、划词精修，或在右侧通过对话让 AI 协助改稿；确认无误后才归档。
          </p>
        </div>
        <span className="rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-medium tabular-nums text-stone-600">
          约 {stats.words} 字 · {stats.paragraphs} 段
        </span>
      </div>

      {pick.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {pick.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : (
        <div className="mt-3 rounded-lg bg-[#faf8f4] px-3 py-2 text-xs leading-5 text-stone-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">
              {pick.settled.length > 0 ? `对账结果：处理了 ${pick.settled.length} 处矛盾` : "对账结果：没查出矛盾"}
            </p>
            {edited && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                正文已改动 · 归档前会重新对账
              </span>
            )}
          </div>
          {pick.settled.map((s, i) => (
            <p key={i}>
              {s.problem}（{DECISION_LABELS[s.decision]}）
            </p>
          ))}
          <p className="text-stone-600">人物知道了不该知道的事、时间倒退，这两类有时查不出来，请留意。</p>
        </div>
      )}

      {/* Editor + Conversational AI Refine Split Workbench */}
      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_390px]">
        <div className="flex flex-col">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || selected.trim().length < 4}
              onClick={() => setRewriting(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-700" />
              AI 精修选中的段落
            </button>
            {undoStack.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const prev = undoStack[undoStack.length - 1];
                  if (prev !== undefined) {
                    setUndoStack((s) => s.slice(0, -1));
                    setText(prev);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                <Undo2 className="h-3.5 w-3.5" />
                撤销上步
              </button>
            )}
            {edited && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setUndoStack((s) => [...s.slice(-19), text]);
                  setText(pick.body);
                }}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
              >
                撤销全部修改
              </button>
            )}
          </div>

          <textarea
            ref={areaRef}
            aria-label="定稿正文"
            value={text}
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            className="h-[60vh] w-full resize-y rounded-xl border border-stone-200 bg-[#faf8f4] px-5 py-4 text-[15px] leading-8 text-stone-800 focus:border-stone-500 focus:outline-none"
          />
        </div>

        <DraftRefineChatPanel
          slug={slug}
          chapterNumber={pick.chapterNumber}
          chapterTitle={pick.title}
          body={text}
          selectedText={selected}
          selectionStart={selection?.start}
          selectionEnd={selection?.end}
          disabled={busy}
          onClearSelection={() => setSelection(null)}
          onApplyBody={applyAiReplacement}
        />
      </div>

      {showRedoBox && (
        <RedoGuidanceBox
          kind="drafts"
          busy={busy}
          onCancel={() => setShowRedoBox(false)}
          onSubmit={(guidance) => void handleRedoDrafts(guidance)}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3">
        {pick.canBackToDrafts && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStepBack("drafts")}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            退回挑稿
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => setShowRedoBox((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          重写新稿
        </button>
        {pick.canBackToDirections && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStepBack("directions")}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            退回挑走向
          </button>
        )}

        <span className="ml-auto text-xs text-stone-600">
          {edited ? "改过正文，归档前会再对一次账" : ""}
        </span>
        {edited && (
          <button
            type="button"
            disabled={busy || !text.trim()}
            onClick={() => onAnswer({ kind: "recheck", body: text })}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            保存并重新对账
          </button>
        )}
        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={() => {
            clearFinalDraftLocalState(slug, pick.chapterNumber);
            onAnswer({ kind: "final", body: text });
          }}
          className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
          定稿归档
        </button>
      </div>

      {rewriting && selection && (
        <InlineRewriteModal
          open
          slug={slug}
          chapterNumber={pick.chapterNumber}
          chapterTitle={pick.title}
          fullBody={text}
          selectedText={selected}
          startOffset={selection.start}
          endOffset={selection.end}
          onClose={() => setRewriting(false)}
          onDraftChange={applyAiReplacement}
        />
      )}
    </section>
  );
}
