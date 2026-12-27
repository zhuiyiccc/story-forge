import { useEffect, useRef, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import type { PendingPickData, PickAnswerData } from "../../types";
import { InlineRewriteModal } from "../reader/InlineRewriteModal";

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

export interface FinalDraftCardProps {
  slug: string;
  pick: FinalPick;
  busy: boolean;
  onAnswer: (answer: PickAnswerData) => void;
}

export function FinalDraftCard({ slug, pick, busy, onAnswer }: FinalDraftCardProps) {
  const key = `sf_final_draft_${slug}_${pick.chapterNumber}`;
  const [text, setText] = useState(() => readEdits(key, pick.body));
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const edited = text.trim() !== pick.body.trim();
  const selected = selection ? text.slice(selection.start, selection.end) : "";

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

  return (
    <section aria-label="定稿" className="rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-xs">
      <h3 className="text-sm font-bold text-stone-900">
        第 {pick.chapterNumber} 章《{pick.title}》对完账了，定稿前再看一遍
      </h3>
      <p className="mt-0.5 text-xs text-stone-600">
        可以直接改，也可以选中一段让 AI 精修。你确认后才归档。
      </p>

      {pick.warnings.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {pick.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : (
        <div className="mt-3 rounded-lg bg-[#faf8f4] px-3 py-2 text-xs leading-5 text-stone-800">
          <p className="font-semibold">
            {pick.settled.length > 0 ? `对账结果：处理了 ${pick.settled.length} 处矛盾` : "对账结果：没查出矛盾"}
          </p>
          {pick.settled.map((s, i) => (
            <p key={i}>
              {s.problem}（{DECISION_LABELS[s.decision]}）
            </p>
          ))}
          <p className="text-stone-600">人物知道了不该知道的事、时间倒退，这两类有时查不出来，请留意。</p>
        </div>
      )}

      <textarea
        ref={areaRef}
        aria-label="定稿正文"
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        className="mt-3 h-[60vh] w-full resize-y rounded-xl border border-stone-200 bg-[#faf8f4] px-5 py-4 text-[15px] leading-8 text-stone-800 focus:border-stone-500 focus:outline-none"
      />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || selected.trim().length < 4}
          onClick={() => setRewriting(true)}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          AI 精修选中的段落
        </button>
        {edited && (
          <button
            type="button"
            disabled={busy}
            onClick={() => setText(pick.body)}
            className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            撤销全部修改
          </button>
        )}
        <span className="ml-auto text-xs text-stone-600">{edited ? "改过正文，归档前会再对一次账" : ""}</span>
        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={() => onAnswer({ kind: "final", body: text })}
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
          onDraftChange={(next) => {
            setText(next);
            setSelection(null);
          }}
        />
      )}
    </section>
  );
}
