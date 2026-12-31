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
        if (isTTY) {
          writeStdout(pc.dim(`    ↳ [写稿] 0 字...`));
        } else {
          log(pc.dim(`    ↳ [写稿] 开始流式生成...`));
        }
        break;
      }
      case "text_stream_delta": {
        if (isTTY && streamActive) {
          const chars = event.accumulatedChars;
          if (chars - lastTtyFlushChars >= 160) {
            lastTtyFlushChars = chars;
            writeStdout(`\r${pc.dim(`    ↳ [写稿] 已生成 ${chars} 字...`)}`);
          }
        }
        break;
      }
      case "text_stream_end": {
        if (isTTY && streamActive) {
          writeStdout(`\r${pc.dim(`    ↳ [写稿] 完成（共 ${event.totalChars} 字）`)}\n`);
        } else {
          log(pc.dim(`    ↳ [写稿] 完成（共 ${event.totalChars} 字）`));
        }
        streamActive = false;
        lastTtyFlushChars = 0;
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
              `✔ 第 ${event.chapterNumber} 章《${event.title}》已原子提交（${event.wordCount} 字，文字检查 ${event.finalScore}/100）`,
            ),
          ),
        );
        break;
      case "awaiting_pick": {
        const what = {
          directions: `想好了 ${event.count} 个走向，等你挑`,
          beats: `的细纲写好了（${event.count} 个情节点），等你确认`,
          drafts: `写好了 ${event.count} 稿，等你挑`,
          facts: `有 ${event.count} 处和已写的事实对不上，等你决定`,
          final: "对完账了，等你定稿",
        }[event.kind];
        log(pc.bold(pc.yellow(`⏸ 第 ${event.chapterNumber} 章${what}。`)));
        break;
      }
      case "chapter_revised":
        log(
          pc.bold(
            pc.green(
              `✔ 第 ${event.chapterNumber} 章《${event.title}》已按导演意见完成${event.mode === "polish" ? "定点精修" : "重写"}（${event.wordCount} 字，文字检查 ${event.finalScore}/100）`,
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
