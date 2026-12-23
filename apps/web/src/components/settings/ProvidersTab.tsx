import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Plus,
  Save,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import type { ProviderPreset, ProviderTestResult } from "../../types";

export interface ProvidersTabProps {
  providers: ProviderPreset[];
  selectedId: string;
  selectedProvider: ProviderPreset | null;
  creatingCustom: boolean;
  notice: { ok: boolean; text: string } | null;
  editId: string;
  editLabel: string;
  editBaseURL: string;
  editApiKeyEnv: string;
  editApiKey: string;
  showKey: boolean;
  editModelsText: string;
  testModel: string;
  saving: boolean;
  testing: boolean;
  testResult: ProviderTestResult | null;
  suggestEnvName: (providerId: string) => string;
  parseModels: (text: string) => string[];
  onStartCreateCustom: () => void;
  onSelectProvider: (p: ProviderPreset) => void;
  onDeleteCustom: () => void;
  onChangeEditId: (val: string) => void;
  onChangeEditLabel: (val: string) => void;
  onChangeEditBaseURL: (val: string) => void;
  onChangeEditApiKeyEnv: (val: string) => void;
  onChangeEditApiKey: (val: string) => void;
  onToggleShowKey: () => void;
  onClearKey: () => void;
  onChangeEditModelsText: (val: string) => void;
  onChangeTestModel: (val: string) => void;
  onTestConnection: () => void;
  onApplyAsDefault: (p: ProviderPreset) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function ProvidersTab({
  providers,
  selectedId,
  selectedProvider,
  creatingCustom,
  notice,
  editId,
  editLabel,
  editBaseURL,
  editApiKeyEnv,
  editApiKey,
  showKey,
  editModelsText,
  testModel,
  saving,
  testing,
  testResult,
  suggestEnvName,
  parseModels,
  onStartCreateCustom,
  onSelectProvider,
  onDeleteCustom,
  onChangeEditId,
  onChangeEditLabel,
  onChangeEditBaseURL,
  onChangeEditApiKeyEnv,
  onChangeEditApiKey,
  onToggleShowKey,
  onClearKey,
  onChangeEditModelsText,
  onChangeTestModel,
  onTestConnection,
  onApplyAsDefault,
  onSubmit,
}: ProvidersTabProps) {
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
      {/* Left provider list */}
      <div className="space-y-1.5 md:col-span-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-stone-600">
            已内置 / 自定义（{providers.length}）
          </span>
          <button
            type="button"
            onClick={onStartCreateCustom}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100"
          >
            <Plus className="h-3 w-3" />
            自定义接口
          </button>
        </div>

        <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
          {providers.map((p) => {
            const active = !creatingCustom && selectedId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProvider(p)}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-200 bg-white text-stone-800 hover:border-stone-300 hover:bg-stone-50"
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="truncate text-xs font-semibold">{p.label}</div>
                  <div
                    className={`truncate font-mono text-[10px] ${
                      active ? "text-stone-300" : "text-stone-400"
                    }`}
                  >
                    {p.id} · {p.isLocal ? "本地免 Key" : p.keyMasked || p.apiKeyEnv}
                  </div>
                </div>
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                    p.hasKey
                      ? "bg-emerald-500"
                      : p.isLocal
                        ? "bg-sky-500"
                        : active
                          ? "bg-stone-500"
                          : "bg-stone-300"
                  }`}
                  title={p.hasKey ? "API Key 已配置" : p.isLocal ? "本地免密钥" : "未配置 Key"}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Right provider form */}
      <div className="md:col-span-8">
        <form
          onSubmit={onSubmit}
          className="space-y-4 rounded-2xl border border-stone-200 bg-stone-50/50 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 pb-3">
            <div>
              <h3 className="text-sm font-bold text-stone-900">
                {creatingCustom
                  ? "添加自定义 OpenAI 兼容厂商"
                  : selectedProvider?.label ?? editLabel}
              </h3>
              <p className="text-[11px] text-stone-500">
                {creatingCustom
                  ? "适用于 OneAPI / NewAPI / LM Studio / vLLM / 企业私有网关等任意 /v1/chat/completions 接口"
                  : selectedProvider?.hasKey
                    ? `当前状态：已配置密钥（${selectedProvider.keyMasked}）`
                    : selectedProvider?.isLocal
                      ? "本地服务无需 API Key，确保本地端口已启动即可"
                      : "尚未配置密钥，填写后保存即可立即使用"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedProvider?.docUrl && (
                <a
                  href={selectedProvider.docUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                >
                  获取 Key
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {selectedProvider && !selectedProvider.isBuiltin && (
                <button
                  type="button"
                  onClick={onDeleteCustom}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3 w-3" />
                  删除
                </button>
              )}
            </div>
          </div>

          {notice && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                notice.ok
                  ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                  : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
              }`}
            >
              {notice.text}
            </div>
          )}

          {creatingCustom && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">
                  厂商 ID（英文/数字/-）*
                </label>
                <input
                  required
                  value={editId}
                  onChange={(e) => {
                    const val = e.target.value.toLowerCase();
                    onChangeEditId(val);
                    onChangeEditApiKeyEnv(suggestEnvName(val));
                  }}
                  placeholder="例如：oneapi / claude-proxy"
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-700">
                  显示名称 *
                </label>
                <input
                  required
                  value={editLabel}
                  onChange={(e) => onChangeEditLabel(e.target.value)}
                  placeholder="例如：我的 OneAPI 中转站"
                  className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs focus:border-stone-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              API Base URL（OpenAI 兼容根地址）*
            </label>
            <input
              required
              type="url"
              value={editBaseURL}
              onChange={(e) => onChangeEditBaseURL(e.target.value)}
              placeholder="https://api.example.com/v1"
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-8">
              <label className="mb-1 flex items-center justify-between text-xs font-medium text-stone-700">
                <span>
                  API Key（{selectedProvider?.hasKey ? "留空保持原密钥不变" : "粘贴后自动写入 .env"}）
                </span>
                {selectedProvider?.hasKey && (
                  <button
                    type="button"
                    onClick={onClearKey}
                    className="text-[11px] font-normal text-rose-600 hover:underline"
                  >
                    清除已存密钥
                  </button>
                )}
              </label>
              <div className="relative">
                <input
                  type={showKey ? "text" : "password"}
                  value={editApiKey}
                  onChange={(e) => onChangeEditApiKey(e.target.value)}
                  placeholder={
                    selectedProvider?.hasKey
                      ? `已配置 ${selectedProvider.keyMasked}（输入新 Key 可覆盖）`
                      : selectedProvider?.isLocal
                        ? "本地模型通常无需填写"
                        : "sk-..."
                  }
                  className="w-full rounded-lg border border-stone-300 bg-white py-2 pl-3 pr-9 font-mono text-xs focus:border-stone-900 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={onToggleShowKey}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                  title={showKey ? "隐藏" : "显示"}
                >
                  {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div className="sm:col-span-4">
              <label className="mb-1 block text-xs font-medium text-stone-700">
                对应环境变量名
              </label>
              <input
                required
                value={editApiKeyEnv}
                onChange={(e) => onChangeEditApiKeyEnv(e.target.value.toUpperCase())}
                className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              常用模型列表（逗号分隔，供各角色下拉补全）
            </label>
            <input
              value={editModelsText}
              onChange={(e) => onChangeEditModelsText(e.target.value)}
              placeholder="例如：gpt-4.1, gpt-4.1-mini, o3-mini"
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none"
            />
          </div>

          {/* Live connection test box */}
          <div className="rounded-xl border border-stone-200 bg-white p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-stone-700">连通性测试模型：</span>
              <input
                value={testModel}
                onChange={(e) => onChangeTestModel(e.target.value)}
                placeholder={parseModels(editModelsText)[0] || "输入模型名"}
                className="min-w-[160px] flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs focus:border-stone-900 focus:outline-none"
              />
              <button
                type="button"
                disabled={testing}
                onClick={onTestConnection}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-stone-50 px-3 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-100 disabled:opacity-60"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlugZap className="h-3.5 w-3.5 text-amber-600" />
                )}
                {testing ? "测试中…" : "测试连接"}
              </button>
            </div>

            {testResult && (
              <div
                className={`mt-2.5 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
                  testResult.ok
                    ? "bg-emerald-50 text-emerald-800"
                    : "bg-rose-50 text-rose-700"
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                )}
                <div className="min-w-0 break-all">
                  {testResult.ok ? (
                    <>
                      <strong>连接成功</strong>（{testResult.model} · {testResult.latencyMs}ms）
                      {testResult.replyPreview ? ` — 返回：「${testResult.replyPreview}」` : ""}
                    </>
                  ) : (
                    <>
                      <strong>连接失败</strong>（{testResult.latencyMs}ms）：{testResult.error}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {selectedProvider && (
              <button
                type="button"
                onClick={() => onApplyAsDefault(selectedProvider)}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-900"
              >
                <Sparkles className="h-3.5 w-3.5" />
                将此厂商设为新建小说默认
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {creatingCustom ? "添加并保存" : "保存配置"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
