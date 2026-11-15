/**
 * Users and plans. Definitions:
 *   online now   = sent a message in the last 5 minutes
 *   active       = sent at least one message in the Dhaka day / 7 days / 30 days (guests counted apart)
 *   free users   = registered accounts without an active pass
 */
import { windowStatuses } from "@repo/core";
import { Prisma, type PrismaClient } from "@repo/db";
import { planLimits } from "@repo/server";
import type { Kpi, PlanRow, UsersResponse } from "../../shared/analytics.ts";
import { cashIn, earnedIn, type PaymentRow } from "./finance.ts";
import type { Directory } from "./names.ts";
import { DAY, dhakaDay, dhakaStart, type Filters } from "./range.ts";
import { usageGroups, withRate } from "./usage.ts";

const kpi = (value: number, previous: number | null = null): Kpi => ({ value, previous });

/** Distinct active users between two Dhaka dates (inclusive). */
async function activeBetween(prisma: PrismaClient, fromDate: string, toDate: string, guests: boolean, f: Filters = {}): Promise<number> {
  const [row] = await prisma.$queryRaw<Array<{ n: number }>>`
    SELECT count(DISTINCT "userId")::int AS "n" FROM "user_day"
    WHERE "day" >= ${fromDate}::date AND "day" <= ${toDate}::date AND ${guests ? Prisma.sql`"planId" = 'guest'` : Prisma.sql`"planId" <> 'guest'`}
    ${f.plan ? Prisma.sql`AND "planId" = ${f.plan}` : Prisma.empty}`;
  return row?.n ?? 0;
}

export async function onlineNow(prisma: PrismaClient, now = new Date()): Promise<number> {
  const rows = await prisma.requestLog.findMany({
    where: { createdAt: { gte: new Date(now.getTime() - 5 * 60_000) } },
    distinct: ["userId"],
    select: { userId: true },
  });
  return rows.length;
}

/** People holding each plan now: active passes, free = registered without one. */
export async function planHolders(prisma: PrismaClient, now = new Date()) {
  const [registered, active] = await Promise.all([
    prisma.user.count({ where: { isAnonymous: { not: true } } }),
    prisma.subscription.findMany({
      where: { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
      select: { userId: true, planId: true, paymentId: true },
    }),
  ]);
  const byPlan = new Map<string, Set<string>>();
  for (const s of active) byPlan.set(s.planId, (byPlan.get(s.planId) ?? new Set()).add(s.userId));
  const withPass = new Set(active.map((s) => s.userId));
  return {
    registered,
    byPlan,
    free: Math.max(0, registered - withPass.size),
    complimentary: new Set(active.filter((s) => !s.paymentId).map((s) => s.userId)).size,
  };
}

export async function planRows(
  prisma: PrismaClient,
  dir: Directory,
  payments: PaymentRow[],
  from: Date,
  to: Date,
  f: Filters,
  now = new Date(),
): Promise<PlanRow[]> {
  const fromDate = dhakaDay(from);
  const toDate = dhakaDay(to.getTime() - 1);
  const [usage, modes, active, holders, daily] = await Promise.all([
    usageGroups(prisma, from, to, ["planId"], f),
    usageGroups(prisma, from, to, ["planId", "requestedModelId"], f),
    prisma.$queryRaw<Array<{ planId: string; n: number }>>`
      SELECT "planId", count(DISTINCT "userId")::int AS "n" FROM "user_day" WHERE "day" >= ${fromDate}::date AND "day" <= ${toDate}::date GROUP BY 1`,
    planHolders(prisma, now),
    prisma.$queryRaw<Array<{ planId: string; day: Date; requests: number }>>`
      SELECT "planId", ("hour" + interval '6 hours')::date AS "day", sum("requests")::float8 AS "requests"
      FROM "usage_hourly" WHERE "hour" >= ${from} AND "hour" < ${to} GROUP BY 1, 2`,
  ]);
  const days: string[] = [];
  for (let t = dhakaStart(fromDate); t <= dhakaStart(toDate); t += DAY) days.push(dhakaDay(t));
  return dir.plans
    .filter((p) => !f.plan || p.id === f.plan)
    .map((plan) => {
      const u = usage.find((x) => x.planId === plan.id);
      const users = active.find((a) => a.planId === plan.id)?.n ?? 0;
      const row = withRate(u ?? { ...usageZero });
      const tokens = row.inputTokens + row.outputTokens;
      return {
        id: plan.id,
        name: plan.name,
        priceBdt: plan.priceBdt,
        holders: plan.id === "guest" ? users : plan.id === "free" ? holders.free : (holders.byPlan.get(plan.id)?.size ?? 0),
        activeUsers: users,
        usage: row,
        avgTokensPerUser: users ? tokens / users : null,
        costPerUserMicros: users ? (row.inputCostMicros + row.outputCostMicros) / users : null,
        topModes: modes
          .filter((m) => m.planId === plan.id)
          .sort((a, b) => b.requests - a.requests)
          .slice(0, 3)
          .map((m) => ({ id: m.requestedModelId, name: dir.mode(m.requestedModelId), requests: m.requests })),
        revenueEarnedBdt: earnedIn(payments, from, to, plan.id),
        cashBdt: cashIn(payments, from, to, plan.id),
        trend: days.map((d) => daily.find((x) => x.planId === plan.id && new Date(x.day).toISOString().slice(0, 10) === d)?.requests ?? 0),
      };
    });
}

const usageZero = {
  requests: 0,
  ok: 0,
  errors: 0,
  aborted: 0,
  identityReplies: 0,
  imageRequests: 0,
  estimatedRequests: 0,
  inputTokens: 0,
  outputTokens: 0,
  inputCostMicros: 0,
  outputCostMicros: 0,
  unknownCostRequests: 0,
  billedMicros: 0,
  avgLatencyMs: null,
  p50LatencyMs: null,
  p95LatencyMs: null,
  avgTtftMs: null,
  p50TtftMs: null,
};

export async function usersData(
  prisma: PrismaClient,
  dir: Directory,
  payments: PaymentRow[],
  range: { from: Date; to: Date; previous: { from: Date; to: Date } | null },
  f: Filters,
  now = new Date(),
): Promise<Omit<UsersResponse, "range" | "generatedAt" | "refreshedAt">> {
  const { from, to, previous } = range;
  const today = dhakaDay(now);
  const shift = (d: string, days: number) => dhakaDay(dhakaStart(d) + days * DAY);
  const fromDate = dhakaDay(from);
  const toDate = dhakaDay(to.getTime() - 1);

  const [holders, online, dau, dauPrev, wau, wauPrev, mau, mauPrev, newUsers, newPrev, guests, guestsPrev, verified, snapshots] = await Promise.all([
    planHolders(prisma, now),
    onlineNow(prisma, now),
    activeBetween(prisma, today, today, false, f),
    activeBetween(prisma, shift(today, -1), shift(today, -1), false, f),
    activeBetween(prisma, shift(today, -6), today, false, f),
    activeBetween(prisma, shift(today, -13), shift(today, -7), false, f),
    activeBetween(prisma, shift(today, -29), today, false, f),
    activeBetween(prisma, shift(today, -59), shift(today, -30), false, f),
    prisma.user.count({ where: { isAnonymous: { not: true }, createdAt: { gte: from, lt: to } } }),
    previous ? prisma.user.count({ where: { isAnonymous: { not: true }, createdAt: { gte: previous.from, lt: previous.to } } }) : Promise.resolve(null),
    activeBetween(prisma, fromDate, toDate, true),
    previous ? activeBetween(prisma, dhakaDay(previous.from), dhakaDay(previous.to.getTime() - 1), true) : Promise.resolve(null),
    prisma.user.count({ where: { phoneNumberVerified: true } }),
    prisma.platformDaily.findMany({
      where: { day: { gte: new Date(`${fromDate}T00:00:00Z`), lte: new Date(`${toDate}T00:00:00Z`) } },
      orderBy: { day: "asc" },
    }),
  ]);

  // Registered and passes at the end of the previous period, from the daily snapshot.
  const prevSnap = previous ? await prisma.platformDaily.findUnique({ where: { day: new Date(`${dhakaDay(previous.to.getTime() - 1)}T00:00:00Z`) } }) : null;
  const prevPasses = (prevSnap?.activePasses ?? null) as Record<string, number> | null;

  const actives = await prisma.$queryRaw<Array<{ day: Date; users: number; guests: number }>>`
    SELECT "day", (count(DISTINCT "userId") FILTER (WHERE "planId" <> 'guest'))::int AS "users", (count(DISTINCT "userId") FILTER (WHERE "planId" = 'guest'))::int AS "guests"
    FROM "user_day" WHERE "day" >= ${fromDate}::date AND "day" <= ${toDate}::date GROUP BY 1`;
  const dates: string[] = [];
  for (let t = dhakaStart(fromDate); t <= dhakaStart(toDate) && dates.length < 400; t += DAY) dates.push(dhakaDay(t));
  const daily = dates.map((date) => {
    const a = actives.find((x) => new Date(x.day).toISOString().slice(0, 10) === date);
    const s = snapshots.find((x) => x.day.toISOString().slice(0, 10) === date);
    return {
      date,
      label: new Date(`${date}T06:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
      activeUsers: a?.users ?? 0,
      activeGuests: a?.guests ?? 0,
      newUsers: s?.newUsers ?? 0,
      registered: s?.registeredUsers ?? 0,
      passes: (s?.activePasses ?? {}) as Record<string, number>,
    };
  });

  // Heavy users in the range.
  const heavy = await prisma.$queryRaw<
    Array<{ userId: string; planId: string; requests: number; tokens: number; cost: number; errors: number; sessions: number; secs: number }>
  >`
    SELECT "userId", (array_agg("planId" ORDER BY "lastAt" DESC))[1] AS "planId", sum("requests")::float8 AS "requests", sum("inputTokens" + "outputTokens")::float8 AS "tokens",
      sum("costMicros")::float8 AS "cost", sum("errors")::float8 AS "errors", sum("sessions")::float8 AS "sessions", sum("activeSeconds")::float8 AS "secs"
    FROM "user_day" WHERE "day" >= ${fromDate}::date AND "day" <= ${toDate}::date ${f.plan ? Prisma.sql`AND "planId" = ${f.plan}` : Prisma.empty}
    GROUP BY 1 ORDER BY 4 DESC LIMIT 10`;

  // People near their plan's limits right now.
  const windows = await prisma.usageWindow.findMany({
    where: { tokensUsed: { gt: 0 }, updatedAt: { gte: new Date(now.getTime() - 8 * DAY) } },
    orderBy: { tokensUsed: "desc" },
    take: 300,
  });
  const windowUsers = [...new Set(windows.map((w) => w.userId))];
  const [people, passes, plans] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: [...new Set([...windowUsers, ...heavy.map((h) => h.userId)])] } },
      select: { id: true, name: true, email: true, isAnonymous: true },
    }),
    prisma.subscription.findMany({
      where: { userId: { in: windowUsers }, status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
      select: { userId: true, plan: true },
    }),
    prisma.plan.findMany(),
  ]);
  const person = new Map(people.map((p) => [p.id, p]));
  const nearLimit: UsersResponse["nearLimit"] = [];
  for (const userId of windowUsers) {
    const who = person.get(userId);
    if (!who) continue;
    const pass = passes.filter((p) => p.userId === userId).sort((a, b) => b.plan.priority - a.plan.priority)[0];
    const plan = pass?.plan ?? plans.find((p) => p.id === (who.isAnonymous ? "guest" : "free"));
    if (!plan || (f.plan && plan.id !== f.plan)) continue;
    const stored = windows.filter((w) => w.userId === userId).map((w) => ({ kind: w.kind, startedAt: w.startedAt, tokensUsed: w.tokensUsed }));
    for (const w of windowStatuses(planLimits(plan), stored, now)) {
      if (w.limit && w.used / w.limit >= 0.8) {
        nearLimit.push({
          id: userId,
          name: who.isAnonymous ? "Guest" : who.name || who.email,
          planId: plan.id,
          window: w.kind,
          used: w.used,
          limit: w.limit,
          resetsAt: w.resetsAt?.toISOString() ?? null,
        });
      }
    }
  }
  nearLimit.sort((a, b) => b.used / b.limit - a.used / a.limit);

  return {
    kpis: {
      registered: kpi(holders.registered, prevSnap?.registeredUsers ?? null),
      onlineNow: kpi(online),
      dau: kpi(dau, dauPrev),
      wau: kpi(wau, wauPrev),
      mau: kpi(mau, mauPrev),
      newUsers: kpi(newUsers, newPrev),
      activeGuests: kpi(guests, guestsPrev),
      phoneVerified: kpi(verified),
      freeUsers: kpi(holders.free),
      complimentary: kpi(holders.complimentary),
    },
    passes: dir.plans
      .filter((p) => p.priceBdt > 0)
      .map((p) => ({ planId: p.id, name: p.name, active: holders.byPlan.get(p.id)?.size ?? 0, previous: prevPasses ? (prevPasses[p.id] ?? 0) : null })),
    daily,
    plans: await planRows(prisma, dir, payments, from, to, f, now),
    heavyUsers: heavy.map((h) => {
      const who = person.get(h.userId);
      return {
        id: h.userId,
        name: who ? (who.isAnonymous ? "Guest" : who.name || who.email) : "Deleted account",
        planId: h.planId,
        requests: h.requests,
        tokens: h.tokens,
        costMicros: h.cost,
        errors: h.errors,
        sessions: h.sessions,
        activeSeconds: h.secs,
        deleted: !who,
        guest: Boolean(who?.isAnonymous),
      };
    }),
    nearLimit: nearLimit.slice(0, 20),
  };
}
