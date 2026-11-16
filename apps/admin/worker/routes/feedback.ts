/**
 * Admin → Feedback: what people send from the app (feedback, bug reports) and 👍 / 👎 on replies. A bug report shows
 * the request behind the reply (model, provider, each attempt and its error) and the conversation, when included.
 */
import { Hono } from "hono";
import { z } from "zod";
import { Prisma } from "@repo/db";
import { ApiError, audit, type AppEnv } from "@repo/server";
import type { AdminFeedbackDetail, AdminFeedbackItem, AdminRatings, FeedbackKind, FeedbackStatus } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { paginate } from "../serialize.ts";
import { parseBody } from "../validate.ts";
import { reviewerEmails } from "./users.ts";

const PAGE = 30;
const KINDS: FeedbackKind[] = ["FEEDBACK", "BUG"];
const STATUSES: FeedbackStatus[] = ["NEW", "SEEN", "PLANNED", "FIXED", "WONT_FIX"];

const Update = z
  .object({
    status: z.enum(["NEW", "SEEN", "PLANNED", "FIXED", "WONT_FIX"]),
    note: z.string().trim().max(2000).nullable(),
  })
  .partial();

export const feedbackRoutes = new Hono<AppEnv>();

/** GET /feedback/summary: how many are new, for the menu's badge. */
feedbackRoutes.get("/summary", async (c) => {
  const rows = await c.var.prisma.feedback.groupBy({ by: ["kind"], where: { status: "NEW" }, _count: { _all: true } });
  return c.json({ new: Object.fromEntries(KINDS.map((k) => [k, rows.find((r) => r.kind === k)?._count._all ?? 0])) });
});

/** GET /feedback?kind=FEEDBACK|BUG&status=NEW|…|ALL&cursor= — newest first. */
feedbackRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const kind = (c.req.query("kind") ?? "FEEDBACK") as FeedbackKind;
  if (!KINDS.includes(kind)) throw new ApiError(400, "bad_request", "Unknown kind.");
  const status = c.req.query("status") ?? "NEW";
  if (status !== "ALL" && !STATUSES.includes(status as FeedbackStatus)) throw new ApiError(400, "bad_request", "Unknown status.");
  const cursor = c.req.query("cursor");
  const rows = await prisma.feedback.findMany({
    where: { kind, ...(status === "ALL" ? {} : { status: status as FeedbackStatus }) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    omit: { transcript: true },
  });
  const page = paginate(rows, PAGE);
  const [handlers, accounts, counts, withTranscript] = await Promise.all([
    reviewerEmails(
      prisma,
      page.items.map((f) => f.handledBy),
    ),
    prisma.user.findMany({ where: { id: { in: page.items.flatMap((f) => (f.userId ? [f.userId] : [])) } }, select: { id: true } }),
    prisma.feedback.groupBy({ by: ["status"], where: { kind }, _count: { _all: true } }),
    prisma.feedback.findMany({ where: { id: { in: page.items.map((f) => f.id) }, transcript: { not: Prisma.DbNull } }, select: { id: true } }),
  ]);
  const has = new Set(withTranscript.map((f) => f.id));
  const items: AdminFeedbackItem[] = page.items.map((f) => ({
    id: f.id,
    kind: f.kind,
    // A link only while the account exists (a guest's session may be gone).
    userId: f.userId && accounts.some((a) => a.id === f.userId) ? f.userId : null,
    guest: f.guest,
    name: f.name,
    email: f.email,
    planId: f.planId,
    rating: f.rating,
    category: f.category,
    message: f.message,
    page: f.page,
    device: f.device,
    language: f.language,
    conversationId: f.conversationId,
    messageId: f.messageId,
    modelId: f.modelId,
    errorText: f.errorText,
    hasTranscript: has.has(f.id),
    status: f.status,
    note: f.note,
    handledBy: f.handledBy ? (handlers.get(f.handledBy) ?? f.handledBy) : null,
    handledAt: f.handledAt?.toISOString() ?? null,
    createdAt: f.createdAt.toISOString(),
  }));
  return c.json({
    items,
    nextCursor: page.nextCursor,
    counts: {
      ...Object.fromEntries(STATUSES.map((s) => [s, counts.find((x) => x.status === s)?._count._all ?? 0])),
      ALL: counts.reduce((n, x) => n + x._count._all, 0),
    },
  });
});

/** GET /feedback/ratings?days=30 — 👍 / 👎 per effort and model, the reasons for 👎, the latest 👎. */
feedbackRoutes.get("/ratings", async (c) => {
  const prisma = c.var.prisma;
  const days = Math.min(365, Math.max(1, Number(c.req.query("days") ?? 30) || 30));
  const since = new Date(Date.now() - days * 86_400_000);
  const where = { createdAt: { gte: since } };
  const [byModel, reasons, recent, providers] = await Promise.all([
    prisma.messageRating.groupBy({ by: ["modelId", "upstreamModel", "providerId", "thumb"], where, _count: { _all: true } }),
    prisma.messageRating.groupBy({ by: ["reason"], where: { ...where, thumb: "DOWN" }, _count: { _all: true } }),
    prisma.messageRating.findMany({ where: { ...where, thumb: "DOWN" }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.provider.findMany({ select: { id: true, name: true } }),
  ]);
  const name = (id: string | null) => (id ? (providers.find((p) => p.id === id)?.name ?? id) : null);
  const models = new Map<string, AdminRatings["byModel"][number]>();
  for (const r of byModel) {
    const key = `${r.modelId}|${r.upstreamModel}|${r.providerId}`;
    const row = models.get(key) ?? { modelId: r.modelId, upstreamModel: r.upstreamModel, provider: name(r.providerId), up: 0, down: 0 };
    if (r.thumb === "UP") row.up += r._count._all;
    else row.down += r._count._all;
    models.set(key, row);
  }
  const list = [...models.values()].sort((a, b) => b.down - a.down || b.up + b.down - (a.up + a.down));
  const body: AdminRatings = {
    days,
    totals: { up: list.reduce((n, r) => n + r.up, 0), down: list.reduce((n, r) => n + r.down, 0) },
    byModel: list,
    reasons: reasons.map((r) => ({ reason: r.reason ?? "none", count: r._count._all })).sort((a, b) => b.count - a.count),
    recentDown: recent.map((r) => ({ at: r.createdAt.toISOString(), modelId: r.modelId, upstreamModel: r.upstreamModel, reason: r.reason, userId: r.userId })),
  };
  return c.json(body);
});

/** GET /feedback/:id/detail — the conversation (when included) and the request behind the reply. */
feedbackRoutes.get("/:id/detail", async (c) => {
  const prisma = c.var.prisma;
  const f = await prisma.feedback.findUnique({ where: { id: c.req.param("id") }, select: { transcript: true, requestLogId: true } });
  if (!f) throw new ApiError(404, "not_found", "Not found.");
  const log = f.requestLogId ? await prisma.requestLog.findUnique({ where: { id: f.requestLogId } }) : null;
  const [attempts, providers] = log
    ? await Promise.all([
        prisma.requestAttempt.findMany({ where: { requestId: log.id }, orderBy: { createdAt: "asc" } }),
        prisma.provider.findMany({ select: { id: true, name: true } }),
      ])
    : [[], []];
  const name = (id: string | null) => (id ? (providers.find((p) => p.id === id)?.name ?? id) : null);
  const body: AdminFeedbackDetail = {
    transcript: Array.isArray(f.transcript) ? (f.transcript as AdminFeedbackDetail["transcript"]) : null,
    request: log
      ? {
          id: log.id,
          status: log.status,
          errorCode: log.errorCode,
          errorKind: log.errorKind,
          httpStatus: log.httpStatus,
          model: log.modelId,
          provider: name(log.providerId),
          upstreamModel: log.upstreamModel,
          latencyMs: log.latencyMs,
          ttftMs: log.ttftMs,
          inputTokens: log.inputTokens,
          outputTokens: log.outputTokens,
          createdAt: log.createdAt.toISOString(),
          attempts: attempts.map((a) => ({
            provider: name(a.providerId) ?? a.providerId,
            upstreamModel: a.upstreamModel,
            kind: a.kind,
            httpStatus: a.httpStatus,
            ms: a.ms,
            message: a.message,
          })),
        }
      : null,
  };
  return c.json(body);
});

/** PATCH /feedback/:id { status?, note? } — Seen, Planned, Fixed, Won't fix; a private note. */
feedbackRoutes.patch("/:id", async (c) => {
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const id = c.req.param("id");
  const data = await parseBody(c, Update);
  const found = await prisma.feedback.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw new ApiError(404, "not_found", "Not found.");
  await prisma.feedback.update({ where: { id }, data: { ...data, ...(data.status ? { handledBy: admin.id, handledAt: new Date() } : {}) } });
  await audit(prisma, admin.id, "feedback.update", id, data);
  return c.json({ ok: true });
});
