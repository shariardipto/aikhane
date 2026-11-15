/**
 * Provider-reported limits for each connection: rate-limit headers seen on real chats (no extra
 * calls) and account balances from the few providers with a balance endpoint (checked hourly).
 */
import { decryptSecret, importEncryptionKey, type RateLimitReading } from "@repo/core";
import type { PrismaClient } from "@repo/db";

/** Saves the latest readings for a connection (one row per unit + window, per model when the limit is per model). */
export async function saveQuotaReadings(
  prisma: PrismaClient,
  reading: { keyId: string; providerId: string; providerModelId: string | null; limits: RateLimitReading[] },
  now = new Date(),
) {
  for (const l of reading.limits) {
    const scope = l.perModel && reading.providerModelId ? reading.providerModelId : "";
    const data = {
      providerId: reading.providerId,
      limit: l.limit,
      remaining: l.remaining,
      resetAt: l.resetAt,
      source: "headers",
      observedAt: now,
    };
    await prisma.quotaSnapshot.upsert({
      where: { keyId_providerModelId_unit_window: { keyId: reading.keyId, providerModelId: scope, unit: l.unit, window: l.window } },
      create: { keyId: reading.keyId, providerModelId: scope, unit: l.unit, window: l.window, ...data },
      update: data,
    });
  }
}

interface BalanceReading {
  limit: number | null;
  remaining: number | null;
}

/** Balance endpoints that don't use any quota. Amounts are USD. */
const BALANCE_CHECKS: Record<string, (baseUrl: string, apiKey: string, f: typeof fetch) => Promise<BalanceReading | null>> = {
  // OpenRouter: the key's own spending limit, else the account's credits.
  async openrouter(baseUrl, apiKey, f) {
    const headers = { authorization: `Bearer ${apiKey}` };
    const key = await f(`${baseUrl.replace(/\/$/, "")}/key`, { headers });
    if (key.ok) {
      const body = (await key.json()) as { data?: { limit?: number | null; limit_remaining?: number | null; usage?: number } };
      const d = body.data;
      if (d && typeof d.limit === "number") return { limit: d.limit, remaining: d.limit_remaining ?? Math.max(0, d.limit - (d.usage ?? 0)) };
    }
    const credits = await f(`${baseUrl.replace(/\/$/, "")}/credits`, { headers });
    if (!credits.ok) return null;
    const c = ((await credits.json()) as { data?: { total_credits?: number; total_usage?: number } }).data;
    if (typeof c?.total_credits !== "number") return null;
    return { limit: c.total_credits, remaining: Math.max(0, c.total_credits - (c.total_usage ?? 0)) };
  },
  // DeepSeek: prepaid balance (USD accounts only).
  async deepseek(_baseUrl, apiKey, f) {
    const res = await f("https://api.deepseek.com/user/balance", { headers: { authorization: `Bearer ${apiKey}` } });
    if (!res.ok) return null;
    const body = (await res.json()) as { balance_infos?: Array<{ currency?: string; total_balance?: string }> };
    const usd = body.balance_infos?.find((b) => b.currency === "USD");
    return usd?.total_balance !== undefined ? { limit: null, remaining: Number(usd.total_balance) } : null;
  },
};

/** Checks account balances for connections whose provider has a balance endpoint. */
export async function checkBalances(prisma: PrismaClient, encryptionKey: string, now = new Date(), f: typeof fetch = fetch) {
  const keys = await prisma.providerKey.findMany({
    where: { status: "ACTIVE", keyless: false, providerId: { in: Object.keys(BALANCE_CHECKS) }, provider: { enabled: true } },
    select: { id: true, providerId: true, encryptedKey: true, provider: { select: { baseUrl: true } } },
  });
  if (!keys.length) return 0;
  const crypto = await importEncryptionKey(encryptionKey);
  let saved = 0;
  for (const k of keys) {
    try {
      const reading = await BALANCE_CHECKS[k.providerId]!(k.provider.baseUrl, await decryptSecret(crypto, k.encryptedKey), f);
      if (!reading) continue;
      const data = { providerId: k.providerId, limit: reading.limit, remaining: reading.remaining, resetAt: null, source: "balance", observedAt: now };
      await prisma.quotaSnapshot.upsert({
        where: { keyId_providerModelId_unit_window: { keyId: k.id, providerModelId: "", unit: "usd", window: "total" } },
        create: { keyId: k.id, providerModelId: "", unit: "usd", window: "total", ...data },
        update: data,
      });
      saved++;
    } catch (err) {
      console.warn(`balance check failed for ${k.providerId}:`, err instanceof Error ? err.message : err);
    }
  }
  return saved;
}
