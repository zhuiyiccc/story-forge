import { useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import type { PendingPickData, PickAnswerData } from "../../types";
import { RedoGuidanceBox } from "./RedoGuidanceBox";

type DirectionsPick = Extract<PendingPickData, { kind: "directions" }>;

export interface DirectionPickCardProps {
  pick: DirectionsPick;
  busy: boolean;
  onAnswer: (answer: PickAnswerData) => void;
}

export function DirectionPickCard({ pick, busy, onAnswer }: DirectionPickCardProps) {
  const [chosen, setChosen] = useState<number[]>(() => pick.previousPick?.indexes ?? []);
  const [note, setNote] = useState(() => pick.previousPick?.note ?? "");
  const [acceptFarPoints, setAcceptFarPoints] = useState(
    () => pick.previousPick?.acceptFarPoints ?? false,
  );
  const [showRedoBox, setShowRedoBox] = useState(false);
  const toggle = (n: number) =>
    setChosen((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n]));
  const ready = chosen.length > 0 || note.trim().length > 0;

  return (
    <section aria-label="挑选走向" className="rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-xs">
      <h3 className="text-sm font-bold text-stone-900">第 {pick.chapterNumber} 章往哪走？</h3>
      <p className="mt-0.5 text-xs text-stone-600">
        选一个；选两个会合成一章；也可以只写你自己的想法。
        {pick.previousPick && "（已退回此步，保留了你上次的选择，可直接修改）"}
      </p>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {pick.directions.map((d, i) => {
          const active = chosen.includes(i + 1);
          return (
            <button
              key={`${i}-${d.title}`}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(i + 1)}
              className={`flex flex-col items-start justify-start rounded-xl border-2 p-4 text-left transition ${
                active ? "border-amber-700 bg-amber-50" : "border-stone-200 bg-[#faf8f4] hover:border-stone-400"
              }`}
            >
              <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-stone-900">
                {d.title}
                {d.offPlan && (
                  <span className="rounded-md bg-stone-200 px-1.5 py-0.5 text-[11px] font-medium text-stone-700">
                    跳出原方向
                  </span>
                )}
              </span>
              <span className="mt-1.5 block text-sm leading-6 text-stone-800">{d.summary}</span>
              {d.offstage && (
                <span className="mt-2 block text-xs leading-5 text-stone-600">暗处：{d.offstage}</span>
              )}
              {d.changes.length > 0 && (
                <span className="mt-1 block text-xs leading-5 text-stone-600">会改变：{d.changes.join("；")}</span>
              )}
              {d.notes.map((n) => (
                <span key={n} className="mt-1 block text-xs text-amber-900">
                  注意：{n}
                </span>
              ))}
            </button>
          );
        })}
      </div>

      <label className="mt-3 block text-xs font-medium text-stone-700">
        补充或自己写
        <textarea
          value={note}
          maxLength={1500}
          rows={2}
          onChange={(e) => setNote(e.target.value)}
          placeholder="例如：让妹妹先发现纸条"
          className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-normal text-stone-800"
        />
      </label>

      {pick.farPoints && (
        <div className="mt-3 rounded-xl border border-stone-200 bg-[#faf8f4] p-3 text-xs leading-5 text-stone-700">
          <p className="font-semibold text-stone-900">远处要不要改？</p>
          <p className="mt-1">{pick.farPoints.reason}</p>
          <p className="mt-1">现在的结局：{pick.farPoints.currentEnding}</p>
          <p>建议的结局：{pick.farPoints.ending}</p>
          {pick.farPoints.volumes.map((v) => (
            <p key={v.volumeNumber}>
              第 {v.volumeNumber} 卷：{v.goal}；高潮：{v.climax}；转折：{v.keyTurningPoint}
            </p>
          ))}
          <label className="mt-2 inline-flex items-center gap-1.5 font-medium text-stone-900">
            <input
              type="checkbox"
              checked={acceptFarPoints}
              onChange={(e) => setAcceptFarPoints(e.target.checked)}
            />
            同意这样改
          </label>
        </div>
      )}

      {showRedoBox && (
        <RedoGuidanceBox
          kind="directions"
          busy={busy}
          onCancel={() => setShowRedoBox(false)}
          onSubmit={(guidance) => {
            setShowRedoBox(false);
            onAnswer({
              kind: "redo",
              what: "directions",
              ...(guidance ? { guidance } : {}),
            });
          }}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => setShowRedoBox((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          换一批走向
        </button>
        <button
          type="button"
          disabled={busy || !ready}
          onClick={() => onAnswer({ kind: "directions", indexes: chosen, note: note.trim(), acceptFarPoints })}
          className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          {chosen.length > 1 ? "合起来写" : "按这个写"}
        </button>
      </div>
    </section>
  );
}
