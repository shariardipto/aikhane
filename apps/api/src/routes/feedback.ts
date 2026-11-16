/**
 * What people tell AiKhane, for Admin → Feedback: feedback (the account menu, the About page), bug reports (a
 * reply's flag, a chat's menu) and 👍 / 👎 on saved replies. Anyone with a session can send them, guests too, a few a
 * day per person and per network.
 *
 * A bug report about a reply finds the request behind it (model, provider, error: the request log keeps the reply's
 * id) and, unless the person unticks "Include this conversation", the messages up to that reply.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import type { Prisma } from "@repo/db";
import { describeDevice } from "@repo/core";
import { BugReportSchema, FeedbackRequestSchema, RatingSchema } from "@repo/shared";
import { ApiError, clientIp, getActivePlan, hashIp, needUser, type AppEnv } from "@repo/server";

export const feedbackRoutes = new Hono<AppEnv>();
export const messageRoutes = new Hono<AppEnv>();

const DAY = 86_400_000;
/** Feedback and bug reports together, per person and per network (guests can start new sessions). */
const PER_PERSON_DAY = 10;
const PER_NETWORK_DAY = 30;
/** Messages a bug report keeps from the chat (the last ones, up to the reply). */
const TRANSCRIPT_MESSAGES = 30;

type User = ReturnType<typeof needUser>;

/** Who sent it, from where: what the admin sees next to it. */
async function sender(c: Context<AppEnv>, user: User) {
  const prisma = c.var.prisma;
  const isGuest = Boolean(user.isAnonymous);
  const [{ plan }, ipHash] = await Promise.all([
    getActivePlan(prisma, user.id, new Date(), { isGuest }),
    hashIp(clientIp(c.req.raw.headers), c.env.BETTER_AUTH_SECRET),
  ]);
  const d = describeDevice(c.req.header("user-agent"));
  const since = new Date(Date.now() - DAY);
  const [mine, network] = await Promise.all([
    prisma.feedback.count({ where: { userId: user.id, createdAt: { gte: since } } }),
    prisma.feedback.count({ where: { ipHash, createdAt: { gte: since } } }),
  ]);
  if (mine >= PER_PERSON_DAY || network >= PER_NETWORK_DAY) {
    throw new ApiError(429, "rate_limited", "Thanks, you've sent us a lot today. Please send more tomorrow.");
  }
  return {
    userId: user.id,
    guest: isGuest,
    name: isGuest ? null : user.name || null,
    email: isGuest ? null : user.email || null,
    planId: plan.id,
    device: d.browser || d.os ? [d.browser, d.os].filter(Boolean).join(" on ") : null,
    ipHash,
  };
}

const parse = async <T>(
  c: Context<AppEnv>,
  schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } },
) => {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "bad_request", parsed.error.issues[0]?.message ?? "Check what you wrote.");
  return parsed.data;
};

/** POST /api/feedback { category, rating?, message, page?, language? } */
feedbackRoutes.post("/", async (c) => {
  const user = needUser(c);
  const body = await parse(c, FeedbackRequestSchema);
  const who = await sender(c, user);
  const row = await c.var.prisma.feedback.create({
    data: {
      ...who,
      kind: "FEEDBACK",
      category: body.category,
      rating: body.rating ?? null,
      message: body.message,
      page: body.page ?? null,
      language: body.language ?? null,
    },
  });
  return c.json({ ok: true, id: row.id });
});

/** POST /api/feedback/bugs { reason, details, conversationId?, messageId?, includeChat, transcript?, errorText?, page? } */
feedbackRoutes.post("/bugs", async (c) => {
  const user = needUser(c);
  const prisma = c.var.prisma;
  const body = await parse(c, BugReportSchema);
  const who = await sender(c, user);

  // Only the person's own chat and reply count; anything else is left out, not refused.
  let conversationId: string | null = null;
  let messageId: string | null = null;
  let modelId: string | null = null;
  /** The reported reply's time: the conversation is kept up to it. */
  let replyAt: Date | null = null;
  if (body.conversationId) {
    conversationId = (await prisma.conversation.findFirst({ where: { id: body.conversationId, userId: user.id }, select: { id: true } }))?.id ?? null;
  }
  if (body.messageId) {
    const saved = await prisma.message.findFirst({
      where: { id: body.messageId, conversation: { userId: user.id } },
      select: { id: true, conversationId: true, modelId: true, createdAt: true },
    });
    if (saved) {
      replyAt = saved.createdAt;
      messageId = saved.id;
      conversationId ??= saved.conversationId;
      modelId = saved.modelId;
    }
  }
  // The request behind the reply (a reply that failed or wasn't saved has one too), else the chat's latest.
  const log =
    (body.messageId
      ? await prisma.requestLog.findFirst({ where: { messageId: body.messageId, userId: user.id }, select: { id: true, modelId: true } })
      : null) ??
    (conversationId
      ? await prisma.requestLog.findFirst({ where: { conversationId, userId: user.id }, orderBy: { createdAt: "desc" }, select: { id: true, modelId: true } })
      : null);
  if (log && body.messageId) messageId ??= body.messageId;

  let transcript: Array<{ role: "user" | "assistant"; content: string }> | null = null;
  if (body.includeChat) {
    if (conversationId) {
      // The last messages up to the reply (or the chat's latest): only those are read, however long the chat is.
      const rows = await prisma.message.findMany({
        where: { conversationId, ...(replyAt ? { createdAt: { lte: replyAt } } : {}) },
        orderBy: { createdAt: "desc" },
        take: TRANSCRIPT_MESSAGES,
        select: { role: true, content: true },
      });
      transcript = rows.reverse().map((r) => ({ role: r.role === "USER" ? ("user" as const) : ("assistant" as const), content: r.content.slice(0, 8000) }));
    } else if (body.transcript?.length) {
      // A chat that isn't saved (guest, incognito): what the app had on screen.
      transcript = body.transcript.slice(-TRANSCRIPT_MESSAGES);
    }
  }

  const row = await prisma.feedback.create({
    data: {
      ...who,
      kind: "BUG",
      category: body.reason,
      message: body.details,
      page: body.page ?? null,
      language: body.language ?? null,
      conversationId,
      messageId,
      requestLogId: log?.id ?? null,
      modelId: modelId ?? log?.modelId ?? null,
      errorText: body.errorText ?? null,
      ...(transcript?.length ? { transcript: transcript as unknown as Prisma.InputJsonValue } : {}),
    },
  });
  return c.json({ ok: true, id: row.id });
});

/** PUT /api/messages/:id/rating { thumb: "up" | "down" | null, reason? }: on the person's own saved reply. */
messageRoutes.put("/:id/rating", async (c) => {
  const user = needUser(c);
  const prisma = c.var.prisma;
  const body = await parse(c, RatingSchema);
  const message = await prisma.message.findFirst({
    where: { id: c.req.param("id"), role: "ASSISTANT", conversation: { userId: user.id } },
    select: { id: true, conversationId: true, modelId: true },
  });
  if (!message) throw new ApiError(404, "not_found", "That reply isn't there any more.");
  const key = { messageId_userId: { messageId: message.id, userId: user.id } };
  if (body.thumb === null) {
    await prisma.messageRating.deleteMany({ where: { messageId: message.id, userId: user.id } });
    return c.json({ ok: true, thumb: null });
  }
  // Which model and provider answered, for the admin's ratings per model.
  const log = await prisma.requestLog.findFirst({ where: { messageId: message.id }, select: { upstreamModel: true, providerId: true } });
  const data = {
    thumb: body.thumb === "up" ? ("UP" as const) : ("DOWN" as const),
    reason: body.thumb === "down" ? (body.reason ?? null) : null,
  };
  await prisma.messageRating.upsert({
    where: key,
    create: {
      ...data,
      messageId: message.id,
      userId: user.id,
      conversationId: message.conversationId,
      modelId: message.modelId,
      upstreamModel: log?.upstreamModel ?? null,
      providerId: log?.providerId ?? null,
    },
    update: data,
  });
  return c.json({ ok: true, thumb: body.thumb });
});
