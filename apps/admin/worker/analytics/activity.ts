/**
 * When people use AiKhane and what they use. Times are Dhaka time. Peaks per minute and
 * concurrent chats come from the raw request log (kept 180 days); the rest from the summaries.
 */
import { Prisma, type PrismaClient } from "@repo/db";
import type { ActivityResponse } from "../../shared/analytics.ts";
import type { Directory } from "./names.ts";
import { DAY, dhakaDay, HOUR, type Filters } from "./range.ts";
import { usageGroups, usageTotals, usageWhere } from "./usage.ts";

/** Same filters for the raw request log. */
function rawWhere(from: Date, to: Date, f: Filters): Prisma.Sql {
  const parts = [Prisma.sql`"createdAt" >= ${from} AND "createdAt" < ${to}`];
  if (f.plan) parts.push(Prisma.sql`"planId" = ${f.plan}`);
  if (f.provider) parts.push(Prisma.sql`"providerId" = ${f.provider}`);
  if (f.key) parts.push(Prisma.sql`"providerKeyId" = ${f.key}`);
  if (f.model) parts.push(Prisma.sql`"modelKey" = ${f.model}`);
  return Prisma.join(parts, " AND ");
}

/** Effort a message was sent with: guests' Fast is "Guest"; the Code effort is "Code". */
const MODE_SQL = Prisma.raw(
  `CASE WHEN "planId" = 'guest' THEN 'guest' WHEN coalesce("requestedModelId", "modelId") IN ('fast', 'smart', 'expert', 'code') THEN coalesce("requestedModelId", "modelId") ELSE 'other' END`,
);
const MODE_NAMES: Record<string, string> = {
  fast: "Fast",
  smart: "Smart",
  expert: "Expert",
  code: "Code",
  guest: "Guest (Fast)",
  other: "Other (removed models)",
};
/** Messages sent with the Code effort (Max, Code workspace only). */
const CODE_SQL = Prisma.raw(`coalesce("requestedModelId", "modelId") = 'code'`);
/** Messages sent from the Code workspace, with any effort. */
const WORKSPACE_SQL = Prisma.raw(`"mode" = 'CODE'`);

export async function activityData(
  prisma: PrismaClient,
  dir: Directory,
  range: { from: Date; to: Date; previous: { from: Date; to: Date } | null },
  f: Filters,
): Promise<Omit<ActivityResponse, "range" | "generatedAt" | "refreshedAt" | "metric">> {
  const { from, to, previous } = range;
  const [cells, userCells, totals, busiest, mostTokens, perMinute, concurrent, modeRows, features, providers, models, convo, sessions] = await Promise.all([
    prisma.$queryRaw<Array<{ dow: number; h: number; requests: number; tokens: number }>>`
      SELECT extract(dow FROM "hour" + interval '6 hours')::int AS "dow", extract(hour FROM "hour" + interval '6 hours')::int AS "h",
        sum("requests")::float8 AS "requests", sum("inputTokens" + "outputTokens")::float8 AS "tokens"
      FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY 1, 2`,
    prisma.$queryRaw<Array<{ dow: number; h: number; users: number }>>`
      SELECT extract(dow FROM t)::int AS "dow", extract(hour FROM t)::int AS "h", sum(n)::float8 AS "users"
      FROM (SELECT date_trunc('hour', "createdAt" + interval '6 hours') AS t, count(DISTINCT "userId") AS n FROM "request_log" WHERE ${rawWhere(from, to, f)} GROUP BY 1) x
      GROUP BY 1, 2`,
    usageTotals(prisma, from, to, f),
    prisma.$queryRaw<Array<{ hour: Date; requests: number }>>`
      SELECT "hour", sum("requests")::float8 AS "requests" FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`,
    prisma.$queryRaw<Array<{ hour: Date; tokens: number }>>`
      SELECT "hour", sum("inputTokens" + "outputTokens")::float8 AS "tokens" FROM "usage_hourly" WHERE ${usageWhere(from, to, f)} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`,
    prisma.$queryRaw<Array<{ m: Date; n: number }>>`
      SELECT date_trunc('minute', "createdAt") AS "m", count(*)::int AS "n" FROM "request_log" WHERE ${rawWhere(from, to, f)} GROUP BY 1 ORDER BY 2 DESC LIMIT 1`,
    // Chats in progress at once: +1 when a message starts, −1 when its reply ends.
    prisma.$queryRaw<Array<{ t: Date; c: number }>>`
      SELECT t, c FROM (
        SELECT t, sum(d) OVER (ORDER BY t, d ROWS UNBOUNDED PRECEDING)::int AS c FROM (
          SELECT coalesce("startedAt", "createdAt") AS t, 1 AS d FROM "request_log" WHERE ${rawWhere(from, to, f)}
          UNION ALL SELECT "createdAt", -1 FROM "request_log" WHERE ${rawWhere(from, to, f)}
        ) e
      ) x ORDER BY c DESC, t ASC LIMIT 1`,
    prisma.$queryRaw<Array<{ mode: string; requests: number; users: number; tokens: number; cost: number }>>`
      SELECT ${MODE_SQL} AS "mode", count(*)::float8 AS "requests", count(DISTINCT "userId")::float8 AS "users",
        sum("inputTokens" + "outputTokens")::float8 AS "tokens", sum("inputCostMicros" + "outputCostMicros")::float8 AS "cost"
      FROM "request_log" WHERE ${rawWhere(from, to, f)} GROUP BY 1`,
    prisma.$queryRaw<Array<Record<string, number>>>`
      SELECT
        (count(*) FILTER (WHERE "imageCount" > 0))::float8 AS "imgRequests", (count(DISTINCT "userId") FILTER (WHERE "imageCount" > 0))::float8 AS "imgUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE "imageCount" > 0), 0)::float8 AS "imgTokens",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE "imageCount" > 0), 0)::float8 AS "imgCost",
        (count(*) FILTER (WHERE "fileCount" > 0))::float8 AS "fileRequests", (count(DISTINCT "userId") FILTER (WHERE "fileCount" > 0))::float8 AS "fileUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE "fileCount" > 0), 0)::float8 AS "fileTokens",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE "fileCount" > 0), 0)::float8 AS "fileCost",
        (count(*) FILTER (WHERE "identityQuestion"))::float8 AS "idRequests", (count(DISTINCT "userId") FILTER (WHERE "identityQuestion"))::float8 AS "idUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE "identityQuestion"), 0)::float8 AS "idTokens",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE "identityQuestion"), 0)::float8 AS "idCost",
        (count(*) FILTER (WHERE "tool" = 'image' AND "status" = 'OK'))::float8 AS "imgMade", (count(DISTINCT "userId") FILTER (WHERE "tool" = 'image' AND "status" = 'OK'))::float8 AS "imgMakers",
        (count(*) FILTER (WHERE "tool" = 'search'))::float8 AS "searches", (count(DISTINCT "userId") FILTER (WHERE "tool" = 'search'))::float8 AS "searchers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE "tool" = 'search'), 0)::float8 AS "searchTokens",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE "tool" = 'search'), 0)::float8 AS "searchCost",
        (count(*) FILTER (WHERE ${CODE_SQL}))::float8 AS "codeRequests", (count(DISTINCT "userId") FILTER (WHERE ${CODE_SQL}))::float8 AS "codeUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE ${CODE_SQL}), 0)::float8 AS "codeTokens",
        coalesce(sum("weightedTokens") FILTER (WHERE ${CODE_SQL}), 0)::float8 AS "codeWeighted",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE ${CODE_SQL}), 0)::float8 AS "codeCost",
        (count(*) FILTER (WHERE ${CODE_SQL} AND "status" = 'ERROR'))::float8 AS "codeErrors",
        (count(*) FILTER (WHERE "incognito"))::float8 AS "incRequests", (count(DISTINCT "userId") FILTER (WHERE "incognito"))::float8 AS "incUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE "incognito"), 0)::float8 AS "incTokens",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE "incognito"), 0)::float8 AS "incCost",
        (count(*) FILTER (WHERE ${WORKSPACE_SQL}))::float8 AS "wsRequests", (count(DISTINCT "userId") FILTER (WHERE ${WORKSPACE_SQL}))::float8 AS "wsUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE ${WORKSPACE_SQL}), 0)::float8 AS "wsTokens",
        coalesce(sum("weightedTokens") FILTER (WHERE ${WORKSPACE_SQL}), 0)::float8 AS "wsWeighted",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE ${WORKSPACE_SQL}), 0)::float8 AS "wsCost",
        (count(*) FILTER (WHERE "modelId" = 'vision'))::float8 AS "visRequests", (count(DISTINCT "userId") FILTER (WHERE "modelId" = 'vision'))::float8 AS "visUsers",
        coalesce(sum("inputTokens" + "outputTokens") FILTER (WHERE "modelId" = 'vision'), 0)::float8 AS "visTokens",
        coalesce(sum("inputCostMicros" + "outputCostMicros") FILTER (WHERE "modelId" = 'vision'), 0)::float8 AS "visCost"
      FROM "request_log" WHERE ${rawWhere(from, to, f)}`,
    usageGroups(prisma, from, to, ["providerId"], f),
    usageGroups(prisma, from, to, ["modelKey"], f),
    // Signed-in users' conversations started in the range (guest chats aren't stored).
    prisma.$queryRaw<Array<{ started: number; messages: number; tokens: number }>>`
      SELECT count(DISTINCT c."id")::float8 AS "started", count(m."id")::float8 AS "messages",
        coalesce(sum(coalesce(m."inputTokens", 0) + coalesce(m."outputTokens", 0)), 0)::float8 AS "tokens"
      FROM "conversation" c LEFT JOIN "message" m ON m."conversationId" = c."id"
      WHERE c."createdAt" >= ${from} AND c."createdAt" < ${to}`,
    prisma.$queryRaw<Array<{ users: number; requests: number; sessions: number; secs: number }>>`
      SELECT count(DISTINCT "userId")::float8 AS "users", coalesce(sum("requests"), 0)::float8 AS "requests",
        coalesce(sum("sessions"), 0)::float8 AS "sessions", coalesce(sum("activeSeconds"), 0)::float8 AS "secs"
      FROM "user_day" WHERE "day" >= ${dhakaDay(from)}::date AND "day" <= ${dhakaDay(to.getTime() - 1)}::date
      ${f.plan ? Prisma.sql`AND "planId" = ${f.plan}` : Prisma.empty}`,
  ]);

  const grid = () => Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const requests = grid();
  const tokens = grid();
  const users = grid();
  for (const c of cells) {
    requests[c.dow]![c.h] = c.requests;
    tokens[c.dow]![c.h] = c.tokens;
  }
  for (const c of userCells) users[c.dow]![c.h] = c.users;
  // How many of each weekday the range covers (to turn totals into averages).
  const days = Array.from({ length: 7 }, () => 0);
  for (let t = from.getTime(); t < to.getTime(); t += DAY) days[new Date(t + 6 * HOUR).getUTCDay()]!++;

  const prevCells = previous
    ? await prisma.$queryRaw<Array<{ h: number; requests: number }>>`
        SELECT extract(hour FROM "hour" + interval '6 hours')::int AS "h", sum("requests")::float8 AS "requests"
        FROM "usage_hourly" WHERE ${usageWhere(previous.from, previous.to, f)} GROUP BY 1`
    : null;
  const spanDays = Math.max(1, (to.getTime() - from.getTime()) / DAY);
  const prevDays = previous ? Math.max(1, (previous.to.getTime() - previous.from.getTime()) / DAY) : 1;
  const hourProfile = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    requests: requests.reduce((s, row) => s + row[hour]!, 0) / spanDays,
    prev: prevCells ? (prevCells.find((c) => c.h === hour)?.requests ?? 0) / prevDays : null,
  }));

  const hours = Math.max(1, (to.getTime() - from.getTime()) / HOUR);
  const totalModes = modeRows.reduce((s, m) => s + m.requests, 0);
  const fx = features[0] ?? {};
  const n = (k: string) => fx[k] ?? 0;
  const s = sessions[0];
  const c = convo[0];
  // Which models answered the Code effort, and which efforts the Code workspace was used with.
  const [codeModels, workspaceEfforts] = await Promise.all([
    prisma.$queryRaw<Array<{ key: string; requests: number }>>`
      SELECT "modelKey" AS "key", count(*)::float8 AS "requests" FROM "request_log"
      WHERE ${rawWhere(from, to, f)} AND ${CODE_SQL} AND "modelKey" IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
    prisma.$queryRaw<Array<{ mode: string; requests: number; users: number }>>`
      SELECT ${MODE_SQL} AS "mode", count(*)::float8 AS "requests", count(DISTINCT "userId")::float8 AS "users" FROM "request_log"
      WHERE ${rawWhere(from, to, f)} AND ${WORKSPACE_SQL} GROUP BY 1 ORDER BY 2 DESC`,
  ]);

  return {
    heatmap: { requests, tokens, users, days },
    hourProfile,
    peaks: {
      busiestHour: busiest[0] && busiest[0].requests > 0 ? { at: new Date(busiest[0].hour).toISOString(), requests: busiest[0].requests } : null,
      mostTokensHour: mostTokens[0] && mostTokens[0].tokens > 0 ? { at: new Date(mostTokens[0].hour).toISOString(), tokens: mostTokens[0].tokens } : null,
      peakPerMinute: perMinute[0] ? { at: new Date(perMinute[0].m).toISOString(), requests: perMinute[0].n } : null,
      peakConcurrent: concurrent[0] && concurrent[0].c > 0 ? { at: new Date(concurrent[0].t).toISOString(), chats: concurrent[0].c } : null,
      avgPerHour: totals.requests / hours,
      avgPerMinute: totals.requests / (hours * 60),
      avgLatencyMs: totals.avgLatencyMs,
      avgTtftMs: totals.avgTtftMs,
      p95LatencyMs: totals.p95LatencyMs,
    },
    modes: ["fast", "smart", "expert", "code", "guest", ...(modeRows.some((r) => r.mode === "other") ? ["other"] : [])].map((id) => {
      const m = modeRows.find((r) => r.mode === id);
      return {
        id,
        name: MODE_NAMES[id]!,
        requests: m?.requests ?? 0,
        users: m?.users ?? 0,
        tokens: m?.tokens ?? 0,
        costMicros: m?.cost ?? 0,
        share: totalModes ? (m?.requests ?? 0) / totalModes : 0,
      };
    }),
    features: [
      { id: "images", name: "Image understanding", requests: n("imgRequests"), users: n("imgUsers"), tokens: n("imgTokens"), costMicros: n("imgCost") },
      {
        id: "files",
        name: "Documents and other files",
        requests: n("fileRequests"),
        users: n("fileUsers"),
        tokens: n("fileTokens"),
        costMicros: n("fileCost"),
      },
      { id: "createImage", name: "Pictures made (Create image)", requests: n("imgMade"), users: n("imgMakers"), tokens: 0, costMicros: 0 },
      {
        id: "webSearch",
        name: "Answers with Web search",
        requests: n("searches"),
        users: n("searchers"),
        tokens: n("searchTokens"),
        costMicros: n("searchCost"),
      },
      { id: "vision", name: "Answered by the Vision pool", requests: n("visRequests"), users: n("visUsers"), tokens: n("visTokens"), costMicros: n("visCost") },
      {
        id: "incognito",
        name: "Incognito chats (not saved)",
        requests: n("incRequests"),
        users: n("incUsers"),
        tokens: n("incTokens"),
        costMicros: n("incCost"),
      },
      {
        id: "codeWorkspace",
        name: "Code workspace (every effort)",
        requests: n("wsRequests"),
        users: n("wsUsers"),
        tokens: n("wsTokens"),
        costMicros: n("wsCost"),
      },
      { id: "code", name: "Code effort (Max)", requests: n("codeRequests"), users: n("codeUsers"), tokens: n("codeTokens"), costMicros: n("codeCost") },
      { id: "identity", name: '"Who are you?" questions', requests: n("idRequests"), users: n("idUsers"), tokens: n("idTokens"), costMicros: n("idCost") },
    ],
    coding: {
      workspace: {
        requests: n("wsRequests"),
        users: n("wsUsers"),
        tokens: n("wsTokens"),
        weightedTokens: n("wsWeighted"),
        costMicros: n("wsCost"),
        efforts: workspaceEfforts.map((e) => ({ id: e.mode, name: MODE_NAMES[e.mode] ?? e.mode, requests: e.requests, users: e.users })),
      },
      effort: {
        requests: n("codeRequests"),
        users: n("codeUsers"),
        tokens: n("codeTokens"),
        weightedTokens: n("codeWeighted"),
        costMicros: n("codeCost"),
        errors: n("codeErrors"),
        errorRate: n("codeRequests") ? n("codeErrors") / n("codeRequests") : null,
        models: codeModels.map((m) => ({ key: m.key, name: dir.model(m.key), requests: m.requests })),
      },
    },
    topModels: models
      .filter((m) => m.modelKey)
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 8)
      .map((m) => ({ key: m.modelKey, name: dir.model(m.modelKey), requests: m.requests })),
    topProviders: providers
      .filter((p) => p.providerId)
      .sort((a, b) => b.requests - a.requests)
      .slice(0, 8)
      .map((p) => ({ id: p.providerId, name: dir.provider(p.providerId).name, requests: p.requests })),
    conversations: {
      started: c?.started ?? 0,
      avgMessages: c?.started ? c.messages / c.started : null,
      avgTokens: c?.started ? c.tokens / c.started : null,
      avgRequestsPerUser: s?.users ? s.requests / s.users : null,
      avgSessionSeconds: s?.sessions ? s.secs / s.sessions : null,
      avgMessagesPerSession: s?.sessions ? s.requests / s.sessions : null,
    },
  };
}
