/** Prisma client for Node (scripts, seed, VPS). */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/node/client.ts";

export * from "./generated/node/client.ts";

export function createPrisma(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export * from "./categories.ts";
