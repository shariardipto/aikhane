import { Hono } from "hono";
import { z } from "zod";
import { ApiError, audit, getSupportSettings, saveSupportSettings, type AppEnv } from "@repo/server";
import type { AdminSupportMessage, SupportStatus } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { paginate } from "../serialize.ts";
import { parseBody } from "../validate.ts";
import { reviewerEmails } from "./users.ts";

const PAGE = 30;
const STATUSES: SupportStatus[] = ["OPEN", "CLOSED"];

const SupportSettingsSchema = z.object({
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.")]),
  whatsapp: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{6,20}$/, "Enter the WhatsApp number with its country code, like +8801…"),
  ]),
  facebook: z.union([z.literal(""), z.string().trim().url("The Facebook link must start with https://")]),
  form: z.boolean(),
});

const MessageUpdate = z
  .object({
    status: z.enum(["OPEN", "CLOSED"]),
    note: z.string().trim().max(2000).nullable(),
  })
  .partial();

export const supportRoutes = new Hono<AppEnv>();

/** GET /support/settings: the channels shown on the app's Support page. */
supportRoutes.get("/settings", async (c) => c.json(await getSupportSettings(c.var.prisma)));

supportRoutes.put("/settings", async (c) => {
  const settings = await parseBody(c, SupportSettingsSchema);
  await saveSupportSettings(c.var.prisma, settings);
  await audit(c.var.prisma, adminUser(c).id, "settings.support", null, settings);
  return c.json({ ok: true });
});

/** GET /support/messages?status=OPEN&cursor= — oldest open first; closed newest first. */
supportRoutes.get("/messages", async (c) => {
  const prisma = c.var.prisma;
  const status = (c.req.query("status") ?? "OPEN") as SupportStatus;
  if (!STATUSES.includes(status)) throw new ApiError(400, "bad_request", "Unknown status.");
  const cursor = c.req.query("cursor");
  const rows = await prisma.supportMessage.findMany({
    where: { status },
    orderBy: [{ createdAt: status === "OPEN" ? "asc" : "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = paginate(rows, PAGE);
  const [handlers, accounts, counts] = await Promise.all([
    reviewerEmails(
      prisma,
      page.items.map((m) => m.handledBy),
    ),
    prisma.user.findMany({ where: { id: { in: page.items.flatMap((m) => (m.userId ? [m.userId] : [])) } }, select: { id: true, isAnonymous: true } }),
    prisma.supportMessage.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const items: AdminSupportMessage[] = page.items.map((m) => {
    const account = accounts.find((a) => a.id === m.userId);
    return {
      id: m.id,
      name: m.name,
      email: m.email,
      subject: m.subject,
      body: m.body,
      status: m.status,
      note: m.note,
      createdAt: m.createdAt.toISOString(),
      handledBy: m.handledBy ? (handlers.get(m.handledBy) ?? m.handledBy) : null,
      handledAt: m.handledAt?.toISOString() ?? null,
      // The sender's account, when it still exists and isn't a visitor's.
      userId: account && !account.isAnonymous ? account.id : null,
    };
  });
  return c.json({
    items,
    nextCursor: page.nextCursor,
    counts: Object.fromEntries(STATUSES.map((s) => [s, counts.find((x) => x.status === s)?._count._all ?? 0])),
  });
});

/** PATCH /support/messages/:id { status?, note? } — close, reopen, or keep a private note. */
supportRoutes.patch("/messages/:id", async (c) => {
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const id = c.req.param("id");
  const data = await parseBody(c, MessageUpdate);
  const found = await prisma.supportMessage.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw new ApiError(404, "not_found", "Message not found.");
  await prisma.supportMessage.update({
    where: { id },
    data: { ...data, ...(data.status ? { handledBy: admin.id, handledAt: new Date() } : {}) },
  });
  await audit(prisma, admin.id, "support.update", id, data);
  return c.json({ ok: true });
});
