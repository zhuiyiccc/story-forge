import { useEffect, useState } from "react";
import {
  Archive,
  ArrowDownCircle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  CheckCircle2,
  Coins,
  Cpu,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import type { AppUpdaterController } from "../hooks/useAppUpdater";
import { usePwaInstall } from "../hooks/usePwaInstall";
import {
  formatRelativeReadTime,
  loadLastReadSlug,
  loadLocalReadingProgress,
  resolveLatestReadingProgress,
} from "../readingProgress";
import type {
  DefaultModelProfile,
  HealthInfo,
  NarrativeMode,
  NovelListItem,
  ProviderPreset,
  ReadingProgress,
  SerialMode,
  StoryProposalItem,
} from "../types";
import { ImportDraftModal } from "./ImportDraftModal";
import { LibrarySettingsModal } from "./LibrarySettingsModal";
import { MediaStudioModal } from "./MediaStudioModal";
import { ModelSettingsModal } from "./ModelSettingsModal";
import { PwaInstallModal } from "./PwaInstallModal";
import { QrPairingModal } from "./QrPairingModal";
import { UpdateBanner } from "./UpdateBanner";

interface BookshelfViewProps {
  health: HealthInfo | null;
  novels: NovelListItem[];
  loading: boolean;
  updater: AppUpdaterController;
  onRefresh: () => void;
  onSelectNovel: (slug: string, initialTab?: "reader" | "run") => void;
}

const GENRE_PRESETS = [
  "西幻群像",
  "都市悬疑",
  "高燃仙侠",
  "低魔奇幻",
  "近未来科幻",
  "古风权谋",
  "无限流惊悚",
];

const SCALE_PRESETS: Array<{
  id: string;
  label: string;
  sub: string;
  targetTotalChapters: number;
  chaptersPerVolume: number;
  serialMode: SerialMode;
  suggestedBudget: number;
}> = [
  {
    id: "short",
    label: "短中篇 · 30 章",
    sub: "2 卷 × 15 章",
    targetTotalChapters: 30,
    chaptersPerVolume: 15,
    serialMode: "fixed",
    suggestedBudget: 5,
  },
  {
    id: "medium",
    label: "中长篇 · 60 章",
    sub: "4 卷 × 15 章",
    targetTotalChapters: 60,
    chaptersPerVolume: 15,
    serialMode: "fixed",
    suggestedBudget: 8,
  },
  {
    id: "long",
    label: "长篇 · 100 章",
    sub: "5 卷 × 20 章",
    targetTotalChapters: 100,
    chaptersPerVolume: 20,
    serialMode: "fixed",
    suggestedBudget: 12,
  },
  {
    id: "epic",
    label: "超长篇 · 500 章",
    sub: "25 卷 × 20 章 · 滚动篇章",
    targetTotalChapters: 500,
    chaptersPerVolume: 20,
    serialMode: "ongoing",
    suggestedBudget: 25,
  },
  {
    id: "million",
    label: "百万字连载 · 1000 章",
    sub: "40 卷 × 25 章 · 开放长连载",
    targetTotalChapters: 1000,
    chaptersPerVolume: 25,
    serialMode: "ongoing",
    suggestedBudget: 50,
  },
];

const NARRATIVE_MODE_BADGES: Record<NarrativeMode, string> = {
  engaging_plot: "强剧情高追读",
  high_payoff: "强爽点快节奏",
  literary_suspense: "克制悬疑质感",
};

const CREATE_WIZARD_STEPS = [
  { step: 1 as const, label: "描述方向", hint: "给出大致想法即可" },
  { step: 2 as const, label: "挑选与微调大纲", hint: "对比 3 类走向并改写" },
  { step: 3 as const, label: "确认配置并创建", hint: "书名、节奏与模型" },
];

const NARRATIVE_MODE_OPTIONS: Array<{
  id: NarrativeMode;
  label: string;
  desc: string;
}> = [
  {
    id: "engaging_plot",
    label: "强剧情高追读（推荐）",
    desc: "因果清晰直给、冲突紧凑、每 2 章内必有主动破局与情绪兑现，拒绝谜语人",
  },
  {
    id: "high_payoff",
    label: "强爽点快节奏",
    desc: "黄金三章强钩子、高频反制打脸/智斗获利、主角强主动性、极少慢热铺垫",
  },
  {
    id: "literary_suspense",
    label: "克制悬疑质感",
    desc: "保留冷峻氛围与留白层次，但依然严守剧情清晰、正面交锋与章间硬衔接",
  },
];

function slugifySuggestion(input: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length >= 3) return ascii.slice(0, 32);
  return `story-${Date.now().toString(36).slice(-5)}`;
}

export function BookshelfView({
  health,
  novels,
  loading,
  updater,
  onRefresh,
  onSelectNovel,
}: BookshelfViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showLibrarySettings, setShowLibrarySettings] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showPwaInstall, setShowPwaInstall] = useState(false);
  const pwa = usePwaInstall();
  const [showModelSettings, setShowModelSettings] = useState(false);
  const [modelSettingsTab, setModelSettingsTab] = useState<"providers" | "defaults" | "image">("providers");
  const [coverTarget, setCoverTarget] = useState<NovelListItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<NovelListItem | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<NovelListItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [globalProviders, setGlobalProviders] = useState<ProviderPreset[]>([]);
  const [modelProfile, setModelProfile] = useState<DefaultModelProfile>({
    fastProvider: "deepseek",
    fastModel: "deepseek-chat",
    fastThinking: false,
    proProvider: "deepseek",
    proModel: "deepseek-reasoner",
    proThinking: true,
  });

  const [createStep, setCreateStep] = useState<1 | 2 | 3>(1);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [genre, setGenre] = useState("西幻群像");
  const [premise, setPremise] = useState("");
  const [targetTotalChapters, setTargetTotalChapters] = useState(60);
  const [chaptersPerVolume, setChaptersPerVolume] = useState(15);
  const [serialMode, setSerialMode] = useState<SerialMode>("fixed");
  const [volumeClosingWindow, setVolumeClosingWindow] = useState(1);
  const [openEnding, setOpenEnding] = useState(false);
  const [pov, setPov] = useState<"third_limited" | "first_person">("third_limited");
  const [narrativeMode, setNarrativeMode] = useState<NarrativeMode>("engaging_plot");
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(5);
  const [proposals, setProposals] = useState<StoryProposalItem[]>([]);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [editedProposal, setEditedProposal] = useState<StoryProposalItem | null>(null);
  const [refinementHint, setRefinementHint] = useState("");
  const [generatingProposals, setGeneratingProposals] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openCreateModal = () => {
    setCreateStep(1);
    setTitle("");
    setSlug(`story-${Date.now().toString(36).slice(-5)}`);
    setPremise("");
    setProposals([]);
    setSelectedProposalId(null);
    setEditedProposal(null);
    setRefinementHint("");
    setError(null);
    setShowCreate(true);
  };

  const closeCreateModal = () => {
    if (generatingProposals || submitting) return;
    setShowCreate(false);
    setError(null);
  };

  const loadProviderSettings = async () => {
    try {
      const res = await api.getGlobalProviders();
      setGlobalProviders(res.providers);
      setModelProfile(res.defaults);
    } catch {
      // ignore if offline
    }
  };

  useEffect(() => {
    if (showCreate) {
      void loadProviderSettings();
    }
  }, [showCreate]);

  const handleSelectProposal = (p: StoryProposalItem) => {
    setSelectedProposalId(p.id);
    setEditedProposal({
      ...p,
      openingThreeChapters: [...p.openingThreeChapters],
      volumeArcs: [...p.volumeArcs],
      toneKeywords: [...p.toneKeywords],
    });
    setTitle(p.suggestedTitle);
    setGenre(p.suggestedGenre);
    setNarrativeMode(p.recommendedNarrativeMode);
  };

  const handleGenerateProposals = async () => {
    if (premise.trim().length < 4) {
      setError("请先填写至少 4 个字的大致创意方向，再生成多类别大纲方案。");
      return;
    }
    setError(null);
    setGeneratingProposals(true);
    try {
      const res = await api.generateProposals({
        idea: premise.trim(),
        genre: genre.trim() || undefined,
        title: title.trim() || undefined,
        targetTotalChapters,
        chaptersPerVolume,
        count: 3,
        refinementHint: refinementHint.trim() || undefined,
        fastProvider: modelProfile.fastProvider,
        fastModel: modelProfile.fastModel,
        fastThinking: modelProfile.fastThinking,
        proProvider: modelProfile.proProvider,
        proModel: modelProfile.proModel,
        proThinking: modelProfile.proThinking,
      });
      setProposals(res.proposals);
      if (res.proposals[0]) {
        handleSelectProposal(res.proposals[0]);
      }
      setCreateStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingProposals(false);
    }
  };

  const handleProceedToConfirm = () => {
    setError(null);
    if (editedProposal) {
      if (!title.trim()) {
        setTitle(editedProposal.suggestedTitle);
      }
      if (!genre.trim()) {
        setGenre(editedProposal.suggestedGenre);
      }
    }
    if (!slug.trim()) {
      setSlug(slugifySuggestion(title || editedProposal?.suggestedTitle || ""));
    }
    setCreateStep(3);
  };

  const handleSkipProposalsToStep3 = () => {
    setError(null);
    setSelectedProposalId(null);
    setEditedProposal(null);
    if (!slug.trim()) {
      setSlug(`story-${Date.now().toString(36).slice(-5)}`);
    }
    setCreateStep(3);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedTitle = title.trim();
    const trimmedPremise = premise.trim();
    if (!trimmedTitle) {
      setError("请填写书名。");
      return;
    }
    if (!trimmedPremise) {
      setError("请填写核心创意方向。");
      return;
    }
    const finalSlug = (slug.trim() || slugifySuggestion(trimmedTitle)).toLowerCase();
    if (!/^[a-z0-9-]+$/.test(finalSlug)) {
      setError("项目标识（slug）只能包含小写英文字母、数字和连字符 -");
      return;
    }
    setSubmitting(true);
    try {
      const originalProposal = proposals.find((x) => x.id === selectedProposalId);
      await api.createNovel({
        slug: finalSlug,
        title: trimmedTitle,
        genre: genre.trim() || editedProposal?.suggestedGenre || "长篇小说",
        premise: trimmedPremise,
        targetTotalChapters,
        chaptersPerVolume,
        serialMode,
        volumeClosingWindow,
        openEnding,
        pov,
        narrativeMode,
        selectedProposal: editedProposal
          ? (() => {
              const cleanedOpening = editedProposal.openingThreeChapters
                .map((l) => l.trim())
                .filter(Boolean)
                .slice(0, 3);
              const fallbackOpening = originalProposal?.openingThreeChapters ?? [
                "第1章：开局切入核心冲突",
              ];
              const cleanedVolumes = editedProposal.volumeArcs
                .map((l) => l.trim())
                .filter(Boolean)
                .slice(0, 10);
              const fallbackVolumes = originalProposal?.volumeArcs ?? ["第一卷：立身破局"];
              return {
                ...editedProposal,
                suggestedTitle: trimmedTitle || editedProposal.suggestedTitle,
                suggestedGenre: genre.trim() || editedProposal.suggestedGenre,
                recommendedNarrativeMode: narrativeMode,
                hookPitch:
                  editedProposal.hookPitch.trim() ||
                  originalProposal?.hookPitch ||
                  trimmedPremise,
                worldFlavor:
                  editedProposal.worldFlavor.trim() ||
                  originalProposal?.worldFlavor ||
                  trimmedPremise,
                protagonistSetup:
                  editedProposal.protagonistSetup.trim() ||
                  originalProposal?.protagonistSetup ||
                  "主角主动介入核心冲突",
                conflictAndRevealStrategy:
                  editedProposal.conflictAndRevealStrategy.trim() ||
                  originalProposal?.conflictAndRevealStrategy ||
                  "先展开主线冲突，深层规律随剧情侧面揭晓",
                openingThreeChapters:
                  cleanedOpening.length > 0 ? cleanedOpening : fallbackOpening,
                volumeArcs: cleanedVolumes.length > 0 ? cleanedVolumes : fallbackVolumes,
              };
            })()
          : undefined,
        fastProvider: modelProfile.fastProvider,
        fastModel: modelProfile.fastModel,
        fastThinking: modelProfile.fastThinking,
        proProvider: modelProfile.proProvider,
        proModel: modelProfile.proModel,
        proThinking: modelProfile.proThinking,
        maxBudgetUsd,
      });
      setShowCreate(false);
      setCreateStep(1);
      setProposals([]);
      setSelectedProposalId(null);
      setEditedProposal(null);
      setRefinementHint("");
      onRefresh();
      onSelectNovel(finalSlug, "run");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const hasPendingUpdate =
    updater.pwaUpdateAvailable ||
    updater.desktopState?.status === "available" ||
    updater.desktopState?.status === "downloaded" ||
    Boolean(updater.remoteRelease?.hasUpdate);

  const configuredCount = health?.configuredRemoteProviders?.length ?? (health?.hasDeepSeekKey ? 1 : 0);
  const hasAnyRemoteKey = Boolean(health?.hasAnyProviderKey ?? health?.hasDeepSeekKey);

  const openModelSettings = (tab: "providers" | "defaults" | "image" = "providers") => {
    setModelSettingsTab(tab);
    setShowModelSettings(true);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameInput.trim()) return;
    setActionBusy(true);
    try {
      await api.renameNovel(renameTarget.slug, renameInput.trim());
      setRenameTarget(null);
      onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setActionBusy(true);
    try {
      await api.deleteNovel(deleteTarget.slug);
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <UpdateBanner updater={updater} />
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-stone-50/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-900 text-amber-400 shadow-sm">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-stone-900 sm:text-lg">
                Story Forge · 墨工坊
              </h1>
              <p className="text-xs text-stone-500">本地优先 · 跨端中长篇 AI 小说创作台</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => openModelSettings("providers")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                hasAnyRemoteKey
                  ? "border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80"
                  : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              }`}
              title="配置模型厂商、API Key、自定义 OpenAI 兼容接口、默认模型与生图模型"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden md:inline">
                {hasAnyRemoteKey ? `模型与 API（${configuredCount}）` : "配置模型 API Key"}
              </span>
              <span className="md:hidden">模型</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLibrarySettings(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
              title={
                health?.novelsRootDir
                  ? `当前书库目录：${health.novelsRootDir}（点击切换）`
                  : "查看或切换本地小说书库目录"
              }
            >
              <FolderOpen className="h-3.5 w-3.5 text-amber-600" />
              <span className="hidden lg:inline">书库目录</span>
            </button>
            <button
              type="button"
              onClick={() => setShowQr(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
              title="手机 / 平板扫码直连局域网追更 (PWA)"
            >
              <QrCode className="h-3.5 w-3.5 text-stone-600" />
              <span className="hidden lg:inline">手机扫码</span>
            </button>
            {pwa.shouldShowInstallEntry && (
              <button
                type="button"
                onClick={() => {
                  if (pwa.canPromptInstall) {
                    void pwa.promptInstall().then((outcome) => {
                      if (outcome === "unavailable") setShowPwaInstall(true);
                    });
                  } else {
                    setShowPwaInstall(true);
                  }
                }}
                className={`items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                  pwa.canPromptInstall
                    ? "inline-flex border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : pwa.isMobile
                      ? "inline-flex border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                      : "inline-flex md:hidden border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                }`}
                title="安装为独立手机 App（支持全屏追更、语音听书与离线缓存）"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>安装 App</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void updater.checkForUpdates()}
              disabled={updater.checking}
              className="relative inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-60"
              title={`当前版本 v${updater.currentVersion}，点击检查更新`}
            >
              {updater.checking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-500" />
              ) : (
                <ArrowDownCircle
                  className={`h-3.5 w-3.5 ${hasPendingUpdate ? "text-emerald-600" : "text-stone-500"}`}
                />
              )}
              <span className="hidden lg:inline">
                {updater.checking ? "检查中…" : `v${updater.currentVersion}`}
              </span>
              {hasPendingUpdate && (
                <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
              )}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-lg border border-stone-200 bg-white p-2 text-stone-600 hover:bg-stone-100"
              title="刷新书架"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-100"
              title="导入本地小说文件夹（单本 / 多本 novels 目录 / 散章）或单文件草稿续写"
            >
              <FileUp className="h-3.5 w-3.5 text-amber-600" />
              <span className="hidden sm:inline">导入续写</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white shadow-sm hover:bg-stone-800 sm:px-3.5 sm:text-sm"
            >
              <Plus className="h-4 w-4" />
              <span>新建</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {health?.novelsRootDir && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-white px-3.5 py-2 text-xs text-stone-600">
            <div className="flex min-w-0 items-center gap-2">
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span className="shrink-0 text-stone-500">当前书库：</span>
              <code className="truncate font-mono text-[11px] text-stone-700">
                {health.novelsRootDir}
              </code>
            </div>
            <button
              type="button"
              onClick={() => setShowLibrarySettings(true)}
              className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-50 hover:text-amber-900"
            >
              切换目录
            </button>
          </div>
        )}
        {health && !hasAnyRemoteKey && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950">
            <div className="flex items-center gap-2.5">
              <Cpu className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                尚未配置云端模型 API Key。支持 <strong>DeepSeek / OpenAI / Gemini / 通义千问 / Kimi / 智谱 / 豆包 / 硅基流动 / OpenRouter / 本地 Ollama</strong> 及任意 OpenAI 兼容中转站，界面内保存即生效（无需改 .env 或重启）。
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowModelSettings(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
            >
              <KeyRound className="h-3.5 w-3.5" />
              立即配置模型
            </button>
          </div>
        )}
        {novels.length > 0 &&
          (() => {
            const lastSlug = loadLastReadSlug();
            let bestResume: { novel: NovelListItem; progress: ReadingProgress } | null = null;
            for (const n of novels) {
              if (n.completedChapters === 0) continue;
              const p = resolveLatestReadingProgress(n.readingProgress, loadLocalReadingProgress(n.slug));
              if (!p) continue;
              const pTime = Date.parse(p.updatedAt) || 0;
              const bestTime = bestResume ? Date.parse(bestResume.progress.updatedAt) || 0 : -1;
              if (
                !bestResume ||
                pTime > bestTime ||
                (pTime === bestTime && n.slug === lastSlug)
              ) {
                bestResume = { novel: n, progress: p };
              }
            }
            if (!bestResume) return null;
            const { novel: resumeNovel, progress: rp } = bestResume;
            const relTime = formatRelativeReadTime(rp.updatedAt);
            return (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
                <div className="flex min-w-0 items-center gap-2.5 text-xs text-stone-700">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200/80">
                    <Bookmark className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-stone-400">上次阅读</span>
                      <span className="truncate font-bold text-stone-900">《{resumeNovel.title}》</span>
                      {relTime && <span className="text-[11px] text-stone-400">· {relTime}</span>}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-stone-500">
                      第 {rp.chapterNumber} 章{rp.chapterTitle ? ` ${rp.chapterTitle}` : ""} · 已读{" "}
                      <strong className="text-amber-700">{rp.scrollPercent}%</strong>
                      {rp.audioParagraphIndex !== undefined && rp.audioParagraphIndex > 0
                        ? ` · 听书至第 ${rp.audioParagraphIndex + 1} 段`
                        : ""}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectNovel(resumeNovel.slug, "reader")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  继续阅读
                </button>
              </div>
            );
          })()}

        {novels.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
            <Sparkles className="mb-3 h-10 w-10 text-amber-500" />
            <h2 className="text-lg font-semibold text-stone-800">当前书库里还没有小说</h2>
            <p className="mt-1 max-w-lg text-sm text-stone-500">
              你可以新建一本小说，或直接导入本地已有小说文件夹（完整墨工坊项目 / 章节目录），也可以把书库目录直接切换到已有 <code className="rounded bg-stone-100 px-1 text-xs">novels/</code> 文件夹。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
              >
                <Plus className="h-4 w-4" />
                新建小说
              </button>
              <button
                type="button"
                onClick={() => setShowImport(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
              >
                <FileUp className="h-4 w-4 text-amber-600" />
                导入文件夹 / 草稿
              </button>
              <button
                type="button"
                onClick={() => setShowLibrarySettings(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <FolderOpen className="h-4 w-4 text-amber-700" />
                切换本地书库目录
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {novels.map((novel) => {
              const pct = Math.min(
                100,
                Math.round((novel.completedChapters / Math.max(1, novel.targetTotalChapters)) * 100),
              );
              const isRunning = novel.job?.status === "running";
              const isDone = novel.completedChapters >= novel.targetTotalChapters;
              const readProgress =
                novel.completedChapters > 0
                  ? resolveLatestReadingProgress(
                      novel.readingProgress,
                      loadLocalReadingProgress(novel.slug),
                    )
                  : null;

              return (
                <div
                  key={novel.slug}
                  onClick={() => onSelectNovel(novel.slug, "reader")}
                  className="group flex cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs transition hover:-translate-y-0.5 hover:border-stone-300 hover:shadow-md"
                >
                  {/* Cover art header */}
                  <div className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-stone-900 via-stone-800 to-amber-950">
                    {novel.coverUrl ? (
                      <img
                        src={novel.coverUrl}
                        alt={novel.title}
                        className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col justify-between p-4 text-white/90">
                        <div className="flex items-center justify-between">
                          <span className="rounded-md bg-white/15 px-2 py-0.5 text-[11px] font-medium backdrop-blur-xs">
                            {novel.genre}
                          </span>
                          <span className="font-mono text-[10px] text-amber-300/80">{novel.slug}</span>
                        </div>
                        <div className="font-serif text-xl font-bold tracking-wide text-amber-50 drop-shadow-xs">
                          《{novel.title}》
                        </div>
                      </div>
                    )}
                    {novel.coverUrl && (
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCoverTarget(novel);
                      }}
                      className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-medium text-white opacity-90 backdrop-blur-xs transition hover:bg-black/80 sm:opacity-0 sm:group-hover:opacity-100"
                      title="AI 配封面或上传自定义封面"
                    >
                      <ImageIcon className="h-3 w-3 text-amber-300" />
                      {novel.coverUrl ? "换封面" : "配封面"}
                    </button>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex items-center rounded-md bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700">
                          {novel.genre}
                        </span>
                        {isRunning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            创作中
                          </span>
                        ) : isDone ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                            <CheckCircle2 className="h-3 w-3" />
                            已完结
                          </span>
                        ) : (
                          <span className="text-xs text-stone-400">连载中</span>
                        )}
                      </div>

                      <h2 className="mt-2.5 text-lg font-bold tracking-tight text-stone-900 group-hover:text-amber-700">
                        《{novel.title}》
                      </h2>
                      <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-stone-600 sm:text-sm">
                        {novel.premise}
                      </p>
                    </div>

                    <div className="mt-4 border-t border-stone-100 pt-3.5">
                      <div className="flex items-center justify-between text-xs text-stone-600">
                        <span>
                          进度 <strong>{novel.completedChapters}</strong> / {novel.targetTotalChapters} 章
                        </span>
                        <span>{(novel.totalWords / 10000).toFixed(2)} 万字</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isDone ? "bg-emerald-500" : "bg-amber-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      {readProgress && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-900 ring-1 ring-amber-200/70">
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            <Bookmark className="h-3 w-3 shrink-0 text-amber-600" />
                            <span className="truncate">
                              读至第 {readProgress.chapterNumber} 章
                              {readProgress.chapterTitle ? ` · ${readProgress.chapterTitle}` : ""}
                            </span>
                          </span>
                          <span className="shrink-0 font-semibold text-amber-700">
                            {readProgress.scrollPercent}%
                          </span>
                        </div>
                      )}

                      <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
                        <span>未回收伏笔：{novel.openForeshadowing} 条</span>
                        <span className="inline-flex items-center gap-1">
                          <Coins className="h-3.5 w-3.5 text-stone-400" />$
                          {novel.estimatedCostUsd.toFixed(3)}
                        </span>
                      </div>

                      {/* Quick card management actions */}
                      <div
                        className="mt-3 flex items-center justify-end gap-1 border-t border-stone-100 pt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(novel);
                            setRenameInput(novel.title);
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="重命名书名"
                        >
                          <Pencil className="h-3 w-3" />
                          改名
                        </button>
                        <a
                          href={api.backupUrl(novel.slug)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                          title="导出整书完整备份 (.zip)"
                        >
                          <Archive className="h-3 w-3" />
                          备份
                        </a>
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => setDeleteTarget(novel)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-stone-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                          title="删除此项目"
                        >
                          <Trash2 className="h-3 w-3" />
                          删除
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/50 p-4 backdrop-blur-xs">
          <div
            className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl transition-all ${
              createStep === 2 ? "max-w-5xl" : "max-w-2xl"
            }`}
          >
            {/* Wizard Header + Stepper */}
            <div className="shrink-0 border-b border-stone-100 px-6 pb-4 pt-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-stone-900">新建中长篇小说项目</h2>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {createStep === 1 &&
                      "第 1 步：只需说出你想要的大概方向，系统会为你构思 3 个不同类别的大纲方案。"}
                    {createStep === 2 &&
                      "第 2 步：对比 3 种不同风味与切入点的大纲，选定最对胃口的一个，并可直接微调细节。"}
                    {createStep === 3 &&
                      "第 3 步：确认书名、叙事节奏与模型配置，随后由 Architect 按大纲初始化完整创作蓝本。"}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="关闭新建弹窗"
                  disabled={generatingProposals || submitting}
                  onClick={closeCreateModal}
                  className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 disabled:opacity-40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* 3-Step Visual Stepper */}
              <div className="mt-4 grid grid-cols-3 gap-2">
                {CREATE_WIZARD_STEPS.map((s) => {
                  const isActive = createStep === s.step;
                  const isDone =
                    (s.step === 1 && (createStep > 1 || proposals.length > 0)) ||
                    (s.step === 2 && createStep === 3 && editedProposal !== null);
                  const canClick =
                    !generatingProposals &&
                    !submitting &&
                    (s.step === 1 ||
                      (s.step === 2 && proposals.length > 0) ||
                      (s.step === 3 && (createStep === 3 || proposals.length > 0)));
                  return (
                    <button
                      key={s.step}
                      type="button"
                      disabled={!canClick}
                      onClick={() => {
                        if (!canClick) return;
                        setError(null);
                        if (s.step === 3) {
                          handleProceedToConfirm();
                        } else {
                          setCreateStep(s.step);
                        }
                      }}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                        isActive
                          ? "border-amber-500 bg-amber-50/80 shadow-xs"
                          : isDone
                            ? "border-emerald-200 bg-emerald-50/50 hover:border-emerald-300"
                            : "border-stone-200 bg-stone-50/60 text-stone-400"
                      } disabled:cursor-default`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          isActive
                            ? "bg-amber-600 text-white"
                            : isDone
                              ? "bg-emerald-600 text-white"
                              : "bg-stone-200 text-stone-500"
                        }`}
                      >
                        {isDone && !isActive ? <CheckCircle2 className="h-3.5 w-3.5" /> : s.step}
                      </span>
                      <div className="min-w-0">
                        <div
                          className={`truncate text-xs font-semibold ${
                            isActive || isDone ? "text-stone-900" : "text-stone-500"
                          }`}
                        >
                          {s.label}
                        </div>
                        <div className="hidden truncate text-[10px] text-stone-500 sm:block">
                          {s.hint}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Wizard Body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              {error && (
                <div className="mb-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs text-red-700 ring-1 ring-red-200">
                  {error}
                </div>
              )}

              {/* STEP 1: Rough Direction & Idea */}
              {createStep === 1 && (
                <div className="space-y-5">
                  <div>
                    <label
                      htmlFor="wizard-idea-input"
                      className="mb-1.5 block text-xs font-semibold text-stone-800"
                    >
                      1. 你想写一本什么样的小说？（大概方向 / 脑洞灵感）*
                    </label>
                    <textarea
                      id="wizard-idea-input"
                      rows={4}
                      value={premise}
                      onChange={(e) => setPremise(e.target.value)}
                      placeholder="例如：西幻乱世大陆，神明不亲自下场，只把各种超凡能力随机赋予它认为合适的人；世界尽量乱一点，主角从底层切入，神明能力的深层代价在后期从侧面慢慢显现……"
                      className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm leading-relaxed focus:border-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-200"
                    />
                    <p className="mt-1.5 text-[11px] text-stone-500">
                      不需要现在想好书名或完整设定——下一步会自动延展出 3 种风格迥异的大纲方向供你挑选和修改。
                    </p>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-stone-800">
                      2. 大致题材倾向（可随时改写）
                    </label>
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {GENRE_PRESETS.map((g) => (
                        <button
                          type="button"
                          key={g}
                          onClick={() => setGenre(g)}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                            genre === g
                              ? "bg-stone-900 text-white"
                              : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                    <input
                      value={genre}
                      onChange={(e) => setGenre(e.target.value)}
                      placeholder="或输入自定义题材，如：蒸汽朋克侦探 / 末世废土种田 / 历史架空群像"
                      className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-stone-800">
                      3. 预计篇幅规模（支持 500–1000+ 章滚动篇章连载，后续也可随时追加新卷）
                    </label>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                      {SCALE_PRESETS.map((preset) => {
                        const active =
                          targetTotalChapters === preset.targetTotalChapters &&
                          chaptersPerVolume === preset.chaptersPerVolume;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setTargetTotalChapters(preset.targetTotalChapters);
                              setChaptersPerVolume(preset.chaptersPerVolume);
                              setSerialMode(preset.serialMode);
                              setMaxBudgetUsd(preset.suggestedBudget);
                            }}
                            className={`rounded-xl border px-3 py-2 text-left transition ${
                              active
                                ? "border-amber-500 bg-amber-50/80 ring-1 ring-amber-400"
                                : "border-stone-200 bg-white hover:border-stone-300"
                            }`}
                          >
                            <div className="text-xs font-semibold text-stone-900">
                              {preset.label}
                            </div>
                            <div className="mt-0.5 text-[10px] leading-snug text-stone-500">
                              {preset.sub}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-stone-800">
                      4. 一句话补充偏好（选填）
                    </label>
                    <input
                      value={refinementHint}
                      onChange={(e) => setRefinementHint(e.target.value)}
                      placeholder="例如：不要开局就解释完整规则，代价留到中后期侧面揭晓；减少压抑慢热，冲突更干脆"
                      className="w-full rounded-xl border border-stone-300 px-3 py-2 text-xs focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5 text-amber-600" />
                      当前构思模型：
                      <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-stone-800 ring-1 ring-stone-200">
                        {modelProfile.proProvider}/{modelProfile.proModel}
                      </code>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowModelSettings(true)}
                      className="inline-flex items-center gap-1 font-medium text-amber-700 hover:text-amber-900"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      切换模型 / API Key
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2: Pick & Tweak Category Proposals */}
              {createStep === 2 && (
                <div className="space-y-4">
                  {/* Re-roll / Refinement Bar */}
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                    <div className="min-w-[200px] flex-1">
                      <input
                        value={refinementHint}
                        onChange={(e) => setRefinementHint(e.target.value)}
                        placeholder="想要更贴合口味？补充一句要求再点右侧「换一批」（如：再狠一点、加一个复仇线、降低权谋比重）"
                        className="w-full rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={generatingProposals}
                      onClick={() => void handleGenerateProposals()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 shadow-2xs hover:bg-amber-100/70 disabled:opacity-50"
                    >
                      {generatingProposals ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {generatingProposals ? "重新构思中…" : "换一批方案"}
                    </button>
                  </div>

                  {/* 3 Category Proposal Cards */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {proposals.map((p) => {
                      const selected = selectedProposalId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectProposal(p)}
                          className={`flex flex-col rounded-2xl border p-3.5 text-left transition ${
                            selected
                              ? "border-amber-500 bg-amber-50/30 ring-2 ring-amber-400/70 shadow-sm"
                              : "border-stone-200 bg-white hover:border-amber-300 hover:shadow-xs"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                              {p.angleLabel}
                            </span>
                            {selected ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                                <CheckCircle2 className="h-3 w-3" />
                                已选
                              </span>
                            ) : (
                              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] text-stone-600">
                                {NARRATIVE_MODE_BADGES[p.recommendedNarrativeMode]}
                              </span>
                            )}
                          </div>

                          <div className="mt-2 text-base font-bold text-stone-900">
                            《{p.suggestedTitle}》
                          </div>
                          <div className="text-[11px] text-stone-500">
                            {p.suggestedGenre} · 推荐「{NARRATIVE_MODE_BADGES[p.recommendedNarrativeMode]}」
                          </div>

                          <p className="mt-2 text-xs font-medium leading-relaxed text-stone-800">
                            {p.hookPitch}
                          </p>
                          <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-stone-600">
                            {p.worldFlavor}
                          </p>

                          {p.openingThreeChapters.length > 0 && (
                            <div className="mt-2.5 space-y-1 rounded-lg bg-stone-50/90 p-2 text-[11px] text-stone-600">
                              <div className="font-semibold text-stone-700">前三章预览</div>
                              {p.openingThreeChapters.slice(0, 3).map((ch, idx) => (
                                <div key={idx} className="line-clamp-1">
                                  {idx + 1}. {ch.replace(/^第[一二三123]章[：:\s]*/, "")}
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="mt-auto flex flex-wrap gap-1 pt-2.5">
                            {p.toneKeywords.map((kw) => (
                              <span
                                key={kw}
                                className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Inline Tweak Editor for Selected Proposal */}
                  {editedProposal && (
                    <div className="space-y-3 rounded-2xl border border-amber-300 bg-white p-4 shadow-2xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2.5">
                        <div className="text-xs font-bold text-stone-900">
                          微调已选大纲：「{editedProposal.angleLabel}」
                        </div>
                        <span className="text-[11px] text-stone-500">
                          可直接改写任意字段；Architect 将严格按你改定后的方案生成本书专属世界观、文风与卷纲
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="wizard-proposal-title"
                            className="mb-1 block text-[11px] font-medium text-stone-600"
                          >
                            拟定书名
                          </label>
                          <input
                            id="wizard-proposal-title"
                            value={title}
                            onChange={(e) => {
                              setTitle(e.target.value);
                              setEditedProposal({
                                ...editedProposal,
                                suggestedTitle: e.target.value,
                              });
                            }}
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-900 focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            细分题材
                          </label>
                          <input
                            value={genre}
                            onChange={(e) => {
                              setGenre(e.target.value);
                              setEditedProposal({
                                ...editedProposal,
                                suggestedGenre: e.target.value,
                              });
                            }}
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            核心卖点与钩子
                          </label>
                          <textarea
                            rows={2}
                            value={editedProposal.hookPitch}
                            onChange={(e) =>
                              setEditedProposal({ ...editedProposal, hookPitch: e.target.value })
                            }
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            主角切入与主动性
                          </label>
                          <textarea
                            rows={2}
                            value={editedProposal.protagonistSetup}
                            onChange={(e) =>
                              setEditedProposal({
                                ...editedProposal,
                                protagonistSetup: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            世界局势与核心冲突
                          </label>
                          <textarea
                            rows={2}
                            value={editedProposal.worldFlavor}
                            onChange={(e) =>
                              setEditedProposal({ ...editedProposal, worldFlavor: e.target.value })
                            }
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            矛盾推进与深层规则/代价揭示节奏
                          </label>
                          <textarea
                            rows={2}
                            value={editedProposal.conflictAndRevealStrategy}
                            onChange={(e) =>
                              setEditedProposal({
                                ...editedProposal,
                                conflictAndRevealStrategy: e.target.value,
                              })
                            }
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            前三章走向（每行一章，最多 3 行）
                          </label>
                          <textarea
                            rows={3}
                            value={editedProposal.openingThreeChapters.join("\n")}
                            onChange={(e) =>
                              setEditedProposal({
                                ...editedProposal,
                                openingThreeChapters: e.target.value.split("\n"),
                              })
                            }
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-stone-600">
                            分卷大方向（每行一卷，最多 6 行）
                          </label>
                          <textarea
                            rows={3}
                            value={editedProposal.volumeArcs.join("\n")}
                            onChange={(e) =>
                              setEditedProposal({
                                ...editedProposal,
                                volumeArcs: e.target.value.split("\n"),
                              })
                            }
                            className="w-full rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs focus:border-stone-900 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: Confirm Details, Narrative Mode & Models */}
              {createStep === 3 && (
                <form id="create-novel-form" onSubmit={handleCreate} className="space-y-4">
                  {editedProposal ? (
                    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-3 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-emerald-950">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          <span>已锁定大纲方案 · 「{editedProposal.angleLabel}」</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11px] text-emerald-900/90">
                          {editedProposal.hookPitch}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCreateStep(2)}
                          className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-50"
                        >
                          回去微调大纲
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedProposalId(null);
                            setEditedProposal(null);
                          }}
                          className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] text-stone-600 hover:bg-stone-50"
                        >
                          改为自由直建
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-600">
                      <span>当前为自由直建模式（未锁定多类别大纲方案）</span>
                      <button
                        type="button"
                        onClick={() => setCreateStep(1)}
                        className="font-medium text-amber-700 hover:text-amber-900"
                      >
                        ← 返回生成 3 个大纲方案
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">书名 *</label>
                      <input
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="例如：碎冠纪元"
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">
                        目录标识 slug（英文/数字/-）*
                      </label>
                      <input
                        required
                        value={slug}
                        onChange={(e) => setSlug(e.target.value.toLowerCase())}
                        placeholder="shattered-crown"
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono text-sm focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">题材 *</label>
                      <input
                        required
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-stone-700">
                        核心创意种子 *
                      </label>
                      <input
                        required
                        value={premise}
                        onChange={(e) => setPremise(e.target.value)}
                        placeholder="概括本书的核心设定与主线方向"
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Narrative pacing & payoff mode */}
                  <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50/80 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-stone-800">
                        叙事清晰度与爽感节奏模式
                      </span>
                      <span className="text-[11px] text-stone-500">
                        {editedProposal ? "已按所选大纲自动推荐，可自由切换" : "后续创作中也可随时调整"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {NARRATIVE_MODE_OPTIONS.map((opt) => {
                        const active = narrativeMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setNarrativeMode(opt.id)}
                            className={`rounded-lg border p-2.5 text-left transition ${
                              active
                                ? "border-amber-500 bg-amber-50/90 ring-1 ring-amber-400"
                                : "border-stone-200 bg-white hover:border-stone-300"
                            }`}
                          >
                            <div className="text-xs font-semibold text-stone-900">{opt.label}</div>
                            <div className="mt-1 text-[11px] leading-snug text-stone-600">
                              {opt.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">
                        预计总章 (3–2000)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={2000}
                        value={targetTotalChapters}
                        onChange={(e) => setTargetTotalChapters(Number(e.target.value))}
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">
                        每卷章数 (5–100)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={100}
                        value={chaptersPerVolume}
                        onChange={(e) => setChaptersPerVolume(Number(e.target.value))}
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">卷收官窗口</label>
                      <input
                        type="number"
                        min={1}
                        max={3}
                        value={volumeClosingWindow}
                        onChange={(e) => setVolumeClosingWindow(Number(e.target.value))}
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-stone-700">预算上限($)</label>
                      <input
                        type="number"
                        step="0.5"
                        min={0.5}
                        value={maxBudgetUsd}
                        onChange={(e) => setMaxBudgetUsd(Number(e.target.value))}
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-stone-50 px-3.5 py-2.5 text-sm">
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-medium text-stone-600">视角：</span>
                      <label className="inline-flex items-center gap-1 text-xs">
                        <input
                          type="radio"
                          checked={pov === "third_limited"}
                          onChange={() => setPov("third_limited")}
                        />
                        第三人称限知
                      </label>
                      <label className="inline-flex items-center gap-1 text-xs">
                        <input
                          type="radio"
                          checked={pov === "first_person"}
                          onChange={() => setPov("first_person")}
                        />
                        第一人称
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-medium text-stone-600">连载模式：</span>
                      <label className="inline-flex items-center gap-1 text-xs">
                        <input
                          type="radio"
                          checked={serialMode === "fixed"}
                          onChange={() => setSerialMode("fixed")}
                        />
                        固定终卷收官
                      </label>
                      <label className="inline-flex items-center gap-1 text-xs">
                        <input
                          type="radio"
                          checked={serialMode === "ongoing"}
                          onChange={() => setSerialMode("ongoing")}
                        />
                        开放长连载（不提前强制结局，可随时加卷）
                      </label>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-xs text-stone-700">
                      <input
                        type="checkbox"
                        checked={openEnding}
                        onChange={(e) => setOpenEnding(e.target.checked)}
                      />
                      终卷允许开放尾声
                    </label>
                  </div>

                  {/* Model selection for the new novel */}
                  <div className="space-y-2.5 rounded-xl border border-stone-200 bg-stone-50/80 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                        <Cpu className="h-3.5 w-3.5 text-amber-600" />
                        本书模型方案（支持跨厂商混搭）
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowModelSettings(true)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:text-amber-900"
                      >
                        <KeyRound className="h-3 w-3" />
                        管理 API Key / 自定义厂商
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-stone-600">
                          规划 / 审校档（Architect · Critic）
                        </label>
                        <div className="flex gap-1.5">
                          <select
                            value={modelProfile.proProvider}
                            onChange={(e) => {
                              const pid = e.target.value;
                              const p = globalProviders.find((x) => x.id === pid);
                              const suggested =
                                p?.suggestedModels[1] ??
                                p?.suggestedModels[0] ??
                                modelProfile.proModel;
                              setModelProfile((prev) => ({
                                ...prev,
                                proProvider: pid,
                                proModel: suggested,
                                proThinking: /reasoner|r1|o3|o1|thinking/i.test(suggested),
                              }));
                            }}
                            className="w-28 shrink-0 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
                          >
                            {(globalProviders.length > 0
                              ? globalProviders
                              : [
                                  {
                                    id: "deepseek",
                                    label: "DeepSeek",
                                    envDetected: true,
                                    baseURL: "",
                                    apiKeyEnv: "",
                                    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
                                  },
                                ]
                            ).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.id} {p.envDetected ? "✓" : "⚠"}
                              </option>
                            ))}
                          </select>
                          <input
                            list="create-pro-models"
                            value={modelProfile.proModel}
                            onChange={(e) =>
                              setModelProfile((prev) => ({ ...prev, proModel: e.target.value }))
                            }
                            className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 font-mono text-xs"
                            placeholder="模型名"
                          />
                          <datalist id="create-pro-models">
                            {(
                              globalProviders.find((x) => x.id === modelProfile.proProvider)
                                ?.suggestedModels ?? []
                            ).map((m) => (
                              <option key={m} value={m} />
                            ))}
                          </datalist>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-stone-600">
                          主力写作档（Writer · Outliner）
                        </label>
                        <div className="flex gap-1.5">
                          <select
                            value={modelProfile.fastProvider}
                            onChange={(e) => {
                              const pid = e.target.value;
                              const p = globalProviders.find((x) => x.id === pid);
                              const suggested = p?.suggestedModels[0] ?? modelProfile.fastModel;
                              setModelProfile((prev) => ({
                                ...prev,
                                fastProvider: pid,
                                fastModel: suggested,
                                fastThinking: false,
                              }));
                            }}
                            className="w-28 shrink-0 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
                          >
                            {(globalProviders.length > 0
                              ? globalProviders
                              : [
                                  {
                                    id: "deepseek",
                                    label: "DeepSeek",
                                    envDetected: true,
                                    baseURL: "",
                                    apiKeyEnv: "",
                                    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
                                  },
                                ]
                            ).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.id} {p.envDetected ? "✓" : "⚠"}
                              </option>
                            ))}
                          </select>
                          <input
                            list="create-fast-models"
                            value={modelProfile.fastModel}
                            onChange={(e) =>
                              setModelProfile((prev) => ({ ...prev, fastModel: e.target.value }))
                            }
                            className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2 py-1.5 font-mono text-xs"
                            placeholder="模型名"
                          />
                          <datalist id="create-fast-models">
                            {(
                              globalProviders.find((x) => x.id === modelProfile.fastProvider)
                                ?.suggestedModels ?? []
                            ).map((m) => (
                              <option key={m} value={m} />
                            ))}
                          </datalist>
                        </div>
                      </div>
                    </div>
                  </div>
                </form>
              )}
            </div>

            {/* Wizard Sticky Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-stone-100 bg-stone-50/70 px-6 py-3.5">
              {createStep === 1 && (
                <>
                  <button
                    type="button"
                    disabled={generatingProposals}
                    onClick={handleSkipProposalsToStep3}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-stone-600 hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-40"
                  >
                    跳过构思，直接填书名与设定
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <div className="flex items-center gap-2">
                    {proposals.length > 0 && !generatingProposals && (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setCreateStep(2);
                        }}
                        className="rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-medium text-amber-900 hover:bg-amber-50"
                      >
                        查看已有 {proposals.length} 个方案
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={generatingProposals}
                      onClick={() => void handleGenerateProposals()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-amber-700 disabled:opacity-50"
                    >
                      {generatingProposals ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {generatingProposals
                        ? "正在构思 3 类大纲…"
                        : proposals.length > 0
                          ? "重新生成 3 个大纲方案"
                          : "生成 3 个不同类别的大纲方案"}
                    </button>
                  </div>
                </>
              )}

              {createStep === 2 && (
                <>
                  <button
                    type="button"
                    disabled={generatingProposals}
                    onClick={() => {
                      setError(null);
                      setCreateStep(1);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    返回修改方向
                  </button>
                  <button
                    type="button"
                    disabled={generatingProposals || !editedProposal}
                    onClick={handleProceedToConfirm}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-40"
                  >
                    下一步：确认配置与模型
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </>
              )}

              {createStep === 3 && (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setError(null);
                      setCreateStep(proposals.length > 0 ? 2 : 1);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    {proposals.length > 0 ? "返回挑选 / 微调大纲" : "返回修改方向"}
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={closeCreateModal}
                      className="rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm text-stone-600 hover:bg-stone-50 disabled:opacity-40"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      form="create-novel-form"
                      disabled={submitting}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4 text-amber-400" />
                      )}
                      {editedProposal ? "按选定大纲初始化蓝本" : "创建并自动初始化蓝本"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <ModelSettingsModal
        open={showModelSettings}
        initialTab={modelSettingsTab}
        onClose={() => setShowModelSettings(false)}
        onChanged={() => {
          onRefresh();
          void loadProviderSettings();
        }}
      />

      <QrPairingModal open={showQr} onClose={() => setShowQr(false)} />
      <PwaInstallModal open={showPwaInstall} pwa={pwa} onClose={() => setShowPwaInstall(false)} />

      <LibrarySettingsModal
        open={showLibrarySettings}
        onClose={() => setShowLibrarySettings(false)}
        onChanged={onRefresh}
      />

      <ImportDraftModal
        open={showImport}
        onClose={() => setShowImport(false)}
        onImported={(importedSlugs, switchedLibrary) => {
          onRefresh();
          if (!switchedLibrary && importedSlugs.length === 1 && importedSlugs[0]) {
            onSelectNovel(importedSlugs[0], "reader");
          }
        }}
      />

      {coverTarget && (
        <MediaStudioModal
          open
          slug={coverTarget.slug}
          bookTitle={coverTarget.title}
          target="cover"
          existingUrl={coverTarget.coverUrl}
          onClose={() => setCoverTarget(null)}
          onUpdated={onRefresh}
          onOpenImageSettings={() => {
            setCoverTarget(null);
            openModelSettings("image");
          }}
        />
      )}

      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
          >
            <h3 className="text-base font-bold text-stone-900">重命名小说</h3>
            <p className="mt-0.5 text-xs text-stone-500">仅修改书名，目录标识 {renameTarget.slug} 保持不变</p>
            <input
              required
              autoFocus
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="mt-3 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-stone-900 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-lg border border-stone-200 px-3.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="rounded-lg bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
              >
                {actionBusy ? "保存中…" : "确认重命名"}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-base font-bold text-rose-700">删除小说项目？</h3>
            <p className="mt-2 text-xs leading-relaxed text-stone-600">
              即将永久删除 <strong>《{deleteTarget.title}》</strong>（目录 <code className="rounded bg-stone-100 px-1">{deleteTarget.slug}</code>）及其全部章节、快照与审校记录。建议删除前先点击「备份」导出 `.zip`。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-stone-200 px-3.5 py-1.5 text-xs text-stone-600 hover:bg-stone-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleDeleteConfirm()}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {actionBusy ? "删除中…" : "确认永久删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
