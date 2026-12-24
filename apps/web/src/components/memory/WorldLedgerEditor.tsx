import { AlertTriangle, Coins, Compass, MapPin, Plus, Save, Trash2 } from "lucide-react";
import type {
  NumericResourceEntryItem,
  ReaderPromiseCategory,
  ReaderPromiseItemData,
  SagaSummaryItem,
  WorldLedgerData,
} from "../../types";

const PROMISE_CATEGORY_OPTIONS: Array<{ value: ReaderPromiseCategory; label: string }> = [
  { value: "mystery", label: "悬念揭晓" },
  { value: "growth", label: "能力/格局跃迁" },
  { value: "confrontation", label: "正面交锋/摊牌" },
  { value: "relationship", label: "人物关系变局" },
  { value: "milestone", label: "阶段目标/新舞台" },
];

interface WorldLedgerEditorProps {
  ledgerDraft: WorldLedgerData;
  sagaSummaries: SagaSummaryItem[];
  currentChapter?: number;
  savingLedger: boolean;
  ledgerMsg: string | null;
  onChangeLedger: (next: WorldLedgerData) => void;
  onSaveLedger: () => void;
}

export function WorldLedgerEditor({
  ledgerDraft,
  sagaSummaries,
  currentChapter = 1,
  savingLedger,
  ledgerMsg,
  onChangeLedger,
  onSaveLedger,
}: WorldLedgerEditorProps) {
  const resources = ledgerDraft.resources ?? [];
  const readerPromises = ledgerDraft.readerPromises ?? [];
  const activePromises = readerPromises.filter((p) => p.status === "active");
  const fulfilledPromises = readerPromises.filter((p) => p.status === "fulfilled");
  const overduePromises = activePromises.filter(
    (p) =>
      currentChapter >= p.createdChapter + p.targetWithinChapters &&
      currentChapter - p.lastAdvancedChapter >= 2,
  );

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-stone-900">
              活世界与势力格局（逐章与随卷演进 · 支持势力 / 地域 / 数值资源槽）
            </h3>
            <p className="text-[11px] text-stone-500">
              每章提交与卷末总结时由 Archivist 自动增量提炼更新，作家也可随时在此手动增删改，即刻注入后续规划与写作上下文。
            </p>
          </div>
          <button
            type="button"
            disabled={savingLedger}
            onClick={onSaveLedger}
            className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {savingLedger ? "保存中…" : "保存世界态势"}
          </button>
        </div>

        {ledgerMsg && (
          <div className="rounded-xl bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 ring-1 ring-emerald-200">
            {ledgerMsg}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-stone-600">
              当前主舞台 / 地图阶段
            </label>
            <input
              value={ledgerDraft.currentStage}
              onChange={(e) =>
                onChangeLedger({ ...ledgerDraft, currentStage: e.target.value })
              }
              placeholder="例如：北境裂谷 → 帝都议会"
              className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-stone-600">
              主角当前阶位 / 实力与地位
            </label>
            <input
              value={ledgerDraft.protagonistTier}
              onChange={(e) =>
                onChangeLedger({ ...ledgerDraft, protagonistTier: e.target.value })
              }
              placeholder="例如：三阶烙印使 · 灰盾边境领主"
              className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-stone-600">
              力量 / 势力阶梯概览
            </label>
            <input
              value={ledgerDraft.powerLadderSummary}
              onChange={(e) =>
                onChangeLedger({ ...ledgerDraft, powerLadderSummary: e.target.value })
              }
              placeholder="例如：微光 → 烙印 → 圣座 → 伪神"
              className="w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
            />
          </div>
        </div>

        {/* Factions */}
        <div className="pt-2">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-800">
              核心势力格局（{ledgerDraft.factions.length}）
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeLedger({
                  ...ledgerDraft,
                  factions: [
                    ...ledgerDraft.factions,
                    {
                      id: `fac_${Date.now().toString(36)}`,
                      name: "新势力",
                      stance: "neutral",
                      territory: "",
                      powerLevel: "",
                      notes: "",
                      lastUpdatedVolume: ledgerDraft.updatedAtVolume || 1,
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-50"
            >
              <Plus className="h-3 w-3" />
              新增势力
            </button>
          </div>
          {ledgerDraft.factions.length === 0 ? (
            <div className="rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
              暂无势力记录（新书初始化或章节抽取时将自动沉淀，也可点击右上角手动新增）。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {ledgerDraft.factions.map((fac, idx) => (
                <div
                  key={fac.id}
                  className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-xs"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      value={fac.name}
                      onChange={(e) => {
                        const next = [...ledgerDraft.factions];
                        next[idx] = { ...fac, name: e.target.value };
                        onChangeLedger({ ...ledgerDraft, factions: next });
                      }}
                      className="min-w-0 flex-1 rounded border border-stone-200 bg-white px-2 py-1 font-semibold"
                    />
                    <select
                      value={fac.stance}
                      onChange={(e) => {
                        const next = [...ledgerDraft.factions];
                        next[idx] = {
                          ...fac,
                          stance: e.target.value as WorldLedgerData["factions"][number]["stance"],
                        };
                        onChangeLedger({ ...ledgerDraft, factions: next });
                      }}
                      className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    >
                      <option value="ally">盟友</option>
                      <option value="hostile">敌对</option>
                      <option value="neutral">中立</option>
                      <option value="fallen">覆灭</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeLedger({
                          ...ledgerDraft,
                          factions: ledgerDraft.factions.filter((_, i) => i !== idx),
                        })
                      }
                      title="删除势力"
                      className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={fac.territory}
                      placeholder="地盘/据点"
                      onChange={(e) => {
                        const next = [...ledgerDraft.factions];
                        next[idx] = { ...fac, territory: e.target.value };
                        onChangeLedger({ ...ledgerDraft, factions: next });
                      }}
                      className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                    <input
                      value={fac.powerLevel}
                      placeholder="实力评级"
                      onChange={(e) => {
                        const next = [...ledgerDraft.factions];
                        next[idx] = { ...fac, powerLevel: e.target.value };
                        onChangeLedger({ ...ledgerDraft, factions: next });
                      }}
                      className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                  </div>
                  <input
                    value={fac.notes}
                    placeholder="当前局势与动向备注"
                    onChange={(e) => {
                      const next = [...ledgerDraft.factions];
                      next[idx] = { ...fac, notes: e.target.value };
                      onChangeLedger({ ...ledgerDraft, factions: next });
                    }}
                    className="w-full rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Regions */}
        <div className="border-t border-stone-100 pt-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800">
              <MapPin className="h-3.5 w-3.5 text-sky-600" />
              关键地域 / 地图版图（{ledgerDraft.regions.length}）
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeLedger({
                  ...ledgerDraft,
                  regions: [
                    ...ledgerDraft.regions,
                    {
                      id: `reg_${Date.now().toString(36)}`,
                      name: "新地域",
                      controller: "",
                      status: "active",
                      notes: "",
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-50"
            >
              <Plus className="h-3 w-3" />
              新增地域
            </button>
          </div>
          {ledgerDraft.regions.length === 0 ? (
            <div className="rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
              暂无地域记录（可登记关键城市、据点、泊位或秘境及其当前控制方）。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {ledgerDraft.regions.map((reg, idx) => (
                <div
                  key={reg.id}
                  className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50/60 p-3 text-xs"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      value={reg.name}
                      placeholder="地域/据点名称"
                      onChange={(e) => {
                        const next = [...ledgerDraft.regions];
                        next[idx] = { ...reg, name: e.target.value };
                        onChangeLedger({ ...ledgerDraft, regions: next });
                      }}
                      className="min-w-0 flex-1 rounded border border-stone-200 bg-white px-2 py-1 font-semibold"
                    />
                    <input
                      value={reg.controller}
                      placeholder="控制方"
                      onChange={(e) => {
                        const next = [...ledgerDraft.regions];
                        next[idx] = { ...reg, controller: e.target.value };
                        onChangeLedger({ ...ledgerDraft, regions: next });
                      }}
                      className="w-28 rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onChangeLedger({
                          ...ledgerDraft,
                          regions: ledgerDraft.regions.filter((_, i) => i !== idx),
                        })
                      }
                      title="删除地域"
                      className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input
                      value={reg.status}
                      placeholder="状态(如 戒严/开放)"
                      onChange={(e) => {
                        const next = [...ledgerDraft.regions];
                        next[idx] = { ...reg, status: e.target.value };
                        onChangeLedger({ ...ledgerDraft, regions: next });
                      }}
                      className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                    <input
                      value={reg.notes}
                      placeholder="地理现状与剧情关联备注"
                      onChange={(e) => {
                        const next = [...ledgerDraft.regions];
                        next[idx] = { ...reg, notes: e.target.value };
                        onChangeLedger({ ...ledgerDraft, regions: next });
                      }}
                      className="col-span-2 rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Numeric Resource Ledger */}
        <div className="border-t border-stone-100 pt-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800">
              <Coins className="h-3.5 w-3.5 text-amber-600" />
              核心数值资源状态（{resources.length} 项 · 0-Token 算术守恒真值）
            </span>
            <button
              type="button"
              onClick={() => {
                const nextEntry: NumericResourceEntryItem = {
                  key: `res_${Date.now().toString(36)}`,
                  label: "新资源",
                  owner: "",
                  unit: "点",
                  current: 0,
                  aliases: [],
                  notes: "",
                  lastUpdatedChapter: 0,
                };
                onChangeLedger({
                  ...ledgerDraft,
                  resources: [...resources, nextEntry],
                });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-50"
            >
              <Plus className="h-3 w-3" />
              新增数值资源
            </button>
          </div>
          {resources.length === 0 ? (
            <div className="rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
              暂无数值资源槽（可追踪主角/势力的资金、灵石、兵力、源质池等量化指标，AI 写正文时会自动校验算术一致）。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {resources.map((res, idx) => (
                <div
                  key={res.key}
                  className="space-y-1.5 rounded-xl border border-amber-200/80 bg-amber-50/30 p-3 text-xs"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      value={res.label}
                      placeholder="资源名(如 源质/银两)"
                      onChange={(e) => {
                        const next = [...resources];
                        next[idx] = { ...res, label: e.target.value };
                        onChangeLedger({ ...ledgerDraft, resources: next });
                      }}
                      className="min-w-0 flex-1 rounded border border-stone-200 bg-white px-2 py-1 font-semibold"
                    />
                    <input
                      value={res.owner ?? ""}
                      placeholder="归属人/势力"
                      onChange={(e) => {
                        const next = [...resources];
                        next[idx] = { ...res, owner: e.target.value || undefined };
                        onChangeLedger({ ...ledgerDraft, resources: next });
                      }}
                      className="w-24 rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                    <input
                      value={res.unit}
                      placeholder="单位"
                      onChange={(e) => {
                        const next = [...resources];
                        next[idx] = { ...res, unit: e.target.value };
                        onChangeLedger({ ...ledgerDraft, resources: next });
                      }}
                      className="w-14 rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onChangeLedger({
                          ...ledgerDraft,
                          resources: resources.filter((_, i) => i !== idx),
                        })
                      }
                      title="删除数值资源"
                      className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="block">
                      <span className="text-[10px] text-stone-500">当前可用</span>
                      <input
                        type="number"
                        value={res.current}
                        onChange={(e) => {
                          const next = [...resources];
                          next[idx] = { ...res, current: Number(e.target.value) || 0 };
                          onChangeLedger({ ...ledgerDraft, resources: next });
                        }}
                        className="mt-0.5 w-full rounded border border-stone-200 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10px] text-stone-500">已占用(可选)</span>
                      <input
                        type="number"
                        value={res.occupied ?? ""}
                        placeholder="—"
                        onChange={(e) => {
                          const next = [...resources];
                          next[idx] = {
                            ...res,
                            occupied: e.target.value === "" ? undefined : Number(e.target.value),
                          };
                          onChangeLedger({ ...ledgerDraft, resources: next });
                        }}
                        className="mt-0.5 w-full rounded border border-stone-200 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[10px] text-stone-500">上限(可选)</span>
                      <input
                        type="number"
                        value={res.max ?? ""}
                        placeholder="—"
                        onChange={(e) => {
                          const next = [...resources];
                          next[idx] = {
                            ...res,
                            max: e.target.value === "" ? undefined : Number(e.target.value),
                          };
                          onChangeLedger({ ...ledgerDraft, resources: next });
                        }}
                        className="mt-0.5 w-full rounded border border-stone-200 bg-white px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                  </div>
                  <input
                    value={res.notes ?? ""}
                    placeholder="备注说明（来源/消耗规则）"
                    onChange={(e) => {
                      const next = [...resources];
                      next[idx] = { ...res, notes: e.target.value || undefined };
                      onChangeLedger({ ...ledgerDraft, resources: next });
                    }}
                    className="w-full rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Dynamic Reader Promises (Phase 4 Anti-Stagnation Tracker) */}
        <div className="border-t border-stone-100 pt-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <Compass className="h-3.5 w-3.5 text-violet-600" />
                读者核心期待清单（活跃 {activePromises.length} · 已兑现 {fulfilledPromises.length}）
              </span>
              {overduePromises.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                  <AlertTriangle className="h-3 w-3" />
                  {overduePromises.length} 项临期/逾期未兑现
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                const nextNum =
                  readerPromises.reduce((m, p) => {
                    const hit = p.id.match(/(\d+)$/);
                    return Math.max(m, hit?.[1] ? Number.parseInt(hit[1], 10) : 0);
                  }, 0) + 1;
                const ch = Math.max(1, currentChapter);
                const nextItem: ReaderPromiseItemData = {
                  id: `rp_${String(nextNum).padStart(3, "0")}`,
                  category: "milestone",
                  promise: "",
                  createdChapter: ch,
                  lastAdvancedChapter: ch,
                  targetWithinChapters: 5,
                  status: "active",
                };
                onChangeLedger({
                  ...ledgerDraft,
                  readerPromises: [...readerPromises, nextItem],
                });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-[11px] text-stone-700 hover:bg-stone-50"
            >
              <Plus className="h-3 w-3" />
              新增读者期待
            </button>
          </div>
          <p className="mb-2.5 text-[11px] text-stone-500">
            追踪读者此刻最挂念的 3–6 个中短期看点，由 Archivist 每章自动维护并联动 Outliner 与周期校准防原地打转；作家可随时增删改或手动标记兑现。
          </p>
          {readerPromises.length === 0 ? (
            <div className="rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
              暂无读者期待记录（连载推进时将自动沉淀，也可点击右上角手动登记核心看点）。
            </div>
          ) : (
            <div className="space-y-2">
              {readerPromises.map((rp, idx) => {
                const isOverdue =
                  rp.status === "active" &&
                  currentChapter >= rp.createdChapter + rp.targetWithinChapters &&
                  currentChapter - rp.lastAdvancedChapter >= 2;
                return (
                  <div
                    key={rp.id}
                    className={`space-y-2 rounded-xl border p-3 text-xs ${
                      rp.status === "fulfilled"
                        ? "border-emerald-200 bg-emerald-50/35"
                        : rp.status === "retired"
                          ? "border-stone-200 bg-stone-50/70 opacity-75"
                          : isOverdue
                            ? "border-rose-300 bg-rose-50/40"
                            : "border-violet-200/80 bg-violet-50/25"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[10px] text-white">
                        {rp.id}
                      </span>
                      <select
                        aria-label={`${rp.id} 分类`}
                        value={rp.category}
                        onChange={(e) => {
                          const next = [...readerPromises];
                          next[idx] = {
                            ...rp,
                            category: e.target.value as ReaderPromiseCategory,
                          };
                          onChangeLedger({ ...ledgerDraft, readerPromises: next });
                        }}
                        className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                      >
                        {PROMISE_CATEGORY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`${rp.id} 状态`}
                        value={rp.status}
                        onChange={(e) => {
                          const nextStatus = e.target.value as ReaderPromiseItemData["status"];
                          const next = [...readerPromises];
                          next[idx] = {
                            ...rp,
                            status: nextStatus,
                            ...(nextStatus === "fulfilled"
                              ? { fulfilledChapter: rp.fulfilledChapter ?? Math.max(1, currentChapter) }
                              : {}),
                          };
                          onChangeLedger({ ...ledgerDraft, readerPromises: next });
                        }}
                        className="rounded border border-stone-200 bg-white px-2 py-1 text-[11px]"
                      >
                        <option value="active">活跃跟进</option>
                        <option value="fulfilled">已兑现</option>
                        <option value="retired">已归档</option>
                      </select>
                      <label className="inline-flex items-center gap-1 text-[11px] text-stone-500">
                        <span>窗口</span>
                        <input
                          type="number"
                          min={2}
                          max={20}
                          value={rp.targetWithinChapters}
                          onChange={(e) => {
                            const next = [...readerPromises];
                            next[idx] = {
                              ...rp,
                              targetWithinChapters: Math.max(2, Math.min(20, Number(e.target.value) || 5)),
                            };
                            onChangeLedger({ ...ledgerDraft, readerPromises: next });
                          }}
                          className="w-12 rounded border border-stone-200 bg-white px-1.5 py-0.5 text-center font-mono text-[11px]"
                        />
                        <span>章</span>
                      </label>
                      <span className="text-[11px] text-stone-400">
                        Ch.{rp.createdChapter} 埋下 · 上次推进 Ch.{rp.lastAdvancedChapter}
                      </span>
                      {isOverdue && (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                          逾期催收
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onChangeLedger({
                            ...ledgerDraft,
                            readerPromises: readerPromises.filter((_, i) => i !== idx),
                          })
                        }
                        title="删除期待"
                        className="ml-auto rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      value={rp.promise}
                      placeholder="用一句大白话写清读者此刻最想看到发生的事..."
                      onChange={(e) => {
                        const next = [...readerPromises];
                        next[idx] = { ...rp, promise: e.target.value };
                        onChangeLedger({ ...ledgerDraft, readerPromises: next });
                      }}
                      className="w-full rounded border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800"
                    />
                    <input
                      value={rp.fulfillmentNote ?? ""}
                      placeholder="最近推进或兑现备注（可选）"
                      onChange={(e) => {
                        const next = [...readerPromises];
                        next[idx] = { ...rp, fulfillmentNote: e.target.value || undefined };
                        onChangeLedger({ ...ledgerDraft, readerPromises: next });
                      }}
                      className="w-full rounded border border-stone-200 bg-white px-2.5 py-1 text-[11px] text-stone-600"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-stone-200 bg-white p-5">
        <h3 className="text-sm font-bold text-stone-900">
          历史大篇章压缩大事纪（{sagaSummaries.length} 篇）
        </h3>
        <p className="mt-0.5 text-[11px] text-stone-500">
          超长篇每完结一个大篇章（默认每 4 卷），引擎会自动将其压缩归档为高密度大事纪，防止长程上下文无限膨胀。
        </p>
        {sagaSummaries.length === 0 ? (
          <div className="mt-3 rounded-xl bg-stone-50 p-4 text-center text-xs text-stone-400">
            当前尚未达到首次大篇章压缩节点（完结第 4 卷后自动归档第 1 篇）。
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            {sagaSummaries.map((s) => (
              <div
                key={s.sagaNumber}
                className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-stone-900">
                    第 {s.sagaNumber} 篇《{s.title}》
                  </span>
                  <span className="text-[11px] text-stone-500">
                    第 {s.volumeRange[0]}–{s.volumeRange[1]} 卷 · 第 {s.chapterRange[0]}–
                    {s.chapterRange[1]} 章
                  </span>
                </div>
                <p className="mt-1.5 leading-relaxed text-stone-700">{s.summary}</p>
                {s.permanentWorldChanges.length > 0 && (
                  <div className="mt-2 text-[11px] text-amber-950">
                    <strong>永久格局变化：</strong>
                    {s.permanentWorldChanges.join("；")}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
