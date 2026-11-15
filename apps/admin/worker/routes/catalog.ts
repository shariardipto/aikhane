/**
 * Model management:
 *   GET    /model-catalog                every discovered model with its connections, health and metrics
 *   POST   /assignments                  { providerModelId, category } assign a model to a category
 *   DELETE /assignments?providerModelId=&category=   remove that assignment
 *   POST   /provider-models/:id/test     { keyId? } send a tiny request through each connection
 *   POST   /sync-all                     re-read every provider's model list
 *
 * A category assignment is a route on that category's model (Fast, Smart, Expert, Guest, Vision).
 * Premium is different: each assigned model becomes its own named entry in the app's Premium menu.
 * Metrics say where they come from: measured (our own requests), provider, catalog, or estimated.
 */
import { Hono } from "hono";
import { z } from "zod";
import { authHeader, decryptSecret, importEncryptionKey, intelligenceScore, resolveEndpoint } from "@repo/core";
import { CATEGORY_MODELS, type PrismaClient } from "@repo/db";
import { ApiError, audit, ensureCategoryModels, toHeaders, type AppEnv } from "@repo/server";
import type {
  Category,
  CatalogModel,
  CategorySummary,
  ConnectionHealth,
  ModelCatalog,
  ModelConnection,
  ModelStatus,
  ModelTestResult,
  SyncSummary,
} from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { parseBody } from "../validate.ts";
import { runSync } from "./providers.ts";

/** Room kept for the reply when showing how much of a context window a conversation can use. */
const REPLY_RESERVE = 4096;
const CATEGORY = z.enum(["FAST", "SMART", "EXPERT", "CODING", "GUEST", "VISION"]);
const Assign = z.object({ providerModelId: z.string().min(1), category: CATEGORY });
const Test = z.object({ keyId: z.string().min(1).optional() });

const HEALTH_RANK: ConnectionHealth[] = ["healthy", "untested", "resting", "error", "unavailable", "down", "disabled"];
const best = (list: ConnectionHealth[]): ConnectionHealth =>
  list.length ? list.reduce((a, b) => (HEALTH_RANK.indexOf(a) <= HEALTH_RANK.indexOf(b) ? a : b)) : "unavailable";

export const catalogRoutes = new Hono<AppEnv>();

catalogRoutes.get("/model-catalog", async (c) => {
  const prisma = c.var.prisma;
  await ensureCategoryModels(prisma);
  const now = new Date();
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [providers, models, routes, logGroups] = await Promise.all([
    prisma.provider.findMany({
      include: { keys: { orderBy: { createdAt: "asc" }, select: { id: true, label: true, keyless: true, status: true, cooldownUntil: true } } },
    }),
    prisma.providerModel.findMany({ include: { connections: true }, orderBy: [{ providerId: "asc" }, { upstreamId: "asc" }] }),
    prisma.modelRoute.findMany({
      include: { model: { select: { id: true, displayName: true, category: true } } },
      orderBy: [{ priority: "asc" }, { id: "asc" }],
    }),
    prisma.requestLog.groupBy({
      by: ["providerKeyId", "upstreamModel", "status"],
      where: { createdAt: { gte: since }, providerKeyId: { not: null } },
      _count: { _all: true },
      _avg: { latencyMs: true, ttftMs: true },
    }),
  ]);

  // Real traffic per connection + model over the last 24 hours.
  type Stat = { ok: number; err: number; latencySum: number; ttftSum: number; ttftN: number };
  const stats = new Map<string, Stat>();
  for (const g of logGroups) {
    const k = `${g.providerKeyId}|${g.upstreamModel}`;
    const s = stats.get(k) ?? { ok: 0, err: 0, latencySum: 0, ttftSum: 0, ttftN: 0 };
    const n = g._count._all;
    if (g.status === "OK") {
      s.ok += n;
      s.latencySum += (g._avg.latencyMs ?? 0) * n;
      if (g._avg.ttftMs !== null) {
        s.ttftSum += g._avg.ttftMs * n;
        s.ttftN += n;
      }
    } else if (g.status === "ERROR") s.err += n;
    stats.set(k, s);
  }

  const providerById = new Map(providers.map((p) => [p.id, p]));
  const categoriesOf = new Map<string, Set<Category>>();
  for (const r of routes) {
    if (!r.providerModelId || !r.model.category) continue;
    const set = categoriesOf.get(r.providerModelId) ?? new Set<Category>();
    set.add(r.model.category as Category);
    categoriesOf.set(r.providerModelId, set);
  }

  const catalog: CatalogModel[] = [];
  for (const m of models) {
    const provider = providerById.get(m.providerId);
    if (!provider) continue;
    const links = new Map(m.connections.map((l) => [l.keyId, l]));
    let ok = 0;
    let err = 0;
    let latencySum = 0;
    let ttftSum = 0;
    let ttftN = 0;
    const connections: ModelConnection[] = provider.keys
      .map((key, i) => ({ key, i, link: links.get(key.id) }))
      .filter(({ link }) => link)
      .map(({ key, i, link }) => {
        const s = stats.get(`${key.id}|${m.upstreamId}`);
        ok += s?.ok ?? 0;
        err += s?.err ?? 0;
        latencySum += s?.latencySum ?? 0;
        ttftSum += s?.ttftSum ?? 0;
        ttftN += s?.ttftN ?? 0;
        const health: ConnectionHealth =
          key.status === "DISABLED"
            ? "disabled"
            : key.status === "INVALID"
              ? "down"
              : !link!.listed || link!.status === "UNAVAILABLE"
                ? "unavailable"
                : key.cooldownUntil && key.cooldownUntil > now
                  ? "resting"
                  : link!.status === "ERROR" || (s && s.err > 0 && s.ok === 0)
                    ? "error"
                    : link!.status === "OK" || (s && s.ok > 0)
                      ? "healthy"
                      : "untested";
        const total = (s?.ok ?? 0) + (s?.err ?? 0);
        return {
          keyId: key.id,
          name: `${provider.name} ${i + 1}`,
          keyLabel: key.label,
          keyless: key.keyless,
          listed: link!.listed,
          health,
          requests24h: total,
          successRate24h: total ? (s!.ok / total) * 100 : null,
          avgLatencyMs: s?.ok ? Math.round(s.latencySum / s.ok) : null,
          avgFirstTokenMs: s?.ttftN ? Math.round(s.ttftSum / s.ttftN) : null,
          lastCheckedAt: link!.lastCheckedAt?.toISOString() ?? null,
          lastLatencyMs: link!.lastLatencyMs,
          lastError: link!.lastError,
        };
      });

    const health = best(connections.map((x) => x.health));
    const categories = [...(categoriesOf.get(m.id) ?? [])].sort((a, b) => order(a) - order(b));
    const status: ModelStatus =
      !provider.enabled || (connections.length > 0 && connections.every((x) => x.health === "disabled"))
        ? "INACTIVE"
        : m.missing || !connections.length || health === "unavailable"
          ? "UNAVAILABLE"
          : health === "error" || health === "down"
            ? "ERROR"
            : categories.length
              ? "ACTIVE"
              : "AVAILABLE";

    const sources = (m.sources ?? {}) as Record<string, string | null>;
    const measuredTotal = ok + err;
    const avgTtft = ttftN ? ttftSum / ttftN : null;
    const avgLatency = ok ? latencySum / ok : null;
    const speed =
      avgTtft !== null
        ? {
            value: `${(avgTtft / 1000).toFixed(1)} s`,
            source: "measured" as const,
            detail: `time to first word, average of ${ttftN} requests in the last 24 h`,
          }
        : avgLatency !== null
          ? { value: `${(avgLatency / 1000).toFixed(1)} s`, source: "measured" as const, detail: `whole reply, average of ${ok} requests in the last 24 h` }
          : m.speedRank !== null
            ? { value: `#${m.speedRank} of 11`, source: "catalog" as const, detail: "speed rank (#1 = fastest)" }
            : null;
    const reliability = measuredTotal
      ? {
          value: `${Math.round((ok / measuredTotal) * 100)}% of ${measuredTotal}`,
          source: "measured" as const,
          detail: `${ok} of ${measuredTotal} requests answered in the last 24 h`,
        }
      : null;
    const intelligence =
      m.intelligenceRank !== null
        ? { value: intelligenceScore(m.intelligenceRank), source: "catalog" as const, detail: `rank ${m.intelligenceRank} of 30` }
        : null;

    // Overall score: average of the parts we actually have; none when fewer than two.
    const parts: Array<[string, number]> = [];
    if (measuredTotal) parts.push(["reliability", (ok / measuredTotal) * 100]);
    if (avgTtft !== null) parts.push(["speed", Math.max(0, Math.min(100, 100 - (avgTtft - 300) / 50))]);
    if (intelligence) parts.push(["intelligence", intelligence.value]);

    catalog.push({
      id: m.id,
      upstreamId: m.upstreamId,
      displayName: m.displayName,
      providerId: provider.id,
      providerName: provider.name,
      providerAccess: provider.access,
      access: m.access,
      sizeTier:
        m.sizeTier !== "UNKNOWN"
          ? {
              value: m.sizeTier,
              source: sources.tier === "catalog" ? "catalog" : "estimated",
              detail: sources.tier === "catalog" ? undefined : "from the parameter count in the name",
            }
          : null,
      contextWindow: m.contextWindow ? { value: m.contextWindow, source: sources.context === "provider" ? "provider" : "catalog" } : null,
      usableContext: m.contextWindow ? Math.max(0, m.contextWindow - Math.min(m.maxOutput ?? REPLY_RESERVE, REPLY_RESERVE)) : null,
      maxOutput: m.maxOutput,
      inputPriceMicros: m.inputPriceMicros,
      outputPriceMicros: m.outputPriceMicros,
      vision: sources.vision
        ? {
            value: m.vision,
            source: sources.vision === "provider" ? "provider" : "estimated",
            detail: sources.vision === "provider" ? undefined : "from the model's name",
          }
        : null,
      tools: m.tools,
      speed,
      reliability,
      intelligence,
      guardrails: m.moderated === true ? "Moderated" : m.moderated === false ? "Not moderated" : "Not reported",
      score: parts.length >= 2 ? { value: Math.round(parts.reduce((s, [, v]) => s + v, 0) / parts.length), parts: parts.map(([n]) => n) } : null,
      health,
      status,
      missing: m.missing,
      categories,
      connections,
      firstSeenAt: m.firstSeenAt.toISOString(),
      lastSeenAt: m.lastSeenAt.toISOString(),
    });
  }

  const byId = new Map(catalog.map((m) => [m.id, m]));
  const entry = (r: (typeof routes)[number]) => {
    const pm = r.providerModelId ? byId.get(r.providerModelId) : undefined;
    return {
      routeId: r.id,
      modelId: r.modelId,
      providerModelId: r.providerModelId,
      displayName: pm?.displayName ?? r.upstreamModel,
      upstreamId: r.upstreamModel,
      providerName: providerById.get(r.providerId)?.name ?? r.providerId,
      priority: r.priority,
      enabled: r.enabled,
      health: pm?.health ?? ("unavailable" as const),
    };
  };
  const categories: CategorySummary[] = [
    ...CATEGORY_MODELS.map((def) => ({
      category: def.category as Category,
      modelId: def.id,
      label: def.displayName,
      description: def.description,
      entries: routes.filter((r) => r.modelId === def.id).map(entry),
    })),
  ].sort((a, b) => order(a.category) - order(b.category));

  const body: ModelCatalog = {
    categories,
    models: catalog,
    providers: providers.map((p) => ({ id: p.id, name: p.name, lastSyncedAt: p.lastSyncedAt?.toISOString() ?? null, lastSyncError: p.lastSyncError })),
    replyReserve: REPLY_RESERVE,
  };
  return c.json(body);
});

const ORDER: Category[] = ["FAST", "SMART", "EXPERT", "CODING", "GUEST", "VISION"];
const order = (c: Category) => ORDER.indexOf(c);

catalogRoutes.post("/assignments", async (c) => {
  const { providerModelId, category } = await parseBody(c, Assign);
  const prisma = c.var.prisma;
  await ensureCategoryModels(prisma);
  const pm = await prisma.providerModel.findUnique({ where: { id: providerModelId } });
  if (!pm) throw new ApiError(404, "not_found", "Model not found. Sync the provider again.");

  const model = await prisma.model.findFirst({ where: { category } });
  if (!model) throw new ApiError(500, "internal", `The ${category} category is missing.`);
  const last = await prisma.modelRoute.findFirst({ where: { modelId: model.id }, orderBy: { priority: "desc" } });
  await prisma.modelRoute.upsert({
    where: { modelId_providerId_upstreamModel: { modelId: model.id, providerId: pm.providerId, upstreamModel: pm.upstreamId } },
    create: { modelId: model.id, providerId: pm.providerId, upstreamModel: pm.upstreamId, providerModelId: pm.id, priority: (last?.priority ?? -1) + 1 },
    update: { providerModelId: pm.id, enabled: true },
  });
  await audit(prisma, adminUser(c).id, "model.assign", pm.id, { category, upstreamId: pm.upstreamId, providerId: pm.providerId });
  return c.json({ ok: true });
});

catalogRoutes.delete("/assignments", async (c) => {
  const parsed = Assign.safeParse({ providerModelId: c.req.query("providerModelId"), category: c.req.query("category") });
  if (!parsed.success) throw new ApiError(400, "bad_request", "Pass providerModelId and category.");
  const { providerModelId, category } = parsed.data;
  const prisma = c.var.prisma;
  await prisma.modelRoute.deleteMany({ where: { providerModelId, model: { category } } });
  await audit(prisma, adminUser(c).id, "model.unassign", providerModelId, { category });
  return c.json({ ok: true });
});

/** Sends "Reply with OK" through each connection (or one) and records the result per connection. */
catalogRoutes.post("/provider-models/:id/test", async (c) => {
  const { keyId } = await parseBody(c, Test);
  const prisma = c.var.prisma;
  const pm = await prisma.providerModel.findUnique({
    where: { id: c.req.param("id") },
    include: { provider: { include: { keys: { where: { status: { not: "DISABLED" }, ...(keyId ? { id: keyId } : {}) }, orderBy: { createdAt: "asc" } } } } },
  });
  if (!pm) throw new ApiError(404, "not_found", "Model not found.");
  const allKeys = await prisma.providerKey.findMany({ where: { providerId: pm.providerId }, orderBy: { createdAt: "asc" }, select: { id: true } });
  const encryptionKey = await importEncryptionKey(c.env.ENCRYPTION_KEY);
  const results: ModelTestResult[] = [];

  for (const key of pm.provider.keys) {
    const name = `${pm.provider.name} ${allKeys.findIndex((k) => k.id === key.id) + 1}`;
    const target = resolveEndpoint(pm.provider.baseUrl, await decryptSecret(encryptionKey, key.encryptedKey));
    const started = Date.now();
    let result: ModelTestResult;
    try {
      const res = await fetch(`${target.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeader(target.apiKey), ...toHeaders(pm.provider.extraHeaders) },
        body: JSON.stringify({ model: pm.upstreamId, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 16, stream: false }),
        signal: AbortSignal.timeout(45_000),
      });
      const text = (await res.text().catch(() => "")).replace(/\s+/g, " ");
      result = {
        keyId: key.id,
        name,
        ok: res.ok,
        status: res.status,
        ms: Date.now() - started,
        message: res.ok ? "Answered." : text.slice(0, 300) || `HTTP ${res.status}`,
      };
    } catch (err) {
      result = { keyId: key.id, name, ok: false, status: null, ms: Date.now() - started, message: err instanceof Error ? err.message : String(err) };
    }
    results.push(result);
    const status = result.ok ? "OK" : result.status === 404 ? "UNAVAILABLE" : "ERROR";
    const data = { status, lastCheckedAt: new Date(), lastLatencyMs: result.ms, lastError: result.ok ? null : result.message.slice(0, 500) } as const;
    await prisma.providerKeyModel.upsert({
      where: { keyId_providerModelId: { keyId: key.id, providerModelId: pm.id } },
      create: { keyId: key.id, providerModelId: pm.id, listed: true, ...data },
      update: data,
    });
  }
  return c.json({ results });
});

catalogRoutes.post("/sync-all", async (c) => {
  const prisma = c.var.prisma;
  const providers = await prisma.provider.findMany({ where: { enabled: true }, select: { id: true } });
  const summaries: SyncSummary[] = [];
  for (const p of providers) summaries.push(await runSync(prisma, c.env.ENCRYPTION_KEY, p.id));
  await audit(prisma, adminUser(c).id, "provider.sync-all", "all", { providers: summaries.length });
  return c.json({ summaries });
});
