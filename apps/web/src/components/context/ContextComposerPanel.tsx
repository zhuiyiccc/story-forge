import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Layers,
  Loader2,
  Pin,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "../../api";
import type {
  ContextPinConfigData,
  ContextPreviewPayload,
  ContextPreviewSectionData,
  MemoryPayload,
} from "../../types";

interface ContextComposerPanelProps {
  slug: string;
  targetChapter?: number;
  memory?: MemoryPayload | null;
  directorNote?: string;
  compact?: boolean;
}

const DEFAULT_PIN: ContextPinConfigData = {
  pinnedFactionIds: [],
  excludedFactionIds: [],
  pinnedCharacterIds: [],
  excludedCharacterIds: [],
  pinnedFactIds: [],
  excludedFactIds: [],
  pinnedForeshadowingIds: [],
  pinnedHistoryChapters: [],
  includeWorldBible: true,
  includeStyleGuide: true,
  includeWorldLedger: true,
  includeNumericLedger: true,
  includePreviousChapterTail: true,
  recentSummariesCount: 6,
  customBriefingNote: "",
  updatedAt: "",
};

function cycleTriState(
  id: string,
  pinned: string[],
  excluded: string[],
): { pinned: string[]; excluded: string[] } {
  if (pinned.includes(id)) {
    return {
      pinned: pinned.filter((x) => x !== id),
      excluded: [...excluded, id],
    };
  }
  if (excluded.includes(id)) {
    return {
      pinned,
      excluded: excluded.filter((x) => x !== id),
    };
  }
  return {
    pinned: [...pinned, id],
    excluded,
  };
}

function SectionPreviewCard({
  section,
  expanded,
  onToggle,
}: {
  section: ContextPreviewSectionData;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div
      className={`rounded-xl border text-xs transition ${
        section.enabled
          ? "border-stone-200 bg-white"
          : "border-dashed border-stone-200 bg-stone-50/60 opacity-65"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-stone-50/80"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
          )}
          <span className="truncate font-semibold text-stone-900">{section.title}</span>
          <span className="hidden truncate text-[11px] text-stone-500 sm:inline">
            · {section.summary}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!section.enabled && (
            <span className="rounded bg-stone-200 px-1.5 py-0.5 text-[10px] text-stone-600">
              未注入
            </span>
          )}
          <span className="rounded-md bg-stone-100 px-2 py-0.5 font-mono text-[11px] font-medium text-stone-700">
            ~{section.estimatedTokens.toLocaleString()} tok
          </span>
        </div>
      </button>
      {expanded && (
        <div className="border-t border-stone-100 px-3 py-2.5">
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-stone-50 p-2.5 font-sans text-[11px] leading-relaxed text-stone-700">
            {section.content}
          </pre>
        </div>
      )}
    </div>
  );
}

export function ContextComposerPanel({
  slug,
  targetChapter,
  memory: externalMemory,
  directorNote,
  compact = false,
}: ContextComposerPanelProps) {
  const [memory, setMemory] = useState<MemoryPayload | null>(externalMemory ?? null);
  const [pin, setPin] = useState<ContextPinConfigData>(externalMemory?.contextPin ?? DEFAULT_PIN);
  const [preview, setPreview] = useState<ContextPreviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({
    world_ledger: true,
    characters_and_items: true,
    chapter_beats: true,
  });
  const [showRawPrompt, setShowRawPrompt] = useState(false);

  useEffect(() => {
    if (externalMemory) {
      setMemory(externalMemory);
      if (externalMemory.contextPin) {
        setPin(externalMemory.contextPin);
      }
      return;
    }
    api
      .getMemory(slug)
      .then((res) => {
        setMemory(res);
        if (res.contextPin) setPin(res.contextPin);
      })
      .catch(() => {});
  }, [slug, externalMemory]);

  const fetchPreview = useCallback(
    async (pinToUse: ContextPinConfigData) => {
      setLoading(true);
      try {
        const res = await api.previewContext(slug, {
          targetChapter,
          pinConfig: pinToUse,
          directorNote,
        });
        setPreview(res.preview);
      } catch (err) {
        setNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [slug, targetChapter, directorNote],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPreview(pin);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [pin, fetchPreview]);

  const handleSavePin = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.saveContextPin(slug, pin);
      setPin(res.contextPin);
      setNotice("已保存 AI 上下文编排配置，后续规划细纲、撰写正文与审校将严格按此注入。");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleResetPin = async () => {
    setPin(DEFAULT_PIN);
    setNotice("已恢复默认上下文编排（点击「保存上下文配置」生效）。");
  };

  const handleCopyFullContext = async () => {
    if (!preview) return;
    await navigator.clipboard.writeText(preview.combinedPromptPreview);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const factions = memory?.worldLedger?.factions ?? [];
  const characters = memory?.characters ?? [];
  const activeFacts = (memory?.canonicalFacts ?? []).filter((f) => f.status === "active");
  const openForeshadowing = (memory?.foreshadowing ?? []).filter(
    (f) => f.status === "open" || f.status === "hinted",
  );
  const allChapters = memory?.chapterSummaries ?? [];

  return (
    <div className="space-y-4">
      {/* Header + Token Budget Bar */}
      <div className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="h-4 w-4 text-amber-600" />
              <h3 className="text-sm font-bold text-stone-900">
                透明 AI 上下文工作台
                {preview ? `（面向第 ${preview.targetChapter} 章 · 第 ${preview.volumeNumber} 卷）` : ""}
              </h3>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              所见即 AI 所见：清晰拆分「已有内容（现状/势力/人物物品/前情）」与「接下来剧情（大纲/细纲/指令）」，按需置顶或排除，既防 AI 瞎编吃书，又避免浪费 Token。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleResetPin()}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置默认
            </button>
            <button
              type="button"
              disabled={!preview}
              onClick={() => void handleCopyFullContext()}
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "已复制" : "复制完整上下文"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSavePin()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "保存中…" : "保存上下文配置"}
            </button>
          </div>
        </div>

        {notice && (
          <div className="mt-3 rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
            {notice}
          </div>
        )}

        {/* Token Distribution Bar */}
        {preview && (
          <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50/80 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold text-stone-900">
                  总计估算：~{preview.totals.totalTokens.toLocaleString()} tokens
                  <span className="ml-1 font-normal text-stone-500">
                    （{preview.totals.totalChars.toLocaleString()} 字）
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-amber-800">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  已有内容：~{preview.totals.existingTokens.toLocaleString()} tok（
                  {preview.totals.existingRatio}%）
                </span>
                <span className="inline-flex items-center gap-1 text-sky-800">
                  <span className="h-2 w-2 rounded-full bg-sky-500" />
                  接下来剧情：~{preview.totals.upcomingTokens.toLocaleString()} tok（
                  {100 - preview.totals.existingRatio}%）
                </span>
              </div>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-stone-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  重新计算中…
                </span>
              )}
            </div>
            <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-stone-200">
              <div
                className="bg-amber-500 transition-all"
                style={{ width: `${preview.totals.existingRatio}%` }}
              />
              <div
                className="bg-sky-500 transition-all"
                style={{ width: `${100 - preview.totals.existingRatio}%` }}
              />
            </div>
          </div>
        )}

        {/* Controls: Module Toggles & Entity Pinning */}
        <div className="mt-4 space-y-3 rounded-xl border border-stone-200 bg-white p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
              <SlidersHorizontal className="h-3.5 w-3.5 text-amber-600" />
              上下文模块开关与前情窗口
            </span>
            <label className="inline-flex items-center gap-2 text-stone-600">
              近期前情摘要章数：
              <input
                type="range"
                min={0}
                max={20}
                value={pin.recentSummariesCount}
                onChange={(e) =>
                  setPin({ ...pin, recentSummariesCount: Number(e.target.value) })
                }
                className="w-24 accent-amber-600"
              />
              <span className="w-10 font-mono font-bold text-stone-900">
                {pin.recentSummariesCount} 章
              </span>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: "includeWorldLedger", label: "势力格局与地域" },
                { key: "includeNumericLedger", label: "数值资源账本" },
                { key: "includePreviousChapterTail", label: "上章结尾原文" },
                { key: "includeWorldBible", label: "世界观全文" },
                { key: "includeStyleGuide", label: "文风规范与样章" },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 transition ${
                  pin[opt.key]
                    ? "border-amber-300 bg-amber-50 text-amber-950"
                    : "border-stone-200 bg-stone-50 text-stone-500"
                }`}
              >
                <input
                  type="checkbox"
                  checked={pin[opt.key]}
                  onChange={(e) => setPin({ ...pin, [opt.key]: e.target.checked })}
                />
                {opt.label}
              </label>
            ))}
          </div>

          {/* Factions Pin/Exclude */}
          {factions.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-medium text-stone-500">
                势力聚焦（点击切换：自动 → 置顶必看 → 排除省 Token）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {factions.map((fac) => {
                  const isPinned = pin.pinnedFactionIds.includes(fac.id);
                  const isExcluded = pin.excludedFactionIds.includes(fac.id);
                  return (
                    <button
                      key={fac.id}
                      type="button"
                      onClick={() => {
                        const res = cycleTriState(
                          fac.id,
                          pin.pinnedFactionIds,
                          pin.excludedFactionIds,
                        );
                        setPin({
                          ...pin,
                          pinnedFactionIds: res.pinned,
                          excludedFactionIds: res.excluded,
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition ${
                        isPinned
                          ? "bg-amber-100 text-amber-950 ring-amber-400"
                          : isExcluded
                            ? "bg-stone-100 text-stone-400 line-through ring-stone-200"
                            : "bg-white text-stone-700 ring-stone-200 hover:bg-stone-50"
                      }`}
                    >
                      {isPinned && <Pin className="h-2.5 w-2.5" />}
                      {fac.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Characters Pin/Exclude */}
          {characters.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-medium text-stone-500">
                人物与物品聚焦（点击切换：自动 → 置顶必注入 → 排除）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {characters.slice(0, compact ? 16 : 40).map((ch) => {
                  const isPinned = pin.pinnedCharacterIds.includes(ch.id);
                  const isExcluded = pin.excludedCharacterIds.includes(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        const res = cycleTriState(
                          ch.id,
                          pin.pinnedCharacterIds,
                          pin.excludedCharacterIds,
                        );
                        setPin({
                          ...pin,
                          pinnedCharacterIds: res.pinned,
                          excludedCharacterIds: res.excluded,
                        });
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition ${
                        isPinned
                          ? "bg-amber-100 text-amber-950 ring-amber-400"
                          : isExcluded
                            ? "bg-stone-100 text-stone-400 line-through ring-stone-200"
                            : "bg-white text-stone-700 ring-stone-200 hover:bg-stone-50"
                      }`}
                    >
                      {isPinned && <Pin className="h-2.5 w-2.5" />}
                      {ch.name}
                      {ch.inventory.length > 0 && (
                        <span className="text-[10px] opacity-70">({ch.inventory.length}物)</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Pin Historical Chapters */}
          {allChapters.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-medium text-stone-500">
                钉选特定历史章回摘要（防止 AI 遗忘更早章节的已有剧情，点击勾选）：
              </div>
              <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                {allChapters.map((ch) => {
                  const isPinned = pin.pinnedHistoryChapters.includes(ch.chapterNumber);
                  return (
                    <button
                      key={ch.chapterNumber}
                      type="button"
                      onClick={() => {
                        const next = isPinned
                          ? pin.pinnedHistoryChapters.filter((n) => n !== ch.chapterNumber)
                          : [...pin.pinnedHistoryChapters, ch.chapterNumber].sort((a, b) => a - b);
                        setPin({ ...pin, pinnedHistoryChapters: next });
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] ring-1 transition ${
                        isPinned
                          ? "bg-sky-100 font-semibold text-sky-900 ring-sky-400"
                          : "bg-white text-stone-600 ring-stone-200 hover:bg-stone-50"
                      }`}
                    >
                      {isPinned && <Pin className="h-2.5 w-2.5" />}
                      第{ch.chapterNumber}章《{ch.title.slice(0, 10)}》
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Optional Fact & Foreshadowing quick pins when not compact */}
          {!compact && (activeFacts.length > 0 || openForeshadowing.length > 0) && (
            <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2">
              {activeFacts.length > 0 && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-stone-500">
                    硬事实聚焦（点击切换：自动 → 置顶 → 排除）：
                  </div>
                  <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                    {activeFacts.slice(0, 20).map((f) => {
                      const isPinned = pin.pinnedFactIds.includes(f.id);
                      const isExcluded = pin.excludedFactIds.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            const res = cycleTriState(
                              f.id,
                              pin.pinnedFactIds,
                              pin.excludedFactIds,
                            );
                            setPin({
                              ...pin,
                              pinnedFactIds: res.pinned,
                              excludedFactIds: res.excluded,
                            });
                          }}
                          className={`rounded-md px-2 py-0.5 text-[11px] ring-1 ${
                            isPinned
                              ? "bg-amber-100 text-amber-950 ring-amber-400"
                              : isExcluded
                                ? "bg-stone-100 text-stone-400 line-through ring-stone-200"
                                : "bg-white text-stone-700 ring-stone-200"
                          }`}
                        >
                          {f.id}: {f.fact.slice(0, 18)}
                          {f.fact.length > 18 ? "…" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {openForeshadowing.length > 0 && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-stone-500">
                    置顶必带伏笔（点击勾选）：
                  </div>
                  <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                    {openForeshadowing.slice(0, 16).map((fs) => {
                      const isPinned = pin.pinnedForeshadowingIds.includes(fs.id);
                      return (
                        <button
                          key={fs.id}
                          type="button"
                          onClick={() => {
                            const next = isPinned
                              ? pin.pinnedForeshadowingIds.filter((id) => id !== fs.id)
                              : [...pin.pinnedForeshadowingIds, fs.id];
                            setPin({ ...pin, pinnedForeshadowingIds: next });
                          }}
                          className={`rounded-md px-2 py-0.5 text-[11px] ring-1 ${
                            isPinned
                              ? "bg-violet-100 font-semibold text-violet-900 ring-violet-400"
                              : "bg-white text-stone-700 ring-stone-200"
                          }`}
                        >
                          {fs.id}: {fs.summary.slice(0, 18)}
                          {fs.summary.length > 18 ? "…" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Custom Writer Briefing Note */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-stone-500">
              作家临时置顶上下文补充（例如：提醒 AI 某件前文细节、某方暗中动向或严禁吃书点）：
            </label>
            <textarea
              rows={2}
              value={pin.customBriefingNote}
              onChange={(e) => setPin({ ...pin, customBriefingNote: e.target.value })}
              placeholder="例如：注意主角在第1章已经把三号冷库底单备份交给了老周，不要再写成他手头毫无证据..."
              className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2 text-xs focus:border-stone-400 focus:bg-white focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Dual-Column Live Preview: Existing Content vs Upcoming Plot */}
      {preview && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-2 rounded-2xl border border-amber-200/80 bg-amber-50/20 p-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-amber-950">
                已有内容（AI 看到的当前世界与前情）
              </h4>
              <span className="font-mono text-[11px] font-semibold text-amber-800">
                ~{preview.totals.existingTokens.toLocaleString()} tokens
              </span>
            </div>
            <div className="space-y-2">
              {preview.existingSections.map((sec) => (
                <SectionPreviewCard
                  key={sec.id}
                  section={sec}
                  expanded={Boolean(expandedIds[sec.id])}
                  onToggle={() => toggleExpanded(sec.id)}
                />
              ))}
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-sky-200/80 bg-sky-50/20 p-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-sky-950">
                接下来剧情（大纲、细纲与导演指令）
              </h4>
              <span className="font-mono text-[11px] font-semibold text-sky-800">
                ~{preview.totals.upcomingTokens.toLocaleString()} tokens
              </span>
            </div>
            <div className="space-y-2">
              {preview.upcomingSections.map((sec) => (
                <SectionPreviewCard
                  key={sec.id}
                  section={sec}
                  expanded={Boolean(expandedIds[sec.id])}
                  onToggle={() => toggleExpanded(sec.id)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Optional Combined Raw Prompt Inspector */}
      {preview && (
        <div className="rounded-2xl border border-stone-200 bg-white p-3.5">
          <button
            type="button"
            onClick={() => setShowRawPrompt((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700 hover:text-stone-950"
          >
            <Eye className="h-3.5 w-3.5 text-amber-600" />
            {showRawPrompt ? "收起完整合并 Prompt 原文" : "展开查看完整合并 Prompt 原文"}
          </button>
          {showRawPrompt && (
            <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-xl bg-stone-950 p-3.5 font-mono text-[11px] leading-relaxed text-stone-200">
              {preview.combinedPromptPreview}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
