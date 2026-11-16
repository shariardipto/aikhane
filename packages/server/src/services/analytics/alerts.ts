/**
 * Alert rules. Each run works out what's wrong right now; an alert opens when a rule starts
 * firing, updates while it keeps firing and resolves itself when it stops. Rules compare with the
 * same hour on the previous 7 days where "unusual" depends on the time of day.
 */
import type { PrismaClient } from "@repo/db";
import { getSearchHealth, getToolsSettings, SEARCH_SERVER_URL, type SearchServerId } from "../tools.ts";
import { dhakaDayStart } from "./time.ts";

export type AlertLevel = "INFO" | "WARNING" | "CRITICAL";

export interface Firing {
  rule: string;
  scope: "system" | "provider" | "key" | "model" | "user" | "payment";
  scopeId: string;
  severity: AlertLevel;
  title: string;
  detail?: string;
  data?: Record<string, unknown>;
}

const SETTING_KEY = "analytics.alerts";
const MIN = 60_000;
const HOUR = 3_600_000;

/** Failure kinds that are the provider's problem (a rejected request is ours). */
const PROVIDER_FAILURES = new Set(["rate_limited", "model_busy", "quota", "auth", "region", "not_found", "forbidden", "server", "network", "timeout"]);
const KIND_LABEL: Record<string, string> = {
  rate_limited: "rate limited",
  model_busy: "model busy upstream",
  quota: "quota used up",
  auth: "key rejected",
  region: "region blocked",
  not_found: "model not found",
  forbidden: "model not allowed",
  server: "provider errors",
  network: "unreachable",
  timeout: "timeouts",
};

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return 0;
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const pct = (n: number) => `${Math.round(n * 100)}%`;
const usd = (micros: number) => `$${(micros / 1e6).toFixed(2)}`;

/** Works out every alert that should be open right now. */
export async function findFiring(prisma: PrismaClient, now = new Date()): Promise<Firing[]> {
  const firing: Firing[] = [];
  const since15 = new Date(now.getTime() - 15 * MIN);
  const since1h = new Date(now.getTime() - HOUR);

  const providers = await prisma.provider.findMany({
    select: {
      id: true,
      name: true,
      enabled: true,
      keys: { orderBy: { createdAt: "asc" }, select: { id: true, label: true, status: true, cooldownUntil: true, lastError: true } },
    },
  });
  const providerName = new Map(providers.map((p) => [p.id, p.name]));
  const keyName = new Map(providers.flatMap((p) => p.keys.map((k, i) => [k.id, `${p.name} ${i + 1}`] as const)));

  // ── Providers failing (last 15 minutes of calls) ──
  const attempts = await prisma.requestAttempt.groupBy({ by: ["providerId", "kind"], where: { createdAt: { gte: since15 } }, _count: { _all: true } });
  const byProvider = new Map<string, Map<string, number>>();
  for (const a of attempts) {
    const m = byProvider.get(a.providerId) ?? new Map<string, number>();
    m.set(a.kind, (m.get(a.kind) ?? 0) + a._count._all);
    byProvider.set(a.providerId, m);
  }
  for (const [providerId, kinds] of byProvider) {
    const total = [...kinds.values()].reduce((s, n) => s + n, 0);
    const failed = [...kinds].filter(([k]) => PROVIDER_FAILURES.has(k)).reduce((s, [, n]) => s + n, 0);
    if (total < 5 || failed / total < 0.5) continue;
    const top = [...kinds]
      .filter(([k]) => PROVIDER_FAILURES.has(k))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    firing.push({
      rule: "provider_failing",
      scope: "provider",
      scopeId: providerId,
      severity: total >= 10 && failed / total >= 0.9 ? "CRITICAL" : "WARNING",
      title: `${providerName.get(providerId) ?? providerId}: ${pct(failed / total)} of calls failing`,
      detail: `${top.map(([k, n]) => `${n} ${KIND_LABEL[k] ?? k}`).join(", ")} in the last 15 minutes (${total} calls).`,
      data: { total, failed },
    });
  }

  // ── Connections rejected, or a whole provider resting ──
  for (const p of providers.filter((x) => x.enabled)) {
    for (const k of p.keys) {
      if (k.status === "INVALID") {
        firing.push({
          rule: "key_invalid",
          scope: "key",
          scopeId: k.id,
          severity: "CRITICAL",
          title: `${keyName.get(k.id)} was rejected by the provider`,
          detail: k.lastError ? `Last error: ${k.lastError.slice(0, 200)}` : "The provider refused this key. Replace or reset it.",
        });
      }
    }
    const active = p.keys.filter((k) => k.status === "ACTIVE");
    if (active.length > 0 && active.every((k) => k.cooldownUntil && k.cooldownUntil > now)) {
      const back = Math.min(...active.map((k) => k.cooldownUntil!.getTime()));
      firing.push({
        rule: "provider_resting",
        scope: "provider",
        scopeId: p.id,
        severity: "WARNING",
        title: `All ${p.name} connections are resting`,
        detail: `They were rate limited or failing. The first one is back in ${Math.max(1, Math.round((back - now.getTime()) / MIN))} min.`,
      });
    }
  }

  // ── Modes with nothing to answer them ──
  const pools = await prisma.model.findMany({
    where: { enabled: true, OR: [{ category: { in: ["FAST", "SMART", "EXPERT", "CODING", "GUEST", "VISION"] } }, { menu: "PREMIUM_MENU" }] },
    select: {
      id: true,
      displayName: true,
      category: true,
      routes: {
        where: { enabled: true, provider: { enabled: true } },
        select: { provider: { select: { keys: { where: { status: "ACTIVE" }, select: { cooldownUntil: true } } } } },
      },
    },
  });
  for (const m of pools) {
    const working = m.routes.some((r) => r.provider.keys.some((k) => !k.cooldownUntil || k.cooldownUntil <= now));
    if (working) continue;
    const main = m.category === "FAST" || m.category === "SMART" || m.category === "EXPERT" || m.category === "GUEST";
    const label = m.category === "GUEST" ? "Guest chats" : m.category === "VISION" ? "Image messages" : m.displayName;
    firing.push({
      rule: m.routes.length ? "mode_down" : "mode_empty",
      scope: "model",
      scopeId: m.id,
      severity: main ? "CRITICAL" : m.category === "VISION" ? "INFO" : "WARNING",
      title: m.routes.length ? `${label}: no working connection right now` : `${label}: no models assigned`,
      detail: m.routes.length
        ? "Every connection that can answer it is resting, invalid or disabled. Messages fail until one is back."
        : `Assign at least one model to ${m.displayName} on the Models page.`,
    });
  }

  // ── Assigned models the provider no longer lists (found by the hourly sync) ──
  const gone = await prisma.modelRoute.findMany({
    where: { enabled: true, model: { enabled: true }, providerModel: { missing: true } },
    select: { providerModelId: true, upstreamModel: true, model: { select: { displayName: true } }, provider: { select: { name: true } } },
  });
  const goneByModel = new Map<string, { name: string; provider: string; modes: string[] }>();
  for (const r of gone) {
    if (!r.providerModelId) continue;
    const entry = goneByModel.get(r.providerModelId) ?? { name: r.upstreamModel, provider: r.provider.name, modes: [] };
    entry.modes.push(r.model.displayName);
    goneByModel.set(r.providerModelId, entry);
  }
  for (const [providerModelId, g] of goneByModel) {
    firing.push({
      rule: "model_missing",
      scope: "model",
      scopeId: providerModelId,
      severity: "WARNING",
      title: `${g.name} is no longer offered by ${g.provider}`,
      detail: `It's assigned to ${g.modes.join(", ")}, and messages now skip it. Remove it on the Models page or assign another model.`,
    });
  }

  // ── Quotas running out (provider-reported) ──
  const snapshots = await prisma.quotaSnapshot.findMany({ where: { window: { in: ["day", "month", "total"] } } });
  for (const s of snapshots) {
    if (s.resetAt && s.resetAt <= now) continue; // already reset
    const name = keyName.get(s.keyId) ?? s.keyId;
    if (s.unit === "usd" && s.limit === null && s.remaining !== null) {
      if (s.remaining < 1) {
        firing.push({
          rule: "balance_low",
          scope: "key",
          scopeId: s.keyId,
          severity: s.remaining <= 0 ? "CRITICAL" : "WARNING",
          title: `${name}: balance $${s.remaining.toFixed(2)}`,
          detail: "Add credit or the paid models on this account stop answering.",
        });
      }
      continue;
    }
    if (!s.limit || s.remaining === null) continue;
    const left = s.remaining / s.limit;
    if (left >= 0.1) continue;
    const unit = s.unit === "usd" ? "credit" : s.unit;
    firing.push({
      rule: "quota_low",
      scope: "key",
      scopeId: `${s.keyId}:${s.providerModelId}:${s.unit}:${s.window}`,
      severity: s.remaining <= 0 ? "CRITICAL" : "WARNING",
      title: `${name}: ${s.remaining <= 0 ? "quota used up" : `${pct(left)} of ${s.window === "total" ? "" : `${s.window}ly `}${unit} left`}`.replace(
        "dayly",
        "daily",
      ),
      detail: s.resetAt ? `Resets ${s.resetAt.toISOString().replace("T", " ").slice(0, 16)} UTC.` : "Reported by the provider.",
    });
  }

  // Admin-entered daily token limits, against today's usage (Dhaka day).
  const limited = await prisma.providerKey.findMany({
    where: { dailyTokenLimit: { not: null }, status: "ACTIVE" },
    select: { id: true, dailyTokenLimit: true },
  });
  if (limited.length) {
    const used = await prisma.requestLog.groupBy({
      by: ["providerKeyId"],
      where: { createdAt: { gte: dhakaDayStart(now) }, providerKeyId: { in: limited.map((k) => k.id) } },
      _sum: { inputTokens: true, outputTokens: true },
    });
    for (const k of limited) {
      const u = used.find((x) => x.providerKeyId === k.id);
      const tokens = (u?._sum.inputTokens ?? 0) + (u?._sum.outputTokens ?? 0);
      const left = 1 - tokens / k.dailyTokenLimit!;
      if (left >= 0.1) continue;
      firing.push({
        rule: "quota_low",
        scope: "key",
        scopeId: `${k.id}:admin:tokens:day`,
        severity: left <= 0 ? "CRITICAL" : "WARNING",
        title: `${keyName.get(k.id) ?? k.id}: ${left <= 0 ? "daily token quota used up" : `${pct(Math.max(0, left))} of daily tokens left`}`,
        detail: `${tokens.toLocaleString("en-US")} of ${k.dailyTokenLimit!.toLocaleString("en-US")} tokens used today (the limit you entered).`,
      });
    }
  }

  // ── Success rate (last 15 minutes) ──
  const recent = await prisma.requestLog.groupBy({ by: ["status"], where: { createdAt: { gte: since15 } }, _count: { _all: true } });
  const ok = recent.find((r) => r.status === "OK")?._count._all ?? 0;
  const errors = recent.find((r) => r.status === "ERROR")?._count._all ?? 0;
  if (ok + errors >= 10) {
    const rate = ok / (ok + errors);
    if (rate < 0.8) {
      firing.push({
        rule: "success_low",
        scope: "system",
        scopeId: "",
        severity: rate < 0.5 ? "CRITICAL" : "WARNING",
        title: `Only ${pct(rate)} of messages answered in the last 15 minutes`,
        detail: `${errors} of ${ok + errors} failed. See System health for where they fail.`,
      });
    }
  }

  // ── Traffic and cost against the same hour on the previous 7 days ──
  const history = await prisma.$queryRaw<Array<{ d: number; requests: number; cost: number }>>`
    SELECT d::int AS d, count(r."id")::int AS requests, coalesce(sum(r."inputCostMicros" + r."outputCostMicros"), 0)::float8 AS cost
    FROM generate_series(0, 7) AS d
    LEFT JOIN "request_log" r ON r."createdAt" >= ${since1h}::timestamp - d * interval '1 day' AND r."createdAt" < ${now}::timestamp - d * interval '1 day'
    GROUP BY d ORDER BY d`;
  const current = history.find((h) => h.d === 0);
  const past = history.filter((h) => h.d > 0);
  // Only judge once there are 7 days of history (the oldest day has any traffic recorded).
  const [oldest] = await prisma.$queryRaw<Array<{ at: Date | null }>>`SELECT min("createdAt") AS at FROM "request_log"`;
  const enoughHistory = Boolean(oldest?.at && now.getTime() - oldest.at.getTime() > 7 * 24 * HOUR);
  if (current && enoughHistory) {
    const usual = median(past.map((h) => h.requests));
    if (current.requests >= 30 && usual > 0 && current.requests >= usual * 3) {
      firing.push({
        rule: "traffic_spike",
        scope: "system",
        scopeId: "",
        severity: "INFO",
        title: `Traffic is ${(current.requests / usual).toFixed(1)}× the usual for this hour`,
        detail: `${current.requests} messages in the last hour; usually about ${Math.round(usual)}.`,
      });
    }
    if (usual >= 10 && current.requests < usual * 0.2) {
      firing.push({
        rule: "traffic_drop",
        scope: "system",
        scopeId: "",
        severity: "WARNING",
        title: `Traffic dropped to ${current.requests} messages this hour`,
        detail: `Usually about ${Math.round(usual)} at this time. Check that the chat app is reachable.`,
      });
    }
    const usualCost = median(past.map((h) => h.cost));
    if (current.cost >= 500_000 && current.cost >= Math.max(usualCost * 3, 1_000_000 * (usualCost === 0 ? 1 : 0))) {
      firing.push({
        rule: "cost_spike",
        scope: "system",
        scopeId: "",
        severity: "WARNING",
        title: `Provider cost ${usd(current.cost)} in the last hour`,
        detail: `About ${usd(usualCost)} is usual for this hour.`,
      });
    }
  }

  // ── Users ──
  const users = await prisma.requestLog.groupBy({ by: ["userId", "status"], where: { createdAt: { gte: since1h } }, _count: { _all: true } });
  const perUser = new Map<string, { total: number; errors: number }>();
  for (const u of users) {
    const e = perUser.get(u.userId) ?? { total: 0, errors: 0 };
    e.total += u._count._all;
    if (u.status === "ERROR") e.errors += u._count._all;
    perUser.set(u.userId, e);
  }
  const flagged = [...perUser].filter(([, v]) => v.errors >= 10 || v.total >= 60);
  if (flagged.length) {
    const names = new Map(
      (await prisma.user.findMany({ where: { id: { in: flagged.map(([id]) => id) } }, select: { id: true, name: true, email: true, isAnonymous: true } })).map(
        (u) => [u.id, u.isAnonymous ? "A guest" : u.name || u.email],
      ),
    );
    for (const [id, v] of flagged) {
      const who = names.get(id) ?? "A deleted account";
      if (v.errors >= 10)
        firing.push({
          rule: "user_failures",
          scope: "user",
          scopeId: id,
          severity: "WARNING",
          title: `${who}: ${v.errors} failed messages in the last hour`,
          detail: "Repeated failures for one person. Check their requests in Request logs.",
        });
      if (v.total >= 60)
        firing.push({
          rule: "user_heavy",
          scope: "user",
          scopeId: id,
          severity: "INFO",
          title: `${who}: ${v.total} messages in the last hour`,
          detail: "Unusually heavy use for one account.",
        });
    }
  }

  // ── Payments waiting ──
  const waiting = await prisma.payment.count({ where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - 12 * HOUR) } } });
  if (waiting) {
    firing.push({
      rule: "payment_waiting",
      scope: "payment",
      scopeId: "",
      severity: "WARNING",
      title: `${waiting} payment${waiting === 1 ? "" : "s"} waiting more than 12 hours`,
      detail: "People paid and are waiting for their pass. Review them on the Payments page.",
    });
  }

  // ── Scheduled jobs, database, exchange rate, unpriced models ──
  const lastCron = await prisma.healthCheck.findFirst({ where: { source: "api-cron" }, orderBy: { at: "desc" } });
  if (lastCron && now.getTime() - lastCron.at.getTime() > 20 * MIN) {
    firing.push({
      rule: "jobs_stopped",
      scope: "system",
      scopeId: "",
      severity: "WARNING",
      title: "Scheduled jobs stopped",
      detail: `The API Worker's 5-minute job last ran ${Math.round((now.getTime() - lastCron.at.getTime()) / MIN)} min ago. Alerts and summaries now refresh only when the dashboard is open.`,
    });
  }
  const lastCheck = await prisma.healthCheck.findFirst({ orderBy: { at: "desc" } });
  if (lastCheck?.dbMs && lastCheck.dbMs > 1500) {
    firing.push({
      rule: "db_slow",
      scope: "system",
      scopeId: "",
      severity: "WARNING",
      title: `Database answering slowly (${lastCheck.dbMs} ms)`,
      detail: "A simple query took over 1.5 seconds.",
    });
  }
  const rate = await prisma.exchangeRate.findFirst({ orderBy: { date: "desc" } });
  if (!rate || now.getTime() - rate.fetchedAt.getTime() > 3 * 24 * HOUR) {
    firing.push({
      rule: "fx_stale",
      scope: "system",
      scopeId: "",
      severity: "INFO",
      title: rate ? "Exchange rate is more than 3 days old" : "No USD→BDT exchange rate yet",
      detail: "Finance figures in BDT use the latest rate available.",
    });
  }
  const unpriced = await prisma.requestLog.count({ where: { costStatus: "UNKNOWN", createdAt: { gte: new Date(now.getTime() - 24 * HOUR) } } });
  if (unpriced) {
    firing.push({
      rule: "unknown_cost",
      scope: "system",
      scopeId: "",
      severity: "INFO",
      title: `${unpriced} message${unpriced === 1 ? "" : "s"} used a paid model with no known price`,
      detail: "Their cost isn't in the totals. The provider doesn't publish a price for that model.",
    });
  }

  // Web search servers (the + menu): your server down for 10+ minutes, or the Hugging Face backup too.
  const tools = await getToolsSettings(prisma);
  if (tools.settings.search.enabled && tools.settings.search.primaryUrl.trim()) {
    const health = await getSearchHealth(prisma);
    const down = (id: SearchServerId) => {
      const h = health[id];
      return h && !h.ok && h.failingSince && now.getTime() - Date.parse(h.failingSince) >= 10 * MIN ? h : null;
    };
    const main = down("primary");
    const backups = (["space"] as const).filter((id) => tools.settings.search[SEARCH_SERVER_URL[id]].trim());
    if (main && backups.every((id) => down(id))) {
      firing.push({
        rule: "search_down",
        scope: "system",
        scopeId: "",
        severity: "CRITICAL",
        title: backups.length ? "Web search: your search server and the backup are both down" : "Web search: your search server is down",
        detail: `${tools.settings.search.wikipedia ? "Searches use Wikipedia only" : "Answers come without web search"} until a server answers again. Last error: ${main.lastError ?? "unknown"}.`,
      });
    } else if (main) {
      firing.push({
        rule: "search_down",
        scope: "system",
        scopeId: "",
        severity: "WARNING",
        title: "Web search: your search server is down, using the backup",
        detail: `Down since ${new Date(Date.parse(main.failingSince!) + 6 * HOUR).toISOString().slice(11, 16)} (Dhaka). Last error: ${main.lastError ?? "unknown"}.`,
      });
    }
  }
  return firing;
}

/** Opens, updates and resolves alerts. Skips when it ran less than `maxAgeMs` ago. */
export async function evaluateAlerts(prisma: PrismaClient, opts: { now?: Date; maxAgeMs?: number } = {}) {
  const now = opts.now ?? new Date();
  if (opts.maxAgeMs !== undefined) {
    const row = await prisma.setting.findUnique({ where: { key: SETTING_KEY } });
    const at = (row?.value as { evaluatedAt?: string } | null)?.evaluatedAt;
    if (at && now.getTime() - new Date(at).getTime() < opts.maxAgeMs) return { evaluated: false, open: 0 };
  }
  await prisma.setting.upsert({
    where: { key: SETTING_KEY },
    create: { key: SETTING_KEY, value: { evaluatedAt: now.toISOString() } },
    update: { value: { evaluatedAt: now.toISOString() } },
  });

  const firing = await findFiring(prisma, now);
  const open = await prisma.alert.findMany({ where: { resolvedAt: null } });
  const id = (a: { rule: string; scopeId: string }) => `${a.rule}|${a.scopeId}`;
  const openById = new Map(open.map((a) => [id(a), a]));
  const seen = new Set<string>();
  const rank = { INFO: 0, WARNING: 1, CRITICAL: 2 } as const;

  for (const f of firing) {
    const key = id(f);
    if (seen.has(key)) continue;
    seen.add(key);
    const existing = openById.get(key);
    const data = f.data === undefined ? undefined : (f.data as object);
    if (existing) {
      const worse = rank[f.severity] > rank[existing.severity];
      await prisma.alert.update({
        where: { id: existing.id },
        data: {
          severity: f.severity,
          title: f.title,
          detail: f.detail ?? null,
          data,
          lastSeenAt: now,
          ...(worse ? { acknowledgedAt: null, acknowledgedBy: null } : {}),
        },
      });
    } else {
      await prisma.alert.create({
        data: {
          rule: f.rule,
          scope: f.scope,
          scopeId: f.scopeId,
          severity: f.severity,
          title: f.title,
          detail: f.detail ?? null,
          data,
          firstSeenAt: now,
          lastSeenAt: now,
        },
      });
    }
  }
  const cleared = open.filter((a) => !seen.has(id(a))).map((a) => a.id);
  if (cleared.length) await prisma.alert.updateMany({ where: { id: { in: cleared } }, data: { resolvedAt: now } });
  return { evaluated: true, open: seen.size };
}
