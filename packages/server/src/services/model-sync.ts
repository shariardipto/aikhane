/**
 * Model discovery: asks each connection (API key) of a provider for its /models list and keeps
 * the discovered models (ProviderModel) and which key can see which model (ProviderKeyModel)
 * in step. New models land unassigned ("Not in use"); nothing is assigned automatically.
 */
import {
  authHeader,
  decryptSecret,
  estimateSize,
  importEncryptionKey,
  looksVision,
  parseModelList,
  referenceFor,
  resolveEndpoint,
  type DiscoveredModel,
} from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { toHeaders } from "./key-store.ts";

export interface SyncResult {
  providerId: string;
  keysChecked: number;
  keysFailed: number;
  models: number;
  added: number;
  missing: number;
  errors: string[];
}

const FETCH_TIMEOUT_MS = 20_000;
const usdPerMToMicros = (v: number | null) => (v === null ? null : Math.round(v * 1_000_000));

/** Lists one connection's models. Throws with a readable message on failure. */
export async function listConnectionModels(
  provider: { name: string; baseUrl: string; modelsUrl: string | null; extraHeaders: unknown },
  apiKey: string,
  doFetch: typeof fetch = fetch,
): Promise<DiscoveredModel[]> {
  const target = resolveEndpoint(provider.modelsUrl ?? provider.baseUrl, apiKey);
  const url = provider.modelsUrl ? target.baseUrl : `${target.baseUrl}/models`;
  let res: Response;
  try {
    res = await doFetch(url, { headers: { ...authHeader(target.apiKey), ...toHeaders(provider.extraHeaders) }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (err) {
    throw new Error(`Couldn't reach ${provider.name}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    throw new Error(`${provider.name} answered HTTP ${res.status}${text ? `: ${text}` : ""}`);
  }
  const models = parseModelList(await res.json().catch(() => null));
  if (!models.length) throw new Error(`${provider.name} listed no chat models for this connection.`);
  return models;
}

/** Everything we store about a model, with where each fact came from. */
function describe(providerId: string, providerAccess: "FREE" | "PAID" | "BOTH", m: DiscoveredModel) {
  const ref = referenceFor(providerId, m.upstreamId);
  const estimatedSize = estimateSize(m.upstreamId);
  const visionGuess = m.vision === null && looksVision(m.upstreamId);
  return {
    displayName: m.displayName,
    ownedBy: m.ownedBy,
    contextWindow: m.contextWindow ?? ref?.contextWindow ?? null,
    maxOutput: m.maxOutput,
    inputPriceMicros: usdPerMToMicros(m.inputPricePerM),
    outputPriceMicros: usdPerMToMicros(m.outputPricePerM),
    // Per model when the provider says (price 0 / ":free"); otherwise the provider's own label.
    access: m.free === true ? ("FREE" as const) : m.free === false ? ("PAID" as const) : providerAccess === "BOTH" ? ("UNKNOWN" as const) : providerAccess,
    vision: m.vision ?? visionGuess,
    tools: m.tools ?? false,
    moderated: m.moderated,
    sizeTier: ref?.size ?? estimatedSize,
    intelligenceRank: ref?.intelligenceRank ?? null,
    speedRank: ref?.speedRank ?? null,
    sources: {
      context: m.contextWindow !== null ? "provider" : ref?.contextWindow ? "catalog" : null,
      price: m.inputPricePerM !== null || m.outputPricePerM !== null ? "provider" : null,
      access: m.free !== null ? "provider" : "provider-label",
      vision: m.vision !== null ? "provider" : visionGuess ? "estimated" : null,
      tier: ref?.size ? "catalog" : estimatedSize !== "UNKNOWN" ? "estimated" : null,
      intelligence: ref ? "catalog" : null,
      catalog: ref?.source ?? null,
    },
  };
}

const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

/**
 * Syncs one provider (or one of its keys). Disabled keys are skipped. Returns a summary;
 * per-key failures are recorded on the key and don't stop the other keys.
 */
export async function syncProviderModels(
  prisma: PrismaClient,
  encryptionKeyBase64: string,
  providerId: string,
  opts: { keyId?: string; fetch?: typeof fetch; now?: Date } = {},
): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const provider = await prisma.provider.findUnique({
    where: { id: providerId },
    include: { keys: { where: { status: { not: "DISABLED" }, ...(opts.keyId ? { id: opts.keyId } : {}) }, orderBy: { createdAt: "asc" } } },
  });
  if (!provider) throw new Error(`Unknown provider "${providerId}".`);
  const result: SyncResult = { providerId, keysChecked: 0, keysFailed: 0, models: 0, added: 0, missing: 0, errors: [] };
  if (!provider.keys.length) {
    result.errors.push("No connection to sync: add an API key (or connect without a key) first.");
    return result;
  }

  const encryptionKey = await importEncryptionKey(encryptionKeyBase64);
  const perKey = new Map<string, DiscoveredModel[]>();
  for (const key of provider.keys) {
    result.keysChecked++;
    try {
      const apiKey = await decryptSecret(encryptionKey, key.encryptedKey);
      perKey.set(key.id, await listConnectionModels(provider, apiKey, opts.fetch));
      await prisma.providerKey.update({ where: { id: key.id }, data: { lastSyncedAt: now, lastSyncError: null, modelCount: perKey.get(key.id)!.length } });
    } catch (err) {
      result.keysFailed++;
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      result.errors.push(`${key.label}: ${message}`);
      await prisma.providerKey.update({ where: { id: key.id }, data: { lastSyncedAt: now, lastSyncError: message } });
    }
  }

  // 1. Models: create new ones, refresh the rest. One row per provider + model, whichever key saw it.
  const seen = new Map<string, DiscoveredModel>();
  for (const list of perKey.values()) for (const m of list) if (!seen.has(m.upstreamId)) seen.set(m.upstreamId, m);
  const existing = new Map(
    (await prisma.providerModel.findMany({ where: { providerId }, select: { id: true, upstreamId: true } })).map((m) => [m.upstreamId, m.id]),
  );
  const fresh = [...seen.values()].filter((m) => !existing.has(m.upstreamId));
  if (fresh.length) {
    await prisma.providerModel.createMany({
      data: fresh.map((m) => ({ providerId, upstreamId: m.upstreamId, ...describe(providerId, provider.access, m), firstSeenAt: now, lastSeenAt: now })),
      skipDuplicates: true,
    });
  }
  const known = [...seen.values()].filter((m) => existing.has(m.upstreamId));
  for (const batch of chunks(known, 100)) {
    await prisma.$transaction(
      batch.map((m) =>
        prisma.providerModel.update({
          where: { id: existing.get(m.upstreamId)! },
          data: { ...describe(providerId, provider.access, m), missing: false, lastSeenAt: now },
        }),
      ),
    );
  }
  result.added = fresh.length;
  result.models = seen.size;

  // 2. Which key can see which model.
  const ids = new Map(
    (await prisma.providerModel.findMany({ where: { providerId }, select: { id: true, upstreamId: true } })).map((m) => [m.upstreamId, m.id]),
  );
  for (const [keyId, list] of perKey) {
    const listedIds = list.map((m) => ids.get(m.upstreamId)).filter((id): id is string => Boolean(id));
    await prisma.providerKeyModel.createMany({ data: listedIds.map((providerModelId) => ({ keyId, providerModelId, listed: true })), skipDuplicates: true });
    // Listed again: a model that was only "unavailable" because it had dropped off the list is back.
    await prisma.providerKeyModel.updateMany({
      where: { keyId, providerModelId: { in: listedIds }, listed: false },
      data: { listed: true, status: "UNKNOWN", lastError: null },
    });
    await prisma.providerKeyModel.updateMany({
      where: { keyId, providerModelId: { notIn: listedIds }, listed: true },
      data: { listed: false, status: "UNAVAILABLE", lastError: "Not in this key's model list at the last sync." },
    });
  }

  // 3. A model no key lists any more is "missing" (kept, so assignments and history survive).
  const stillListed = await prisma.providerKeyModel.findMany({
    where: { key: { providerId }, listed: true },
    select: { providerModelId: true },
    distinct: ["providerModelId"],
  });
  const listedSet = stillListed.map((r) => r.providerModelId);
  if (perKey.size) {
    result.missing = (
      await prisma.providerModel.updateMany({ where: { providerId, id: { notIn: listedSet }, missing: false }, data: { missing: true } })
    ).count;
    await prisma.providerModel.updateMany({ where: { providerId, id: { in: listedSet }, missing: true }, data: { missing: false } });
  }

  await prisma.provider.update({
    where: { id: providerId },
    data: { lastSyncedAt: now, lastSyncError: result.keysFailed === result.keysChecked ? (result.errors[0] ?? "Sync failed.").slice(0, 500) : null },
  });
  return result;
}

// ── Key checks and the hourly sync ──

/**
 * Where a key is checked for providers whose model list is public (so listing models proves nothing
 * about the key). Keep in step with `testPath` in apps/admin/shared/catalog.ts (a test checks it).
 */
export const KEY_CHECK_PATHS: Record<string, string> = { openrouter: "/key", xkiro: "/usage" };

export interface KeyCheck {
  ok: boolean;
  status: number | null;
  ms: number;
  message: string;
}

/** Asks the provider whether a key works without using any quota: GET /models, or its own key check. */
export async function checkKey(
  provider: { id: string; baseUrl: string; modelsUrl: string | null; extraHeaders: unknown },
  apiKey: string,
  opts: { testPath?: string; keyless?: boolean; fetch?: typeof fetch } = {},
): Promise<KeyCheck> {
  const testPath = opts.testPath ?? KEY_CHECK_PATHS[provider.id];
  const target = resolveEndpoint(provider.baseUrl, apiKey);
  // The key-check path if there is one; else the model list (its own address for Cohere / Cloudflare).
  const url = testPath || !provider.modelsUrl ? `${target.baseUrl}${testPath ?? "/models"}` : resolveEndpoint(provider.modelsUrl, apiKey).baseUrl;
  const started = Date.now();
  try {
    const res = await (opts.fetch ?? fetch)(url, {
      headers: { ...authHeader(target.apiKey), ...toHeaders(provider.extraHeaders) },
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text().catch(() => "");
    return {
      ok: res.ok,
      status: res.status,
      ms: Date.now() - started,
      message: res.ok
        ? opts.keyless
          ? "The provider answered without a key."
          : "The provider accepted this key."
        : text.slice(0, 300) || `HTTP ${res.status}`,
    };
  } catch (err) {
    return { ok: false, status: null, ms: Date.now() - started, message: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * The hourly job (API Worker cron): keys marked Invalid are checked again, and one the provider now
 * accepts comes back; then every enabled provider's model list is synced. New models still wait under
 * "Not in use" (nothing is assigned automatically); a model no key lists any more is marked missing,
 * and the alerts flag it when it's assigned to a category.
 */
export async function hourlyProviderSync(prisma: PrismaClient, encryptionKeyBase64: string, now = new Date(), doFetch?: typeof fetch) {
  const encryptionKey = await importEncryptionKey(encryptionKeyBase64);
  const invalid = await prisma.providerKey.findMany({
    where: { status: "INVALID", keyless: false, provider: { enabled: true } },
    include: { provider: { select: { id: true, baseUrl: true, modelsUrl: true, extraHeaders: true } } },
  });
  let restored = 0;
  for (const key of invalid) {
    try {
      const result = await checkKey(key.provider, await decryptSecret(encryptionKey, key.encryptedKey), { fetch: doFetch });
      if (!result.ok) continue;
      await prisma.providerKey.update({
        where: { id: key.id },
        data: { status: "ACTIVE", consecutiveFailures: 0, cooldownUntil: null, lastError: null },
      });
      restored++;
    } catch (err) {
      console.warn(`hourly sync: couldn't check key ${key.id}`, err);
    }
  }

  const providers = await prisma.provider.findMany({ where: { enabled: true, keys: { some: { status: { not: "DISABLED" } } } }, select: { id: true } });
  const totals = { providers: providers.length, failed: 0, added: 0, missing: 0, invalidChecked: invalid.length, restored };
  for (const p of providers) {
    try {
      const r = await syncProviderModels(prisma, encryptionKeyBase64, p.id, { now, fetch: doFetch });
      totals.added += r.added;
      totals.missing += r.missing;
      if (r.keysChecked && r.keysFailed === r.keysChecked) totals.failed++;
    } catch (err) {
      totals.failed++;
      console.warn(`hourly sync: ${p.id} failed`, err);
    }
  }
  return totals;
}
