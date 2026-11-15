/**
 * Reads the rate-limit headers providers send with their replies, so the dashboard can show
 * what a connection is allowed without making any extra calls.
 *
 * Header names differ by provider:
 *   - OpenAI / Groq style:  x-ratelimit-limit-requests, x-ratelimit-remaining-tokens, x-ratelimit-reset-tokens
 *   - Cerebras style:       x-ratelimit-limit-requests-day, x-ratelimit-remaining-tokens-minute
 *   - Mistral style:        x-ratelimitbysize-limit-minute, x-ratelimitbysize-remaining-month (tokens)
 *   - Plain / IETF draft:   x-ratelimit-limit, ratelimit-remaining, ratelimit-reset (requests)
 * When a header doesn't say its window, the window is "unknown" unless the provider documents it
 * (see DOCUMENTED_WINDOWS). Unknown windows are shown but never added into totals.
 */

export type QuotaUnit = "requests" | "tokens" | "usd";
export type QuotaWindow = "minute" | "hour" | "day" | "month" | "total" | "unknown";

export interface RateLimitReading {
  unit: QuotaUnit;
  window: QuotaWindow;
  limit: number | null;
  remaining: number | null;
  resetAt: Date | null;
  /** The provider applies this limit per model, not to the whole account. */
  perModel: boolean;
}

/** Windows providers document for their unsuffixed headers. */
const DOCUMENTED_WINDOWS: Record<string, Partial<Record<"requests" | "tokens", QuotaWindow>>> = {
  groq: { requests: "day", tokens: "minute" }, // Groq: limit-requests = RPD, limit-tokens = TPM
  openai: { requests: "minute", tokens: "minute" },
};

/** Providers whose limits are per model (each model has its own allowance on the same key). */
const PER_MODEL_PROVIDERS = new Set(["groq", "cerebras", "github", "gemini", "google"]);

const WINDOWS = new Set<QuotaWindow>(["minute", "hour", "day", "month"]);

/** "2m59.56s", "7.66s", "1h2m", "250ms", "60" (seconds), an epoch in s or ms, or an HTTP date. */
export function parseResetValue(value: string, now: Date): Date | null {
  const v = value.trim();
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    if (n > 1e12) return new Date(n); // epoch ms
    if (n > 1e9) return new Date(n * 1000); // epoch seconds
    return new Date(now.getTime() + n * 1000); // seconds from now
  }
  const duration = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/.exec(v);
  if (duration && duration.slice(1).some(Boolean)) {
    const [, h, m, s, ms] = duration;
    const total = Number(h ?? 0) * 3_600_000 + Number(m ?? 0) * 60_000 + Number(s ?? 0) * 1000 + Number(ms ?? 0);
    return new Date(now.getTime() + total);
  }
  const date = Date.parse(v);
  return Number.isNaN(date) ? null : new Date(date);
}

type Field = "limit" | "remaining" | "reset";

/** Every rate-limit reading in a provider's response headers. */
export function parseRateLimits(headers: Headers, providerId: string, now = new Date()): RateLimitReading[] {
  const found = new Map<string, { unit: QuotaUnit; window: QuotaWindow; limit?: number; remaining?: number; reset?: Date | null }>();
  const documented = DOCUMENTED_WINDOWS[providerId] ?? {};

  const put = (unit: QuotaUnit, window: QuotaWindow, field: Field, raw: string) => {
    const key = `${unit}:${window}`;
    const entry = found.get(key) ?? { unit, window };
    if (field === "reset") entry.reset = parseResetValue(raw, now);
    else {
      const n = Number(raw.trim());
      if (!Number.isFinite(n)) return;
      entry[field] = n;
    }
    found.set(key, entry);
  };

  headers.forEach((raw, rawName) => {
    const name = rawName.toLowerCase();
    // x-ratelimit-limit-requests[-day], x-ratelimit-remaining-tokens[-minute]…
    let m = /^x-ratelimit-(limit|remaining|reset)-(requests|tokens)(?:-(minute|hour|day|month))?$/.exec(name);
    if (m) {
      const unit = m[2] as "requests" | "tokens";
      const window = (m[3] as QuotaWindow | undefined) ?? documented[unit] ?? "unknown";
      put(unit, window, m[1] as Field, raw);
      return;
    }
    // Mistral: x-ratelimitbysize-limit-minute / -month (tokens)
    m = /^x-ratelimitbysize-(limit|remaining|reset)-(minute|hour|day|month)$/.exec(name);
    if (m) {
      put("tokens", m[2] as QuotaWindow, m[1] as Field, raw);
      return;
    }
    // Plain: x-ratelimit-limit, ratelimit-remaining… (requests, window not stated)
    m = /^(?:x-)?ratelimit-(limit|remaining|reset)$/.exec(name);
    if (m) put("requests", documented.requests ?? "unknown", m[1] as Field, raw);
  });

  const perModel = PER_MODEL_PROVIDERS.has(providerId);
  return [...found.values()]
    .filter((e) => e.limit !== undefined || e.remaining !== undefined)
    .map((e) => ({
      unit: e.unit,
      window: WINDOWS.has(e.window) ? e.window : "unknown",
      limit: e.limit ?? null,
      remaining: e.remaining ?? null,
      resetAt: e.reset ?? null,
      perModel,
    }));
}
