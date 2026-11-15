/**
 * Provider → connection rows and model → connection rows. Every request belongs to exactly one
 * provider + connection + model, so provider totals, model totals and the platform total agree;
 * messages that never reached a provider are reported as "not routed".
 */
import { modelKey } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import type { CallStats, ConnectionRow, KeyRow, ModelRow, ProviderRow, UsageRow, UsageTotals } from "../../shared/analytics.ts";
import type { Capacity } from "./capacity.ts";
import type { Directory } from "./names.ts";
import type { Filters } from "./range.ts";
import { keyHealthLevel, providerHealthLevel, recentKeyHealth } from "./status.ts";
import { addCalls, addTotals, callStats, EMPTY_TOTALS, emptyCalls, usageGroups, withRate } from "./usage.ts";

const CATEGORY_LABEL: Record<string, string> = { FAST: "Fast", SMART: "Smart", EXPERT: "Expert", GUEST: "Guest", VISION: "Vision", CODING: "Coding" };

export async function providerRows(
  prisma: PrismaClient,
  dir: Directory,
  capacity: Capacity,
  from: Date,
  to: Date,
  f: Filters,
  now = new Date(),
): Promise<{ providers: ProviderRow[]; notRouted: UsageRow; totals: UsageRow }> {
  const [usage, calls, recent] = await Promise.all([
    usageGroups(prisma, from, to, ["providerId", "keyId"], f),
    callStats(prisma, from, to, ["providerId", "keyId"], f),
    recentKeyHealth(prisma, now),
  ]);
  const notRouted = withRate(addTotals(usage.filter((u) => !u.providerId)));
  const totals = withRate(addTotals(usage));

  const providerIds = new Set([...dir.providers.map((p) => p.id), ...usage.map((u) => u.providerId).filter(Boolean)]);
  if (f.provider) for (const id of [...providerIds]) if (id !== f.provider) providerIds.delete(id);

  const providers: ProviderRow[] = [];
  for (const providerId of providerIds) {
    const live = dir.providers.find((p) => p.id === providerId);
    const liveKeys = dir.keys.filter((k) => k.providerId === providerId && (!f.key || k.id === f.key));
    const keyIds = new Set([...liveKeys.map((k) => k.id), ...usage.filter((u) => u.providerId === providerId && u.keyId).map((u) => u.keyId)]);
    const keys: KeyRow[] = [...keyIds].map((keyId) => {
      const k = liveKeys.find((x) => x.id === keyId);
      const names = dir.key(keyId);
      const u = usage.find((x) => x.providerId === providerId && x.keyId === keyId);
      const c = { ...(calls.get(`${providerId}|${keyId}`) ?? emptyCalls()) };
      // Connections used before provider calls were recorded: their last use counts as the last answer.
      if (k?.lastUsedAt && (!c.lastOkAt || k.lastUsedAt.toISOString() > c.lastOkAt)) c.lastOkAt = k.lastUsedAt.toISOString();
      return {
        id: keyId,
        name: names.name,
        label: names.label,
        deleted: !k,
        status: k ? k.status : "DELETED",
        health: keyHealthLevel(
          k ? { status: k.status, cooldownUntil: k.cooldownUntil } : { status: "DISABLED", cooldownUntil: null, deleted: true },
          recent.get(keyId),
          c.lastOkAt,
          now,
        ),
        usage: withRate(u ?? { ...EMPTY_TOTALS }),
        calls: c,
        quotas: capacity.perKey.get(keyId) ?? [],
        unlimited: k?.unlimited ?? false,
        quotaGroup: k?.quotaGroup ?? null,
      };
    });
    keys.sort((a, b) => Number(a.deleted) - Number(b.deleted) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    // Requests a provider was tried for, but no connection was picked (rare): still the provider's.
    const loose = usage.filter((x) => x.providerId === providerId && !x.keyId);
    const name = dir.provider(providerId);
    providers.push({
      id: providerId,
      name: name.name,
      enabled: live?.enabled ?? false,
      deleted: !live,
      health: live
        ? providerHealthLevel(
            live.enabled,
            keys.filter((k) => !k.deleted).map((k) => k.health),
          )
        : "off",
      connections: liveKeys.length,
      usage: withRate(addTotals([...keys.map((k) => k.usage), ...loose])),
      calls: addCalls(keys.map((k) => k.calls)),
      capacity: capacity.perProvider.get(providerId) ?? [],
      keys,
    });
  }
  providers.sort((a, b) => Number(a.deleted) - Number(b.deleted) || b.usage.requests - a.usage.requests || a.name.localeCompare(b.name));
  return { providers, notRouted, totals };
}

export async function modelRows(prisma: PrismaClient, dir: Directory, from: Date, to: Date, f: Filters): Promise<ModelRow[]> {
  const [usage, calls, assigned, links] = await Promise.all([
    usageGroups(prisma, from, to, ["modelKey", "providerId", "keyId", "providerModelId", "upstreamModel"], f),
    callStats(prisma, from, to, ["providerModelId", "keyId"], f),
    prisma.modelRoute.findMany({
      where: { providerModelId: { not: null }, ...(f.provider ? { providerId: f.provider } : {}) },
      select: {
        providerModelId: true,
        model: { select: { category: true, displayName: true } },
        providerModel: { select: { id: true, upstreamId: true, providerId: true } },
      },
    }),
    prisma.providerKeyModel.findMany({
      where: { providerModel: { routes: { some: {} } } },
      select: {
        keyId: true,
        providerModelId: true,
        listed: true,
        status: true,
        key: { select: { status: true } },
        providerModel: { select: { upstreamId: true, providerId: true } },
      },
    }),
  ]);

  const rows = new Map<string, ModelRow>();
  const row = (key: string) => {
    let r = rows.get(key);
    if (!r) {
      r = {
        key,
        name: dir.model(key),
        providers: [],
        assignedTo: [],
        available: 0,
        connectionsTotal: 0,
        usage: withRate({ ...EMPTY_TOTALS }),
        connections: [],
      };
      rows.set(key, r);
    }
    return r;
  };

  // Connections with traffic.
  const connUsage = new Map<string, { totals: UsageTotals[]; upstream: string; providerId: string; keyId: string; providerModelId: string; key: string }>();
  for (const u of usage.filter((x) => x.modelKey && x.providerId)) {
    if (f.model && u.modelKey !== f.model) continue;
    const id = `${u.modelKey}|${u.keyId}|${u.providerModelId || u.upstreamModel}`;
    const e = connUsage.get(id) ?? {
      totals: [],
      upstream: u.upstreamModel,
      providerId: u.providerId,
      keyId: u.keyId,
      providerModelId: u.providerModelId,
      key: u.modelKey,
    };
    e.totals.push(u);
    connUsage.set(id, e);
  }
  // Assigned models' connections, even without traffic.
  const assignedKeys = new Map<string, string[]>();
  for (const a of assigned) {
    if (!a.providerModel) continue;
    const key = modelKey(a.providerModel.upstreamId);
    if (f.model && key !== f.model) continue;
    const label = a.model.category ? CATEGORY_LABEL[a.model.category]! : a.model.displayName;
    assignedKeys.set(key, [...new Set([...(assignedKeys.get(key) ?? []), label])]);
    row(key);
  }
  for (const l of links) {
    const key = modelKey(l.providerModel.upstreamId);
    if (!rows.has(key) || (f.key && l.keyId !== f.key)) continue;
    const id = `${key}|${l.keyId}|${l.providerModelId}`;
    if (!connUsage.has(id))
      connUsage.set(id, {
        totals: [],
        upstream: l.providerModel.upstreamId,
        providerId: l.providerModel.providerId,
        keyId: l.keyId,
        providerModelId: l.providerModelId,
        key,
      });
  }
  const linkBy = new Map(links.map((l) => [`${l.keyId}|${l.providerModelId}`, l]));

  for (const c of connUsage.values()) {
    const r = row(c.key);
    const link = linkBy.get(`${c.keyId}|${c.providerModelId}`);
    const calls_: CallStats = calls.get(`${c.providerModelId}|${c.keyId}`) ?? emptyCalls();
    const status: ConnectionRow["status"] = !link ? "GONE" : !link.listed ? "UNAVAILABLE" : link.status;
    const conn: ConnectionRow = {
      providerId: c.providerId,
      providerName: dir.provider(c.providerId).name,
      keyId: c.keyId,
      keyName: dir.key(c.keyId).name,
      providerModelId: c.providerModelId,
      upstreamModel: c.upstream,
      status,
      usage: withRate(addTotals(c.totals)),
      calls: calls_,
    };
    r.connections.push(conn);
    if (link) {
      r.connectionsTotal++;
      if (link.listed && link.status !== "UNAVAILABLE" && link.key.status === "ACTIVE") r.available++;
    }
  }
  for (const r of rows.values()) {
    r.usage = withRate(addTotals(r.connections.map((c) => c.usage)));
    r.providers = [...new Set(r.connections.map((c) => c.providerName))];
    r.assignedTo = assignedKeys.get(r.key) ?? [];
    r.connections.sort((a, b) => b.usage.requests - a.usage.requests || a.keyName.localeCompare(b.keyName));
  }
  return [...rows.values()].sort((a, b) => b.usage.requests - a.usage.requests || b.assignedTo.length - a.assignedTo.length || a.key.localeCompare(b.key));
}
