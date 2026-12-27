export const STAGES = [
  "AUDIT",
  "OUTLINE",
  "DRAFT",
  "LINT",
  "CRITIC",
  "POLISH",
  "EXTRACT",
  "COMMIT",
] as const;

export function renderEventSummary(ev: Record<string, unknown> & { type: string }): {
  label: string;
  tone: "info" | "success" | "warn" | "error" | "dim";
  chapterLink?: number;
} {
  switch (ev.type) {
    case "job_started": {
      const kindMap: Record<string, string> = {
        init: "初始化蓝本",
        plan: "规划单章细纲（二段式共创）",
        revise: "导演批注返工修订",
        resync: "记忆档案重同步",
        ingest: "汇总已有正文现状（势力/人物/物品/前情）",
      };
      return {
        label: `任务启动 (${kindMap[String(ev.kind)] ?? `连续生成 ${ev.targetChapters ?? 1} 章`})`,
        tone: "info",
      };
    }
    case "job_finished":
      return {
        label: `任务结束 [${ev.status}]${ev.message ? `：${ev.message}` : ""}`,
        tone: ev.status === "failed" ? "error" : ev.status === "stopped" ? "warn" : "success",
      };
    case "job_stop_requested":
      return {
        label: "⏸ 已收到安全停止指令，等待当前章节原子提交...",
        tone: "warn",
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
      const rev = ev.review as {
        pass: boolean;
        overallScore: number;
        naturalnessScore: number;
        clarityScore?: number;
        engagementScore?: number;
      };
      const extra =
        typeof rev.clarityScore === "number" && typeof rev.engagementScore === "number"
          ? ` / 清晰 ${rev.clarityScore} / 爽感 ${rev.engagementScore}`
          : "";
      return {
        label: `第 ${ev.chapterNumber} 章 · [CRITIC] ${rev.pass ? "PASS" : "REWRITE"}（综合 ${rev.overallScore} / 人味 ${rev.naturalnessScore}${extra}）`,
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
    case "awaiting_pick":
      return {
        label: `⏸ 第 ${ev.chapterNumber} 章${
          ev.kind === "directions"
            ? `想好了 ${ev.count} 个走向，等你挑`
            : ev.kind === "drafts"
              ? `写好了 ${ev.count} 稿，等你挑`
              : ev.kind === "final"
                ? "对完账了，等你定稿"
                : `有 ${ev.count} 处和已写的事实对不上，等你决定`
        }`,
        tone: "warn",
      };
    case "outline_awaiting_approval":
      return {
        label: `⏸ 第 ${ev.chapterNumber} 章《${ev.title}》细纲已生成${ev.reason ? `（${String(ev.reason)}）` : ""}，等待导演审阅/微调后起草正文`,
        tone: "warn",
      };
    case "chapter_revised":
      return {
        label: `✔ 第 ${ev.chapterNumber} 章《${ev.title}》已按导演批注完成${ev.mode === "polish" ? "定点精修" : "重写"}（${ev.wordCount} 字，综合 ${ev.finalScore}/100）`,
        tone: "success",
        chapterLink: Number(ev.chapterNumber),
      };
    case "chapter_resynced":
      return {
        label: `↻ 第 ${ev.chapterNumber} 章记忆档案重同步：${ev.detail}`,
        tone: "info",
      };
    case "saga_extended":
      return {
        label: `✦ 滚动篇章已扩展：新规划第 ${ev.fromVolume}–${ev.toVolume} 卷（目标总章 ${ev.newTotalChapters} 章）`,
        tone: "info",
      };
    case "saga_compressed":
      return {
        label: `✦ 历史篇章压缩归档：第 ${ev.sagaNumber} 篇（第 ${(ev.volumeRange as number[])?.[0] ?? "?"}–${(ev.volumeRange as number[])?.[1] ?? "?"} 卷）`,
        tone: "info",
      };
    case "warning":
      return { label: `[警告] ${ev.message}`, tone: "warn" };
    case "budget_exceeded":
      return {
        label: `✖ 预算熔断：已花 $${Number(ev.spentUsd).toFixed(4)} / 上限 $${Number(ev.limitUsd).toFixed(2)}`,
        tone: "error",
      };
    default:
      return { label: JSON.stringify(ev), tone: "dim" };
  }
}
