import { useEffect, useState } from "react";
import {
  AtSign,
  BookOpen,
  FileCode2,
  FileText,
  ListTree,
  Loader2,
  X,
} from "lucide-react";
import { api } from "../../api";
import type {
  ChapterBeatsData,
  ChapterListItem,
  ChatContextRef,
} from "../../types";
import type { ReaderPalette } from "./readerTheme";

export type SplitRefSource = "chapter" | "beats" | "world_bible" | "style_guide";

export interface IdeSplitReferencePaneProps {
  slug: string;
  chapters: ChapterListItem[];
  activeChapterNumber: number;
  palette: ReaderPalette;
  refreshNonce?: number;
  onClose: () => void;
  onMentionToChat?: (ref: ChatContextRef) => void;
}

export function IdeSplitReferencePane({
  slug,
  chapters,
  activeChapterNumber,
  palette,
  refreshNonce = 0,
  onClose,
  onMentionToChat,
}: IdeSplitReferencePaneProps) {
  const defaultRefChapter =
    activeChapterNumber > 1
      ? activeChapterNumber - 1
      : chapters[0]?.chapterNumber ?? 1;

  const [source, setSource] = useState<SplitRefSource>("chapter");
  const [refChapterNum, setRefChapterNum] = useState<number>(defaultRefChapter);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chapterTitle, setChapterTitle] = useState("");
  const [chapterBody, setChapterBody] = useState("");
  const [beats, setBeats] = useState<ChapterBeatsData | null>(null);
  const [docMarkdown, setDocMarkdown] = useState("");

  useEffect(() => {
    setRefChapterNum(
      activeChapterNumber > 1
        ? activeChapterNumber - 1
        : chapters[0]?.chapterNumber ?? 1,
    );
  }, [slug, activeChapterNumber]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const load = async () => {
      try {
        if (source === "chapter") {
          const d = await api.getChapter(slug, refChapterNum);
          if (!cancelled) {
            setChapterTitle(d.title);
            setChapterBody(d.body);
          }
        } else if (source === "beats") {
          const res = await api.getChapterBeats(slug, activeChapterNumber);
          if (!cancelled) setBeats(res.beats);
        } else {
          const b = await api.getBible(slug);
          if (!cancelled) {
            setDocMarkdown(
              source === "world_bible" ? b.worldMarkdown : b.styleGuideMarkdown,
            );
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [slug, source, refChapterNum, activeChapterNumber, refreshNonce]);

  const handleMention = () => {
    if (!onMentionToChat) return;
    if (source === "chapter") {
      onMentionToChat({
        kind: "chapter",
        chapterNumber: refChapterNum,
        label: chapterTitle || `第${refChapterNum}章`,
      });
    } else if (source === "beats") {
      onMentionToChat({
        kind: "outline",
        scope: "chapter",
        chapterNumber: activeChapterNumber,
        label: `第${activeChapterNumber}章细纲`,
      });
    } else {
      onMentionToChat({
        kind: "file",
        fileKey: source,
        label: source === "world_bible" ? "世界观设定" : "文风手册",
      });
    }
  };

  return (
    <aside
      data-testid="ide-split-pane"
      className={`flex min-h-[320px] flex-col border-t xl:sticky xl:top-[6.25rem] xl:h-[calc(100vh-6.25rem)] xl:w-[44%] xl:min-w-[300px] xl:max-w-[520px] xl:shrink-0 xl:border-t-0 xl:border-r ${palette.border} ${palette.bg}`}
    >
      {/* Header Controls */}
      <div className={`flex flex-wrap items-center justify-between gap-1.5 border-b px-3 py-2 text-xs ${palette.border} ${palette.card}`}>
        <div className={`inline-flex rounded-lg border p-0.5 text-[11px] ${palette.border}`}>
          {(
            [
              { id: "chapter", label: "前章", Icon: FileText },
              { id: "beats", label: "细纲", Icon: ListTree },
              { id: "world_bible", label: "世界观", Icon: BookOpen },
              { id: "style_guide", label: "文风", Icon: FileCode2 },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSource(id)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                source === id
                  ? palette.accentPillActive
                  : `${palette.muted} hover:bg-stone-500/10`
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {onMentionToChat && (
            <button
              type="button"
              onClick={handleMention}
              title="将当前对照内容 @引用到右侧 AI 对话"
              className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[11px] font-medium hover:bg-stone-500/10 ${palette.border}`}
            >
              <AtSign className="h-3 w-3 text-amber-600" />
              引用
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分屏对照"
            className={`rounded-md p-1 hover:bg-stone-500/10 ${palette.muted}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Chapter picker bar when viewing reference chapter */}
      {source === "chapter" && chapters.length > 0 && (
        <div className={`flex items-center gap-2 border-b px-3 py-1.5 text-xs ${palette.border}`}>
          <span className={`shrink-0 text-[11px] ${palette.muted}`}>对照章节：</span>
          <select
            aria-label="选择分屏对照章节"
            value={refChapterNum}
            onChange={(e) => setRefChapterNum(Number(e.target.value))}
            className={`min-w-0 flex-1 truncate rounded-lg border px-2 py-1 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.card} ${palette.text}`}
          >
            {chapters.map((ch) => (
              <option key={ch.chapterNumber} value={ch.chapterNumber}>
                第{ch.chapterNumber}章 {ch.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className={`flex items-center justify-center py-12 text-xs ${palette.muted}`}>
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin text-amber-600" />
            正在加载对照内容…
          </div>
        ) : error ? (
          <div className="rounded-xl border border-rose-300/70 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        ) : source === "chapter" ? (
          <div>
            <h3 className="reader-serif mb-3 border-b pb-2 text-base font-bold">
              第{refChapterNum}章 {chapterTitle}
            </h3>
            <div className="reader-serif space-y-3 text-sm leading-7">
              {chapterBody
                .split(/\n+/)
                .map((p) => p.trim())
                .filter(Boolean)
                .map((p, idx) => (
                  <p key={idx} className="indent-[2em]">
                    <span className={`mr-1.5 font-mono text-[10px] ${palette.muted}`}>
                      P{idx + 1}
                    </span>
                    {p}
                  </p>
                ))}
            </div>
          </div>
        ) : source === "beats" ? (
          beats ? (
            <div className="space-y-3 text-xs">
              <div className={`rounded-xl border p-3 ${palette.border} ${palette.card}`}>
                <div className="font-bold">
                  第 {beats.chapterNumber} 章 · {beats.title}
                </div>
                {beats.openingBridge && (
                  <p className={`mt-1.5 leading-relaxed ${palette.muted}`}>
                    <strong>承上衔接：</strong>
                    {beats.openingBridge}
                  </p>
                )}
                {beats.coreConflict && (
                  <p className={`mt-1 leading-relaxed ${palette.muted}`}>
                    <strong>核心冲突：</strong>
                    {beats.coreConflict}
                  </p>
                )}
                {beats.payoffPoint && (
                  <p className="mt-1 leading-relaxed text-emerald-700 dark:text-emerald-300">
                    <strong>爽点兑现：</strong>
                    {beats.payoffPoint}
                  </p>
                )}
              </div>
              {beats.beats.map((b) => (
                <div
                  key={b.order}
                  className={`space-y-1 rounded-xl border p-3 ${palette.border} ${palette.card}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${palette.activeSegBtn}`}>
                      Beat {b.order}
                    </span>
                    <span className={`truncate text-[11px] ${palette.muted}`}>
                      {b.sceneLocation} · {b.characters.join("、")}
                    </span>
                  </div>
                  <p className="leading-relaxed">
                    <strong>行动：</strong>
                    {b.action}
                  </p>
                  {b.obstacle && (
                    <p className={`leading-relaxed ${palette.muted}`}>
                      <strong>阻力：</strong>
                      {b.obstacle}
                    </p>
                  )}
                  {b.turn && (
                    <p className="leading-relaxed text-amber-800 dark:text-amber-300">
                      <strong>转折：</strong>
                      {b.turn}
                    </p>
                  )}
                  <p className="leading-relaxed text-emerald-700 dark:text-emerald-300">
                    <strong>落地变化：</strong>
                    {b.delta}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className={`py-8 text-center text-xs ${palette.muted}`}>
              第 {activeChapterNumber} 章暂无结构化 L3 细纲。
            </p>
          )
        ) : (
          <div className="whitespace-pre-wrap text-xs leading-6">
            {docMarkdown || "（文档内容为空）"}
          </div>
        )}
      </div>
    </aside>
  );
}
