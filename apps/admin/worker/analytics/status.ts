/** Live system status: what works right now, layer by layer, and the open alerts. */
import type { PrismaClient } from "@repo/db";
import { pingDatabase } from "@repo/server";
import type { AlertItem, HealthLevel, Level, StatusInfo } from "../../shared/analytics.ts";

const MIN = 60_000;
const RANK: Record<Level, number> = { operational: 0, degraded: 1, partial: 2, down: 3 };
const worst = (levels: Level[]) => levels.reduce<Level>((w, l) => (RANK[l] > RANK[w] ? l : w), "operational");

export interface Layer {
  id: string;
  name: string;
  level: Level;
  detail: string;
}

export function toAlertItem(a: {
  id: string;
  rule: string;
  scope: string;
  scopeId: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  title: string;
  detail: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  acknowledgedAt: Date | null;
  acknowledgedBy: string | null;
}): AlertItem {
  return {
    ...a,
    firstSeenAt: a.firstSeenAt.toISOString(),
    lastSeenAt: a.lastSeenAt.toISOString(),
    resolvedAt: a.resolvedAt?.toISOString() ?? null,
    acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
  };
}

/** Health of each connection over the last 15 minutes of calls. */
export async function recentKeyHealth(prisma: PrismaClient, now = new Date()) {
  const rows = await prisma.requestAttempt.groupBy({
    by: ["keyId", "kind"],
    where: { createdAt: { gte: new Date(now.getTime() - 15 * MIN) } },
    _count: { _all: true },
  });
  const out = new Map<string, { calls: number; failed: number }>();
  for (const r of rows) {
    const e = out.get(r.keyId) ?? { calls: 0, failed: 0 };
    e.calls += r._count._all;
    if (r.kind !== "ok" && r.kind !== "bad_request") e.failed += r._count._all;
    out.set(r.keyId, e);
  }
  return out;
}

export function keyHealthLevel(
  k: { status: string; cooldownUntil: Date | null; deleted?: boolean },
  recent: { calls: number; failed: number } | undefined,
  lastOkAt: string | null,
  now = new Date(),
): HealthLevel {
  if (k.deleted) return "off";
  if (k.status === "DISABLED") return "off";
  if (k.status === "INVALID") return "down";
  if (k.cooldownUntil && k.cooldownUntil > now) return "degraded";
  if (recent && recent.calls >= 3 && recent.failed / recent.calls >= 0.5) return recent.failed === recent.calls ? "down" : "degraded";
  if (!lastOkAt || now.getTime() - new Date(lastOkAt).getTime() > 24 * 60 * MIN) return recent?.calls ? "healthy" : "idle";
  return "healthy";
}

export function providerHealthLevel(enabled: boolean, keys: HealthLevel[]): HealthLevel {
  if (!enabled) return "off";
  const live = keys.filter((k) => k !== "off");
  if (!live.length) return keys.length ? "off" : "idle";
  if (live.every((k) => k === "down")) return "down";
  if (live.some((k) => k === "down" || k === "degraded")) return live.some((k) => k === "healthy" || k === "idle") ? "degraded" : "down";
  if (live.every((k) => k === "idle")) return "idle";
  return "healthy";
}

/** Status of each layer and of the whole system, right now. */
export async function systemStatus(prisma: PrismaClient, now = new Date()): Promise<{ status: StatusInfo; layers: Layer[]; liveDbMs: number | null }> {
  const since15 = new Date(now.getTime() - 15 * MIN);
  const [ping, lastCron, recent, pools, providers, alerts] = await Promise.all([
    pingDatabase(prisma),
    prisma.healthCheck.findFirst({ where: { source: "api-cron" }, orderBy: { at: "desc" } }),
    prisma.requestLog.groupBy({ by: ["status"], where: { createdAt: { gte: since15 } }, _count: { _all: true } }),
    prisma.model.findMany({
      where: { enabled: true, category: { in: ["FAST", "SMART", "EXPERT", "GUEST", "VISION"] } },
      select: {
        displayName: true,
        category: true,
        routes: {
          where: { enabled: true, provider: { enabled: true } },
          select: { provider: { select: { keys: { where: { status: "ACTIVE" }, select: { cooldownUntil: true } } } } },
        },
      },
    }),
    prisma.provider.findMany({ where: { enabled: true }, select: { name: true, keys: { select: { status: true, cooldownUntil: true } } } }),
    prisma.alert.groupBy({ by: ["severity"], where: { resolvedAt: null }, _count: { _all: true } }),
  ]);
  const layers: Layer[] = [];

  // Database: measured just now.
  layers.push({
    id: "database",
    name: "Database",
    level: !ping.ok ? "down" : (ping.ms ?? 0) > 1500 ? "degraded" : "operational",
    detail: ping.ok ? `Answered in ${ping.ms} ms just now.` : `Not reachable: ${ping.error}`,
  });

  // API Worker: its 5-minute job leaves a heartbeat.
  const cronAge = lastCron ? Math.round((now.getTime() - lastCron.at.getTime()) / MIN) : null;
  layers.push({
    id: "jobs",
    name: "API Worker jobs",
    level: cronAge !== null && cronAge > 20 ? "degraded" : "operational",
    detail:
      cronAge === null
        ? "No scheduled-job run recorded yet (the cron runs only when deployed). Summaries refresh when the dashboard loads."
        : cronAge > 20
          ? `Last ran ${cronAge} min ago. Summaries and alerts refresh only while the dashboard is open.`
          : `Ran ${cronAge < 1 ? "under a minute" : `${cronAge} min`} ago.`,
  });

  // Chat answers in the last 15 minutes.
  const ok = recent.find((r) => r.status === "OK")?._count._all ?? 0;
  const errors = recent.find((r) => r.status === "ERROR")?._count._all ?? 0;
  const judged = ok + errors;
  const rate = judged ? ok / judged : null;
  layers.push({
    id: "chat",
    name: "Chat answers",
    level: judged < 5 || rate === null ? "operational" : rate >= 0.95 ? "operational" : rate >= 0.8 ? "degraded" : rate >= 0.5 ? "partial" : "down",
    detail: judged ? `${Math.round((rate ?? 0) * 100)}% of ${judged} messages answered in the last 15 minutes.` : "No messages in the last 15 minutes.",
  });

  // Modes: is there a working connection behind each one?
  const working = (p: (typeof pools)[number]) => p.routes.some((r) => r.provider.keys.some((k) => !k.cooldownUntil || k.cooldownUntil <= now));
  const main = pools.filter((p) => p.category !== "VISION");
  const broken = main.filter((p) => !working(p));
  const coreBroken = broken.filter((p) => p.category !== "GUEST");
  const vision = pools.find((p) => p.category === "VISION");
  layers.push({
    id: "modes",
    name: "Modes",
    level: !main.length
      ? "operational"
      : coreBroken.length === main.filter((p) => p.category !== "GUEST").length && coreBroken.length > 0
        ? "down"
        : broken.length
          ? "partial"
          : "operational",
    detail: broken.length
      ? `${broken.map((p) => (p.category === "GUEST" ? "Guest chats" : p.displayName)).join(", ")} can't answer: ${broken.some((p) => p.routes.length) ? "no working connection" : "no models assigned"}.${vision && !working(vision) ? " Image messages too." : ""}`
      : `All modes have a working connection.${vision && !working(vision) ? " Image messages have none." : ""}`,
  });

  // Providers.
  const withKeys = providers.filter((p) => p.keys.length);
  const down = withKeys.filter((p) => !p.keys.some((k) => k.status === "ACTIVE" && (!k.cooldownUntil || k.cooldownUntil <= now)));
  layers.push({
    id: "providers",
    name: "Providers",
    level: !withKeys.length ? "down" : down.length === withKeys.length ? "down" : down.length ? "degraded" : "operational",
    detail: !withKeys.length
      ? "No provider is connected."
      : down.length
        ? `${down.map((p) => p.name).join(", ")}: every connection is resting, invalid or off.`
        : `${withKeys.length} connected, all with a working connection.`,
  });

  const counts = { critical: 0, warning: 0, info: 0 };
  for (const a of alerts) counts[a.severity.toLowerCase() as keyof typeof counts] = a._count._all;
  const level = worst(layers.map((l) => l.level));
  const reasons = layers
    .filter((l) => l.level !== "operational")
    .sort((a, b) => RANK[b.level] - RANK[a.level])
    .map((l) => `${l.name}: ${l.detail}`);
  return { status: { level, reasons, openAlerts: counts }, layers, liveDbMs: ping.ms };
}

export async function openAlerts(prisma: PrismaClient, limit = 50): Promise<AlertItem[]> {
  const rows = await prisma.alert.findMany({ where: { resolvedAt: null }, orderBy: [{ lastSeenAt: "desc" }], take: limit * 2 });
  const rank = { CRITICAL: 0, WARNING: 1, INFO: 2 } as const;
  return rows
    .sort((a, b) => rank[a.severity] - rank[b.severity] || b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
    .slice(0, limit)
    .map(toAlertItem);
}
