import type { MutableRefObject, RefObject } from "react";
import {
  AtSign,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Sparkles,
  Volume2,
  WifiOff,
} from "lucide-react";
import type {
  ChapterDetail,
  ChapterListItem,
  ChatContextRef,
  FontSize,
  ReadingLeading,
} from "../../types";
import {
  FONT_SIZE_CLASS,
  READING_LEADING_CLASS,
  renderParagraphWithHighlight,
  type ReaderPalette,
} from "./readerTheme";

export interface ChapterProseContentProps {
  detail: ChapterDetail;
  palette: ReaderPalette;
  fontSize: FontSize;
  readingLeading?: ReadingLeading;
  loadedFromOffline: boolean;
  isOffline: boolean;
  showAudioBar: boolean;
  speechActiveIndex: number;
  paragraphs: string[];
  paragraphOffsets: Array<{ start: number; end: number }>;
  highlightQuery: string;
  flashParagraphIdx: number | null;
  proseContainerRef: RefObject<HTMLDivElement | null>;
  paragraphRefs: MutableRefObject<Array<HTMLParagraphElement | null>>;
  selectionFloating: { text: string; top: number; left: number } | null;
  prevCh: ChapterListItem | null;
  nextCh: ChapterListItem | null;
  onOpenMediaModal: () => void;
  onProseSelectionCheck: () => void;
  onJumpSpeechTo: (idx: number) => void;
  onMentionToChat: (ref: ChatContextRef) => void;
  onStartInlineRewrite: (target: {
    selectedText: string;
    startOffset?: number;
    endOffset?: number;
  }) => void;
  onClearSelectionFloating: () => void;
  onNavigateToChapter: (num: number, title?: string) => void;
}

export function ChapterProseContent({
  detail,
  palette,
  fontSize,
  readingLeading = "comfortable",
  loadedFromOffline,
  isOffline,
  showAudioBar,
  speechActiveIndex,
  paragraphs,
  paragraphOffsets,
  highlightQuery,
  flashParagraphIdx,
  proseContainerRef,
  paragraphRefs,
  selectionFloating,
  prevCh,
  nextCh,
  onOpenMediaModal,
  onProseSelectionCheck,
  onJumpSpeechTo,
  onMentionToChat,
  onStartInlineRewrite,
  onClearSelectionFloating,
  onNavigateToChapter,
}: ChapterProseContentProps) {
  return (
    <>
      <header className={`mb-9 border-b pb-5 ${palette.border}`}>
        <div className={`mb-2 flex flex-wrap items-center gap-2 tabular-nums text-xs ${palette.muted}`}>
          <span>第 {detail.summary?.volumeNumber ?? 1} 卷</span>
          <span>·</span>
          <span>第 {detail.chapterNumber} 章</span>
          {(() => {
            const wc = detail.summary?.wordCount ?? detail.body.replace(/\s+/g, "").length;
            if (!wc) return null;
            const mins = Math.max(1, Math.round(wc / 480));
            return (
              <>
                <span>·</span>
                <span>{wc} 字</span>
                <span>·</span>
                <span>约 {mins} 分钟</span>
              </>
            );
          })()}
          {loadedFromOffline && (
            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <WifiOff className="h-3 w-3" aria-hidden="true" />
              离线副本
            </span>
          )}
          {detail.summary?.emotionalBeat && (
            <>
              <span>·</span>
              <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-800 dark:text-amber-300">
                {detail.summary.emotionalBeat}
              </span>
            </>
          )}
          {detail.review && (
            <>
              <span>·</span>
              <span>
                {detail.review.draftPick ? "文风" : "综合"} {detail.review.finalScore}/100
              </span>
            </>
          )}
        </div>
        <h1 className="reader-serif text-balance text-2xl font-bold tracking-tight sm:text-[30px] sm:leading-snug">
          第{detail.chapterNumber}章 {detail.title}
        </h1>
      </header>

      {/* Chapter Illustration (reserved aspect ratio prevents CLS on load) */}
      {detail.illustration && (
        <figure
          className={`group relative mb-8 overflow-hidden rounded-2xl border shadow-sm ${palette.border} ${palette.card}`}
        >
          <div className={`aspect-[16/10] max-h-[420px] w-full overflow-hidden ${palette.surface}`}>
            <img
              src={detail.illustration.url}
              alt={detail.illustration.caption || `第${detail.chapterNumber}章插画`}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          </div>
          <button
            type="button"
            onClick={onOpenMediaModal}
            className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-stone-950/70 px-2.5 py-1 text-[11px] font-medium text-white opacity-90 backdrop-blur transition hover:bg-stone-950 sm:opacity-0 sm:group-hover:opacity-100"
          >
            <ImageIcon className="h-3 w-3" />
            更换/管理插画
          </button>
          {detail.illustration.caption && (
            <figcaption className={`px-4 py-2.5 text-center text-xs italic ${palette.muted}`}>
              {detail.illustration.caption}
            </figcaption>
          )}
        </figure>
      )}

      {showAudioBar && (
        <div
          className={`mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs ${palette.text}`}
        >
          <Volume2 className="mr-1.5 inline h-3.5 w-3.5 text-emerald-600" />
          听书模式已开启：点击正文任意段落即可从该段起播。
        </div>
      )}

      <div
        ref={proseContainerRef}
        onMouseUp={onProseSelectionCheck}
        onTouchEnd={onProseSelectionCheck}
        className={`reader-serif reader-prose ${READING_LEADING_CLASS[readingLeading]} ${FONT_SIZE_CLASS[fontSize]}`}
      >
        {paragraphs.map((p, idx) => {
          const isSpoken = showAudioBar && speechActiveIndex === idx;
          const offset = paragraphOffsets[idx];
          return (
            <div key={idx} className="group/para relative">
              <p
                ref={(el) => {
                  paragraphRefs.current[idx] = el;
                }}
                onClick={showAudioBar ? () => onJumpSpeechTo(idx) : undefined}
                className={`${
                  showAudioBar ? "cursor-pointer rounded-lg px-2 py-1 -mx-2 transition-colors" : ""
                } ${
                  flashParagraphIdx === idx
                    ? "rounded-lg bg-amber-500/20 px-2 py-1 -mx-2 ring-2 ring-amber-400 transition-all"
                    : isSpoken
                      ? "border-l-4 border-emerald-500 bg-emerald-500/15 pl-3 font-medium"
                      : showAudioBar
                        ? "hover:bg-stone-500/10"
                        : ""
                }`}
              >
                {renderParagraphWithHighlight(p, highlightQuery)}
              </p>
              {!isOffline && !showAudioBar && (
                <div className="font-sans absolute top-0.5 right-0 flex items-center gap-1 opacity-0 transition group-hover/para:opacity-100 focus-within:opacity-100">
                  <button
                    type="button"
                    onClick={() =>
                      onMentionToChat({
                        kind: "selection",
                        chapterNumber: detail.chapterNumber,
                        paragraphStart: idx,
                        paragraphEnd: idx,
                        text: p,
                      })
                    }
                    aria-label={`引用第${idx + 1}段到AI对话`}
                    title="将此段 @引用到右侧 AI 对话"
                    className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] font-medium shadow-xs backdrop-blur-xs transition ${palette.border} ${palette.cardGlass} ${palette.text} ${palette.hover}`}
                  >
                    <AtSign className={`h-3 w-3 ${palette.accentText}`} aria-hidden="true" />
                    <span>对话</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClearSelectionFloating();
                      onStartInlineRewrite({
                        selectedText: p,
                        startOffset: offset && offset.start >= 0 ? offset.start : undefined,
                        endOffset: offset && offset.end > 0 ? offset.end : undefined,
                      });
                    }}
                    aria-label={`局部精修第${idx + 1}段`}
                    title="AI 局部精修此段（也可直接鼠标划词选中任意句子）"
                    className={`inline-flex items-center gap-1 rounded-full border border-amber-400/60 px-2 py-0.5 text-[11px] font-medium shadow-xs backdrop-blur-xs transition hover:bg-amber-500/20 ${palette.cardGlass} ${palette.accentText}`}
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>局部精修</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Floating Selection Quick Action Pill */}
      {selectionFloating && !isOffline && !showAudioBar && (
        <div
          className="fixed z-40 flex -translate-x-1/2 items-center gap-1 rounded-full bg-stone-900 p-1 shadow-lg ring-1 ring-amber-400/50"
          style={{ top: `${selectionFloating.top}px`, left: `${selectionFloating.left}px` }}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const targetText = selectionFloating.text;
              onClearSelectionFloating();
              window.getSelection()?.removeAllRanges();
              onStartInlineRewrite({ selectedText: targetText });
            }}
            className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-stone-800"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI 局部精修
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const targetText = selectionFloating.text;
              onClearSelectionFloating();
              window.getSelection()?.removeAllRanges();
              onMentionToChat({
                kind: "selection",
                chapterNumber: detail.chapterNumber,
                paragraphStart: 0,
                paragraphEnd: 0,
                text: targetText,
              });
            }}
            className="inline-flex items-center gap-1 rounded-full border-l border-stone-700 px-3 py-1 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
          >
            <AtSign className="h-3.5 w-3.5 text-amber-400" />
            引用到 AI
          </button>
        </div>
      )}

      {/* Prev / Next Navigation */}
      <footer
        className={`mt-12 flex items-center justify-between gap-3 border-t pt-6 pb-12 ${palette.border}`}
      >
        <button
          type="button"
          disabled={!prevCh}
          onClick={() => {
            if (prevCh) {
              onNavigateToChapter(prevCh.chapterNumber, prevCh.title);
            }
          }}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-medium transition disabled:opacity-35 ${palette.border} ${palette.card}`}
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="max-w-[130px] truncate sm:max-w-[200px]">
            {prevCh ? `第${prevCh.chapterNumber}章 ${prevCh.title}` : "已是第一章"}
          </span>
        </button>

        <button
          type="button"
          disabled={!nextCh}
          onClick={() => {
            if (nextCh) {
              onNavigateToChapter(nextCh.chapterNumber, nextCh.title);
            }
          }}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-medium transition disabled:opacity-35 ${palette.border} ${palette.card}`}
        >
          <span className="max-w-[130px] truncate sm:max-w-[200px]">
            {nextCh ? `第${nextCh.chapterNumber}章 ${nextCh.title}` : "已是最新章"}
          </span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </footer>
    </>
  );
}
