import { useEffect, useRef, useState } from "react";
import {
  Cpu,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  ShieldCheck,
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
import { ProvidersTab } from "./settings/ProvidersTab";
import { DefaultsTab } from "./settings/DefaultsTab";
import { ImageSettingsTab } from "./settings/ImageSettingsTab";
import { TtsSettingsTab } from "./settings/TtsSettingsTab";
import { ModalShell } from "./ui/ModalShell";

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
    writerModel: "deepseek-v4-pro",
    writerThinking: true,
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
    const proIsReasoner = /reasoner|v4-pro|r1|o3|o1|thinking/i.test(pro);
    const writer = p.suggestedModels.find((m) => m === "deepseek-v4-pro") ?? fast;
    setDefaults({
      fastProvider: p.id,
      fastModel: fast,
      fastThinking: false,
      writerProvider: p.id,
      writerModel: writer,
      writerThinking: writer === "deepseek-v4-pro",
      proProvider: p.id,
      proModel: pro,
      proThinking: proIsReasoner,
    });
  };

  return (
    <ModalShell
      open={open}
      label="模型、API 与语音设置"
      onClose={onClose}
      panelClassName="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white text-stone-900 shadow-2xl"
    >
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
            <ProvidersTab
              providers={providers}
              selectedId={selectedId}
              selectedProvider={selectedProvider}
              creatingCustom={creatingCustom}
              notice={notice}
              editId={editId}
              editLabel={editLabel}
              editBaseURL={editBaseURL}
              editApiKeyEnv={editApiKeyEnv}
              editApiKey={editApiKey}
              showKey={showKey}
              editModelsText={editModelsText}
              testModel={testModel}
              saving={saving}
              testing={testing}
              testResult={testResult}
              suggestEnvName={suggestEnvName}
              parseModels={parseModels}
              onStartCreateCustom={startCreateCustom}
              onSelectProvider={hydrateForm}
              onDeleteCustom={() => void handleDeleteCustom()}
              onChangeEditId={setEditId}
              onChangeEditLabel={setEditLabel}
              onChangeEditBaseURL={setEditBaseURL}
              onChangeEditApiKeyEnv={setEditApiKeyEnv}
              onChangeEditApiKey={setEditApiKey}
              onToggleShowKey={() => setShowKey((v) => !v)}
              onClearKey={() => void handleClearKey()}
              onChangeEditModelsText={setEditModelsText}
              onChangeTestModel={setTestModel}
              onTestConnection={() => void handleTestConnection()}
              onApplyAsDefault={(p) => {
                applySingleProviderAsDefault(p);
                setTab("defaults");
                setNotice({
                  ok: true,
                  text: `已预填入「${p.label}」，点击下方保存即可设为新建小说默认方案`,
                });
              }}
              onSubmit={handleSaveProvider}
            />
          ) : tab === "defaults" ? (
            <DefaultsTab
              providers={providers}
              defaults={defaults}
              notice={notice}
              saving={saving}
              onChangeDefaults={setDefaults}
              onSaveDefaults={() => void handleSaveDefaults()}
            />
          ) : tab === "image" ? (
            <ImageSettingsTab
              imagePresets={imagePresets}
              imageSettings={imageSettings}
              imageHasKey={imageHasKey}
              imageKeyMasked={imageKeyMasked}
              imageApiKeyInput={imageApiKeyInput}
              notice={notice}
              saving={saving}
              onChangeSettings={setImageSettings}
              onChangeApiKeyInput={setImageApiKeyInput}
              onSubmit={handleSaveImageSettings}
            />
          ) : (
            <TtsSettingsTab
              ttsPresets={ttsPresets}
              ttsSettings={ttsSettings}
              ttsHasKey={ttsHasKey}
              ttsKeyMasked={ttsKeyMasked}
              ttsApiKeyInput={ttsApiKeyInput}
              ttsPreviewing={ttsPreviewing}
              notice={notice}
              saving={saving}
              onSelectPreset={(preset) => {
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
              onChangeSettings={setTtsSettings}
              onChangeApiKeyInput={setTtsApiKeyInput}
              onPreviewTts={() => void handlePreviewTts()}
              onSubmit={handleSaveTtsSettings}
            />
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 bg-stone-50 px-5 py-2.5 text-[11px] text-stone-500">
          <span className="truncate">
            本地密钥文件：<code className="rounded bg-stone-200/70 px-1.5 py-0.5">{envFilePath ?? ".env"}</code>
          </span>
          <span>与命令行 CLI 共享同一份密钥配置</span>
        </div>
    </ModalShell>
  );
}
