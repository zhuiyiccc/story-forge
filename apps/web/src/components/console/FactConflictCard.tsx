import { useState } from "react";
import { ArrowLeft, Play, RotateCcw } from "lucide-react";
import type { PendingPickData, PickAnswerData } from "../../types";
import { RedoGuidanceBox } from "./RedoGuidanceBox";

type FactsPick = Extract<PendingPickData, { kind: "facts" }>;

export interface FactConflictCardProps {
  pick: FactsPick;
  busy: boolean;
  onAnswer: (answer: PickAnswerData) => void;
}

export function FactConflictCard({ pick, busy, onAnswer }: FactConflictCardProps) {
  const [decisions, setDecisions] = useState<Array<"fix" | "keep" | "ignore">>(() => pick.conflicts.map(() => "fix"));
  const [showRedoBox, setShowRedoBox] = useState(false);

  return (
    <section aria-label="核对事实" className="rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-xs">
      <h3 className="text-sm font-bold text-stone-900">
        第 {pick.chapterNumber} 章《{pick.title}》有 {pick.conflicts.length} 处和已写的事实对不上
      </h3>
      <p className="mt-0.5 text-xs text-stone-600">
        改正文只动有问题的段落。处理完还会让你看一遍全文再归档；如果觉得这稿整体不行，也可以直接退回挑稿或重写新稿。
      </p>
      <ul className="mt-3 space-y-3">
        {pick.conflicts.map((c, i) => (
          <li key={c.id} className="rounded-xl border border-stone-200 bg-[#faf8f4] p-4 text-sm text-stone-800">
            <p className="font-semibold text-stone-900">{c.problem}</p>
            {c.quote && <p className="mt-1.5 leading-6">正文：{c.quote}</p>}
            <p className="mt-1 leading-6">账本：{c.record}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-xs" role="radiogroup" aria-label={`第 ${i + 1} 处怎么处理`}>
              {(
                [
                  ["fix", "改正文"],
                  ["keep", "保留正文，改账本"],
                  ["ignore", "没冲突，忽略"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    name={`fact-${i}`}
                    checked={decisions[i] === value}
                    onChange={() => setDecisions((prev) => prev.map((d, k) => (k === i ? value : d)))}
                  />
                  {label}
                </label>
              ))}
            </div>
          </li>
        ))}
      </ul>

      {showRedoBox && (
        <RedoGuidanceBox
          kind="drafts"
          busy={busy}
          onCancel={() => setShowRedoBox(false)}
          onSubmit={(guidance) => {
            setShowRedoBox(false);
            onAnswer({
              kind: "redo",
              what: "drafts",
              ...(guidance ? { guidance } : {}),
            });
          }}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {pick.canBackToDrafts && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAnswer({ kind: "back", to: "drafts" })}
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
            onClick={() => onAnswer({ kind: "back", to: "directions" })}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            退回挑走向
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => onAnswer({ kind: "facts", decisions })}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          按这样处理
        </button>
      </div>
    </section>
  );
}
