import { describe, expect, it } from "vitest";
import {
  bytesToBase64,
  checkAllowance,
  computeCostMicros,
  decryptSecret,
  encryptSecret,
  importEncryptionKey,
  parseChatStream,
  percentUsed,
  pickKey,
  planLimitsFromWeekly,
  weightedTokens,
  WINDOW_MS,
} from "../src/index.ts";
import { collect, key, sseBody } from "./helpers.ts";

const NOW = new Date("2026-11-10T12:00:00Z");
// 1,000 weighted tokens a week → 30 per 5 hours (1,000 ÷ 7 ÷ 24 × 5 = 29.8).
const LIMITS = planLimitsFromWeekly(1000);

describe("usage windows (5-hour and weekly, in weighted tokens)", () => {
  it("the 5-hour limit is the weekly allowance spread evenly (weekly ÷ 33.6)", () => {
    expect(LIMITS).toEqual({ FIVE_HOUR: 30, WEEKLY: 1000 });
    // The default plans: Visitors, Free, Plus, Pro, Max.
    expect([100_000, 150_000, 1_500_000, 4_000_000, 10_000_000].map((w) => planLimitsFromWeekly(w).FIVE_HOUR)).toEqual([
      2_976, 4_464, 44_643, 119_048, 297_619,
    ]);
    // Never zero, even for a tiny allowance.
    expect(planLimitsFromWeekly(7).FIVE_HOUR).toBe(1);
  });

  it("allows the first message and marks both windows as new", () => {
    const result = checkAllowance(LIMITS, [], NOW);
    expect(result.allowed).toBe(true);
    expect(result.windows.map((w) => [w.kind, w.isNew, w.resetsAt])).toEqual([
      ["FIVE_HOUR", true, null],
      ["WEEKLY", true, null],
    ]);
  });

  it("allows while there's room left, even if the next reply may go past the limit", () => {
    const result = checkAllowance(LIMITS, [{ kind: "FIVE_HOUR", startedAt: NOW, tokensUsed: 29 }], NOW);
    expect(result.allowed).toBe(true);
  });

  it("blocks when the 5-hour window is used up and says when it resets", () => {
    const startedAt = new Date(NOW.getTime() - 2 * 3_600_000);
    const result = checkAllowance(LIMITS, [{ kind: "FIVE_HOUR", startedAt, tokensUsed: 30 }], NOW);
    expect(result.allowed).toBe(false);
    if (result.allowed) return;
    expect(result.blockedBy.kind).toBe("FIVE_HOUR");
    expect(result.blockedBy.resetsAt?.getTime()).toBe(startedAt.getTime() + WINDOW_MS.FIVE_HOUR);
  });

  it("the weekly limit blocks too, even with 5-hour room left; when both are full, the later reset is shown", () => {
    const weekStart = new Date(NOW.getTime() - 3 * 86_400_000);
    const weekly = checkAllowance(LIMITS, [{ kind: "WEEKLY", startedAt: weekStart, tokensUsed: 1000 }], NOW);
    expect(weekly.allowed).toBe(false);
    if (!weekly.allowed) expect(weekly.blockedBy.kind).toBe("WEEKLY");
    const both = checkAllowance(
      LIMITS,
      [
        { kind: "FIVE_HOUR", startedAt: NOW, tokensUsed: 500 },
        { kind: "WEEKLY", startedAt: weekStart, tokensUsed: 2000 },
      ],
      NOW,
    );
    if (!both.allowed) expect(both.blockedBy.kind).toBe("WEEKLY");
  });

  it("starts fresh once a window has ended", () => {
    const startedAt = new Date(NOW.getTime() - WINDOW_MS.FIVE_HOUR - 1);
    const result = checkAllowance(LIMITS, [{ kind: "FIVE_HOUR", startedAt, tokensUsed: 999 }], NOW);
    expect(result.allowed).toBe(true);
    expect(result.windows[0]!.isNew).toBe(true);
  });

  it("percentages are rounded and capped at 100", () => {
    expect(percentUsed({ used: 65, limit: 100 })).toBe(65);
    expect(percentUsed({ used: 1, limit: 3 })).toBe(33);
    expect(percentUsed({ used: 250, limit: 100 })).toBe(100);
  });
});

describe("weighted tokens and cost", () => {
  it("multiplies actual tokens by the effort's multiplier", () => {
    expect(weightedTokens(800, 200, 1)).toBe(1000); // Fast
    expect(weightedTokens(800, 200, 2)).toBe(2000); // Smart
    expect(weightedTokens(800, 200, 3)).toBe(3000); // Expert
    expect(weightedTokens(800, 200, 4)).toBe(4000); // Code
  });

  it("computes premium cost in micro-dollars", () => {
    // $3 in / $15 out per 1M tokens; 3000 in + 600 out = 0.009 + 0.009 = $0.018
    expect(computeCostMicros(3_000_000, 15_000_000, 3000, 600)).toBe(18_000);
  });
});

describe("key selection", () => {
  it("respects weights", () => {
    const keys = [key("light", { weight: 1 }), key("heavy", { weight: 3 })];
    expect(pickKey(keys, NOW, () => 0.1, new Set())?.id).toBe("light");
    expect(pickKey(keys, NOW, () => 0.5, new Set())?.id).toBe("heavy");
  });

  it("resets the daily count after 24 hours", () => {
    const k = key("k", { dailyRequestLimit: 10, dayRequests: 10, dayStartedAt: new Date(NOW.getTime() - 25 * 3_600_000) });
    expect(pickKey([k], NOW, () => 0, new Set())?.id).toBe("k");
  });
});

describe("stream parsing", () => {
  it("reads text, reasoning and usage across split chunks and ignores junk", async () => {
    const body = sseBody(
      [
        JSON.stringify({ choices: [{ delta: { reasoning_content: "thinking" } }] }),
        "not json",
        JSON.stringify({ choices: [{ delta: { content: "Hel" } }] }),
        JSON.stringify({ choices: [{ delta: { content: "lo" } }] }),
        JSON.stringify({ choices: [], usage: { prompt_tokens: 4, completion_tokens: 2 } }),
        "[DONE]",
        JSON.stringify({ choices: [{ delta: { content: "after done" } }] }),
      ],
      5,
    );
    expect(await collect(parseChatStream(body))).toEqual([
      { type: "reasoning", text: "thinking" },
      { type: "text", text: "Hel" },
      { type: "text", text: "lo" },
      { type: "usage", inputTokens: 4, outputTokens: 2 },
    ]);
  });

  it("surfaces an error sent inside the stream", async () => {
    const body = sseBody([JSON.stringify({ error: { message: "overloaded" } })]);
    expect(await collect(parseChatStream(body))).toEqual([{ type: "error", message: "overloaded" }]);
  });
});

describe("encryption", () => {
  const rawKey = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));

  it("round-trips a secret and never stores it in plain text", async () => {
    const k = await importEncryptionKey(rawKey);
    const encrypted = await encryptSecret(k, "sk-live-123456");
    expect(encrypted).not.toContain("sk-live");
    expect(await decryptSecret(k, encrypted)).toBe("sk-live-123456");
  });

  it("fails with the wrong key", async () => {
    const encrypted = await encryptSecret(await importEncryptionKey(rawKey), "secret");
    const other = await importEncryptionKey(bytesToBase64(crypto.getRandomValues(new Uint8Array(32))));
    await expect(decryptSecret(other, encrypted)).rejects.toThrow();
  });

  it("rejects keys that aren't 32 bytes", async () => {
    await expect(importEncryptionKey(btoa("short"))).rejects.toThrow(/32 bytes/);
  });
});
