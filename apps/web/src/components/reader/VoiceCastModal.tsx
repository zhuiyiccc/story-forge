import { useEffect, useState } from "react";
import { Loader2, Save, Sparkles, Users, Volume2, X } from "lucide-react";
import { api } from "../../api";
import type {
  TtsVoiceOption,
  VoiceCastCharacterHint,
  VoiceCastConfigData,
} from "../../types";
import { ModalShell } from "../ui/ModalShell";

export interface VoiceCastModalProps {
  open: boolean;
  slug: string;
  bookTitle: string;
  onClose: () => void;
  onSaved: (cast: VoiceCastConfigData, characters: VoiceCastCharacterHint[]) => void;
}

export function VoiceCastModal({
  open,
  slug,
  bookTitle,
  onClose,
  onSaved,
}: VoiceCastModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cast, setCast] = useState<VoiceCastConfigData>({
    enabled: false,
    narratorVoice: "",
    characterVoices: {},
    updatedAt: "",
  });
  const [suggestedCast, setSuggestedCast] = useState<VoiceCastConfigData | null>(null);
  const [voices, setVoices] = useState<TtsVoiceOption[]>([]);
  const [characters, setCharacters] = useState<VoiceCastCharacterHint[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getVoiceCast(slug)
      .then((res) => {
        if (cancelled) return;
        setCast(res.voiceCast);
        setSuggestedCast(res.suggestedCast);
        setVoices(res.availableVoices);
        setCharacters(res.characters);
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
  }, [open, slug]);

  if (!open) return null;

  const handleAutoCast = () => {
    if (!suggestedCast) return;
    setCast({
      ...suggestedCast,
      enabled: true,
    });
  };

  const handlePreviewVoice = async (voice: string, sampleName: string) => {
    if (!voice || previewingVoice) return;
    setPreviewingVoice(voice);
    setError(null);
    try {
      const blob = await api.synthesizeSpeech({
        text: `${sampleName}，你好。这是墨工坊多人有声剧的声线试听效果。`,
        voice,
      });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      audio.onerror = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreviewingVoice(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.saveVoiceCast(slug, cast);
      onSaved(res.voiceCast, characters);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      open={open}
      label="多角色分声线 AI 听书配音"
      onClose={onClose}
      panelClassName="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white text-stone-900 shadow-2xl"
    >
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <Users className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-stone-900">
                多角色分声线 AI 听书 · 《{bookTitle}》
              </h2>
              <p className="text-[11px] text-stone-500">
                自动切分旁白与引号内人物对白，按角色档案分配专属 AI 音色演绎多人有声剧
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭配音设置"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-stone-500">正在加载角色与音色列表...</div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-emerald-950">
                  <input
                    type="checkbox"
                    checked={cast.enabled}
                    onChange={(e) => setCast((prev) => ({ ...prev, enabled: e.target.checked }))}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  启用多人有声剧模式（对白自动切换角色声线）
                </label>
                <button
                  type="button"
                  onClick={handleAutoCast}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  按性别/定位一键自动配角
                </button>
              </div>

              {/* Narrator & Gender Fallback Voices */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-stone-700">
                    旁白主音色
                  </label>
                  <select
                    value={cast.narratorVoice}
                    onChange={(e) => setCast((prev) => ({ ...prev, narratorVoice: e.target.value }))}
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">跟随全局 AI 语音默认</option>
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-stone-700">
                    默认男声对白（兜底）
                  </label>
                  <select
                    value={cast.defaultMaleVoice ?? ""}
                    onChange={(e) =>
                      setCast((prev) => ({
                        ...prev,
                        defaultMaleVoice: e.target.value || undefined,
                      }))
                    }
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">跟随旁白</option>
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-stone-700">
                    默认女声对白（兜底）
                  </label>
                  <select
                    value={cast.defaultFemaleVoice ?? ""}
                    onChange={(e) =>
                      setCast((prev) => ({
                        ...prev,
                        defaultFemaleVoice: e.target.value || undefined,
                      }))
                    }
                    className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">跟随旁白</option>
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Per-character voice mapping */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-stone-800">
                  角色专属音色表（{characters.length} 位已建档角色）
                </div>
                {characters.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-stone-200 p-4 text-center text-xs text-stone-500">
                    当前小说尚未沉淀角色档案；生成章节后将自动识别出场人物并出现在此列表。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {characters.map((ch) => {
                      const assigned = cast.characterVoices[ch.name]?.voice ?? "";
                      const genderLabel =
                        ch.gender === "male"
                          ? "男"
                          : ch.gender === "female"
                            ? "女"
                            : "未定";
                      return (
                        <div
                          key={ch.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs"
                        >
                          <div className="min-w-[120px]">
                            <span className="font-bold text-stone-900">{ch.name}</span>
                            <span className="ml-1.5 rounded bg-stone-200/70 px-1.5 py-0.5 text-[10px] text-stone-600">
                              {genderLabel} · {ch.role}
                            </span>
                          </div>
                          <div className="flex flex-1 items-center justify-end gap-1.5">
                            <select
                              value={assigned}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCast((prev) => {
                                  const nextMap = { ...prev.characterVoices };
                                  if (!val) {
                                    delete nextMap[ch.name];
                                  } else {
                                    nextMap[ch.name] = { voice: val };
                                  }
                                  return { ...prev, characterVoices: nextMap };
                                });
                              }}
                              className="max-w-[240px] flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="">跟随默认{genderLabel === "女" ? "女声" : genderLabel === "男" ? "男声" : "旁白"}</option>
                              {voices.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!assigned || Boolean(previewingVoice)}
                              onClick={() => void handlePreviewVoice(assigned, ch.name)}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                              title="试听该角色音色"
                            >
                              {previewingVoice === assigned ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Volume2 className="h-3 w-3 text-emerald-600" />
                              )}
                              试听
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-100 bg-stone-50/70 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-stone-200 bg-white px-4 py-2 text-xs text-stone-600 hover:bg-stone-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            保存配音方案
          </button>
        </div>
    </ModalShell>
  );
}
