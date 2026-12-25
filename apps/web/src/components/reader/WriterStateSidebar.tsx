import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Coins,
  ExternalLink,
  GitBranch,
  Globe2,
  Package,
  RefreshCw,
  Search,
  Sparkles,
  Users,
} from "lucide-react";
import { api } from "../../api";
import type { MemoryPayload } from "../../types";
import type { ReaderPalette } from "./readerTheme";

interface WriterStateSidebarProps {
  slug: string;
  palette: ReaderPalette;
  refreshNonce?: number;
  onOpenFullBriefing?: () => void;
  onInsertReference?: (snippet: string) => void;
}

type RefTab = "world" | "chars" | "facts" | "prev";

const STANCE_LABELS: Record<string, string> = {
  ally: "盟友",
  hostile: "敌对",
  neutral: "中立",
  fallen: "覆灭",
};

export function WriterStateSidebar({
  slug,
  palette,
  refreshNonce = 0,
  onOpenFullBriefing,
  onInsertReference,
}: WriterStateSidebarProps) {
  const [memory, setMemory] = useState<MemoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<RefTab>("world");
  const [query, setQuery] = useState("");

  const load = () => {
    setLoading(true);
    api
      .getMemory(slug)
      .then((res) => setMemory(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [slug, refreshNonce]);

  const q = query.trim().toLowerCase();

  const factions = useMemo(
    () =>
      (memory?.worldLedger?.factions ?? []).filter(
        (f) =>
          !q ||
          f.name.toLowerCase().includes(q) ||
          f.territory.toLowerCase().includes(q) ||
          f.notes.toLowerCase().includes(q),
      ),
    [memory, q],
  );

  const regions = useMemo(
    () =>
      (memory?.worldLedger?.regions ?? []).filter(
        (r) =>
          !q ||
          r.name.toLowerCase().includes(q) ||
          r.controller.toLowerCase().includes(q) ||
          r.notes.toLowerCase().includes(q),
      ),
    [memory, q],
  );

  const resources = memory?.worldLedger?.resources ?? [];

  const characters = useMemo(
    () =>
      (memory?.characters ?? []).filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          (c.faction ?? "").toLowerCase().includes(q) ||
          c.location.toLowerCase().includes(q) ||
          c.inventory.some((it) => it.toLowerCase().includes(q)),
      ),
    [memory, q],
  );

  const activeFacts = useMemo(
    () =>
      (memory?.canonicalFacts ?? [])
        .filter((f) => f.status === "active")
        .filter((f) => !q || f.fact.toLowerCase().includes(q)),
    [memory, q],
  );

  const openFs = useMemo(
    () =>
      (memory?.foreshadowing ?? [])
        .filter((f) => f.status === "open" || f.status === "hinted")
        .filter((f) => !q || f.summary.toLowerCase().includes(q)),
    [memory, q],
  );

  const recentChapters = useMemo(
    () =>
      (memory?.chapterSummaries ?? [])
        .filter(
          (ch) =>
            !q ||
            ch.title.toLowerCase().includes(q) ||
            ch.summary.toLowerCase().includes(q) ||
            String(ch.chapterNumber).includes(q),
        )
        .slice(-8)
        .reverse(),
    [memory, q],
  );

  return (
    <div
      data-testid="writer-state-sidebar"
      aria-label="实时态势速查栏"
      className="flex h-full min-h-0 w-full flex-col text-xs"
    >
      {/* Compact Search + Actions + Subtabs (hosted inside IdeRightCopilotDock without nested aside) */}
      <div className={`space-y-2 border-b p-2.5 ${palette.border}`}>
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 opacity-45"
              aria-hidden="true"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="速查势力、人物、物品、硬事实…"
              className={`w-full rounded-lg border py-1.5 pr-2.5 pl-8 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
            />
          </div>
          {onOpenFullBriefing && (
            <button
              type="button"
              onClick={onOpenFullBriefing}
              title="打开完整作家态势总览"
              className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition hover:bg-amber-500/10 ${palette.border} ${palette.accentText}`}
            >
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
              <span>总览</span>
            </button>
          )}
          <button
            type="button"
            onClick={load}
            aria-label="刷新当前档案"
            title="刷新当前档案"
            className={`shrink-0 rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border} ${palette.muted}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {[
            { id: "world" as const, label: "势力/资源", icon: Globe2 },
            { id: "chars" as const, label: "人物/物品", icon: Users },
            { id: "facts" as const, label: "事实/伏笔", icon: GitBranch },
            { id: "prev" as const, label: "前情脉络", icon: BookOpen },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[11px] font-medium transition ${
                  tab === item.id
                    ? palette.accentPillActive
                    : `${palette.muted} hover:bg-stone-500/10`
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Reference Body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {loading && !memory ? (
          <div className={`py-10 text-center ${palette.muted}`}>正在读取当前态势…</div>
        ) : !memory ? (
          <div className={`py-10 text-center ${palette.muted}`}>暂时无法加载设定档案</div>
        ) : (
          <>
            {/* Timeline strip */}
            <div className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${palette.border} ${palette.bg}`}>
              <strong>时间线：</strong>第 {memory.timeline.currentDay} 天 ·{" "}
              {memory.timeline.timeOfDay}（{memory.timeline.seasonOrDate}）
              {memory.worldLedger?.currentStage && (
                <div className="mt-0.5 truncate opacity-80">
                  <strong>舞台：</strong>
                  {memory.worldLedger.currentStage}
                </div>
              )}
            </div>

            {tab === "world" && (
              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 font-semibold opacity-80">
                    势力格局（{factions.length}）
                  </div>
                  {factions.length === 0 ? (
                    <p className={`text-[11px] ${palette.muted}`}>暂无匹配势力</p>
                  ) : (
                    <div className="space-y-2">
                      {factions.map((fac) => (
                        <div
                          key={fac.id}
                          className={`rounded-lg border p-2.5 ${palette.border} ${palette.bg}`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-bold">{fac.name}</span>
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                              {STANCE_LABELS[fac.stance] ?? fac.stance}
                            </span>
                          </div>
                          {(fac.territory || fac.powerLevel) && (
                            <div className={`mt-0.5 text-[11px] ${palette.muted}`}>
                              {[fac.territory, fac.powerLevel].filter(Boolean).join(" · ")}
                            </div>
                          )}
                          {fac.notes && <p className="mt-1 opacity-85">{fac.notes}</p>}
                          {onInsertReference && (
                            <button
                              type="button"
                              onClick={() =>
                                onInsertReference(
                                  `结合势力「${fac.name}」（${STANCE_LABELS[fac.stance] ?? fac.stance}${fac.notes ? `，${fac.notes}` : ""}）的动向`,
                                )
                              }
                              className={`mt-1.5 inline-flex items-center gap-1 text-[10px] font-medium hover:underline ${palette.accentText}`}
                            >
                              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                              填入续写意图
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {regions.length > 0 && (
                  <div>
                    <div className="mb-1.5 font-semibold opacity-80">地域控制（{regions.length}）</div>
                    <div className="space-y-1.5">
                      {regions.map((reg) => (
                        <div
                          key={reg.id}
                          className={`rounded-lg border p-2 ${palette.border} ${palette.bg}`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{reg.name}</span>
                            {reg.controller && (
                              <span className="text-[10px] text-sky-700 dark:text-sky-300">{reg.controller}</span>
                            )}
                          </div>
                          {reg.notes && <p className={`mt-0.5 text-[11px] ${palette.muted}`}>{reg.notes}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {resources.length > 0 && (
                  <div>
                    <div className="mb-1.5 flex items-center gap-1 font-semibold opacity-80">
                      <Coins className="h-3.5 w-3.5 text-amber-600" />
                      数值资源（{resources.length}）
                    </div>
                    <div className="space-y-1.5">
                      {resources.map((res) => (
                        <div
                          key={res.key}
                          className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 ${palette.border} ${palette.bg}`}
                        >
                          <span>
                            {res.owner ? `${res.owner}·` : ""}
                            {res.label}
                          </span>
                          <span className={`font-mono font-bold tabular-nums ${palette.accentText}`}>
                            {res.current}
                            {typeof res.max === "number" ? `/${res.max}` : ""} {res.unit}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === "chars" && (
              <div className="space-y-2.5">
                {characters.length === 0 ? (
                  <p className={`text-[11px] ${palette.muted}`}>暂无匹配人物</p>
                ) : (
                  characters.map((ch) => (
                    <div
                      key={ch.id}
                      className={`rounded-lg border p-2.5 ${palette.border} ${palette.bg}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-bold">{ch.name}</span>
                        <span className={`text-[10px] ${palette.muted}`}>
                          {ch.status} · {ch.location}
                        </span>
                      </div>
                      {ch.faction && (
                        <div className="mt-0.5 text-[10px] text-sky-700 dark:text-sky-300">势力：{ch.faction}</div>
                      )}
                      <p className="mt-1 opacity-85">目标：{ch.currentGoal}</p>
                      {ch.inventory.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {ch.inventory.slice(-12).map((item) => (
                            <button
                              key={item}
                              type="button"
                              onClick={() =>
                                onInsertReference?.(`让${ch.name}动用其随身物品「${item}」`)
                              }
                              title="点击加入续写意图"
                              className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
                            >
                              <Package className="h-2.5 w-2.5" aria-hidden="true" />
                              {item}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === "facts" && (
              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 font-semibold opacity-80">
                    生效硬事实（{activeFacts.length}）
                  </div>
                  {activeFacts.length === 0 ? (
                    <p className={`text-[11px] ${palette.muted}`}>暂无硬事实</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {activeFacts.slice(0, 20).map((f) => (
                        <li
                          key={f.id}
                          className={`rounded-lg border p-2 ${palette.border} ${palette.bg}`}
                        >
                          <div className={`text-[10px] ${palette.muted}`}>
                            {f.id} · 第{f.sourceChapter}章{f.pinned ? " · 永驻" : ""}
                          </div>
                          <div className="mt-0.5">{f.fact}</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="mb-1.5 font-semibold opacity-80">
                    未回收伏笔（{openFs.length}）
                  </div>
                  {openFs.length === 0 ? (
                    <p className={`text-[11px] ${palette.muted}`}>暂无未回收伏笔</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {openFs.slice(0, 15).map((fs) => (
                        <li
                          key={fs.id}
                          className={`rounded-lg border border-amber-300/60 bg-amber-500/5 p-2`}
                        >
                          <div className="flex items-center justify-between text-[10px] text-amber-800 dark:text-amber-300">
                            <span>{fs.id}</span>
                            <span>第{fs.plantedChapter}章 · {fs.status}</span>
                          </div>
                          <div className="mt-0.5">{fs.summary}</div>
                          {onInsertReference && (
                            <button
                              type="button"
                              onClick={() => onInsertReference(`推进或回收伏笔「${fs.summary}」`)}
                              className={`mt-1 text-[10px] font-medium hover:underline ${palette.accentText}`}
                            >
                              + 填入续写意图
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {tab === "prev" && (
              <div className="space-y-2">
                {recentChapters.length === 0 ? (
                  <p className={`text-[11px] ${palette.muted}`}>尚无前情章节摘要</p>
                ) : (
                  recentChapters.map((ch) => (
                    <div
                      key={ch.chapterNumber}
                      className={`rounded-lg border p-2.5 ${palette.border} ${palette.bg}`}
                    >
                      <div className="font-semibold">
                        第 {ch.chapterNumber} 章《{ch.title}》
                      </div>
                      <p className={`mt-1 leading-relaxed ${palette.muted}`}>{ch.summary}</p>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
