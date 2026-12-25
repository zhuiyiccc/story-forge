import { Bookmark, X } from "lucide-react";
import type {
  ChapterDetail,
  LintReport,
  VoiceCastCharacterHint,
  VoiceCastConfigData,
} from "../../types";
import { BookSearchModal } from "../BookSearchModal";
import { MediaStudioModal } from "../MediaStudioModal";
import { ModelSettingsModal } from "../ModelSettingsModal";
import { TextDiffModal } from "../TextDiffModal";
import { InlineRewriteModal } from "./InlineRewriteModal";
import { VoiceCastModal } from "./VoiceCastModal";
import type { ReaderPalette } from "./readerTheme";

export interface ReaderModalsHostProps {
  slug: string;
  bookTitle: string;
  isOffline: boolean;
  detail: ChapterDetail | null;
  palette: ReaderPalette;
  showAudioBar: boolean;
  restoredBanner: { chapterNumber: number; scrollPercent: number } | null;
  onDismissRestoredBanner: () => void;
  showSearchModal: boolean;
  onCloseSearchModal: () => void;
  onJumpToChapterFromSearch: (chapterNumber: number, query: string) => void;
  showDiffModal: boolean;
  onCloseDiffModal: () => void;
  showMediaModal: boolean;
  onCloseMediaModal: () => void;
  onMediaUpdated: () => void;
  onOpenImageSettingsFromMedia: () => void;
  showImageSettingsModal: boolean;
  onCloseImageSettingsModal: () => void;
  onImageSettingsChanged: () => void;
  inlineTarget: { selectedText: string; startOffset?: number; endOffset?: number } | null;
  onCloseInlineModal: () => void;
  onInlineApplied: (nextBody: string, lintReport: LintReport) => void;
  showVoiceCastModal: boolean;
  onCloseVoiceCastModal: () => void;
  onVoiceCastSaved: (nextCast: VoiceCastConfigData, chars: VoiceCastCharacterHint[]) => void;
  showTtsSettingsModal: boolean;
  onCloseTtsSettingsModal: () => void;
  onTtsSettingsChanged: () => void;
}

export function ReaderModalsHost({
  slug,
  bookTitle,
  isOffline,
  detail,
  palette,
  showAudioBar,
  restoredBanner,
  onDismissRestoredBanner,
  showSearchModal,
  onCloseSearchModal,
  onJumpToChapterFromSearch,
  showDiffModal,
  onCloseDiffModal,
  showMediaModal,
  onCloseMediaModal,
  onMediaUpdated,
  onOpenImageSettingsFromMedia,
  showImageSettingsModal,
  onCloseImageSettingsModal,
  onImageSettingsChanged,
  inlineTarget,
  onCloseInlineModal,
  onInlineApplied,
  showVoiceCastModal,
  onCloseVoiceCastModal,
  onVoiceCastSaved,
  showTtsSettingsModal,
  onCloseTtsSettingsModal,
  onTtsSettingsChanged,
}: ReaderModalsHostProps) {
  return (
    <>
      {/* Auto-fading Reading Progress Restored Toast */}
      {restoredBanner && (
        <div
          className={`fixed left-1/2 z-30 -translate-x-1/2 px-3 ${
            showAudioBar ? "bottom-44 sm:bottom-28" : "bottom-20 sm:bottom-6"
          }`}
        >
          <div
            data-testid="reading-progress-toast"
            className={`flex items-center gap-2.5 rounded-full border px-3.5 py-1.5 text-xs shadow-lg backdrop-blur-md ${palette.border} ${palette.cardGlass}`}
          >
            <Bookmark className={`h-3.5 w-3.5 shrink-0 ${palette.accentText}`} aria-hidden="true" />
            <span className="whitespace-nowrap tabular-nums">
              已定位到上次阅读位置 · 第 {restoredBanner.chapterNumber} 章 {restoredBanner.scrollPercent}%
            </span>
            <button
              type="button"
              onClick={() => {
                onDismissRestoredBanner();
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
            >
              回到章首
            </button>
            <button
              type="button"
              onClick={onDismissRestoredBanner}
              className={`rounded-full p-0.5 hover:bg-stone-500/10 ${palette.muted}`}
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Cross-Chapter Full-Text Search Modal */}
      <BookSearchModal
        open={showSearchModal}
        slug={slug}
        bookTitle={bookTitle}
        isOffline={isOffline}
        onClose={onCloseSearchModal}
        onJumpToChapter={onJumpToChapterFromSearch}
      />

      {/* Chapter LineEditor / Revision Diff Modal */}
      {detail && (
        <TextDiffModal
          open={showDiffModal}
          slug={slug}
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          onClose={onCloseDiffModal}
        />
      )}

      {/* Chapter Illustration Studio Modal */}
      {detail && (
        <MediaStudioModal
          open={showMediaModal}
          slug={slug}
          bookTitle={bookTitle}
          target="chapter"
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          existingUrl={detail.illustration?.url}
          existingCaption={detail.illustration?.caption}
          onClose={onCloseMediaModal}
          onUpdated={onMediaUpdated}
          onOpenImageSettings={onOpenImageSettingsFromMedia}
        />
      )}

      {/* Quick Image Provider Settings Modal */}
      <ModelSettingsModal
        open={showImageSettingsModal}
        initialTab="image"
        onClose={onCloseImageSettingsModal}
        onChanged={onImageSettingsChanged}
      />

      {/* Reader Inline AI Co-Writing Modal */}
      {detail && inlineTarget && (
        <InlineRewriteModal
          open={Boolean(inlineTarget)}
          slug={slug}
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          fullBody={detail.body}
          selectedText={inlineTarget.selectedText}
          startOffset={inlineTarget.startOffset}
          endOffset={inlineTarget.endOffset}
          onClose={onCloseInlineModal}
          onApplied={onInlineApplied}
        />
      )}

      {/* Multi-Voice Audiobook Casting Modal */}
      <VoiceCastModal
        open={showVoiceCastModal}
        slug={slug}
        bookTitle={bookTitle}
        onClose={onCloseVoiceCastModal}
        onSaved={onVoiceCastSaved}
      />

      {/* Quick AI TTS Settings Modal */}
      <ModelSettingsModal
        open={showTtsSettingsModal}
        initialTab="tts"
        onClose={onCloseTtsSettingsModal}
        onChanged={onTtsSettingsChanged}
      />
    </>
  );
}
