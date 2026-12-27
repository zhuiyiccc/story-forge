import type { RefObject } from "react";
import { BookOpen, CheckCircle2, TriangleAlert } from "lucide-react";
import type { StreamBufferedEvent } from "../../types";
import { renderEventSummary } from "./eventSummary";

export interface LogStreamSectionProps {
  events: StreamBufferedEvent[];
  warnings: string[];
  picking?: boolean;
  feedEndRef: RefObject<HTMLDivElement | null>;
  onJumpToChapter: (num: number) => void;
}

export function LogStreamSection({
  events,
  warnings,
  picking,
  feedEndRef,
  onJumpToChapter,
}: LogStreamSectionProps) {
  return (
    <>
      <section
        data-sf-static-surface
        className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-950 text-stone-200 shadow-xs"
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-4 py-2.5 text-xs">
          <span className="font-mono font-semibold text-stone-300">{picking ? "运行记录" : "实时引擎事件流（SSE）"}</span>
          <span className="tabular-nums text-stone-400">{events.length} 条记录</span>
        </div>

        <div className={`${picking && events.length === 0 ? "h-28" : "h-[420px]"} overflow-y-auto p-4 font-mono text-xs leading-6`}>
          {events.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-stone-500">
              <CheckCircle2 className="mb-2 h-7 w-7 text-stone-600" />
              <p>
                {picking
                  ? "开始写以后，每一步的进展会显示在这里。"
                  : "点击上方「开始自动生成」，每个阶段的细纲、Linter、Critic、精修与缓存命中将实时推送到这里。"}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {events.map((item) => {
                const { label, tone, chapterLink } = renderEventSummary(item.event);
                const color =
                  tone === "success"
                    ? "text-emerald-400"
                    : tone === "warn"
                      ? "text-amber-300"
                      : tone === "error"
                        ? "text-rose-400"
                        : tone === "info"
                          ? "text-sky-300"
                          : "text-stone-400";
                const time = new Date(item.timestamp).toLocaleTimeString("zh-CN", {
                  hour12: false,
                });
                return (
                  <div
                    key={`${item.jobId ?? "job"}:${item.seq}`}
                    className={`flex items-start gap-2 ${color}`}
                  >
                    <span className="shrink-0 text-stone-600">[{time}]</span>
                    <span className="break-all">
                      {label}
                      {chapterLink && (
                        <button
                          type="button"
                          onClick={() => onJumpToChapter(chapterLink)}
                          className="ml-2 inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-500/30"
                        >
                          <BookOpen className="h-3 w-3" />
                          立即阅读
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              <div ref={feedEndRef} />
            </div>
          )}
        </div>
      </section>

      {warnings.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
          <div className="mb-2 flex items-center gap-1.5 font-semibold">
            <TriangleAlert className="h-4 w-4 text-amber-600" />
            历史运行告警日志（{warnings.length} 条）
          </div>
          <ul className="space-y-1 font-mono text-[11px]">
            {warnings.slice(-8).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
