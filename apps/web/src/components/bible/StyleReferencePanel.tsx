import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FileUp,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { api } from "../../api";
import type {
  StyleReferenceIntensity,
  StyleReferenceProfileData,
  StyleReferenceSampleData,
} from "../../types";

interface StyleReferencePanelProps {
  slug: string;
  onSaved?: () => void;
}

const INTENSITY_OPTIONS: Array<{
  id: StyleReferenceIntensity;
  label: string;
  desc: string;
}> = [
  { id: "subtle", label: "轻度借鉴", desc: "吸收句式与节奏倾向，保留本书自由度" },
  { id: "balanced", label: "均衡融合（推荐）", desc: "显著贴近样章笔触与对白气口，稳保清晰度" },
  { id: "strong", label: "深度贴近", desc: "严格对齐句长分布、段落呼吸与描写密度" },
];

export function StyleReferencePanel({ slug, onSaved }: StyleReferencePanelProps) {
  const [profile, setProfile] = useState<StyleReferenceProfileData>({
    enabled: false,
    intensity: "balanced",
    samples: [],
    updatedAt: "",
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "deterministic" | "llm" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newExcerpt, setNewExcerpt] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getStyleReference(slug)
      .then((res) => {
        if (!cancelled) setProfile(res.profile);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const handleAddSample = () => {
    const clean = newExcerpt.trim();
    if (clean.length < 40) {
      setMsg({ ok: false, text: "参考样章正文至少需要 40 个字，建议粘贴 300–1500 字的代表性片段。" });
      return;
    }
    if (profile.samples.length >= 3) {
      setMsg({ ok: false, text: "每本书最多配置 3 段核心参考样章（保持前缀缓存精简高效）。" });
      return;
    }
    const sample: StyleReferenceSampleData = {
      id: `sr_${Date.now().toString(36)}`,
      label: newLabel.trim() || `参考样章 ${profile.samples.length + 1}`,
      excerpt: clean.slice(0, 4000),
    };
    setProfile((prev) => ({
      ...prev,
      enabled: true,
      samples: [...prev.samples, sample],
    }));
    setNewLabel("");
    setNewExcerpt("");
    setMsg(null);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = (await file.text()).trim();
    if (text.length < 40) {
      setMsg({ ok: false, text: "文件内容不足 40 字，无法作为参考样章。" });
      return;
    }
    setNewLabel(file.name.replace(/\.(txt|md)$/i, "").slice(0, 60));
    setNewExcerpt(text.slice(0, 3500));
    setMsg(null);
  };

  const handleRemoveSample = (id: string) => {
    setProfile((prev) => ({
      ...prev,
      samples: prev.samples.filter((s) => s.id !== id),
    }));
  };

  const handleSave = async () => {
    setBusy("save");
    setMsg(null);
    try {
      const res = await api.saveStyleReference(slug, profile);
      setProfile(res.profile);
      setMsg({ ok: true, text: "已保存样章文风克隆配置并自动纳入 Writer / Critic / LineEditor 静态前缀缓存。" });
      onSaved?.();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleAnalyze = async (mode: "deterministic" | "llm") => {
    if (profile.samples.length === 0) {
      setMsg({ ok: false, text: "请先添加至少一段参考样章。" });
      return;
    }
    setBusy(mode);
    setMsg(null);
    try {
      const res = await api.analyzeStyleReference(slug, { mode, profile });
      setProfile(res.profile);
      setMsg({
        ok: true,
        text:
          mode === "llm"
            ? "已完成 AI 深度文风指纹拆解并保存。"
            : "已完成零成本句式节奏与对白统计提炼并保存。",
      });
      onSaved?.();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center text-xs text-stone-500">
        正在加载样章文风克隆配置...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-stone-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900">
              <Sparkles className="h-4 w-4 text-amber-600" />
              样章文风克隆（Style Reference · 学神不抄形）
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-stone-500">
              导入 1–3 段你喜欢的参考样文，系统自动提取句式长短、对白占比、段落呼吸与叙事质感指纹，并以静态前缀注入
              Writer / Critic / LineEditor（不破坏前缀缓存，严禁抄袭样文人名与剧情）。
            </p>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-800">
            <input
              type="checkbox"
              checked={profile.enabled}
              onChange={(e) => setProfile((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="h-4 w-4 accent-amber-600"
            />
            启用样章文风锚定
          </label>
        </div>

        {msg && (
          <div
            className={`mt-4 rounded-xl px-3.5 py-2.5 text-xs font-medium ${
              msg.ok
                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
            }`}
          >
            {msg.text}
          </div>
        )}

        {/* Intensity selector */}
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {INTENSITY_OPTIONS.map((opt) => {
            const active = profile.intensity === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setProfile((prev) => ({ ...prev, intensity: opt.id }))}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? "border-amber-500 bg-amber-50/80 ring-1 ring-amber-400"
                    : "border-stone-200 bg-white hover:border-stone-300"
                }`}
              >
                <div className="text-xs font-semibold text-stone-900">{opt.label}</div>
                <div className="mt-0.5 text-[11px] text-stone-500">{opt.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Existing samples */}
        <div className="mt-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-800">
              已添加样章（{profile.samples.length} / 3）
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy !== null || profile.samples.length === 0}
                onClick={() => void handleAnalyze("deterministic")}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
              >
                {busy === "deterministic" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                )}
                0-Token 快速提炼指纹
              </button>
              <button
                type="button"
                disabled={busy !== null || profile.samples.length === 0}
                onClick={() => void handleAnalyze("llm")}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
              >
                {busy === "llm" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                AI 深度拆解文风
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
              >
                {busy === "save" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                保存样章配置
              </button>
            </div>
          </div>

          {profile.samples.map((s) => (
            <div
              key={s.id}
              className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-stone-900">{s.label}</span>
                  {s.metrics && (
                    <span className="rounded bg-white px-2 py-0.5 text-[11px] text-stone-600 ring-1 ring-stone-200">
                      {s.metrics.wordCount} 字 · 句均 {s.metrics.avgSentenceLength} 字 · 对白{" "}
                      {Math.round(s.metrics.dialogueRatio * 100)}% · 段均{" "}
                      {s.metrics.avgParagraphLength} 字
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveSample(s.id)}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-stone-500 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Trash2 className="h-3 w-3" />
                  移除
                </button>
              </div>
              <p className="mt-2 line-clamp-4 whitespace-pre-wrap leading-relaxed text-stone-600">
                {s.excerpt}
              </p>
            </div>
          ))}

          {/* Add new sample form */}
          {profile.samples.length < 3 && (
            <div className="space-y-2.5 rounded-xl border border-dashed border-stone-300 bg-stone-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="样章标签（如：冷峻悬疑对话段 / 细腻白描动作段）"
                  className="min-w-[200px] flex-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                />
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
                  <FileUp className="h-3.5 w-3.5 text-amber-600" />
                  从 .txt/.md 导入
                  <input
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    className="hidden"
                    onChange={(e) => void handleImportFile(e)}
                  />
                </label>
              </div>
              <textarea
                rows={5}
                value={newExcerpt}
                onChange={(e) => setNewExcerpt(e.target.value)}
                placeholder="粘贴 100–1500 字你欣赏的文风参考片段（支持直接粘贴或导入 .txt/.md 文件）..."
                className="w-full rounded-xl border border-stone-300 bg-white p-3 text-xs leading-relaxed focus:border-amber-500 focus:outline-none"
              />
              <div className="flex items-center justify-between text-[11px] text-stone-500">
                <span>当前字数：{newExcerpt.trim().length} 字（至少 40 字）</span>
                <button
                  type="button"
                  onClick={handleAddSample}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加到样章库
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Distilled Fingerprint Preview */}
      {profile.fingerprint && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-emerald-950">
              当前生效文风指纹（{profile.fingerprint.source === "llm" ? "AI 深度拆解" : "零成本统计提炼"}）
            </span>
            <span className="text-[11px] text-emerald-700">
              更新于 {new Date(profile.fingerprint.analyzedAt).toLocaleString()}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl bg-white/90 p-3 ring-1 ring-emerald-200/70">
              <div className="font-semibold text-stone-800">句式与节奏</div>
              <p className="mt-1 leading-relaxed text-stone-600">{profile.fingerprint.sentenceRhythm}</p>
            </div>
            <div className="rounded-xl bg-white/90 p-3 ring-1 ring-emerald-200/70">
              <div className="font-semibold text-stone-800">用词与质感</div>
              <p className="mt-1 leading-relaxed text-stone-600">{profile.fingerprint.dictionTexture}</p>
            </div>
            <div className="rounded-xl bg-white/90 p-3 ring-1 ring-emerald-200/70">
              <div className="font-semibold text-stone-800">对白气口</div>
              <p className="mt-1 leading-relaxed text-stone-600">{profile.fingerprint.dialogueStyle}</p>
            </div>
            <div className="rounded-xl bg-white/90 p-3 ring-1 ring-emerald-200/70">
              <div className="font-semibold text-stone-800">叙事距离</div>
              <p className="mt-1 leading-relaxed text-stone-600">{profile.fingerprint.narrativeDistance}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
