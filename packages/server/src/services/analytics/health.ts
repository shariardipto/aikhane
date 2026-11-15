import type { PrismaClient } from "@repo/db";

/** Times a trivial query, so the dashboard can show database reachability and speed. */
export async function pingDatabase(prisma: PrismaClient): Promise<{ ok: boolean; ms: number | null; error: string | null }> {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, ms: Date.now() - started, error: null };
  } catch (err) {
    return { ok: false, ms: null, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
  }
}

/**
 * Records a health check. The API Worker's cron writes one every 5 minutes ("api-cron"), so a
 * recent row also means the API Worker and its scheduled jobs are running.
 */
export async function recordHealthCheck(prisma: PrismaClient, source: "api-cron" | "admin") {
  const ping = await pingDatabase(prisma);
  if (!ping.ok) return ping; // can't write without the database; the gap in checks shows it
  await prisma.healthCheck.create({ data: { source, dbOk: ping.ok, dbMs: ping.ms, error: ping.error } });
  return ping;
}
