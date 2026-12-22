import { useEffect, useState } from "react";
import { AtSign, CheckCircle2, Loader2, RefreshCw, Save } from "lucide-react";
import { api } from "../../api";
import type { ChapterBeatsData, ChatContextRef } from "../../types";
import type { ReaderPalette } from "./readerTheme";

interface IdeDocumentPaneProps {
  slug: string;
  kind: "world_bible" | "style_guide" | "chapter_beats";
  chapterNumber?: number;
  refreshNonce: number;
  palette: ReaderPalette;
  onDirtyChange?: (tabId: string, dirty: boolean) => void;
  onSaved?: () => void;
  onMentionToChat?: (ref: ChatContextRef) => void;
}

export function IdeDocumentPane({
  slug,
  kind,
  chapterNumber,
  refreshNonce,
  palette,
  onDirtyChange,
  onSaved,
  onMentionToChat,
}: IdeDocumentPaneProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [originalText, setOriginalText] = useState("");
  const [text, setText] = useState("");
  const [beatsObj, setBeatsObj] = useState<ChapterBeatsData | null>(null);

  const tabId = kind === "chapter_beats" ? `beats:${chapterNumber ?? 1}` : kind;
  const dirty = text !== originalText;

  useEffect(() => {
    onDirtyChange?.(tabId, dirty);
  }, [tabId, dirty, onDirtyChange]);

  const load = async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (kind === "world_bible" || kind === "style_guide") {
        const res = await api.getBible(slug);
        const content = kind === "world_bible" ? res.worldMarkdown : res.styleGuideMarkdown;
        setOriginalText(content);
        setText(content);
      } else if (kind === "chapter_beats" && chapterNumber) {
        const res = await api.getChapterBeats(slug, chapterNumber);
        setBeatsObj(res.beats);
        const pretty = res.beats ? JSON.stringify(res.beats, null, 2) : "";
        setOriginalText(pretty);
        setText(pretty);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [slug, kind, chapterNumber, refreshNonce]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (kind === "world_bible") {
        await api.saveBible(slug, { worldMarkdown: text });
      } else if (kind === "style_guide") {
        await api.saveBible(slug, { styleGuideMarkdown: text });
      } else if (kind === "chapter_beats" && chapterNumber) {
        const parsed = JSON.parse(text) as ChapterBeatsData;
        await api.saveChapterBeats(slug, chapterNumber, parsed);
        setBeatsObj(parsed);
      }
      setOriginalText(text);
      setNotice("已保存并生效");
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const titleLabel =
    kind === "world_bible"
      ? "world.md · 世界观设定"
      : kind === "style_guide"
        ? "style-guide.md · 文风规范手册"
        : `ch-${String(chapterNumber ?? 1).padStart(3, "0")}.beats.json · 第 ${chapterNumber ?? 1} 章细纲`;

  const handleMention = () => {
    if (!onMentionToChat) return;
    if (kind === "world_bible" || kind === "style_guide") {
      onMentionToChat({
        kind: "file",
        fileKey: kind,
        label: kind === "world_bible" ? "世界观设定" : "文风手册",
      });
    } else if (chapterNumber) {
      onMentionToChat({
        kind: "outline",
        scope: "chapter",
        chapterNumber,
        label: `第${chapterNumber}章细纲`,
      });
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-5 sm:px-8">
      <div
        className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${palette.border} ${palette.card}`}
      >
        <div>
          <h2 className="text-sm font-bold">{titleLabel}</h2>
          <p className={`text-[11px] ${palette.muted}`}>
            {kind === "chapter_beats"
              ? "直接编辑 L3 细纲 JSON，或让右侧 AI 对话在 Agent 模式下提议修改并审批落盘。"
              : "直接修改本书设定文档，或点击「引用到 AI」让右侧 AI 结合全文提出修改提案。"}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {onMentionToChat && (
            <button
              type="button"
              onClick={handleMention}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-stone-500/10 ${palette.border}`}
            >
              <AtSign className="h-3.5 w-3.5 text-amber-600" />
              引用到 AI
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs hover:bg-stone-500/10 ${palette.border}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>
          <button
            type="button"
            disabled={saving || !dirty || (kind === "chapter_beats" && !text.trim())}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-45"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            保存
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-3 rounded-xl border border-rose-300 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-3 flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {notice}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-amber-600" />
        </div>
      ) : kind === "chapter_beats" && !beatsObj && !text ? (
        <div className={`rounded-2xl border p-8 text-center text-xs ${palette.border} ${palette.card}`}>
          <p className="font-semibold">第 {chapterNumber} 章尚未生成 L3 细纲</p>
          <p className={`mt-1.5 ${palette.muted}`}>
            你可以直接在右侧 AI 对话（Agent 模式）中让 AI 为本章起草细纲，或在「创作控制台」生成细纲。
          </p>
        </div>
      ) : (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          rows={28}
          className={`w-full rounded-xl border p-4 font-mono text-xs leading-6 focus:border-amber-500 focus:outline-none ${palette.border} ${palette.card} ${palette.text}`}
        />
      )}
    </div>
  );
}
