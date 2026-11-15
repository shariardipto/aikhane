import { DAY_MS, type KeyCandidate, type KeyReporter, type RouteCandidate } from "@repo/core";
import type { PrismaClient } from "@repo/db";

/**
 * Loads a model's routes with each provider's active keys, ready for the router.
 * A key is left out of a route when its account can't serve that model: the model isn't in the
 * key's /models list, or the provider answered "not found" for it (see ProviderKeyModel).
 * With `vision`, only routes to models that read images.
 */
export async function loadRoutes(prisma: PrismaClient, modelId: string, opts: { vision?: boolean } = {}): Promise<RouteCandidate[]> {
  const rows = await prisma.modelRoute.findMany({
    where: { modelId, enabled: true, provider: { enabled: true }, ...(opts.vision ? { providerModel: { vision: true } } : {}) },
    orderBy: { priority: "asc" },
    include: {
      provider: { include: { keys: { where: { status: "ACTIVE" } } } },
      providerModel: {
        select: {
          access: true,
          inputPriceMicros: true,
          outputPriceMicros: true,
          connections: { where: { OR: [{ listed: false }, { status: "UNAVAILABLE" }] }, select: { keyId: true } },
        },
      },
    },
  });

  // Two routes on the same provider share key objects, so a cooldown applies to both.
  const shared = new Map<string, KeyCandidate>();
  const toCandidate = (k: (typeof rows)[number]["provider"]["keys"][number]): KeyCandidate => {
    let candidate = shared.get(k.id);
    if (!candidate) {
      candidate = {
        id: k.id,
        encryptedKey: k.encryptedKey,
        weight: k.weight,
        cooldownUntil: k.cooldownUntil,
        dailyRequestLimit: k.dailyRequestLimit,
        dayStartedAt: k.dayStartedAt,
        dayRequests: k.dayRequests,
        consecutiveFailures: k.consecutiveFailures,
        keyless: k.keyless,
      };
      shared.set(k.id, candidate);
    }
    return candidate;
  };

  return rows.map((r) => {
    const unusable = new Set(r.providerModel?.connections.map((c) => c.keyId) ?? []);
    return {
      routeId: r.id,
      providerId: r.providerId,
      providerModelId: r.providerModelId,
      baseUrl: r.provider.baseUrl,
      upstreamModel: r.upstreamModel,
      supportsStreamUsage: r.provider.supportsStreamUsage,
      extraHeaders: toHeaders(r.provider.extraHeaders),
      pricing: {
        free: r.provider.access === "FREE" || r.providerModel?.access === "FREE" || r.upstreamModel.endsWith(":free"),
        inputPriceMicros: r.providerModel?.inputPriceMicros ?? null,
        outputPriceMicros: r.providerModel?.outputPriceMicros ?? null,
      },
      bangla: r.bangla,
      keys: r.provider.keys.filter((k) => !unusable.has(k.id)).map(toCandidate),
    };
  });
}

export function toHeaders(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/** Saves key failures: rests the key, or marks it INVALID when the provider rejects it. */
export function keyReporter(prisma: PrismaClient, now: () => Date = () => new Date()): KeyReporter {
  return {
    async failure(key, failure) {
      const lastError = `${failure.kind}${failure.status ? ` (${failure.status})` : ""}: ${failure.message}`.slice(0, 500);
      await prisma.providerKey.update({
        where: { id: key.id },
        data:
          failure.kind === "auth"
            ? { status: "INVALID", lastError, consecutiveFailures: { increment: 1 } }
            : {
                lastError,
                consecutiveFailures: { increment: 1 },
                cooldownUntil: failure.cooldownMs !== undefined ? new Date(now().getTime() + failure.cooldownMs) : undefined,
              },
      });
    },
    async modelUnavailable(key, route, failure) {
      if (!route.providerModelId) return;
      const data = {
        status: "UNAVAILABLE" as const,
        lastCheckedAt: now(),
        lastError: `Provider said ${failure.status ?? "404"}: ${failure.message}`.slice(0, 500),
      };
      await prisma.providerKeyModel.upsert({
        where: { keyId_providerModelId: { keyId: key.id, providerModelId: route.providerModelId } },
        create: { keyId: key.id, providerModelId: route.providerModelId, listed: true, ...data },
        update: data,
      });
    },
  };
}

/** A served request: the key is healthy, and so is this key's connection to the model. */
export async function recordKeySuccess(
  prisma: PrismaClient,
  key: KeyCandidate,
  tokens: number,
  now: Date,
  served?: { providerModelId?: string | null; latencyMs?: number },
) {
  const newDay = !key.dayStartedAt || now.getTime() - key.dayStartedAt.getTime() >= DAY_MS;
  await prisma.providerKey.update({
    where: { id: key.id },
    data: {
      lastUsedAt: now,
      totalRequests: { increment: 1 },
      totalTokens: { increment: BigInt(tokens) },
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastError: null,
      ...(newDay ? { dayStartedAt: now, dayRequests: 1 } : { dayRequests: { increment: 1 } }),
    },
  });
  if (served?.providerModelId) {
    const data = { status: "OK" as const, lastCheckedAt: now, lastLatencyMs: served.latencyMs ?? null, lastError: null };
    await prisma.providerKeyModel.upsert({
      where: { keyId_providerModelId: { keyId: key.id, providerModelId: served.providerModelId } },
      create: { keyId: key.id, providerModelId: served.providerModelId, listed: true, ...data },
      update: data,
    });
  }
}
