import { useEffect, useRef, useState } from "react";
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Loader2,
  Play,
  Square,
  TriangleAlert,
} from "lucide-react";
import { api } from "../api";
import type { JobSnapshot, NovelOverview, StreamBufferedEvent } from "../types";

interface RunConsoleViewProps {
  slug: string;
  overview: NovelOverview;
  job: JobSnapshot | null;
  events: StreamBufferedEvent[];
  onRefreshOverview: () => void;
  onJumpToChapter: (num: number) => void;
}

const STAGES = ["AUDIT", "OUTLINE", "DRAFT", "LINT", "CRITIC", "POLISH", "EXTRACT", "COMMIT"] as const;

function renderEventSummary(ev: Record<string, unknown> & { type: string }): {
  label: string;
  tone: "info" | "success" | "warn" | "error" | "dim";
  chapterLink?: number;
} {
  switch (ev.type) {
    case "job_started":
      return {
        label: `任务启动 (${ev.kind === "init" ? "初始化蓝本" : `连续生成 ${ev.targetChapters ?? 1} 章`})`,
        tone: "info",
      };
    case "job_finished":
      return {
        label: `任务结束 [${ev.status}]${ev.message ? `：${ev.message}` : ""}`,
        tone: ev.status === "failed" ? "error" : ev.status === "stopped" ? "warn" : "success",
      };
    case "init_started":
      return { label: `开始初始化《${ev.title}》（${ev.genre}）...`, tone: "info" };
    case "init_completed":
      return {
        label: `初始化完成：规划 ${ev.volumes} 卷，创建 ${ev.characters} 位初始角色`,
        tone: "success",
      };
    case "chapter_started":
      return {
        label: `━━━ 开始第 ${ev.chapterNumber} 章${ev.resumedFrom ? `（从 ${ev.resumedFrom} 续跑）` : ""} ━━━`,
        tone: "info",
      };
    case "stage_started":
      return {
        label: `第 ${ev.chapterNumber} 章 · [${ev.stage}] 执行中${ev.attempt && Number(ev.attempt) > 1 ? ` (第 ${ev.attempt} 次尝试)` : ""}...`,
        tone: "dim",
      };
    case "stage_completed":
      return {
        label: `第 ${ev.chapterNumber} 章 · [${ev.stage}] 完成${ev.detail ? `：${ev.detail}` : ""}`,
        tone: "success",
      };
    case "lint_completed": {
      const r = ev.report as { verdict: string; score: number; wordCount: number };
      return {
        label: `第 ${ev.chapterNumber} 章 · [LINT/${ev.phase === "draft" ? "初稿" : "精修"}] ${r.verdict} ${r.score}/100（${r.wordCount} 字）`,
        tone: r.verdict === "HARD_FAIL" ? "error" : r.verdict === "CLEAN" ? "success" : "warn",
      };
    }
    case "critic_completed": {
      const rev = ev.review as { pass: boolean; overallScore: number; naturalnessScore: number };
      return {
        label: `第 ${ev.chapterNumber} 章 · [CRITIC] ${rev.pass ? "PASS" : "REWRITE"}（综合 ${rev.overallScore} / 人味 ${rev.naturalnessScore}）`,
        tone: rev.pass ? "success" : "warn",
      };
    }
    case "polish_decision":
      return {
        label: `第 ${ev.chapterNumber} 章 · [POLISH/${ev.decision}] ${ev.beforeWords} → ${ev.afterWords} 字 · ${ev.reason}`,
        tone: ev.decision === "reverted_guard" ? "warn" : "success",
      };
    case "llm_call_completed": {
      const pt = Number(ev.promptTokens ?? 0);
      const ch = Number(ev.cacheHitTokens ?? 0);
      const rate = pt > 0 ? Math.round((ch / pt) * 100) : 0;
      return {
        label: `LLM[${ev.role}/${ev.model}] in=${pt}(cache ${rate}%) out=${ev.completionTokens} · $${Number(ev.estimatedCostUsd ?? 0).toFixed(4)}`,
        tone: "dim",
      };
    }
    case "chapter_committed":
      return {
        label: `✔ 第 ${ev.chapterNumber} 章《${ev.title}》已原子提交（${ev.wordCount} 字，综合 ${ev.finalScore}/100）`,
        tone: "success",
        chapterLink: Number(ev.chapterNumber),
      };
    case "warning":
      return { label: `⚠ ${ev.message}`, tone: "warn" };
    case "budget_exceeded":
      return {
        label: `✖ 预算熔断：已花 $${Number(ev.spentUsd).toFixed(4)} / 上限 $${Number(ev.limitUsd).toFixed(2)}`,
        tone: "error",
      };
    default:
      return { label: JSON.stringify(ev), tone: "dim" };
  }
}

export function RunConsoleView({
  slug,
  overview,
  job,
  events,
  onRefreshOverview,
  onJumpToChapter,
}: RunConsoleViewProps) {
  const [chaptersToRun, setChaptersToRun] = useState(3);
  const [resume, setResume] = useState(true);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(overview.config.limits.maxBudgetUsd);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const isRunning = job?.status === "running";
  const remaining = Math.max(0, overview.config.targetTotalChapters - overview.runState.completedChapters);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  const activeStageEvent = [...events]
    .reverse()
    .find((e) => e.event.type === "stage_started");
  const activeStage = (activeStageEvent?.event.stage as string | undefined) ?? overview.runState.currentStage;

  const usage = overview.runState.usage;
  const cacheHitPct =
    usage.totalPromptTokens > 0
      ? ((usage.totalCacheHitTokens / usage.totalPromptTokens) * 100).toFixed(1)
      : "0.0";

  const handleStart = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await api.startRun(slug, {
        chapters: chaptersToRun,
        resume,
        maxBudgetUsd,
      });
      onRefreshOverview();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      const res = await api.stopRun(slug);
      setNotice(res.message);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      {/* Control Card */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-stone-900">
              <Activity className="h-4 w-4 text-amber-600" />
              全自动创作控制台（后台运行，手机锁屏不断线）
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              当前进度：{overview.runState.completedChapters} / {overview.config.targetTotalChapters} 章 ·
              累计 {(overview.stats.totalWords / 10000).toFixed(2)} 万字 · 缓存命中 {cacheHitPct}% ·
              已用 ${usage.estimatedCostUsd.toFixed(4)}
            </p>
          </div>
          {isRunning && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {job.stopRequested ? "将在本章结束后安全暂停..." : "引擎运行中"}
            </span>
          )}
        </div>

        {notice && (
          <div className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2 text-xs text-amber-800 ring-1 ring-amber-200">
            {notice}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-end gap-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">本次连续生成章数</label>
            <div className="flex items-center gap-1.5">
              {[1, 3, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setChaptersToRun(n)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    chaptersToRun === n
                      ? "bg-stone-900 text-white"
                      : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                  }`}
                >
                  {n} 章
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={100}
                disabled={isRunning}
                value={chaptersToRun}
                onChange={(e) => setChaptersToRun(Math.max(1, Number(e.target.value)))}
                className="w-16 rounded-lg border border-stone-300 px-2 py-1.5 text-center text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-600">预算上限 (USD)</label>
            <input
              type="number"
              step="0.5"
              min={0.5}
              disabled={isRunning}
              value={maxBudgetUsd}
              onChange={(e) => setMaxBudgetUsd(Number(e.target.value))}
              className="w-24 rounded-lg border border-stone-300 px-3 py-1.5 text-xs"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 pb-2 text-xs text-stone-700">
            <input
              type="checkbox"
              disabled={isRunning}
              checked={resume}
              onChange={(e) => setResume(e.target.checked)}
            />
            断点续跑（--resume）
          </label>

          <div className="ml-auto flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                disabled={busy || job?.stopRequested}
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-rose-700 disabled:opacity-50"
              >
                <Square className="h-4 w-4" />
                {job?.stopRequested ? "等待本章结束..." : "本章后安全停止"}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || remaining === 0}
                onClick={handleStart}
                className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-stone-800 disabled:opacity-40"
              >
                <Play className="h-4 w-4" />
                {remaining === 0 ? "全书已完结" : `开始自动生成 (${Math.min(chaptersToRun, remaining)} 章)`}
              </button>
            )}
          </div>
        </div>

        {/* Stage Pipeline Strip */}
        <div className="mt-5 grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          {STAGES.map((st) => {
            const active = isRunning && activeStage === st;
            return (
              <div
                key={st}
                className={`rounded-lg border px-2 py-1.5 text-center text-[11px] font-medium transition ${
                  active
                    ? "border-amber-400 bg-amber-50 text-amber-800 shadow-xs"
                    : "border-stone-200 bg-stone-50 text-stone-500"
                }`}
              >
                {st}
              </div>
            );
          })}
        </div>
      </section>

      {/* Real-time SSE Log Stream */}
      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-stone-950 text-stone-200 shadow-xs">
        <div className="flex items-center justify-between border-b border-stone-800 px-4 py-2.5 text-xs">
          <span className="font-mono font-semibold text-stone-300">实时引擎事件流（SSE）</span>
          <span className="text-stone-500">{events.length} 条记录</span>
        </div>

        <div className="h-[420px] overflow-y-auto p-4 font-mono text-xs leading-6">
          {events.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-stone-500">
              <CheckCircle2 className="mb-2 h-7 w-7 text-stone-600" />
              <p>点击上方「开始自动生成」，每个阶段的细纲、Linter、Critic、精修与缓存命中将实时推送到这里。</p>
            </div>
          ) : (
            <div className="space-y-1">
              {events.map((item) => {
                const { label, tone, chapterLink } = renderEventSummary(item.event);
                const color =
                  tone === "success"
                    ? "text-emerald-400"
                    : tone === "warn"
                      ? "text-amber-300"
                      : tone === "error"
                        ? "text-rose-400"
                        : tone === "info"
                          ? "text-sky-300"
                          : "text-stone-400";
                const time = new Date(item.timestamp).toLocaleTimeString("zh-CN", {
                  hour12: false,
                });
                return (
                  <div key={item.seq} className={`flex items-start gap-2 ${color}`}>
                    <span className="shrink-0 text-stone-600">[{time}]</span>
                    <span className="break-all">
                      {label}
                      {chapterLink && (
                        <button
                          type="button"
                          onClick={() => onJumpToChapter(chapterLink)}
                          className="ml-2 inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-200 hover:bg-emerald-500/30"
                        >
                          <BookOpen className="h-3 w-3" />
                          立即阅读
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              <div ref={feedEndRef} />
            </div>
          )}
        </div>
      </section>

      {/* Historical Warnings */}
      {overview.warnings.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
          <div className="mb-2 flex items-center gap-1.5 font-semibold">
            <TriangleAlert className="h-4 w-4 text-amber-600" />
            历史运行告警日志（{overview.warnings.length} 条）
          </div>
          <ul className="space-y-1 font-mono text-[11px]">
            {overview.warnings.slice(-8).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
