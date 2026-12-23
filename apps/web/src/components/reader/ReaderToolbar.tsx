import {
  Bot,
  CheckCircle2,
  CloudDownload,
  Columns2,
  Compass,
  Edit3,
  GitCompareArrows,
  Headphones,
  Image as ImageIcon,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeftOpen,
  PanelRightOpen,
  Search,
  ShieldCheck,
  Sun,
  Wand2,
} from "lucide-react";
import type {
  ChapterDetail,
  ConsistencyCheckReportData,
  FontSize,
  ReadingTheme,
} from "../../types";
import type { ReaderPalette } from "./readerTheme";

export interface ReaderToolbarProps {
  palette: ReaderPalette;
  scrollPercent: number;
  showTocDesktop: boolean;
  selectedChapter: number;
  totalChapters: number;
  detail: ChapterDetail | null;
  editing: boolean;
  isOffline: boolean;
  offlineCachingProgress: { done: number; total: number } | null;
  cachedChapterCount: number;
  speechSupported: boolean;
  speechStatus: string;
  showAudioBar: boolean;
  fontSize: FontSize;
  theme: ReadingTheme;
  rightPaneOpen: boolean;
  rightPaneTab: "chat" | "state";
  splitPaneOpen: boolean;
  focusMode: boolean;
  showReviseBox: boolean;
  showInspector: boolean;
  consistencyChecking: boolean;
  consistencyReport: ConsistencyCheckReportData | null;
  onOpenMobileToc: () => void;
  onToggleTocDesktop: () => void;
  onOpenSearch: () => void;
  onCacheOffline: () => void;
  onToggleAudioBar: () => void;
  onOpenMediaModal: () => void;
  onOpenDiffModal: () => void;
  onFontSizeChange: (sz: FontSize) => void;
  onThemeChange: (t: ReadingTheme) => void;
  onOpenBriefing?: () => void;
  onToggleRightPane: (tab: "chat" | "state") => void;
  onToggleSplitPane: () => void;
  onToggleFocusMode: () => void;
  onToggleReviseBox: () => void;
  onToggleEditing: () => void;
  onToggleInspector: () => void;
  onRunConsistencyCheck: () => void;
}

export function ReaderToolbar({
  palette,
  scrollPercent,
  showTocDesktop,
  selectedChapter,
  totalChapters,
  detail,
  editing,
  isOffline,
  offlineCachingProgress,
  cachedChapterCount,
  speechSupported,
  speechStatus,
  showAudioBar,
  fontSize,
  theme,
  rightPaneOpen,
  rightPaneTab,
  splitPaneOpen,
  focusMode,
  showReviseBox,
  showInspector,
  consistencyChecking,
  consistencyReport,
  onOpenMobileToc,
  onToggleTocDesktop,
  onOpenSearch,
  onCacheOffline,
  onToggleAudioBar,
  onOpenMediaModal,
  onOpenDiffModal,
  onFontSizeChange,
  onThemeChange,
  onOpenBriefing,
  onToggleRightPane,
  onToggleSplitPane,
  onToggleFocusMode,
  onToggleReviseBox,
  onToggleEditing,
  onToggleInspector,
  onRunConsistencyCheck,
}: ReaderToolbarProps) {
  const isAllOffline = cachedChapterCount >= totalChapters && totalChapters > 0;

  return (
    <div
      className={`sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 backdrop-blur ${palette.border} ${palette.card}/95`}
    >
      {/* Thin live chapter scroll progress bar */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-transparent">
        <div
          className="h-full bg-amber-500/80 transition-[width] duration-150"
          style={{ width: `${scrollPercent}%` }}
        />
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenMobileToc}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium lg:hidden ${palette.border}`}
        >
          <List className="h-4 w-4" />
          目录
        </button>
        {!showTocDesktop && (
          <button
            type="button"
            onClick={onToggleTocDesktop}
            aria-controls="reader-toc-sidebar"
            aria-expanded={false}
            aria-label="展开目录"
            title="展开目录 (⌘\ / Ctrl+\)"
            className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 lg:inline-flex ${palette.border}`}
          >
            <PanelLeftOpen className="h-4 w-4" />
            目录
          </button>
        )}
        <span className={`text-xs ${palette.muted}`}>
          第 {selectedChapter} / {totalChapters} 章
          {detail?.summary && ` · ${detail.summary.wordCount} 字`}
          {detail && !editing && ` · ${scrollPercent}%`}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {/* Cross-chapter Search */}
        <button
          type="button"
          onClick={onOpenSearch}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 ${palette.border}`}
          title="全书跨章检索 (⌘K / Ctrl+K)"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="hidden md:inline">搜全书</span>
          <kbd className={`hidden rounded border px-1 text-[10px] xl:inline ${palette.border} ${palette.muted}`}>
            ⌘K
          </kbd>
        </button>

        {/* Offline Book Cache Trigger */}
        {!isOffline && (
          <button
            type="button"
            disabled={offlineCachingProgress !== null}
            onClick={onCacheOffline}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 disabled:opacity-60 ${palette.border} ${
              isAllOffline ? "border-emerald-400/70 text-emerald-700" : ""
            }`}
            title="将全书章节缓存到本机浏览器，离开电脑局域网也能离线追更"
          >
            {offlineCachingProgress ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
            ) : (
              <CloudDownload className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">
              {offlineCachingProgress
                ? `缓存 ${offlineCachingProgress.done}/${offlineCachingProgress.total}`
                : isAllOffline
                  ? "已离线"
                  : "缓存离线"}
            </span>
          </button>
        )}

        {/* Audio Book / TTS Speech Mode */}
        {speechSupported && (
          <button
            type="button"
            onClick={onToggleAudioBar}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${palette.border} ${
              showAudioBar || speechStatus === "playing"
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "hover:bg-stone-500/10"
            }`}
            title="AI 语音听书模式（逐段高亮跟读，支持手机与桌面）"
          >
            <Headphones className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {speechStatus === "playing" ? "听书中" : "听书"}
            </span>
          </button>
        )}

        {/* Chapter Illustration */}
        {detail && !isOffline && (
          <button
            type="button"
            onClick={onOpenMediaModal}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 ${palette.border} ${
              detail.illustration ? "border-amber-400/70 text-amber-700" : ""
            }`}
            title="为本章生成 AI 场景插画或上传本地插图（自动嵌入 EPUB）"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{detail.illustration ? "插画" : "配插画"}</span>
          </button>
        )}

        {/* LineEditor / Revision Diff */}
        {detail?.hasDiff && (
          <button
            type="button"
            onClick={onOpenDiffModal}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/70 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-700 transition hover:bg-amber-500/20"
            title="查看本章精修 / 修改前后的逐字 Diff 对比"
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            <span className="hidden md:inline">精修 Diff</span>
          </button>
        )}

        {/* Font size */}
        <div className={`inline-flex rounded-lg border p-0.5 text-xs ${palette.border}`}>
          {(["sm", "md", "lg"] as FontSize[]).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => onFontSizeChange(sz)}
              className={`rounded px-2 py-1 ${
                fontSize === sz ? "bg-amber-500/20 font-semibold text-amber-700" : palette.muted
              }`}
            >
              {sz === "sm" ? "小" : sz === "md" ? "中" : "大"}
            </button>
          ))}
        </div>

        {/* Theme switcher */}
        <div className={`inline-flex rounded-lg border p-0.5 text-xs ${palette.border}`}>
          <button
            type="button"
            onClick={() => onThemeChange("light")}
            className={`rounded p-1.5 ${theme === "light" ? "bg-stone-200 text-stone-900" : palette.muted}`}
            title="纸白主题"
          >
            <Sun className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onThemeChange("sepia")}
            className={`rounded px-2 py-1 ${theme === "sepia" ? "bg-[#e3d5b8] font-medium text-[#3d3122]" : palette.muted}`}
            title="护眼米黄"
          >
            护眼
          </button>
          <button
            type="button"
            onClick={() => onThemeChange("dark")}
            className={`rounded p-1.5 ${theme === "dark" ? "bg-stone-700 text-amber-300" : palette.muted}`}
            title="夜间暗黑"
          >
            <Moon className="h-3.5 w-3.5" />
          </button>
        </div>

        {!isOffline && (
          <>
            {onOpenBriefing && (
              <button
                type="button"
                onClick={onOpenBriefing}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border}`}
                title="打开完整作家态势总览与 AI 上下文编排"
              >
                <Compass className="h-3.5 w-3.5 text-amber-600" />
                <span className="hidden sm:inline">态势</span>
              </button>
            )}

            <button
              type="button"
              data-testid="toolbar-split-btn"
              onClick={onToggleSplitPane}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                splitPaneOpen ? "border-amber-600 bg-amber-600 text-white" : ""
              }`}
              title="开启/关闭双栏分屏对照（边看前章/细纲/世界观边写当前章）"
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">分屏</span>
            </button>

            <button
              type="button"
              data-testid="toolbar-focus-btn"
              onClick={onToggleFocusMode}
              className={`hidden items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium lg:inline-flex ${palette.border} ${
                focusMode ? "border-stone-900 bg-stone-900 text-white" : ""
              }`}
              title="专注写作模式：一键隐藏左右边栏 (⌘⇧F / Ctrl+Shift+F)"
            >
              {focusMode ? (
                <Minimize2 className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden xl:inline">{focusMode ? "退出专注" : "专注"}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleRightPane("chat")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                rightPaneOpen && rightPaneTab === "chat"
                  ? "border-stone-900 bg-stone-900 text-white"
                  : ""
              }`}
              title="打开/收起右侧 AI 写作对话面板 (⌘J / Ctrl+J)"
            >
              <Bot className="h-3.5 w-3.5 text-amber-500" />
              <span className="hidden sm:inline">AI 对话</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleRightPane("state")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                rightPaneOpen && rightPaneTab === "state"
                  ? "border-amber-600 bg-amber-600 text-white"
                  : ""
              }`}
              title="在编辑器右侧展开/收起实时态势速查栏（势力/人物物品/伏笔/前情）"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">态势栏</span>
            </button>

            <button
              type="button"
              onClick={onToggleReviseBox}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                showReviseBox ? "border-amber-600 bg-amber-600 text-white" : ""
              }`}
              title="输入一句话导演意见，让 AI 定点精修或重写本章"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">批注返工</span>
            </button>

            <button
              type="button"
              onClick={onToggleEditing}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                editing ? "border-amber-500 bg-amber-500 text-white" : ""
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{editing ? "取消编辑" : "手改"}</span>
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onToggleInspector}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
            showInspector ? "border-stone-900 bg-stone-900 text-white" : ""
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>质检</span>
        </button>

        {!isOffline && (
          <button
            type="button"
            disabled={consistencyChecking}
            onClick={onRunConsistencyCheck}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
              consistencyReport?.verdict === "CONFLICT"
                ? "border-rose-400 bg-rose-500/10 text-rose-700"
                : consistencyReport?.verdict === "WARNING"
                  ? "border-amber-400 bg-amber-500/10 text-amber-800"
                  : ""
            }`}
            title="0-Token 核对当前正文与人物状态/物品归属/势力/数值状态是否存在冲突"
          >
            {consistencyChecking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            )}
            <span className="hidden md:inline">冲突体检</span>
          </button>
        )}
      </div>
    </div>
  );
}
