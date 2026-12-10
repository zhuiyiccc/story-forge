import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileCheck2,
  GitCompareArrows,
  Headphones,
  Image as ImageIcon,
  List,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Square,
  Sun,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api";
import { useSpeechReader } from "../hooks/useSpeechReader";
import type {
  ChapterDetail,
  ChapterListItem,
  FontSize,
  LintReport,
  ReadingTheme,
} from "../types";
import { BookSearchModal } from "./BookSearchModal";
import { MediaStudioModal } from "./MediaStudioModal";
import { ModelSettingsModal } from "./ModelSettingsModal";
import { TextDiffModal } from "./TextDiffModal";

interface ReaderViewProps {
  slug: string;
  title: string;
  chapters: ChapterListItem[];
  selectedChapter: number;
  onSelectChapter: (num: number) => void;
  theme: ReadingTheme;
  onThemeChange: (t: ReadingTheme) => void;
  fontSize: FontSize;
  onFontSizeChange: (f: FontSize) => void;
  onChapterEdited: () => void;
}

const THEME_CLASSES: Record<ReadingTheme, { bg: string; card: string; text: string; muted: string; border: string }> = {
  light: {
    bg: "bg-stone-50",
    card: "bg-white",
    text: "text-stone-900",
    muted: "text-stone-500",
    border: "border-stone-200",
  },
  sepia: {
    bg: "bg-[#f4ecd8]",
    card: "bg-[#fbf6ea]",
    text: "text-[#3d3122]",
    muted: "text-[#7c6a53]",
    border: "border-[#e3d5b8]",
  },
  dark: {
    bg: "bg-stone-950",
    card: "bg-stone-900",
    text: "text-stone-100",
    muted: "text-stone-400",
    border: "border-stone-800",
  },
};

const FONT_SIZE_CLASS: Record<FontSize, string> = {
  sm: "text-[16px]",
  md: "text-[18px]",
  lg: "text-[20px]",
};

const SPEECH_RATES = [0.8, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];

function renderParagraphWithHighlight(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const tokens = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return text;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="rounded bg-amber-300/85 px-0.5 text-stone-950">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export function ReaderView({
  slug,
  title,
  chapters,
  selectedChapter,
  onSelectChapter,
  theme,
  onThemeChange,
  fontSize,
  onFontSizeChange,
  onChapterEdited,
}: ReaderViewProps) {
  const [detail, setDetail] = useState<ChapterDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [showTocMobile, setShowTocMobile] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [editLint, setEditLint] = useState<LintReport | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [showReviseBox, setShowReviseBox] = useState(false);
  const [reviseNote, setReviseNote] = useState("");
  const [reviseMode, setReviseMode] = useState<"polish" | "rewrite">("polish");
  const [revising, setRevising] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [justManualSaved, setJustManualSaved] = useState(false);

  // New reader capabilities: search, diff, chapter illustrations, TTS audio mode
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [highlightQuery, setHighlightQuery] = useState("");
  const [showDiffModal, setShowDiffModal] = useState(false);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [showImageSettingsModal, setShowImageSettingsModal] = useState(false);
  const [showAudioBar, setShowAudioBar] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const paragraphRefs = useRef<Array<HTMLParagraphElement | null>>([]);
  const palette = THEME_CLASSES[theme];

  const reloadChapter = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!selectedChapter || chapters.length === 0) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setEditing(false);
    setEditLint(null);
    setSaveMessage(null);
    api
      .getChapter(slug, selectedChapter)
      .then((d) => {
        if (!cancelled) {
          setDetail(d);
          setEditTitle(d.title);
          setEditBody(d.body);
        }
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, selectedChapter, chapters.length, reloadNonce]);

  // Global Cmd+K / Ctrl+K shortcut for cross-chapter search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowSearchModal(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentIdx = chapters.findIndex((c) => c.chapterNumber === selectedChapter);
  const prevCh = currentIdx > 0 ? chapters[currentIdx - 1] : null;
  const nextCh = currentIdx >= 0 && currentIdx < chapters.length - 1 ? chapters[currentIdx + 1] : null;

  const paragraphs = useMemo(
    () =>
      (detail?.body ?? "")
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean),
    [detail?.body],
  );

  const handleRequestNextChapter = useCallback(() => {
    if (nextCh) {
      onSelectChapter(nextCh.chapterNumber);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [nextCh, onSelectChapter]);

  const speech = useSpeechReader({
    bookTitle: title,
    chapterKey: `${slug}:${detail?.chapterNumber ?? selectedChapter}`,
    chapterTitle: detail ? `第${detail.chapterNumber}章 ${detail.title}` : `第${selectedChapter}章`,
    paragraphs,
    hasNextChapter: Boolean(nextCh),
    onRequestNextChapter: handleRequestNextChapter,
  });

  // Auto-scroll to currently spoken paragraph
  useEffect(() => {
    if (speech.activeIndex >= 0 && speech.status !== "idle") {
      const el = paragraphRefs.current[speech.activeIndex];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }, [speech.activeIndex, speech.status]);

  // Auto-scroll to first search match when jumping from BookSearchModal
  useEffect(() => {
    if (!highlightQuery.trim() || loading || paragraphs.length === 0) return;
    const firstToken = highlightQuery.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (!firstToken) return;
    const hitIdx = paragraphs.findIndex((p) => p.toLowerCase().includes(firstToken));
    if (hitIdx >= 0) {
      const timer = window.setTimeout(() => {
        paragraphRefs.current[hitIdx]?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [highlightQuery, loading, detail?.chapterNumber, paragraphs]);

  const highlightMatchParagraphs = useMemo(() => {
    const q = highlightQuery.trim().toLowerCase();
    if (!q) return 0;
    const tokens = q.split(/\s+/).filter(Boolean);
    return paragraphs.filter((p) => {
      const lower = p.toLowerCase();
      return tokens.some((t) => lower.includes(t));
    }).length;
  }, [highlightQuery, paragraphs]);

  const handleSaveEdit = async () => {
    if (!detail) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await api.saveChapter(slug, detail.chapterNumber, {
        title: editTitle.trim(),
        body: editBody,
      });
      setDetail({ ...detail, title: editTitle.trim(), body: editBody, hasDiff: true });
      setEditLint(res.lintReport);
      setEditing(false);
      setJustManualSaved(true);
      setSaveMessage(`已保存，实时双向 Linter 得分：${res.lintReport.score}/100 (${res.lintReport.verdict})`);
      onChapterEdited();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDirectorRevise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !reviseNote.trim()) return;
    setRevising(true);
    setSaveMessage(null);
    try {
      await api.reviseChapter(slug, detail.chapterNumber, {
        instruction: reviseNote.trim(),
        mode: reviseMode,
      });
      setShowReviseBox(false);
      setReviseNote("");
      setSaveMessage(
        `已提交第 ${detail.chapterNumber} 章${reviseMode === "polish" ? "定点精修" : "带意见重写"}任务，可在「自动创作」查看实时流，完成后自动刷新。`,
      );
      onChapterEdited();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setRevising(false);
    }
  };

  const handleResyncState = async () => {
    if (!detail) return;
    setResyncing(true);
    try {
      await api.resyncChapter(slug, detail.chapterNumber);
      setJustManualSaved(false);
      setSaveMessage(`已启动第 ${detail.chapterNumber} 章记忆账本重同步（Archivist），完成后自动更新。`);
      onChapterEdited();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setResyncing(false);
    }
  };

  if (chapters.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
        <FileCheck2 className="mb-3 h-10 w-10 text-stone-400" />
        <p className="text-base font-medium text-stone-700">《{title}》尚未生成章节</p>
        <p className="mt-1 text-sm text-stone-500">
          切换到「自动创作」标签页，点击「开始生成」即可边生成边实时追更阅读。
        </p>
      </div>
    );
  }

  const activeLint = editLint ?? detail?.review?.postPolishLint ?? detail?.review?.prePolishLint;

  const renderTocList = () => (
    <div className="space-y-1 p-2">
      {chapters.map((ch) => {
        const active = ch.chapterNumber === selectedChapter;
        return (
          <button
            key={ch.chapterNumber}
            type="button"
            onClick={() => {
              onSelectChapter(ch.chapterNumber);
              setShowTocMobile(false);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
              active
                ? "bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-400"
                : `${palette.text} hover:bg-stone-500/10`
            }`}
          >
            <span className="truncate pr-2">
              <span className={`mr-1.5 text-xs ${palette.muted}`}>第{ch.chapterNumber}章</span>
              {ch.title}
            </span>
            {ch.finalScore !== null && (
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  ch.finalScore >= 88
                    ? "bg-emerald-500/15 text-emerald-700"
                    : "bg-stone-500/10 text-stone-500"
                }`}
              >
                {ch.finalScore}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className={`flex min-h-[calc(100vh-3.5rem)] items-start ${palette.bg} ${palette.text} transition-colors`}>
      {/* Desktop TOC Sidebar (pinned independently while reading) */}
      <aside
        className={`hidden w-72 shrink-0 self-start overflow-y-auto border-r lg:sticky lg:top-14 lg:block lg:h-[calc(100vh-3.5rem)] ${palette.border} ${palette.card}`}
      >
        <div className={`sticky top-0 z-10 flex items-center justify-between border-b px-4 py-3 ${palette.border} ${palette.card}`}>
          <span className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            目录（{chapters.length} 章）
          </span>
          <div className="flex items-center gap-1">
            <a
              href={api.exportUrl(slug, "epub")}
              className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-700 hover:bg-amber-500/25"
              title="导出标准 EPUB 3 电子书（Apple Books / Kindle / 微信读书）"
            >
              <Download className="h-3.5 w-3.5" />
              EPUB
            </a>
            <a
              href={api.exportUrl(slug, "txt")}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-stone-500/10 ${palette.muted}`}
              title="导出整本 TXT"
            >
              TXT
            </a>
            <a
              href={api.exportUrl(slug, "md")}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-stone-500/10 ${palette.muted}`}
              title="导出整本 Markdown"
            >
              MD
            </a>
          </div>
        </div>
        {renderTocList()}
      </aside>

      {/* Main Reading Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Reading Toolbar */}
        <div
          className={`sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 backdrop-blur ${palette.border} ${palette.card}/95`}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTocMobile(true)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium lg:hidden ${palette.border}`}
            >
              <List className="h-4 w-4" />
              目录
            </button>
            <span className={`text-xs ${palette.muted}`}>
              第 {selectedChapter} / {chapters.length} 章
              {detail?.summary && ` · ${detail.summary.wordCount} 字`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Cross-chapter Search */}
            <button
              type="button"
              onClick={() => setShowSearchModal(true)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:bg-stone-500/10 ${palette.border}`}
              title="全书跨章检索 (⌘K / Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">搜全书</span>
              <kbd className={`hidden rounded border px-1 text-[10px] xl:inline ${palette.border} ${palette.muted}`}>
                ⌘K
              </kbd>
            </button>

            {/* Audio Book / TTS Speech Mode */}
            {speech.supported && (
              <button
                type="button"
                onClick={() => {
                  if (!showAudioBar) {
                    setShowAudioBar(true);
                    if (speech.status === "idle" && paragraphs.length > 0) {
                      speech.play(0);
                    }
                  } else {
                    speech.stop();
                    setShowAudioBar(false);
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${palette.border} ${
                  showAudioBar || speech.status === "playing"
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "hover:bg-stone-500/10"
                }`}
                title="AI 语音听书模式（逐段高亮跟读，支持手机与桌面）"
              >
                <Headphones className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {speech.status === "playing" ? "听书中" : "听书"}
                </span>
              </button>
            )}

            {/* Chapter Illustration */}
            {detail && (
              <button
                type="button"
                onClick={() => setShowMediaModal(true)}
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
                onClick={() => setShowDiffModal(true)}
                className={`inline-flex items-center gap-1 rounded-lg border border-amber-400/70 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-700 transition hover:bg-amber-500/20`}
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

            <button
              type="button"
              onClick={() => setShowReviseBox((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                showReviseBox ? "bg-amber-600 text-white border-amber-600" : ""
              }`}
              title="输入一句话导演意见，让 AI 定点精修或重写本章"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">批注返工</span>
            </button>

            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                editing ? "bg-amber-500 text-white border-amber-500" : ""
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{editing ? "取消编辑" : "手改"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${palette.border} ${
                showInspector ? "bg-stone-900 text-white border-stone-900" : ""
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>质检</span>
            </button>
          </div>
        </div>

        {/* Chapter Content */}
        <article
          className={`mx-auto w-full max-w-[72ch] flex-1 px-5 py-8 sm:px-8 sm:py-10 ${
            showAudioBar ? "pb-36" : ""
          }`}
        >
          {highlightQuery.trim() && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-500/15 px-3.5 py-2 text-xs text-amber-900">
              <span>
                正在高亮检索词「<strong>{highlightQuery}</strong>」· 本章共 {highlightMatchParagraphs} 段命中
              </span>
              <button
                type="button"
                onClick={() => setHighlightQuery("")}
                className="inline-flex items-center gap-1 rounded-md bg-white/80 px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-white"
              >
                <X className="h-3 w-3" />
                清除高亮
              </button>
            </div>
          )}

          {saveMessage && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-500/15 px-4 py-2.5 text-xs font-medium text-emerald-700">
              <span>{saveMessage}</span>
              {justManualSaved && (
                <button
                  type="button"
                  disabled={resyncing}
                  onClick={() => void handleResyncState()}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${resyncing ? "animate-spin" : ""}`} />
                  同步记忆账本 (Archivist)
                </button>
              )}
            </div>
          )}

          {showReviseBox && detail && (
            <form
              onSubmit={handleDirectorRevise}
              className={`mb-5 space-y-2.5 rounded-2xl border p-4 text-xs ${palette.border} ${palette.card}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">导演批注返工 · 第 {detail.chapterNumber} 章</span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      checked={reviseMode === "polish"}
                      onChange={() => setReviseMode("polish")}
                    />
                    定点精修（保原结构，快）
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input
                      type="radio"
                      checked={reviseMode === "rewrite"}
                      onChange={() => setReviseMode("rewrite")}
                    />
                    带意见重写（含 Critic 复审）
                  </label>
                </div>
              </div>
              <textarea
                rows={3}
                value={reviseNote}
                onChange={(e) => setReviseNote(e.target.value)}
                placeholder="输入具体修改意见，例如：把结尾改成温雨棠当面反问；加强邵家栋的礼貌威胁腔调，去掉最后一段折纸动作..."
                className={`w-full rounded-xl border p-2.5 text-xs ${palette.border} ${palette.bg}`}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowReviseBox(false)}
                  className={`rounded-lg border px-3 py-1.5 ${palette.border}`}
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={revising || !reviseNote.trim()}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {revising ? "提交中..." : "执行导演返工"}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className={`py-20 text-center text-sm ${palette.muted}`}>正在加载章节正文...</div>
          ) : detail ? (
            editing ? (
              <div className="space-y-4">
                <input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className={`w-full rounded-xl border px-4 py-2.5 text-lg font-bold ${palette.border} ${palette.card}`}
                />
                <textarea
                  rows={22}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className={`reader-serif w-full rounded-xl border p-4 text-base leading-8 ${palette.border} ${palette.card}`}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className={`rounded-lg border px-4 py-2 text-sm ${palette.border}`}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveEdit}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {saving ? "保存并质检中..." : "保存并实时运行 Linter"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <header className={`mb-8 border-b pb-5 ${palette.border}`}>
                  <div className={`mb-1.5 flex flex-wrap items-center gap-2 text-xs ${palette.muted}`}>
                    <span>第 {detail.summary?.volumeNumber ?? 1} 卷</span>
                    <span>·</span>
                    <span>第 {detail.chapterNumber} 章</span>
                    {detail.summary?.emotionalBeat && (
                      <>
                        <span>·</span>
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700">
                          {detail.summary.emotionalBeat}
                        </span>
                      </>
                    )}
                    {detail.review && (
                      <>
                        <span>·</span>
                        <span>综合 {detail.review.finalScore}/100</span>
                      </>
                    )}
                  </div>
                  <h1 className="reader-serif text-2xl font-bold tracking-tight sm:text-3xl">
                    第{detail.chapterNumber}章 {detail.title}
                  </h1>
                </header>

                {/* Chapter Illustration */}
                {detail.illustration && (
                  <figure
                    className={`group relative mb-8 overflow-hidden rounded-2xl border shadow-sm ${palette.border} ${palette.card}`}
                  >
                    <img
                      src={detail.illustration.url}
                      alt={detail.illustration.caption || `第${detail.chapterNumber}章插画`}
                      className="max-h-[420px] w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMediaModal(true)}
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
                  <div className={`mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs ${palette.text}`}>
                    <Volume2 className="mr-1.5 inline h-3.5 w-3.5 text-emerald-600" />
                    听书模式已开启：点击正文任意段落即可从该段起播。
                  </div>
                )}

                <div className={`reader-serif reader-prose ${FONT_SIZE_CLASS[fontSize]}`}>
                  {paragraphs.map((p, idx) => {
                    const isSpoken = showAudioBar && speech.activeIndex === idx;
                    return (
                      <p
                        key={idx}
                        ref={(el) => {
                          paragraphRefs.current[idx] = el;
                        }}
                        onClick={showAudioBar ? () => speech.jumpTo(idx) : undefined}
                        className={`${
                          showAudioBar ? "cursor-pointer rounded-lg px-2 py-1 -mx-2 transition-colors" : ""
                        } ${
                          isSpoken
                            ? "border-l-4 border-emerald-500 bg-emerald-500/15 pl-3 font-medium"
                            : showAudioBar
                              ? "hover:bg-stone-500/10"
                              : ""
                        }`}
                      >
                        {renderParagraphWithHighlight(p, highlightQuery)}
                      </p>
                    );
                  })}
                </div>

                {/* Prev / Next Navigation */}
                <footer
                  className={`mt-12 flex items-center justify-between gap-3 border-t pt-6 pb-12 ${palette.border}`}
                >
                  <button
                    type="button"
                    disabled={!prevCh}
                    onClick={() => {
                      if (prevCh) {
                        onSelectChapter(prevCh.chapterNumber);
                        window.scrollTo({ top: 0, behavior: "smooth" });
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
                        onSelectChapter(nextCh.chapterNumber);
                        window.scrollTo({ top: 0, behavior: "smooth" });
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
            )
          ) : null}
        </article>
      </div>

      {/* Review & Beats Inspector Drawer (also pinned independently on wide screens) */}
      {showInspector && detail && (
        <aside
          className={`fixed inset-y-0 right-0 z-40 w-full max-w-md overflow-y-auto border-l p-5 shadow-2xl xl:sticky xl:top-14 xl:z-auto xl:h-[calc(100vh-3.5rem)] xl:w-96 xl:self-start xl:shadow-none ${palette.border} ${palette.card}`}
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-bold">本章质检与精修档案</h3>
            <button
              type="button"
              onClick={() => setShowInspector(false)}
              className="rounded p-1 hover:bg-stone-500/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {detail.review ? (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                  <div className={palette.muted}>Linter</div>
                  <div className="mt-0.5 text-lg font-bold text-emerald-600">
                    {activeLint?.score ?? "-"}
                  </div>
                </div>
                <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                  <div className={palette.muted}>Critic 综合</div>
                  <div className="mt-0.5 text-lg font-bold">{detail.review.criticReview.overallScore}</div>
                </div>
                <div className={`rounded-xl border p-2.5 text-center ${palette.border}`}>
                  <div className={palette.muted}>人味自然度</div>
                  <div className="mt-0.5 text-lg font-bold text-amber-600">
                    {detail.review.criticReview.naturalnessScore}
                  </div>
                </div>
              </div>

              <div className={`rounded-xl border p-3 ${palette.border}`}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold">LineEditor 定点精修</span>
                  {detail.hasDiff && (
                    <button
                      type="button"
                      onClick={() => setShowDiffModal(true)}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/25"
                    >
                      <GitCompareArrows className="h-3 w-3" />
                      查看 Diff
                    </button>
                  )}
                </div>
                <div className={palette.muted}>
                  状态：<strong>{detail.review.lineEditorDecision}</strong> · 字数：
                  {detail.review.wordCountBeforePolish} → {detail.review.wordCountAfterPolish}
                </div>
              </div>

              {activeLint && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">双向零成本检测指标</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <span>Tier1 套话：{activeLint.metrics.tier1Count}</span>
                    <span>Tier2 套话：{activeLint.metrics.tier2Count}</span>
                    <span>跨章回声：{activeLint.metrics.crossChapterEchoCount}</span>
                    <span>解释墙：{activeLint.metrics.expositionWallCount}</span>
                    <span>电报体：{activeLint.metrics.telegraphicRuns}</span>
                    <span>汇报对白：{activeLint.metrics.lectureDialogueCount}</span>
                    <span>微动作癖：{activeLint.metrics.microTicCount ?? 0}</span>
                    <span>收尾复读：{activeLint.metrics.endingMotifEchoCount ?? 0}</span>
                  </div>
                  {activeLint.issues.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-stone-500/15 pt-2 text-[11px] text-amber-700">
                      {activeLint.issues.map((iss, i) => (
                        <li key={i}>• [{iss.code}] {iss.detail}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {detail.review.criticReview.oocIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的声线/OOC 修正点</div>
                  <ul className="space-y-1.5">
                    {detail.review.criticReview.oocIssues.map((o, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-purple-700">[{o.character}]</span>{" "}
                        {o.description}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.naturalnessIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的人味润色点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.naturalnessIssues.map((n, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-amber-700">
                          [P{n.paragraphIndex}/{n.type}]
                        </span>{" "}
                        {n.polishAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.bloatIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的废话删减点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.bloatIssues.map((b, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-rose-600">
                          [P{b.paragraphIndex}/{b.type}]
                        </span>{" "}
                        {b.trimAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className={`text-xs ${palette.muted}`}>本章暂无审校日志。</p>
          )}

          {detail.beats && (
            <div className={`mt-4 rounded-xl border p-3 text-xs ${palette.border}`}>
              <div className="mb-2 font-semibold">本章 L3 细纲节拍（{detail.beats.beats.length}）</div>
              <ol className="space-y-2">
                {detail.beats.beats.map((b) => (
                  <li key={b.order} className="leading-relaxed">
                    <strong>{b.order}. [{b.sceneLocation}]</strong> {b.action}
                    {b.obstacle && <div className="text-rose-600">↳ 阻力：{b.obstacle}</div>}
                    {b.turn && <div className="text-amber-700">↳ 转折：{b.turn}</div>}
                    <div className="text-emerald-700">↳ 变化：{b.delta}</div>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </aside>
      )}

      {/* Mobile TOC Slide-over */}
      {showTocMobile && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-stone-950/50" onClick={() => setShowTocMobile(false)} />
          <div className={`relative z-10 flex h-full w-80 max-w-[85vw] flex-col ${palette.card}`}>
            <div className={`flex items-center justify-between border-b px-4 py-3 ${palette.border}`}>
              <span className="font-semibold">目录（{chapters.length} 章）</span>
              <button type="button" onClick={() => setShowTocMobile(false)} className="p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderTocList()}</div>
            <div className={`flex items-center justify-around border-t p-3 text-xs ${palette.border}`}>
              <a
                href={api.exportUrl(slug, "epub")}
                className="inline-flex items-center gap-1 font-semibold text-amber-700"
              >
                <Download className="h-4 w-4" /> EPUB
              </a>
              <a href={api.exportUrl(slug, "txt")} className="inline-flex items-center gap-1 font-medium">
                <Download className="h-4 w-4" /> TXT
              </a>
              <a href={api.exportUrl(slug, "md")} className="inline-flex items-center gap-1 font-medium">
                <Download className="h-4 w-4" /> MD
              </a>
            </div>
          </div>
        </div>
      )}
      {/* Floating Audio / TTS Player Bar */}
      {showAudioBar && speech.supported && detail && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-6 sm:pb-4 pointer-events-none">
          <div
            className={`pointer-events-auto mx-auto flex max-w-3xl flex-col gap-2 rounded-2xl border p-3 shadow-2xl backdrop-blur ${palette.border} ${palette.card}/95`}
          >
            {/* Progress bar */}
            <div className="h-1 w-full overflow-hidden rounded-full bg-stone-500/15">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{
                  width: `${
                    paragraphs.length > 0 && speech.activeIndex >= 0
                      ? Math.min(100, Math.round(((speech.activeIndex + 1) / paragraphs.length) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Playback controls */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={speech.prevParagraph}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border}`}
                  title="上一段"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={speech.togglePlayPause}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-700"
                  title={speech.status === "playing" ? "暂停" : "播放"}
                >
                  {speech.status === "playing" ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 translate-x-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={speech.nextParagraph}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border}`}
                  title="下一段"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={speech.stop}
                  className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border}`}
                  title="停止"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
                <div className="ml-1 min-w-0">
                  <div className="max-w-[160px] truncate text-xs font-semibold sm:max-w-[220px]">
                    第{detail.chapterNumber}章 {detail.title}
                  </div>
                  <div className={`text-[11px] ${palette.muted}`}>
                    {speech.activeIndex >= 0
                      ? `第 ${speech.activeIndex + 1} / ${paragraphs.length} 段`
                      : `准备朗读（共 ${paragraphs.length} 段）`}
                  </div>
                </div>
              </div>

              {/* Rate, Voice, Auto-next, Close */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <select
                  value={speech.rate}
                  onChange={(e) => speech.setRate(Number(e.target.value))}
                  className={`rounded-lg border px-2 py-1 text-xs ${palette.border} ${palette.bg}`}
                  title="朗读倍速"
                >
                  {SPEECH_RATES.map((r) => (
                    <option key={r} value={r}>
                      {r.toFixed(r % 1 === 0 ? 1 : 2).replace(/0$/, "")}x
                    </option>
                  ))}
                </select>

                {speech.voices.length > 0 && (
                  <select
                    value={speech.voiceURI}
                    onChange={(e) => speech.setVoiceURI(e.target.value)}
                    className={`max-w-[140px] truncate rounded-lg border px-2 py-1 text-xs sm:max-w-[180px] ${palette.border} ${palette.bg}`}
                    title="选择系统朗读声线"
                  >
                    {speech.voices.slice(0, 24).map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                )}

                <label className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 ${palette.border}`}>
                  <input
                    type="checkbox"
                    checked={speech.autoNextChapter}
                    onChange={(e) => speech.setAutoNextChapter(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                  <span className="whitespace-nowrap text-[11px]">连播下章</span>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    speech.stop();
                    setShowAudioBar(false);
                  }}
                  className={`rounded-lg p-1.5 hover:bg-stone-500/10 ${palette.muted}`}
                  title="关闭听书条"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cross-Chapter Full-Text Search Modal */}
      <BookSearchModal
        open={showSearchModal}
        slug={slug}
        bookTitle={title}
        onClose={() => setShowSearchModal(false)}
        onJumpToChapter={(chNum, q) => {
          setHighlightQuery(q);
          if (chNum !== selectedChapter) {
            onSelectChapter(chNum);
          }
        }}
      />

      {/* Chapter LineEditor / Revision Diff Modal */}
      {detail && (
        <TextDiffModal
          open={showDiffModal}
          slug={slug}
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          onClose={() => setShowDiffModal(false)}
        />
      )}

      {/* Chapter Illustration Studio Modal */}
      {detail && (
        <MediaStudioModal
          open={showMediaModal}
          slug={slug}
          bookTitle={title}
          target="chapter"
          chapterNumber={detail.chapterNumber}
          chapterTitle={detail.title}
          existingUrl={detail.illustration?.url}
          existingCaption={detail.illustration?.caption}
          onClose={() => setShowMediaModal(false)}
          onUpdated={() => {
            reloadChapter();
            onChapterEdited();
          }}
          onOpenImageSettings={() => {
            setShowMediaModal(false);
            setShowImageSettingsModal(true);
          }}
        />
      )}

      {/* Quick Image Provider Settings Modal */}
      <ModelSettingsModal
        open={showImageSettingsModal}
        initialTab="image"
        onClose={() => setShowImageSettingsModal(false)}
        onChanged={() => {
          setShowImageSettingsModal(false);
          setShowMediaModal(true);
        }}
      />
    </div>
  );
}
