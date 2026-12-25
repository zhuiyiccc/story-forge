import type {
  LedgerDelta,
  NumericResourceEntry,
} from "../schemas/index.js";

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const CN_UNITS: Record<string, number> = {
  十: 10,
  百: 100,
  千: 1000,
};

export function parseChineseOrArabicNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }

  let sign = 1;
  let s = trimmed;
  if (s.startsWith("负")) {
    sign = -1;
    s = s.slice(1);
  }
  if (!/^[零〇一二两三四五六七八九十百千万亿]+$/.test(s)) {
    return null;
  }

  function parseBelowWan(part: string, outerUnitScale = 1): number {
    if (!part) return 0;
    // Colloquial shorthand after 万/亿: e.g. "一万五" -> tail "五" means 5 * (10000 / 10) = 5000
    // (whereas "一万零五" starts with 零/〇 and means 5 * 1 = 5)
    if (part.length === 1 && part in CN_DIGITS && outerUnitScale >= 100) {
      const d = CN_DIGITS[part]!;
      return d * (outerUnitScale / 10);
    }

    let total = 0;
    let currentDigit: number | null = null;
    let lastUnit = 0;
    let hadZeroAfterUnit = false;
    for (const ch of part) {
      if (ch === "零" || ch === "〇") {
        currentDigit = 0;
        if (lastUnit > 0) {
          hadZeroAfterUnit = true;
        }
      } else if (ch in CN_DIGITS) {
        currentDigit = CN_DIGITS[ch]!;
      } else if (ch in CN_UNITS) {
        const unit = CN_UNITS[ch]!;
        const mult = currentDigit ?? (ch === "十" ? 1 : 0);
        total += mult * unit;
        lastUnit = unit;
        hadZeroAfterUnit = false;
        currentDigit = null;
      }
    }
    if (currentDigit !== null && currentDigit > 0) {
      // Colloquial shorthand after 百/千: e.g. "两千五" -> 2500, "一百五" -> 150 (unless "零" intervened: "两千零五" -> 2005)
      if (!hadZeroAfterUnit && lastUnit >= 100) {
        total += currentDigit * (lastUnit / 10);
      } else {
        total += currentDigit;
      }
    }
    return total;
  }

  function parseBelowYi(part: string, outerUnitScale = 1): number {
    if (!part) return 0;
    if (part.length === 1 && part in CN_DIGITS && outerUnitScale >= 100_000_000) {
      return CN_DIGITS[part]! * (outerUnitScale / 10);
    }
    const wanIdx = part.indexOf("万");
    if (wanIdx >= 0) {
      const high = part.slice(0, wanIdx);
      const low = part.slice(wanIdx + 1);
      return (high ? parseBelowWan(high) : 1) * 10_000 + parseBelowWan(low, 10_000);
    }
    return parseBelowWan(part);
  }

  const yiIdx = s.indexOf("亿");
  let value = 0;
  if (yiIdx >= 0) {
    const high = s.slice(0, yiIdx);
    const low = s.slice(yiIdx + 1);
    value = (high ? parseBelowYi(high) : 1) * 100_000_000 + parseBelowYi(low, 100_000_000);
  } else {
    value = parseBelowYi(s);
  }
  return sign * value;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function dedupeAliases(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const t = item.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export function findMatchingResourceIndex(
  resources: NumericResourceEntry[],
  delta: Pick<LedgerDelta, "key" | "label" | "owner">,
): number {
  const byKey = resources.findIndex((r) => r.key.trim() === delta.key.trim());
  if (byKey >= 0) return byKey;
  return resources.findIndex(
    (r) =>
      r.label.trim() === delta.label.trim() &&
      (r.owner?.trim() ?? "") === (delta.owner?.trim() ?? ""),
  );
}

/**
 * Validates planned ledger deltas at OUTLINE stage before allowing ChapterBeats through Zod.
 * Returns an array of human-readable violation strings (empty when valid).
 */
export function validatePlannedLedgerDeltas(
  currentResources: NumericResourceEntry[],
  deltas: LedgerDelta[],
): string[] {
  if (deltas.length === 0) return [];
  const errors: string[] = [];
  const working = currentResources.map((r) => ({ ...r, aliases: [...r.aliases] }));

  for (const delta of deltas) {
    const idx = findMatchingResourceIndex(working, delta);
    if (idx < 0) {
      if (delta.initializeAt) {
        const { current, occupied, max } = delta.initializeAt;
        if (max !== undefined && occupied !== undefined && current + occupied !== max) {
          errors.push(
            `新建数值资源项『${delta.label}』(${delta.key}) 违反守恒律：initializeAt.current(${current}) + occupied(${occupied}) !== max(${max})`,
          );
          continue;
        }
        if (current < 0 || (occupied !== undefined && occupied < 0)) {
          errors.push(
            `新建数值资源项『${delta.label}』(${delta.key}) 初始可用或占用不能为负数`,
          );
          continue;
        }
        working.push({
          key: delta.key.trim(),
          label: delta.label.trim(),
          owner: delta.owner?.trim(),
          unit: delta.unit,
          current,
          occupied,
          max,
          aliases: dedupeAliases(delta.aliases ?? []),
          notes: delta.reason,
          lastUpdatedChapter: 0,
        });
      }
      continue;
    }

    const prev = working[idx]!;
    const nextMax =
      prev.max !== undefined
        ? prev.max + (delta.maxDelta ?? 0)
        : delta.initializeAt?.max;
    const isPool =
      prev.occupied !== undefined ||
      (delta.occupiedDelta !== undefined && delta.occupiedDelta !== 0);

    if (isPool) {
      const nextOccupied = (prev.occupied ?? 0) + (delta.occupiedDelta ?? 0);
      if (nextOccupied < 0) {
        errors.push(
          `数值资源项『${prev.label}』(${prev.key}) 释放占用超额：当前占用 ${prev.occupied ?? 0}${prev.unit}，计划变动 ${delta.occupiedDelta ?? 0}${prev.unit} 后为负数`,
        );
        continue;
      }
      const nextCurrent =
        nextMax !== undefined ? nextMax - nextOccupied : prev.current + delta.currentDelta;
      if (nextCurrent < 0) {
        errors.push(
          `数值资源透支拦截：『${prev.label}』(${prev.key}) 上限 ${nextMax ?? "无"}${prev.unit}、计划占用后达 ${nextOccupied}${prev.unit}，可用变为 ${nextCurrent}${prev.unit} (< 0)！请下调消耗或先恢复/晋升`,
        );
        continue;
      }
      working[idx] = {
        ...prev,
        max: nextMax,
        occupied: nextOccupied,
        current: nextCurrent,
      };
    } else {
      const nextCurrent = prev.current + delta.currentDelta;
      if (nextCurrent < 0) {
        errors.push(
          `数值资源透支拦截：『${prev.label}』(${prev.key}) 当前余量 ${prev.current}${prev.unit}，计划变动 ${delta.currentDelta}${prev.unit} 后变为 ${nextCurrent}${prev.unit} (< 0)`,
        );
        continue;
      }
      if (nextMax !== undefined && nextCurrent > nextMax) {
        errors.push(
          `数值资源越界拦截：『${prev.label}』(${prev.key}) 变动后余量 ${nextCurrent}${prev.unit} 超过上限 ${nextMax}${prev.unit}（若上限提升请同步填写 maxDelta）`,
        );
        continue;
      }
      working[idx] = {
        ...prev,
        max: nextMax,
        current: nextCurrent,
      };
    }
  }

  return errors;
}

/**
 * Applies ledger deltas deterministically using TypeScript arithmetic & pool conservation laws.
 */
export function applyLedgerDeltas(
  currentResources: NumericResourceEntry[],
  deltas: LedgerDelta[],
  chapterNumber: number,
): { resources: NumericResourceEntry[]; warnings: string[] } {
  const warnings: string[] = [];
  const nextResources: NumericResourceEntry[] = currentResources.map((r) => ({
    ...r,
    aliases: [...r.aliases],
  }));

  for (const delta of deltas) {
    const idx = findMatchingResourceIndex(nextResources, delta);
    if (idx < 0) {
      const initCurrent = delta.initializeAt?.current ?? delta.currentDelta;
      const initOccupied = delta.initializeAt?.occupied ?? delta.occupiedDelta;
      const initMax = delta.initializeAt?.max ?? delta.maxDelta;

      let resolvedCurrent = Math.max(0, initCurrent);
      const resolvedOccupied =
        initOccupied !== undefined ? Math.max(0, initOccupied) : undefined;
      let resolvedMax = initMax;

      if (resolvedMax !== undefined && resolvedOccupied !== undefined) {
        if (resolvedMax < resolvedOccupied) {
          resolvedMax = resolvedOccupied + resolvedCurrent;
          warnings.push(
            `Ledger safeguard (ch.${chapterNumber}): auto-adjusted new resource "${delta.key}" max to ${resolvedMax} so max >= occupied (${resolvedOccupied}).`,
          );
        } else if (resolvedCurrent + resolvedOccupied !== resolvedMax) {
          resolvedCurrent = resolvedMax - resolvedOccupied;
          warnings.push(
            `Ledger safeguard (ch.${chapterNumber}): enforced conservation on new resource "${delta.key}" -> current=${resolvedCurrent} (max=${resolvedMax} - occupied=${resolvedOccupied}).`,
          );
        }
      }

      nextResources.push({
        key: delta.key.trim(),
        label: delta.label.trim(),
        owner: delta.owner?.trim() || undefined,
        unit: delta.unit.trim(),
        current: resolvedCurrent,
        ...(resolvedOccupied !== undefined ? { occupied: resolvedOccupied } : {}),
        ...(resolvedMax !== undefined ? { max: resolvedMax } : {}),
        aliases: dedupeAliases(delta.aliases ?? []),
        notes: delta.reason.trim(),
        lastUpdatedChapter: chapterNumber,
      });
      continue;
    }

    const prev = nextResources[idx]!;
    let nextMax =
      prev.max !== undefined
        ? prev.max + (delta.maxDelta ?? 0)
        : delta.initializeAt?.max ?? delta.maxDelta;
    const isPool =
      prev.occupied !== undefined ||
      (delta.occupiedDelta !== undefined && delta.occupiedDelta !== 0);

    if (isPool) {
      let nextOccupied = Math.max(0, (prev.occupied ?? 0) + (delta.occupiedDelta ?? 0));
      let nextCurrent: number;
      if (nextMax !== undefined) {
        if (nextOccupied > nextMax) {
          warnings.push(
            `Ledger safeguard (ch.${chapterNumber}): resource "${prev.key}" occupied (${nextOccupied}) exceeded max (${nextMax}), clamped occupied to ${nextMax}.`,
          );
          nextOccupied = nextMax;
        }
        nextCurrent = nextMax - nextOccupied;
        if (
          delta.currentDelta !== 0 &&
          prev.current + delta.currentDelta !== nextCurrent
        ) {
          warnings.push(
            `Ledger safeguard (ch.${chapterNumber}): enforced pool conservation on "${prev.key}" -> current=${nextCurrent} (max=${nextMax} - occupied=${nextOccupied}, ignoring inconsistent currentDelta=${delta.currentDelta}).`,
          );
        }
      } else {
        nextCurrent = Math.max(0, prev.current + delta.currentDelta);
      }

      nextResources[idx] = {
        ...prev,
        unit: prev.unit || delta.unit.trim(),
        owner: prev.owner || delta.owner?.trim() || undefined,
        max: nextMax,
        occupied: nextOccupied,
        current: nextCurrent,
        aliases: dedupeAliases([...prev.aliases, ...(delta.aliases ?? [])]),
        notes: delta.reason.trim() || prev.notes,
        lastUpdatedChapter: chapterNumber,
      };
    } else {
      let nextCurrent = prev.current + delta.currentDelta;
      if (nextCurrent < 0) {
        warnings.push(
          `Ledger safeguard (ch.${chapterNumber}): resource "${prev.key}" dropped below 0 (${nextCurrent}), clamped to 0.`,
        );
        nextCurrent = 0;
      }
      if (nextMax !== undefined && nextCurrent > nextMax) {
        warnings.push(
          `Ledger safeguard (ch.${chapterNumber}): resource "${prev.key}" current (${nextCurrent}) exceeded max (${nextMax}), clamped to ${nextMax}.`,
        );
        nextCurrent = nextMax;
      }

      nextResources[idx] = {
        ...prev,
        unit: prev.unit || delta.unit.trim(),
        owner: prev.owner || delta.owner?.trim() || undefined,
        max: nextMax,
        current: nextCurrent,
        aliases: dedupeAliases([...prev.aliases, ...(delta.aliases ?? [])]),
        notes: delta.reason.trim() || prev.notes,
        lastUpdatedChapter: chapterNumber,
      };
    }
  }

  return { resources: nextResources, warnings };
}

export function formatResourceSnapshotLine(r: NumericResourceEntry): string {
  const ownerTag = r.owner ? `（归属: ${r.owner}）` : "";
  const u = r.unit || "";
  if (r.max !== undefined && r.occupied !== undefined) {
    return `${r.label}${ownerTag} [key=${r.key}]：上限 ${r.max}${u}｜当前占用 ${r.occupied}${u}｜当前可用 ${r.current}${u}${r.notes ? `（说明：${r.notes}）` : ""}`;
  }
  if (r.max !== undefined) {
    return `${r.label}${ownerTag} [key=${r.key}]：当前可用/剩余 ${r.current}${u} / 上限 ${r.max}${u}${r.notes ? `（说明：${r.notes}）` : ""}`;
  }
  return `${r.label}${ownerTag} [key=${r.key}]：当前数值 ${r.current}${u}${r.notes ? `（说明：${r.notes}）` : ""}`;
}

export function formatNumericLedgerForPrompt(
  beforeResources: NumericResourceEntry[],
  plannedDeltas?: LedgerDelta[],
  chapterNumber = 0,
): string {
  if (beforeResources.length === 0 && (!plannedDeltas || plannedDeltas.length === 0)) {
    return "";
  }

  const lines: string[] = [
    "【已确立的关键资源状态参考（仅在剧情自然涉及时保持数值一致，切勿强行盘点报数）】",
  ];

  if (beforeResources.length > 0) {
    lines.push("当前状态：");
    for (const r of beforeResources) {
      lines.push(`- ${formatResourceSnapshotLine(r)}`);
    }
  }

  if (plannedDeltas && plannedDeltas.length > 0) {
    const projected = applyLedgerDeltas(beforeResources, plannedDeltas, chapterNumber);
    lines.push("本章变动后对应状态（正文中若自然提及变动后数值，须与下表保持一致）：");
    for (const r of projected.resources) {
      lines.push(`- ${formatResourceSnapshotLine(r)}`);
    }
  } else if (beforeResources.length > 0) {
    lines.push(
      "本章上述资源状态无变动，正文中无需主动提及数字；若剧情自然涉及，请与上方状态保持一致。",
    );
  }

  return lines.join("\n");
}

export interface ProseLedgerMismatch {
  paragraphIndex: number;
  snippet: string;
  detail: string;
}

const NUM_TOKEN = "([零〇一二两三四五六七八九十百千万\\d]+)";

/**
 * Deterministic 0-Token verification of prose numbers against TypeScript's before/after NumericResourceEntry state.
 * Catches arithmetic hallucinations (e.g. "上限十六缕，占用四缕，可用十缕" when 16 - 3 = 13) with zero false positives on unrelated units.
 */
export function verifyProseAgainstLedger(
  paragraphs: string[],
  beforeResources: NumericResourceEntry[],
  afterResources: NumericResourceEntry[],
): ProseLedgerMismatch[] {
  if (beforeResources.length === 0 && afterResources.length === 0) {
    return [];
  }

  const mismatches: ProseLedgerMismatch[] = [];
  const allKeys = Array.from(
    new Set([...beforeResources.map((r) => r.key), ...afterResources.map((r) => r.key)]),
  );

  // Count how many distinct resources share each unit so unique-unit resources (e.g. "缕") can match
  // compact accounting paragraphs even when the label noun is omitted ("上限十六缕，占用四缕，可用十缕").
  const unitCounts = new Map<string, number>();
  for (const key of allKeys) {
    const entry =
      afterResources.find((r) => r.key === key) ??
      beforeResources.find((r) => r.key === key);
    if (entry?.unit) {
      unitCounts.set(entry.unit, (unitCounts.get(entry.unit) ?? 0) + 1);
    }
  }

  for (const key of allKeys) {
    const before = beforeResources.find((r) => r.key === key);
    const after = afterResources.find((r) => r.key === key) ?? before;
    if (!after || !after.unit) continue;

    const unitEsc = escapeRegExp(after.unit);
    const unitAlt = after.unit === "次" ? `(?:${unitEsc}|回)` : unitEsc;
    const isUniqueUnit = (unitCounts.get(after.unit) ?? 0) === 1;
    const isPool =
      (before?.occupied !== undefined || after.occupied !== undefined) &&
      (before?.max !== undefined || after.max !== undefined);

    const anchorTerms = dedupeAliases([
      after.label,
      ...(after.aliases ?? []),
      ...(after.owner ? [after.owner] : []),
    ]).filter((t) => t.length >= 2);

    const allowedMax = new Set<number>(
      [before?.max, after.max].filter((n): n is number => typeof n === "number"),
    );
    const allowedOccupied = new Set<number>(
      [before?.occupied, after.occupied].filter((n): n is number => typeof n === "number"),
    );
    const allowedCurrent = new Set<number>(
      [before?.current, after.current].filter((n): n is number => typeof n === "number"),
    );

    const truthDesc = isPool
      ? `上限${after.max}${after.unit}、占用${after.occupied ?? 0}${after.unit}、可用${after.current}${after.unit}`
      : after.max !== undefined
        ? `剩余/可用${after.current}${after.unit}（上限${after.max}${after.unit}）`
        : `${after.current}${after.unit}`;

    const capRe = new RegExp(
      `(?:上限(?:升至|降至|现为|仍为|定为|为|是)?|总上限|拢共|共计)\\s*${NUM_TOKEN}\\s*${unitAlt}`,
    );
    const totalOccupiedRe = new RegExp(
      `(?<!这一笔|这笔|单笔|每笔|各)(?:现占(?:的是)?|合共(?:占)?|总占|共占|占用(?:增至|降至|现为|为)?)(?:[^，。；\\n]{0,18}?合共)?\\s*${NUM_TOKEN}\\s*${unitAlt}`,
    );
    const availableRe = new RegExp(
      `(?:可用(?:降至|升至|现为|仍为|为)?|还能动|手头(?:还)?剩|仅余|尚余|还剩|(?:已用[^，。；\\n]{1,8}?，\\s*)余)\\s*${NUM_TOKEN}\\s*${unitAlt}`,
    );
    const usedPlusRemRe = new RegExp(
      `已用\\s*${NUM_TOKEN}\\s*${unitAlt}[^。；\\n]{0,10}?(?:余|还剩|尚余)\\s*${NUM_TOKEN}\\s*${unitAlt}`,
    );

    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      const para = paragraphs[pIdx]!;
      if (!para.includes(after.unit) && !(after.unit === "次" && para.includes("回"))) {
        continue;
      }

      const prevPara = pIdx > 0 ? paragraphs[pIdx - 1]! : "";
      const hasAnchor =
        anchorTerms.some((t) => para.includes(t) || prevPara.includes(t)) ||
        (isUniqueUnit && isPool && (capRe.test(para) || availableRe.test(para)));
      if (!hasAnchor) continue;

      const capMatch = para.match(capRe);
      const occMatch = isPool ? para.match(totalOccupiedRe) : null;
      const availMatch = para.match(availableRe);

      const capVal = capMatch?.[1] ? parseChineseOrArabicNumber(capMatch[1]) : null;
      const occVal = occMatch?.[1] ? parseChineseOrArabicNumber(occMatch[1]) : null;
      const availVal = availMatch?.[1] ? parseChineseOrArabicNumber(availMatch[1]) : null;

      // 1. Self-consistency conservation check within paragraph: cap === occupied + available
      if (isPool && capVal !== null && occVal !== null && availVal !== null) {
        if (occVal + availVal !== capVal) {
          mismatches.push({
            paragraphIndex: pIdx,
            snippet: para.slice(0, 90),
            detail: `正文数值违背守恒律：写为「上限${capVal}${after.unit} / 占用${occVal}${after.unit} / 可用${availVal}${after.unit}」（${occVal} + ${availVal} ≠ ${capVal}）！后台数值真值应为【${truthDesc}】`,
          });
          continue;
        }
      }

      // 2. Used + Remaining conservation check for quota resources (e.g. "已用三次，余八次" vs max 10)
      const usedRemMatch = para.match(usedPlusRemRe);
      if (!isPool && usedRemMatch?.[1] && usedRemMatch?.[2] && allowedMax.size > 0) {
        const usedVal = parseChineseOrArabicNumber(usedRemMatch[1]);
        const remVal = parseChineseOrArabicNumber(usedRemMatch[2]);
        if (usedVal !== null && remVal !== null && !allowedMax.has(usedVal + remVal)) {
          mismatches.push({
            paragraphIndex: pIdx,
            snippet: usedRemMatch[0],
            detail: `配额算术与后台数值冲突：「${usedRemMatch[0]}」合计 ${usedVal + remVal}，与『${after.label}』真值【${truthDesc}】不符`,
          });
          continue;
        }
      }

      // 3. Direct slot value comparison against allowed {before, after} ledger truth
      if (capVal !== null && allowedMax.size > 0 && !allowedMax.has(capVal)) {
        mismatches.push({
          paragraphIndex: pIdx,
          snippet: capMatch![0],
          detail: `『${after.label}』上限数字写错：正文写「${capMatch![0]}」，与后台数值真值【${truthDesc}】不符`,
        });
        continue;
      }

      if (availVal !== null && allowedCurrent.size > 0 && !allowedCurrent.has(availVal)) {
        mismatches.push({
          paragraphIndex: pIdx,
          snippet: availMatch![0],
          detail: `『${after.label}』可用/剩余数字写错：正文写「${availMatch![0]}」，与后台数值真值【${truthDesc}】不符（严禁私自编造未定义的扣减名目凑数）`,
        });
        continue;
      }

      if (
        isPool &&
        occVal !== null &&
        (capVal !== null || availVal !== null) &&
        allowedOccupied.size > 0 &&
        !allowedOccupied.has(occVal)
      ) {
        mismatches.push({
          paragraphIndex: pIdx,
          snippet: occMatch![0],
          detail: `『${after.label}』占用总额写错：正文写「${occMatch![0]}」，与后台数值真值【${truthDesc}】不符`,
        });
      }
    }
  }

  return mismatches;
}
