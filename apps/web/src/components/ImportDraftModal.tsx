import { useState } from "react";
import { FileUp, Loader2, Sparkles, Upload, X } from "lucide-react";
import { api } from "../api";

interface ImportDraftModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (slug: string) => void;
}

const GENRE_PRESETS = ["都市悬疑", "都市奇幻群像", "高燃仙侠", "低魔奇幻", "近未来科幻", "古风权谋"];

function slugifySuggestion(input: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 32);
  return `import-${Date.now().toString(36).slice(-5)}`;
}

export function ImportDraftModal({ open, onClose, onImported }: ImportDraftModalProps) {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState(() => `import-${Date.now().toString(36).slice(-5)}`);
  const [genre, setGenre] = useState("都市悬疑");
  const [premise, setPremise] = useState("");
  const [rawText, setRawText] = useState("");
  const [targetTotalChapters, setTargetTotalChapters] = useState(60);
  const [chaptersPerVolume, setChaptersPerVolume] = useState(15);
  const [pov, setPov] = useState<"third_limited" | "first_person">("third_limited");
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(5);

  const [preview, setPreview] = useState<{
    count: number;
    totalWords: number;
    chapters: Array<{ index: number; title: string; wordCount: number; excerpt: string }>;
  } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const runPreview = async (text: string) => {
    if (text.trim().length < 20) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    try {
      const res = await api.previewImportDraft(text);
      setPreview(res);
    } catch {
      // ignore preview error
    } finally {
      setPreviewing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawText(text);
    if (!title.trim()) {
      const baseName = file.name.replace(/\.(txt|md|markdown)$/i, "");
      setTitle(baseName);
      setSlug(slugifySuggestion(baseName));
    }
    if (!premise.trim()) {
      setPremise(`导入自《${file.name}》的小说草稿，承接前文情节与人物设定继续创作。`);
    }
    void runPreview(text);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const finalSlug = (slug.trim() || slugifySuggestion(title)).toLowerCase();
    if (!/^[a-z0-9-]+$/.test(finalSlug)) {
      setError("目录标识（slug）只能包含小写英文字母、数字和连字符 -");
      return;
    }
    if (rawText.trim().length < 20) {
      setError("请先上传或粘贴至少 20 字的小说正文内容");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.importDraftNovel({
        slug: finalSlug,
        title: title.trim(),
        genre: genre.trim(),
        premise: premise.trim(),
        rawText,
        targetTotalChapters,
        chaptersPerVolume,
        pov,
        maxBudgetUsd,
      });
      onClose();
      onImported(res.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <FileUp className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">导入已有草稿 / 小说续写</h2>
              <p className="text-xs text-stone-500">
                支持上传 `.txt` / `.md` 或直接粘贴，自动按「第X章」/ 标题拆章入库并建立全文索引
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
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

          {/* File drop / upload */}
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-stone-300 bg-stone-50/70 px-4 py-5 text-center transition hover:border-amber-400 hover:bg-amber-50/40">
            <Upload className="mb-1.5 h-5 w-5 text-stone-500" />
            <span className="text-xs font-medium text-stone-700">
              点击选择本地 .txt / .md 小说草稿（或在下方文本框直接粘贴）
            </span>
            <input
              type="file"
              accept=".txt,.md,.markdown,text/plain,text/markdown"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-stone-700">正文内容 *</label>
              <button
                type="button"
                disabled={previewing || rawText.trim().length < 20}
                onClick={() => void runPreview(rawText)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:text-amber-900 disabled:opacity-40"
              >
                {previewing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                预览自动拆章
              </button>
            </div>
            <textarea
              required
              rows={6}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              onBlur={() => void runPreview(rawText)}
              placeholder={"第1章 雾起码头\n\n夜雾漫过三号泊位...\n\n第2章 暗账\n\n..."}
              className="w-full rounded-xl border border-stone-300 bg-stone-50/60 p-3 font-mono text-xs leading-relaxed focus:border-stone-900 focus:bg-white focus:outline-none"
            />
          </div>

          {preview && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950">
              <div className="font-semibold">
                已识别 {preview.count} 章 · 共 {(preview.totalWords / 10000).toFixed(2)} 万字（{preview.totalWords} 字）
              </div>
              <div className="mt-1.5 max-h-24 space-y-1 overflow-y-auto text-[11px] text-emerald-900/90">
                {preview.chapters.slice(0, 12).map((ch) => (
                  <div key={ch.index} className="flex justify-between gap-2">
                    <span className="truncate">
                      第{ch.index}章 {ch.title}
                    </span>
                    <span className="shrink-0 font-mono">{ch.wordCount} 字</span>
                  </div>
                ))}
                {preview.chapters.length > 12 && (
                  <div className="text-emerald-700">… 其余 {preview.chapters.length - 12} 章</div>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">书名 *</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：长夜当铺"
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs focus:border-stone-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">目录标识 slug *</label>
              <input
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">题材</label>
            <div className="mb-1.5 flex flex-wrap gap-1.5">
              {GENRE_PRESETS.map((g) => (
                <button
                  type="button"
                  key={g}
                  onClick={() => setGenre(g)}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] transition ${
                    genre === g ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
            <input
              required
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">核心简介 / 后续主线方向 *</label>
            <textarea
              required
              rows={2}
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              placeholder="简要说明故事主线、核心悬念与希望 AI 续写的方向…"
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">目标总章</label>
              <input
                type="number"
                min={5}
                max={500}
                value={targetTotalChapters}
                onChange={(e) => setTargetTotalChapters(Number(e.target.value))}
                className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">每卷章数</label>
              <input
                type="number"
                min={5}
                max={50}
                value={chaptersPerVolume}
                onChange={(e) => setChaptersPerVolume(Number(e.target.value))}
                className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">视角</label>
              <select
                value={pov}
                onChange={(e) => setPov(e.target.value as "third_limited" | "first_person")}
                className="w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="third_limited">第三人称限知</option>
                <option value="first_person">第一人称</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">预算上限($)</label>
              <input
                type="number"
                step="0.5"
                min={0.5}
                value={maxBudgetUsd}
                onChange={(e) => setMaxBudgetUsd(Number(e.target.value))}
                className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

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
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              导入并打开工作台
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
