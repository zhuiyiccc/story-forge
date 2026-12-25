import { memo, type RefObject } from "react";
import { Bot, Compass, PanelRightClose } from "lucide-react";
import type {
  ChapterDetail,
  ChapterListItem,
  ChatCheckpoint,
  ChatProposal,
} from "../../types";
import {
  IdeChatPanel,
  type IdeChatPanelHandle,
  type IncomingChatInjection,
} from "./IdeChatPanel";
import { WriterStateSidebar } from "./WriterStateSidebar";
import type { ReaderPalette } from "./readerTheme";

export interface IdeRightCopilotDockProps {
  slug: string;
  chapters: ChapterListItem[];
  selectedChapter: number;
  detail: ChapterDetail | null;
  editing: boolean;
  creatingChapter: boolean;
  editTitle: string;
  editBody: string;
  isOffline: boolean;
  showAudioBar: boolean;
  rightPaneOpen: boolean;
  rightPaneTab: "chat" | "state";
  widthPx?: number;
  stateSidebarNonce: number;
  chatInjection: IncomingChatInjection | null;
  palette: ReaderPalette;
  chatPanelRef: RefObject<IdeChatPanelHandle | null>;
  onSelectTab: (tab: "chat" | "state") => void;
  onToggleRightPane: (preferredTab?: "chat" | "state") => void;
  onResizeStart?: (e: React.PointerEvent) => void;
  onResetWidth?: () => void;
  onPendingProposalsChange: (proposals: ChatProposal[], busyId: string | null) => void;
  onInspectProposalInEditor: (chapterNumber: number, firstParagraphIdx: number) => void;
  onAppendContinuation: (text: string) => void;
  onProposalApplied: (applied: {
    target: ChatProposal["payload"]["target"];
    chapterNumber?: number;
    updatedBody?: string;
    updatedTitle?: string;
    updatedChapters?: Array<{ chapterNumber: number; title: string; body: string }>;
  }) => void;
  onCheckpointRestored: (ckpt: ChatCheckpoint) => void;
  onOpenFullBriefing?: () => void;
  onInsertReference: (snippet: string) => void;
}

export const IdeRightCopilotDock = memo(function IdeRightCopilotDock({
  slug,
  chapters,
  selectedChapter,
  detail,
  editing,
  creatingChapter,
  editTitle,
  editBody,
  isOffline,
  showAudioBar,
  rightPaneOpen,
  rightPaneTab,
  widthPx = 390,
  stateSidebarNonce,
  chatInjection,
  palette,
  chatPanelRef,
  onSelectTab,
  onToggleRightPane,
  onResizeStart,
  onResetWidth,
  onPendingProposalsChange,
  onInspectProposalInEditor,
  onAppendContinuation,
  onProposalApplied,
  onCheckpointRestored,
  onOpenFullBriefing,
  onInsertReference,
}: IdeRightCopilotDockProps) {
  if (isOffline) return null;

  return (
    <>
      {rightPaneOpen && (
        <aside
          data-testid="ide-right-dock"
          style={{ ["--ide-right-w" as string]: `${widthPx}px` }}
          className="fixed inset-0 z-40 flex justify-end bg-stone-950/40 lg:sticky lg:inset-auto lg:top-14 lg:z-auto lg:h-[calc(100vh-3.5rem)] lg:w-[var(--ide-right-w)] lg:shrink-0 lg:bg-transparent"
        >
          {onResizeStart && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="拖拽调节右侧副驾驶宽度"
              data-testid="ide-right-resizer"
              title="拖拽调节右侧面板宽度（双击还原默认）"
              onPointerDown={onResizeStart}
              onDoubleClick={onResetWidth}
              className="absolute top-0 left-0 z-20 hidden h-full w-1.5 cursor-col-resize transition-colors hover:bg-amber-500/50 lg:block"
            />
          )}
          <div
            className={`flex h-full w-full max-w-[92vw] flex-col border-l shadow-xl lg:max-w-none lg:shadow-none ${palette.border} ${palette.card}`}
          >
            {/* Right Dock Header Tabs */}
            <div className={`flex items-center justify-between border-b px-2.5 py-2 ${palette.border}`}>
              <div className={`inline-flex rounded-lg border p-0.5 text-xs ${palette.border}`}>
                <button
                  type="button"
                  onClick={() => onSelectTab("chat")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                    rightPaneTab === "chat"
                      ? "bg-stone-900 text-white"
                      : `${palette.muted} hover:bg-stone-500/10`
                  }`}
                >
                  <Bot className="h-3.5 w-3.5 text-amber-400" />
                  AI 对话
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab("state")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                    rightPaneTab === "state"
                      ? "bg-amber-600 text-white"
                      : `${palette.muted} hover:bg-stone-500/10`
                  }`}
                >
                  <Compass className="h-3.5 w-3.5" />
                  实时态势
                </button>
              </div>
              <button
                type="button"
                onClick={() => onToggleRightPane()}
                aria-label="收起右侧副驾驶面板"
                title="收起面板 (⌘J / Ctrl+J)"
                className={`rounded-lg p-1 hover:bg-stone-500/10 ${palette.muted}`}
              >
                <PanelRightClose className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden">
              {rightPaneTab === "chat" ? (
                <IdeChatPanel
                  ref={chatPanelRef}
                  slug={slug}
                  chapters={chapters}
                  activeChapterNumber={selectedChapter}
                  activeChapterTitle={editing ? editTitle : detail?.title}
                  activeChapterBody={editing ? editBody : detail?.body}
                  palette={palette}
                  incoming={chatInjection}
                  onPendingProposalsChange={onPendingProposalsChange}
                  onInspectProposalInEditor={onInspectProposalInEditor}
                  onAppendContinuation={onAppendContinuation}
                  onProposalApplied={onProposalApplied}
                  onCheckpointRestored={onCheckpointRestored}
                />
              ) : (
                <div className="h-full overflow-y-auto">
                  <WriterStateSidebar
                    slug={slug}
                    palette={palette}
                    refreshNonce={stateSidebarNonce}
                    onClose={() => onToggleRightPane()}
                    onOpenFullBriefing={onOpenFullBriefing}
                    onInsertReference={onInsertReference}
                  />
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Mobile / Narrow-Screen Floating AI Copilot Drawer Trigger */}
      {!rightPaneOpen && !showAudioBar && (
        <button
          type="button"
          data-testid="mobile-ide-chat-fab"
          onClick={() => onToggleRightPane("chat")}
          className="fixed right-4 bottom-20 z-30 inline-flex items-center gap-1.5 rounded-full bg-stone-900 px-3.5 py-2.5 text-xs font-semibold text-white shadow-lg ring-1 ring-amber-400/50 transition hover:bg-stone-800 sm:bottom-6 lg:hidden"
          title="打开 AI 写作对话抽屉"
        >
          <Bot className="h-4 w-4 text-amber-400" />
          <span>AI 副驾驶</span>
        </button>
      )}

      {/* Suppress unused prop lint when creatingChapter is only used by parent callback */}
      {creatingChapter ? null : null}
    </>
  );
});
