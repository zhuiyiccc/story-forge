import { memo, type RefObject } from "react";
import { Bot, Compass, PanelRightClose, ShieldCheck } from "lucide-react";
import type {
  ChapterDetail,
  ChapterListItem,
  ChatCheckpoint,
  ChatProposal,
  LintReport,
} from "../../types";
import {
  IdeChatPanel,
  type IdeChatPanelHandle,
  type IncomingChatInjection,
} from "./IdeChatPanel";
import { ReaderInspectorContent } from "./ReaderInspectorDrawer";
import { WriterStateSidebar } from "./WriterStateSidebar";
import type { ReaderPalette } from "./readerTheme";

export type RightCopilotTab = "chat" | "state" | "inspector";

export interface IdeRightCopilotDockProps {
  slug: string;
  chapters: ChapterListItem[];
  selectedChapter: number;
  detail: ChapterDetail | null;
  activeLint?: LintReport;
  editing: boolean;
  creatingChapter: boolean;
  editTitle: string;
  editBody: string;
  isOffline: boolean;
  showAudioBar: boolean;
  rightPaneOpen: boolean;
  rightPaneTab: RightCopilotTab;
  widthPx?: number;
  stateSidebarNonce: number;
  chatInjection: IncomingChatInjection | null;
  palette: ReaderPalette;
  chatPanelRef: RefObject<IdeChatPanelHandle | null>;
  onSelectTab: (tab: RightCopilotTab) => void;
  onToggleRightPane: (preferredTab?: RightCopilotTab) => void;
  onOpenDiffModal: () => void;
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
  activeLint,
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
  onOpenDiffModal,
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
          className="fixed inset-0 z-40 flex justify-end bg-stone-950/55 lg:sticky lg:inset-auto lg:top-14 lg:z-auto lg:h-[calc(100vh-3.5rem)] lg:w-[var(--ide-right-w)] lg:shrink-0 lg:bg-transparent"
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
            {/* Unified Single Right Dock Header Tabs */}
            <div className={`flex items-center justify-between gap-1.5 border-b px-2.5 py-2 ${palette.border}`}>
              <div
                className={`inline-flex min-w-0 items-center gap-0.5 rounded-lg border p-0.5 text-xs ${palette.border} ${palette.surface}`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab("chat")}
                  aria-pressed={rightPaneTab === "chat"}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition ${
                    rightPaneTab === "chat"
                      ? palette.activeSegBtn
                      : `${palette.muted} ${palette.hover}`
                  }`}
                >
                  <Bot className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                  <span className="truncate">AI 对话</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab("state")}
                  aria-pressed={rightPaneTab === "state"}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition ${
                    rightPaneTab === "state"
                      ? palette.accentPillActive
                      : `${palette.muted} ${palette.hover}`
                  }`}
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">实时态势</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab("inspector")}
                  aria-pressed={rightPaneTab === "inspector"}
                  title="查看本章评分、Linter 与细纲节拍档案"
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition ${
                    rightPaneTab === "inspector"
                      ? palette.activeSegBtn
                      : `${palette.muted} ${palette.hover}`
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">审校</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => onToggleRightPane()}
                aria-label="收起右侧副驾驶面板"
                title="收起面板 (⌘J / Ctrl+J)"
                className={`shrink-0 rounded-lg p-1.5 transition hover:bg-stone-500/10 ${palette.muted}`}
              >
                <PanelRightClose className="h-4 w-4" aria-hidden="true" />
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
              ) : rightPaneTab === "state" ? (
                <WriterStateSidebar
                  slug={slug}
                  palette={palette}
                  refreshNonce={stateSidebarNonce}
                  onOpenFullBriefing={onOpenFullBriefing}
                  onInsertReference={onInsertReference}
                />
              ) : (
                <div className="h-full overflow-y-auto">
                  <ReaderInspectorContent
                    detail={detail}
                    activeLint={activeLint}
                    palette={palette}
                    onOpenDiff={onOpenDiffModal}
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
          className={`fixed right-4 bottom-20 z-30 inline-flex items-center gap-1.5 rounded-full px-3.5 py-2.5 text-xs font-semibold shadow-lg ring-1 ring-amber-400/50 transition sm:bottom-6 lg:hidden ${palette.primaryBtn}`}
          title="打开 AI 写作对话抽屉"
        >
          <Bot className="h-4 w-4 text-amber-500" aria-hidden="true" />
          <span>AI 副驾驶</span>
        </button>
      )}

      {/* Suppress unused prop lint when creatingChapter is only used by parent callback */}
      {creatingChapter ? null : null}
    </>
  );
});
