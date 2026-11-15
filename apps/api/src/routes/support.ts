import { Hono } from "hono";
import { SupportMessageSchema, type SupportChannels } from "@repo/shared";
import { ApiError, getSupportSettings, needUser, type AppEnv } from "@repo/server";

export const supportRoutes = new Hono<AppEnv>();

/** Contact-form messages per person per day, so the inbox can't be flooded. */
const MESSAGES_PER_DAY = 5;

/** GET /api/support: how to reach AiKhane (only the channels the admin filled in). */
supportRoutes.get("/", async (c) => {
  const s = await getSupportSettings(c.var.prisma);
  const body: SupportChannels = { email: s.email || null, whatsapp: s.whatsapp || null, facebook: s.facebook || null, form: s.form };
  return c.json(body);
});

/** POST /api/support/messages { name, email, subject, body }: the contact form (signed in, guests too). */
supportRoutes.post("/messages", async (c) => {
  const user = needUser(c);
  const prisma = c.var.prisma;
  const s = await getSupportSettings(prisma);
  if (!s.form) throw new ApiError(400, "bad_request", "The contact form is switched off.");
  const parsed = SupportMessageSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "bad_request", parsed.error.issues[0]?.message ?? "Fill in every field.");
  const today = await prisma.supportMessage.count({ where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
  if (today >= MESSAGES_PER_DAY) throw new ApiError(429, "rate_limited", "You've sent several messages today. We'll reply to those first.");
  const m = await prisma.supportMessage.create({ data: { userId: user.id, ...parsed.data } });
  return c.json({ ok: true, id: m.id });
});
