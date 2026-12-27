import { useEffect, useState } from "react";
import {
  Check,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../../api";
import type {
  InlineRewriteAction,
  InlineRewriteResponse,
  LintReport,
} from "../../types";
import { ModalShell } from "../ui/ModalShell";

interface InlineRewriteModalProps {
  open: boolean;
  slug: string;
  chapterNumber: number;
  chapterTitle: string;
  fullBody: string;
  selectedText: string;
  startOffset?: number;
  endOffset?: number;
  onClose: () => void;
  onApplied?: (nextBody: string, lintReport: LintReport) => void;
  /** The text is not archived yet: hand the change back instead of saving a chapter */
  onDraftChange?: (nextBody: string) => void;
}

const PRESET_ACTIONS: Array<{
  id: Exclude<InlineRewriteAction, "custom">;
  label: string;
  hint: string;
}> = [
  { id: "expand", label: "扩写细节", hint: "补动作/微表情/潜台词" },
  { id: "tighten", label: "压精去水", hint: "删废话/提节奏密度" },
  { id: "dialogue", label: "打磨对白", hint: "贴合声线/去翻译腔" },
  { id: "sensory", label: "增强画面", hint: "光影气味/镜头感" },
];

export function InlineRewriteModal({
  open,
  slug,
  chapterNumber,
  chapterTitle,
  fullBody,
  selectedText,
  startOffset,
  endOffset,
  onClose,
  onApplied,
  onDraftChange,
}: InlineRewriteModalProps) {
  const [activeAction, setActiveAction] = useState<InlineRewriteAction>("expand");
  const [instruction, setInstruction] = useState("");
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InlineRewriteResponse | null>(null);
  const [editedRewrite, setEditedRewrite] = useState("");

  useEffect(() => {
    if (open) {
      setError(null);
      setResult(null);
      setEditedRewrite("");
      setInstruction("");
      setActiveAction("expand");
    }
  }, [open, selectedText, startOffset, endOffset]);

  if (!open) return null;

  const runRewrite = async (action: InlineRewriteAction) => {
    if (action === "custom" && !instruction.trim()) {
      setError("请先输入具体改写指令，或点击上方快捷精修按钮。");
      return;
    }
    setActiveAction(action);
    setGenerating(true);
    setError(null);
    try {
      const res = await api.inlineRewriteChapter(slug, chapterNumber, {
        selectedText,
        startOffset,
        endOffset,
        action,
        instruction: instruction.trim() || undefined,
        ...(onDraftChange ? { body: fullBody } : {}),
      });
      setResult(res);
      setEditedRewrite(res.rewrittenText);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleApply = async () => {
    if (!result || !editedRewrite.trim()) return;
    setApplying(true);
    setError(null);
    try {
      const nextBody =
        editedRewrite === result.rewrittenText
          ? result.previewFullBody
          : fullBody.slice(0, result.startOffset) +
            editedRewrite.trim() +
            fullBody.slice(result.endOffset);
      if (onDraftChange) {
        onDraftChange(nextBody);
        onClose();
        return;
      }
      const saved = await api.saveChapter(slug, chapterNumber, {
        title: chapterTitle,
        body: nextBody,
      });
      onApplied?.(nextBody, saved.lintReport);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const deltaWords = result ? editedRewrite.trim().length - result.originalText.trim().length : 0;

  return (
    <ModalShell
      open={open}
      label="AI 局部精修"
      onClose={onClose}
      panelClassName="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white text-stone-900 shadow-2xl"
    >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-stone-900">
                阅读器划词 · AI 局部精修
              </h2>
              <p className="text-[11px] text-stone-500">
                第 {chapterNumber} 章《{chapterTitle}》· 自动注入上下文、角色声线与本书文风规范
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
            aria-label="关闭局部精修弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Selected original passage */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-stone-700">选中的原文片段</span>
              <span className="font-mono text-[11px] text-stone-400">
                {selectedText.trim().length} 字
              </span>
            </div>
            <div className="reader-serif max-h-36 overflow-y-auto rounded-xl border border-rose-200 bg-rose-50/50 px-3.5 py-2.5 text-sm leading-6 text-stone-800 whitespace-pre-wrap">
              {selectedText}
            </div>
          </div>

          {/* Quick presets */}
          <div>
            <div className="mb-1.5 font-semibold text-stone-700">快捷精修指令（点击立即生成）</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PRESET_ACTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={generating || applying}
                  onClick={() => void runRewrite(item.id)}
                  className={`rounded-xl border px-3 py-2 text-left transition disabled:opacity-50 ${
                    activeAction === item.id && result
                      ? "border-amber-500 bg-amber-50 text-amber-950"
                      : "border-stone-200 bg-stone-50 hover:border-amber-300 hover:bg-amber-50/50"
                  }`}
                >
                  <div className="font-semibold text-stone-900">{item.label}</div>
                  <div className="mt-0.5 text-[10px] text-stone-500">{item.hint}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Custom instruction */}
          <div className="flex flex-wrap gap-2">
            <input
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              disabled={generating || applying}
              placeholder="自定义要求（选填）：例如把语气改得更克制冷硬，删去心理独白，只留动作与对话…"
              className="min-w-[220px] flex-1 rounded-xl border border-stone-300 px-3 py-2 text-xs focus:border-amber-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={generating || applying || !instruction.trim()}
              onClick={() => void runRewrite("custom")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
            >
              {generating && activeAction === "custom" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              按自定义精修
            </button>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-200">
              {error}
            </div>
          )}

          {generating && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50/60 py-8 text-xs font-medium text-amber-900">
              <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
              LineEditor 正在结合前后文与角色声线局部精修…
            </div>
          )}

          {/* Before / After Preview & Editable Output */}
          {result && !generating && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-emerald-800">
                  AI 改写建议（可直接微调后原位替换）
                </span>
                <span className="font-mono text-[11px] text-stone-500">
                  {result.originalText.trim().length} → {editedRewrite.trim().length} 字 (
                  {deltaWords >= 0 ? `+${deltaWords}` : deltaWords})
                </span>
              </div>
              <textarea
                rows={6}
                value={editedRewrite}
                onChange={(e) => setEditedRewrite(e.target.value)}
                className="reader-serif w-full rounded-xl border border-emerald-300 bg-emerald-50/40 p-3.5 text-sm leading-7 text-stone-900 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 bg-stone-50 px-5 py-3">
          <div className="text-[11px] text-stone-500">
            {onDraftChange
              ? "替换后仍可继续改，定稿时才归档。"
              : "应用替换后会自动保存精修 Diff、运行 0-token 文风质检并更新全文索引。"}
          </div>
          <div className="flex items-center gap-2">
            {result && (
              <button
                type="button"
                disabled={generating || applying}
                onClick={() => void runRewrite(activeAction)}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新生成
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!result || !editedRewrite.trim() || generating || applying}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {applying ? "应用中…" : onDraftChange ? "应用替换" : "应用替换并质检"}
            </button>
          </div>
        </div>
    </ModalShell>
  );
}
