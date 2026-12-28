import { useState } from "react";
import { ArrowLeft, Play, RotateCcw } from "lucide-react";
import type { PendingPickData, PickAnswerData } from "../../types";
import { RedoGuidanceBox } from "./RedoGuidanceBox";

type DraftsPick = Extract<PendingPickData, { kind: "drafts" }>;

export interface DraftPickCardProps {
  pick: DraftsPick;
  busy: boolean;
  onAnswer: (answer: PickAnswerData) => void;
}

export function DraftPickCard({ pick: drafts, busy, onAnswer }: DraftPickCardProps) {
  const [active, setActive] = useState(0);
  const [redoMode, setRedoMode] = useState<"drafts" | "directions" | null>(null);
  const candidate = drafts.candidates[active] ?? drafts.candidates[0];
  if (!candidate) return null;

  return (
    <section
      aria-label="挑选正文"
      className="rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-xs"
    >
      <h3 className="text-sm font-bold text-stone-900">
        第 {drafts.chapterNumber} 章《{drafts.title}》写好了 {drafts.candidates.length} 稿，挑一稿
      </h3>

      {drafts.guidance && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-900 ring-1 ring-amber-200/80">
          本批重写要求：{drafts.guidance}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="切换稿子">
        {drafts.candidates.map((c, i) => (
          <button
            key={c.index}
            type="button"
            aria-pressed={c === candidate}
            onClick={() => setActive(i)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
              c === candidate
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            第 {c.index} 稿 · {c.words} 字
          </button>
        ))}
      </div>

      {candidate.notes.length > 0 && (
        <ul className="mt-3 list-disc space-y-0.5 rounded-lg bg-amber-50 py-2 pl-7 pr-3 text-xs text-amber-900">
          {candidate.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <article
        key={candidate.index}
        tabIndex={0}
        aria-label={`第 ${candidate.index} 稿正文`}
        className="mt-3 max-h-[60vh] overflow-y-auto rounded-xl border border-stone-200 bg-[#faf8f4] px-5 py-4 text-[15px] leading-8 text-stone-800"
      >
        {candidate.body.split(/\n+/).map((p, i) => (
          <p key={i} className="mb-3">
            {p}
          </p>
        ))}
      </article>

      {redoMode && (
        <RedoGuidanceBox
          kind={redoMode}
          busy={busy}
          initialGuidance={redoMode === "drafts" ? drafts.guidance ?? "" : ""}
          onCancel={() => setRedoMode(null)}
          onSubmit={(guidance) => {
            const target = redoMode;
            setRedoMode(null);
            onAnswer({
              kind: "redo",
              what: target,
              ...(guidance ? { guidance } : {}),
            });
          }}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {drafts.canBackToDirections && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAnswer({ kind: "back", to: "directions" })}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            退回挑走向
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => setRedoMode((prev) => (prev === "directions" ? null : "directions"))}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
        >
          换一批走向
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setRedoMode((prev) => (prev === "drafts" ? null : "drafts"))}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          重写新稿
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAnswer({ kind: "drafts", index: candidate.index })}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          用第 {candidate.index} 稿
        </button>
      </div>
    </section>
  );
}
