import { useEffect, useState } from "react";
import { Image as ImageIcon, KeyRound, Loader2, Sparkles, Trash2, Upload, X } from "lucide-react";
import { api } from "../api";
import { ModalShell } from "./ui/ModalShell";

interface MediaStudioModalProps {
  open: boolean;
  slug: string;
  bookTitle: string;
  target: "cover" | "chapter";
  chapterNumber?: number;
  chapterTitle?: string;
  existingUrl?: string | null;
  existingCaption?: string;
  onClose: () => void;
  onUpdated: () => void;
  onOpenImageSettings?: () => void;
}

export function MediaStudioModal({
  open,
  slug,
  bookTitle,
  target,
  chapterNumber,
  chapterTitle,
  existingUrl,
  existingCaption,
  onClose,
  onUpdated,
  onOpenImageSettings,
}: MediaStudioModalProps) {
  const [mode, setMode] = useState<"ai" | "upload">("ai");
  const [prompt, setPrompt] = useState("");
  const [caption, setCaption] = useState("");
  const [imageReady, setImageReady] = useState(true);
  const [imageModel, setImageModel] = useState("");
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDataUrl(null);
    setCaption(existingCaption ?? (chapterNumber ? `第${chapterNumber}章 · ${chapterTitle ?? ""}` : ""));
    void api
      .getNovelMedia(slug)
      .then((res) => {
        setImageReady(res.imageReady);
        setImageModel(res.imageModel);
        if (target === "cover") {
          setPrompt(res.media.cover?.prompt ?? res.suggestedCoverPrompt);
        } else {
          setPrompt("");
        }
        if (!res.imageReady) {
          setMode("upload");
        } else {
          setMode("ai");
        }
      })
      .catch(() => {});
  }, [open, slug, target, chapterNumber, chapterTitle, existingCaption]);

  if (!open) return null;

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "upload" && !dataUrl) {
      setError("请先选择一张本地 PNG / JPG / WebP 图片");
      return;
    }

    setBusy(true);
    try {
      if (target === "cover") {
        await api.setNovelCover(slug, {
          mode,
          ...(mode === "ai" ? { prompt: prompt.trim() || undefined } : { dataUrl: dataUrl! }),
        });
      } else if (chapterNumber) {
        await api.setChapterIllustration(slug, chapterNumber, {
          mode,
          caption: caption.trim() || undefined,
          ...(mode === "ai" ? { prompt: prompt.trim() || undefined } : { dataUrl: dataUrl! }),
        });
      }
      onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    setError(null);
    try {
      if (target === "cover") {
        await api.deleteNovelCover(slug);
      } else if (chapterNumber) {
        await api.deleteChapterIllustration(slug, chapterNumber);
      }
      onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open={open}
      label={target === "cover" ? "小说封面设置" : "章节名场面插画"}
      onClose={onClose}
      panelClassName="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 text-stone-900 shadow-2xl"
    >
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <ImageIcon className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">
                {target === "cover"
                  ? `《${bookTitle}》书封设置`
                  : `第 ${chapterNumber} 章名场面插画`}
              </h2>
              <p className="text-xs text-stone-500">
                生成的封面与插画将自动展示在工作台并嵌入导出的 EPUB 3 电子书
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭插画工作室"
            aria-label="关闭插画工作室"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-50 px-3.5 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
              {error}
            </div>
          )}

          {existingUrl && (
            <div className="flex items-center justify-between rounded-xl border border-stone-200 bg-stone-50 p-2.5">
              <div className="flex items-center gap-3">
                <img
                  src={existingUrl}
                  alt="当前图片"
                  className="h-14 w-14 rounded-lg object-cover ring-1 ring-stone-200"
                />
                <span className="text-xs text-stone-600">当前已有配图，重新生成或上传将自动替换</span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemove()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
                移除
              </button>
            </div>
          )}

          {/* Mode switch */}
          <div className="flex items-center justify-between">
            <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5">
              <button
                type="button"
                onClick={() => setMode("ai")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  mode === "ai" ? "bg-stone-900 text-white" : "text-stone-600 hover:bg-white"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                AI 一键生图
              </button>
              <button
                type="button"
                onClick={() => setMode("upload")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  mode === "upload" ? "bg-stone-900 text-white" : "text-stone-600 hover:bg-white"
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                上传本地图片
              </button>
            </div>

            {onOpenImageSettings && (
              <button
                type="button"
                onClick={onOpenImageSettings}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-900"
              >
                <KeyRound className="h-3.5 w-3.5" />
                配置生图模型
              </button>
            )}
          </div>

          {mode === "ai" ? (
            <div className="space-y-3">
              {!imageReady ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  尚未配置生图模型 API Key（推荐硅基流动 FLUX/Kolors、OpenAI 或智谱 CogView）。可点击右上角「配置生图模型」填入 Key，或切换为「上传本地图片」。
                </div>
              ) : (
                <div className="text-[11px] text-stone-500">
                  当前生图模型：<code className="rounded bg-stone-100 px-1.5 py-0.5">{imageModel}</code>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">
                  画面提示词 Prompt（{target === "chapter" ? "留空则自动根据本章正文提炼场景画面" : "可按喜好修改风格/构图"}）
                </label>
                <textarea
                  rows={4}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    target === "chapter"
                      ? "留空将自动读取本章正文生成名场面插画；也可手动描述画面构图、光线与人物…"
                      : "输入封面画面描述…"
                  }
                  className="w-full rounded-xl border border-stone-300 bg-stone-50/70 p-3 text-xs leading-relaxed focus:border-stone-900 focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-stone-300 bg-stone-50/70 px-4 py-6 text-center hover:border-amber-400 hover:bg-amber-50/40">
                {dataUrl ? (
                  <img
                    src={dataUrl}
                    alt="预览"
                    className="max-h-48 rounded-lg object-contain shadow-xs"
                  />
                ) : (
                  <>
                    <Upload className="mb-1.5 h-5 w-5 text-stone-500" />
                    <span className="text-xs font-medium text-stone-700">
                      点击选择本地 PNG / JPG / WebP 图片（8MB 以内）
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFilePick}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {target === "chapter" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">图注标题（可选）</label>
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="例如：第七排，别开灯"
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-200 px-4 py-2 text-xs text-stone-600 hover:bg-stone-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busy || (mode === "ai" && !imageReady)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {busy ? (mode === "ai" ? "正在生图（约 10-30s）…" : "上传中…") : mode === "ai" ? "生成并应用" : "上传并应用"}
            </button>
          </div>
        </form>
    </ModalShell>
  );
}
