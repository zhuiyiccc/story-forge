import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  PlugZap,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  Volume2,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  DefaultModelProfile,
  ImageProviderPreset,
  ImageSettingsData,
  ProviderPreset,
  ProviderTestResult,
  TtsProviderPreset,
  TtsSettingsData,
} from "../types";

interface ModelSettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  initialProviderId?: string;
  onClose: () => void;
  onChanged?: () => void;
}

type SettingsTab = "providers" | "defaults" | "image" | "tts";

const API_KEY_ENV_REGEX = /^[A-Z][A-Z0-9_]{0,55}_API_KEY$/;
const API_KEY_ENV_ERROR_MSG =
  "环境变量名必须以 _API_KEY 结尾（仅支持大写字母、数字与下划线，如 MY_PROXY_API_KEY）";

function suggestEnvName(providerId: string): string {
  const raw = providerId
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_API_KEY$/i, "");
  const prefixed = /^[0-9]/.test(raw) ? `PROVIDER_${raw}` : raw;
  return `${(prefixed || "CUSTOM").slice(0, 48)}_API_KEY`;
}

export function ModelSettingsModal({
  open,
  initialTab,
  initialProviderId,
  onClose,
  onChanged,
}: ModelSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("providers");
  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState<ProviderPreset[]>([]);
  const [imagePresets, setImagePresets] = useState<ImageProviderPreset[]>([]);
  const [imageSettings, setImageSettings] = useState<ImageSettingsData>({
    presetId: "siliconflow-img",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    model: "Kwai-Kolors/Kolors",
    coverSize: "768x1024",
    sceneSize: "1024x768",
    styleSuffix:
      "cinematic lighting, atmospheric editorial book illustration, rich texture, no text, no watermark",
  });
  const [imageHasKey, setImageHasKey] = useState(false);
  const [imageKeyMasked, setImageKeyMasked] = useState("");
  const [imageApiKeyInput, setImageApiKeyInput] = useState("");
  const [ttsPresets, setTtsPresets] = useState<TtsProviderPreset[]>([]);
  const [ttsSettings, setTtsSettings] = useState<TtsSettingsData>({
    presetId: "siliconflow-tts",
    protocol: "openai",
    baseURL: "https://api.siliconflow.cn/v1",
    apiKeyEnv: "SILICONFLOW_API_KEY",
    model: "FunAudioLLM/CosyVoice2-0.5B",
    voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
    instructions:
      "用自然沉稳、富有画面感的中文有声书旁白口吻朗读，节奏松弛有度，人物对白略带情绪起伏，切忌机械播报腔。",
  });
  const [ttsHasKey, setTtsHasKey] = useState(false);
  const [ttsKeyMasked, setTtsKeyMasked] = useState("");
  const [ttsApiKeyInput, setTtsApiKeyInput] = useState("");
  const [ttsPreviewing, setTtsPreviewing] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [defaults, setDefaults] = useState<DefaultModelProfile>({
    fastProvider: "deepseek",
    fastModel: "deepseek-chat",
    fastThinking: false,
    writerProvider: "deepseek",
    writerModel: "deepseek-chat",
    writerThinking: false,
    proProvider: "deepseek",
    proModel: "deepseek-reasoner",
    proThinking: true,
  });
  const [envFilePath, setEnvFilePath] = useState<string | undefined>();

  const [selectedId, setSelectedId] = useState<string>("deepseek");
  const [creatingCustom, setCreatingCustom] = useState(false);

  // Provider editor fields
  const [editId, setEditId] = useState("");
  const [editLabel, setEditLabel] = useState("");
  const [editBaseURL, setEditBaseURL] = useState("");
  const [editApiKeyEnv, setEditApiKeyEnv] = useState("");
  const [editApiKey, setEditApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [editModelsText, setEditModelsText] = useState("");
  const [testModel, setTestModel] = useState("");

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const hydrateForm = (p: ProviderPreset) => {
    setCreatingCustom(false);
    setSelectedId(p.id);
    setEditId(p.id);
    setEditLabel(p.label);
    setEditBaseURL(p.baseURL);
    setEditApiKeyEnv(p.apiKeyEnv);
    setEditApiKey("");
    setShowKey(false);
    setEditModelsText(p.suggestedModels.join(", "));
    setTestModel(p.suggestedModels[0] ?? "");
    setTestResult(null);
    setNotice(null);
  };

  const loadSettings = async (preferredId?: string) => {
    setLoading(true);
    try {
      const [res, imgRes, ttsRes] = await Promise.all([
        api.getGlobalProviders(),
        api.getImageSettings(),
        api.getTtsSettings(),
      ]);
      setProviders(res.providers);
      setDefaults(res.defaults);
      setEnvFilePath(res.envFilePath);
      setImagePresets(imgRes.presets);
      setImageSettings(imgRes.settings);
      setImageHasKey(imgRes.hasKey);
      setImageKeyMasked(imgRes.keyMasked);
      setImageApiKeyInput("");
      setTtsPresets(ttsRes.presets);
      setTtsSettings(ttsRes.settings);
      setTtsHasKey(ttsRes.hasKey);
      setTtsKeyMasked(ttsRes.keyMasked);
      setTtsApiKeyInput("");

      const targetId = preferredId ?? selectedId;
      const found =
        res.providers.find((p) => p.id === targetId) ??
        res.providers.find((p) => p.hasKey) ??
        res.providers[0];
      if (found) {
        hydrateForm(found);
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      previewAudioRef.current?.pause();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      return;
    }
    setTab(initialTab ?? "providers");
    void loadSettings(initialProviderId);
  }, [open, initialTab, initialProviderId]);

  useEffect(() => {
    return () => {
      previewAudioRef.current?.pause();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

  const selectedProvider = creatingCustom
    ? null
    : providers.find((p) => p.id === selectedId) ?? null;

  const startCreateCustom = () => {
    setCreatingCustom(true);
    setSelectedId("__new__");
    setEditId("");
    setEditLabel("");
    setEditBaseURL("https://");
    setEditApiKeyEnv("CUSTOM_API_KEY");
    setEditApiKey("");
    setShowKey(false);
    setEditModelsText("");
    setTestModel("");
    setTestResult(null);
    setNotice(null);
  };

  const parseModels = (text: string): string[] =>
    text
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const cleanId = editId.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleanId)) {
      setNotice({ ok: false, text: "厂商 ID 仅支持小写字母、数字、连字符和下划线（如 my-proxy）" });
      return;
    }
    const cleanEnv = editApiKeyEnv.trim().toUpperCase();
    if (!API_KEY_ENV_REGEX.test(cleanEnv)) {
      setNotice({ ok: false, text: API_KEY_ENV_ERROR_MSG });
      return;
    }

    setSaving(true);
    try {
      const modelsList = parseModels(editModelsText);
      const res = await api.saveGlobalProvider(cleanId, {
        label: editLabel.trim() || cleanId,
        baseURL: editBaseURL.trim(),
        apiKeyEnv: cleanEnv,
        suggestedModels: modelsList,
        ...(editApiKey.trim() ? { apiKey: editApiKey.trim() } : {}),
      });
      setProviders(res.providers);
      setDefaults(res.defaults);
      hydrateForm(res.provider);
      setNotice({
        ok: true,
        text: editApiKey.trim()
          ? `已保存 ${res.provider.label} 与 API Key（已热生效并写入本地 .env，无需重启）`
          : `已保存 ${res.provider.label} 的接口与模型列表配置`,
      });
      onChanged?.();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (!selectedProvider) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.saveGlobalProvider(selectedProvider.id, {
        label: editLabel.trim() || selectedProvider.label,
        baseURL: editBaseURL.trim() || selectedProvider.baseURL,
        apiKeyEnv: editApiKeyEnv.trim().toUpperCase() || selectedProvider.apiKeyEnv,
        suggestedModels: parseModels(editModelsText),
        clearKey: true,
      });
      setProviders(res.providers);
      hydrateForm(res.provider);
      setNotice({ ok: true, text: `已清除 ${res.provider.apiKeyEnv} 密钥` });
      onChanged?.();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustom = async () => {
    if (!selectedProvider || selectedProvider.isBuiltin) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.deleteGlobalProvider(selectedProvider.id);
      setProviders(res.providers);
      setDefaults(res.defaults);
      if (res.providers[0]) hydrateForm(res.providers[0]);
      setNotice({ ok: true, text: `已移除自定义厂商 ${selectedProvider.label}` });
      onChanged?.();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    const targetModel = testModel.trim() || parseModels(editModelsText)[0] || "";
    if (!targetModel) {
      setTestResult({ ok: false, latencyMs: 0, model: "", error: "请先在上方填写至少一个模型名称" });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testProviderConnection({
        providerId: creatingCustom ? undefined : selectedId,
        baseURL: editBaseURL.trim(),
        apiKey: editApiKey.trim() || undefined,
        apiKeyEnv: editApiKeyEnv.trim().toUpperCase() || undefined,
        model: targetModel,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        model: targetModel,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveDefaults = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.saveGlobalDefaults(defaults);
      setDefaults(res.defaults);
      setNotice({ ok: true, text: "已更新新建小说的全局默认模型方案" });
      onChanged?.();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveImageSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEnv = imageSettings.apiKeyEnv.trim().toUpperCase();
    if (!API_KEY_ENV_REGEX.test(cleanEnv)) {
      setNotice({ ok: false, text: API_KEY_ENV_ERROR_MSG });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.saveImageSettings({
        ...imageSettings,
        apiKeyEnv: cleanEnv,
        ...(imageApiKeyInput.trim() ? { apiKey: imageApiKeyInput.trim() } : {}),
      });
      setImageSettings(res.settings);
      setImageHasKey(res.hasKey);
      setImageKeyMasked(res.keyMasked);
      setImageApiKeyInput("");
      setNotice({ ok: true, text: "已保存生图模型配置（可直接用于一键配书封与章节插画）" });
      onChanged?.();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTtsSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEnv = ttsSettings.apiKeyEnv.trim().toUpperCase();
    if (!API_KEY_ENV_REGEX.test(cleanEnv)) {
      setNotice({ ok: false, text: API_KEY_ENV_ERROR_MSG });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.saveTtsSettings({
        ...ttsSettings,
        apiKeyEnv: cleanEnv,
        ...(ttsApiKeyInput.trim() ? { apiKey: ttsApiKeyInput.trim() } : {}),
      });
      setTtsPresets(res.presets);
      setTtsSettings(res.settings);
      setTtsHasKey(res.hasKey);
      setTtsKeyMasked(res.keyMasked);
      setTtsApiKeyInput("");
      setNotice({ ok: true, text: "已保存 AI 语音听书配置，回到阅读器即可使用真人质感音色朗读！" });
      onChanged?.();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handlePreviewTts = async () => {
    setTtsPreviewing(true);
    setNotice(null);
    try {
      previewAudioRef.current?.pause();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      const blob = await api.synthesizeSpeech({
        text: "门岗的窗开了一半，雾从缝里渗进来，在窗台上积成一层细水珠。远处汽笛闷闷响了一声，故事就这样开始了。",
        protocol: ttsSettings.protocol,
        baseURL: ttsSettings.baseURL,
        apiKeyEnv: ttsSettings.apiKeyEnv,
        model: ttsSettings.model,
        voice: ttsSettings.voice,
        instructions: ttsSettings.instructions,
        ...(ttsApiKeyInput.trim() ? { apiKey: ttsApiKeyInput.trim() } : {}),
      });
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      await audio.play();
      setNotice({ ok: true, text: "试听合成成功！如果满意，点击下方「保存语音配置」即可生效。" });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTtsPreviewing(false);
    }
  };

  const applySingleProviderAsDefault = (p: ProviderPreset) => {
    const fast = p.suggestedModels[0] ?? "deepseek-chat";
    const pro = p.suggestedModels[1] ?? p.suggestedModels[0] ?? fast;
    const proIsReasoner = /reasoner|r1|o3|o1|thinking/i.test(pro);
    setDefaults({
      fastProvider: p.id,
      fastModel: fast,
      fastThinking: false,
      writerProvider: p.id,
      writerModel: fast,
      writerThinking: false,
      proProvider: p.id,
      proModel: pro,
      proThinking: proIsReasoner,
    });
  };

  const fastProviderObj = providers.find((p) => p.id === defaults.fastProvider);
  const writerProviderObj = providers.find((p) => p.id === defaults.writerProvider);
  const proProviderObj = providers.find((p) => p.id === defaults.proProvider);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-3 backdrop-blur-xs sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">模型与 API 密钥中心</h2>
              <p className="text-xs text-stone-500">
                支持 DeepSeek、OpenAI、Gemini、通义千问、Kimi、智谱、豆包、硅基流动、OpenRouter、Ollama 及任意 OpenAI 兼容接口
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置弹窗"
            title="关闭"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Sub-tab bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-5 py-2.5">
          <div className="flex flex-wrap rounded-xl border border-stone-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => {
                setTab("providers");
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === "providers"
                  ? "bg-stone-900 text-white"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              模型厂商 & API Key
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("defaults");
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === "defaults"
                  ? "bg-stone-900 text-white"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              新建小说默认模型
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("image");
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === "image"
                  ? "bg-stone-900 text-white"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              封面与插画生图
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("tts");
                setNotice(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === "tts"
                  ? "bg-stone-900 text-white"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              语音听书 TTS
            </button>
          </div>

          <span className="hidden items-center gap-1 text-[11px] text-stone-500 sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            仅存本地，保存即热生效
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-sm text-stone-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在加载模型厂商配置…
            </div>
          ) : tab === "providers" ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
              {/* Left provider list */}
              <div className="space-y-1.5 md:col-span-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    已内置 / 自定义（{providers.length}）
                  </span>
                  <button
                    type="button"
                    onClick={startCreateCustom}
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
                        onClick={() => hydrateForm(p)}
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
                  onSubmit={handleSaveProvider}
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
                              : `尚未配置密钥，填写后保存即可立即使用`}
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
                          onClick={() => void handleDeleteCustom()}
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
                            setEditId(val);
                            setEditApiKeyEnv(suggestEnvName(val));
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
                          onChange={(e) => setEditLabel(e.target.value)}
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
                      onChange={(e) => setEditBaseURL(e.target.value)}
                      placeholder="https://api.example.com/v1"
                      className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 font-mono text-xs focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="sm:col-span-8">
                      <label className="mb-1 flex items-center justify-between text-xs font-medium text-stone-700">
                        <span>API Key（{selectedProvider?.hasKey ? "留空保持原密钥不变" : "粘贴后自动写入 .env"}）</span>
                        {selectedProvider?.hasKey && (
                          <button
                            type="button"
                            onClick={() => void handleClearKey()}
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
                          onChange={(e) => setEditApiKey(e.target.value)}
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
                          onClick={() => setShowKey((v) => !v)}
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
                        onChange={(e) => setEditApiKeyEnv(e.target.value.toUpperCase())}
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
                      onChange={(e) => setEditModelsText(e.target.value)}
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
                        onChange={(e) => setTestModel(e.target.value)}
                        placeholder={parseModels(editModelsText)[0] || "输入模型名"}
                        className="min-w-[160px] flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs focus:border-stone-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={testing}
                        onClick={() => void handleTestConnection()}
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
                        onClick={() => {
                          applySingleProviderAsDefault(selectedProvider);
                          setTab("defaults");
                          setNotice({
                            ok: true,
                            text: `已预填入「${selectedProvider.label}」，点击下方保存即可设为新建小说默认方案`,
                          });
                        }}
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
                      {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      {creatingCustom ? "添加并保存" : "保存配置"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          ) : tab === "defaults" ? (
            /* Global Default Model Profile Tab */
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
                新建小说与双栏共创续写将自动套用此三档默认方案：可单独给<strong>正文执笔（Writer）</strong>指定文笔最强的模型，同时让归档与精修保持高性价比（建书弹窗内也可临场修改；建好后仍可在「设定大纲 → 多模型路由」为 7 个角色逐一微调）。
              </div>

              {/* Pro Tier */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4">
                <div className="mb-3">
                  <h3 className="text-sm font-bold text-stone-900">
                    深度规划 / 审校档（Architect · Critic · Arc Auditor）
                  </h3>
                  <p className="text-xs text-stone-500">
                    负责全书大纲、连贯性挑刺与防漂移校准，推荐使用强推理模型（如 deepseek-reasoner / gemini-2.5-pro / claude-sonnet-4 / qwen-max）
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
                        const suggested = p?.suggestedModels[1] ?? p?.suggestedModels[0] ?? defaults.proModel;
                        setDefaults((prev) => ({
                          ...prev,
                          proProvider: pid,
                          proModel: suggested,
                          proThinking: /reasoner|r1|o3|o1|thinking/i.test(suggested),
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
                      onChange={(e) => setDefaults((prev) => ({ ...prev, proModel: e.target.value }))}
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
                          setDefaults((prev) => ({ ...prev, proThinking: e.target.checked }))
                        }
                      />
                      思考模式
                    </label>
                  </div>
                </div>
              </div>

              {/* Writer Tier (Independent Prose / Co-Writing Model) */}
              <div className="rounded-2xl border border-amber-200 bg-amber-50/30 p-4">
                <div className="mb-3">
                  <h3 className="text-sm font-bold text-stone-900">
                    正文执笔 / 共创续写档（Writer · AI 续写）
                  </h3>
                  <p className="text-xs text-stone-500">
                    独立控制正文生成与写作台 AI 续写所用模型，不影响状态归档成本；可自由选用中文文笔与张力最契合的模型（如 deepseek-chat / deepseek-reasoner / claude-sonnet-4 / gemini-2.5-pro / kimi-k2）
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
                        const suggested = p?.suggestedModels[0] ?? defaults.writerModel;
                        setDefaults((prev) => ({
                          ...prev,
                          writerProvider: pid,
                          writerModel: suggested,
                          writerThinking: /reasoner|r1|o3|o1|thinking/i.test(suggested),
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
                        setDefaults((prev) => ({
                          ...prev,
                          writerModel: val,
                          writerThinking: /reasoner|r1|o3|o1|thinking/i.test(val)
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
                          setDefaults((prev) => ({ ...prev, writerThinking: e.target.checked }))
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
                    细纲 / 精修 / 归档档（Outliner · LineEditor · Archivist）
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
                        setDefaults((prev) => ({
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
                      onChange={(e) => setDefaults((prev) => ({ ...prev, fastModel: e.target.value }))}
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
                          setDefaults((prev) => ({ ...prev, fastThinking: e.target.checked }))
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
                  onClick={() => void handleSaveDefaults()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  保存全局默认方案
                </button>
              </div>
            </div>
          ) : tab === "image" ? (
            /* Image Generation Settings Tab */
            <form onSubmit={handleSaveImageSettings} className="mx-auto max-w-2xl space-y-4">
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
                      setImageSettings((prev) => ({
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
                    onChange={(e) =>
                      setImageSettings((prev) => ({ ...prev, baseURL: e.target.value }))
                    }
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
                      onChange={(e) => setImageApiKeyInput(e.target.value)}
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
                        setImageSettings((prev) => ({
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
                      onChange={(e) =>
                        setImageSettings((prev) => ({ ...prev, model: e.target.value }))
                      }
                      className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
                    />
                    <datalist id="image-model-suggestions">
                      {(
                        imagePresets.find((p) => p.id === imageSettings.presetId)?.suggestedModels ??
                        []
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
                        setImageSettings((prev) => ({ ...prev, coverSize: e.target.value }))
                      }
                      className="w-full rounded-lg border border-stone-300 px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-700">章节插画尺寸</label>
                    <input
                      value={imageSettings.sceneSize}
                      onChange={(e) =>
                        setImageSettings((prev) => ({ ...prev, sceneSize: e.target.value }))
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
                      setImageSettings((prev) => ({ ...prev, styleSuffix: e.target.value }))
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
          ) : (
            /* AI TTS Audiobook Settings Tab */
            <form onSubmit={handleSaveTtsSettings} className="mx-auto max-w-2xl space-y-4">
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
                    onClick={() => {
                      setTtsSettings((prev) => ({
                        ...prev,
                        presetId: preset.id,
                        protocol: preset.protocol,
                        baseURL: preset.baseURL,
                        apiKeyEnv: preset.apiKeyEnv,
                        model: preset.suggestedModels[0] ?? prev.model,
                        voice: preset.defaultVoice || prev.voice,
                      }));
                      setTtsHasKey(preset.hasKey);
                      setTtsKeyMasked(preset.keyMasked);
                      setNotice(null);
                    }}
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

              {(() => {
                const activePreset = ttsPresets.find((p) => p.id === ttsSettings.presetId);
                const suggestedVoices = activePreset?.suggestedVoices ?? [];
                const showInstructions =
                  ttsSettings.model.toLowerCase().includes("gpt-4o-mini-tts") ||
                  Boolean(activePreset?.supportsInstructions);

                return (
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
                          onChange={(e) =>
                            setTtsSettings((prev) => ({ ...prev, baseURL: e.target.value }))
                          }
                          className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="mb-1 block text-xs font-medium text-stone-700">接口协议</label>
                        <select
                          value={ttsSettings.protocol}
                          onChange={(e) =>
                            setTtsSettings((prev) => ({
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
                          onChange={(e) => setTtsApiKeyInput(e.target.value)}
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
                            setTtsSettings((prev) => ({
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
                          onChange={(e) =>
                            setTtsSettings((prev) => ({ ...prev, model: e.target.value }))
                          }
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
                                  setTtsSettings((prev) => ({ ...prev, voice: e.target.value }));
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
                                setTtsSettings((prev) => ({ ...prev, voice: e.target.value }))
                              }
                              placeholder="也可直接填入自定义克隆音色 URI / ID"
                              className="w-full rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 font-mono text-[11px] text-stone-600"
                            />
                          </div>
                        ) : (
                          <input
                            required
                            value={ttsSettings.voice}
                            onChange={(e) =>
                              setTtsSettings((prev) => ({ ...prev, voice: e.target.value }))
                            }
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
                            setTtsSettings((prev) => ({ ...prev, instructions: e.target.value }))
                          }
                          className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={ttsPreviewing}
                  onClick={() => void handlePreviewTts()}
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
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 bg-stone-50 px-5 py-2.5 text-[11px] text-stone-500">
          <span className="truncate">
            本地密钥文件：<code className="rounded bg-stone-200/70 px-1.5 py-0.5">{envFilePath ?? ".env"}</code>
          </span>
          <span>与命令行 CLI 共享同一份密钥配置</span>
        </div>
      </div>
    </div>
  );
}
