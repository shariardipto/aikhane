import { describe, expect, it } from "vitest";
import { encryptSecret, importEncryptionKey } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { checkKey, hourlyProviderSync, KEY_CHECK_PATHS } from "../src/services/model-sync.ts";

const ENCRYPTION_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const provider = (id: string, extra: Partial<{ baseUrl: string; modelsUrl: string | null }> = {}) => ({
  id,
  baseUrl: extra.baseUrl ?? `https://api.${id}.test/v1`,
  modelsUrl: extra.modelsUrl ?? null,
  extraHeaders: null,
});

/** A fetch that records the URLs asked for and answers with the given status. */
function fakeFetch(status: (url: string) => number) {
  const urls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    const s = status(url);
    return new Response(s === 200 ? "{}" : "nope", { status: s });
  }) as typeof fetch;
  return { f, urls };
}

describe("checkKey", () => {
  it("uses the provider's own key check where the model list is public (OpenRouter: /key)", async () => {
    const { f, urls } = fakeFetch(() => 200);
    const r = await checkKey(provider("openrouter", { baseUrl: "https://openrouter.ai/api/v1" }), "sk-or-1", { fetch: f });
    expect(r.ok).toBe(true);
    expect(urls).toEqual(["https://openrouter.ai/api/v1/key"]);
    expect(KEY_CHECK_PATHS.openrouter).toBe("/key");
  });

  it("asks for the model list elsewhere, or the provider's own models address", async () => {
    const plain = fakeFetch(() => 200);
    await checkKey(provider("groq"), "k", { fetch: plain.f });
    expect(plain.urls).toEqual(["https://api.groq.test/v1/models"]);
    const own = fakeFetch(() => 200);
    await checkKey(provider("cohere", { modelsUrl: "https://api.cohere.test/v1/models?endpoint=chat" }), "k", { fetch: own.f });
    expect(own.urls).toEqual(["https://api.cohere.test/v1/models?endpoint=chat"]);
  });

  it("reports a refused key, and a provider it can't reach, without throwing", async () => {
    const refused = await checkKey(provider("groq"), "bad", { fetch: fakeFetch(() => 401).f });
    expect(refused).toMatchObject({ ok: false, status: 401, message: "nope" });
    const down = await checkKey(provider("groq"), "k", {
      fetch: (async () => {
        throw new Error("connect ECONNREFUSED");
      }) as typeof fetch,
    });
    expect(down).toMatchObject({ ok: false, status: null, message: "connect ECONNREFUSED" });
  });
});

describe("hourlyProviderSync: keys marked Invalid", () => {
  it("brings back a key the provider accepts again and leaves a still-refused one alone", async () => {
    const enc = await importEncryptionKey(ENCRYPTION_KEY);
    const keys = [
      { id: "k-good", encryptedKey: await encryptSecret(enc, "now-works"), provider: provider("groq") },
      { id: "k-bad", encryptedKey: await encryptSecret(enc, "still-bad"), provider: provider("groq") },
    ];
    const updates: Array<{ id: string; data: Record<string, unknown> }> = [];
    const prisma = {
      providerKey: {
        findMany: async () => keys,
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => updates.push({ id: where.id, data }),
      },
      // No provider to sync in this test: only the key checks run.
      provider: { findMany: async () => [] },
    } as unknown as PrismaClient;
    const { f } = fakeFetch(() => 200);
    // The fake decides by key: "still-bad" is refused.
    const byKey = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      return auth.includes("still-bad") ? new Response("invalid key", { status: 401 }) : f(url, init);
    }) as typeof fetch;

    const result = await hourlyProviderSync(prisma, ENCRYPTION_KEY, new Date("2026-11-15T10:00:00Z"), byKey);
    expect(result).toMatchObject({ invalidChecked: 2, restored: 1, providers: 0 });
    expect(updates).toEqual([{ id: "k-good", data: { status: "ACTIVE", consecutiveFailures: 0, cooldownUntil: null, lastError: null } }]);
  });
});
