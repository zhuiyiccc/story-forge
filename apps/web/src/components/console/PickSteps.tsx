import type { PendingPickData } from "../../types";

const STEPS = ["挑走向", "写稿", "挑稿", "对账", "定稿", "归档"] as const;
const WAITING: Record<PendingPickData["kind"], number> = { directions: 0, drafts: 2, facts: 3, final: 4 };
const RUNNING: Record<string, number> = { OUTLINE: 0, DRAFT: 1, EXTRACT: 3, COMMIT: 5 };

/** Where the chapter stands in the pick workflow, and whether it is the author's turn. */
export function PickSteps({ waiting, runningStage }: { waiting?: PendingPickData["kind"]; runningStage?: string }) {
  const current = waiting ? WAITING[waiting] : runningStage ? (RUNNING[runningStage] ?? 0) : -1;
  return (
    <ol aria-label="本章进度" className="mt-5 grid grid-cols-3 sm:grid-cols-6 gap-1.5">
      {STEPS.map((label, i) => {
        const active = i === current;
        return (
          <li
            key={label}
            aria-current={active ? "step" : undefined}
            className={`rounded-xl border px-2 py-2 text-center text-xs font-medium ${
              active
                ? "border-amber-400 bg-amber-50 text-amber-900"
                : i < current
                  ? "border-stone-200 bg-white text-stone-800"
                  : "border-stone-200 bg-[#faf8f4] text-stone-500"
            }`}
          >
            {label}
            {active && <span className="block text-[11px] font-normal">{waiting ? "等你定" : "进行中"}</span>}
          </li>
        );
      })}
    </ol>
  );
}
