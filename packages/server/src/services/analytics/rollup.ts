/**
 * Analytics summaries: hourly usage, hourly provider calls, users per day and a daily platform
 * snapshot, rebuilt from the raw logs. Each run recomputes from one hour before the last run
 * (idempotent: delete + insert), so late rows are always picked up and nothing is counted twice.
 * Runs from the API Worker's cron every 5 minutes, and from the dashboard when the data is stale.
 */
import { modelKey } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { DAY_MS_, dhakaDate, dhakaDayStart, floorHour, HOUR_MS } from "./time.ts";

/** Upper edges of the latency buckets (ms); the last bucket is "60 s or more". */
export const LATENCY_BUCKETS_MS = [250, 500, 1000, 2000, 4000, 8000, 15000, 30000, 60000] as const;

const SETTING_KEY = "analytics.rollup";
const LOCK_ID = 7_420_001;

/** `count(*) FILTER (...)` per bucket, as an int[] expression. */
function histogram(column: string): string {
  const parts: string[] = [];
  let lower: number | null = null;
  for (const upper of LATENCY_BUCKETS_MS) {
    parts.push(`count(*) FILTER (WHERE ${column} IS NOT NULL${lower === null ? "" : ` AND ${column} >= ${lower}`} AND ${column} < ${upper})`);
    lower = upper;
  }
  parts.push(`count(*) FILTER (WHERE ${column} >= ${lower})`);
  return `ARRAY[${parts.join(", ")}]::int[]`;
}

const USAGE_SQL = `
INSERT INTO "usage_hourly" ("hour","planId","requestedModelId","modelId","providerId","keyId","providerModelId","modelKey","upstreamModel",
  "answeredBy","status","errorKind","requests","imageRequests","estimatedRequests","inputTokens","outputTokens","inputCostMicros","outputCostMicros",
  "unknownCostRequests","billedCostMicros","latencySumMs","ttftSumMs","ttftCount","latencyHist","ttftHist")
SELECT date_trunc('hour', "createdAt"), coalesce("planId", ''), coalesce("requestedModelId", "modelId"), "modelId", coalesce("providerId", ''),
  coalesce("providerKeyId", ''), coalesce("providerModelId", ''), coalesce("modelKey", ''), coalesce("upstreamModel", ''),
  "answeredBy", "status", coalesce("errorKind", ''),
  count(*)::int, (count(*) FILTER (WHERE "imageCount" > 0))::int, (count(*) FILTER (WHERE "tokensEstimated"))::int,
  sum("inputTokens")::bigint, sum("outputTokens")::bigint, sum("inputCostMicros")::bigint, sum("outputCostMicros")::bigint,
  (count(*) FILTER (WHERE "costStatus" = 'UNKNOWN'))::int, sum("costMicros")::bigint,
  sum("latencyMs")::bigint, coalesce(sum("ttftMs"), 0)::bigint, count("ttftMs")::int,
  ${histogram(`"latencyMs"`)}, ${histogram(`"ttftMs"`)}
FROM "request_log" WHERE "createdAt" >= $1
GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12`;

const ATTEMPT_SQL = `
INSERT INTO "attempt_hourly" ("hour","providerId","keyId","providerModelId","modelKey","upstreamModel","kind","attempts","msSum","lastAt")
SELECT date_trunc('hour', "createdAt"), "providerId", "keyId", coalesce("providerModelId", ''), coalesce("modelKey", ''), coalesce("upstreamModel", ''),
  "kind", count(*)::int, sum("ms")::bigint, max("createdAt")
FROM "request_attempt" WHERE "createdAt" >= $1
GROUP BY 1,2,3,4,5,6,7`;

/** Users per Dhaka day; sessions are messages less than 30 minutes apart. */
const USER_DAY_SQL = `
INSERT INTO "user_day" ("day","userId","planId","requests","ok","errors","imageRequests","inputTokens","outputTokens","costMicros","billedMicros",
  "firstAt","lastAt","sessions","activeSeconds")
WITH r AS (
  SELECT "userId", coalesce("planId", '') AS plan, ("createdAt" + interval '6 hours')::date AS day,
    "createdAt" AS done, coalesce("startedAt", "createdAt") AS began, "status", "imageCount",
    "inputTokens", "outputTokens", ("inputCostMicros" + "outputCostMicros") AS cost, "costMicros" AS billed
  FROM "request_log" WHERE "createdAt" >= $1
), m AS (
  SELECT r.*, CASE WHEN lag(done) OVER w IS NULL OR began - lag(done) OVER w > interval '30 minutes' THEN 1 ELSE 0 END AS starts
  FROM r WINDOW w AS (PARTITION BY "userId", plan, day ORDER BY done)
), n AS (
  SELECT m.*, sum(starts) OVER (PARTITION BY "userId", plan, day ORDER BY done ROWS UNBOUNDED PRECEDING) AS session FROM m
), sess AS (
  SELECT "userId", plan, day, count(*) AS sessions, sum(extract(epoch FROM (b - a))) AS secs
  FROM (SELECT "userId", plan, day, session, min(began) AS a, max(done) AS b FROM n GROUP BY 1, 2, 3, 4) x
  GROUP BY 1, 2, 3
)
SELECT r.day, r."userId", r.plan, count(*)::int, (count(*) FILTER (WHERE r."status" = 'OK'))::int, (count(*) FILTER (WHERE r."status" = 'ERROR'))::int,
  (count(*) FILTER (WHERE r."imageCount" > 0))::int, sum(r."inputTokens")::bigint, sum(r."outputTokens")::bigint, sum(r.cost)::bigint, sum(r.billed)::bigint,
  min(r.began), max(r.done), max(s.sessions)::int, round(max(s.secs))::int
FROM r JOIN sess s ON s."userId" = r."userId" AND s.plan = r.plan AND s.day = r.day
GROUP BY r.day, r."userId", r.plan`;

/** Counts per Dhaka day that can't be rebuilt once accounts are deleted. Days are $1..$2 (dates). */
const PLATFORM_SQL = `
INSERT INTO "platform_daily" ("day","registeredUsers","newUsers","phoneVerified","newGuests","activePasses","updatedAt")
SELECT d::date,
  (SELECT count(*) FROM "user" u WHERE coalesce(u."isAnonymous", false) = false AND u."createdAt" < least(d + interval '18 hours', $3::timestamp))::int,
  (SELECT count(*) FROM "user" u WHERE coalesce(u."isAnonymous", false) = false AND u."createdAt" >= d - interval '6 hours' AND u."createdAt" < d + interval '18 hours')::int,
  (SELECT count(*) FROM "user" u WHERE u."phoneNumberVerified" = true AND u."createdAt" < least(d + interval '18 hours', $3::timestamp))::int,
  (SELECT count(*) FROM "user" u WHERE u."isAnonymous" = true AND u."createdAt" >= d - interval '6 hours' AND u."createdAt" < d + interval '18 hours')::int,
  coalesce((
    SELECT jsonb_object_agg(x."planId", x.n) FROM (
      SELECT s."planId", count(*) AS n FROM "subscription" s
      WHERE s."status" <> 'CANCELLED' AND s."startsAt" < least(d + interval '18 hours', $3::timestamp) AND s."endsAt" > least(d + interval '18 hours', $3::timestamp)
      GROUP BY 1
    ) x
  ), '{}'::jsonb),
  now()
FROM generate_series($1::date, $2::date, interval '1 day') AS d
ON CONFLICT ("day") DO UPDATE SET
  "registeredUsers" = EXCLUDED."registeredUsers", "newUsers" = EXCLUDED."newUsers", "phoneVerified" = EXCLUDED."phoneVerified",
  "newGuests" = EXCLUDED."newGuests", "activePasses" = EXCLUDED."activePasses", "updatedAt" = now()`;

export interface RefreshResult {
  refreshed: boolean;
  /** Recomputed from this hour on. */
  from?: string;
  ms?: number;
}

async function lastRefresh(prisma: PrismaClient): Promise<Date | null> {
  const row = await prisma.setting.findUnique({ where: { key: SETTING_KEY } });
  const at = (row?.value as { refreshedAt?: string } | null)?.refreshedAt;
  return at ? new Date(at) : null;
}

/** When the summaries were last rebuilt (null = never). */
export async function analyticsRefreshedAt(prisma: PrismaClient): Promise<Date | null> {
  return lastRefresh(prisma);
}

/**
 * Rebuilds the summaries from one hour before the last run. `maxAgeMs`: skip when the last run is
 * newer than this. `rebuild`: recompute everything still in the raw logs.
 */
export async function refreshAnalytics(prisma: PrismaClient, opts: { now?: Date; maxAgeMs?: number; rebuild?: boolean } = {}): Promise<RefreshResult> {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const last = opts.rebuild ? null : await lastRefresh(prisma);
  if (last && opts.maxAgeMs !== undefined && now.getTime() - last.getTime() < opts.maxAgeMs) return { refreshed: false };

  // Fill in the model key on rows written before it existed (once; new rows have it).
  await fillModelKeys(prisma);

  let from: Date;
  if (last) {
    from = floorHour(new Date(last.getTime() - HOUR_MS));
  } else {
    const [first] = await prisma.$queryRaw<Array<{ at: Date | null }>>`
      SELECT least((SELECT min("createdAt") FROM "request_log"), (SELECT min("createdAt") FROM "request_attempt")) AS at`;
    from = floorHour(first?.at ?? now);
  }
  const dayFrom = dhakaDayStart(from);
  const [firstUser] = await prisma.$queryRaw<Array<{ at: Date | null }>>`SELECT min("createdAt") AS at FROM "user"`;
  const hasDaily = (await prisma.platformDaily.count()) > 0;
  const platformFrom = !hasDaily && firstUser?.at ? dhakaDate(firstUser.at) : dhakaDate(new Date(Math.min(dayFrom.getTime(), now.getTime() - DAY_MS_)));

  const done = await prisma.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(${LOCK_ID}) AS ok`;
      if (!lock?.ok) return false; // another refresh is running
      await tx.$executeRaw`DELETE FROM "usage_hourly" WHERE "hour" >= ${from}`;
      await tx.$executeRawUnsafe(USAGE_SQL, from);
      await tx.$executeRaw`DELETE FROM "attempt_hourly" WHERE "hour" >= ${from}`;
      await tx.$executeRawUnsafe(ATTEMPT_SQL, from);
      await tx.$executeRaw`DELETE FROM "user_day" WHERE "day" >= ${dhakaDate(dayFrom)}::date`;
      await tx.$executeRawUnsafe(USER_DAY_SQL, dayFrom);
      await tx.$executeRawUnsafe(PLATFORM_SQL, platformFrom, dhakaDate(now), now);
      await tx.setting.upsert({
        where: { key: SETTING_KEY },
        create: { key: SETTING_KEY, value: { refreshedAt: now.toISOString() } },
        update: { value: { refreshedAt: now.toISOString() } },
      });
      return true;
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
  return done ? { refreshed: true, from: from.toISOString(), ms: Date.now() - started } : { refreshed: false };
}

async function fillModelKeys(prisma: PrismaClient) {
  for (const table of ["request_log", "request_attempt"] as const) {
    const rows = await prisma.$queryRawUnsafe<Array<{ u: string }>>(
      `SELECT DISTINCT "upstreamModel" AS u FROM "${table}" WHERE "modelKey" IS NULL AND "upstreamModel" IS NOT NULL LIMIT 500`,
    );
    for (const { u } of rows) {
      await prisma.$executeRawUnsafe(`UPDATE "${table}" SET "modelKey" = $1 WHERE "modelKey" IS NULL AND "upstreamModel" = $2`, modelKey(u), u);
    }
  }
}

/** Deletes raw request and attempt rows older than the retention period; the summaries keep their totals. */
export async function pruneRawLogs(prisma: PrismaClient, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS_);
  // Never prune rows the summaries haven't covered yet.
  const last = await lastRefresh(prisma);
  if (!last || last < cutoff) return { requests: 0, attempts: 0 };
  const requests = await prisma.requestLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
  const attempts = await prisma.requestAttempt.deleteMany({ where: { createdAt: { lt: cutoff } } });
  await prisma.healthCheck.deleteMany({ where: { at: { lt: new Date(now.getTime() - 90 * DAY_MS_) } } });
  return { requests: requests.count, attempts: attempts.count };
}
