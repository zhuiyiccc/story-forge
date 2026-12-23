import type { RefObject } from "react";
import { ChevronDown, ChevronUp, Loader2, PenLine } from "lucide-react";
import type { LiveStreamPreview } from "../../types";

export interface LiveStreamPreviewCardProps {
  livePreview: LiveStreamPreview;
  autoScroll: boolean;
  collapsed: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onToggleAutoScroll: () => void;
  onToggleCollapsed: () => void;
}

export function LiveStreamPreviewCard({
  livePreview,
  autoScroll,
  collapsed,
  scrollRef,
  onToggleAutoScroll,
  onToggleCollapsed,
}: LiveStreamPreviewCardProps) {
  return (
    <section
      data-testid="live-stream-preview"
      className="overflow-hidden rounded-2xl border border-amber-300 bg-gradient-to-b from-amber-50/60 to-white shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/80 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold text-stone-900">
            <PenLine className="h-3.5 w-3.5 text-amber-600" />
            实时写作直播
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              livePreview.stage === "POLISH"
                ? "bg-violet-100 text-violet-800"
                : "bg-amber-200/80 text-amber-900"
            }`}
          >
            {livePreview.streaming && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            )}
            {livePreview.stage === "POLISH" ? "手术精修 POLISH" : "正文起草 DRAFT"}
          </span>
          <span className="text-stone-700">
            {livePreview.label ?? `第 ${livePreview.chapterNumber} 章`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200">
            {livePreview.charCount} 字
          </span>
          <button
            type="button"
            onClick={onToggleAutoScroll}
            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
              autoScroll
                ? "border-amber-300 bg-white text-amber-900"
                : "border-stone-200 bg-stone-100 text-stone-500"
            }`}
          >
            {autoScroll ? "自动跟随" : "已暂停滚动"}
          </button>
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="inline-flex items-center gap-0.5 rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 hover:bg-stone-50"
          >
            {collapsed ? (
              <>
                展开 <ChevronDown className="h-3 w-3" />
              </>
            ) : (
              <>
                收起 <ChevronUp className="h-3 w-3" />
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          ref={scrollRef}
          className="reader-serif max-h-[340px] overflow-y-auto px-5 py-4 text-sm leading-7 text-stone-800"
        >
          {livePreview.text.length === 0 ? (
            <div className="flex items-center gap-2 py-6 text-xs text-stone-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
              模型正在构思并等待首个可见正文段落输出（思考过程已自动隐藏）…
            </div>
          ) : (
            <div className="space-y-3 whitespace-pre-wrap">
              {livePreview.text
                .split(/\n+/)
                .filter((line) => line.length > 0)
                .map((para, idx, arr) => (
                  <p key={idx} className="indent-[2em]">
                    {para}
                    {livePreview.streaming && idx === arr.length - 1 && (
                      <span className="ml-0.5 inline-block animate-pulse font-sans text-amber-600">
                        ▍
                      </span>
                    )}
                  </p>
                ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
