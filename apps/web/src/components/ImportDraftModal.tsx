import { useRef, useState } from "react";
import {
  BookCopy,
  CheckCircle2,
  FileText,
  FileUp,
  FolderInput,
  FolderOpen,
  FolderSync,
  Loader2,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { api } from "../api";
import type { FolderConflictPolicy, FolderScanResult, ImportedNovelResult } from "../types";
import { ModalShell } from "./ui/ModalShell";

interface ImportDraftModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (importedSlugs: string[], switchedLibrary?: boolean) => void;
}

type ImportTab = "folder" | "single";

const GENRE_PRESETS = ["都市悬疑", "都市奇幻群像", "高燃仙侠", "低魔奇幻", "近未来科幻", "古风权谋"];

function slugifySuggestion(input: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 32);
  return `import-${Date.now().toString(36).slice(-5)}`;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function ImportDraftModal({ open, onClose, onImported }: ImportDraftModalProps) {
  const [tab, setTab] = useState<ImportTab>("folder");

  // --- Tab 1: Folder Import state ---
  const [folderPath, setFolderPath] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<FolderScanResult | null>(null);
  const [selectedSlugs, setSelectedSlugs] = useState<string[]>([]);
  const [conflictPolicy, setConflictPolicy] = useState<FolderConflictPolicy>("skip");
  const [folderBusy, setFolderBusy] = useState(false);
  const [browserUploadNotice, setBrowserUploadNotice] = useState<string | null>(null);
  const [importedSummary, setImportedSummary] = useState<ImportedNovelResult[] | null>(null);
  const browserFolderInputRef = useRef<HTMLInputElement>(null);

  // --- Shared / Single Draft / Loose Chapters metadata ---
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

  const canPickNativeFolder = Boolean(
    typeof window !== "undefined" && window.storyForgeDesktop?.pickFolder,
  );

  // ---------- Folder Tab Handlers ----------
  const runScanFolder = async (targetPath: string) => {
    const clean = targetPath.trim();
    if (!clean) return;
    setScanning(true);
    setError(null);
    setImportedSummary(null);
    setBrowserUploadNotice(null);
    try {
      const res = await api.scanImportFolder(clean);
      setScanResult(res);
      setFolderPath(res.folderPath);
      if (res.projects.length > 0) {
        setSelectedSlugs(res.projects.map((p) => p.slug));
      } else {
        setSelectedSlugs([]);
      }
      if (res.kind === "loose_chapters") {
        if (res.suggestedTitle) setTitle(res.suggestedTitle);
        if (res.suggestedSlug) setSlug(res.suggestedSlug);
        if (!premise.trim()) {
          setPremise(
            `从本地文件夹导入的 ${res.looseFiles.length} 个章节草稿，承接前文情节与人物设定继续创作。`,
          );
        }
      }
    } catch (err) {
      setScanResult(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const handleNativePickFolder = async () => {
    const picker = window.storyForgeDesktop?.pickFolder;
    if (!picker) return;
    const picked = await picker({
      title: "选择小说项目文件夹、novels 父目录或章节文件夹",
      defaultPath: folderPath || undefined,
    });
    if (picked) {
      setFolderPath(picked);
      await runScanFolder(picked);
    }
  };

  const handleSwitchLibraryDirectly = async () => {
    if (!scanResult?.folderPath) return;
    setFolderBusy(true);
    setError(null);
    try {
      await api.saveLibrarySettings({ dir: scanResult.folderPath });
      onClose();
      onImported([], true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleImportScannedFolder = async () => {
    if (!scanResult) return;
    setFolderBusy(true);
    setError(null);
    try {
      const res = await api.importLocalFolder({
        folderPath: scanResult.folderPath,
        selectedSlugs: scanResult.projects.length > 0 ? selectedSlugs : undefined,
        conflictPolicy,
        looseTitle: title.trim() || undefined,
        looseSlug: slug.trim() || undefined,
        looseGenre: genre.trim() || undefined,
        loosePremise: premise.trim() || undefined,
        targetTotalChapters,
        chaptersPerVolume,
        pov,
        maxBudgetUsd,
      });
      setImportedSummary(res.imported);
      const okSlugs = res.imported.filter((x) => x.status === "imported").map((x) => x.slug);
      if (okSlugs.length > 0) {
        onImported(okSlugs, false);
        if (res.imported.every((x) => x.status === "imported")) {
          onClose();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderBusy(false);
    }
  };

  const handleBrowserFolderUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setFolderBusy(true);
    setError(null);
    setImportedSummary(null);
    setBrowserUploadNotice(`正在读取并上传 ${fileList.length} 个文件…`);
    try {
      const files: Array<{ relativePath: string; contentBase64: string }> = [];
      for (const file of Array.from(fileList)) {
        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const base = rel.split("/").pop() ?? "";
        if (base === ".DS_Store" || base.startsWith("index.sqlite")) continue;
        // Skip very large unexpected files (>15MB each)
        if (file.size > 15 * 1024 * 1024) continue;
        const contentBase64 = await fileToBase64(file);
        files.push({ relativePath: rel, contentBase64 });
      }
      if (files.length === 0) {
        throw new Error("未读取到有效文件");
      }
      const res = await api.importUploadedFolderFiles({
        files,
        conflictPolicy,
        looseTitle: title.trim() || undefined,
        looseSlug: slug.trim() || undefined,
        looseGenre: genre.trim() || undefined,
        loosePremise: premise.trim() || undefined,
        targetTotalChapters,
        chaptersPerVolume,
        pov,
        maxBudgetUsd,
      });
      setImportedSummary(res.imported);
      setBrowserUploadNotice(null);
      const okSlugs = res.imported.filter((x) => x.status === "imported").map((x) => x.slug);
      if (okSlugs.length > 0) {
        onImported(okSlugs, false);
        if (res.imported.every((x) => x.status === "imported")) {
          onClose();
        }
      }
    } catch (err) {
      setBrowserUploadNotice(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderBusy(false);
      if (browserFolderInputRef.current) browserFolderInputRef.current.value = "";
    }
  };

  // ---------- Single Draft Tab Handlers ----------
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

  const handleSingleSubmit = async (e: React.FormEvent) => {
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
      onImported([res.slug], false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleProjectSlug = (projSlug: string) => {
    setSelectedSlugs((prev) =>
      prev.includes(projSlug) ? prev.filter((s) => s !== projSlug) : [...prev, projSlug],
    );
  };

  return (
    <ModalShell
      open={open}
      label="导入小说项目或草稿"
      onClose={onClose}
      panelClassName="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 text-stone-900 shadow-2xl"
    >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <FileUp className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">导入小说项目 / 草稿续写</h2>
              <p className="text-xs text-stone-500">
                支持无损导入本地墨工坊小说文件夹（单本或整库）、散装章节目录或单个 .txt/.md 草稿
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭导入弹窗"
            aria-label="关闭导入弹窗"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="mt-4 inline-flex rounded-xl bg-stone-100 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setTab("folder");
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "folder" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <FolderInput className="h-3.5 w-3.5 text-amber-600" />
            导入文件夹（完整项目 / 多章目录）
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("single");
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "single" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <FileText className="h-3.5 w-3.5 text-stone-500" />
            单文件 / 粘贴文本（.txt / .md）
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-200">
            {error}
          </div>
        )}

        {/* ==================== TAB 1: FOLDER IMPORT ==================== */}
        {tab === "folder" ? (
          <div className="mt-4 space-y-4">
            {/* Native picker & path input */}
            <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-stone-900">方式一：选择本机文件夹（推荐，极速无损）</h3>
                  <p className="mt-0.5 text-[11px] text-stone-500">
                    可选单本墨工坊目录（如 <code className="rounded bg-stone-200/70 px-1">fog-harbor</code>）、整套{" "}
                    <code className="rounded bg-stone-200/70 px-1">novels/</code> 父目录，或含多章 .txt/.md 的文件夹
                  </p>
                </div>
                {canPickNativeFolder && (
                  <button
                    type="button"
                    disabled={scanning || folderBusy}
                    onClick={() => void handleNativePickFolder()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
                  >
                    <FolderOpen className="h-4 w-4 text-amber-400" />
                    选择文件夹…
                  </button>
                )}
              </div>

              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={folderPath}
                  readOnly={canPickNativeFolder}
                  onClick={canPickNativeFolder ? () => void handleNativePickFolder() : undefined}
                  onChange={(e) => {
                    if (!canPickNativeFolder) setFolderPath(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !canPickNativeFolder) {
                      e.preventDefault();
                      void runScanFolder(folderPath);
                    }
                  }}
                  placeholder={
                    canPickNativeFolder
                      ? "点击右侧「选择文件夹…」通过系统文件对话框授权扫描"
                      : "/Users/yourname/my_project/my_gen_story/novels"
                  }
                  className={`min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none ${
                    canPickNativeFolder ? "cursor-pointer bg-stone-50" : "bg-white"
                  }`}
                />
                <button
                  type="button"
                  disabled={scanning || !folderPath.trim()}
                  onClick={() => void runScanFolder(folderPath)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                >
                  {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  扫描识别
                </button>
              </div>
            </div>

            {/* Scan Results Preview */}
            {scanResult && (
              <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
                {scanResult.kind === "empty" ? (
                  <div className="text-xs text-stone-600">
                    未在该文件夹中检测到墨工坊项目（<code className="rounded bg-stone-200 px-1">novel.config.yaml</code>）或{" "}
                    <code className="rounded bg-stone-200 px-1">.txt/.md</code> 章节文件，请确认路径是否正确。
                  </div>
                ) : scanResult.kind === "single_project" || scanResult.kind === "multi_project" ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-stone-900">
                        <BookCopy className="h-4 w-4 text-amber-700" />
                        <span>
                          已识别 {scanResult.projects.length} 本完整墨工坊小说（保留全部设定、记忆档案、质检日志与封面）
                        </span>
                      </div>
                      {scanResult.kind === "multi_project" && !scanResult.isSameAsLibrary && (
                        <button
                          type="button"
                          disabled={folderBusy}
                          onClick={() => void handleSwitchLibraryDirectly()}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          title="不拷贝文件，直接将书库目录指向此文件夹并与 CLI 实时共享"
                        >
                          <FolderSync className="h-3.5 w-3.5" />
                          直接切换书库到此目录（零拷贝）
                        </button>
                      )}
                    </div>

                    {scanResult.isSameAsLibrary && (
                      <div className="rounded-lg bg-amber-100 px-3 py-2 text-xs text-amber-900">
                        该路径正是当前正在使用的书库目录，里面的书应该已经显示在书架上了。
                      </div>
                    )}

                    <div className="space-y-1.5">
                      {scanResult.projects.map((proj) => {
                        const checked = selectedSlugs.includes(proj.slug);
                        return (
                          <label
                            key={proj.slug}
                            className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs transition ${
                              checked
                                ? "border-amber-300 bg-white shadow-2xs"
                                : "border-stone-200 bg-white/60 opacity-70"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleProjectSlug(proj.slug)}
                                className="h-4 w-4 accent-stone-900"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-stone-900">
                                  <span>《{proj.title}》</span>
                                  <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-normal text-stone-600">
                                    {proj.genre}
                                  </span>
                                  <span className="font-mono text-[10px] font-normal text-stone-400">
                                    {proj.slug}
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-stone-500">
                                  已完成 {proj.completedChapters} 章 · {(proj.totalWords / 10000).toFixed(2)} 万字
                                </div>
                              </div>
                            </div>
                            {proj.alreadyExists && (
                              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                                书库已有同名
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-stone-600">同名处理：</span>
                        <select
                          value={conflictPolicy}
                          onChange={(e) => setConflictPolicy(e.target.value as FolderConflictPolicy)}
                          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-xs"
                        >
                          <option value="skip">跳过已存在项目</option>
                          <option value="rename">自动重命名保留两份</option>
                          <option value="overwrite">覆盖当前书库中的旧版本</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        disabled={folderBusy || scanResult.isSameAsLibrary || selectedSlugs.length === 0}
                        onClick={() => void handleImportScannedFolder()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        {folderBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FolderInput className="h-3.5 w-3.5 text-amber-400" />
                        )}
                        一键无损导入（{selectedSlugs.length} 本）
                      </button>
                    </div>
                  </>
                ) : (
                  /* Loose .txt/.md chapters folder */
                  <div className="space-y-3">
                    <div className="text-xs font-bold text-stone-900">
                      识别为散装章节目录：共 {scanResult.looseFiles.length} 个文本文件（
                      {(scanResult.totalLooseWords / 10000).toFixed(2)} 万字）
                    </div>
                    <div className="max-h-24 space-y-1 overflow-y-auto rounded-lg bg-white/80 p-2 text-[11px] text-stone-600">
                      {scanResult.looseFiles.slice(0, 10).map((f) => (
                        <div key={f.relativePath} className="flex justify-between gap-2">
                          <span className="truncate font-mono">{f.relativePath}</span>
                          <span className="shrink-0">{f.wordCount} 字</span>
                        </div>
                      ))}
                      {scanResult.looseFiles.length > 10 && (
                        <div className="text-stone-400">… 其余 {scanResult.looseFiles.length - 10} 个文件</div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-stone-700">书名</label>
                        <input
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-stone-700">目录标识 slug</label>
                        <input
                          value={slug}
                          onChange={(e) => setSlug(e.target.value.toLowerCase())}
                          className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={folderBusy}
                        onClick={() => void handleImportScannedFolder()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        {folderBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        合并章节并导入书架
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Imported result summary (shown when some items skipped) */}
            {importedSummary && importedSummary.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-950">
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  导入处理完成
                </div>
                <ul className="space-y-1 text-[11px]">
                  {importedSummary.map((item) => (
                    <li key={`${item.slug}-${item.status}`}>
                      • 《{item.title}》（{item.slug}）：
                      {item.status === "imported"
                        ? `已导入（${item.chaptersCount} 章）`
                        : `已跳过（${item.reason ?? "已存在"}）`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Browser folder upload fallback (great for Web/PWA!) */}
            <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-stone-800">
                    方式二：通过浏览器直接上传整个文件夹（Web / 跨设备通用）
                  </h3>
                  <p className="mt-0.5 text-[11px] text-stone-500">
                    同样自动识别单本墨工坊项目、多本小说目录或散装章节目录
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100">
                  <Upload className="h-3.5 w-3.5 text-amber-600" />
                  <span>{browserUploadNotice ? "上传中…" : "上传文件夹"}</span>
                  <input
                    ref={browserFolderInputRef}
                    type="file"
                    multiple
                    webkitdirectory=""
                    onChange={(e) => void handleBrowserFolderUpload(e)}
                    className="hidden"
                  />
                </label>
              </div>
              {browserUploadNotice && (
                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-800">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {browserUploadNotice}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-stone-200 px-4 py-2 text-xs text-stone-600 hover:bg-stone-50"
              >
                关闭
              </button>
            </div>
          </div>
        ) : (
          /* ==================== TAB 2: SINGLE FILE / PASTE DRAFT ==================== */
          <form onSubmit={handleSingleSubmit} className="mt-4 space-y-4">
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
                placeholder={"第1章 雾起码头\n\n夜雾漫过三号泊位...\n\n第2章 雨夜破庙\n\n..."}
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
                  max={2000}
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
                  max={100}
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
        )}
    </ModalShell>
  );
}
