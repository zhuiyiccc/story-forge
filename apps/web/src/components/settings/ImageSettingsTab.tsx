import { Loader2, Save } from "lucide-react";
import type { ImageProviderPreset, ImageSettingsData } from "../../types";

export interface ImageSettingsTabProps {
  imagePresets: ImageProviderPreset[];
  imageSettings: ImageSettingsData;
  imageHasKey: boolean;
  imageKeyMasked: string;
  imageApiKeyInput: string;
  notice: { ok: boolean; text: string } | null;
  saving: boolean;
  onChangeSettings: (updater: (prev: ImageSettingsData) => ImageSettingsData) => void;
  onChangeApiKeyInput: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function ImageSettingsTab({
  imagePresets,
  imageSettings,
  imageHasKey,
  imageKeyMasked,
  imageApiKeyInput,
  notice,
  saving,
  onChangeSettings,
  onChangeApiKeyInput,
  onSubmit,
}: ImageSettingsTabProps) {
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

      <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-4 text-xs text-stone-600">
        配置任意 OpenAI 兼容 <code className="rounded bg-stone-200/70 px-1">/images/generations</code> 接口后，即可在书架一键生成书封、在阅读器为名场面配插画，并自动嵌入导出的 EPUB 3 电子书。
        （未配置生图 Key 时也始终支持直接上传本地图片作为书封与插画）
      </div>

      <div className="flex flex-wrap gap-2">
        {imagePresets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() =>
              onChangeSettings((prev) => ({
                ...prev,
                presetId: preset.id,
                baseURL: preset.baseURL,
                apiKeyEnv: preset.apiKeyEnv,
                model: preset.suggestedModels[0] ?? prev.model,
                coverSize: preset.defaultSize,
              }))
            }
            className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              imageSettings.presetId === preset.id
                ? "border-stone-900 bg-stone-900 text-white"
                : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-stone-800">生图服务接口参数</span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
              imageHasKey
                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
            }`}
          >
            {imageHasKey ? `Key 已就绪 ${imageKeyMasked}` : `待填 ${imageSettings.apiKeyEnv}`}
          </span>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-stone-700">Base URL</label>
          <input
            required
            type="url"
            value={imageSettings.baseURL}
            onChange={(e) => onChangeSettings((prev) => ({ ...prev, baseURL: e.target.value }))}
            className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              API Key（留空复用已存环境变量）
            </label>
            <input
              type="password"
              value={imageApiKeyInput}
              onChange={(e) => onChangeApiKeyInput(e.target.value)}
              placeholder={imageHasKey ? `已配置 ${imageKeyMasked}` : "sk-..."}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">环境变量名</label>
            <input
              required
              value={imageSettings.apiKeyEnv}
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">生图模型名</label>
            <input
              required
              list="image-model-suggestions"
              value={imageSettings.model}
              onChange={(e) => onChangeSettings((prev) => ({ ...prev, model: e.target.value }))}
              className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
            />
            <datalist id="image-model-suggestions">
              {(
                imagePresets.find((p) => p.id === imageSettings.presetId)?.suggestedModels ?? []
              ).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">封面尺寸</label>
            <input
              value={imageSettings.coverSize}
              onChange={(e) =>
                onChangeSettings((prev) => ({ ...prev, coverSize: e.target.value }))
              }
              className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">章节插画尺寸</label>
            <input
              value={imageSettings.sceneSize}
              onChange={(e) =>
                onChangeSettings((prev) => ({ ...prev, sceneSize: e.target.value }))
              }
              className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-stone-700">
            全书统一画风后缀（自动拼在提示词末尾）
          </label>
          <input
            value={imageSettings.styleSuffix}
            onChange={(e) =>
              onChangeSettings((prev) => ({ ...prev, styleSuffix: e.target.value }))
            }
            className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          保存生图配置
        </button>
      </div>
    </form>
  );
}
