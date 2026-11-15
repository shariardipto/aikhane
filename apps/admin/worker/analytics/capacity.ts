/**
 * What each connection is allowed, and how much of it is used. Rules that keep totals honest:
 *   - requests, tokens and USD credit are never added together; neither are different windows;
 *   - only day, month and total windows go into totals (per-minute limits are shown separately);
 *   - connections in the same "same account" group count once;
 *   - a provider-reported limit wins over one the admin entered for the same unit and window;
 *   - per-model limits on one connection add up (each model has its own allowance).
 */
import type { PrismaClient } from "@repo/db";
import type { CapacityBucket, CapacityOverview, QuotaLine } from "../../shared/analytics.ts";
import type { Directory } from "./names.ts";
import { dhakaDay, dhakaStart } from "./range.ts";

type BucketKey = `${"requests" | "tokens" | "usd"}:${"day" | "month" | "total"}`;
const TOTAL_WINDOWS = new Set(["day", "month", "total"]);

export interface Capacity {
  perKey: Map<string, QuotaLine[]>;
  overview: CapacityOverview;
  perProvider: Map<string, CapacityBucket[]>;
}

export async function loadCapacity(prisma: PrismaClient, dir: Directory, now = new Date()): Promise<Capacity> {
  const today = dhakaDay(now);
  const dayStart = new Date(dhakaStart(today));
  const monthStart = new Date(dhakaStart(`${today.slice(0, 7)}-01`));
  const [snapshots, dayUse, monthUse] = await Promise.all([
    prisma.quotaSnapshot.findMany(),
    prisma.$queryRaw<Array<{ keyId: string; requests: number; tokens: number }>>`
      SELECT "keyId", sum("requests")::float8 AS "requests", sum("inputTokens" + "outputTokens")::float8 AS "tokens"
      FROM "usage_hourly" WHERE "hour" >= ${dayStart} AND "keyId" <> '' GROUP BY 1`,
    prisma.$queryRaw<Array<{ keyId: string; tokens: number }>>`
      SELECT "keyId", sum("inputTokens" + "outputTokens")::float8 AS "tokens"
      FROM "usage_hourly" WHERE "hour" >= ${monthStart} AND "keyId" <> '' GROUP BY 1`,
  ]);
  const usedToday = new Map(dayUse.map((u) => [u.keyId, u]));
  const usedMonth = new Map(monthUse.map((u) => [u.keyId, u.tokens]));

  const perKey = new Map<string, QuotaLine[]>();
  for (const k of dir.keys) {
    const lines: QuotaLine[] = [];
    const day = usedToday.get(k.id);
    const admin = (unit: "requests" | "tokens", window: "day" | "month", limit: number | null, used: number) => {
      if (limit) lines.push({ unit, window, limit, used, remaining: Math.max(0, limit - used), resetAt: null, source: "admin", model: null, observedAt: null });
    };
    admin("requests", "day", k.dailyRequestLimit, day?.requests ?? 0);
    admin("tokens", "day", k.dailyTokenLimit, day?.tokens ?? 0);
    admin("tokens", "month", k.monthlyTokenLimit, usedMonth.get(k.id) ?? 0);
    for (const s of snapshots.filter((x) => x.keyId === k.id)) {
      const reset = s.resetAt !== null && s.resetAt <= now; // window already restarted: full allowance again
      const remaining = reset ? s.limit : s.remaining;
      lines.push({
        unit: s.unit as QuotaLine["unit"],
        window: s.window as QuotaLine["window"],
        limit: s.limit,
        remaining,
        used: s.limit !== null && remaining !== null ? Math.max(0, s.limit - remaining) : null,
        resetAt: reset ? null : (s.resetAt?.toISOString() ?? null),
        source: s.source === "balance" ? "balance" : "headers",
        model: s.providerModelId ? (dir.providerModel(s.providerModelId)?.upstreamId ?? "a model") : null,
        observedAt: s.observedAt.toISOString(),
      });
    }
    perKey.set(k.id, lines);
  }

  const build = (keys: Directory["keys"]): { buckets: CapacityBucket[]; unlimited: number; notReported: number } => {
    const active = keys.filter((k) => k.status === "ACTIVE");
    const totals = new Map<BucketKey, CapacityBucket>();
    // One contribution per account: a group's members share one quota.
    const groups = new Map<string, typeof active>();
    for (const k of active) {
      const id = k.quotaGroup ? `${k.providerId}:${k.quotaGroup}` : k.id;
      groups.set(id, [...(groups.get(id) ?? []), k]);
    }
    for (const members of groups.values()) {
      const lines = members.flatMap((m) => perKey.get(m.id) ?? []).filter((l) => TOTAL_WINDOWS.has(l.window) && l.limit !== null);
      const byBucket = new Map<BucketKey, QuotaLine[]>();
      for (const l of lines) {
        const key = `${l.unit}:${l.window}` as BucketKey;
        byBucket.set(key, [...(byBucket.get(key) ?? []), l]);
      }
      for (const [key, ls] of byBucket) {
        const reported = ls.filter((l) => l.source !== "admin");
        let limit = 0;
        let used = 0;
        if (reported.length) {
          // Per-model lines on the same connection add up; across a group, the newest reading stands for the account.
          const byConnection = new Map<string, QuotaLine[]>();
          for (const l of reported) byConnection.set(l.model ?? "", [...(byConnection.get(l.model ?? "") ?? []), l]);
          for (const group of byConnection.values()) {
            const newest = group.sort((a, b) => (b.observedAt ?? "").localeCompare(a.observedAt ?? ""))[0]!;
            limit += newest.limit ?? 0;
            used += newest.used ?? 0;
          }
        } else {
          limit = Math.max(...ls.map((l) => l.limit ?? 0));
          used = ls.reduce((s, l) => s + (l.used ?? 0), 0); // our own count across the group's keys
        }
        const [unit, window] = key.split(":") as [CapacityBucket["unit"], CapacityBucket["window"]];
        const t = totals.get(key) ?? { unit, window, limit: 0, used: 0, remaining: 0, covered: 0 };
        t.limit += limit;
        t.used += used;
        t.remaining = Math.max(0, t.limit - t.used);
        t.covered += members.length;
        totals.set(key, t);
      }
    }
    const order: BucketKey[] = ["tokens:day", "requests:day", "tokens:month", "usd:total"];
    const buckets = [...totals.values()].sort(
      (a, b) => order.indexOf(`${a.unit}:${a.window}` as BucketKey) - order.indexOf(`${b.unit}:${b.window}` as BucketKey),
    );
    const unlimited = active.filter((k) => k.unlimited).length;
    const notReported = active.filter((k) => !k.unlimited && !(perKey.get(k.id) ?? []).length).length;
    return { buckets, unlimited, notReported };
  };

  const all = build(dir.keys);
  const other = dir.keys.flatMap((k) => (perKey.get(k.id) ?? []).filter((l) => !TOTAL_WINDOWS.has(l.window)).map((l) => ({ ...l, connection: k.name })));
  const perProvider = new Map<string, CapacityBucket[]>();
  for (const p of dir.providers) perProvider.set(p.id, build(dir.keys.filter((k) => k.providerId === p.id)).buckets);

  return {
    perKey,
    overview: {
      buckets: all.buckets,
      connections: dir.keys.filter((k) => k.status === "ACTIVE").length,
      unlimited: all.unlimited,
      notReported: all.notReported,
      other,
    },
    perProvider,
  };
}
