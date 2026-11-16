/**
 * Admin panel backend. Deployed as its own Worker on its own (hidden) domain,
 * behind Cloudflare Access in production. It serves the admin UI as static
 * assets and the admin API under /api.
 */
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { ApiError, loadSession, requestScope, type AppEnv } from "@repo/server";
import type { AdminMe } from "../shared/types.ts";
import { adminUser, authAllowlist, requireAdmin, sameOrigin } from "./guard.ts";
import { analyticsRoutes } from "./routes/analytics.ts";
import { catalogRoutes } from "./routes/catalog.ts";
import { auditRoutes, logRoutes } from "./routes/logs.ts";
import { modelRoutes, routeRoutes } from "./routes/models.ts";
import { paymentRoutes } from "./routes/payments.ts";
import { planRoutes } from "./routes/plans.ts";
import { quickRoutes } from "./routes/quick.ts";
import { settingsRoutes } from "./routes/settings.ts";
import { supportRoutes } from "./routes/support.ts";
import { feedbackRoutes } from "./routes/feedback.ts";
import { keyRoutes, providerRoutes } from "./routes/providers.ts";
import { subscriptionRoutes, userRoutes } from "./routes/users.ts";

const app = new Hono<AppEnv>();

app.use("*", secureHeaders({ xFrameOptions: "DENY", referrerPolicy: "no-referrer" }));
app.use("/api/*", sameOrigin);
app.use("/api/*", requestScope);

app.use("/api/auth/*", authAllowlist);
app.on(["GET", "POST"], "/api/auth/*", (c) => c.var.auth.handler(c.req.raw));

app.use("/api/*", loadSession);
app.use("/api/admin/*", requireAdmin);

app.get("/api/admin/me", (c) => {
  const user = adminUser(c);
  const body: AdminMe = { id: user.id, name: user.name, email: user.email };
  return c.json(body);
});
app.route("/api/admin/analytics", analyticsRoutes);
app.route("/api/admin", quickRoutes);
app.route("/api/admin", catalogRoutes);
app.route("/api/admin/providers", providerRoutes);
app.route("/api/admin/keys", keyRoutes);
app.route("/api/admin/models", modelRoutes);
app.route("/api/admin/routes", routeRoutes);
app.route("/api/admin/plans", planRoutes);
app.route("/api/admin/users", userRoutes);
app.route("/api/admin/subscriptions", subscriptionRoutes);
app.route("/api/admin/payments", paymentRoutes);
app.route("/api/admin/settings", settingsRoutes);
app.route("/api/admin/support", supportRoutes);
app.route("/api/admin/feedback", feedbackRoutes);
app.route("/api/admin/logs", logRoutes);
app.route("/api/admin/audit", auditRoutes);

app.notFound((c) => new ApiError(404, "not_found", "Not found.").toResponse(c));
app.onError((err, c) => {
  if (err instanceof ApiError) return err.toResponse(c);
  console.error("admin: unhandled error", err);
  return new ApiError(500, "internal", "Something went wrong.").toResponse(c);
});

export default app;
