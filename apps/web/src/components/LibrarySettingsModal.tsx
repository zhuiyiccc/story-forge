import { useEffect, useState } from "react";
import { CheckCircle2, FolderOpen, Loader2, RotateCcw, Save, X } from "lucide-react";
import { api } from "../api";
import type { LibrarySettingsInfo } from "../types";
import { ModalShell } from "./ui/ModalShell";

interface LibrarySettingsModalProps {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export function LibrarySettingsModal({ open, onClose, onChanged }: LibrarySettingsModalProps) {
  const [info, setInfo] = useState<LibrarySettingsInfo | null>(null);
  const [dirInput, setDirInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canPickFolder = Boolean(
    typeof window !== "undefined" && window.storyForgeDesktop?.pickFolder,
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotice(null);
    api
      .getLibrarySettings()
      .then((res) => {
        if (!cancelled) {
          setInfo(res);
          setDirInput(res.currentDir);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const handleBrowse = async () => {
    const picker = window.storyForgeDesktop?.pickFolder;
    if (!picker) return;
    const picked = await picker({
      title: "选择 Story Forge 本地小说书库目录",
      defaultPath: dirInput.trim() || info?.currentDir,
    });
    if (picked) {
      setDirInput(picked);
      setError(null);
      setNotice(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dirInput.trim()) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.saveLibrarySettings({ dir: dirInput.trim() });
      setInfo(res);
      setDirInput(res.currentDir);
      setNotice(`已立即切换书库目录！当前目录包含 ${res.novelCount} 本小说，书架已刷新。`);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.saveLibrarySettings({ resetToDefault: true });
      setInfo(res);
      setDirInput(res.currentDir);
      setNotice(`已恢复默认书库目录（共 ${res.novelCount} 本小说）。`);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      open={open}
      label="本地书库目录设置"
      onClose={onClose}
      panelClassName="w-full max-w-xl overflow-hidden rounded-2xl bg-white p-6 text-stone-900 shadow-2xl"
    >
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <FolderOpen className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">本地书库目录设置</h2>
              <p className="text-xs text-stone-500">
                支持随时切换书库位置（无需重启），可直连 CLI 仓库的 novels/ 或同步盘目录
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭书库目录设置"
            aria-label="关闭书库目录设置"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-stone-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取书库配置…
          </div>
        ) : (
          <form onSubmit={handleSave} className="mt-4 space-y-4">
            {error && (
              <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-200">
                {error}
              </div>
            )}
            {notice && (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{notice}</span>
              </div>
            )}

            {info && (
              <div className="rounded-xl border border-stone-200 bg-stone-50/80 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-stone-700">当前生效目录</span>
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-800">
                    {info.novelCount} 本小说
                  </span>
                </div>
                <p className="mt-1 break-all font-mono text-[11px] text-stone-600">
                  {info.currentDir}
                </p>
                {info.isCustom && (
                  <p className="mt-1.5 text-[11px] text-stone-400">
                    默认目录：<span className="font-mono">{info.defaultDir}</span>
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-stone-700">
                {canPickFolder ? (
                  "目标书库文件夹路径（点击通过系统选择器授权访问）"
                ) : (
                  <>
                    目标书库文件夹路径（支持 <code className="rounded bg-stone-100 px-1">~/</code> 简写）
                  </>
                )}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={dirInput}
                  readOnly={canPickFolder}
                  onClick={canPickFolder ? () => void handleBrowse() : undefined}
                  onChange={(e) => {
                    if (!canPickFolder) setDirInput(e.target.value);
                  }}
                  placeholder="/Users/yourname/my_project/my_gen_story/novels"
                  className={`min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none ${
                    canPickFolder ? "cursor-pointer bg-stone-50" : ""
                  }`}
                />
                {canPickFolder && (
                  <button
                    type="button"
                    onClick={() => void handleBrowse()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-50"
                  >
                    <FolderOpen className="h-3.5 w-3.5 text-amber-600" />
                    浏览选择
                  </button>
                )}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-stone-500">
                提示：直接选择包含多本小说的父目录（例如命令行项目的{" "}
                <code className="rounded bg-stone-100 px-1">novels/</code> 文件夹，或 iCloud Drive 文件夹），即可与命令行/其他设备共享同一套实时书库，无需重复拷贝。
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-3">
              {info?.isCustom ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleReset()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  恢复默认目录
                </button>
              ) : (
                <span className="text-[11px] text-stone-400">切换后永久生效，重启不丢失</span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-stone-200 px-4 py-2 text-xs font-medium text-stone-600 hover:bg-stone-50"
                >
                  关闭
                </button>
                <button
                  type="submit"
                  disabled={saving || !dirInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  保存并立即切换
                </button>
              </div>
            </div>
          </form>
        )}
    </ModalShell>
  );
}
