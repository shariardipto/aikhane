import { describe, expect, it } from "vitest";
import { modelKey } from "../src/model-key.ts";
import { parseRateLimits, parseResetValue } from "../src/ratelimit.ts";
import { providerCost } from "../src/units.ts";

const NOW = new Date("2026-11-11T10:00:00Z");

describe("parseRateLimits", () => {
  it("reads Groq headers with their documented windows (requests per day, tokens per minute)", () => {
    const h = new Headers({
      "x-ratelimit-limit-requests": "14400",
      "x-ratelimit-remaining-requests": "14370",
      "x-ratelimit-reset-requests": "2m59.56s",
      "x-ratelimit-limit-tokens": "6000",
      "x-ratelimit-remaining-tokens": "5997",
      "x-ratelimit-reset-tokens": "7.66s",
    });
    const r = parseRateLimits(h, "groq", NOW);
    const req = r.find((x) => x.unit === "requests")!;
    const tok = r.find((x) => x.unit === "tokens")!;
    expect(req).toMatchObject({ window: "day", limit: 14400, remaining: 14370, perModel: true });
    expect(req.resetAt?.getTime()).toBe(NOW.getTime() + 179_560);
    expect(tok).toMatchObject({ window: "minute", limit: 6000, remaining: 5997 });
  });

  it("reads Cerebras-style windowed headers", () => {
    const h = new Headers({
      "x-ratelimit-limit-requests-day": "14400",
      "x-ratelimit-remaining-requests-day": "14000",
      "x-ratelimit-limit-tokens-minute": "60000",
      "x-ratelimit-remaining-tokens-minute": "59000",
      "x-ratelimit-reset-tokens-minute": "33",
    });
    const r = parseRateLimits(h, "cerebras", NOW);
    expect(r).toContainEqual(expect.objectContaining({ unit: "requests", window: "day", limit: 14400, remaining: 14000 }));
    expect(r).toContainEqual(expect.objectContaining({ unit: "tokens", window: "minute", limit: 60000, remaining: 59000 }));
  });

  it("reads Mistral's token limits per minute and month", () => {
    const h = new Headers({ "x-ratelimitbysize-limit-month": "1000000000", "x-ratelimitbysize-remaining-month": "999000000" });
    expect(parseRateLimits(h, "mistral", NOW)).toEqual([{ unit: "tokens", window: "month", limit: 1e9, remaining: 999e6, resetAt: null, perModel: false }]);
  });

  it("keeps an unstated window as unknown and reads epoch-ms resets", () => {
    const h = new Headers({ "X-RateLimit-Limit": "20", "X-RateLimit-Remaining": "19", "X-RateLimit-Reset": "1762855260000" });
    const [r] = parseRateLimits(h, "openrouter", NOW);
    expect(r).toMatchObject({ unit: "requests", window: "unknown", limit: 20, remaining: 19 });
    expect(r!.resetAt?.getTime()).toBe(1762855260000);
  });

  it("ignores unrelated headers", () => {
    expect(parseRateLimits(new Headers({ "content-type": "text/event-stream" }), "x", NOW)).toEqual([]);
  });

  it("parses reset durations", () => {
    expect(parseResetValue("1h2m", NOW)?.getTime()).toBe(NOW.getTime() + 3_720_000);
    expect(parseResetValue("250ms", NOW)?.getTime()).toBe(NOW.getTime() + 250);
    expect(parseResetValue("", NOW)).toBeNull();
  });
});

describe("modelKey", () => {
  it("gives the same model one name across providers", () => {
    expect(modelKey("meta-llama/llama-3.3-70b-instruct:free")).toBe("llama-3.3-70b");
    expect(modelKey("llama-3.3-70b-versatile")).toBe("llama-3.3-70b");
    expect(modelKey("@cf/meta/llama-3.3-70b-instruct-fp8-fast")).toBe("llama-3.3-70b");
    expect(modelKey("google/gemma-3-27b-it")).toBe("gemma-3-27b");
  });

  it("never merges different models", () => {
    expect(modelKey("grok-4-fast")).not.toBe(modelKey("grok-4"));
    expect(modelKey("deepseek-chat")).not.toBe(modelKey("deepseek-reasoner"));
    expect(modelKey("llama-3.1-8b-instant")).not.toBe(modelKey("llama-3.1-70b-instruct"));
  });
});

describe("providerCost", () => {
  const paid = { free: false, inputPriceMicros: 3_000_000, outputPriceMicros: 15_000_000 };

  it("prices from the provider's list", () => {
    expect(providerCost(paid, 1000, 500)).toEqual({ status: "KNOWN", inputMicros: 3000, outputMicros: 7500 });
  });

  it("prefers the charge the provider reported, split like the price list", () => {
    expect(providerCost(paid, 1000, 500, 0.021)).toEqual({ status: "KNOWN", inputMicros: 6000, outputMicros: 15000 });
  });

  it("free models and empty requests cost nothing", () => {
    expect(providerCost({ free: true, inputPriceMicros: null, outputPriceMicros: null }, 1000, 500).status).toBe("FREE");
    expect(providerCost(paid, 0, 0).status).toBe("FREE");
  });

  it("a paid model without a price is unknown, not free", () => {
    expect(providerCost({ free: false, inputPriceMicros: null, outputPriceMicros: null }, 10, 10)).toEqual({
      status: "UNKNOWN",
      inputMicros: 0,
      outputMicros: 0,
    });
    expect(providerCost(undefined, 10, 10).status).toBe("UNKNOWN");
  });
});
