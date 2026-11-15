/**
 * Prisma client for Cloudflare Workers.
 * Workers can't share a database connection between requests,
 * so create one client per request and disconnect at the end.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/worker/client.ts";

export * from "./generated/worker/client.ts";

export function createPrisma(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 3 }) });
}

export * from "./categories.ts";
