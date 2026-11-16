/**
 * The router: walks a model's routes (provider + upstream model, in priority order),
 * picks a healthy key from each provider's pool, and fails over on errors
 * until one provider starts streaming.
 *
 * Failover only happens before streaming starts. Once a provider returns 200,
 * the stream is handed back to the caller.
 */
import {
  classifyFailure,
  cooldownFor,
  parseRetryAfter,
  penalizesKey,
  pickKey,
  retrySameRoute,
  type FailureKind,
  type KeyCandidate,
  type KeyFailure,
} from "./keys.ts";
import { buildChatRequest, parseChatStream, type ChatParams, type StreamEvent } from "./providers/openai-compatible.ts";
import { parseRateLimits, type RateLimitReading } from "./ratelimit.ts";
import type { ProviderPricing } from "./units.ts";

export interface RouteCandidate {
  routeId: string;
  providerId: string;
  /** The discovered model this route serves (null for routes made before model discovery). */
  providerModelId?: string | null;
  baseUrl: string;
  upstreamModel: string;
  supportsStreamUsage: boolean;
  extraHeaders?: Record<string, string>;
  /** How the provider prices this model, for cost reports. */
  pricing?: ProviderPricing;
  /** The admin marked it as writing Bangla well: it answers the category's Bangla and Banglish messages. */
  bangla?: boolean;
  keys: KeyCandidate[];
}

export interface KeyReporter {
  /** Called when a key fails, so the store can rest or disable it. */
  failure(key: KeyCandidate, failure: KeyFailure): Promise<void> | void;
  /** Called when this key's account can't use this route's model (HTTP 403, 404 or 410), so it's skipped next time. */
  modelUnavailable?(key: KeyCandidate, route: RouteCandidate, failure: KeyFailure): Promise<void> | void;
}

export interface AttemptLog {
  routeId: string;
  providerId: string;
  keyId: string;
  providerModelId: string | null;
  upstreamModel: string;
  status: number | null;
  kind: FailureKind | "ok";
  message?: string;
  /** When the call started (epoch ms) and how long until the provider answered. */
  at: number;
  ms: number;
  /** Rate limits the provider reported in its response headers. */
  limits?: RateLimitReading[];
}

export interface OpenChatOptions {
  routes: RouteCandidate[];
  request: ChatParams;
  decryptKey(key: KeyCandidate): Promise<string>;
  reporter: KeyReporter;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  now?: () => Date;
  random?: () => number;
  /** Total upstream calls allowed for one user message. */
  maxAttempts?: number;
  /** How many keys to try on one provider before moving to the next route. */
  keysPerRoute?: number;
  /** Max wait for the provider to start responding. */
  connectTimeoutMs?: number;
}

export type OpenChatResult =
  | {
      ok: true;
      route: RouteCandidate;
      key: KeyCandidate;
      attempts: AttemptLog[];
      events: AsyncGenerator<StreamEvent>;
    }
  | {
      ok: false;
      attempts: AttemptLog[];
      error: { code: "providers_unavailable" | "bad_request" | "aborted"; message: string };
    };

/**
 * Models whose upstream host said it's busy (model_busy), until when: they go last for a while instead of being
 * tried first on every request. Per Worker instance and best effort; nothing is skipped, only reordered.
 */
const busyModels = new Map<string, number>();
const busyKey = (r: RouteCandidate) => `${r.providerId}|${r.upstreamModel}`;
const BUSY_MS = 60_000;

/** For tests. */
export function clearBusyModels() {
  busyModels.clear();
}

export async function openChatStream(opts: OpenChatOptions): Promise<OpenChatResult> {
  const now = opts.now ?? (() => new Date());
  const random = opts.random ?? Math.random;
  const doFetch = opts.fetch ?? fetch;
  const maxAttempts = opts.maxAttempts ?? 6;
  const keysPerRoute = opts.keysPerRoute ?? 3;
  const connectTimeoutMs = opts.connectTimeoutMs ?? 30_000;
  const attempts: AttemptLog[] = [];

  const fail = async (key: KeyCandidate, failure: KeyFailure, route: RouteCandidate) => {
    // "Model not found / not allowed" is not the key's fault, but this key can't serve this model: remember that.
    if (failure.kind === "not_found" || failure.kind === "forbidden") await opts.reporter.modelUnavailable?.(key, route, failure);
    if (!penalizesKey(failure.kind)) return;
    // Update the in-memory copy too, so this request doesn't pick the key again.
    key.consecutiveFailures += 1;
    if (failure.cooldownMs !== undefined) key.cooldownUntil = new Date(now().getTime() + failure.cooldownMs);
    if (failure.kind === "auth") key.cooldownUntil = new Date(8.64e15); // out of the pool
    await opts.reporter.failure(key, failure);
  };

  const isBusy = (r: RouteCandidate) => (busyModels.get(busyKey(r)) ?? 0) > now().getTime();
  const routes = [...opts.routes].sort((a, b) => Number(isBusy(a)) - Number(isBusy(b))); // stable: order kept otherwise

  for (const route of routes) {
    const tried = new Set<string>();

    for (let i = 0; i < keysPerRoute; i++) {
      if (attempts.length >= maxAttempts) return giveUp(attempts);
      if (opts.signal?.aborted) return aborted(attempts);

      const key = pickKey(route.keys, now(), random, tried);
      if (!key) break;
      tried.add(key.id);

      const startedAt = Date.now();
      const log = (status: number | null, kind: FailureKind | "ok", message?: string, headers?: Headers) => {
        const limits = headers ? parseRateLimits(headers, route.providerId, now()) : [];
        attempts.push({
          routeId: route.routeId,
          providerId: route.providerId,
          keyId: key.id,
          providerModelId: route.providerModelId ?? null,
          upstreamModel: route.upstreamModel,
          status,
          kind,
          message,
          at: startedAt,
          ms: Date.now() - startedAt,
          ...(limits.length ? { limits } : {}),
        });
      };

      const apiKey = await opts.decryptKey(key);
      const { url, init } = buildChatRequest(
        {
          baseUrl: route.baseUrl,
          apiKey,
          model: route.upstreamModel,
          supportsStreamUsage: route.supportsStreamUsage,
          extraHeaders: route.extraHeaders,
        },
        opts.request,
      );

      const timer = connectTimeout(opts.signal, connectTimeoutMs);
      let res: Response;
      try {
        res = await doFetch(url, { ...init, signal: timer.signal });
      } catch (err) {
        timer.clear();
        if (opts.signal?.aborted) return aborted(attempts);
        const kind: FailureKind = timer.timedOut() ? "timeout" : "network";
        const message = err instanceof Error ? err.message : String(err);
        log(null, kind, message);
        await fail(key, { kind, message, cooldownMs: cooldownFor(kind, undefined, key.consecutiveFailures) }, route);
        break; // the provider itself is unreachable: next route
      }
      timer.clear();

      if (res.ok && res.body) {
        log(res.status, "ok", undefined, res.headers);
        return { ok: true, route, key, attempts, events: parseChatStream(res.body) };
      }

      const text = await res.text().catch(() => "");
      const classified = classifyFailure(res.status, text);
      // Without a key, "a key is required" is about this model; the connection still serves the others.
      const kind: FailureKind = classified === "auth" && key.keyless ? "forbidden" : classified;
      const message = text.slice(0, 300) || `HTTP ${res.status}`;
      log(res.status, kind, message, res.headers);
      await fail(
        key,
        {
          kind,
          status: res.status,
          message,
          cooldownMs: cooldownFor(kind, parseRetryAfter(res.headers.get("retry-after"), now()), key.consecutiveFailures),
        },
        route,
      );

      if (kind === "model_busy") busyModels.set(busyKey(route), now().getTime() + (parseRetryAfter(res.headers.get("retry-after"), now()) ?? BUSY_MS));
      if (!retrySameRoute(kind)) break; // try the next route
    }
  }

  return giveUp(attempts);
}

function giveUp(attempts: AttemptLog[]): OpenChatResult {
  const allBadRequest = attempts.length > 0 && attempts.every((a) => a.kind === "bad_request");
  return allBadRequest
    ? {
        ok: false,
        attempts,
        error: { code: "bad_request", message: attempts[0]?.message ?? "The provider rejected the request." },
      }
    : {
        ok: false,
        attempts,
        error: { code: "providers_unavailable", message: "All providers for this model are busy right now. Try again shortly." },
      };
}

function aborted(attempts: AttemptLog[]): OpenChatResult {
  return { ok: false, attempts, error: { code: "aborted", message: "Request was cancelled." } };
}

/** Aborts the upstream call if headers don't arrive in time. Also follows the caller's signal. */
function connectTimeout(parent: AbortSignal | undefined, ms: number) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`No response from provider within ${ms} ms`));
  }, ms);
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  return { signal, clear: () => clearTimeout(timer), timedOut: () => timedOut };
}
