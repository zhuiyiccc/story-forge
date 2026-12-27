import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../../api";
import type {
  DefaultModelProfile,
  NarrativeMode,
  ProviderPreset,
  SerialMode,
  StoryProposalItem,
} from "../../types";
import { ModalShell } from "../ui/ModalShell";

const GENRE_PRESETS = [
  "男频升级爽文",
  "幕后造神流",
  "高燃仙侠",
  "西幻群像",
  "都市悬疑",
  "古风权谋",
  "近未来科幻",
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
  high_payoff: "网文爽文 · 强爽点快节奏",
  engaging_plot: "精品剧情 · 强剧情高追读",
  literary_suspense: "悬疑质感 · 克制悬疑质感",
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
    id: "high_payoff",
    label: "网文爽文 · 强爽点快节奏",
    desc: "起点/番茄爽文风：强主控代入、冲突与目标直给、极简环境、对手干脆退场与明确突破进展",
  },
  {
    id: "engaging_plot",
    label: "精品剧情 · 强剧情高追读（推荐）",
    desc: "均衡高追读风：因果清晰不谜语、兼顾故事厚度与阶段破局爽感、环境服务动作不堆砌",
  },
  {
    id: "literary_suspense",
    label: "悬疑质感 · 克制悬疑质感",
    desc: "冷峻留白风：保留空间光影与器物感官锚点、潜台词机锋与草蛇灰线阶梯式揭秘",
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

export interface CreateNovelWizardModalProps {
  open: boolean;
  providerRefreshKey: number;
  onClose: () => void;
  onOpenModelSettings: () => void;
  onCreated: (slug: string) => void;
}

export function CreateNovelWizardModal({
  open,
  providerRefreshKey,
  onClose,
  onOpenModelSettings,
  onCreated,
}: CreateNovelWizardModalProps) {
  const [globalProviders, setGlobalProviders] = useState<ProviderPreset[]>([]);
  const [modelProfile, setModelProfile] = useState<DefaultModelProfile>({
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
  const [draftWorkflow, setDraftWorkflow] = useState<"classic" | "pick">("classic");
  const [narrativeMode, setNarrativeMode] = useState<NarrativeMode>("engaging_plot");
  const [step1PreferredMode, setStep1PreferredMode] = useState<NarrativeMode | "auto">("auto");
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(5);
  const [proposals, setProposals] = useState<StoryProposalItem[]>([]);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [editedProposal, setEditedProposal] = useState<StoryProposalItem | null>(null);
  const [refinementHint, setRefinementHint] = useState("");
  const [generatingProposals, setGeneratingProposals] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCreateStep(1);
    setTitle("");
    setSlug(`story-${Date.now().toString(36).slice(-5)}`);
    setPremise("");
    setProposals([]);
    setSelectedProposalId(null);
    setEditedProposal(null);
    setRefinementHint("");
    setStep1PreferredMode("auto");
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await api.getGlobalProviders();
        if (!cancelled) {
          setGlobalProviders(res.providers);
          setModelProfile(res.defaults);
        }
      } catch {
        // ignore if offline
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, providerRefreshKey]);

  if (!open) return null;

  const closeCreateModal = () => {
    if (generatingProposals || submitting) return;
    setError(null);
    onClose();
  };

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
    setNarrativeMode(
      step1PreferredMode !== "auto" ? step1PreferredMode : p.recommendedNarrativeMode,
    );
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
        preferredNarrativeMode:
          step1PreferredMode !== "auto" ? step1PreferredMode : undefined,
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
        draftWorkflow,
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
        writerProvider: modelProfile.writerProvider,
        writerModel: modelProfile.writerModel,
        writerThinking: modelProfile.writerThinking,
        proProvider: modelProfile.proProvider,
        proModel: modelProfile.proModel,
        proThinking: modelProfile.proThinking,
        maxBudgetUsd,
      });
      onClose();
      onCreated(finalSlug);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      open={open}
      label="新建小说向导"
      onClose={closeCreateModal}
      closeOnBackdrop={!generatingProposals && !submitting}
      closeOnEscape={!generatingProposals && !submitting}
      panelClassName={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl bg-white text-stone-900 shadow-2xl transition-all ${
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
                        ? "bg-amber-700 text-white"
                        : isDone
                          ? "bg-emerald-700 text-white"
                          : "bg-stone-200 text-stone-600"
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
                  placeholder="例如：东方玄幻大世界，主角穿越到异界边陲，意外获得死后回溯的能力，在步步危机与古老遗迹中挣扎求生，一心寻找回家的路……"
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
                        <div className="text-xs font-semibold text-stone-900">{preset.label}</div>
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
                  4. 目标创作与审校模式（全链路切换：大纲构思 + 文风手册 + Linter + 审稿人格）
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => setStep1PreferredMode("auto")}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      step1PreferredMode === "auto"
                        ? "border-amber-500 bg-amber-50/80 ring-1 ring-amber-400"
                        : "border-stone-200 bg-white hover:border-stone-300"
                    }`}
                  >
                    <div className="text-xs font-semibold text-stone-900">多风味自动推荐</div>
                    <div className="mt-0.5 text-[10px] leading-snug text-stone-500">
                      由 AI 给出不同模式的 3 套方案供对比
                    </div>
                  </button>
                  {NARRATIVE_MODE_OPTIONS.map((opt) => {
                    const active = step1PreferredMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setStep1PreferredMode(opt.id);
                          setNarrativeMode(opt.id);
                        }}
                        className={`rounded-xl border px-3 py-2 text-left transition ${
                          active
                            ? "border-amber-500 bg-amber-50/80 ring-1 ring-amber-400"
                            : "border-stone-200 bg-white hover:border-stone-300"
                        }`}
                      >
                        <div className="text-xs font-semibold text-stone-900">{opt.label}</div>
                        <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-stone-500">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-stone-800">
                  5. 一句话补充偏好（选填）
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
                  onClick={onOpenModelSettings}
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

                <label className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-stone-600">写法：</span>
                  <select
                    aria-label="写法"
                    value={draftWorkflow}
                    onChange={(e) => setDraftWorkflow(e.target.value as "classic" | "pick")}
                    className="rounded-lg border border-stone-300 bg-white px-2 py-1"
                  >
                    <option value="classic">先排好大纲，自动写</option>
                    <option value="pick">边写边选：挑走向，再挑稿</option>
                  </select>
                </label>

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
                    onClick={onOpenModelSettings}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:text-amber-900"
                  >
                    <KeyRound className="h-3 w-3" />
                    管理 API Key / 自定义厂商
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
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
                        className="w-24 shrink-0 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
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
                            {p.id}（{p.envDetected ? "已就绪" : "未配Key"}）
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
                    <label className="block text-[11px] font-medium text-amber-800">
                      正文执笔档（Writer · AI 续写）
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={modelProfile.writerProvider}
                        onChange={(e) => {
                          const pid = e.target.value;
                          const p = globalProviders.find((x) => x.id === pid);
                          const suggested = p?.suggestedModels[0] ?? modelProfile.writerModel;
                          setModelProfile((prev) => ({
                            ...prev,
                            writerProvider: pid,
                            writerModel: suggested,
                            writerThinking: /reasoner|r1|o3|o1|thinking/i.test(suggested),
                          }));
                        }}
                        className="w-24 shrink-0 rounded-lg border border-amber-300 bg-white px-2 py-1.5 text-xs"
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
                            {p.id}（{p.envDetected ? "已就绪" : "未配Key"}）
                          </option>
                        ))}
                      </select>
                      <input
                        list="create-writer-models"
                        value={modelProfile.writerModel}
                        onChange={(e) => {
                          const val = e.target.value;
                          setModelProfile((prev) => ({
                            ...prev,
                            writerModel: val,
                            writerThinking: /reasoner|r1|o3|o1|thinking/i.test(val),
                          }));
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-2 py-1.5 font-mono text-xs"
                        placeholder="模型名"
                      />
                      <datalist id="create-writer-models">
                        {(
                          globalProviders.find((x) => x.id === modelProfile.writerProvider)
                            ?.suggestedModels ?? []
                        ).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-stone-600">
                      细纲 / 精修 / 归档档（Outliner · Archivist）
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
                        className="w-24 shrink-0 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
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
                            {p.id}（{p.envDetected ? "已就绪" : "未配Key"}）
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
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-amber-800 disabled:opacity-50"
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
    </ModalShell>
  );
}
