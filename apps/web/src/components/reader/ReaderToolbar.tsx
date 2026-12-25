import { memo, useEffect, useRef, useState } from "react";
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
  Keyboard,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  PanelLeftOpen,
  PanelRightOpen,
  Save,
  Search,
  ShieldCheck,
  Sun,
  Type,
  Wand2,
} from "lucide-react";
import type {
  ChapterDetail,
  ConsistencyCheckReportData,
  FontSize,
  ReadingLeading,
  ReadingTheme,
  ReadingWidth,
} from "../../types";
import type { RightCopilotTab } from "./IdeRightCopilotDock";
import type { ReaderPalette } from "./readerTheme";

export interface ReaderToolbarProps {
  palette: ReaderPalette;
  scrollPercent: number;
  showTocDesktop: boolean;
  selectedChapter: number;
  totalChapters: number;
  detail: ChapterDetail | null;
  editing: boolean;
  saving?: boolean;
  isEditDirty?: boolean;
  editWordCount?: number;
  isOffline: boolean;
  offlineCachingProgress: { done: number; total: number } | null;
  cachedChapterCount: number;
  speechSupported: boolean;
  speechStatus: string;
  showAudioBar: boolean;
  fontSize: FontSize;
  theme: ReadingTheme;
  readingWidth: ReadingWidth;
  readingLeading: ReadingLeading;
  rightPaneOpen: boolean;
  rightPaneTab: RightCopilotTab;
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
  onReadingWidthChange: (w: ReadingWidth) => void;
  onReadingLeadingChange: (l: ReadingLeading) => void;
  onOpenBriefing?: () => void;
  onOpenShortcuts: () => void;
  onToggleRightPane: (tab: RightCopilotTab) => void;
  onToggleSplitPane: () => void;
  onToggleFocusMode: () => void;
  onToggleReviseBox: () => void;
  onSaveEdit?: () => void;
  onToggleEditing: () => void;
  onToggleInspector: () => void;
  onRunConsistencyCheck: () => void;
}

export const ReaderToolbar = memo(function ReaderToolbar({
  palette,
  scrollPercent,
  showTocDesktop,
  selectedChapter,
  totalChapters,
  detail,
  editing,
  saving = false,
  isEditDirty = false,
  editWordCount,
  isOffline,
  offlineCachingProgress,
  cachedChapterCount,
  speechSupported,
  speechStatus,
  showAudioBar,
  fontSize,
  theme,
  readingWidth,
  readingLeading,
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
  onReadingWidthChange,
  onReadingLeadingChange,
  onOpenBriefing,
  onOpenShortcuts,
  onToggleRightPane,
  onToggleSplitPane,
  onToggleFocusMode,
  onToggleReviseBox,
  onSaveEdit,
  onToggleEditing,
  onToggleInspector,
  onRunConsistencyCheck,
}: ReaderToolbarProps) {
  const [openPopover, setOpenPopover] = useState<"appearance" | "more" | null>(null);
  const popoversRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openPopover) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoversRef.current && !popoversRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPopover(null);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openPopover]);

  const isAllOffline = cachedChapterCount >= totalChapters && totalChapters > 0;
  const wordCount =
    editing && editWordCount !== undefined
      ? editWordCount
      : (detail?.summary?.wordCount ?? (detail?.body ? detail.body.replace(/\s+/g, "").length : 0));
  const estMinutes = wordCount > 0 ? Math.max(1, Math.round(wordCount / 480)) : 0;

  return (
    <div
      data-testid="reader-toolbar"
      className={`@container sticky top-14 z-20 border-b backdrop-blur-md transition-colors ${palette.border} ${palette.header}`}
    >
      {/* Thin live chapter scroll progress bar */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-transparent">
        <div
          className="h-full bg-amber-500/85 transition-[width] duration-150"
          style={{ width: `${scrollPercent}%` }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-1.5 @md:flex-nowrap sm:px-4">
        {/* Group 1: TOC toggle & chapter metadata */}
        <div className="flex min-w-0 shrink items-center gap-2">
          <button
            type="button"
            onClick={onOpenMobileToc}
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium lg:hidden ${palette.border} ${palette.card}`}
          >
            <List className="h-3.5 w-3.5" />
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
              className={`hidden shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition lg:inline-flex ${palette.border} ${palette.card} ${palette.hover}`}
            >
              <PanelLeftOpen className="h-3.5 w-3.5" />
              <span className="hidden @[720px]:inline">目录</span>
            </button>
          )}
          <div className={`flex min-w-0 items-center gap-1.5 truncate tabular-nums text-xs ${palette.muted}`}>
            <span className="shrink-0 font-medium">
              第 {selectedChapter}/{totalChapters} 章
            </span>
            {wordCount > 0 && (
              <span className="hidden shrink-0 @[640px]:inline">· {wordCount} 字</span>
            )}
            {estMinutes > 0 && !editing && (
              <span className="hidden shrink-0 @[980px]:inline">· 约 {estMinutes} 分钟</span>
            )}
            {detail && !editing && (
              <span className="hidden shrink-0 @[820px]:inline">· {scrollPercent}%</span>
            )}
          </div>
        </div>

        {/* Right side: container-adaptive single-row action clusters */}
        <div className="flex shrink-0 items-center gap-1">
          {/* Search & Audio & Diff */}
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="搜全书"
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${palette.border} ${palette.card} ${palette.hover}`}
            title="全书跨章检索 (⌘K / Ctrl+K)"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden @[960px]:inline">搜全书</span>
          </button>

          {speechSupported && !editing && (
            <button
              type="button"
              onClick={onToggleAudioBar}
              aria-label={speechStatus === "playing" ? "听书中" : "听书"}
              aria-pressed={showAudioBar || speechStatus === "playing"}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${palette.border} ${
                showAudioBar || speechStatus === "playing"
                  ? "border-emerald-700 bg-emerald-700 text-white shadow-xs dark:border-emerald-500 dark:bg-emerald-500 dark:text-stone-950"
                  : `${palette.card} ${palette.hover}`
              }`}
              title="AI 语音听书模式（逐段高亮跟读，支持手机与桌面）"
            >
              <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden @[700px]:inline">
                {speechStatus === "playing" ? "听书中" : "听书"}
              </span>
            </button>
          )}

          {detail?.hasDiff && !editing && (
            <button
              type="button"
              onClick={onOpenDiffModal}
              aria-label="精修 Diff"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/70 bg-amber-500/12 px-2 py-1.5 text-xs font-medium text-amber-800 transition hover:bg-amber-500/20 dark:text-amber-300"
              title="查看本章精修 / 修改前后的逐字 Diff 对比"
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden @[1040px]:inline">精修 Diff</span>
            </button>
          )}

          {/* Core Writing & Quality cluster */}
          {!isOffline && (
            <>
              <div className={`mx-0.5 hidden h-4 w-px @[600px]:block ${palette.border} border-l`} />

              {editing && onSaveEdit && (
                <button
                  type="button"
                  data-testid="toolbar-save-btn"
                  disabled={saving}
                  onClick={onSaveEdit}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold shadow-xs transition disabled:opacity-50 ${palette.accentBtn}`}
                  title="保存正文并实时运行双向 Linter (⌘S / Ctrl+S)"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{saving ? "保存中" : "保存"}</span>
                  {isEditDirty && !saving && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-current opacity-85"
                      aria-hidden="true"
                    />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={onToggleEditing}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                  editing
                    ? `${palette.border} ${palette.card} ${palette.hover}`
                    : `${palette.border} ${palette.card} ${palette.hover}`
                }`}
                title={editing ? "退出编辑器返回阅读视图" : "进入 CodeMirror 6 手改写作模式"}
              >
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{editing ? "取消编辑" : "手改"}</span>
              </button>

              {!editing && (
                <button
                  type="button"
                  onClick={onToggleReviseBox}
                  aria-label="批注返工"
                  aria-pressed={showReviseBox}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${palette.border} ${
                    showReviseBox
                      ? palette.accentPillActive
                      : `${palette.card} ${palette.hover}`
                  }`}
                  title="批注返工：输入一句话导演意见，让 AI 定点精修或重写本章"
                >
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden @[1000px]:inline">批注返工</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={onToggleInspector}
            aria-label="质检"
            aria-pressed={showInspector}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${palette.border} ${
              showInspector ? palette.activeTab : `${palette.card} ${palette.hover}`
            }`}
            title="质检：查看本章评分、双向 Linter 与细纲节拍"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden @[740px]:inline">质检</span>
          </button>

          {!isOffline && (
            <button
              type="button"
              disabled={consistencyChecking}
              onClick={onRunConsistencyCheck}
              aria-label="冲突体检"
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${palette.border} ${
                consistencyReport?.verdict === "CONFLICT"
                  ? "border-rose-400/80 bg-rose-500/12 text-rose-700 dark:text-rose-300"
                  : consistencyReport?.verdict === "WARNING"
                    ? "border-amber-400/80 bg-amber-500/12 text-amber-800 dark:text-amber-300"
                    : `${palette.card} ${palette.hover}`
              }`}
              title="冲突体检：0-Token 核对正文与人物/物品/势力/数值状态是否冲突"
            >
              {consistencyChecking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              )}
              <span className="hidden @[900px]:inline">冲突体检</span>
            </button>
          )}

          {/* Layout & Copilot Dock */}
          {!isOffline && (
            <>
              <div className={`mx-0.5 hidden h-4 w-px @[600px]:block ${palette.border} border-l`} />

              <div
                className={`inline-flex items-center rounded-lg border p-0.5 ${palette.border} ${palette.surface}`}
              >
                <button
                  type="button"
                  data-testid="toolbar-split-btn"
                  aria-label="分屏"
                  aria-pressed={splitPaneOpen}
                  onClick={onToggleSplitPane}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium transition ${
                    splitPaneOpen
                      ? palette.accentPillActive
                      : `${palette.muted} ${palette.hover}`
                  }`}
                  title="分屏对照：边看前章/细纲/世界观边写当前章"
                >
                  <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden @[1060px]:inline">分屏</span>
                </button>

                <button
                  type="button"
                  aria-label="AI 对话"
                  aria-pressed={rightPaneOpen && rightPaneTab === "chat"}
                  onClick={() => onToggleRightPane("chat")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                    rightPaneOpen && rightPaneTab === "chat"
                      ? palette.activeTab
                      : `${palette.muted} ${palette.hover}`
                  }`}
                  title="打开/收起右侧 AI 写作对话面板 (⌘J / Ctrl+J)"
                >
                  <Bot className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                  <span className="hidden @[560px]:inline">AI 对话</span>
                </button>

                <button
                  type="button"
                  aria-label="态势栏"
                  aria-pressed={rightPaneOpen && rightPaneTab === "state"}
                  onClick={() => onToggleRightPane("state")}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium transition ${
                    rightPaneOpen && rightPaneTab === "state"
                      ? palette.accentPillActive
                      : `${palette.muted} ${palette.hover}`
                  }`}
                  title="实时态势速查栏（势力/人物物品/伏笔/前情）"
                >
                  <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden @[1020px]:inline">态势栏</span>
                </button>

                <button
                  type="button"
                  data-testid="toolbar-focus-btn"
                  aria-label={focusMode ? "退出专注" : "专注"}
                  onClick={onToggleFocusMode}
                  className={`hidden items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium transition lg:inline-flex ${
                    focusMode ? palette.activeTab : `${palette.muted} ${palette.hover}`
                  }`}
                  title="专注写作模式：一键隐藏左右边栏 (⌘⇧F / Ctrl+Shift+F)"
                >
                  {focusMode ? (
                    <Minimize2 className="h-3.5 w-3.5 text-amber-400" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden @[1120px]:inline">
                    {focusMode ? "退出专注" : "专注"}
                  </span>
                </button>
              </div>
            </>
          )}

          {/* Appearance Popover (Aa) & More Tools Popover */}
          <div className="relative flex items-center gap-1" ref={popoversRef}>
            <button
              type="button"
              data-testid="toolbar-appearance-btn"
              aria-label="阅读外观与排版"
              aria-expanded={openPopover === "appearance"}
              onClick={() =>
                setOpenPopover((cur) => (cur === "appearance" ? null : "appearance"))
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold transition ${palette.border} ${
                openPopover === "appearance"
                  ? palette.activeTab
                  : `${palette.card} ${palette.hover}`
              }`}
              title="阅读外观：主题、字号、版宽与行距设置"
            >
              <Type className="h-3.5 w-3.5" />
              <span className="hidden @[860px]:inline">外观</span>
            </button>

            <button
              type="button"
              data-testid="toolbar-more-btn"
              aria-label="更多工具"
              aria-expanded={openPopover === "more"}
              onClick={() => setOpenPopover((cur) => (cur === "more" ? null : "more"))}
              className={`relative inline-flex items-center justify-center rounded-lg border p-1.5 text-xs transition ${palette.border} ${
                openPopover === "more" ? palette.activeTab : `${palette.card} ${palette.hover}`
              }`}
              title="更多工具（插画、离线缓存、态势总览、快捷键）"
            >
              {offlineCachingProgress ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
              ) : (
                <MoreHorizontal className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Appearance Popover */}
            {openPopover === "appearance" && (
              <div
                data-testid="reader-appearance-popover"
                className={`sf-pop-in absolute top-full right-0 z-40 mt-2 w-72 space-y-4 rounded-2xl border p-4 text-xs shadow-2xl ${palette.border} ${palette.card} ${palette.text}`}
              >
                {/* Theme Swatches */}
                <div>
                  <div className={`mb-2 text-[11px] font-semibold ${palette.muted}`}>阅读主题</div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => onThemeChange("light")}
                      title="纸白主题"
                      className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 text-[11px] font-medium transition ${
                        theme === "light"
                          ? "border-amber-500 ring-2 ring-amber-500/25"
                          : `${palette.border} ${palette.hover}`
                      }`}
                    >
                      <span className="flex h-6 w-full items-center justify-center rounded-md border border-stone-200 bg-[#faf8f4] text-stone-700">
                        <Sun className="h-3.5 w-3.5" />
                      </span>
                      纸白
                    </button>
                    <button
                      type="button"
                      onClick={() => onThemeChange("sepia")}
                      title="护眼米黄"
                      className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 text-[11px] font-medium transition ${
                        theme === "sepia"
                          ? "border-amber-500 ring-2 ring-amber-500/25"
                          : `${palette.border} ${palette.hover}`
                      }`}
                    >
                      <span className="flex h-6 w-full items-center justify-center rounded-md border border-[#dfd0b2] bg-[#f4ecd8] font-serif text-[11px] font-bold text-[#3a2e1f]">
                        纸
                      </span>
                      护眼
                    </button>
                    <button
                      type="button"
                      onClick={() => onThemeChange("dark")}
                      title="夜间暗黑"
                      className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 text-[11px] font-medium transition ${
                        theme === "dark"
                          ? "border-amber-500 ring-2 ring-amber-500/25"
                          : `${palette.border} ${palette.hover}`
                      }`}
                    >
                      <span className="flex h-6 w-full items-center justify-center rounded-md border border-stone-700 bg-[#141210] text-amber-300">
                        <Moon className="h-3.5 w-3.5" />
                      </span>
                      夜间
                    </button>
                  </div>
                </div>

                {/* Font Size */}
                <div>
                  <div className={`mb-2 text-[11px] font-semibold ${palette.muted}`}>正文字号</div>
                  <div
                    className={`grid grid-cols-3 gap-1 rounded-xl border p-1 ${palette.border} ${palette.surface}`}
                  >
                    {(
                      [
                        { id: "sm", label: "小" },
                        { id: "md", label: "中" },
                        { id: "lg", label: "大" },
                      ] as const
                    ).map((sz) => (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() => onFontSizeChange(sz.id)}
                        className={`rounded-lg py-1.5 text-xs font-medium transition ${
                          fontSize === sz.id ? palette.activeTab : `${palette.muted} ${palette.hover}`
                        }`}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Reading Width */}
                <div>
                  <div className={`mb-2 text-[11px] font-semibold ${palette.muted}`}>正文版宽</div>
                  <div
                    className={`grid grid-cols-3 gap-1 rounded-xl border p-1 ${palette.border} ${palette.surface}`}
                  >
                    {(
                      [
                        { id: "narrow", label: "紧凑" },
                        { id: "standard", label: "标准" },
                        { id: "wide", label: "宽幅" },
                      ] as const
                    ).map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => onReadingWidthChange(w.id)}
                        className={`rounded-lg py-1.5 text-xs font-medium transition ${
                          readingWidth === w.id
                            ? palette.activeTab
                            : `${palette.muted} ${palette.hover}`
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Line Height / Leading */}
                <div>
                  <div className={`mb-2 text-[11px] font-semibold ${palette.muted}`}>段落行距</div>
                  <div
                    className={`grid grid-cols-3 gap-1 rounded-xl border p-1 ${palette.border} ${palette.surface}`}
                  >
                    {(
                      [
                        { id: "compact", label: "紧凑" },
                        { id: "comfortable", label: "舒适" },
                        { id: "relaxed", label: "宽松" },
                      ] as const
                    ).map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => onReadingLeadingChange(l.id)}
                        className={`rounded-lg py-1.5 text-xs font-medium transition ${
                          readingLeading === l.id
                            ? palette.activeTab
                            : `${palette.muted} ${palette.hover}`
                        }`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* More Tools Popover */}
            {openPopover === "more" && (
              <div
                data-testid="reader-more-popover"
                role="menu"
                className={`sf-pop-in absolute top-full right-0 z-40 mt-2 w-52 space-y-0.5 rounded-2xl border p-1.5 text-xs shadow-2xl ${palette.border} ${palette.card} ${palette.text}`}
              >
                {detail && !isOffline && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenPopover(null);
                      onOpenMediaModal();
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${palette.hover}`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <ImageIcon className="h-3.5 w-3.5 text-amber-600" />
                      {detail.illustration ? "管理本章插画" : "为本章配插画"}
                    </span>
                    {detail.illustration && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                        已有
                      </span>
                    )}
                  </button>
                )}

                {!isOffline && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={offlineCachingProgress !== null}
                    onClick={() => {
                      setOpenPopover(null);
                      onCacheOffline();
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition disabled:opacity-60 ${palette.hover}`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {offlineCachingProgress ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                      ) : (
                        <CloudDownload className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                      {offlineCachingProgress
                        ? `缓存中 ${offlineCachingProgress.done}/${offlineCachingProgress.total}`
                        : isAllOffline
                          ? "更新整书离线缓存"
                          : "缓存整书离线追更"}
                    </span>
                    {isAllOffline && !offlineCachingProgress && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        已离线
                      </span>
                    )}
                  </button>
                )}

                {!isOffline && onOpenBriefing && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenPopover(null);
                      onOpenBriefing();
                    }}
                    className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition ${palette.hover}`}
                  >
                    <Compass className="h-3.5 w-3.5 text-amber-600" />
                    打开作家态势总览
                  </button>
                )}

                <div className={`my-1 border-t ${palette.border}`} />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover(null);
                    onOpenShortcuts();
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${palette.hover}`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Keyboard className="h-3.5 w-3.5 text-stone-400" />
                    快捷键速查
                  </span>
                  <kbd
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${palette.border} ${palette.muted}`}
                  >
                    ?
                  </kbd>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
