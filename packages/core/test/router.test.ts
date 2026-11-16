import { describe, expect, it, vi } from "vitest";
import { classifyFailure, clearBusyModels, openChatStream, type KeyFailure, type KeyCandidate } from "../src/index.ts";
import { collect, key, okStream, route } from "./helpers.ts";

const NOW = new Date("2026-11-10T12:00:00Z");

function setup(responses: Record<string, () => Response | Promise<Response>>) {
  const failures: Array<{ keyId: string; failure: KeyFailure }> = [];
  const calls: string[] = [];
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    const apiKey = auth.replace("Bearer ", "");
    calls.push(apiKey);
    const responder = responses[apiKey];
    if (!responder) throw new Error(`no response configured for ${apiKey}`);
    return responder();
  });
  return {
    failures,
    calls,
    options: {
      decryptKey: async (k: KeyCandidate) => k.encryptedKey.replace("enc-", ""),
      reporter: { failure: (k: KeyCandidate, failure: KeyFailure) => void failures.push({ keyId: k.id, failure }) },
      fetch: fetchMock as unknown as typeof fetch,
      now: () => NOW,
      random: () => 0, // always pick the first available key
      request: { messages: [{ role: "user" as const, content: "hi" }] },
    },
  };
}

// OpenRouter's 429s, as they come: one model's host busy, the account's per-minute limit, the free daily cap.
const UPSTREAM_BUSY =
  '{"error":{"message":"Provider returned error","code":429,"metadata":{"raw":"google/gemma-4-31b-it:free is temporarily rate-limited upstream. Please retry shortly, or add your own key","provider_name":"Google AI Studio"}}}';
const PER_MINUTE = '{"error":{"message":"Rate limit exceeded: free-models-per-min. ","code":429,"metadata":{"headers":{"X-RateLimit-Limit":"20"}}}}';
const PER_DAY = '{"error":{"message":"Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day","code":429}}';

describe("a model busy upstream", () => {
  it("is told apart from the key's own limits", () => {
    expect(classifyFailure(429, UPSTREAM_BUSY)).toBe("model_busy");
    expect(classifyFailure(429, PER_MINUTE)).toBe("rate_limited");
    expect(classifyFailure(429, PER_DAY)).toBe("quota");
  });

  it("doesn't rest the key: the next model on the same key answers, and the busy one goes last for a while", async () => {
    clearBusyModels();
    const asked: string[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const model = (JSON.parse(String(init?.body)) as { model: string }).model;
      asked.push(model);
      return model === "gemma" ? new Response(UPSTREAM_BUSY, { status: 429 }) : okStream("hi");
    });
    const shared = key("or1"); // one OpenRouter key for every model, as in a free setup
    const failures: KeyFailure[] = [];
    const options = {
      decryptKey: async (k: KeyCandidate) => k.encryptedKey,
      reporter: { failure: (_k: KeyCandidate, f: KeyFailure) => void failures.push(f) },
      fetch: fetchMock as unknown as typeof fetch,
      now: () => NOW,
      random: () => 0,
      request: { messages: [{ role: "user" as const, content: "hi" }] },
    };
    const routes = () => [
      route("g", [shared], { providerId: "openrouter", upstreamModel: "gemma" }),
      route("n", [shared], { providerId: "openrouter", upstreamModel: "nemotron" }),
    ];

    const first = await openChatStream({ ...options, routes: routes() });
    expect(first.ok && first.route.upstreamModel).toBe("nemotron");
    expect(asked).toEqual(["gemma", "nemotron"]);
    expect(first.attempts.map((a) => a.kind)).toEqual(["model_busy", "ok"]);
    expect(failures).toEqual([]); // nothing reported against the key
    expect(shared.cooldownUntil).toBeNull();
    expect(shared.consecutiveFailures).toBe(0);

    asked.length = 0;
    const second = await openChatStream({ ...options, routes: routes() });
    expect(second.ok).toBe(true);
    expect(asked).toEqual(["nemotron"]); // the busy model waits its turn
    clearBusyModels();
  });
});

describe("openChatStream", () => {
  it("streams from the first healthy key", async () => {
    const { options, calls } = setup({ a1: () => okStream("hello world") });
    const result = await openChatStream({ ...options, routes: [route("a", [key("a1")])] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const events = await collect(result.events);
    expect(
      events
        .filter((e) => e.type === "text")
        .map((e) => (e as { text: string }).text)
        .join(""),
    ).toBe("hello world");
    expect(events.at(-1)).toEqual({ type: "usage", inputTokens: 10, outputTokens: 5 });
    expect(calls).toEqual(["a1"]);
  });

  it("rests a rate-limited key and moves to the next key on the same provider", async () => {
    const { options, failures, calls } = setup({
      a1: () => new Response('{"error":"slow down"}', { status: 429, headers: { "retry-after": "20" } }),
      a2: () => okStream("ok"),
    });
    const k1 = key("a1");
    const result = await openChatStream({ ...options, routes: [route("a", [k1, key("a2")])] });
    expect(result.ok && result.key.id).toBe("a2");
    expect(calls).toEqual(["a1", "a2"]);
    expect(failures[0]).toMatchObject({ keyId: "a1", failure: { kind: "rate_limited", cooldownMs: 20_000 } });
    expect(k1.cooldownUntil?.getTime()).toBe(NOW.getTime() + 20_000);
  });

  it("treats a 429 that mentions quota as quota (long rest)", async () => {
    const { options, failures } = setup({
      a1: () => new Response('{"error":{"message":"You exceeded your current quota"}}', { status: 429 }),
      a2: () => okStream("ok"),
    });
    await openChatStream({ ...options, routes: [route("a", [key("a1"), key("a2")])] });
    expect(failures[0]?.failure).toMatchObject({ kind: "quota", cooldownMs: 3_600_000 });
  });

  it("takes a revoked key out of the pool", async () => {
    const { options, failures } = setup({
      a1: () => new Response("invalid api key", { status: 401 }),
      a2: () => okStream("ok"),
    });
    const k1 = key("a1");
    const result = await openChatStream({ ...options, routes: [route("a", [k1, key("a2")])] });
    expect(result.ok).toBe(true);
    expect(failures[0]?.failure.kind).toBe("auth");
    expect(k1.cooldownUntil!.getTime()).toBeGreaterThan(NOW.getTime() + 1e12);
  });

  it("treats a 403 for one model as that model being off-limits for the key, not a bad key", async () => {
    const { options, failures, calls } = setup({
      a1: () => new Response('{"status":403,"title":"Forbidden","detail":"Authorization failed"}', { status: 403 }),
      a2: () => okStream("ok"),
    });
    const unavailable: string[] = [];
    const k1 = key("a1");
    const result = await openChatStream({
      ...options,
      reporter: { ...options.reporter, modelUnavailable: (k: KeyCandidate) => void unavailable.push(k.id) },
      routes: [route("a", [k1, key("a2")])],
    });
    expect(result.ok).toBe(true);
    expect(calls).toEqual(["a1", "a2"]); // another key may have access
    expect(unavailable).toEqual(["a1"]);
    expect(failures).toHaveLength(0);
    expect(k1.cooldownUntil).toBeNull();
  });

  it("keeps a keyless connection when one model says it needs a key", async () => {
    const { options, failures } = setup({
      "": () => new Response('{"error":{"message":"Missing API key.","code":"missing_api_key"}}', { status: 401 }),
    });
    const unavailable: string[] = [];
    const anon = { ...key("anon"), encryptedKey: "enc-", keyless: true };
    const result = await openChatStream({
      ...options,
      reporter: { ...options.reporter, modelUnavailable: (k: KeyCandidate) => void unavailable.push(k.id) },
      routes: [route("a", [anon])],
    });
    expect(result.ok).toBe(false);
    expect(unavailable).toEqual(["anon"]); // only this model is off for the connection
    expect(failures).toHaveLength(0);
    expect(anon.cooldownUntil).toBeNull();
  });

  it("still takes a key out of the pool when a 403 says the key is invalid", async () => {
    const { options, failures } = setup({
      a1: () => new Response('{"error":{"message":"API key not valid. Please pass a valid API key."}}', { status: 403 }),
      a2: () => okStream("ok"),
    });
    await openChatStream({ ...options, routes: [route("a", [key("a1"), key("a2")])] });
    expect(failures[0]?.failure.kind).toBe("auth");
  });

  it("treats a retired model (410 Gone) like a missing one", async () => {
    const { options, failures, calls } = setup({
      a1: () => new Response('{"title":"Gone","status":410,"detail":"The model has reached its end of life"}', { status: 410 }),
      b1: () => okStream("ok"),
    });
    const result = await openChatStream({ ...options, routes: [route("a", [key("a1"), key("a2")]), route("b", [key("b1")])] });
    expect(result.ok && result.route.routeId).toBe("b");
    expect(calls).toEqual(["a1", "b1"]);
    expect(failures).toHaveLength(0);
  });

  it("does not punish keys for region blocks and moves to the next provider", async () => {
    const { options, failures, calls } = setup({
      g1: () => new Response('{"error":{"message":"User location is not supported for the API use."}}', { status: 403 }),
      b1: () => okStream("ok"),
    });
    const result = await openChatStream({
      ...options,
      routes: [route("gemini", [key("g1"), key("g2")]), route("b", [key("b1")])],
    });
    expect(result.ok && result.route.routeId).toBe("b");
    expect(calls).toEqual(["g1", "b1"]); // g2 skipped: region is a provider-wide problem
    expect(failures).toHaveLength(0);
  });

  it("fails over to the next provider on a 5xx", async () => {
    const { options, calls } = setup({
      a1: () => new Response("bad gateway", { status: 502 }),
      b1: () => okStream("ok"),
    });
    const result = await openChatStream({ ...options, routes: [route("a", [key("a1"), key("a2")]), route("b", [key("b1")])] });
    expect(result.ok && result.route.routeId).toBe("b");
    expect(calls).toEqual(["a1", "b1"]);
  });

  it("skips keys on cooldown or over their daily limit", async () => {
    const { options, calls } = setup({ a3: () => okStream("ok") });
    const result = await openChatStream({
      ...options,
      routes: [
        route("a", [
          key("a1", { cooldownUntil: new Date(NOW.getTime() + 60_000) }),
          key("a2", { dailyRequestLimit: 100, dayRequests: 100, dayStartedAt: new Date(NOW.getTime() - 3_600_000) }),
          key("a3"),
        ]),
      ],
    });
    expect(result.ok && result.key.id).toBe("a3");
    expect(calls).toEqual(["a3"]);
  });

  it("reports providers_unavailable when nothing works", async () => {
    const { options } = setup({ a1: () => new Response("", { status: 503 }) });
    const result = await openChatStream({ ...options, routes: [route("a", [key("a1")]), route("empty", [])] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("providers_unavailable");
    expect(result.attempts).toHaveLength(1);
  });

  it("reports bad_request when every provider rejects the request itself", async () => {
    const { options } = setup({
      a1: () => new Response("context too long", { status: 400 }),
      b1: () => new Response("context too long", { status: 400 }),
    });
    const result = await openChatStream({ ...options, routes: [route("a", [key("a1")]), route("b", [key("b1")])] });
    expect(!result.ok && result.error.code).toBe("bad_request");
  });

  it("stops after maxAttempts", async () => {
    const limited = () => new Response("", { status: 429 });
    const { options, calls } = setup({ a1: limited, a2: limited, a3: limited, b1: limited });
    await openChatStream({
      ...options,
      maxAttempts: 2,
      routes: [route("a", [key("a1"), key("a2"), key("a3")]), route("b", [key("b1")])],
    });
    expect(calls).toEqual(["a1", "a2"]);
  });

  it("times out a provider that never answers and tries the next one", async () => {
    const { options, calls } = setup({ b1: () => okStream("ok") });
    const hangingFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("slow")) {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }
      return (options.fetch as typeof fetch)(url, init);
    });
    const result = await openChatStream({
      ...options,
      fetch: hangingFetch as unknown as typeof fetch,
      connectTimeoutMs: 20,
      routes: [route("slow", [key("s1")]), route("b", [key("b1")])],
    });
    expect(result.ok && result.route.routeId).toBe("b");
    expect(result.attempts[0]?.kind).toBe("timeout");
    expect(calls).toEqual(["b1"]);
  });
});
