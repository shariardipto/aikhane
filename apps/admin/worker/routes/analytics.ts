/**
 * Dashboard API. Each tab has its own endpoint; all take the same query:
 *   range=today|yesterday|7d|30d|month|custom  from=YYYY-MM-DD to=YYYY-MM-DD (custom, Dhaka dates)
 *   grain=hour|day|week|month  compare=0 (no previous period)  plan= provider= key= model=
 * Before answering, the hourly summaries are rebuilt if they're more than a minute old, so the
 * dashboard is current even where the scheduled job doesn't run (local development).
 * The dashboard never calls a provider; nothing here reads message text or API keys.
 */
import { Hono, type Context } from "hono";
import { z } from "zod";
import { Prisma, type PrismaClient } from "@repo/db";
import {
  analyticsRefreshedAt,
  ApiError,
  audit,
  ensureExchangeRate,
  evaluateAlerts,
  loadRates,
  refreshAnalytics,
  refreshExchangeRate,
  type AppEnv,
  type RateBook,
} from "@repo/server";
import {
  EXPENSE_CATEGORIES,
  type ActivityResponse,
  type FinanceResponse,
  type FxInfo,
  type HealthResponse,
  type Meta,
  type OptionsResponse,
  type ProvidersResponse,
  type SeriesPoint,
  type SummaryResponse,
  type TokensResponse,
  type TokenSaverStats,
  type UsersResponse,
} from "../../shared/analytics.ts";
import { activityData } from "../analytics/activity.ts";
import { loadCapacity } from "../analytics/capacity.ts";
import { cashIn, dailyCosts, earnedIn, expensesIn, financeData, loadPayments, toBdt } from "../analytics/finance.ts";
import { loadDirectory, type Directory } from "../analytics/names.ts";
import { onlineNow, planRows, usersData } from "../analytics/people.ts";
import { modelRows, providerRows } from "../analytics/providers.ts";
import { bucketLabels, buckets, dhakaDay, HOUR, parseFilters, parseRange, rangeInfo, type Filters, type Range } from "../analytics/range.ts";
import { openAlerts, systemStatus, toAlertItem } from "../analytics/status.ts";
import { callStats, usageGroups, usageSeries, usageTotals, withRate } from "../analytics/usage.ts";
import { adminUser } from "../guard.ts";
import { parseBody } from "../validate.ts";

export const analyticsRoutes = new Hono<AppEnv>();

interface Prepared {
  prisma: PrismaClient;
  range: Range;
  f: Filters;
  dir: Directory;
  now: Date;
  meta: Meta;
}

/** Common start of every tab: fresh summaries, the range, the filters and the names. */
async function prepare(c: Context<AppEnv>, opts: { alerts?: boolean } = {}): Promise<Prepared> {
  const prisma = c.var.prisma;
  const now = new Date();
  const q = c.req.query();
  try {
    await refreshAnalytics(prisma, { now, maxAgeMs: q.fresh === "1" ? 0 : 60_000 });
    if (opts.alerts) await evaluateAlerts(prisma, { now, maxAgeMs: q.fresh === "1" ? 0 : 120_000 });
  } catch (err) {
    console.error("analytics: refresh failed", err); // serve what's there
  }
  const range = parseRange(q, now);
  const [dir, refreshedAt] = await Promise.all([loadDirectory(prisma), analyticsRefreshedAt(prisma)]);
  return {
    prisma,
    range,
    f: parseFilters(q),
    dir,
    now,
    meta: { range: rangeInfo(range), generatedAt: now.toISOString(), refreshedAt: refreshedAt?.toISOString() ?? null },
  };
}

function fxInfo(rates: RateBook): FxInfo {
  const l = rates.latest;
  return { rate: l?.rate ?? null, date: l?.date ?? null, source: l?.source ?? null, fetchedAt: l?.fetchedAt ?? null };
}

async function ratesFor(prisma: PrismaClient): Promise<RateBook> {
  try {
    await ensureExchangeRate(prisma);
  } catch (err) {
    console.warn("analytics: exchange rate refresh failed", err);
  }
  return loadRates(prisma);
}

/** Buckets for the range, with the previous period's matching bucket when comparing. */
async function series(p: Prepared, grain = p.range.grain): Promise<SeriesPoint[]> {
  const { prisma, range, f } = p;
  const starts = buckets(range.from, range.to, grain);
  const [cur, prev] = await Promise.all([
    usageSeries(prisma, range.from, range.to, grain, f),
    range.previous ? usageSeries(prisma, range.previous.from, range.previous.to, grain, f) : Promise.resolve(null),
  ]);
  const prevStarts = range.previous ? buckets(range.previous.from, range.previous.to, grain) : [];
  return starts.map((t, i) => {
    const b = cur.get(t);
    const pb = prev && prevStarts[i] !== undefined ? prev.get(prevStarts[i]!) : undefined;
    return {
      t: new Date(t).toISOString(),
      ...bucketLabels(t, grain),
      requests: b?.requests ?? 0,
      ok: b?.ok ?? 0,
      errors: b?.errors ?? 0,
      inputTokens: b?.inputTokens ?? 0,
      outputTokens: b?.outputTokens ?? 0,
      costMicros: b?.costMicros ?? 0,
      ...(prev
        ? { prev: { requests: pb?.requests ?? 0, ok: pb?.ok ?? 0, tokens: (pb?.inputTokens ?? 0) + (pb?.outputTokens ?? 0), costMicros: pb?.costMicros ?? 0 } }
        : {}),
    };
  });
}

async function activeUsers(prisma: PrismaClient, from: Date, to: Date, guests: boolean, f: Filters) {
  const [row] = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(DISTINCT "userId")::int AS "n" FROM "user_day"
    WHERE "day" >= ${dhakaDay(from)}::date AND "day" <= ${dhakaDay(to.getTime() - 1)}::date
      AND ${guests ? Prisma.sql`"planId" = 'guest'` : Prisma.sql`"planId" <> 'guest'`}
      ${f.plan ? Prisma.sql`AND "planId" = ${f.plan}` : Prisma.empty}`;
  return row?.n ?? 0;
}

// ── Filters ──

analyticsRoutes.get("/options", async (c) => {
  const prisma = c.var.prisma;
  const dir = await loadDirectory(prisma);
  const models = await prisma.$queryRaw<Array<{ k: string }>>`SELECT DISTINCT "modelKey" AS "k" FROM "usage_hourly" WHERE "modelKey" <> '' ORDER BY 1`;
  const body: OptionsResponse = {
    plans: dir.plans.map((p) => ({ id: p.id, name: p.name })),
    providers: dir.providers.map((p) => ({ id: p.id, name: p.name })),
    keys: dir.keys.map((k) => ({ id: k.id, providerId: k.providerId, name: k.name })),
    models: models.map((m) => ({ key: m.k, name: dir.model(m.k) })),
  };
  return c.json(body);
});

// ── Summary ──

analyticsRoutes.get("/summary", async (c) => {
  const p = await prepare(c, { alerts: true });
  const { prisma, range, f, dir, now } = p;
  const prev = range.previous;
  const rates = await ratesFor(prisma);
  const payments = await loadPayments(prisma, f);
  const [
    totals,
    prevTotals,
    points,
    status,
    alerts,
    providers,
    models,
    capacity,
    users,
    prevUsers,
    guests,
    prevGuests,
    newUsers,
    prevNew,
    costs,
    prevCosts,
    online,
  ] = await Promise.all([
    usageTotals(prisma, range.from, range.to, f),
    prev ? usageTotals(prisma, prev.from, prev.to, f) : Promise.resolve(null),
    series(p),
    systemStatus(prisma, now),
    openAlerts(prisma, 8),
    usageGroups(prisma, range.from, range.to, ["providerId"], f),
    usageGroups(prisma, range.from, range.to, ["modelKey"], f),
    loadCapacity(prisma, dir, now),
    activeUsers(prisma, range.from, range.to, false, f),
    prev ? activeUsers(prisma, prev.from, prev.to, false, f) : Promise.resolve(null),
    activeUsers(prisma, range.from, range.to, true, f),
    prev ? activeUsers(prisma, prev.from, prev.to, true, f) : Promise.resolve(null),
    prisma.user.count({ where: { isAnonymous: { not: true }, createdAt: { gte: range.from, lt: range.to } } }),
    prev ? prisma.user.count({ where: { isAnonymous: { not: true }, createdAt: { gte: prev.from, lt: prev.to } } }) : Promise.resolve(null),
    dailyCosts(prisma, range.from, range.to, f),
    prev ? dailyCosts(prisma, prev.from, prev.to, f) : Promise.resolve(null),
    onlineNow(prisma, now),
  ]);
  const [expenses, prevExpenses] = await Promise.all([
    expensesIn(prisma, dhakaDay(range.from), dhakaDay(range.to.getTime() - 1), rates),
    prev ? expensesIn(prisma, dhakaDay(prev.from), dhakaDay(prev.to.getTime() - 1), rates) : Promise.resolve(null),
  ]);
  const sum = (rows: Array<{ amountBdt: number | null }>) => rows.reduce((s, r) => s + (r.amountBdt ?? 0), 0);
  const earned = earnedIn(payments, range.from, range.to);
  const prevEarned = prev ? earnedIn(payments, prev.from, prev.to) : null;
  const costBdt = toBdt(costs, rates) ?? 0;
  const prevCostBdt = prevCosts ? (toBdt(prevCosts, rates) ?? 0) : null;
  const k = (value: number, previous: number | null) => ({ value, previous });
  const rate = (t: { ok: number; errors: number } | null) => (t && t.ok + t.errors ? (t.ok / (t.ok + t.errors)) * 100 : 0);

  const body: SummaryResponse = {
    ...p.meta,
    status: status.status,
    fx: fxInfo(rates),
    kpis: {
      answered: k(totals.ok, prevTotals?.ok ?? null),
      requests: k(totals.requests, prevTotals?.requests ?? null),
      failed: k(totals.errors, prevTotals?.errors ?? null),
      activeUsers: k(users, prevUsers),
      activeGuests: k(guests, prevGuests),
      newUsers: k(newUsers, prevNew),
      tokens: k(totals.inputTokens + totals.outputTokens, prevTotals ? prevTotals.inputTokens + prevTotals.outputTokens : null),
      inputTokens: k(totals.inputTokens, prevTotals?.inputTokens ?? null),
      outputTokens: k(totals.outputTokens, prevTotals?.outputTokens ?? null),
      costMicros: k(totals.inputCostMicros + totals.outputCostMicros, prevTotals ? prevTotals.inputCostMicros + prevTotals.outputCostMicros : null),
      costBdt: k(costBdt, prevCostBdt),
      revenueEarnedBdt: k(earned, prevEarned),
      cashBdt: k(cashIn(payments, range.from, range.to), prev ? cashIn(payments, prev.from, prev.to) : null),
      profitBdt: k(earned - costBdt - sum(expenses), prevEarned === null ? null : prevEarned - (prevCostBdt ?? 0) - sum(prevExpenses ?? [])),
      successRate: k(rate(totals), prevTotals && prevTotals.ok + prevTotals.errors ? rate(prevTotals) : null),
      p50LatencyMs: k(totals.p50LatencyMs ?? 0, prevTotals?.p50LatencyMs ?? null),
      onlineNow: k(online, null),
    },
    series: points,
    alerts,
    topProviders: providers
      .filter((x) => x.providerId)
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 5)
      .map((x) => ({
        id: x.providerId,
        name: dir.provider(x.providerId).name,
        requests: x.requests,
        tokens: x.inputTokens + x.outputTokens,
        costMicros: x.inputCostMicros + x.outputCostMicros,
        successRate: withRate(x).successRate,
      })),
    topModels: models
      .filter((x) => x.modelKey)
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 5)
      .map((x) => ({
        key: x.modelKey,
        name: dir.model(x.modelKey),
        requests: x.requests,
        tokens: x.inputTokens + x.outputTokens,
        costMicros: x.inputCostMicros + x.outputCostMicros,
        successRate: withRate(x).successRate,
      })),
    plans: await planRows(prisma, dir, payments, range.from, range.to, f, now),
    capacity: capacity.overview,
  };
  return c.json(body);
});

// ── Tokens & capacity ──

/** The token saver's numbers in the range, from the raw request rows (see TokenSaverStats). */
async function saverStats(prisma: PrismaClient, from: Date, to: Date): Promise<TokenSaverStats> {
  const inRange = { createdAt: { gte: from, lt: to } };
  const measuredRows = { ...inRange, promptTokensBefore: { not: null } };
  const [measured, cached, sentTrimmed, historyTrimmed, summaries] = await Promise.all([
    prisma.requestLog.aggregate({
      where: measuredRows,
      _count: { _all: true },
      _sum: { promptTokensBefore: true, promptTokensAfter: true },
      _avg: { optimizeMs: true },
    }),
    prisma.requestLog.aggregate({ where: { ...inRange, cachedTokens: { not: null } }, _sum: { cachedTokens: true } }),
    prisma.requestLog.count({ where: { ...measuredRows, optimizerMode: "ON" } }),
    prisma.requestLog.count({ where: { ...measuredRows, historyDropped: { gt: 0 } } }),
    prisma.requestLog.aggregate({
      where: { ...inRange, summaryInputTokens: { not: null } },
      _count: { _all: true },
      _sum: { summaryInputTokens: true, summaryOutputTokens: true },
    }),
  ]);
  return {
    measured: measured._count._all,
    sentTrimmed,
    before: measured._sum.promptTokensBefore ?? 0,
    after: measured._sum.promptTokensAfter ?? 0,
    historyTrimmed,
    avgMs: measured._avg.optimizeMs,
    cachedTokens: cached._sum.cachedTokens ?? 0,
    summaryCalls: summaries._count._all,
    summaryTokens: (summaries._sum.summaryInputTokens ?? 0) + (summaries._sum.summaryOutputTokens ?? 0),
  };
}

analyticsRoutes.get("/tokens", async (c) => {
  const p = await prepare(c);
  const { prisma, range, f, dir, now } = p;
  const [totals, previous, points, capacity, byProvider, saver] = await Promise.all([
    usageTotals(prisma, range.from, range.to, f),
    range.previous ? usageTotals(prisma, range.previous.from, range.previous.to, f) : Promise.resolve(null),
    series(p),
    loadCapacity(prisma, dir, now),
    usageGroups(prisma, range.from, range.to, ["providerId"], f),
    saverStats(prisma, range.from, range.to),
  ]);
  const ids = new Set([...dir.providers.map((x) => x.id), ...byProvider.map((x) => x.providerId).filter(Boolean)]);
  const body: TokensResponse = {
    ...p.meta,
    totals,
    previous,
    series: points,
    capacity: capacity.overview,
    saver,
    byProvider: [...ids]
      .filter((id) => !f.provider || id === f.provider)
      .map((id) => {
        const u = byProvider.find((x) => x.providerId === id);
        const name = dir.provider(id);
        return {
          id,
          name: name.name,
          deleted: name.deleted,
          inputTokens: u?.inputTokens ?? 0,
          outputTokens: u?.outputTokens ?? 0,
          capacity: capacity.perProvider.get(id) ?? [],
        };
      })
      .sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens)),
  };
  return c.json(body);
});

// ── Providers & models ──

analyticsRoutes.get("/providers", async (c) => {
  const p = await prepare(c);
  const { prisma, range, f, dir, now } = p;
  const capacity = await loadCapacity(prisma, dir, now);
  const [prov, models] = await Promise.all([
    providerRows(prisma, dir, capacity, range.from, range.to, f, now),
    modelRows(prisma, dir, range.from, range.to, f),
  ]);
  const body: ProvidersResponse = { ...p.meta, providers: prov.providers, models, notRouted: prov.notRouted, totals: prov.totals };
  return c.json(body);
});

// ── Users & plans ──

analyticsRoutes.get("/users", async (c) => {
  const p = await prepare(c);
  const payments = await loadPayments(p.prisma, p.f);
  const data = await usersData(p.prisma, p.dir, payments, p.range, p.f, p.now);
  const body: UsersResponse = { ...p.meta, ...data };
  return c.json(body);
});

// ── Activity ──

analyticsRoutes.get("/activity", async (c) => {
  const p = await prepare(c);
  const metric = (["requests", "tokens", "users"].includes(c.req.query("metric") ?? "") ? c.req.query("metric") : "requests") as ActivityResponse["metric"];
  const data = await activityData(p.prisma, p.dir, p.range, p.f);
  const body: ActivityResponse = { ...p.meta, metric, ...data };
  return c.json(body);
});

// ── System health ──

const FAILURE_GROUP: Record<string, HealthResponse["failures"][number]["group"]> = {
  no_routes: "setup",
  no_keys: "setup",
  bad_request: "rejected",
  stream_error: "stream",
  empty_reply: "stream",
  aborted: "cancelled",
};

analyticsRoutes.get("/health", async (c) => {
  const p = await prepare(c, { alerts: true });
  const { prisma, range, f, dir, now } = p;
  const capacity = await loadCapacity(prisma, dir, now);
  const [status, failures, checks, firstCheck, prov, routes, routeCalls, alertRows, attempts, setupFails] = await Promise.all([
    systemStatus(prisma, now),
    usageGroups(prisma, range.from, range.to, ["errorKind"], f),
    prisma.healthCheck.findMany({ where: { at: { gte: range.from, lt: range.to } }, orderBy: { at: "asc" }, select: { at: true, dbOk: true, dbMs: true } }),
    prisma.healthCheck.findFirst({ orderBy: { at: "asc" }, select: { at: true } }),
    providerRows(prisma, dir, capacity, range.from, range.to, f, now),
    prisma.modelRoute.findMany({
      where: f.provider ? { providerId: f.provider } : undefined,
      orderBy: [{ modelId: "asc" }, { priority: "asc" }],
      select: {
        modelId: true,
        upstreamModel: true,
        enabled: true,
        providerId: true,
        providerModelId: true,
        model: { select: { displayName: true, category: true } },
        provider: { select: { name: true, enabled: true, keys: { select: { id: true, status: true, cooldownUntil: true } } } },
        providerModel: { select: { connections: { where: { OR: [{ listed: false }, { status: "UNAVAILABLE" }] }, select: { keyId: true } } } },
      },
    }),
    callStats(prisma, range.from, range.to, ["providerModelId"], f),
    prisma.alert.findMany({ where: { OR: [{ resolvedAt: null }, { resolvedAt: { gte: range.from } }] }, orderBy: { lastSeenAt: "desc" }, take: 60 }),
    prisma.requestAttempt.findMany({
      where: { kind: { not: "ok" }, ...(f.provider ? { providerId: f.provider } : {}), ...(f.key ? { keyId: f.key } : {}) },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    prisma.requestLog.findMany({
      where: { errorKind: { in: ["no_routes", "no_keys", "stream_error", "empty_reply"] } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  // Uptime: share of 5-minute slots with a passing check, since checks began.
  const start = Math.max(range.from.getTime(), firstCheck?.at.getTime() ?? range.to.getTime());
  const end = Math.min(range.to.getTime(), now.getTime());
  const slots = new Set(checks.filter((x) => x.dbOk).map((x) => Math.floor(x.at.getTime() / 300_000)));
  const expected = end > start ? Math.max(1, Math.ceil((end - start) / 300_000)) : 0;
  const grain = range.to.getTime() - range.from.getTime() <= 2 * 86_400_000 ? "hour" : "day";
  const dbBuckets = new Map<number, number[]>();
  for (const x of checks) {
    const b = grain === "hour" ? Math.floor(x.at.getTime() / HOUR) * HOUR : new Date(`${dhakaDay(x.at)}T00:00:00Z`).getTime() - 6 * HOUR;
    dbBuckets.set(b, [...(dbBuckets.get(b) ?? []), x.dbMs ?? 0]);
  }

  const body: HealthResponse = {
    ...p.meta,
    status: status.status,
    layers: status.layers,
    failures: failures
      .filter((x) => x.errorKind)
      .map((x) => ({ group: FAILURE_GROUP[x.errorKind] ?? "provider", kind: x.errorKind, count: x.requests }))
      .sort((a, b) => b.count - a.count),
    uptime: {
      checks: checks.length,
      passing: checks.filter((x) => x.dbOk).length,
      ratio: expected ? Math.min(1, slots.size / expected) : null,
      lastCheckAt: checks.at(-1)?.at.toISOString() ?? null,
      dbMs: checks.at(-1)?.dbMs ?? null,
      liveDbMs: status.liveDbMs,
    },
    dbSeries: [...dbBuckets].map(([t, ms]) => ({
      t: new Date(t).toISOString(),
      ...bucketLabels(t, grain),
      ms: Math.round(ms.reduce((s, v) => s + v, 0) / ms.length),
      ok: true,
    })),
    providers: prov.providers,
    routes: routes.map((r) => {
      const unusable = new Set(r.providerModel?.connections.map((x) => x.keyId) ?? []);
      const keys = r.provider.keys.filter((k) => k.status !== "DISABLED");
      return {
        modelId: r.modelId,
        mode: r.model.displayName,
        providerId: r.providerId,
        providerName: r.provider.name,
        upstreamModel: r.upstreamModel,
        enabled: r.enabled && r.provider.enabled,
        working: keys.filter((k) => k.status === "ACTIVE" && !unusable.has(k.id) && (!k.cooldownUntil || k.cooldownUntil <= now)).length,
        connections: keys.length,
        calls: routeCalls.get(r.providerModelId ?? "") ?? {
          attempts: 0,
          okCalls: 0,
          rateLimited: 0,
          timeouts: 0,
          authErrors: 0,
          quotaErrors: 0,
          otherErrors: 0,
          avgCallMs: null,
          lastOkAt: null,
          lastFailAt: null,
        },
      };
    }),
    alerts: alertRows.map(toAlertItem),
    recentErrors: [
      ...attempts.map((a) => ({
        at: a.createdAt.toISOString(),
        provider: dir.provider(a.providerId).name,
        connection: dir.key(a.keyId).name,
        model: a.upstreamModel,
        kind: a.kind,
        status: a.httpStatus,
        message: a.message?.slice(0, 200) ?? null,
      })),
      ...setupFails.map((r) => ({
        at: r.createdAt.toISOString(),
        provider: null,
        connection: null,
        model: dir.mode(r.requestedModelId ?? r.modelId),
        kind: r.errorKind ?? "error",
        status: null,
        message: r.errorCode?.slice(0, 200) ?? null,
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 30),
  };
  return c.json(body);
});

// ── Finance ──

analyticsRoutes.get("/finance", async (c) => {
  const p = await prepare(c);
  const rates = await ratesFor(p.prisma);
  const data = await financeData(p.prisma, p.dir, rates, p.range, p.f, p.now);
  const body: FinanceResponse = { ...p.meta, fx: fxInfo(rates), ...data };
  return c.json(body);
});

analyticsRoutes.post("/fx/refresh", async (c) => {
  const result = await refreshExchangeRate(c.var.prisma);
  if (!result) throw new ApiError(502, "upstream_error", "Couldn't reach the exchange-rate services. The last saved rate is still used.");
  await audit(c.var.prisma, adminUser(c).id, "fx.refresh", null, { rate: result.rate, date: result.date, source: result.source });
  return c.json({ ok: true, ...result });
});

const ExpenseInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().positive().max(1e10),
  currency: z.enum(["BDT", "USD"]),
  note: z.string().trim().max(200).nullable().optional(),
});

analyticsRoutes.post("/expenses", async (c) => {
  const data = await parseBody(c, ExpenseInput);
  const admin = adminUser(c);
  const row = await c.var.prisma.expense.create({
    data: {
      date: new Date(`${data.date}T00:00:00Z`),
      category: data.category,
      amount: data.amount,
      currency: data.currency,
      note: data.note || null,
      createdBy: admin.id,
    },
  });
  await audit(c.var.prisma, admin.id, "expense.create", row.id, data);
  return c.json({ ok: true, id: row.id });
});

analyticsRoutes.delete("/expenses/:id", async (c) => {
  const id = c.req.param("id");
  const result = await c.var.prisma.expense.deleteMany({ where: { id } });
  if (!result.count) throw new ApiError(404, "not_found", "Expense not found.");
  await audit(c.var.prisma, adminUser(c).id, "expense.delete", id);
  return c.json({ ok: true });
});

// ── Alerts ──

analyticsRoutes.get("/alerts/count", async (c) => {
  const prisma = c.var.prisma;
  try {
    await evaluateAlerts(prisma, { maxAgeMs: 120_000 });
  } catch (err) {
    console.error("analytics: alert evaluation failed", err);
  }
  const rows = await prisma.alert.groupBy({ by: ["severity"], where: { resolvedAt: null, acknowledgedAt: null }, _count: { _all: true } });
  const n = (s: string) => rows.find((r) => r.severity === s)?._count._all ?? 0;
  return c.json({ critical: n("CRITICAL"), warning: n("WARNING"), info: n("INFO") });
});

analyticsRoutes.post("/alerts/:id/ack", async (c) => {
  const admin = adminUser(c);
  const result = await c.var.prisma.alert.updateMany({
    where: { id: c.req.param("id"), resolvedAt: null },
    data: { acknowledgedAt: new Date(), acknowledgedBy: admin.email },
  });
  if (!result.count) throw new ApiError(404, "not_found", "That alert is already resolved.");
  return c.json({ ok: true });
});

/** Rebuilds every summary still in the raw logs and re-checks the alerts. */
analyticsRoutes.post("/refresh", async (c) => {
  const prisma = c.var.prisma;
  const rebuild = c.req.query("rebuild") === "1";
  const result = await refreshAnalytics(prisma, { rebuild });
  await evaluateAlerts(prisma);
  if (rebuild) await audit(prisma, adminUser(c).id, "analytics.rebuild", null, { ...result });
  return c.json({ ok: true, ...result });
});

// ── CSV export ──

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(4);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const toCsv = (rows: Array<Record<string, unknown>>) => {
  if (!rows.length) return "No rows\n";
  const head = Object.keys(rows[0]!);
  return [head.join(","), ...rows.map((r) => head.map((h) => csvCell(r[h])).join(","))].join("\r\n") + "\r\n";
};
const usd = (micros: number) => micros / 1e6;

analyticsRoutes.get("/export", async (c) => {
  const table = c.req.query("table") ?? "";
  const p = await prepare(c);
  const { prisma, range, f, dir, now } = p;
  let rows: Array<Record<string, unknown>> = [];
  switch (table) {
    case "daily": {
      const points = await series(p, range.grain === "hour" ? "hour" : "day");
      rows = points.map((x) => ({
        period: x.fullLabel,
        start: x.t,
        requests: x.requests,
        answered: x.ok,
        failed: x.errors,
        input_tokens: x.inputTokens,
        output_tokens: x.outputTokens,
        provider_cost_usd: usd(x.costMicros),
      }));
      break;
    }
    case "providers": {
      const capacity = await loadCapacity(prisma, dir, now);
      const { providers } = await providerRows(prisma, dir, capacity, range.from, range.to, f, now);
      rows = providers.flatMap((pr) =>
        [{ ...pr, keyName: "(all connections)" }, ...pr.keys.map((k) => ({ ...k, keyName: k.name, name: pr.name }))].map((x) => ({
          provider: pr.name,
          connection: x.keyName,
          health: x.health,
          requests: x.usage.requests,
          answered: x.usage.ok,
          failed: x.usage.errors,
          success_rate: x.usage.successRate,
          input_tokens: x.usage.inputTokens,
          output_tokens: x.usage.outputTokens,
          provider_cost_usd: usd(x.usage.inputCostMicros + x.usage.outputCostMicros),
          unknown_cost_requests: x.usage.unknownCostRequests,
          avg_reply_ms: x.usage.avgLatencyMs,
          calls: x.calls.attempts,
          rate_limited: x.calls.rateLimited,
          timeouts: x.calls.timeouts,
          auth_errors: x.calls.authErrors,
          last_ok: x.calls.lastOkAt,
          last_failure: x.calls.lastFailAt,
        })),
      );
      break;
    }
    case "models": {
      const models = await modelRows(prisma, dir, range.from, range.to, f);
      rows = models.flatMap((m) =>
        m.connections.map((x) => ({
          model: m.name,
          assigned_to: m.assignedTo.join(" / "),
          provider: x.providerName,
          connection: x.keyName,
          upstream_model: x.upstreamModel,
          status: x.status,
          requests: x.usage.requests,
          answered: x.usage.ok,
          success_rate: x.usage.successRate,
          input_tokens: x.usage.inputTokens,
          output_tokens: x.usage.outputTokens,
          provider_cost_usd: usd(x.usage.inputCostMicros + x.usage.outputCostMicros),
          avg_reply_ms: x.usage.avgLatencyMs,
          avg_first_word_ms: x.usage.avgTtftMs,
        })),
      );
      break;
    }
    case "plans": {
      const plans = await planRows(prisma, dir, await loadPayments(prisma, f), range.from, range.to, f, now);
      rows = plans.map((x) => ({
        plan: x.name,
        price_bdt: x.priceBdt,
        holders_now: x.holders,
        active_users: x.activeUsers,
        requests: x.usage.requests,
        input_tokens: x.usage.inputTokens,
        output_tokens: x.usage.outputTokens,
        avg_tokens_per_user: x.avgTokensPerUser,
        provider_cost_usd: usd(x.usage.inputCostMicros + x.usage.outputCostMicros),
        cost_per_user_usd: x.costPerUserMicros === null ? null : usd(x.costPerUserMicros),
        revenue_earned_bdt: x.revenueEarnedBdt,
        cash_bdt: x.cashBdt,
      }));
      break;
    }
    case "users": {
      const data = await usersData(prisma, dir, await loadPayments(prisma, f), range, f, now);
      rows = data.heavyUsers.map((u) => ({
        user_id: u.id,
        name: u.name,
        plan: u.planId,
        requests: u.requests,
        tokens: u.tokens,
        provider_cost_usd: usd(u.costMicros),
        failed: u.errors,
        sessions: u.sessions,
        active_minutes: Math.round(u.activeSeconds / 60),
      }));
      break;
    }
    case "payments": {
      const payments = await prisma.payment.findMany({
        where: { createdAt: { gte: range.from, lt: range.to }, ...(f.plan ? { planId: f.plan } : {}) },
        orderBy: { createdAt: "asc" },
      });
      // Ids, amounts and statuses only: no phone numbers or names.
      rows = payments.map((x) => ({
        payment_id: x.id,
        created: x.createdAt.toISOString(),
        user_id: x.userId,
        kind: x.kind,
        plan: x.planId,
        method: x.method,
        amount_bdt: x.amountBdt,
        status: x.status,
        reviewed: x.reviewedAt?.toISOString() ?? null,
        refund_bdt: x.refundBdt,
        refunded: x.refundedAt?.toISOString() ?? null,
      }));
      break;
    }
    case "passes": {
      const data = await financeData(prisma, dir, await loadRates(prisma), range, f, now);
      rows = data.passes.map((x) => ({
        pass_id: x.id,
        user_id: x.userId,
        plan: x.planName,
        starts: x.startsAt,
        ends: x.endsAt,
        status: x.status,
        paid_bdt: x.paidBdt,
        earned_in_range_bdt: x.earnedInRangeBdt,
        provider_cost_usd: usd(x.costMicros),
        provider_cost_bdt: x.costBdt,
        margin_bdt: x.marginBdt,
      }));
      break;
    }
    case "costs": {
      const groups = await usageGroups(prisma, range.from, range.to, ["providerId", "modelKey", "planId"], f);
      rows = groups
        .filter((g) => g.providerId)
        .map((g) => ({
          provider: dir.provider(g.providerId).name,
          model: dir.model(g.modelKey),
          plan: dir.plan(g.planId).name,
          requests: g.requests,
          input_tokens: g.inputTokens,
          output_tokens: g.outputTokens,
          input_cost_usd: usd(g.inputCostMicros),
          output_cost_usd: usd(g.outputCostMicros),
          unknown_cost_requests: g.unknownCostRequests,
        }));
      break;
    }
    case "expenses": {
      const rates = await loadRates(prisma);
      rows = (await expensesIn(prisma, dhakaDay(range.from), dhakaDay(range.to.getTime() - 1), rates)).map((e) => ({
        date: e.date,
        category: e.category,
        amount: e.amount,
        currency: e.currency,
        amount_bdt: e.amountBdt,
        note: e.note,
      }));
      break;
    }
    case "alerts": {
      const alerts = await prisma.alert.findMany({ where: { lastSeenAt: { gte: range.from } }, orderBy: { firstSeenAt: "desc" } });
      rows = alerts.map((a) => ({
        severity: a.severity,
        title: a.title,
        detail: a.detail,
        first_seen: a.firstSeenAt.toISOString(),
        last_seen: a.lastSeenAt.toISOString(),
        resolved: a.resolvedAt?.toISOString() ?? null,
        acknowledged_by: a.acknowledgedBy,
      }));
      break;
    }
    default:
      throw new ApiError(400, "bad_request", "Unknown report.");
  }
  const name = `aikhane-${table}-${p.meta.range.fromDate}-to-${p.meta.range.toDate}.csv`;
  return new Response("﻿" + toCsv(rows), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
});
