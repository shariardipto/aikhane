import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { ApiError, editorMayUse, isEditorSession, loadSession, requestScope, type AppEnv, splitList } from "@repo/server";
import type { SignInOptions } from "@repo/shared";
import { attachmentRoutes } from "./routes/attachments.ts";
import { billingRoutes } from "./routes/billing.ts";
import { chatRoutes } from "./routes/chat.ts";
import { connectRoutes } from "./routes/connect.ts";
import { conversationRoutes } from "./routes/conversations.ts";
import { deviceRoutes } from "./routes/devices.ts";
import { meRoutes } from "./routes/me.ts";
import { supportRoutes } from "./routes/support.ts";
import { feedbackRoutes, messageRoutes } from "./routes/feedback.ts";
import { modelsRoutes } from "./routes/models.ts";

/**
 * The public app API. It only serves what the apps need; provider names,
 * keys and routing details never leave the server.
 * The admin API will be a separate deployment behind Cloudflare Access.
 */
export function createApp() {
  const app = new Hono<AppEnv>();

  app.use("*", secureHeaders());
  app.use("*", (c, next) => {
    const allowed = splitList(c.env.TRUSTED_ORIGINS);
    return cors({
      origin: (origin) => (allowed.includes(origin) ? origin : null),
      credentials: true,
      allowHeaders: ["Content-Type", "Authorization", "X-AK-Device"],
      allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      exposeHeaders: ["set-auth-token"], // bearer token for mobile/desktop/extension sign-in
      maxAge: 600,
    })(c, next);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  // A second line against cross-site requests riding on the chat app's cookie (CSRF), next to SameSite=Lax:
  // a request that changes something and carries a cookie must come from a trusted origin. Apps that sign
  // in with a bearer token send no cookie and aren't affected; Better Auth checks its own endpoints.
  app.use("/api/*", async (c, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method) && c.req.header("cookie") && !c.req.path.startsWith("/api/auth/")) {
      const origin = c.req.header("origin");
      if (!origin || !splitList(c.env.TRUSTED_ORIGINS).includes(origin)) throw new ApiError(403, "forbidden", "Cross-origin request blocked.");
    }
    await next();
  });

  // Which sign-in buttons to show (Google only when it's set up). Read from settings, so no database needed.
  app.get("/api/sign-in-options", (c) => {
    c.header("Cache-Control", "public, max-age=300");
    return c.json({ google: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET) } satisfies SignInOptions);
  });

  app.use("/api/*", requestScope);
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    // A code editor's sign-in can only check itself and sign out; account changes happen on the website. Checked on
    // the session itself, however it's sent (bearer token or cookie), not on how the request looks.
    const sent = c.req.header("authorization") || c.req.header("cookie");
    if (sent && !["/api/auth/get-session", "/api/auth/sign-out"].includes(c.req.path)) {
      const current = await c.var.auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
      if (isEditorSession(current?.session)) throw new ApiError(403, "forbidden", "Open AiKhane in your browser for this.");
    }
    return c.var.auth.handler(c.req.raw);
  });

  app.use("/api/*", loadSession);
  // A code editor's sign-in (VS Code, Cursor…) reaches only the Code workspace (connect.ts: editorMayUse).
  app.use("/api/*", async (c, next) => {
    if (isEditorSession(c.var.session) && !editorMayUse(c.req.method, c.req.path)) {
      throw new ApiError(403, "forbidden", "This isn't available in VS Code. Open AiKhane in your browser for it.");
    }
    await next();
  });
  app.route("/api/models", modelsRoutes);
  app.route("/api/me", meRoutes);
  app.route("/api/conversations", conversationRoutes);
  app.route("/api/chat", chatRoutes);
  app.route("/api/attachments", attachmentRoutes);
  app.route("/api/billing", billingRoutes);
  app.route("/api/support", supportRoutes);
  app.route("/api/feedback", feedbackRoutes);
  app.route("/api/messages", messageRoutes);
  app.route("/api/devices", deviceRoutes);
  app.route("/api/connect", connectRoutes);

  app.notFound((c) => new ApiError(404, "not_found", "Not found.").toResponse(c));
  app.onError((err, c) => {
    if (err instanceof ApiError) return err.toResponse(c);
    console.error("unhandled error", err);
    return new ApiError(500, "internal", "Something went wrong.").toResponse(c);
  });

  return app;
}
