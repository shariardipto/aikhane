import { createPrisma } from "@repo/db";
import { databaseUrl, runScheduledJobs, type AppBindings } from "@repo/server";
import { createApp } from "./app.ts";

const app = createApp();

/**
 * Cloudflare Workers entry point: HTTP requests + scheduled jobs (see "triggers" in wrangler.jsonc):
 * every 5 minutes health check, analytics summaries and alerts; daily guest cleanup, log retention
 * and the exchange rate.
 */
export default {
  fetch: app.fetch,

  async scheduled(event, env, ctx) {
    const prisma = createPrisma(databaseUrl(env));
    ctx.waitUntil(runScheduledJobs(prisma, env, event.cron).finally(() => prisma.$disconnect()));
  },
} satisfies ExportedHandler<AppBindings>;
