import { describe, expect, it } from "vitest";
import {
  diffPolish,
  revertConflictingPolishEdits,
  revertPolishEdits,
  type LLMCallRequest,
  type LLMGateway,
} from "../src/index.js";

const before = ["开头", "出门", "掏出两块", "回家", "结尾"].join("\n\n");
const after = ["开头润色", "出门", "藏起三块只带一块", "掏出两块", "回家", "结尾"].join("\n\n");

function gatewayWith(...replies: unknown[]) {
  const calls: LLMCallRequest[] = [];
  const gateway: LLMGateway = {
    async complete(req) {
      calls.push(req);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return {
        content: JSON.stringify(reply),
        model: "mock",
        promptTokens: 0,
        cacheHitTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        durationMs: 0,
      };
    },
    getUsage: () => ({ totalPromptTokens: 0, totalCacheHitTokens: 0, totalCompletionTokens: 0, estimatedCostUsd: 0 }),
    loadUsage: () => {},
    setEventListener: () => {},
  };
  return { gateway, calls };
}
const check = (gateway: LLMGateway, afterBody = after) =>
  revertConflictingPolishEdits({ gateway, chapterNumber: 3, beforeBody: before, afterBody });

describe("polish consistency check", () => {
  it("round-trips inserted, changed, deleted and trailing edits", () => {
    for (const polished of [after, "出门\n\n回家", `${before}\n\n新尾巴`, "全换了", before]) {
      const diff = diffPolish(before, polished);
      expect(revertPolishEdits(diff, new Set())).toBe(polished);
      expect(revertPolishEdits(diff, new Set(diff.edits.map((_, i) => i + 1)))).toBe(before);
    }
  });

  it("undoes only the edit that introduced a contradiction", async () => {
    const { gateway, calls } = gatewayWith({ conflicts: [{ editIds: [2], problem: "只带一块却掏出两块" }] });
    const result = await check(gateway);
    expect(result.body).toBe(["开头润色", "出门", "掏出两块", "回家", "结尾"].join("\n\n"));
    expect(result.reverted).toHaveLength(1);
    expect(calls[0]?.label).toBe("polish-check:ch-3");
    expect(calls[0]?.messages[1]?.content).toContain("<改动2>\n藏起三块只带一块");
  });

  it("keeps the polish when nothing conflicts, ignores unknown ids, and skips identical text", async () => {
    expect((await check(gatewayWith({ conflicts: [] }).gateway)).body).toBe(after);
    const unknown = await check(gatewayWith({ conflicts: [{ editIds: [9], problem: "x" }] }).gateway);
    expect(unknown).toEqual({ body: after, reverted: [] });
    const same = gatewayWith();
    await check(same.gateway, before);
    expect(same.calls).toHaveLength(0);
  });

  it("does not read an off-format answer as a clean result", async () => {
    const { gateway, calls } = gatewayWith({ ok: true });
    await expect(check(gateway)).rejects.toThrow("Structured generation failed");
    // One bounded call: a rambling check must not multiply its own cost.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.maxTokensOverride).toBe(10_000);
  });
});
