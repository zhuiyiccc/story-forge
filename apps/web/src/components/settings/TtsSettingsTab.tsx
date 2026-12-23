import { ExternalLink, Loader2, Save, Volume2 } from "lucide-react";
import type { TtsProviderPreset, TtsSettingsData } from "../../types";

export interface TtsSettingsTabProps {
  ttsPresets: TtsProviderPreset[];
  ttsSettings: TtsSettingsData;
  ttsHasKey: boolean;
  ttsKeyMasked: string;
  ttsApiKeyInput: string;
  ttsPreviewing: boolean;
  notice: { ok: boolean; text: string } | null;
  saving: boolean;
  onSelectPreset: (preset: TtsProviderPreset) => void;
  onChangeSettings: (updater: (prev: TtsSettingsData) => TtsSettingsData) => void;
  onChangeApiKeyInput: (val: string) => void;
  onPreviewTts: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function TtsSettingsTab({
  ttsPresets,
  ttsSettings,
  ttsHasKey,
  ttsKeyMasked,
  ttsApiKeyInput,
  ttsPreviewing,
  notice,
  saving,
  onSelectPreset,
  onChangeSettings,
  onChangeApiKeyInput,
  onPreviewTts,
  onSubmit,
}: TtsSettingsTabProps) {
  const activePreset = ttsPresets.find((p) => p.id === ttsSettings.presetId);
  const suggestedVoices = activePreset?.suggestedVoices ?? [];
  const showInstructions =
    ttsSettings.model.toLowerCase().includes("gpt-4o-mini-tts") ||
    Boolean(activePreset?.supportsInstructions);

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-2xl space-y-4">
      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium ${
            notice.ok
              ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
              : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 text-xs leading-relaxed text-stone-600">
        系统内置的离线语音（如 macOS 默认 Tingting）往往偏向机械腔。配置任意神经语音接口（推荐{" "}
        <strong>硅基流动 CosyVoice2</strong>、<strong>阿里云百炼 Qwen3-TTS</strong>、
        <strong>OpenAI gpt-4o-mini-tts</strong> 或本地免费 <strong>Kokoro-FastAPI</strong>
        ）后，听书将升级为真人级有声书质感，并支持段落自动预加载与实时无损变速。
      </div>

      <div className="flex flex-wrap gap-2">
        {ttsPresets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => onSelectPreset(preset)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              ttsSettings.presetId === preset.id
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            {preset.hasKey && (
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  ttsSettings.presetId === preset.id ? "bg-emerald-400" : "bg-emerald-500"
                }`}
              />
            )}
            <span>{preset.label}</span>
          </button>
        ))}
      </div>

      <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-stone-800">AI 语音合成接口参数</span>
          <div className="flex items-center gap-2">
            {activePreset?.docUrl && (
              <a
                href={activePreset.docUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-amber-700 hover:underline"
              >
                获取 Key
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                ttsHasKey || ttsApiKeyInput.trim().length >= 6
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                  : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
              }`}
            >
              {activePreset?.isLocal
                ? "本地接口免 Key"
                : ttsHasKey
                  ? `Key 已就绪 ${ttsKeyMasked}`
                  : `待填 ${ttsSettings.apiKeyEnv}`}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-8">
            <label className="mb-1 block text-xs font-medium text-stone-700">Base URL</label>
            <input
              required
              type="url"
              value={ttsSettings.baseURL}
              onChange={(e) => onChangeSettings((prev) => ({ ...prev, baseURL: e.target.value }))}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="mb-1 block text-xs font-medium text-stone-700">接口协议</label>
            <select
              value={ttsSettings.protocol}
              onChange={(e) =>
                onChangeSettings((prev) => ({
                  ...prev,
                  protocol: e.target.value === "dashscope" ? "dashscope" : "openai",
                }))
              }
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs"
            >
              <option value="openai">OpenAI 兼容 (/audio/speech)</option>
              <option value="dashscope">阿里云百炼 (Qwen-TTS)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              API Key（留空自动复用已存环境变量）
            </label>
            <input
              type="password"
              value={ttsApiKeyInput}
              onChange={(e) => onChangeApiKeyInput(e.target.value)}
              placeholder={
                activePreset?.isLocal
                  ? "本地服务可留空"
                  : ttsHasKey
                    ? `已配置 ${ttsKeyMasked}`
                    : "sk-..."
              }
              className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">环境变量名</label>
            <input
              required
              value={ttsSettings.apiKeyEnv}
              onChange={(e) =>
                onChangeSettings((prev) => ({
                  ...prev,
                  apiKeyEnv: e.target.value.toUpperCase(),
                }))
              }
              className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">语音模型名</label>
            <input
              required
              list="tts-model-suggestions"
              value={ttsSettings.model}
              onChange={(e) => onChangeSettings((prev) => ({ ...prev, model: e.target.value }))}
              className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
            />
            <datalist id="tts-model-suggestions">
              {(activePreset?.suggestedModels ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              播讲音色（支持选择预设或填自定义音色 ID）
            </label>
            {suggestedVoices.length > 0 ? (
              <div className="space-y-1.5">
                <select
                  value={
                    suggestedVoices.some((v) => v.id === ttsSettings.voice)
                      ? ttsSettings.voice
                      : "__custom__"
                  }
                  onChange={(e) => {
                    if (e.target.value !== "__custom__") {
                      onChangeSettings((prev) => ({ ...prev, voice: e.target.value }));
                    }
                  }}
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs"
                >
                  {suggestedVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                  {!suggestedVoices.some((v) => v.id === ttsSettings.voice) && (
                    <option value="__custom__">自定义：{ttsSettings.voice}</option>
                  )}
                </select>
                <input
                  value={ttsSettings.voice}
                  onChange={(e) =>
                    onChangeSettings((prev) => ({ ...prev, voice: e.target.value }))
                  }
                  placeholder="也可直接填入自定义克隆音色 URI / ID"
                  className="w-full rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-mono text-[11px] text-stone-600"
                />
              </div>
            ) : (
              <input
                required
                value={ttsSettings.voice}
                onChange={(e) => onChangeSettings((prev) => ({ ...prev, voice: e.target.value }))}
                placeholder="例如 alloy / coral / 自定义音色 ID"
                className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
              />
            )}
          </div>
        </div>

        {showInstructions && (
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              朗读表演风格提示词（gpt-4o-mini-tts 专属）
            </label>
            <input
              value={ttsSettings.instructions}
              onChange={(e) =>
                onChangeSettings((prev) => ({ ...prev, instructions: e.target.value }))
              }
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={ttsPreviewing}
          onClick={onPreviewTts}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
        >
          {ttsPreviewing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
          {ttsPreviewing ? "合成试听中..." : "试听当前音色"}
        </button>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          保存语音配置
        </button>
      </div>
    </form>
  );
}
