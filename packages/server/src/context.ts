import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { createPrisma, type PrismaClient } from "@repo/db";
import type { ApiErrorBody, ErrorCode } from "@repo/shared";
import { createAuth, type Auth, type AuthUser } from "./auth.ts";
import type { AppBindings } from "./env.ts";

export interface AppVariables {
  prisma: PrismaClient;
  auth: Auth;
  user: AuthUser | null;
  /** Keeps the request alive until the promise settles (e.g. saving a streamed reply), then cleans up. */
  defer: (promise: Promise<unknown>) => void;
}

export type AppEnv = { Bindings: AppBindings; Variables: AppVariables };
export type AppContext = Context<AppEnv>;

/** An error that becomes a JSON response: { error: { code, message, ...extra } }. */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }

  toResponse(c: Context) {
    const body: ApiErrorBody = { error: { code: this.code, message: this.message, ...this.extra } };
    return c.json(body, this.status);
  }
}

export function databaseUrl(env: AppBindings): string {
  const url = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!url) throw new Error("No database configured. Set DATABASE_URL or bind HYPERDRIVE.");
  return url;
}

/**
 * Per-request database client and auth instance.
 * On Workers a database connection can't outlive its request, so we
 * disconnect once the response (and anything deferred) is finished.
 */
export const requestScope = createMiddleware<AppEnv>(async (c, next) => {
  const pending: Promise<unknown>[] = [];
  const prisma = createPrisma(databaseUrl(c.env));
  c.set("prisma", prisma);
  c.set("auth", createAuth(c.env, prisma));
  c.set("user", null);
  c.set("defer", (promise) => void pending.push(promise));

  try {
    await next();
  } finally {
    const cleanup = Promise.allSettled(pending).then(() => prisma.$disconnect());
    try {
      c.executionCtx.waitUntil(cleanup);
    } catch {
      // Not running on Workers (e.g. Node on a VPS): the promise simply runs to completion.
    }
  }
});

/** Reads the session (cookie or bearer token) if there is one. */
export const loadSession = createMiddleware<AppEnv>(async (c, next) => {
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  c.set("user", session?.user ?? null);
  await next();
});

export function needUser(c: AppContext): AuthUser {
  const user = c.var.user;
  if (!user) throw new ApiError(401, "unauthorized", "Please sign in.");
  return user;
}
