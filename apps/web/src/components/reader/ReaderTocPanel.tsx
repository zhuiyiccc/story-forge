import { memo, useMemo, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  ListTree,
  PanelLeftClose,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../api";
import type { ChapterListItem } from "../../types";
import type { ReaderPalette } from "./readerTheme";

interface ReaderTocListProps {
  chapters: ChapterListItem[];
  selectedChapter: number;
  maxChapterRead: number;
  isOffline?: boolean;
  cachedChapterSet?: Set<number>;
  palette: ReaderPalette;
  onSelectChapter: (chapterNumber: number, title?: string) => void;
  onAfterSelect?: () => void;
}

function ReaderTocList({
  chapters,
  selectedChapter,
  maxChapterRead,
  isOffline = false,
  cachedChapterSet,
  palette,
  onSelectChapter,
  onAfterSelect,
}: ReaderTocListProps) {
  const [tocFilter, setTocFilter] = useState("");
  const [collapsedVolumes, setCollapsedVolumes] = useState<Record<number, boolean>>({});

  const volumeGroups = useMemo(() => {
    const q = tocFilter.trim().toLowerCase();
    const filtered = q
      ? chapters.filter(
          (ch) =>
            String(ch.chapterNumber).includes(q) ||
            ch.title.toLowerCase().includes(q) ||
            `第${ch.chapterNumber}章`.includes(q),
        )
      : chapters;
    const map = new Map<number, ChapterListItem[]>();
    for (const ch of filtered) {
      const v = ch.volumeNumber || 1;
      const arr = map.get(v) ?? [];
      arr.push(ch);
      map.set(v, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [chapters, tocFilter]);

  const useVolumeGrouping = volumeGroups.length > 1 || chapters.length > 30;
  const activeVolumeNumber =
    chapters.find((c) => c.chapterNumber === selectedChapter)?.volumeNumber ?? 1;

  const renderChapterTocButton = (ch: ChapterListItem) => {
    const active = ch.chapterNumber === selectedChapter;
    const alreadyRead = !active && maxChapterRead > 0 && ch.chapterNumber <= maxChapterRead;
    const isCached = cachedChapterSet?.has(ch.chapterNumber) ?? false;
    const unavailableOffline = isOffline && !isCached;
    return (
      <button
        key={ch.chapterNumber}
        type="button"
        onClick={() => {
          onSelectChapter(ch.chapterNumber, ch.title);
          onAfterSelect?.();
        }}
        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
          active
            ? "bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-400"
            : unavailableOffline
              ? `${palette.muted} opacity-50 hover:bg-stone-500/10`
              : alreadyRead
                ? `${palette.muted} hover:bg-stone-500/10`
                : `${palette.text} hover:bg-stone-500/10`
        }`}
      >
        <span className="flex min-w-0 items-center truncate pr-2">
          {alreadyRead && (
            <span
              className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/70"
              title="已读"
            />
          )}
          <span className="truncate">
            <span className={`mr-1.5 text-xs ${palette.muted}`}>第{ch.chapterNumber}章</span>
            {ch.title}
          </span>
        </span>
        {unavailableOffline ? (
          <span className="shrink-0 rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px] text-stone-400">
            未离线
          </span>
        ) : (
          ch.finalScore !== null && (
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 tabular-nums text-[11px] font-medium ${
                ch.finalScore >= 88
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-stone-500/10 text-stone-600 dark:text-stone-400"
              }`}
            >
              {ch.finalScore}
            </span>
          )
        )}
      </button>
    );
  };

  return (
    <div className="space-y-1 p-2">
      {chapters.length > 6 && (
        <div className="px-1 pb-1.5">
          <input
            value={tocFilter}
            onChange={(e) => setTocFilter(e.target.value)}
            placeholder="快速定位章号或章名…"
            className={`w-full rounded-xl border px-2.5 py-1.5 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
          />
        </div>
      )}
      {!useVolumeGrouping ? (
        volumeGroups.flatMap(([, list]) => list.map(renderChapterTocButton))
      ) : (
        <div className="space-y-1.5">
          {volumeGroups.map(([volNum, list]) => {
            const defaultCollapsed =
              tocFilter.trim() === "" &&
              volumeGroups.length > 3 &&
              volNum !== activeVolumeNumber;
            const isCollapsed =
              tocFilter.trim() === "" && (collapsedVolumes[volNum] ?? defaultCollapsed);
            const firstCh = list[0]?.chapterNumber ?? 1;
            const lastCh = list[list.length - 1]?.chapterNumber ?? firstCh;
            return (
              <div key={volNum} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedVolumes((prev) => ({ ...prev, [volNum]: !isCollapsed }))
                  }
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold transition hover:bg-stone-500/10 ${palette.muted}`}
                >
                  <span className="inline-flex items-center gap-1">
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    第 {volNum} 卷（{firstCh}–{lastCh} 章）
                  </span>
                  <span className="text-[10px] opacity-75">{list.length} 章</span>
                </button>
                {!isCollapsed && (
                  <div className="space-y-0.5 pl-1">{list.map(renderChapterTocButton)}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export type ProjectDocKind = "world_bible" | "style_guide" | "chapter_beats";

export interface ReaderTocDesktopSidebarProps {
  slug: string;
  chapters: ChapterListItem[];
  selectedChapter: number;
  maxChapterRead: number;
  showTocDesktop: boolean;
  widthPx?: number;
  isOffline?: boolean;
  cachedChapterSet?: Set<number>;
  palette: ReaderPalette;
  activeDocKind?: ProjectDocKind | null;
  onOpenProjectDoc?: (kind: ProjectDocKind) => void;
  onToggleTocDesktop: () => void;
  onSelectChapter: (chapterNumber: number, title?: string) => void;
  onCreateChapter?: () => void;
  onDeleteChapters?: () => void;
  onResizeStart?: (e: React.PointerEvent) => void;
  onResetWidth?: () => void;
}

export const ReaderTocDesktopSidebar = memo(function ReaderTocDesktopSidebar({
  slug,
  chapters,
  selectedChapter,
  maxChapterRead,
  showTocDesktop,
  widthPx = 256,
  isOffline = false,
  cachedChapterSet,
  palette,
  activeDocKind,
  onOpenProjectDoc,
  onToggleTocDesktop,
  onSelectChapter,
  onCreateChapter,
  onDeleteChapters,
  onResizeStart,
  onResetWidth,
}: ReaderTocDesktopSidebarProps) {
  return (
    <aside
      id="reader-toc-sidebar"
      aria-hidden={!showTocDesktop}
      style={{ width: showTocDesktop ? `${widthPx}px` : "0px" }}
      className={`relative hidden shrink-0 self-start overflow-hidden lg:sticky lg:top-14 lg:flex lg:h-[calc(100vh-3.5rem)] lg:flex-col ${
        showTocDesktop
          ? `visible border-r opacity-100 ${palette.border}`
          : "invisible pointer-events-none border-r-0 opacity-0"
      } ${palette.card}`}
    >
      <div className="flex h-full w-full flex-col overflow-hidden">
        <div
          className={`flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2.5 ${palette.border} ${palette.card}`}
        >
          <span className={`truncate text-xs font-semibold tracking-wide ${palette.muted}`}>
            目录 · 共 {chapters.length} 章
          </span>
          <button
            type="button"
            onClick={onToggleTocDesktop}
            aria-controls="reader-toc-sidebar"
            aria-expanded={showTocDesktop}
            aria-label="收起目录"
            title="收起目录 (⌘\ / Ctrl+\)"
            className={`rounded-lg p-1 transition ${palette.muted} ${palette.hover}`}
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
        {!isOffline && onOpenProjectDoc && (
          <div className={`border-b px-2.5 py-2 ${palette.border}`} data-testid="ide-project-docs">
            <div className={`mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider ${palette.muted}`}>
              项目文档
            </div>
            <div className="space-y-0.5 text-xs">
              {(
                [
                  { kind: "world_bible", label: "world.md · 世界观", Icon: BookOpen },
                  { kind: "style_guide", label: "style-guide.md · 文风", Icon: FileCode2 },
                  {
                    kind: "chapter_beats",
                    label: `第${selectedChapter}章细纲 (Beats)`,
                    Icon: ListTree,
                  },
                ] as const
              ).map(({ kind, label, Icon }) => {
                const isActive = activeDocKind === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => onOpenProjectDoc(kind)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                      isActive
                        ? "bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300"
                        : `${palette.text} hover:bg-stone-500/10`
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {!isOffline && onCreateChapter && (
          <div className={`border-b px-2.5 py-2 ${palette.border}`}>
            <button
              type="button"
              onClick={onCreateChapter}
              className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold shadow-xs transition ${palette.accentBtn}`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新建第 {chapters.length + 1} 章（手写/共创）
            </button>
            {onDeleteChapters && chapters.length > 0 && (
              <button
                type="button"
                onClick={onDeleteChapters}
                className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${palette.muted} ${palette.hover}`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                删除最后几章
              </button>
            )}
          </div>
        )}
        <ReaderTocList
          chapters={chapters}
          selectedChapter={selectedChapter}
          maxChapterRead={maxChapterRead}
          isOffline={isOffline}
          cachedChapterSet={cachedChapterSet}
          palette={palette}
          onSelectChapter={onSelectChapter}
        />
        </div>
        {/* Dedicated Bottom Export Dock */}
        <div className={`shrink-0 border-t px-3 py-2.5 ${palette.border} ${palette.bg}`}>
          <div className={`mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider ${palette.muted}`}>
            <Download className="h-3 w-3" />
            导出书稿
          </div>
          <div className="grid grid-cols-4 gap-1">
            <a
              href={api.exportUrl(slug, "epub")}
              className="flex items-center justify-center rounded-lg bg-amber-500/15 py-1 text-[11px] font-semibold text-amber-800 transition hover:bg-amber-500/25 dark:text-amber-300"
              title="导出标准 EPUB 3 电子书（Apple Books / Kindle / 微信读书）"
            >
              EPUB
            </a>
            <a
              href={api.exportUrl(slug, "docx")}
              data-testid="export-docx-link"
              className={`flex items-center justify-center rounded-lg border py-1 text-[11px] font-medium transition ${palette.border} ${palette.card} ${palette.hover}`}
              title="导出 Word 出版级书稿 (.docx，含封面简介、卷章分级标题与中文首行缩进)"
            >
              DOCX
            </a>
            <a
              href={api.exportUrl(slug, "webnovel")}
              data-testid="export-webnovel-link"
              className={`flex items-center justify-center rounded-lg border py-1 text-[11px] font-medium transition ${palette.border} ${palette.card} ${palette.hover}`}
              title="导出网文平台投稿排版 TXT（起点/番茄规范：中文全角缩进、双引号规整、去 Markdown）"
            >
              投稿
            </a>
            <a
              href={api.exportUrl(slug, "md")}
              className={`flex items-center justify-center rounded-lg border py-1 text-[11px] font-medium transition ${palette.border} ${palette.card} ${palette.hover}`}
              title="导出整本 Markdown"
            >
              MD
            </a>
          </div>
        </div>
      </div>
      {showTocDesktop && onResizeStart && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调节左侧目录宽度"
          data-testid="ide-left-resizer"
          title="拖拽调节目录栏宽度（双击还原默认）"
          onPointerDown={onResizeStart}
          onDoubleClick={onResetWidth}
          className="absolute top-0 right-0 z-20 hidden h-full w-1.5 cursor-col-resize transition-colors hover:bg-amber-500/50 lg:block"
        />
      )}
    </aside>
  );
});

export interface ReaderTocMobileDrawerProps {
  slug: string;
  open: boolean;
  chapters: ChapterListItem[];
  selectedChapter: number;
  maxChapterRead: number;
  isOffline?: boolean;
  cachedChapterSet?: Set<number>;
  palette: ReaderPalette;
  activeDocKind?: ProjectDocKind | null;
  onOpenProjectDoc?: (kind: ProjectDocKind) => void;
  onClose: () => void;
  onSelectChapter: (chapterNumber: number, title?: string) => void;
  onCreateChapter?: () => void;
  onDeleteChapters?: () => void;
}

export function ReaderTocMobileDrawer({
  slug,
  open,
  chapters,
  selectedChapter,
  maxChapterRead,
  isOffline = false,
  cachedChapterSet,
  palette,
  activeDocKind,
  onOpenProjectDoc,
  onClose,
  onSelectChapter,
  onCreateChapter,
  onDeleteChapters,
}: ReaderTocMobileDrawerProps) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex lg:hidden">
      <div className="fixed inset-0 bg-stone-950/50" onClick={onClose} />
      <div className={`relative z-10 flex h-full w-80 max-w-[85vw] flex-col ${palette.card}`}>
        <div className={`flex items-center justify-between border-b px-4 py-3 ${palette.border}`}>
          <span className="font-semibold">目录（{chapters.length} 章）</span>
          <button
            type="button"
            onClick={onClose}
            title="关闭目录抽屉"
            aria-label="关闭目录抽屉"
            className="p-1"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {!isOffline && onOpenProjectDoc && (
          <div className={`border-b px-2.5 py-2 ${palette.border}`} data-testid="ide-project-docs">
            <div className={`mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider ${palette.muted}`}>
              项目文档
            </div>
            <div className="space-y-0.5 text-xs">
              {(
                [
                  { kind: "world_bible", label: "world.md · 世界观", Icon: BookOpen },
                  { kind: "style_guide", label: "style-guide.md · 文风", Icon: FileCode2 },
                  {
                    kind: "chapter_beats",
                    label: `第${selectedChapter}章细纲 (Beats)`,
                    Icon: ListTree,
                  },
                ] as const
              ).map(({ kind, label, Icon }) => {
                const isActive = activeDocKind === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      onOpenProjectDoc(kind);
                      onClose();
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                      isActive
                        ? "bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300"
                        : `${palette.text} hover:bg-stone-500/10`
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {!isOffline && onCreateChapter && (
            <div className={`border-b p-2.5 ${palette.border}`}>
              <button
                type="button"
                onClick={() => {
                  onCreateChapter();
                  onClose();
                }}
                className={`flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${palette.accentBtn}`}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建第 {chapters.length + 1} 章（手写/共创）
              </button>
              {onDeleteChapters && chapters.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                  onDeleteChapters();
                  onClose();
                }}
                  className={`mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs transition ${palette.muted} ${palette.hover}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  删除最后几章
                </button>
              )}
            </div>
          )}
          <ReaderTocList
            chapters={chapters}
            selectedChapter={selectedChapter}
            maxChapterRead={maxChapterRead}
            isOffline={isOffline}
            cachedChapterSet={cachedChapterSet}
            palette={palette}
            onSelectChapter={onSelectChapter}
            onAfterSelect={onClose}
          />
        </div>
        <div className={`grid grid-cols-4 gap-1.5 border-t p-3 text-xs ${palette.border} ${palette.bg}`}>
          <a
            href={api.exportUrl(slug, "epub")}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-amber-500/15 py-1.5 font-semibold text-amber-800 dark:text-amber-300"
          >
            EPUB
          </a>
          <a
            href={api.exportUrl(slug, "docx")}
            className={`inline-flex items-center justify-center rounded-lg border py-1.5 font-medium ${palette.border} ${palette.card}`}
          >
            DOCX
          </a>
          <a
            href={api.exportUrl(slug, "webnovel")}
            className={`inline-flex items-center justify-center rounded-lg border py-1.5 font-medium ${palette.border} ${palette.card}`}
          >
            投稿
          </a>
          <a
            href={api.exportUrl(slug, "md")}
            className={`inline-flex items-center justify-center rounded-lg border py-1.5 font-medium ${palette.border} ${palette.card}`}
          >
            MD
          </a>
        </div>
      </div>
    </div>
  );
}
