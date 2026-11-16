/**
 * Queries over the hourly summaries (usage_hourly, attempt_hourly). Every number on the dashboard
 * that counts messages, tokens or cost comes through here, so all views add up the same way.
 */
import { Prisma, type PrismaClient } from "@repo/db";
import { LATENCY_BUCKETS_MS } from "@repo/server";
import type { CallStats, Grain, UsageRow, UsageTotals } from "../../shared/analytics.ts";
import { DHAKA_MS, percentile, type Filters } from "./range.ts";

const HIST_LEN = LATENCY_BUCKETS_MS.length + 1;

/** Columns a summary can be grouped by. */
export const DIMS = [
  "planId",
  "requestedModelId",
  "modelId",
  "providerId",
  "keyId",
  "providerModelId",
  "modelKey",
  "upstreamModel",
  "answeredBy",
  "status",
  "errorKind",
] as const;
export type Dim = (typeof DIMS)[number];

export function usageWhere(from: Date, to: Date, f: Filters = {}): Prisma.Sql {
  const parts = [Prisma.sql`"hour" >= ${from} AND "hour" < ${to}`];
  if (f.plan) parts.push(Prisma.sql`"planId" = ${f.plan}`);
  if (f.provider) parts.push(Prisma.sql`"providerId" = ${f.provider}`);
  if (f.key) parts.push(Prisma.sql`"keyId" = ${f.key}`);
  if (f.model) parts.push(Prisma.sql`"modelKey" = ${f.model}`);
  return Prisma.join(parts, " AND ");
}

const histSum = (column: string) =>
  `ARRAY[${Array.from({ length: HIST_LEN }, (_, i) => `coalesce(sum("${column}"[${i + 1}]) FILTER (WHERE "status" = 'OK'), 0)::float8`).join(", ")}]`;

const METRICS = Prisma.raw(`
  coalesce(sum("requests"), 0)::float8 AS "requests",
  coalesce(sum("requests") FILTER (WHERE "status" = 'OK'), 0)::float8 AS "ok",
  coalesce(sum("requests") FILTER (WHERE "status" = 'ERROR'), 0)::float8 AS "errors",
  coalesce(sum("requests") FILTER (WHERE "status" = 'ABORTED'), 0)::float8 AS "aborted",
  coalesce(sum("requests") FILTER (WHERE "answeredBy" = 'IDENTITY'), 0)::float8 AS "identityReplies",
  coalesce(sum("imageRequests"), 0)::float8 AS "imageRequests",
  coalesce(sum("estimatedRequests"), 0)::float8 AS "estimatedRequests",
  coalesce(sum("inputTokens"), 0)::float8 AS "inputTokens",
  coalesce(sum("outputTokens"), 0)::float8 AS "outputTokens",
  coalesce(sum("inputCostMicros"), 0)::float8 AS "inputCostMicros",
  coalesce(sum("outputCostMicros"), 0)::float8 AS "outputCostMicros",
  coalesce(sum("unknownCostRequests"), 0)::float8 AS "unknownCostRequests",
  coalesce(sum("billedCostMicros"), 0)::float8 AS "billedMicros",
  coalesce(sum("latencySumMs") FILTER (WHERE "status" = 'OK'), 0)::float8 AS "latencySum",
  coalesce(sum("ttftSumMs") FILTER (WHERE "status" = 'OK'), 0)::float8 AS "ttftSum",
  coalesce(sum("ttftCount") FILTER (WHERE "status" = 'OK'), 0)::float8 AS "ttftCount",
  ${histSum("latencyHist")} AS "latencyHist",
  ${histSum("ttftHist")} AS "ttftHist"`);

interface RawMetrics {
  requests: number;
  ok: number;
  errors: number;
  aborted: number;
  identityReplies: number;
  imageRequests: number;
  estimatedRequests: number;
  inputTokens: number;
  outputTokens: number;
  inputCostMicros: number;
  outputCostMicros: number;
  unknownCostRequests: number;
  billedMicros: number;
  latencySum: number;
  ttftSum: number;
  ttftCount: number;
  latencyHist: number[];
  ttftHist: number[];
}

export const EMPTY_TOTALS: UsageTotals = {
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

function toTotals(r: RawMetrics | undefined): UsageTotals {
  if (!r) return { ...EMPTY_TOTALS };
  const lat = r.latencyHist.map(Number);
  const ttft = r.ttftHist.map(Number);
  return {
    requests: r.requests,
    ok: r.ok,
    errors: r.errors,
    aborted: r.aborted,
    identityReplies: r.identityReplies,
    imageRequests: r.imageRequests,
    estimatedRequests: r.estimatedRequests,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    inputCostMicros: r.inputCostMicros,
    outputCostMicros: r.outputCostMicros,
    unknownCostRequests: r.unknownCostRequests,
    billedMicros: r.billedMicros,
    avgLatencyMs: r.ok ? Math.round(r.latencySum / r.ok) : null,
    p50LatencyMs: percentile(lat, LATENCY_BUCKETS_MS, 0.5),
    p95LatencyMs: percentile(lat, LATENCY_BUCKETS_MS, 0.95),
    avgTtftMs: r.ttftCount ? Math.round(r.ttftSum / r.ttftCount) : null,
    p50TtftMs: percentile(ttft, LATENCY_BUCKETS_MS, 0.5),
  };
}

/** Success rate leaves out cancelled messages (the user stopped them). */
export function withRate(t: UsageTotals): UsageRow {
  const judged = t.ok + t.errors;
  return { ...t, successRate: judged ? t.ok / judged : null };
}

export async function usageTotals(prisma: PrismaClient, from: Date, to: Date, f: Filters = {}): Promise<UsageTotals> {
  const [row] = await prisma.$queryRaw<RawMetrics[]>`SELECT ${METRICS} FROM "usage_hourly" WHERE ${usageWhere(from, to, f)}`;
  return toTotals(row);
}

/** Totals per combination of the given columns. */
export async function usageGroups<D extends Dim>(
  prisma: PrismaClient,
  from: Date,
  to: Date,
  dims: D[],
  f: Filters = {},
): Promise<Array<Record<D, string> & UsageTotals>> {
  const cols = Prisma.raw(dims.map((d) => `"${d}"::text AS "${d}"`).join(", "));
  const group = Prisma.raw(dims.map((_, i) => String(i + 1)).join(", "));
  const rows = await prisma.$queryRaw<Array<RawMetrics & Record<D, string>>>`
    SELECT ${cols}, ${METRICS} FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY ${group}`;
  return rows.map((r) => ({ ...(Object.fromEntries(dims.map((d) => [d, r[d]])) as unknown as Record<D, string>), ...toTotals(r) }));
}

/** SQL for the start of a Dhaka bucket containing "hour". Weeks start on Saturday. */
export function bucketSql(grain: Grain): Prisma.Sql {
  const shift = `interval '${DHAKA_MS / 3_600_000} hours'`;
  switch (grain) {
    case "hour":
      return Prisma.raw(`"hour"`);
    case "day":
      return Prisma.raw(`date_trunc('day', "hour" + ${shift}) - ${shift}`);
    case "week":
      return Prisma.raw(`date_trunc('week', "hour" + ${shift} + interval '2 days') - interval '2 days' - ${shift}`);
    default:
      return Prisma.raw(`date_trunc('month', "hour" + ${shift}) - ${shift}`);
  }
}

export interface BucketMetrics {
  requests: number;
  ok: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

/** Per-bucket totals keyed by bucket start (epoch ms). */
export async function usageSeries(prisma: PrismaClient, from: Date, to: Date, grain: Grain, f: Filters = {}): Promise<Map<number, BucketMetrics>> {
  const rows = await prisma.$queryRaw<Array<BucketMetrics & { b: Date }>>`
    SELECT ${bucketSql(grain)} AS "b",
      coalesce(sum("requests"), 0)::float8 AS "requests",
      coalesce(sum("requests") FILTER (WHERE "status" = 'OK'), 0)::float8 AS "ok",
      coalesce(sum("requests") FILTER (WHERE "status" = 'ERROR'), 0)::float8 AS "errors",
      coalesce(sum("inputTokens"), 0)::float8 AS "inputTokens",
      coalesce(sum("outputTokens"), 0)::float8 AS "outputTokens",
      coalesce(sum("inputCostMicros" + "outputCostMicros"), 0)::float8 AS "costMicros"
    FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY 1`;
  return new Map(rows.map((r) => [new Date(r.b).getTime(), r]));
}

// ── Provider calls (attempt_hourly) ──

export type CallDim = "providerId" | "keyId" | "providerModelId" | "modelKey";

interface RawCalls {
  attempts: number;
  okCalls: number;
  rateLimited: number;
  timeouts: number;
  authErrors: number;
  quotaErrors: number;
  msSum: number;
}

const EMPTY_CALLS: CallStats = {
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
};

/** Call counts per group in the range, plus the last success and failure ever seen. */
export async function callStats(prisma: PrismaClient, from: Date, to: Date, dims: CallDim[], f: Filters = {}): Promise<Map<string, CallStats>> {
  const cols = Prisma.raw(dims.map((d) => `"${d}"`).join(", "));
  const keyOf = (r: Record<string, unknown>) => dims.map((d) => String(r[d] ?? "")).join("|");
  const filter = [Prisma.sql`TRUE`];
  if (f.provider) filter.push(Prisma.sql`"providerId" = ${f.provider}`);
  if (f.key) filter.push(Prisma.sql`"keyId" = ${f.key}`);
  if (f.model) filter.push(Prisma.sql`"modelKey" = ${f.model}`);
  const extra = Prisma.join(filter, " AND ");
  const [inRange, last] = await Promise.all([
    prisma.$queryRaw<Array<RawCalls & Record<string, string>>>`
      SELECT ${cols},
        sum("attempts")::float8 AS "attempts",
        coalesce(sum("attempts") FILTER (WHERE "kind" = 'ok'), 0)::float8 AS "okCalls",
        coalesce(sum("attempts") FILTER (WHERE "kind" IN ('rate_limited', 'model_busy')), 0)::float8 AS "rateLimited",
        coalesce(sum("attempts") FILTER (WHERE "kind" IN ('timeout', 'network')), 0)::float8 AS "timeouts",
        coalesce(sum("attempts") FILTER (WHERE "kind" IN ('auth', 'forbidden', 'region')), 0)::float8 AS "authErrors",
        coalesce(sum("attempts") FILTER (WHERE "kind" = 'quota'), 0)::float8 AS "quotaErrors",
        coalesce(sum("msSum"), 0)::float8 AS "msSum"
      FROM "attempt_hourly" WHERE "hour" >= ${from} AND "hour" < ${to} AND ${extra} GROUP BY ${cols}`,
    prisma.$queryRaw<Array<{ lastOk: Date | null; lastFail: Date | null } & Record<string, string>>>`
      SELECT ${cols}, max("lastAt") FILTER (WHERE "kind" = 'ok') AS "lastOk", max("lastAt") FILTER (WHERE "kind" NOT IN ('ok', 'bad_request')) AS "lastFail"
      FROM "attempt_hourly" WHERE ${extra} GROUP BY ${cols}`,
  ]);
  const out = new Map<string, CallStats>();
  for (const r of last) {
    out.set(keyOf(r), {
      ...EMPTY_CALLS,
      lastOkAt: r.lastOk ? new Date(r.lastOk).toISOString() : null,
      lastFailAt: r.lastFail ? new Date(r.lastFail).toISOString() : null,
    });
  }
  for (const r of inRange) {
    const base = out.get(keyOf(r)) ?? { ...EMPTY_CALLS };
    const failed = r.attempts - r.okCalls;
    out.set(keyOf(r), {
      ...base,
      attempts: r.attempts,
      okCalls: r.okCalls,
      rateLimited: r.rateLimited,
      timeouts: r.timeouts,
      authErrors: r.authErrors,
      quotaErrors: r.quotaErrors,
      otherErrors: Math.max(0, failed - r.rateLimited - r.timeouts - r.authErrors - r.quotaErrors),
      avgCallMs: r.attempts ? Math.round(r.msSum / r.attempts) : null,
    });
  }
  return out;
}

export const emptyCalls = (): CallStats => ({ ...EMPTY_CALLS });

/** Adds up totals (latency averages weighted by answered messages; percentiles dropped). */
export function addTotals(rows: UsageTotals[]): UsageTotals {
  const sum = { ...EMPTY_TOTALS };
  let latW = 0;
  let ttftW = 0;
  let lat = 0;
  let ttft = 0;
  for (const r of rows) {
    for (const k of [
      "requests",
      "ok",
      "errors",
      "aborted",
      "identityReplies",
      "imageRequests",
      "estimatedRequests",
      "inputTokens",
      "outputTokens",
      "inputCostMicros",
      "outputCostMicros",
      "unknownCostRequests",
      "billedMicros",
    ] as const) {
      sum[k] += r[k];
    }
    if (r.avgLatencyMs !== null) ((lat += r.avgLatencyMs * r.ok), (latW += r.ok));
    if (r.avgTtftMs !== null) ((ttft += r.avgTtftMs * r.ok), (ttftW += r.ok));
  }
  sum.avgLatencyMs = latW ? Math.round(lat / latW) : null;
  sum.avgTtftMs = ttftW ? Math.round(ttft / ttftW) : null;
  return sum;
}

export function addCalls(rows: CallStats[]): CallStats {
  const out = emptyCalls();
  let ms = 0;
  for (const r of rows) {
    out.attempts += r.attempts;
    out.okCalls += r.okCalls;
    out.rateLimited += r.rateLimited;
    out.timeouts += r.timeouts;
    out.authErrors += r.authErrors;
    out.quotaErrors += r.quotaErrors;
    out.otherErrors += r.otherErrors;
    ms += (r.avgCallMs ?? 0) * r.attempts;
    if (r.lastOkAt && (!out.lastOkAt || r.lastOkAt > out.lastOkAt)) out.lastOkAt = r.lastOkAt;
    if (r.lastFailAt && (!out.lastFailAt || r.lastFailAt > out.lastFailAt)) out.lastFailAt = r.lastFailAt;
  }
  out.avgCallMs = out.attempts ? Math.round(ms / out.attempts) : null;
  return out;
}
