import { useEffect, useState } from "react";
import {
  BookMarked,
  CheckCircle2,
  Cpu,
  FileCode2,
  FileText,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { api } from "../api";
import { StyleReferencePanel } from "./bible/StyleReferencePanel";
import { ModelSettingsModal } from "./ModelSettingsModal";
import type {
  BiblePayload,
  ModelRouteItem,
  NarrativeMode,
  ProviderConfigItem,
  ProviderPreset,
} from "../types";

/** The pick workflow plans no chapters: a volume is only where it heads and where it turns. */
function FarPoints({ volume }: { volume?: BiblePayload["bookOutline"]["volumes"][number] }) {
  if (!volume) return null;
  return (
    <dl className="mt-3 space-y-2.5 text-sm leading-6 text-stone-800">
      {(
        [
          ["目标", volume.goal],
          ["高潮", volume.climax],
          ["转折", volume.keyTurningPoint],
        ] as const
      ).map(([label, text]) => (
        <div key={label}>
          <dt className="text-xs font-medium text-stone-500">{label}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

interface BibleEditorViewProps {
  slug: string;
  onSaved: () => void;
  onUnsavedChangesChange?: (dirty: boolean) => void;
}

type SubTab = "world" | "style" | "styleRef" | "outlines" | "models" | "config";
type RoleKey = "architect" | "outliner" | "writer" | "critic" | "lineEditor" | "archivist" | "auditor";

const ROLE_META: Array<{ key: RoleKey; label: string; desc: string }> = [
  { key: "architect", label: "Architect · 总架构师", desc: "世界观、全书总纲与分卷规划（推荐强推理档）" },
  { key: "outliner", label: "Outliner · 单章策划", desc: "L3 高密度节拍、开闭轮换与禁复述清单" },
  { key: "writer", label: "Writer · 正文写手", desc: "正文撰写与返工（可单独换中文文笔最顺的模型）" },
  { key: "critic", label: "Critic · 审校编辑", desc: "连续性、OOC、废话与人味自然度挑刺（推荐推理档）" },
  { key: "lineEditor", label: "LineEditor · 定点精修", desc: "只动病灶段落，去套话同时保活人语感" },
  { key: "archivist", label: "Archivist · 记忆沉淀", desc: "增量抽取角色状态、伏笔与时间线" },
  { key: "auditor", label: "Arc Auditor · 防漂移校准", desc: "每 5 章审视偏差、催收与清理伏笔（推荐推理档）" },
];

export function BibleEditorView({
  slug,
  onSaved,
  onUnsavedChangesChange,
}: BibleEditorViewProps) {
  const [data, setData] = useState<BiblePayload | null>(null);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [tab, setTab] = useState<SubTab>("world");
  const [worldMd, setWorldMd] = useState("");
  const [styleMd, setStyleMd] = useState("");
  const [configYaml, setConfigYaml] = useState("");
  const [providers, setProviders] = useState<Record<string, ProviderConfigItem>>({});
  const [models, setModels] = useState<Record<RoleKey, ModelRouteItem> | null>(null);
  const [writerKeyChapter, setWriterKeyChapter] = useState<ModelRouteItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsProviderId, setSettingsProviderId] = useState<string | undefined>();
  const [reshapeMode, setReshapeMode] = useState<NarrativeMode>("engaging_plot");
  const [reshapeHint, setReshapeHint] = useState("");
  const [reshapingGuide, setReshapingGuide] = useState(false);

  const openProviderSettings = (providerId?: string) => {
    setSettingsProviderId(providerId);
    setSettingsModalOpen(true);
  };

  const loadAll = () => {
    setLoadError(null);
    Promise.all([api.getBible(slug), api.providerPresets()])
      .then(([res, presetRes]) => {
        setData(res);
        setWorldMd(res.worldMarkdown);
        setStyleMd(res.styleGuideMarkdown);
        setConfigYaml(res.configYaml);
        setProviders(res.config.providers);
        setModels(res.config.models);
        setWriterKeyChapter(res.config.models.writerKeyChapter ?? null);
        setReshapeMode(res.config.style?.narrativeMode ?? "engaging_plot");
        setPresets(presetRes.presets);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : String(err));
      });
  };

  useEffect(() => {
    loadAll();
  }, [slug]);

  const isBibleDirty =
    data !== null &&
    (worldMd !== data.worldMarkdown ||
      styleMd !== data.styleGuideMarkdown ||
      configYaml !== data.configYaml);

  const picking = data?.config.style?.craft?.draftWorkflow === "pick";

  useEffect(() => {
    onUnsavedChangesChange?.(isBibleDirty);
    return () => {
      onUnsavedChangesChange?.(false);
    };
  }, [isBibleDirty, onUnsavedChangesChange]);

  useEffect(() => {
    if (!isBibleDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isBibleDirty]);

  // Support Cmd+S / Ctrl+S shortcut for saving World Bible, Style Guide, YAML, or Model Routing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (tab === "outlines" || tab === "styleRef" || saving) return;
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      if (tab === "world") {
        await api.saveBible(slug, { worldMarkdown: worldMd });
      } else if (tab === "style") {
        await api.saveBible(slug, { styleGuideMarkdown: styleMd });
      } else if (tab === "config") {
        await api.saveBible(slug, { configYaml });
      } else if (tab === "models" && models) {
        await api.saveModels(slug, {
          providers,
          models: {
            ...models,
            writerKeyChapter: writerKeyChapter ?? null,
          },
        });
      }
      setStatusMsg({ ok: true, text: "已通过 Zod 校验并原子写入本地仓库文件。" });
      loadAll();
      onSaved();
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleReshapeStyleGuide = async () => {
    setReshapingGuide(true);
    setStatusMsg(null);
    try {
      const res = await api.reshapeStyleGuide(slug, {
        narrativeMode: reshapeMode,
        customHint: reshapeHint.trim() || undefined,
        saveToNovel: true,
      });
      setStyleMd(res.styleGuideMarkdown);
      const labelMap: Record<NarrativeMode, string> = {
        high_payoff: "网文爽文 · 强爽点快节奏",
        engaging_plot: "精品剧情 · 强剧情高追读",
        literary_suspense: "悬疑质感 · 克制悬疑质感",
      };
      setStatusMsg({
        ok: true,
        text: `已按「${labelMap[res.targetMode]}」一键重塑《文风手册》并同步切换本书创作模式。`,
      });
      loadAll();
      onSaved();
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setReshapingGuide(false);
    }
  };

  const handleAddPresetProvider = (preset: ProviderPreset) => {
    setProviders((prev) => ({
      ...prev,
      [preset.id]: {
        baseURL: preset.baseURL,
        apiKeyEnv: preset.apiKeyEnv,
        ...(preset.pricingPer1M ? { pricingPer1M: preset.pricingPer1M } : {}),
      },
    }));
  };

  const handleRemoveProvider = (providerId: string) => {
    if (!models) return;
    const inUse =
      Object.values(models).some((m) => m.provider === providerId) ||
      writerKeyChapter?.provider === providerId;
    if (inUse) {
      setStatusMsg({
        ok: false,
        text: `Provider "${providerId}" 正被部分角色使用，请先切换对应角色的 Provider 后再删除。`,
      });
      return;
    }
    setProviders((prev) => {
      const next = { ...prev };
      delete next[providerId];
      return next;
    });
  };

  const updateRoleRoute = (role: RoleKey, patch: Partial<ModelRouteItem>) => {
    setModels((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [role]: { ...prev[role], ...patch },
      };
    });
  };

  if (!data) {
    if (loadError) {
      return (
        <div className="mx-auto max-w-lg py-16 text-center text-xs">
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-800">
            <p className="font-semibold">加载设定与大纲失败</p>
            <p className="mt-1 text-rose-700">{loadError}</p>
            <button
              type="button"
              onClick={loadAll}
              className="mt-3 rounded-lg bg-stone-900 px-3.5 py-1.5 font-medium text-white hover:bg-stone-800"
            >
              重试加载
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6" aria-label="正在加载蓝本与大纲">
        <div className="h-12 animate-pulse rounded-2xl border border-stone-200 bg-white" />
        <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-5">
          <div className="h-4 w-56 animate-pulse rounded bg-stone-100" />
          <div className="h-72 animate-pulse rounded-xl bg-stone-100" />
        </div>
      </div>
    );
  }

  const presetById = new Map(presets.map((p) => [p.id, p]));
  const providerKeys = Object.keys(providers);

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/90 bg-white p-2 shadow-xs">
        <div className="flex flex-wrap gap-1">
          {[
            { id: "world" as const, label: "世界观 Bible", icon: BookMarked },
            { id: "style" as const, label: "文风规范", icon: FileText },
            { id: "styleRef" as const, label: "样章克隆", icon: Sparkles },
            { id: "outlines" as const, label: "总纲与分卷", icon: Layers },
            { id: "models" as const, label: "多模型路由", icon: Cpu },
            { id: "config" as const, label: "配置 YAML", icon: FileCode2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setStatusMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-stone-900 text-amber-50 shadow-xs"
                    : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? "text-amber-300" : "text-stone-400"}`} />
                {item.label}
              </button>
            );
          })}
        </div>

        {tab !== "outlines" && tab !== "styleRef" && (
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            title="保存当前蓝本修改 (⌘S / Ctrl+S)"
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? "保存中..." : "保存修改"}</span>
            {isBibleDirty && !saving && (
              <span className="h-1.5 w-1.5 rounded-full bg-current opacity-85" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {statusMsg && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium ${
            statusMsg.ok
              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
              : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {tab === "world" && (
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="mb-3 text-xs text-stone-500">
            对应文件：<code className="rounded bg-stone-100 px-1.5 py-0.5">bible/world.md</code>（作为静态前缀稳吃 DeepSeek 磁盘缓存）
          </p>
          <textarea
            rows={22}
            value={worldMd}
            onChange={(e) => setWorldMd(e.target.value)}
            className="w-full rounded-xl border border-stone-200 bg-stone-50 p-4 font-mono text-sm leading-relaxed focus:border-stone-900 focus:bg-white focus:outline-none"
          />
        </div>
      )}

      {picking && (tab === "style" || tab === "styleRef") && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          本书用的是「边写边选」，写稿时不看{tab === "style" ? "这份文风规范" : "样章"}，免得每章写得雷同。改回「写一稿，审校后修改」才会用到。
        </p>
      )}

      {tab === "style" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-stone-900">
                  按目标创作模式一键重塑《文风手册》
                </h3>
                <p className="mt-0.5 text-[11px] text-stone-600">
                  老书切换模式后，可用 AI 自动洗去旧版手册里的冲突要求（如过多环境铺陈、潜台词哑谜或主角隐身限制），同时保留原书专有名词与角色声线。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={reshapeMode}
                  disabled={reshapingGuide}
                  onChange={(e) => setReshapeMode(e.target.value as NarrativeMode)}
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800"
                >
                  <option value="high_payoff">网文爽文 · 强爽点快节奏</option>
                  <option value="engaging_plot">精品剧情 · 强剧情高追读（推荐）</option>
                  <option value="literary_suspense">悬疑质感 · 克制悬疑质感</option>
                </select>
                <button
                  type="button"
                  disabled={reshapingGuide}
                  onClick={() => void handleReshapeStyleGuide()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-amber-800 disabled:opacity-50"
                >
                  {reshapingGuide ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {reshapingGuide ? "正在重塑手册..." : "按所选模式一键重塑手册"}
                </button>
              </div>
            </div>
            <input
              value={reshapeHint}
              disabled={reshapingGuide}
              onChange={(e) => setReshapeHint(e.target.value)}
              placeholder="可选额外要求，例如：强化幕后主角林恩的决策存在感与神力反哺直观增长，砍掉煤灰泥水等景物堆砌"
              className="mt-2.5 w-full rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs text-stone-800 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="rounded-2xl border border-stone-200 bg-white p-5">
            <p className="mb-3 text-xs text-stone-500">
              对应文件：<code className="rounded bg-stone-100 px-1.5 py-0.5">bible/style-guide.md</code>
            </p>
            <textarea
              rows={22}
              value={styleMd}
              onChange={(e) => setStyleMd(e.target.value)}
              className="w-full rounded-xl border border-stone-200 bg-stone-50 p-4 font-mono text-sm leading-relaxed focus:border-stone-900 focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      )}

      {tab === "styleRef" && <StyleReferencePanel slug={slug} onSaved={onSaved} />}

      {tab === "models" && models && (
        <div className="space-y-5">
          {/* Providers section */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-stone-900">模型厂商接入（OpenAI 兼容多 Provider 混跑）</h3>
                <p className="mt-0.5 text-xs text-stone-500">
                  可直接点击右侧按钮在界面内填写 API Key、测试连通性或添加自定义中转站（热生效并同步写入本地 <code className="rounded bg-stone-100 px-1">.env</code>）。
                </p>
              </div>
              <button
                type="button"
                onClick={() => openProviderSettings()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
              >
                <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                管理 API Key / 自定义厂商
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {presets
                .filter((p) => !providers[p.id])
                .map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleAddPresetProvider(preset)}
                    className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-stone-700 hover:border-amber-300 hover:bg-amber-50"
                  >
                    <Plus className="h-3 w-3" />
                    添加 {preset.label}
                  </button>
                ))}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {Object.entries(providers).map(([id, cfg]) => {
                const preset = presetById.get(id);
                const envReady = preset ? preset.envDetected : false;
                return (
                  <div
                    key={id}
                    className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-stone-900">{id}</span>
                        {preset && (
                          <button
                            type="button"
                            onClick={() => openProviderSettings(id)}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition ${
                              envReady
                                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"
                                : "bg-amber-50 text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100"
                            }`}
                            title="点击直接配置或测试此厂商 API Key"
                          >
                            {envReady ? (
                              <>
                                <CheckCircle2 className="h-3 w-3" /> {preset.isLocal ? "本地免 Key" : `已就绪 ${preset.keyMasked || ""}`.trim()}
                              </>
                            ) : (
                              <>
                                <TriangleAlert className="h-3 w-3" /> 点击配置 {cfg.apiKeyEnv}
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      {providerKeys.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveProvider(id)}
                          className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                          title="移除此 Provider"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-2 space-y-1.5">
                      <input
                        value={cfg.baseURL}
                        onChange={(e) =>
                          setProviders((prev) => ({
                            ...prev,
                            [id]: { ...prev[id]!, baseURL: e.target.value },
                          }))
                        }
                        className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                        placeholder="Base URL"
                      />
                      <div className="flex items-center gap-2">
                        <span className="text-stone-500">环境变量：</span>
                        <input
                          value={cfg.apiKeyEnv}
                          onChange={(e) =>
                            setProviders((prev) => ({
                              ...prev,
                              [id]: { ...prev[id]!, apiKeyEnv: e.target.value },
                            }))
                          }
                          className="flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px]"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 7-role routing matrix */}
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <h3 className="text-sm font-bold text-stone-900">7 角色分路模型配置（规划逻辑与正文文笔解耦）</h3>
            <p className="mt-0.5 text-xs text-stone-500">
              例如：规划/审校/校准使用 DeepSeek Reasoner（逻辑严密），正文 Writer 单独切到 Qwen / Kimi / Claude / DeepSeek Chat 对比中文叙事质感。
            </p>

            <div className="mt-4 divide-y divide-stone-100">
              {ROLE_META.map(({ key, label, desc }) => {
                const route = models[key];
                const preset = presetById.get(route.provider);
                const listId = `models-list-${key}`;
                return (
                  <div
                    key={key}
                    className="grid grid-cols-1 items-center gap-3 py-3 md:grid-cols-12"
                  >
                    <div className="md:col-span-4">
                      <div className="text-xs font-bold text-stone-900">{label}</div>
                      <div className="text-[11px] text-stone-500">{desc}</div>
                    </div>

                    <div className="md:col-span-2">
                      <select
                        value={route.provider}
                        onChange={(e) => {
                          const nextProv = e.target.value;
                          const suggested = presetById.get(nextProv)?.suggestedModels[0];
                          updateRoleRoute(key, {
                            provider: nextProv,
                            ...(suggested ? { model: suggested } : {}),
                          });
                        }}
                        className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {providerKeys.map((pk) => (
                          <option key={pk} value={pk}>
                            {pk}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-3">
                      <input
                        list={listId}
                        value={route.model}
                        onChange={(e) => updateRoleRoute(key, { model: e.target.value })}
                        className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
                        placeholder="模型名"
                      />
                      {preset && (
                        <datalist id={listId}>
                          {preset.suggestedModels.map((m) => (
                            <option key={m} value={m} />
                          ))}
                        </datalist>
                      )}
                    </div>

                    <div className="flex items-center gap-2 md:col-span-3">
                      <label className="inline-flex shrink-0 items-center gap-1 text-xs text-stone-700">
                        <input
                          type="checkbox"
                          checked={route.thinking}
                          onChange={(e) =>
                            updateRoleRoute(key, {
                              thinking: e.target.checked,
                              maxTokens: e.target.checked
                                ? Math.max(
                                    route.maxTokens,
                                    key === "architect" || key === "critic" ? 24576 : 16384,
                                  )
                                : Math.min(route.maxTokens, 8192),
                            })
                          }
                        />
                        思考
                      </label>
                      {!route.thinking && (
                        <input
                          type="number"
                          step="0.05"
                          min={0}
                          max={2}
                          value={route.temperature ?? 0.7}
                          onChange={(e) =>
                            updateRoleRoute(key, { temperature: Number(e.target.value) })
                          }
                          title="Temperature"
                          className="w-16 rounded-lg border border-stone-300 px-2 py-1 text-xs"
                        />
                      )}
                      <input
                        type="number"
                        step="1024"
                        min={1024}
                        max={65536}
                        value={route.maxTokens}
                        onChange={(e) =>
                          updateRoleRoute(key, { maxTokens: Number(e.target.value) })
                        }
                        title="Max Tokens"
                        className="w-20 rounded-lg border border-stone-300 px-2 py-1 text-xs"
                      />
                    </div>
                  </div>
                );
              })}

              {/* Optional Key-Chapter Writer Route (Phase 3) */}
              <div className="pt-3">
                <div className="rounded-xl border border-amber-200/90 bg-amber-50/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-stone-900">
                        ★ Writer（关键章专属 · 可选）
                      </div>
                      <div className="text-[11px] text-stone-500">
                        仅在黄金开篇（1–3 章）、分卷里程碑与卷高潮收官章启用更高文笔/推理档模型；留空则沿用常规 Writer。
                      </div>
                    </div>
                    {writerKeyChapter ? (
                      <button
                        type="button"
                        onClick={() => setWriterKeyChapter(null)}
                        className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                      >
                        停用专属路由
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setWriterKeyChapter({
                            ...models.architect,
                            maxTokens: Math.max(models.architect.maxTokens, models.writer.maxTokens),
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
                      >
                        <Plus className="h-3 w-3" />
                        启用关键章专属模型
                      </button>
                    )}
                  </div>

                  {writerKeyChapter && (
                    <div className="mt-3 grid grid-cols-1 items-center gap-3 md:grid-cols-12">
                      <div className="text-[11px] font-medium text-amber-900 md:col-span-4">
                        已启用 · 配合创作台「关键章执笔路由」生效
                      </div>
                      <div className="md:col-span-2">
                        <select
                          aria-label="关键章专属 Provider"
                          value={writerKeyChapter.provider}
                          onChange={(e) => {
                            const nextProv = e.target.value;
                            const suggested = presetById.get(nextProv)?.suggestedModels[0];
                            setWriterKeyChapter((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    provider: nextProv,
                                    ...(suggested ? { model: suggested } : {}),
                                  }
                                : prev,
                            );
                          }}
                          className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {providerKeys.map((pk) => (
                            <option key={pk} value={pk}>
                              {pk}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-3">
                        <input
                          aria-label="关键章专属模型名"
                          list="models-list-writerKeyChapter"
                          value={writerKeyChapter.model}
                          onChange={(e) =>
                            setWriterKeyChapter((prev) =>
                              prev ? { ...prev, model: e.target.value } : prev,
                            )
                          }
                          className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                          placeholder="模型名"
                        />
                        {presetById.get(writerKeyChapter.provider) && (
                          <datalist id="models-list-writerKeyChapter">
                            {presetById.get(writerKeyChapter.provider)!.suggestedModels.map((m) => (
                              <option key={m} value={m} />
                            ))}
                          </datalist>
                        )}
                      </div>
                      <div className="flex items-center gap-2 md:col-span-3">
                        <label className="inline-flex shrink-0 items-center gap-1 text-xs text-stone-700">
                          <input
                            type="checkbox"
                            checked={writerKeyChapter.thinking}
                            onChange={(e) =>
                              setWriterKeyChapter((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      thinking: e.target.checked,
                                      maxTokens: e.target.checked
                                        ? Math.max(prev.maxTokens, 16384)
                                        : Math.min(prev.maxTokens, 8192),
                                    }
                                  : prev,
                              )
                            }
                          />
                          思考
                        </label>
                        {!writerKeyChapter.thinking && (
                          <input
                            type="number"
                            step="0.05"
                            min={0}
                            max={2}
                            value={writerKeyChapter.temperature ?? 0.85}
                            onChange={(e) =>
                              setWriterKeyChapter((prev) =>
                                prev ? { ...prev, temperature: Number(e.target.value) } : prev,
                              )
                            }
                            title="Temperature"
                            className="w-16 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs"
                          />
                        )}
                        <input
                          type="number"
                          step="1024"
                          min={1024}
                          max={65536}
                          value={writerKeyChapter.maxTokens}
                          onChange={(e) =>
                            setWriterKeyChapter((prev) =>
                              prev ? { ...prev, maxTokens: Number(e.target.value) } : prev,
                            )
                          }
                          title="Max Tokens"
                          className="w-20 rounded-lg border border-stone-300 bg-white px-2 py-1 text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {tab === "config" && (
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="mb-3 text-xs text-stone-500">
            对应文件：<code className="rounded bg-stone-100 px-1.5 py-0.5">novel.config.yaml</code>
            （可随时调整模型路由、`volumeClosingWindow`、`openEnding`、目标字数与额外禁用词，保存时自动执行 Zod 强校验）
          </p>
          <textarea
            rows={26}
            data-sf-static-surface
            value={configYaml}
            onChange={(e) => setConfigYaml(e.target.value)}
            className="w-full rounded-xl border border-stone-200 bg-stone-950 p-4 font-mono text-xs leading-6 text-stone-100 focus:outline-none"
          />
        </div>
      )}

      {tab === "outlines" && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-stone-200 bg-white p-5">
            <h3 className="text-sm font-bold text-stone-900">{picking ? "全书大方向" : "L1 全书总纲与结局锚点"}</h3>
            {picking && (
              <p className="mt-1 text-xs text-stone-600">
                只定远处，每章怎么走写到时再挑。每隔几章会问你一次这里要不要改。
              </p>
            )}
            <dl className="mt-3 space-y-2.5 text-sm">
              <div>
                <dt className="text-xs font-medium text-stone-500">核心卖点</dt>
                <dd className="text-stone-800">{data.bookOutline.premise}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-stone-500">核心主题</dt>
                <dd className="text-stone-800">{data.bookOutline.theme}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-stone-500">主角弧线</dt>
                <dd className="text-stone-800">{data.bookOutline.protagonistArc}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-stone-500">{picking ? "结局" : "结局锚点"}</dt>
                <dd className="rounded-xl bg-amber-50 p-3 text-stone-800 ring-1 ring-amber-200/80">
                  {data.bookOutline.endingAnchor}
                </dd>
              </div>
            </dl>
          </section>

          {data.volumes.map((vol) => (
            <section key={vol.volumeNumber} className="rounded-2xl border border-stone-200 bg-white p-5">
              <div className="border-b border-stone-100 pb-3">
                <h3 className="text-base font-bold text-stone-900">
                  {picking ? "" : "L2 "}第 {vol.volumeNumber} 卷：《{vol.title}》
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-stone-600">{vol.mainConflict}</p>
              </div>
              {picking ? (
                <FarPoints volume={data.bookOutline.volumes.find((v) => v.volumeNumber === vol.volumeNumber)} />
              ) : (
              <div className="mt-4 divide-y divide-stone-100">
                {vol.chapterSketches.map((sk) => (
                  <div key={sk.chapterNumber} className="py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-stone-900">
                        第 {sk.chapterNumber} 章《{sk.workingTitle}》
                      </span>
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-600">
                        {sk.conflictPattern}
                      </span>
                    </div>
                    <p className="mt-1 leading-relaxed text-stone-600">{sk.summary}</p>
                  </div>
                ))}
              </div>
              )}
            </section>
          ))}

          {picking &&
            data.bookOutline.volumes
              .filter((v) => !data.volumes.some((x) => x.volumeNumber === v.volumeNumber))
              .map((v) => (
                <section key={v.volumeNumber} className="rounded-2xl border border-stone-200 bg-white p-5">
                  <h3 className="text-base font-bold text-stone-900">
                    第 {v.volumeNumber} 卷：《{v.title}》
                  </h3>
                  <FarPoints volume={v} />
                </section>
              ))}
        </div>
      )}
      <ModelSettingsModal
        open={settingsModalOpen}
        initialProviderId={settingsProviderId}
        onClose={() => setSettingsModalOpen(false)}
        onChanged={() => {
          loadAll();
          onSaved();
        }}
      />
    </div>
  );
}
