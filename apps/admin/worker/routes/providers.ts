import { Hono } from "hono";
import { z } from "zod";
import { decryptSecret, encryptSecret, importEncryptionKey, keyHint } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { ApiError, audit, checkKey, listConnectionModels, syncProviderModels, type AppEnv } from "@repo/server";
import { findPreset, PROVIDER_CATALOG, type ProviderPreset } from "../../shared/catalog.ts";
import type { CatalogProvider, KeyTestResult, ProviderDetail, ProviderSummary, SyncSummary } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { countKeys, toAdminKey } from "../serialize.ts";
import { parseBody } from "../validate.ts";

const ACCESS = z.enum(["FREE", "PAID", "BOTH"]);
const KEY_MODE = z.enum(["REQUIRED", "OPTIONAL", "NONE"]);

const ProviderCreate = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,40}$/, "Use 2–40 lowercase letters, numbers or dashes."),
  name: z.string().trim().min(1).max(80),
  baseUrl: z.url(),
  access: ACCESS.default("FREE"),
  keyMode: KEY_MODE.default("REQUIRED"),
  supportsStreamUsage: z.boolean().default(true),
  notes: z.string().max(1000).nullable().optional(),
});
const ProviderUpdate = ProviderCreate.omit({ id: true })
  .partial()
  .extend({ enabled: z.boolean().optional(), keyUrl: z.url().max(300).nullable().optional() });

const KeysCreate = z.object({
  keys: z.array(z.string().trim().min(8, "That doesn't look like an API key.").max(500)).min(1).max(500),
  label: z.string().trim().min(1).max(80),
  weight: z.number().int().min(1).max(100).default(1),
  dailyRequestLimit: z.number().int().min(1).nullable().default(null),
});
const KeyUpdate = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  weight: z.number().int().min(1).max(100).optional(),
  dailyRequestLimit: z.number().int().min(1).nullable().optional(),
  dailyTokenLimit: z.number().int().min(1).nullable().optional(),
  monthlyTokenLimit: z.number().int().min(1).nullable().optional(),
  unlimited: z.boolean().optional(),
  quotaGroup: z
    .string()
    .trim()
    .max(60)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  status: z.enum(["ACTIVE", "DISABLED"]).optional(),
  /** Clears cooldown, failure count and last error (and brings an INVALID key back). */
  reset: z.boolean().optional(),
});

const body = parseBody;
const UPPER = { free: "FREE", paid: "PAID", both: "BOTH", required: "REQUIRED", optional: "OPTIONAL", none: "NONE" } as const;

/** Provider row values from a catalog entry. Never taken from the request. */
export function presetData(p: ProviderPreset) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    access: UPPER[p.access],
    keyMode: UPPER[p.keyMode],
    isPaid: p.access === "paid",
    keyUrl: p.keyUrl,
    modelsUrl: p.modelsUrl ?? null,
    extraHeaders: p.extraHeaders ?? undefined,
    supportsStreamUsage: p.supportsStreamUsage ?? true,
    notes: p.note ?? null,
  };
}

export const toCatalogProvider = (p: ProviderPreset): CatalogProvider => ({
  id: p.id,
  name: p.name,
  access: UPPER[p.access],
  keyMode: UPPER[p.keyMode],
  keyUrl: p.keyUrl,
  note: p.note ?? null,
  caveat: p.caveat ?? null,
  keyFormat: p.keyFormat ?? null,
  keyPlaceholder: p.keyPlaceholder ?? null,
});

/** The provider for a catalog id, created from the catalog the first time. */
export async function ensureCatalogProvider(prisma: PrismaClient, adminId: string, platform: string) {
  const existing = await prisma.provider.findUnique({ where: { id: platform } });
  if (existing) return { provider: existing, created: false };
  const preset = findPreset(platform);
  if (!preset) throw new ApiError(400, "bad_request", `Unknown provider "${platform}".`);
  const provider = await prisma.provider.create({ data: presetData(preset) });
  await audit(prisma, adminId, "provider.create", provider.id, { from: "catalog" });
  return { provider, created: true };
}

/** Runs a model sync and turns it into the API shape (never throws: errors are in the summary). */
export async function runSync(prisma: PrismaClient, encryptionKey: string, providerId: string, keyId?: string): Promise<SyncSummary> {
  try {
    return await syncProviderModels(prisma, encryptionKey, providerId, { keyId });
  } catch (err) {
    return { providerId, keysChecked: 0, keysFailed: 0, models: 0, added: 0, missing: 0, errors: [err instanceof Error ? err.message : String(err)] };
  }
}

/**
 * Disconnects a provider: removes it with its connections, the models discovered from it and their
 * category assignments. Logs keep the provider's id.
 */
export async function disconnectProvider(prisma: PrismaClient, providerId: string) {
  await archiveConnections(prisma, { providerId });
  await prisma.provider.delete({ where: { id: providerId } });
}

/** Keeps the names of connections about to be deleted, so past reports can still show them. */
export async function archiveConnections(prisma: PrismaClient, where: { id?: string; providerId?: string }) {
  const keys = await prisma.providerKey.findMany({
    where,
    select: { id: true, providerId: true, label: true, keyHint: true, keyless: true, provider: { select: { name: true } } },
  });
  if (!keys.length) return;
  await prisma.archivedConnection.createMany({
    data: keys.map((k) => ({
      keyId: k.id,
      providerId: k.providerId,
      providerName: k.provider.name,
      label: k.label,
      keyHint: k.keyless ? "no key" : k.keyHint,
    })),
    skipDuplicates: true,
  });
}

export const providerRoutes = new Hono<AppEnv>();

providerRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const now = new Date();
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [providers, keys, routes, groups, models, inUse] = await Promise.all([
    prisma.provider.findMany({ orderBy: [{ name: "asc" }] }),
    prisma.providerKey.findMany({ select: { providerId: true, status: true, cooldownUntil: true } }),
    prisma.modelRoute.groupBy({ by: ["providerId"], _count: { _all: true } }),
    prisma.requestLog.groupBy({ by: ["providerId", "status"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.providerModel.groupBy({ by: ["providerId"], where: { missing: false }, _count: { _all: true } }),
    prisma.providerModel.groupBy({ by: ["providerId"], where: { routes: { some: {} } }, _count: { _all: true } }),
  ]);
  const withKeys = new Set(keys.map((k) => k.providerId));
  const items: ProviderSummary[] = providers
    .filter((p) => withKeys.has(p.id) || !findPreset(p.id))
    .map((p) => {
      const mine = groups.filter((g) => g.providerId === p.id);
      return {
        ...providerFields(p),
        keys: countKeys(
          keys.filter((k) => k.providerId === p.id),
          now,
        ),
        routes: routes.find((r) => r.providerId === p.id)?._count._all ?? 0,
        models: models.find((m) => m.providerId === p.id)?._count._all ?? 0,
        modelsInUse: inUse.find((m) => m.providerId === p.id)?._count._all ?? 0,
        requests24h: mine.reduce((s, g) => s + g._count._all, 0),
        errors24h: mine.filter((g) => g.status === "ERROR").reduce((s, g) => s + g._count._all, 0),
      };
    });
  const connected = new Set(items.map((p) => p.id));
  const catalog = PROVIDER_CATALOG.filter((p) => !connected.has(p.id)).map(toCatalogProvider);
  return c.json({ items, catalog });
});

providerRoutes.post("/", async (c) => {
  const data = await body(c, ProviderCreate);
  const prisma = c.var.prisma;
  if (await prisma.provider.findUnique({ where: { id: data.id } })) {
    throw new ApiError(400, "bad_request", `A provider with id "${data.id}" already exists.`);
  }
  await prisma.provider.create({ data: { ...data, isPaid: data.access === "PAID" } });
  await audit(prisma, adminUser(c).id, "provider.create", data.id, { name: data.name, baseUrl: data.baseUrl });
  return c.json({ ok: true });
});

providerRoutes.get("/:id", async (c) => {
  const prisma = c.var.prisma;
  const now = new Date();
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const provider = await prisma.provider.findUnique({
    where: { id: c.req.param("id") },
    include: {
      keys: { orderBy: { createdAt: "asc" } },
      routes: { include: { model: { select: { displayName: true } } }, orderBy: [{ modelId: "asc" }, { priority: "asc" }] },
    },
  });
  if (!provider) throw new ApiError(404, "not_found", "Provider not found.");
  const [groups, models, inUse] = await Promise.all([
    prisma.requestLog.groupBy({ by: ["status"], where: { providerId: provider.id, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.providerModel.count({ where: { providerId: provider.id, missing: false } }),
    prisma.providerModel.count({ where: { providerId: provider.id, routes: { some: {} } } }),
  ]);

  const detail: ProviderDetail = {
    ...providerFields(provider),
    keys: countKeys(provider.keys, now),
    routes: provider.routes.length,
    models,
    modelsInUse: inUse,
    requests24h: groups.reduce((s, g) => s + g._count._all, 0),
    errors24h: groups.find((g) => g.status === "ERROR")?._count._all ?? 0,
    keyList: provider.keys.map((k, i) => toAdminKey(k, now, i + 1)),
    routeList: provider.routes.map((r) => ({
      id: r.id,
      modelId: r.modelId,
      modelName: r.model.displayName,
      upstreamModel: r.upstreamModel,
      priority: r.priority,
      enabled: r.enabled,
    })),
  };
  return c.json(detail);
});

providerRoutes.patch("/:id", async (c) => {
  const data = await body(c, ProviderUpdate);
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const result = await prisma.provider.updateMany({ where: { id }, data: { ...data, ...(data.access ? { isPaid: data.access === "PAID" } : {}) } });
  if (result.count === 0) throw new ApiError(404, "not_found", "Provider not found.");
  await audit(prisma, adminUser(c).id, "provider.update", id, data);
  return c.json({ ok: true });
});

/**
 * Encrypts and stores keys in a provider's pool.
 * A key whose last 4 characters match one already in the pool is skipped as a duplicate.
 */
export async function addKeysToProvider(
  prisma: PrismaClient,
  encryptionKeyBase64: string,
  providerId: string,
  input: {
    keys: string[];
    label: string;
    /** Optional label per key (same order as keys); missing ones get "label #n". */
    labels?: Array<string | undefined>;
    weight?: number;
    dailyRequestLimit?: number | null;
  },
) {
  const encryptionKey = await importEncryptionKey(encryptionKeyBase64);
  const existing = new Set((await prisma.providerKey.findMany({ where: { providerId, keyless: false }, select: { keyHint: true } })).map((k) => k.keyHint));
  const ownLabel = new Map<string, string>();
  input.keys.forEach((k, i) => {
    const l = input.labels?.[i]?.trim();
    if (l && !ownLabel.has(k.trim())) ownLabel.set(k.trim(), l.slice(0, 80));
  });
  const unique = [...new Set(input.keys.map((k) => k.trim()).filter(Boolean))];
  const rows = [];
  const skipped: string[] = [];
  for (const [i, secret] of unique.entries()) {
    const hint = keyHint(secret);
    if (existing.has(hint)) {
      skipped.push(hint);
      continue;
    }
    existing.add(hint);
    rows.push({
      providerId,
      label: ownLabel.get(secret) ?? (unique.length > 1 ? `${input.label} #${i + 1}` : input.label),
      encryptedKey: await encryptSecret(encryptionKey, secret),
      keyHint: hint,
      weight: input.weight ?? 1,
      dailyRequestLimit: input.dailyRequestLimit ?? null,
    });
  }
  if (rows.length) await prisma.providerKey.createMany({ data: rows });
  return { added: rows.length, skipped };
}

/**
 * The anonymous connection of a provider that works without a key. Stored like a key so the router,
 * health and per-connection stats treat it the same; an empty secret means "send no Authorization".
 */
export async function addKeylessConnection(prisma: PrismaClient, encryptionKeyBase64: string, providerId: string) {
  const existing = await prisma.providerKey.findFirst({ where: { providerId, keyless: true } });
  if (existing) return { added: 0, keyId: existing.id };
  const secret = findPreset(providerId)?.anonymousKey ?? "";
  const key = await prisma.providerKey.create({
    data: {
      providerId,
      label: "Without a key",
      keyless: true,
      encryptedKey: await encryptSecret(await importEncryptionKey(encryptionKeyBase64), secret),
      keyHint: "anon",
    },
  });
  return { added: 1, keyId: key.id };
}

/** Disconnect: removes the provider, its connections, its discovered models and their assignments. */
providerRoutes.delete("/:id", async (c) => {
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const provider = await prisma.provider.findUnique({ where: { id }, select: { name: true, _count: { select: { keys: true, models: true, routes: true } } } });
  if (!provider) throw new ApiError(404, "not_found", "Provider not found.");
  await disconnectProvider(prisma, id);
  await audit(prisma, adminUser(c).id, "provider.disconnect", id, { name: provider.name, ...provider._count });
  return c.json({ ok: true });
});

providerRoutes.post("/:id/keys", async (c) => {
  const data = await body(c, KeysCreate);
  const prisma = c.var.prisma;
  const providerId = c.req.param("id");
  const provider = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!provider) throw new ApiError(404, "not_found", "Provider not found.");
  const result = await addKeysToProvider(prisma, c.env.ENCRYPTION_KEY, providerId, data);
  await audit(prisma, adminUser(c).id, "key.add", providerId, { added: result.added, skipped: result.skipped.length, label: data.label });
  const sync = result.added ? await runSync(prisma, c.env.ENCRYPTION_KEY, providerId) : null;
  return c.json({ ...result, sync });
});

/** Connects a key-optional provider without a key, then discovers its models. */
providerRoutes.post("/:id/connect-anonymous", async (c) => {
  const prisma = c.var.prisma;
  const providerId = c.req.param("id");
  const provider = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!provider) throw new ApiError(404, "not_found", "Provider not found.");
  if (provider.keyMode === "REQUIRED") throw new ApiError(400, "bad_request", `${provider.name} needs an API key.`);
  const { added } = await addKeylessConnection(prisma, c.env.ENCRYPTION_KEY, providerId);
  if (added) await audit(prisma, adminUser(c).id, "key.add", providerId, { keyless: true });
  return c.json({ added, sync: await runSync(prisma, c.env.ENCRYPTION_KEY, providerId) });
});

/** Re-reads every connection's model list. */
providerRoutes.post("/:id/sync", async (c) => {
  const prisma = c.var.prisma;
  const providerId = c.req.param("id");
  if (!(await prisma.provider.findUnique({ where: { id: providerId } }))) throw new ApiError(404, "not_found", "Provider not found.");
  const sync = await runSync(prisma, c.env.ENCRYPTION_KEY, providerId);
  await audit(prisma, adminUser(c).id, "provider.sync", providerId, {
    models: sync.models,
    added: sync.added,
    missing: sync.missing,
    errors: sync.errors.length,
  });
  return c.json(sync);
});

/** Lists the provider's real model names using one of its keys (no database changes). */
providerRoutes.get("/:id/upstream-models", async (c) => {
  const prisma = c.var.prisma;
  const provider = await prisma.provider.findUnique({
    where: { id: c.req.param("id") },
    include: { keys: { where: { status: "ACTIVE" }, take: 1 } },
  });
  if (!provider) throw new ApiError(404, "not_found", "Provider not found.");
  const key = provider.keys[0];
  if (!key) throw new ApiError(400, "bad_request", "Add an active key first.");
  const apiKey = await decryptSecret(await importEncryptionKey(c.env.ENCRYPTION_KEY), key.encryptedKey);
  try {
    const models = await listConnectionModels(provider, apiKey);
    return c.json({ models: models.map((m) => m.upstreamId) });
  } catch (err) {
    throw new ApiError(502, "upstream_error", err instanceof Error ? err.message : String(err));
  }
});

export const keyRoutes = new Hono<AppEnv>();

keyRoutes.patch("/:id", async (c) => {
  const data = await body(c, KeyUpdate);
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const { reset, ...fields } = data;
  const result = await prisma.providerKey.updateMany({
    where: { id },
    data: {
      ...fields,
      ...(reset ? { status: fields.status ?? "ACTIVE", cooldownUntil: null, consecutiveFailures: 0, lastError: null } : {}),
    },
  });
  if (result.count === 0) throw new ApiError(404, "not_found", "Key not found.");
  // Reset also forgets "this key can't serve that model" marks from earlier failures.
  if (reset)
    await prisma.providerKeyModel.updateMany({
      where: { keyId: id, listed: true, status: { in: ["UNAVAILABLE", "ERROR"] } },
      data: { status: "UNKNOWN", lastError: null },
    });
  await audit(prisma, adminUser(c).id, reset ? "key.reset" : "key.update", id, data);
  return c.json({ ok: true });
});

keyRoutes.delete("/:id", async (c) => {
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const key = await prisma.providerKey.findUnique({ where: { id }, select: { label: true, providerId: true, keyHint: true } });
  if (!key) throw new ApiError(404, "not_found", "Key not found.");
  await archiveConnections(prisma, { id });
  await prisma.providerKey.delete({ where: { id } });
  await audit(prisma, adminUser(c).id, "key.delete", id, key);
  // No connection left: the provider isn't connected any more.
  if (!(await prisma.providerKey.count({ where: { providerId: key.providerId } }))) {
    await disconnectProvider(prisma, key.providerId);
    await audit(prisma, adminUser(c).id, "provider.disconnect", key.providerId, { reason: "last key deleted" });
    return c.json({ ok: true, providerRemoved: true });
  }
  // The models only this key could see are now missing.
  await runSync(prisma, c.env.ENCRYPTION_KEY, key.providerId);
  return c.json({ ok: true, providerRemoved: false });
});

/** Re-reads one connection's model list. */
keyRoutes.post("/:id/sync", async (c) => {
  const prisma = c.var.prisma;
  const key = await prisma.providerKey.findUnique({ where: { id: c.req.param("id") }, select: { id: true, providerId: true } });
  if (!key) throw new ApiError(404, "not_found", "Key not found.");
  return c.json(await runSync(prisma, c.env.ENCRYPTION_KEY, key.providerId, key.id));
});

/**
 * Checks a key against the provider without using quota: GET /models,
 * or the catalog's testPath where /models is public (e.g. OpenRouter's /key).
 */
keyRoutes.post("/:id/test", async (c) => {
  const prisma = c.var.prisma;
  const key = await prisma.providerKey.findUnique({ where: { id: c.req.param("id") }, include: { provider: true } });
  if (!key) throw new ApiError(404, "not_found", "Key not found.");
  const secret = await decryptSecret(await importEncryptionKey(c.env.ENCRYPTION_KEY), key.encryptedKey);
  // The same check the hourly job uses (the catalog's test path where the model list is public).
  const result: KeyTestResult = await checkKey(key.provider, secret, { testPath: findPreset(key.provider.id)?.testPath, keyless: key.keyless });
  return c.json(result);
});

/** The provider fields every summary shares. */
export function providerFields(p: {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  isPaid: boolean;
  access: "FREE" | "PAID" | "BOTH";
  keyMode: "REQUIRED" | "OPTIONAL" | "NONE";
  keyUrl: string | null;
  supportsStreamUsage: boolean;
  notes: string | null;
  lastSyncedAt: Date | null;
  lastSyncError: string | null;
}) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    enabled: p.enabled,
    isPaid: p.isPaid,
    access: p.access,
    keyMode: p.keyMode,
    keyUrl: p.keyUrl ?? findPreset(p.id)?.keyUrl ?? null,
    supportsStreamUsage: p.supportsStreamUsage,
    notes: p.notes,
    lastSyncedAt: p.lastSyncedAt?.toISOString() ?? null,
    lastSyncError: p.lastSyncError,
  };
}
