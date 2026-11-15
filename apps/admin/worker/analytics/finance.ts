/**
 * Money. Revenue is BDT; provider costs are USD, converted day by day at that day's rate.
 *   cash   = approved payments reviewed in the range, minus refunds made in the range
 *   earned = each pass's price (less refunds) spread evenly over the pass's days; the part inside
 *            the range counts. Payments without a pass count on the day they were approved.
 * Profit is an estimate: earned revenue − provider cost − other expenses, not accounting figures.
 */
import { Prisma, type PrismaClient } from "@repo/db";
import type { RateBook } from "@repo/server";
import type { FinanceResponse, Kpi } from "../../shared/analytics.ts";
import type { Directory } from "./names.ts";
import { DAY, dhakaDay, dhakaStart, earnedShare, type Filters } from "./range.ts";
import { usageWhere } from "./usage.ts";

export interface PaymentRow {
  id: string;
  userId: string;
  planId: string | null;
  kind: "PLAN" | "TOPUP";
  amountBdt: number;
  refundBdt: number | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "REFUNDED";
  createdAt: Date;
  reviewedAt: Date | null;
  refundedAt: Date | null;
  subscription: { id: string; startsAt: Date; endsAt: Date; planId: string } | null;
}

export async function loadPayments(prisma: PrismaClient, f: Filters): Promise<PaymentRow[]> {
  return prisma.payment.findMany({
    where: f.plan ? { planId: f.plan } : undefined,
    select: {
      id: true,
      userId: true,
      planId: true,
      kind: true,
      amountBdt: true,
      refundBdt: true,
      status: true,
      createdAt: true,
      reviewedAt: true,
      refundedAt: true,
      subscription: { select: { id: true, startsAt: true, endsAt: true, planId: true } },
    },
  });
}

const kept = (p: PaymentRow) => p.amountBdt - (p.refundBdt ?? 0);
const paid = (p: PaymentRow) => p.status === "APPROVED" || p.status === "REFUNDED";

/** Cash moved in [from, to): approvals in, refunds out. */
export function cashIn(payments: PaymentRow[], from: Date, to: Date, planId?: string): number {
  let sum = 0;
  for (const p of payments) {
    if (planId && p.planId !== planId) continue;
    const at = p.reviewedAt ?? p.createdAt;
    if (paid(p) && at >= from && at < to) sum += p.amountBdt;
    if (p.refundedAt && p.refundedAt >= from && p.refundedAt < to) sum -= p.refundBdt ?? 0;
  }
  return sum;
}

/** Revenue earned in [from, to). */
export function earnedIn(payments: PaymentRow[], from: Date, to: Date, planId?: string): number {
  let sum = 0;
  for (const p of payments) {
    if (!paid(p) || (planId && p.planId !== planId)) continue;
    if (p.subscription) sum += earnedShare(kept(p), p.subscription.startsAt, p.subscription.endsAt, from, to);
    else {
      const at = p.reviewedAt ?? p.createdAt;
      if (at >= from && at < to) sum += kept(p);
    }
  }
  return sum;
}

/** Provider cost per Dhaka day (micro-USD), optionally per plan. */
export async function dailyCosts(
  prisma: PrismaClient,
  from: Date,
  to: Date,
  f: Filters,
): Promise<Array<{ day: string; planId: string; micros: number; requests: number }>> {
  const rows = await prisma.$queryRaw<Array<{ day: Date; planId: string; micros: number; requests: number }>>`
    SELECT ("hour" + interval '6 hours')::date AS "day", "planId",
      sum("inputCostMicros" + "outputCostMicros")::float8 AS "micros", sum("requests")::float8 AS "requests"
    FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY 1, 2`;
  return rows.map((r) => ({ day: new Date(r.day).toISOString().slice(0, 10), planId: r.planId, micros: r.micros, requests: r.requests }));
}

/** Converts daily USD costs to BDT with each day's rate (null when no rate is known yet). */
export function toBdt(costs: Array<{ day: string; micros: number }>, rates: RateBook): number | null {
  let sum = 0;
  for (const c of costs) {
    if (!c.micros) continue;
    const rate = rates.on(c.day);
    if (rate === null) return null;
    sum += (c.micros / 1e6) * rate;
  }
  return sum;
}

export async function expensesIn(prisma: PrismaClient, fromDate: string, toDate: string, rates: RateBook) {
  const rows = await prisma.expense.findMany({
    where: { date: { gte: new Date(`${fromDate}T00:00:00Z`), lte: new Date(`${toDate}T00:00:00Z`) } },
    orderBy: { date: "desc" },
  });
  return rows.map((e) => {
    const date = e.date.toISOString().slice(0, 10);
    const amount = Number(e.amount);
    const rate = rates.on(date);
    return {
      id: e.id,
      date,
      category: e.category,
      amount,
      currency: (e.currency === "USD" ? "USD" : "BDT") as "BDT" | "USD",
      amountBdt: e.currency === "USD" ? (rate === null ? null : amount * rate) : amount,
      note: e.note,
    };
  });
}

const kpi = (value: number, previous: number | null): Kpi => ({ value, previous });
const sumBdt = (rows: Array<{ amountBdt: number | null }>) => rows.reduce((s, r) => s + (r.amountBdt ?? 0), 0);

export async function financeData(
  prisma: PrismaClient,
  dir: Directory,
  rates: RateBook,
  range: { from: Date; to: Date; previous: { from: Date; to: Date } | null },
  f: Filters,
  now = new Date(),
): Promise<Omit<FinanceResponse, "range" | "generatedAt" | "refreshedAt" | "fx">> {
  const { from, to, previous } = range;
  const payments = await loadPayments(prisma, f);
  const [costs, prevCosts, expenses, prevExpenses] = await Promise.all([
    dailyCosts(prisma, from, to, f),
    previous ? dailyCosts(prisma, previous.from, previous.to, f) : Promise.resolve(null),
    expensesIn(prisma, dhakaDay(from), dhakaDay(to.getTime() - 1), rates),
    previous ? expensesIn(prisma, dhakaDay(previous.from), dhakaDay(previous.to.getTime() - 1), rates) : Promise.resolve(null),
  ]);
  const costMicros = costs.reduce((s, c) => s + c.micros, 0);
  const costBdt = toBdt(costs, rates);
  const prevCostMicros = prevCosts ? prevCosts.reduce((s, c) => s + c.micros, 0) : null;
  const prevCostBdt = prevCosts ? toBdt(prevCosts, rates) : null;
  const earned = earnedIn(payments, from, to);
  const prevEarned = previous ? earnedIn(payments, previous.from, previous.to) : null;
  const expensesBdt = sumBdt(expenses);
  const prevExpensesBdt = prevExpenses ? sumBdt(prevExpenses) : null;
  const inRange = (d: Date | null) => d !== null && d >= from && d < to;

  const count = (rows: PaymentRow[], amount: (p: PaymentRow) => number) => ({ count: rows.length, amountBdt: rows.reduce((s, p) => s + amount(p), 0) });
  const unknown = await prisma.$queryRaw<
    Array<{ n: number }>
  >`SELECT coalesce(sum("unknownCostRequests"), 0)::float8 AS "n" FROM "usage_hourly" WHERE ${usageWhere(from, to, f)}`;

  // ── Per plan ──
  const subs = await prisma.subscription.findMany({
    where: { startsAt: { lt: to }, endsAt: { gt: from }, ...(f.plan ? { planId: f.plan } : {}) },
    select: { id: true, userId: true, planId: true, startsAt: true, endsAt: true, status: true, paymentId: true },
  });
  const paymentById = new Map(payments.map((p) => [p.id, p]));
  const byPlan = dir.plans
    .filter((p) => p.priceBdt > 0 && (!f.plan || p.id === f.plan))
    .map((plan) => {
      const planSubs = subs.filter((s) => s.planId === plan.id);
      const payingUsers = new Set(
        planSubs.filter((s) => s.paymentId && paymentById.get(s.paymentId) && paid(paymentById.get(s.paymentId)!)).map((s) => s.userId),
      );
      const compUsers = new Set(planSubs.filter((s) => !s.paymentId).map((s) => s.userId));
      const planCosts = costs.filter((c) => c.planId === plan.id);
      const pCostMicros = planCosts.reduce((s, c) => s + c.micros, 0);
      const pCostBdt = toBdt(planCosts, rates) ?? 0;
      const pEarned = earnedIn(payments, from, to, plan.id);
      const subscribers = payingUsers.size + compUsers.size;
      return {
        planId: plan.id,
        name: plan.name,
        priceBdt: plan.priceBdt,
        payingSubscribers: payingUsers.size,
        complimentary: compUsers.size,
        cashBdt: cashIn(payments, from, to, plan.id),
        earnedBdt: pEarned,
        costMicros: pCostMicros,
        costBdt: pCostBdt,
        avgCostPerSubscriberBdt: subscribers ? pCostBdt / subscribers : null,
        avgRevenuePerSubscriberBdt: payingUsers.size ? pEarned / payingUsers.size : null,
        grossProfitBdt: pEarned - pCostBdt,
        marginPct: pEarned > 0 ? ((pEarned - pCostBdt) / pEarned) * 100 : null,
      };
    });

  // ── Last 12 months ──
  const thisMonth = dhakaDay(now).slice(0, 7);
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const [y, m] = thisMonth.split("-").map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const firstMonth = new Date(dhakaStart(`${months[0]}-01`));
  const yearCosts = await dailyCosts(prisma, firstMonth, now, f);
  const yearExpenses = await expensesIn(prisma, `${months[0]}-01`, dhakaDay(now), rates);
  const monthly = months.map((month) => {
    const start = new Date(dhakaStart(`${month}-01`));
    const [y, m] = month.split("-").map(Number) as [number, number];
    const next = new Date(dhakaStart(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)));
    const end = next > now ? now : next;
    const mCost =
      toBdt(
        yearCosts.filter((c) => c.day.startsWith(month)),
        rates,
      ) ?? 0;
    const mExp = sumBdt(yearExpenses.filter((e) => e.date.startsWith(month)));
    const mEarned = earnedIn(payments, start, end);
    return {
      month,
      label: `${new Date(`${month}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "short" })} '${month.slice(2, 4)}`,
      cashBdt: cashIn(payments, start, end),
      earnedBdt: mEarned,
      costBdt: mCost,
      expensesBdt: mExp,
      profitBdt: mEarned - mCost - mExp,
    };
  });

  // ── Costs broken down ──
  const groups = await prisma.$queryRaw<
    Array<{ providerId: string; modelKey: string; planId: string; micros: number; inMicros: number; outMicros: number; requests: number; ok: number }>
  >`
    SELECT "providerId", "modelKey", "planId", sum("inputCostMicros" + "outputCostMicros")::float8 AS "micros",
      sum("inputCostMicros")::float8 AS "inMicros", sum("outputCostMicros")::float8 AS "outMicros",
      sum("requests")::float8 AS "requests", coalesce(sum("requests") FILTER (WHERE "status" = 'OK'), 0)::float8 AS "ok"
    FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY 1, 2, 3`;
  const users = await prisma.$queryRaw<Array<{ planId: string; users: number }>>`
    SELECT "planId", count(DISTINCT "userId")::int AS "users" FROM "user_day"
    WHERE "day" >= ${dhakaDay(from)}::date AND "day" <= ${dhakaDay(to.getTime() - 1)}::date ${f.plan ? Prisma.sql`AND "planId" = ${f.plan}` : Prisma.empty}
    GROUP BY 1`;
  const sumBy = <K extends "providerId" | "modelKey" | "planId">(k: K) => {
    const m = new Map<string, { micros: number; requests: number }>();
    for (const g of groups) {
      const e = m.get(g[k]) ?? { micros: 0, requests: 0 };
      e.micros += g.micros;
      e.requests += g.requests;
      m.set(g[k], e);
    }
    return m;
  };
  const totalUsers = users.reduce((s, u) => s + u.users, 0);
  const ok = groups.reduce((s, g) => s + g.ok, 0);
  const freePlans = new Set(dir.plans.filter((p) => p.priceBdt === 0).map((p) => p.id));
  const costsBreakdown = {
    byProvider: [...sumBy("providerId")]
      .filter(([id]) => id)
      .map(([id, v]) => ({ id, name: dir.provider(id).name, costMicros: v.micros, requests: v.requests }))
      .sort((a, b) => b.costMicros - a.costMicros),
    byModel: [...sumBy("modelKey")]
      .filter(([k]) => k)
      .map(([key, v]) => ({ key, name: dir.model(key), costMicros: v.micros, requests: v.requests }))
      .sort((a, b) => b.costMicros - a.costMicros)
      .slice(0, 12),
    byPlan: [...sumBy("planId")]
      .map(([id, v]) => ({ id, name: dir.plan(id).name, costMicros: v.micros, requests: v.requests, users: users.find((u) => u.planId === id)?.users ?? 0 }))
      .sort((a, b) => dir.plan(a.id).sortOrder - dir.plan(b.id).sortOrder),
    inputMicros: groups.reduce((s, g) => s + g.inMicros, 0),
    outputMicros: groups.reduce((s, g) => s + g.outMicros, 0),
    perMessageMicros: ok ? costMicros / ok : null,
    perActiveUserMicros: totalUsers ? costMicros / totalUsers : null,
    freeUsersMicros: groups.filter((g) => freePlans.has(g.planId)).reduce((s, g) => s + g.micros, 0),
    paidUsersMicros: groups.filter((g) => !freePlans.has(g.planId)).reduce((s, g) => s + g.micros, 0),
  };

  // ── Passes in the range: what each paid, and what serving them cost ──
  const passCosts = subs.length
    ? await prisma.$queryRaw<Array<{ id: string; micros: number }>>`
        SELECT s."id", coalesce(sum(r."inputCostMicros" + r."outputCostMicros"), 0)::float8 AS "micros"
        FROM "subscription" s
        LEFT JOIN "request_log" r ON r."userId" = s."userId" AND r."createdAt" >= s."startsAt" AND r."createdAt" < s."endsAt" AND r."planId" = s."planId"
        WHERE s."id" IN (${Prisma.join(subs.map((s) => s.id))})
        GROUP BY s."id"`
    : [];
  const passUsers = new Map(
    (await prisma.user.findMany({ where: { id: { in: [...new Set(subs.map((s) => s.userId))] } }, select: { id: true, name: true, email: true } })).map((u) => [
      u.id,
      u.name || u.email,
    ]),
  );
  const latestRate = rates.latest?.rate ?? null;
  const passes = subs
    .map((s) => {
      const p = s.paymentId ? paymentById.get(s.paymentId) : undefined;
      const micros = passCosts.find((c) => c.id === s.id)?.micros ?? 0;
      const paidBdt = p && paid(p) ? kept(p) : 0;
      // A pass spans many days: its cost is shown at today's rate (the column header says so).
      const cBdt = latestRate === null ? 0 : (micros / 1e6) * latestRate;
      return {
        id: s.id,
        userId: s.userId,
        user: passUsers.get(s.userId) ?? "Deleted account",
        planId: s.planId,
        planName: dir.plan(s.planId).name,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        paidBdt,
        earnedInRangeBdt: p && paid(p) ? earnedShare(paidBdt, s.startsAt, s.endsAt, from, to) : 0,
        costMicros: micros,
        costBdt: cBdt,
        marginBdt: paidBdt - cBdt,
        status: !s.paymentId ? "Complimentary" : s.status === "CANCELLED" ? "Ended early" : s.endsAt <= now ? "Finished" : "Active",
      };
    })
    .sort((a, b) => b.costMicros - a.costMicros || b.paidBdt - a.paidBdt)
    .slice(0, 50);

  // ── Forecast for this month ──
  const monthStart = new Date(dhakaStart(`${thisMonth}-01`));
  const [yy, mm] = thisMonth.split("-").map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const daysElapsed = (now.getTime() - monthStart.getTime()) / DAY;
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const [mtd, week] = await Promise.all([
    prisma.$queryRaw<
      Array<{ micros: number }>
    >`SELECT coalesce(sum("inputCostMicros" + "outputCostMicros"), 0)::float8 AS "micros" FROM "usage_hourly" WHERE ${usageWhere(monthStart, now, f)}`,
    prisma.$queryRaw<Array<{ micros: number; requests: number; tokens: number }>>`
      SELECT coalesce(sum("inputCostMicros" + "outputCostMicros"), 0)::float8 AS "micros", coalesce(sum("requests"), 0)::float8 AS "requests",
        coalesce(sum("inputTokens" + "outputTokens"), 0)::float8 AS "tokens"
      FROM "usage_hourly" WHERE ${usageWhere(weekAgo, now, f)}`,
  ]);
  const costPerDay = (week[0]?.micros ?? 0) / 7;
  const costMtd = mtd[0]?.micros ?? 0;
  const cashMtd = cashIn(payments, monthStart, now);
  const cashPerDay = cashIn(payments, new Date(now.getTime() - 30 * DAY), now) / 30;
  const remaining = Math.max(0, daysInMonth - daysElapsed);
  const soon = await prisma.subscription.findMany({
    where: { status: "ACTIVE", endsAt: { gt: now, lte: new Date(now.getTime() + 7 * DAY) }, paymentId: { not: null } },
    select: { planId: true },
  });

  return {
    cards: {
      cashBdt: kpi(cashIn(payments, from, to), previous ? cashIn(payments, previous.from, previous.to) : null),
      earnedBdt: kpi(earned, prevEarned),
      pending: count(
        payments.filter((p) => p.status === "PENDING"),
        (p) => p.amountBdt,
      ),
      rejected: count(
        payments.filter((p) => p.status === "REJECTED" && inRange(p.reviewedAt)),
        (p) => p.amountBdt,
      ),
      refunded: count(
        payments.filter((p) => inRange(p.refundedAt)),
        (p) => p.refundBdt ?? 0,
      ),
      approved: count(
        payments.filter((p) => paid(p) && inRange(p.reviewedAt ?? p.createdAt)),
        (p) => p.amountBdt,
      ),
      costMicros: kpi(costMicros, prevCostMicros),
      costBdt: kpi(costBdt ?? 0, prevCostBdt),
      expensesBdt: kpi(expensesBdt, prevExpensesBdt),
      profitBdt: kpi(earned - (costBdt ?? 0) - expensesBdt, prevEarned === null ? null : prevEarned - (prevCostBdt ?? 0) - (prevExpensesBdt ?? 0)),
      unknownCostRequests: unknown[0]?.n ?? 0,
    },
    byPlan,
    monthly,
    costs: costsBreakdown,
    passes,
    forecast: {
      daysElapsed: Math.round(daysElapsed * 10) / 10,
      daysInMonth,
      costMtdMicros: costMtd,
      costMonthMicros: costMtd + costPerDay * remaining,
      costPerDayMicros: costPerDay,
      cashMtdBdt: cashMtd,
      cashMonthBdt: cashMtd + cashPerDay * remaining,
      expiringPasses: soon.length,
      expiringValueBdt: soon.reduce((s, x) => s + dir.plan(x.planId).priceBdt, 0),
      requestsPerDay: (week[0]?.requests ?? 0) / 7,
      tokensPerDay: (week[0]?.tokens ?? 0) / 7,
    },
    expenses,
  };
}
