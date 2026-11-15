import { createMiddleware } from "hono/factory";
import { ApiError, type AppEnv, type AuthUser } from "@repo/server";

/**
 * Only these auth endpoints are open on the admin domain.
 * Nobody can sign up, reset a password or use OTP here: admins are created from the CLI.
 */
const ALLOWED_AUTH_PATHS = new Set(["/api/auth/sign-in/email", "/api/auth/sign-out", "/api/auth/get-session"]);

export const authAllowlist = createMiddleware<AppEnv>(async (c, next) => {
  if (!ALLOWED_AUTH_PATHS.has(c.req.path)) throw new ApiError(404, "not_found", "Not found.");
  await next();
});

/**
 * Blocks cross-site requests that try to act with the admin's cookie (CSRF).
 * Any request that changes something must come from this same origin.
 */
export const sameOrigin = createMiddleware<AppEnv>(async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (!origin || origin !== new URL(c.req.url).origin) {
      throw new ApiError(403, "forbidden", "Cross-origin request blocked.");
    }
  }
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.var.user;
  if (!user) throw new ApiError(401, "unauthorized", "Please sign in.");
  if (user.role !== "admin" || user.banned) throw new ApiError(403, "forbidden", "This account isn't an admin.");
  await next();
});

export function adminUser(c: { var: { user: AuthUser | null } }): AuthUser {
  const user = c.var.user;
  if (!user) throw new ApiError(401, "unauthorized", "Please sign in.");
  return user;
}
