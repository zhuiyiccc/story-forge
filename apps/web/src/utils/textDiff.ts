export type InlineDiffSpan = { kind: "same" | "del" | "ins"; text: string };

/**
 * Character-level LCS diff for modified prose blocks (strips common prefix/suffix and bounds DP).
 */
export function computeInlineDiff(beforeText: string, afterText: string): InlineDiffSpan[] {
  if (beforeText === afterText) {
    return beforeText ? [{ kind: "same", text: beforeText }] : [];
  }
  const a = Array.from(beforeText);
  const b = Array.from(afterText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const spans: InlineDiffSpan[] = [];

  const pushSpan = (kind: InlineDiffSpan["kind"], text: string) => {
    if (!text) return;
    const prev = spans[spans.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      spans.push({ kind, text });
    }
  };

  if (prefix > 0) {
    pushSpan("same", a.slice(0, prefix).join(""));
  }

  if (midA.length === 0) {
    pushSpan("ins", midB.join(""));
  } else if (midB.length === 0) {
    pushSpan("del", midA.join(""));
  } else if (midA.length * midB.length > 160_000) {
    pushSpan("del", midA.join(""));
    pushSpan("ins", midB.join(""));
  } else {
    const m = midA.length;
    const n = midB.length;
    const dp = new Uint16Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = (dp[(i + 1) * stride + (j + 1)] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * stride + j] ?? 0;
          const right = dp[i * stride + (j + 1)] ?? 0;
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        pushSpan("same", midA[i]!);
        i++;
        j++;
      } else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + (j + 1)] ?? 0)) {
        pushSpan("del", midA[i]!);
        i++;
      } else {
        pushSpan("ins", midB[j]!);
        j++;
      }
    }
    while (i < m) {
      pushSpan("del", midA[i]!);
      i++;
    }
    while (j < n) {
      pushSpan("ins", midB[j]!);
      j++;
    }
  }

  if (suffix > 0) {
    pushSpan("same", a.slice(a.length - suffix).join(""));
  }

  return spans;
}
