/**
 * Key pool logic: which key to use next, how to read a provider's error,
 * and how long to rest a key after it fails.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export interface KeyCandidate {
  id: string;
  encryptedKey: string;
  weight: number;
  cooldownUntil: Date | null;
  dailyRequestLimit: number | null;
  dayStartedAt: Date | null;
  dayRequests: number;
  consecutiveFailures: number;
  /** A connection used without an API key (anonymous tier): "needs a key" refers to that model, not this connection. */
  keyless?: boolean;
}

export type FailureKind =
  | "rate_limited" // 429: slow down, try another key
  | "model_busy" // 429 for one model only (OpenRouter: "…is temporarily rate-limited upstream"): the key is fine, try the next model
  | "quota" // daily/monthly quota or credits used up: rest the key longer
  | "auth" // key revoked, banned or wrong: take it out of the pool
  | "region" // provider refuses requests from this server's location (not the key's fault)
  | "not_found" // model doesn't exist (404) or has been retired (410) on this provider: try the next route
  | "forbidden" // 403: this key's account may not use this model; other keys and models still work
  | "bad_request" // request itself is invalid (e.g. too long): try the next route, no penalty
  | "server" // provider 5xx
  | "network"
  | "timeout";

export interface KeyFailure {
  kind: FailureKind;
  status?: number;
  message: string;
  /** How long to rest the key. Undefined = no cooldown. */
  cooldownMs?: number;
}

export function isKeyAvailable(key: KeyCandidate, now: Date): boolean {
  if (key.cooldownUntil && key.cooldownUntil.getTime() > now.getTime()) return false;
  if (key.dailyRequestLimit != null && key.dayStartedAt && now.getTime() - key.dayStartedAt.getTime() < DAY_MS && key.dayRequests >= key.dailyRequestLimit) {
    return false;
  }
  return true;
}

/** Weighted random choice among keys that are available and not yet tried. */
export function pickKey(keys: readonly KeyCandidate[], now: Date, random: () => number, exclude: ReadonlySet<string>): KeyCandidate | undefined {
  const pool = keys.filter((k) => !exclude.has(k.id) && isKeyAvailable(k, now));
  if (pool.length === 0) return undefined;
  const total = pool.reduce((sum, k) => sum + Math.max(1, k.weight), 0);
  let r = random() * total;
  for (const key of pool) {
    r -= Math.max(1, key.weight);
    if (r < 0) return key;
  }
  return pool[pool.length - 1];
}

const QUOTA_PATTERN = /quota|insufficient_quota|billing|credits|exhausted|per[ -]day|daily limit/i;
/**
 * A 429 about one model's upstream host, not this key's account (OpenRouter passes these on with the host's name).
 * Every key would get it for that model, and the key still serves every other model.
 */
const MODEL_BUSY_PATTERN = /rate-limited upstream|"provider_name"/i;
/** A 403 that means the key itself is bad, not just refused for one model. */
const KEY_INVALID_PATTERN =
  /invalid[ _-]?api[ _-]?key|api key (is )?(not valid|invalid)|incorrect api key|unauthenticated|authentication failed|revoked|suspended|banned|deactivated|disabled (api )?key|key (is )?(expired|disabled)/i;
const REGION_PATTERN = /location is not supported|not available in your (country|region)|unsupported_country|unsupported region/i;

export function classifyFailure(status: number, bodyText: string): FailureKind {
  if (status === 429) return QUOTA_PATTERN.test(bodyText) ? "quota" : MODEL_BUSY_PATTERN.test(bodyText) ? "model_busy" : "rate_limited";
  if (status === 402) return "quota";
  if (status === 401) return "auth";
  if (status === 403) return REGION_PATTERN.test(bodyText) ? "region" : KEY_INVALID_PATTERN.test(bodyText) ? "auth" : "forbidden";
  if (status === 404 || status === 410) return "not_found";
  if (status === 408) return "timeout";
  if (status >= 500) return "server";
  return "bad_request";
}

/** Failures that are the key's fault (or the provider's) and should rest the key. */
export function penalizesKey(kind: FailureKind): boolean {
  return kind !== "not_found" && kind !== "forbidden" && kind !== "bad_request" && kind !== "region" && kind !== "model_busy";
}

/** Failures worth retrying on another key of the same provider. */
export function retrySameRoute(kind: FailureKind): boolean {
  return kind === "rate_limited" || kind === "quota" || kind === "auth" || kind === "forbidden";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Parses Retry-After as seconds or an HTTP date. */
export function parseRetryAfter(header: string | null, now: Date): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - now.getTime());
  return undefined;
}

export function cooldownFor(kind: FailureKind, retryAfterMs: number | undefined, consecutiveFailures: number): number | undefined {
  switch (kind) {
    case "rate_limited": {
      if (retryAfterMs !== undefined) return Math.min(Math.max(retryAfterMs, 1000), HOUR);
      // 1m, 2m, 4m ... capped at 1h when a key keeps failing
      return Math.min(MINUTE * 2 ** Math.min(consecutiveFailures, 6), HOUR);
    }
    case "quota":
      return HOUR;
    case "server":
    case "network":
    case "timeout":
      return 30_000;
    default:
      return undefined; // auth is handled by disabling the key; others aren't the key's fault
  }
}
