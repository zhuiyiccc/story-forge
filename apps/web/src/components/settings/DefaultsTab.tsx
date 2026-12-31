import { Loader2, Save } from "lucide-react";
import type { DefaultModelProfile, ProviderPreset } from "../../types";

export interface DefaultsTabProps {
  providers: ProviderPreset[];
  defaults: DefaultModelProfile;
  notice: { ok: boolean; text: string } | null;
  saving: boolean;
  onChangeDefaults: (updater: (prev: DefaultModelProfile) => DefaultModelProfile) => void;
  onSaveDefaults: () => void;
}

export function DefaultsTab({
  providers,
  defaults,
  notice,
  saving,
  onChangeDefaults,
  onSaveDefaults,
}: DefaultsTabProps) {
  const fastProviderObj = providers.find((p) => p.id === defaults.fastProvider);
  const writerProviderObj = providers.find((p) => p.id === defaults.writerProvider);
  const proProviderObj = providers.find((p) => p.id === defaults.proProvider);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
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
        新建小说与双栏共创续写将自动套用此三档默认方案：可单独给<strong>正文执笔（Writer）</strong>
        指定文笔最强的模型，同时让归档与精修保持高性价比（建书弹窗内也可临场修改；建好后仍可在「蓝本大纲 → 多模型路由」为 7 个角色逐一微调）。
      </div>

      {/* Pro Tier */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-stone-900">
            规划 / 对账档（设定大纲 · 对账）
          </h3>
          <p className="text-xs text-stone-500">
            负责全书大纲，以及核对新章和已写内容是否矛盾，推荐使用强推理模型（如 deepseek-reasoner / gemini-2.5-pro / claude-sonnet-4 / qwen-max）
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-medium text-stone-700">厂商</label>
            <select
              value={defaults.proProvider}
              onChange={(e) => {
                const pid = e.target.value;
                const p = providers.find((x) => x.id === pid);
                const suggested =
                  p?.suggestedModels[1] ?? p?.suggestedModels[0] ?? defaults.proModel;
                onChangeDefaults((prev) => ({
                  ...prev,
                  proProvider: pid,
                  proModel: suggested,
                  proThinking: /reasoner|v4-pro|r1|o3|o1|thinking/i.test(suggested),
                }));
              }}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} {p.envDetected ? "✓" : "(未配 Key)"}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-medium text-stone-700">模型名</label>
            <input
              list="default-pro-models"
              value={defaults.proModel}
              onChange={(e) => onChangeDefaults((prev) => ({ ...prev, proModel: e.target.value }))}
              className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
            />
            <datalist id="default-pro-models">
              {(proProviderObj?.suggestedModels ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          <div className="flex items-end pb-2 sm:col-span-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={defaults.proThinking}
                onChange={(e) =>
                  onChangeDefaults((prev) => ({ ...prev, proThinking: e.target.checked }))
                }
              />
              思考模式
            </label>
          </div>
        </div>
      </div>

      {/* Writer Tier */}
      <div className="rounded-2xl border border-amber-200 bg-amber-50/30 p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-stone-900">
            正文执笔 / 共创续写档（Writer · AI 续写）
          </h3>
          <p className="text-xs text-stone-500">
            独立控制正文生成与写作台 AI 续写所用模型，不影响状态归档成本；可自由选用中文文笔与张力最契合的模型（如 deepseek-v4-pro / claude-sonnet-4 / gemini-2.5-pro / kimi-k2）
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-medium text-stone-700">厂商</label>
            <select
              aria-label="正文执笔厂商"
              value={defaults.writerProvider}
              onChange={(e) => {
                const pid = e.target.value;
                const p = providers.find((x) => x.id === pid);
                const suggested =
                  p?.suggestedModels.find((m) => m === "deepseek-v4-pro") ??
                  p?.suggestedModels[0] ??
                  defaults.writerModel;
                onChangeDefaults((prev) => ({
                  ...prev,
                  writerProvider: pid,
                  writerModel: suggested,
                  writerThinking: /reasoner|v4-pro|r1|o3|o1|thinking/i.test(suggested),
                }));
              }}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} {p.envDetected ? "✓" : "(未配 Key)"}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-medium text-stone-700">模型名</label>
            <input
              aria-label="正文执笔模型名"
              list="default-writer-models"
              value={defaults.writerModel}
              onChange={(e) => {
                const val = e.target.value;
                onChangeDefaults((prev) => ({
                  ...prev,
                  writerModel: val,
                  writerThinking: /reasoner|v4-pro|r1|o3|o1|thinking/i.test(val)
                    ? true
                    : prev.writerThinking,
                }));
              }}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 font-mono text-xs"
            />
            <datalist id="default-writer-models">
              {(writerProviderObj?.suggestedModels ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          <div className="flex items-end pb-2 sm:col-span-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={defaults.writerThinking}
                onChange={(e) =>
                  onChangeDefaults((prev) => ({ ...prev, writerThinking: e.target.checked }))
                }
              />
              思考模式
            </label>
          </div>
        </div>
      </div>

      {/* Fast Tier */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-stone-900">
            走向 / 细纲 / 精修 / 归档档
          </h3>
          <p className="text-xs text-stone-500">
            负责单章节拍规划、定点去套话与记忆状态抽取，推荐使用响应快、结构化输出稳定且性价比高的模型（如 deepseek-chat / kimi-k2 / qwen-plus / gpt-4.1-mini）
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-medium text-stone-700">厂商</label>
            <select
              value={defaults.fastProvider}
              onChange={(e) => {
                const pid = e.target.value;
                const p = providers.find((x) => x.id === pid);
                const suggested = p?.suggestedModels[0] ?? defaults.fastModel;
                onChangeDefaults((prev) => ({
                  ...prev,
                  fastProvider: pid,
                  fastModel: suggested,
                  fastThinking: false,
                }));
              }}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} {p.envDetected ? "✓" : "(未配 Key)"}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-5">
            <label className="mb-1 block text-xs font-medium text-stone-700">模型名</label>
            <input
              list="default-fast-models"
              value={defaults.fastModel}
              onChange={(e) => onChangeDefaults((prev) => ({ ...prev, fastModel: e.target.value }))}
              className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
            />
            <datalist id="default-fast-models">
              {(fastProviderObj?.suggestedModels ?? []).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>
          <div className="flex items-end pb-2 sm:col-span-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-stone-700">
              <input
                type="checkbox"
                checked={defaults.fastThinking}
                onChange={(e) =>
                  onChangeDefaults((prev) => ({ ...prev, fastThinking: e.target.checked }))
                }
              />
              思考模式
            </label>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={onSaveDefaults}
          className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          保存全局默认方案
        </button>
      </div>
    </div>
  );
}
