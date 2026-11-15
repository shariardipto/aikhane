/**
 * Scheduled work, run from the API Worker's cron triggers (see apps/api/wrangler.jsonc):
 *   every 5 minutes: health check, search servers, summaries, alerts; once an hour also provider balances
 *   once a day:      guest cleanup, expired attached files, expired sign-in records, raw-log retention, exchange rate
 */
import type { PrismaClient } from "@repo/db";
import { attachmentLimits, cleanupAttachments, type FileStore } from "../attachments.ts";
import { checkSearchServers } from "../tools.ts";
import { hourlyProviderSync } from "../model-sync.ts";
import { cleanupGuests } from "../guests.ts";
import { cleanupDeletedUsage } from "../deleted-usage.ts";
import { cleanupSessionEnds } from "../devices.ts";
import { evaluateAlerts } from "./alerts.ts";
import { refreshExchangeRate } from "./fx.ts";
import { recordHealthCheck } from "./health.ts";
import { checkBalances } from "./quota.ts";
import { pruneRawLogs, refreshAnalytics } from "./rollup.ts";

export const DAILY_CRON = "30 21 * * *"; // 03:30 in Dhaka
export const FREQUENT_CRON = "*/5 * * * *";
/** Raw request rows kept this long; the hourly summaries keep the totals forever. */
export const DEFAULT_RETENTION_DAYS = 180;

export async function runScheduledJobs(
  prisma: PrismaClient,
  env: { ENCRYPTION_KEY: string; FILES?: FileStore; ATTACHMENT_RETENTION_DAYS?: string },
  cron: string,
  now = new Date(),
) {
  const log: string[] = [];
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      const result = await fn();
      log.push(`${name}: ${JSON.stringify(result)}`);
    } catch (err) {
      log.push(`${name} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (cron === DAILY_CRON) {
    await step("guest cleanup", () => cleanupGuests(prisma, now));
    await step("expired files", () => cleanupAttachments(prisma, env.FILES, attachmentLimits(env).retentionDays, now));
    await step("expired sign-in records", () => cleanupAuthRecords(prisma, now));
    await step("exchange rate", () => refreshExchangeRate(prisma));
    await step("retention", async () => {
      const setting = await prisma.setting.findUnique({ where: { key: "analytics.retentionDays" } });
      const days = typeof setting?.value === "number" && setting.value >= 30 ? setting.value : DEFAULT_RETENTION_DAYS;
      return pruneRawLogs(prisma, days, now);
    });
  } else {
    await step("health", () => recordHealthCheck(prisma, "api-cron"));
    await step("search servers", () => checkSearchServers(prisma, env.ENCRYPTION_KEY, now));
    await step("summaries", () => refreshAnalytics(prisma, { now }));
    await step("alerts", () => evaluateAlerts(prisma, { now }));
    if (now.getUTCMinutes() < 5) {
      await step("balances", () => checkBalances(prisma, env.ENCRYPTION_KEY, now));
      // Every provider's model list, and keys marked Invalid checked again.
      await step("provider sync", () => hourlyProviderSync(prisma, env.ENCRYPTION_KEY, now));
    }
  }
  console.log(`scheduled (${cron}): ${log.join(" · ")}`);
  return log;
}

/**
 * Better Auth only removes an expired session or code when someone presents it, so the ones nobody
 * comes back with stay forever. Rate-limit rows idle for a day no longer limit anything. Deleted
 * accounts' usage is kept 7 days at most (see deleted-usage.ts).
 */
export async function cleanupAuthRecords(prisma: PrismaClient, now = new Date()) {
  const [sessions, codes, rateLimits, deletedUsage, signOutNotices] = await Promise.all([
    prisma.session.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.verification.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.rateLimit.deleteMany({ where: { lastRequest: { lt: BigInt(now.getTime() - 86_400_000) } } }),
    cleanupDeletedUsage(prisma, now),
    cleanupSessionEnds(prisma, now),
  ]);
  return { sessions: sessions.count, codes: codes.count, rateLimits: rateLimits.count, deletedUsage, signOutNotices };
}
