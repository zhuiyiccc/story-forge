import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, Loader2, Search, X } from "lucide-react";
import { api } from "../api";
import { searchOfflineChapters } from "../offline/offlineStore";
import type { SearchHitItem } from "../types";
import { isImeComposing } from "../utils/keyboard";

interface BookSearchModalProps {
  open: boolean;
  slug: string;
  bookTitle: string;
  isOffline?: boolean;
  onClose: () => void;
  onJumpToChapter: (chapterNumber: number, query: string) => void;
}

function renderHighlightedText(text: string, query: string) {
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
      <mark key={idx} className="rounded bg-amber-300/80 px-0.5 font-semibold text-stone-950">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export function BookSearchModal({
  open,
  slug,
  bookTitle,
  isOffline = false,
  onClose,
  onJumpToChapter,
}: BookSearchModalProps) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHitItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  // Debounced live search
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      setSearched(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const runSearch = async () => {
        if (isOffline) {
          return searchOfflineChapters(slug, trimmed, 30);
        }
        try {
          const res = await api.searchNovel(slug, trimmed, 30);
          return res.hits;
        } catch {
          return searchOfflineChapters(slug, trimmed, 30);
        }
      };
      runSearch()
        .then((foundHits) => {
          if (!cancelled) {
            setHits(foundHits);
            setSelectedIdx(0);
            setSearched(true);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setHits([]);
            setSearched(true);
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, slug, query, isOffline]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => (hits.length > 0 ? (i + 1) % hits.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => (hits.length > 0 ? (i - 1 + hits.length) % hits.length : 0));
      } else if (e.key === "Enter" && hits.length > 0) {
        const picked = hits[selectedIdx];
        if (picked) {
          e.preventDefault();
          onJumpToChapter(picked.chapterNumber, query.trim());
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, hits, selectedIdx, query, onJumpToChapter, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`全书检索 · ${bookTitle}`}
      className="fixed inset-0 z-50 flex items-start justify-center bg-stone-950/60 p-4 pt-[10vh]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[76vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-transparent bg-white text-stone-900 shadow-2xl dark:border-stone-700/80 dark:bg-stone-900 dark:text-stone-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 border-b border-stone-200 px-4 py-3.5 dark:border-stone-800">
          <Search className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`在《${bookTitle}》全书正文中检索人物、伏笔、器物或关键词...`}
            className="w-full bg-transparent text-sm outline-none placeholder:text-stone-400 dark:placeholder:text-stone-500"
          />
          {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-stone-400" />}
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              title="清空搜索词"
              aria-label="清空搜索词"
              className="rounded p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800 dark:hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <kbd className="hidden rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-[10px] font-medium text-stone-500 sm:inline dark:border-stone-700 dark:bg-stone-800 dark:text-stone-400">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-3">
          {!query.trim() ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-stone-400 dark:text-stone-500">
              <BookOpen className="mb-2 h-7 w-7 text-stone-300 dark:text-stone-600" />
              <p>输入任意关键词即时跨章检索（SQLite FTS5 + 精准片段定位）</p>
              <p className="mt-1">点击结果将直接跳转至对应章节并高亮命中词句</p>
            </div>
          ) : searched && hits.length === 0 && !loading ? (
            <div className="py-12 text-center text-sm text-stone-500 dark:text-stone-400">
              全书暂未找到包含「<span className="font-semibold text-stone-800 dark:text-stone-200">{query.trim()}</span>」的章节。
            </div>
          ) : (
            <div className="space-y-1.5">
              {hits.map((hit, idx) => {
                const active = idx === selectedIdx;
                return (
                  <button
                    key={`${hit.chapterNumber}-${idx}`}
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => {
                      onJumpToChapter(hit.chapterNumber, query.trim());
                      onClose();
                    }}
                    className={`group flex w-full flex-col gap-1 rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-amber-300 bg-amber-50/70 dark:border-amber-500/50 dark:bg-amber-500/10"
                        : "border-transparent hover:border-stone-200 hover:bg-stone-50 dark:hover:border-stone-700 dark:hover:bg-stone-800/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                        第{hit.chapterNumber}章 {renderHighlightedText(hit.title, query)}
                      </span>
                      <div className="flex items-center gap-2 text-[11px]">
                        {hit.matchCount !== undefined && hit.matchCount > 0 && (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-800 dark:text-amber-300">
                            命中 {hit.matchCount} 处
                          </span>
                        )}
                        <ArrowRight className="h-3.5 w-3.5 text-stone-400 transition group-hover:translate-x-0.5 group-hover:text-amber-700 dark:group-hover:text-amber-400" />
                      </div>
                    </div>
                    <p className="line-clamp-2 text-xs leading-relaxed text-stone-600 dark:text-stone-400">
                      {renderHighlightedText(hit.excerpt, query)}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-stone-200 bg-stone-50 px-4 py-2 text-[11px] text-stone-500 dark:border-stone-800 dark:bg-stone-950/60 dark:text-stone-400">
          <span>
            {hits.length > 0 ? `共找到 ${hits.length} 章命中` : "快捷键：⌘K / Ctrl+K 打开搜索"}
          </span>
          <span className="hidden sm:inline">↑↓ 选择 · Enter 跳转并高亮</span>
        </div>
      </div>
    </div>
  );
}
