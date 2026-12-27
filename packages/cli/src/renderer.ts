import pc from "picocolors";
import type { EngineEvent, EngineEventListener } from "@story-forge/core";

export interface CliRendererOptions {
  verboseLlm?: boolean;
  log?: (line: string) => void;
  isTTY?: boolean;
  writeStdout?: (chunk: string) => void;
}

export function createCliEventRenderer(
  verboseOrOpts: boolean | CliRendererOptions = false,
): EngineEventListener {
  const opts: CliRendererOptions =
    typeof verboseOrOpts === "boolean" ? { verboseLlm: verboseOrOpts } : verboseOrOpts;
  const verboseLlm = Boolean(opts.verboseLlm);
  const log = opts.log ?? console.log;
  const isTTY = opts.isTTY ?? Boolean(process.stdout.isTTY);
  const writeStdout = opts.writeStdout ?? ((chunk: string) => process.stdout.write(chunk));
  let streamActive = false;
  let lastTtyFlushChars = 0;

  const flushActiveStreamLine = () => {
    if (streamActive && isTTY) {
      writeStdout("\n");
    }
    streamActive = false;
    lastTtyFlushChars = 0;
  };

  return (event: EngineEvent) => {
    if (
      event.type !== "text_stream_delta" &&
      event.type !== "text_stream_end" &&
      streamActive
    ) {
      flushActiveStreamLine();
    }
    switch (event.type) {
      case "init_started":
        log(pc.cyan(`\n▶ 初始化小说项目《${event.title}》（${event.genre}）...`));
        break;
      case "init_completed":
        log(
          pc.green(
            `✔ 初始化完成：《${event.title}》（规划 ${event.volumes} 卷，创建 ${event.characters} 位初始角色，已建立 ch-000 快照）`,
          ),
        );
        break;
      case "chapter_started": {
        const resumeTag = event.resumedFrom ? pc.yellow(` [从 ${event.resumedFrom} 断点续跑]`) : "";
        log(pc.bold(pc.cyan(`\n━━━ 第 ${event.chapterNumber} 章 ━━━`)) + resumeTag);
        break;
      }
      case "stage_started": {
        const attemptTag = event.attempt && event.attempt > 1 ? ` (第 ${event.attempt} 次尝试)` : "";
        log(pc.dim(`  • [${event.stage}] 开始执行${attemptTag}...`));
        break;
      }
      case "stage_completed":
        log(
          pc.green(`  ✓ [${event.stage}]`) + (event.detail ? ` ${event.detail}` : ""),
        );
        break;
      case "text_stream_start": {
        streamActive = true;
        lastTtyFlushChars = 0;
        const stageLabel = event.stage === "POLISH" ? "精修流式输出" : "初稿流式生成";
        if (isTTY) {
          writeStdout(pc.dim(`    ↳ [${stageLabel}] 0 字...`));
        } else {
          log(pc.dim(`    ↳ [${stageLabel}] 开始流式生成...`));
        }
        break;
      }
      case "text_stream_delta": {
        if (isTTY && streamActive) {
          const chars = event.accumulatedChars;
          if (chars - lastTtyFlushChars >= 160) {
            lastTtyFlushChars = chars;
            const stageLabel = event.stage === "POLISH" ? "精修流式输出" : "初稿流式生成";
            writeStdout(`\r${pc.dim(`    ↳ [${stageLabel}] 已生成 ${chars} 字...`)}`);
          }
        }
        break;
      }
      case "text_stream_end": {
        const stageLabel = event.stage === "POLISH" ? "精修流式输出" : "初稿流式生成";
        if (isTTY && streamActive) {
          writeStdout(`\r${pc.dim(`    ↳ [${stageLabel}] 完成（共 ${event.totalChars} 字）`)}\n`);
        } else {
          log(pc.dim(`    ↳ [${stageLabel}] 完成（共 ${event.totalChars} 字）`));
        }
        streamActive = false;
        lastTtyFlushChars = 0;
        break;
      }
      case "lint_completed": {
        const r = event.report;
        const badge =
          r.verdict === "CLEAN"
            ? pc.green(r.verdict)
            : r.verdict === "NEEDS_POLISH"
              ? pc.yellow(r.verdict)
              : pc.red(r.verdict);
        const phaseLabel = event.phase === "draft" ? "初稿质检" : "精修复检";
        log(
          `  • [LINT/${phaseLabel}] ${badge} 得分 ${pc.bold(String(r.score))}/100 | ${r.wordCount} 字 | 套话T1=${r.metrics.tier1Count} T2=${r.metrics.tier2Count} 复读=${r.metrics.intraRepeatPhrases} 回声=${r.metrics.crossChapterEchoCount} 微癖=${r.metrics.microTicCount ?? 0} 尾重=${r.metrics.endingMotifEchoCount ?? 0} 电报体=${r.metrics.telegraphicRuns}`,
        );
        if (r.issues.length > 0) {
          for (const iss of r.issues.slice(0, 5)) {
            const color = iss.severity === "hard" ? pc.red : pc.yellow;
            log(color(`      - (${iss.code}/${iss.channel}) ${iss.detail}`));
          }
          if (r.issues.length > 5) {
            log(pc.dim(`      ... 其余 ${r.issues.length - 5} 条已记录到日志`));
          }
        }
        break;
      }
      case "critic_completed": {
        const rev = event.review;
        const passText = rev.pass ? pc.green("PASS") : pc.red("REWRITE");
        const clarityPart = typeof rev.clarityScore === "number" ? ` 清晰=${rev.clarityScore}` : "";
        const engagePart = typeof rev.engagementScore === "number" ? ` 爽感=${rev.engagementScore}` : "";
        const hookPullPart = typeof rev.hookPullScore === "number" ? ` 追读=${rev.hookPullScore}` : "";
        const engageIssPart = (rev.engagementIssues?.length ?? 0) > 0 ? ` 节奏/清晰问题=${rev.engagementIssues.length}` : "";
        log(
          `  • [CRITIC] ${passText} | 综合=${rev.overallScore} 人味=${rev.naturalnessScore}${clarityPart}${engagePart}${hookPullPart} | 逻辑错=${rev.continuityErrors.length} OOC=${rev.oocIssues.length} 废话点=${rev.bloatIssues.length} 机械点=${rev.naturalnessIssues.length}${engageIssPart}`,
        );
        break;
      }
      case "polish_decision": {
        const tag =
          event.decision === "applied"
            ? pc.green("APPLIED")
            : event.decision === "skipped_clean"
              ? pc.cyan("SKIP_CLEAN")
              : event.decision === "reverted_guard"
                ? pc.yellow("REVERTED")
                : pc.dim("OFF");
        log(
          `  • [POLISH] ${tag} (${event.beforeWords} → ${event.afterWords} 字) ${event.reason}`,
        );
        break;
      }
      case "llm_call_completed": {
        if (verboseLlm) {
          const hitRate =
            event.promptTokens > 0
              ? ((event.cacheHitTokens / event.promptTokens) * 100).toFixed(0)
              : "0";
          log(
            pc.dim(
              `    ↳ LLM[${event.role}/${event.model}] in=${event.promptTokens}(cache ${hitRate}%) out=${event.completionTokens} ${(event.durationMs / 1000).toFixed(1)}s ~$${event.estimatedCostUsd.toFixed(4)} (累计 $${event.totalUsage.estimatedCostUsd.toFixed(4)})`,
            ),
          );
        }
        break;
      }
      case "chapter_committed":
        log(
          pc.bold(
            pc.green(
              `✔ 第 ${event.chapterNumber} 章《${event.title}》已原子提交（${event.wordCount} 字，综合分 ${event.finalScore}/100）`,
            ),
          ),
        );
        break;
      case "awaiting_pick": {
        const what = {
          directions: `想好了 ${event.count} 个走向，等你挑`,
          drafts: `写好了 ${event.count} 稿，等你挑`,
          facts: `有 ${event.count} 处和已写的事实对不上，等你决定`,
          final: "对完账了，等你定稿",
        }[event.kind];
        log(pc.bold(pc.yellow(`⏸ 第 ${event.chapterNumber} 章${what}。`)));
        break;
      }
      case "outline_awaiting_approval":
        log(
          pc.bold(
            pc.yellow(
              `⏸ 第 ${event.chapterNumber} 章《${event.title}》细纲已生成并暂停${event.reason ? `（${event.reason}）` : ""}，审阅/修改后请加 --resume 继续起草正文。`,
            ),
          ),
        );
        break;
      case "chapter_revised":
        log(
          pc.bold(
            pc.green(
              `✔ 第 ${event.chapterNumber} 章《${event.title}》已按导演意见完成${event.mode === "polish" ? "定点精修" : "重写"}（${event.wordCount} 字，综合分 ${event.finalScore}/100）`,
            ),
          ),
        );
        break;
      case "chapter_resynced":
        log(pc.cyan(`↻ 第 ${event.chapterNumber} 章记忆档案重同步：${event.detail}`));
        break;
      case "saga_extended":
        log(
          pc.cyan(
            `✦ 滚动篇章已扩展：新规划第 ${event.fromVolume}–${event.toVolume} 卷（当前目标总章 ${event.newTotalChapters} 章）`,
          ),
        );
        break;
      case "saga_compressed":
        log(
          pc.cyan(
            `✦ 历史篇章压缩归档：第 ${event.sagaNumber} 篇（第 ${event.volumeRange[0]}–${event.volumeRange[1]} 卷）已提炼为长程大事纪`,
          ),
        );
        break;
      case "warning":
        log(pc.yellow(`  ⚠ ${event.message}`));
        break;
      case "budget_exceeded":
        log(
          pc.red(
            `✖ 触发预算熔断：累计估算费用 $${event.spentUsd.toFixed(4)} 已达到上限 $${event.limitUsd.toFixed(4)}`,
          ),
        );
        break;
    }
  };
}
