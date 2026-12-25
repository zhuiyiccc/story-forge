import type {
  BeatWeight,
  LintIssue,
  NumericResourceEntry,
  StyleConfig,
  StyleLintReport,
} from "../schemas/index.js";
import { dedupeSuperstrings, extractNarrationNgrams } from "./banlist-tracker.js";
import {
  DIRECT_STAKES_ACCOUNTING_CONNECTORS,
  getNarrativeModeLinterProfile,
} from "../core/narrative-mode.js";
import { verifyProseAgainstLedger } from "../core/numeric-ledger.js";
import {
  COMMON_SENTENCE_OPENERS,
  DEFAULT_MICRO_ACTION_TICS,
  DEFAULT_TIER1_CLICHES,
  DEFAULT_TIER2_CLICHES,
  ENDING_CLICHE_PATTERNS,
  LECTURE_DIALOGUE_MARKERS,
  TELLING_CONNECTORS,
} from "./default-cliches.js";
import {
  buildCharShingles,
  countChineseWords,
  countOccurrences,
  jaccardSimilarity,
  splitNarrationAndDialogue,
  splitParagraphs,
  splitSentences,
} from "./text-utils.js";

export interface LintChapterInput {
  body: string;
  styleConfig: StyleConfig;
  beatCount?: number;
  /** Optional per-beat pacing weights so brief transition beats don't falsely trigger dry_summary_pacing */
  beatWeights?: BeatWeight[];
  whitelistEntities?: string[];
  rollingBanlist?: string[];
  recentChapters?: Array<{ chapterNumber: number; body: string }>;
  /** Optional wider window of recent chapter endings (e.g. last 10 chapters) for closing motif echo check */
  recentChapterEndings?: Array<{ chapterNumber: number; tail: string }>;
  /** Optional TypeScript-verified numeric ledger before/after chapter for deterministic 0-token math gate */
  ledgerBeforeResources?: NumericResourceEntry[];
  ledgerAfterResources?: NumericResourceEntry[];
}

function computeEffectiveBeatUnits(beatCount?: number, beatWeights?: BeatWeight[]): number {
  if (beatWeights && beatWeights.length > 0) {
    const sum = beatWeights.reduce((acc, w) => {
      if (w === "brief") return acc + 0.5;
      if (w === "spotlight") return acc + 1.25;
      return acc + 1.0;
    }, 0);
    return Math.max(1, sum);
  }
  return Math.max(1, beatCount ?? 4);
}

const VALID_ENDING_CHARS = /[。！？…”」』’）》】\]"—…!?"'\u4e00-\u9fff]$/;
const STRONG_TERMINAL_CHARS = /[。！？…”」』’）》】\]"!?\)\—…]$/;

export function lintChapter(input: LintChapterInput): StyleLintReport {
  const { body, styleConfig } = input;
  const antiRep = styleConfig.antiRepetition;
  const antiDry = styleConfig.antiDryness;
  const modeLinter = getNarrativeModeLinterProfile(styleConfig.narrativeMode);
  const effectiveMinWordsPerBeat = Math.round(
    antiDry.minWordsPerBeat * modeLinter.minWordsPerBeatMultiplier,
  );
  const effectiveMaxExpositionWallChars = Math.round(
    antiRep.maxExpositionWallChars * modeLinter.expositionWallMultiplier,
  );
  const effectiveMaxTellingPer1kChars = Number(
    (antiRep.maxTellingPer1kChars * modeLinter.tellingDensityMultiplier).toFixed(2),
  );
  const activeTellingConnectors = modeLinter.allowDirectStakesAccounting
    ? TELLING_CONNECTORS.filter((c) => !DIRECT_STAKES_ACCOUNTING_CONNECTORS.has(c))
    : TELLING_CONNECTORS;
  const whitelist = [
    ...(input.whitelistEntities ?? []),
    ...antiRep.customWhitelistEntities,
  ];
  const rollingBan = input.rollingBanlist ?? [];

  const issues: LintIssue[] = [];
  const paragraphs = splitParagraphs(body);
  const wordCount = countChineseWords(body);
  const effectiveBeatUnits = computeEffectiveBeatUnits(input.beatCount, input.beatWeights);
  const avgWordsPerBeat = Number((wordCount / effectiveBeatUnits).toFixed(1));

  // 1. Truncated ending check
  const trimmedBody = body.trim();
  if (trimmedBody.length === 0 || !STRONG_TERMINAL_CHARS.test(trimmedBody)) {
    const tail = trimmedBody.slice(-40);
    issues.push({
      code: "truncated_ending",
      severity: "hard",
      channel: "chapter",
      paragraphIndex: Math.max(0, paragraphs.length - 1),
      snippet: tail,
      detail: VALID_ENDING_CHARS.test(trimmedBody)
        ? "章节结尾缺少句末终止标点，疑似生成截断"
        : "章节结尾异常截断",
    });
  }

  // 2. Word count bounds + dry_summary_pacing
  const severeLow = Math.floor(styleConfig.targetWords.min * 0.65);
  if (wordCount < severeLow) {
    issues.push({
      code: "word_count_low",
      severity: "hard",
      channel: "chapter",
      snippet: `全章 ${wordCount} 字`,
      detail: `字数严重低于目标下限（目标 ${styleConfig.targetWords.min}–${styleConfig.targetWords.max} 字）`,
    });
  } else if (wordCount < styleConfig.targetWords.min) {
    issues.push({
      code: "word_count_low",
      severity: "warn",
      channel: "chapter",
      snippet: `全章 ${wordCount} 字`,
      detail: `字数略低于建议下限（${styleConfig.targetWords.min} 字）`,
    });
  } else if (wordCount > Math.floor(styleConfig.targetWords.max * 1.15)) {
    issues.push({
      code: "word_count_high",
      severity: "warn",
      channel: "chapter",
      snippet: `全章 ${wordCount} 字`,
      detail: `字数明显超出建议上限（${styleConfig.targetWords.max} 字），疑似存在注水段落`,
    });
  }

  if (avgWordsPerBeat < effectiveMinWordsPerBeat && wordCount < styleConfig.targetWords.min) {
    issues.push({
      code: "dry_summary_pacing",
      severity: wordCount < severeLow ? "hard" : "warn",
      channel: "chapter",
      snippet: `均节拍 ${avgWordsPerBeat} 字`,
      detail: `平均每节拍不足 ${effectiveMinWordsPerBeat} 字，场景展开过薄，疑似退化为提纲流水账`,
    });
  }

  // Split every paragraph into narration vs dialogue channels
  const tier1Phrases = [...DEFAULT_TIER1_CLICHES, ...antiRep.extraBannedPhrases];
  let tier1Count = 0;
  let tier2Count = 0;
  let rollingBanHits = 0;
  let tellingTotal = 0;
  let narrationWordTotal = 0;
  let expositionWallCount = 0;
  let telegraphicRuns = 0;
  let lectureDialogueCount = 0;
  let microTicCount = 0;
  let endingMotifEchoCount = 0;
  let sensoryWallCount = 0;
  let pureNarrationRunParas = 0;
  let pureNarrationRunWords = 0;
  let pureNarrationRunStartIdx = 0;

  const flushPureNarrationRun = () => {
    if (
      modeLinter.maxPureNarrationRunParagraphs > 0 &&
      pureNarrationRunParas >= modeLinter.maxPureNarrationRunParagraphs &&
      pureNarrationRunWords >= modeLinter.maxPureNarrationRunWords
    ) {
      sensoryWallCount += 1;
      const samplePara = paragraphs[pureNarrationRunStartIdx] ?? "";
      issues.push({
        code: "sensory_wall",
        severity: "warn",
        channel: "narration",
        paragraphIndex: pureNarrationRunStartIdx,
        snippet: samplePara.slice(0, 48) + (samplePara.length > 48 ? "…" : ""),
        detail: `连续 ${pureNarrationRunParas} 段（共 ${pureNarrationRunWords} 字）纯旁白/景物铺陈无对白交锋，当前模式下请精简静态环境描写，切入人物交锋或主角决断`,
      });
    }
    pureNarrationRunParas = 0;
    pureNarrationRunWords = 0;
  };

  const tier2PerPhrase = new Map<string, number>();
  const microTicPerPhrase = new Map<string, { count: number; firstPara: number }>();
  const openerCounts = new Map<string, { count: number; firstPara: number }>();
  const rollingHitMap = new Map<string, { count: number; firstPara: number }>();

  paragraphs.forEach((para, pIdx) => {
    const channels = splitNarrationAndDialogue(para);
    const narr = channels.narrationText;
    const narrWords = countChineseWords(narr);
    narrationWordTotal += narrWords;

    // 3. Tier 1 clichés (narration only)
    for (const phrase of tier1Phrases) {
      const hits = countOccurrences(narr, phrase);
      if (hits > 0) {
        tier1Count += hits;
        issues.push({
          code: "tier1_cliche",
          severity: "warn",
          channel: "narration",
          paragraphIndex: pIdx,
          snippet: phrase,
          detail: `旁白命中严禁级 AI 套话「${phrase}」（${hits} 次）`,
        });
      }
    }

    // 4. Tier 2 budgeted clichés (narration only)
    for (const phrase of DEFAULT_TIER2_CLICHES) {
      const hits = countOccurrences(narr, phrase);
      if (hits > 0) {
        tier2Count += hits;
        const prev = tier2PerPhrase.get(phrase) ?? 0;
        tier2PerPhrase.set(phrase, prev + hits);
        if (prev + hits > 1) {
          issues.push({
            code: "tier2_cliche_over_budget",
            severity: "warn",
            channel: "narration",
            paragraphIndex: pIdx,
            snippet: phrase,
            detail: `旁白动作套话「${phrase}」在单章内重复出现 ${prev + hits} 次（上限 1 次）`,
          });
        }
      }
    }

    // 4b. Deadpan micro-action tic budget (narration only)
    for (const tic of DEFAULT_MICRO_ACTION_TICS) {
      const hits = countOccurrences(narr, tic);
      if (hits > 0) {
        microTicCount += hits;
        const entry = microTicPerPhrase.get(tic);
        if (entry) {
          entry.count += hits;
        } else {
          microTicPerPhrase.set(tic, { count: hits, firstPara: pIdx });
        }
      }
    }

    // 5. Dynamic rolling banlist (narration only; preserves dialogue voice, deduplicated per phrase)
    for (const phrase of rollingBan) {
      const hits = countOccurrences(narr, phrase);
      if (hits > 0) {
        rollingBanHits += hits;
        const entry = rollingHitMap.get(phrase);
        if (entry) {
          entry.count += hits;
        } else {
          rollingHitMap.set(phrase, { count: hits, firstPara: pIdx });
        }
      }
    }

    // 6. Telling / preachy connectors & exposition wall (narration only)
    let paraTelling = 0;
    for (const conn of activeTellingConnectors) {
      const hits = countOccurrences(narr, conn);
      if (hits > 0) {
        tellingTotal += hits;
        paraTelling += hits;
      }
    }
    if (
      channels.dialogueParts.length === 0 &&
      narrWords >= effectiveMaxExpositionWallChars &&
      paraTelling >= 2
    ) {
      expositionWallCount += 1;
      issues.push({
        code: "exposition_wall",
        severity: "warn",
        channel: "narration",
        paragraphIndex: pIdx,
        snippet: para.slice(0, 48) + "…",
        detail: `纯旁白解释墙（${narrWords} 字无对话，含 ${paraTelling} 处议论/心理说教词）`,
      });
    }

    // 6b. Consecutive pure-narration / static sensory wall tracker (mode-sensitive)
    if (channels.dialogueParts.length === 0 && narrWords > 0) {
      if (pureNarrationRunParas === 0) {
        pureNarrationRunStartIdx = pIdx;
      }
      pureNarrationRunParas += 1;
      pureNarrationRunWords += narrWords;
    } else if (channels.dialogueParts.length > 0) {
      flushPureNarrationRun();
    }

    // 7. Sentence opener repetition & anti-dryness telegraphic prose (narration only)
    const narrSentences = splitSentences(narr);
    let shortRun = 0;
    let shortRunSample = "";
    for (const sent of narrSentences) {
      for (const opener of COMMON_SENTENCE_OPENERS) {
        if (sent.startsWith(opener)) {
          const entry = openerCounts.get(opener);
          if (entry) {
            entry.count += 1;
          } else {
            openerCounts.set(opener, { count: 1, firstPara: pIdx });
          }
        }
      }

      const sentWords = countChineseWords(sent);
      if (sentWords > 0 && sentWords <= 10) {
        shortRun += 1;
        if (!shortRunSample) shortRunSample = sent;
      } else {
        if (shortRun >= antiDry.maxConsecutiveShortSentences) {
          telegraphicRuns += 1;
          issues.push({
            code: "telegraphic_prose",
            severity: "warn",
            channel: "narration",
            paragraphIndex: pIdx,
            snippet: shortRunSample,
            detail: `连续 ${shortRun} 句极短旁白（<=10 字），呈现干瘪电报体/流水账节奏`,
          });
        }
        shortRun = 0;
        shortRunSample = "";
      }
    }
    if (shortRun >= antiDry.maxConsecutiveShortSentences) {
      telegraphicRuns += 1;
      issues.push({
        code: "telegraphic_prose",
        severity: "warn",
        channel: "narration",
        paragraphIndex: pIdx,
        snippet: shortRunSample,
        detail: `连续 ${shortRun} 句极短旁白（<=10 字），呈现干瘪电报体/流水账节奏`,
      });
    }

    // 8. Anti-dryness / anti-robotic dialogue: lecture/report-style single turn
    for (const dlg of channels.dialogueParts) {
      const dlgWords = countChineseWords(dlg);
      if (dlgWords > antiDry.maxSingleLectureDialogueChars) {
        const markerHits = LECTURE_DIALOGUE_MARKERS.filter((m) => dlg.includes(m));
        if (markerHits.length >= 1) {
          lectureDialogueCount += 1;
          issues.push({
            code: "lecture_dialogue",
            severity: "warn",
            channel: "dialogue",
            paragraphIndex: pIdx,
            snippet: dlg.slice(0, 48) + "…",
            detail: `单轮超长说教/汇报式对白（${dlgWords} 字，含「${markerHits.join("、")}」），缺乏活人交锋打断与动作穿插`,
          });
        }
      }
    }
  });

  flushPureNarrationRun();

  // Emit one deduplicated issue per unique rolling-ban phrase hit
  for (const [phrase, info] of rollingHitMap.entries()) {
    issues.push({
      code: "rolling_ban_hit",
      severity: "warn",
      channel: "narration",
      paragraphIndex: info.firstPara,
      snippet: phrase,
      detail: `旁白复用近 ${antiRep.rollingBanWindowChapters} 章高频表达「${phrase}」（${info.count} 次）`,
    });
  }

  // Enforce configured Tier 1 hard-ban threshold when tier1HardBanLimit > 0
  if (antiRep.tier1HardBanLimit > 0 && tier1Count > antiRep.tier1HardBanLimit) {
    issues.push({
      code: "tier1_cliche",
      severity: "hard",
      channel: "narration",
      snippet: `Tier1 严禁套话累计 ${tier1Count} 次`,
      detail: `单章旁白严禁级 AI 套话累计 ${tier1Count} 次，超出硬拦截上限（${antiRep.tier1HardBanLimit} 次）`,
    });
  }

  // Check overall Tier 2 budget
  if (tier2Count > antiRep.tier2BudgetPerChapter) {
    issues.push({
      code: "tier2_cliche_over_budget",
      severity: "warn",
      channel: "narration",
      snippet: `Tier2 套话总计 ${tier2Count} 次`,
      detail: `单章旁白预算级动作套话超标（当前 ${tier2Count} 次，上限 ${antiRep.tier2BudgetPerChapter} 次）`,
    });
  }

  // Check deadpan micro-action tic budget (per-phrase >= 3 OR chapter total > budget)
  const overusedTics: string[] = [];
  for (const [tic, info] of microTicPerPhrase.entries()) {
    if (info.count >= 3) {
      overusedTics.push(`${tic}(${info.count}次)`);
      issues.push({
        code: "micro_tic_over_budget",
        severity: "warn",
        channel: "narration",
        paragraphIndex: info.firstPara,
        snippet: tic,
        detail: `旁白高频微动作癖「${tic}」单章出现 ${info.count} 次（建议 <= 2 次），请替换为具象场景动作`,
      });
    }
  }
  if (microTicCount > antiRep.microTicBudgetPerChapter) {
    const topTics = Array.from(microTicPerPhrase.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 5)
      .map(([k, v]) => `${k}×${v.count}`)
      .join("、");
    issues.push({
      code: "micro_tic_over_budget",
      severity: "warn",
      channel: "narration",
      snippet: `微动作癖总计 ${microTicCount} 次`,
      detail: `单章冷面微动作癖总量超标（${microTicCount} 次 > 上限 ${antiRep.microTicBudgetPerChapter} 次：${topTics}），请多样化肢体与环境细节`,
    });
  }

  // Check sentence opener repeat
  for (const [opener, info] of openerCounts.entries()) {
    if (info.count >= 3) {
      issues.push({
        code: "sentence_opener_repeat",
        severity: "warn",
        channel: "narration",
        paragraphIndex: info.firstPara,
        snippet: opener,
        detail: `旁白句首模板「${opener}」在单章内重复 ${info.count} 次`,
      });
    }
  }

  // Check overall telling density (per 1k narration chars)
  const tellingPer1kChars =
    narrationWordTotal > 0
      ? Number(((tellingTotal / narrationWordTotal) * 1000).toFixed(2))
      : 0;
  if (
    narrationWordTotal >= 200 &&
    tellingTotal >= 3 &&
    tellingPer1kChars > effectiveMaxTellingPer1kChars
  ) {
    issues.push({
      code: "telling_density_high",
      severity: "warn",
      channel: "narration",
      snippet: `解释/议论词 ${tellingPer1kChars}/千字`,
      detail: `旁白解释性/说教连接词密度过高（阈值 ${effectiveMaxTellingPer1kChars}/千字）`,
    });
  }

  // 9. Intra-chapter narration N-gram repetition
  const ngramCounts = extractNarrationNgrams(body, whitelist, 4, 10);
  const rawRepeats: Array<{ phrase: string; score: number; count: number }> = [];
  for (const [phrase, count] of ngramCounts.entries()) {
    if (count > antiRep.intraNgramMaxCount) {
      rawRepeats.push({ phrase, score: count * 2 + phrase.length * 0.5, count });
    }
  }
  const dedupedRepeats = dedupeSuperstrings(rawRepeats).slice(0, 12);
  for (const rep of dedupedRepeats) {
    const firstPara = paragraphs.findIndex((p) =>
      splitNarrationAndDialogue(p).narrationText.includes(rep.phrase),
    );
    issues.push({
      code: "intra_ngram_repeat",
      severity: rep.count >= antiRep.intraNgramMaxCount + 6 ? "hard" : "warn",
      channel: "narration",
      paragraphIndex: firstPara >= 0 ? firstPara : undefined,
      snippet: rep.phrase,
      detail: `旁白非专有短语「${rep.phrase}」在单章内重复出现 ${rep.count} 次（上限 ${antiRep.intraNgramMaxCount} 次）`,
    });
  }

  // 10. Cross-chapter sentence echo check (4-gram Jaccard)
  let crossChapterEchoCount = 0;
  if (input.recentChapters && input.recentChapters.length > 0) {
    const historySentences: Array<{ chapterNumber: number; text: string; shingles: Set<string> }> = [];
    for (const prev of input.recentChapters) {
      for (const p of splitParagraphs(prev.body)) {
        for (const s of splitSentences(splitNarrationAndDialogue(p).narrationText)) {
          if (countChineseWords(s) >= 12) {
            historySentences.push({
              chapterNumber: prev.chapterNumber,
              text: s,
              shingles: buildCharShingles(s, 4),
            });
          }
        }
      }
    }

    if (historySentences.length > 0) {
      paragraphs.forEach((para, pIdx) => {
        const narrSents = splitSentences(splitNarrationAndDialogue(para).narrationText);
        for (const sent of narrSents) {
          if (countChineseWords(sent) < 12) continue;
          const shingles = buildCharShingles(sent, 4);
          for (const hist of historySentences) {
            const sim = jaccardSimilarity(shingles, hist.shingles);
            if (sim >= antiRep.crossChapterJaccardLimit) {
              crossChapterEchoCount += 1;
              issues.push({
                code: "cross_chapter_echo",
                severity: crossChapterEchoCount >= 3 ? "hard" : "warn",
                channel: "narration",
                paragraphIndex: pIdx,
                snippet: sent.slice(0, 48),
                detail: `与第 ${hist.chapterNumber} 章旁白高度雷同（相似度 ${(sim * 100).toFixed(0)}%）：原句「${hist.text.slice(0, 36)}…」`,
              });
              break;
            }
          }
        }
      });
    }
  }

  // 11. Cliché preachy ending wrap check (last 160 chars)
  const endingTail = trimmedBody.slice(-160);
  for (const regex of ENDING_CLICHE_PATTERNS) {
    const m = endingTail.match(regex);
    if (m) {
      issues.push({
        code: "cliche_ending_wrap",
        severity: "warn",
        channel: "chapter",
        paragraphIndex: Math.max(0, paragraphs.length - 1),
        snippet: m[0],
        detail: `章末命中升华/预告鸡汤套话「${m[0]}」`,
      });
      break;
    }
  }

  // 12. Cross-chapter ending motif / imagery / micro-action echo check (last 180 chars)
  const endingSources: Array<{ chapterNumber: number; tail: string }> =
    input.recentChapterEndings && input.recentChapterEndings.length > 0
      ? input.recentChapterEndings
      : (input.recentChapters ?? []).map((c) => ({
          chapterNumber: c.chapterNumber,
          tail: c.body.trim().slice(-180),
        }));

  if (endingSources.length > 0 && trimmedBody.length >= 60) {
    const currentEndTail = trimmedBody.slice(-180);
    const currentEndNgrams = extractNarrationNgrams(currentEndTail, whitelist, 4, 7);
    const currentEndShingles = buildCharShingles(
      splitNarrationAndDialogue(currentEndTail).narrationText,
      3,
    );

    for (const prevEnd of endingSources) {
      const prevTail = prevEnd.tail.trim().slice(-180);
      if (prevTail.length < 40) continue;
      const prevNgrams = extractNarrationNgrams(prevTail, whitelist, 4, 7);
      const sharedPhrases: string[] = [];
      let longestContentShared = "";
      for (const phrase of currentEndNgrams.keys()) {
        if (prevNgrams.has(phrase)) {
          // Trim leading/trailing ultra-common glue chars so "的灯还亮着" doesn't count as a 5-char motif
          const core = phrase.replace(/^[的了着在把被从和与他她它完]+|[的了着在]+$/g, "");
          if (core.length < 4) continue;
          sharedPhrases.push(core);
          if (core.length > longestContentShared.length) longestContentShared = core;
        }
      }
      const dedupedShared = dedupeSuperstrings(
        sharedPhrases.map((p) => ({ phrase: p, score: p.length, count: 1 })),
      ).map((x) => x.phrase);

      const prevShingles = buildCharShingles(
        splitNarrationAndDialogue(prevTail).narrationText,
        3,
      );
      const endSim = jaccardSimilarity(currentEndShingles, prevShingles);

      if (longestContentShared.length >= 6 || dedupedShared.length >= 2 || endSim >= 0.25) {
        endingMotifEchoCount += 1;
        const sample = dedupedShared.slice(0, 3).join("、") || currentEndTail.slice(-30);
        issues.push({
          code: "ending_motif_repeat",
          severity: "warn",
          channel: "chapter",
          paragraphIndex: Math.max(0, paragraphs.length - 1),
          snippet: sample,
          detail: `章末收尾意象/动作与第 ${prevEnd.chapterNumber} 章高度复读（重合「${sample}」，相似度 ${(endSim * 100).toFixed(0)}%），请更换收尾空间、道具或落点动作`,
        });
        break;
      }
    }
  }

  // Deterministic Numeric Ledger Verification (0-Token prose arithmetic & balance gate)
  let ledgerMismatchCount = 0;
  if (
    (input.ledgerBeforeResources && input.ledgerBeforeResources.length > 0) ||
    (input.ledgerAfterResources && input.ledgerAfterResources.length > 0)
  ) {
    const beforeRes = input.ledgerBeforeResources ?? [];
    const afterRes = input.ledgerAfterResources ?? beforeRes;
    const ledgerMismatches = verifyProseAgainstLedger(paragraphs, beforeRes, afterRes);
    ledgerMismatchCount = ledgerMismatches.length;
    for (const mm of ledgerMismatches) {
      issues.push({
        code: "ledger_math_mismatch",
        severity: "hard",
        channel: "narration",
        paragraphIndex: mm.paragraphIndex,
        snippet: mm.snippet,
        detail: mm.detail,
      });
    }
  }

  // Compute composite score (0-100); cap rolling_ban_hit total penalty so rolling-ban hits
  // route smoothly to surgical LineEditor instead of discarding an otherwise strong draft.
  let penalty = 0;
  let rollingPenalty = 0;
  let microTicPenalty = 0;
  for (const issue of issues) {
    if (issue.severity === "hard") {
      penalty += 24;
    } else if (issue.code === "rolling_ban_hit") {
      rollingPenalty += 6;
    } else if (issue.code === "micro_tic_over_budget") {
      microTicPenalty += 5;
    } else if (issue.code === "tier1_cliche") {
      penalty += 7;
    } else if (
      issue.code === "cross_chapter_echo" ||
      issue.code === "cliche_ending_wrap" ||
      issue.code === "ending_motif_repeat"
    ) {
      penalty += 9;
    } else if (issue.code === "telegraphic_prose" || issue.code === "lecture_dialogue") {
      penalty += 8;
    } else {
      penalty += 5;
    }
  }
  penalty += Math.min(18, rollingPenalty) + Math.min(12, microTicPenalty);
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));

  const hasHard = issues.some((i) => i.severity === "hard");
  const verdict: StyleLintReport["verdict"] =
    hasHard || score < 60
      ? "HARD_FAIL"
      : issues.length > 0 || score < 88
        ? "NEEDS_POLISH"
        : "CLEAN";

  return {
    wordCount,
    score,
    verdict,
    metrics: {
      tier1Count,
      tier2Count,
      rollingBanHits,
      intraRepeatPhrases: dedupedRepeats.length,
      crossChapterEchoCount,
      tellingPer1kChars,
      expositionWallCount,
      telegraphicRuns,
      lectureDialogueCount,
      avgWordsPerBeat,
      microTicCount,
      endingMotifEchoCount,
      sensoryWallCount,
      ledgerMismatchCount,
    },
    issues,
  };
}
