import type { PendingPickData } from "../../types";

const STEPS = ["挑走向", "定细纲", "写稿", "挑稿", "对账", "定稿", "归档"] as const;
const WAITING: Record<PendingPickData["kind"], number> = { directions: 0, beats: 1, drafts: 3, facts: 4, final: 5 };
const RUNNING: Record<string, number> = { OUTLINE: 0, DRAFT: 2, EXTRACT: 4, COMMIT: 6 };

export interface PickStepsProps {
  waiting?: PendingPickData["kind"];
  runningStage?: string;
  canBackToDirections?: boolean;
  canBackToDrafts?: boolean;
  busy?: boolean;
  onStepBack?: (to: "directions" | "beats" | "drafts") => void;
}

/** Where the chapter stands in the pick workflow, with one-click step-back to earlier checkpoints. */
export function PickSteps({
  waiting,
  runningStage,
  canBackToDirections,
  canBackToDrafts,
  busy,
  onStepBack,
}: PickStepsProps) {
  const current = waiting ? WAITING[waiting] : runningStage ? (RUNNING[runningStage] ?? 0) : -1;
  return (
    <ol aria-label="本章进度" className="mt-5 grid grid-cols-3 sm:grid-cols-7 gap-1.5">
      {STEPS.map((label, i) => {
        const active = i === current;
        const backTarget: "directions" | "beats" | "drafts" | null =
          !runningStage && waiting && onStepBack && !busy
            ? i === 0 && current > 0 && canBackToDirections
              ? "directions"
              : i === 1 && current > 1
                ? "beats"
                : i === 3 && current > 3 && canBackToDrafts
                  ? "drafts"
                  : null
            : null;
        return (
          <li
            key={label}
            aria-current={active ? "step" : undefined}
            className={`rounded-xl border px-2 py-2 text-center text-xs font-medium transition ${
              active
                ? "border-amber-400 bg-amber-50 text-amber-900"
                : i < current
                  ? "border-stone-200 bg-white text-stone-800"
                  : "border-stone-200 bg-[#faf8f4] text-stone-500"
            }`}
          >
            {backTarget ? (
              <button
                type="button"
                onClick={() => onStepBack?.(backTarget)}
                title={`退回到「${label}」`}
                className="w-full cursor-pointer text-center hover:text-amber-800"
              >
                <span>{label}</span>
                <span className="block text-[10px] font-normal text-amber-700">点此退回</span>
              </button>
            ) : (
              <>
                {label}
                {active && (
                  <span className="block text-[11px] font-normal">{waiting ? "等你定" : "进行中"}</span>
                )}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
