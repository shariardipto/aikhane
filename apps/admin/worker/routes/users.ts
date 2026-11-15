import { Hono, type Context } from "hono";
import { z } from "zod";
import type { PrismaClient } from "@repo/db";
import {
  ApiError,
  audit,
  createUserWithPassword,
  deleteUserAccount,
  generatePassword,
  getActivePlan,
  listDevices,
  loadWindows,
  usageInfo,
  normalizeBdPhone,
  setUserPassword,
  signOutDevice,
  type AppEnv,
} from "@repo/server";
import { PAYMENT_METHODS, type AdminPasswordResult, type AdminUserDetail, type AdminUserRow, type PaymentMethod } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { lookupNames, PAYMENT_INCLUDE, paginate, toAdminLog, toAdminPayment } from "../serialize.ts";
import { parseBody } from "../validate.ts";

const PAGE = 30;
const DAY = 86_400_000;

const Grant = z.object({
  planId: z.string().min(1),
  days: z.number().int().min(1).max(366),
  /** Optional: record the payment this pass is for (manual bKash/Nagad/bank). */
  payment: z
    .object({
      method: z.enum(PAYMENT_METHODS as [PaymentMethod, ...PaymentMethod[]]),
      amountBdt: z.number().int().min(0),
      transactionId: z.string().trim().min(3).max(100),
      senderNumber: z.string().trim().max(30).nullable().optional(),
    })
    .nullable()
    .optional(),
});
const Ban = z.object({
  reason: z.string().trim().max(300).nullable().optional(),
  /** Days until the ban lifts itself; none: until an admin lifts it. */
  days: z.number().int().min(1).max(3650).nullable().optional(),
});
const Password = z.string().min(8, "The password needs at least 8 characters.").max(128);
const Email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(200);
const Phone = z.string().trim().max(20);
const CreateUser = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(80),
  email: Email,
  /** None: the server makes one up and returns it once. */
  password: Password.nullable().optional(),
  phoneNumber: Phone.nullable().optional(),
  phoneVerified: z.boolean().optional(),
  plan: z
    .object({ planId: z.string().min(1), days: z.number().int().min(1).max(366) })
    .nullable()
    .optional(),
});
const EditUser = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(80).optional(),
  email: Email.optional(),
  emailVerified: z.boolean().optional(),
  phoneNumber: Phone.nullable().optional(),
  phoneVerified: z.boolean().optional(),
});
const NewPassword = z.object({ password: Password.nullable().optional(), signOut: z.boolean().optional() });
const Delete = z.object({ confirmEmail: z.string().trim().toLowerCase().default("") });
const Role = z.object({ role: z.enum(["admin", "user"]) });

type UserRow = {
  id: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  phoneNumberVerified: boolean | null;
  role: string | null;
  banned: boolean | null;
  deactivatedAt: Date | null;
  isAnonymous: boolean | null;
  createdAt: Date;
};

/** Each user's best active pass, in one query. */
async function plansFor(prisma: PrismaClient, userIds: string[], now: Date) {
  const subs = await prisma.subscription.findMany({
    where: { userId: { in: userIds }, status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
    include: { plan: { select: { id: true, name: true, priority: true } } },
  });
  const best = new Map<string, { id: string; name: string; priority: number }>();
  for (const s of subs) {
    const current = best.get(s.userId);
    if (!current || s.plan.priority > current.priority) best.set(s.userId, s.plan);
  }
  return best;
}

function toRow(u: UserRow, plan: { id: string; name: string } | undefined): AdminUserRow {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phoneNumber: u.phoneNumber,
    phoneNumberVerified: Boolean(u.phoneNumberVerified),
    role: u.role,
    banned: Boolean(u.banned),
    deactivated: Boolean(u.deactivatedAt),
    isGuest: Boolean(u.isAnonymous),
    createdAt: u.createdAt.toISOString(),
    plan: u.isAnonymous ? { id: "guest", name: "Guest" } : plan ? { id: plan.id, name: plan.name } : { id: "free", name: "Free" },
  };
}

export const userRoutes = new Hono<AppEnv>();

/** GET /users?q=&cursor=&guests=1 : search by email, name or phone. Guests are listed only with guests=1. */
userRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const q = c.req.query("q")?.trim();
  const cursor = c.req.query("cursor");
  const guests = c.req.query("guests") === "1";
  const status = c.req.query("status");
  const rows = await prisma.user.findMany({
    where: {
      isAnonymous: guests ? true : { not: true },
      ...(status === "banned" ? { banned: true } : {}),
      ...(status === "deactivated" ? { deactivatedAt: { not: null } } : {}),
      ...(status === "admins" ? { role: "admin" } : {}),
      ...(status === "active" ? { banned: { not: true }, deactivatedAt: null } : {}),
      ...(q
        ? {
            OR: [{ email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }, { phoneNumber: { contains: q } }],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = paginate(rows, PAGE);
  const plans = await plansFor(
    prisma,
    page.items.map((u) => u.id),
    new Date(),
  );
  return c.json({ items: page.items.map((u) => toRow(u, plans.get(u.id))), nextCursor: page.nextCursor });
});

userRoutes.get("/:id", async (c) => {
  const prisma = c.var.prisma;
  const now = new Date();
  const user = await prisma.user.findUnique({ where: { id: c.req.param("id") } });
  if (!user) throw new ApiError(404, "not_found", "User not found.");

  const { plan, subscription } = await getActivePlan(prisma, user.id, now, { isGuest: Boolean(user.isAnonymous) });
  const [windows, subscriptions, payments, requests, conversations, accounts, devices] = await Promise.all([
    loadWindows(prisma, user.id),
    prisma.subscription.findMany({ where: { userId: user.id }, include: { plan: { select: { name: true } } }, orderBy: { startsAt: "desc" } }),
    prisma.payment.findMany({ where: { userId: user.id }, include: PAYMENT_INCLUDE, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.requestLog.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.conversation.count({ where: { userId: user.id } }),
    prisma.account.findMany({ where: { userId: user.id }, select: { providerId: true } }),
    listDevices(prisma, user.id, null, { withIp: true }, now),
  ]);
  const reviewers = await reviewerEmails(
    prisma,
    payments.map((p) => p.reviewedBy),
  );
  const names = await lookupNames(prisma, [...requests, ...payments]);

  const detail: AdminUserDetail = {
    user: {
      ...toRow(user, { id: plan.id, name: plan.name }),
      banReason: user.banReason,
      banExpires: user.banExpires?.toISOString() ?? null,
      deactivatedAt: user.deactivatedAt?.toISOString() ?? null,
      emailVerified: user.emailVerified,
    },
    account: {
      hasPassword: accounts.some((a) => a.providerId === "credential"),
      providers: accounts.map((a) => a.providerId).filter((id) => id !== "credential"),
      sessions: devices.length,
      lastActiveAt:
        devices
          .map((d) => d.lastActiveAt)
          .sort()
          .at(-1) ?? null,
      devices,
    },
    plan: { id: plan.id, name: plan.name, endsAt: subscription?.endsAt.toISOString() ?? null },
    // The admin always sees token numbers, whatever the plan shows its users.
    usage: usageInfo({ weeklyTokens: plan.weeklyTokens, usageDisplay: "BOTH" }, windows, now),
    subscriptions: subscriptions.map((s) => ({
      id: s.id,
      planId: s.planId,
      planName: s.plan.name,
      status: s.status === "ACTIVE" && s.endsAt <= now ? "EXPIRED" : s.status,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      paymentId: s.paymentId,
    })),
    payments: payments.map((p) => toAdminPayment(p, reviewers, names)),
    recentRequests: requests.map((r) => toAdminLog(r, names)),
    conversations,
  };
  return c.json(detail);
});

/**
 * Gives a user a plan, optionally recording the manual payment it's for. It replaces their current
 * plan from now on: active passes end now (the user's plan is the highest one with an active pass, so a
 * lower plan given on top of a higher pass would otherwise change nothing). "free" only ends the passes.
 * Returns the passes it ended.
 */
async function grantPass(
  prisma: PrismaClient,
  adminId: string,
  userId: string,
  plan: { id: string },
  days: number,
  payment: z.infer<typeof Grant>["payment"],
): Promise<Array<{ id: string; planId: string }>> {
  const now = new Date();
  if (payment && plan.id !== "free") {
    const duplicate = await prisma.payment.findUnique({
      where: { method_transactionId: { method: payment.method, transactionId: payment.transactionId } },
    });
    if (duplicate) throw new ApiError(400, "bad_request", "That transaction ID has already been used.");
  }
  return prisma.$transaction(async (tx) => {
    const current = await tx.subscription.findMany({
      where: { userId, status: "ACTIVE", endsAt: { gt: now } },
      select: { id: true, planId: true, startsAt: true },
    });
    for (const s of current) {
      await tx.subscription.update({ where: { id: s.id }, data: { status: "CANCELLED", endsAt: s.startsAt > now ? s.startsAt : now } });
    }
    if (plan.id === "free") return current.map(({ id, planId }) => ({ id, planId }));
    const paid = payment
      ? await tx.payment.create({
          data: {
            userId,
            planId: plan.id,
            method: payment.method,
            amountBdt: payment.amountBdt,
            transactionId: payment.transactionId,
            senderNumber: payment.senderNumber ?? null,
            status: "APPROVED",
            reviewedBy: adminId,
            reviewedAt: now,
            note: "Recorded by admin",
          },
        })
      : null;
    await tx.subscription.create({
      data: { userId, planId: plan.id, startsAt: now, endsAt: new Date(now.getTime() + days * DAY), paymentId: paid?.id },
    });
    return current.map(({ id, planId }) => ({ id, planId }));
  });
}

/**
 * The user an action is for, after the checks every action shares: it exists, it isn't you (when
 * `self` says why not), and it isn't an admin account (when `admins` is false: remove admin access first).
 */
async function loadTarget(c: Context<AppEnv>, opts: { self?: string; admins?: boolean; guests?: string } = {}) {
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const id = c.req.param("id") ?? "";
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, email: true, role: true, isAnonymous: true, phoneNumber: true, phoneNumberVerified: true },
  });
  if (!user) throw new ApiError(404, "not_found", "User not found.");
  if (opts.self && id === admin.id) throw new ApiError(400, "bad_request", opts.self);
  if (opts.admins === false && user.role === "admin") {
    throw new ApiError(403, "forbidden", "This is an admin account. Turn off its admin access first.");
  }
  if (opts.guests && user.isAnonymous) throw new ApiError(400, "bad_request", opts.guests);
  return { prisma, admin, user };
}

/** A phone number from the form: "+8801…" or null to clear; 400 when it isn't a BD mobile number. */
function phoneFrom(input: string | null | undefined): string | null | undefined {
  if (input === undefined) return undefined;
  if (input === null || input.trim() === "") return null;
  const phone = normalizeBdPhone(input);
  if (!phone) throw new ApiError(400, "bad_request", "Enter a Bangladeshi mobile number, like 01712345678.");
  return phone;
}

/** 409 when another account already has this email or phone number. */
async function assertFree(prisma: PrismaClient, userId: string | null, email?: string, phone?: string | null) {
  const [byEmail, byPhone] = await Promise.all([
    email ? prisma.user.findUnique({ where: { email }, select: { id: true } }) : null,
    phone ? prisma.user.findUnique({ where: { phoneNumber: phone }, select: { id: true } }) : null,
  ]);
  if (byEmail && byEmail.id !== userId) throw new ApiError(409, "conflict", "Another account already uses this email.");
  if (byPhone && byPhone.id !== userId) throw new ApiError(409, "conflict", "Another account already uses this phone number.");
}

/** POST /users  { name, email, password?, phoneNumber?, phoneVerified?, plan? }: a new account, made by an admin. */
userRoutes.post("/", async (c) => {
  const data = await parseBody(c, CreateUser);
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const phone = phoneFrom(data.phoneNumber) ?? null;
  await assertFree(prisma, null, data.email, phone);
  const plan = data.plan ? await prisma.plan.findUnique({ where: { id: data.plan.planId } }) : null;
  if (data.plan && !plan) throw new ApiError(400, "bad_request", "Unknown plan.");

  const password = data.password || generatePassword();
  const id = await createUserWithPassword(prisma, {
    name: data.name,
    email: data.email,
    password,
    phoneNumber: phone,
    phoneVerified: data.phoneVerified ?? true,
  });
  if (plan && data.plan && plan.id !== "free") await grantPass(prisma, admin.id, id, plan, data.plan.days, null);
  await audit(prisma, admin.id, "user.create", id, { email: data.email, phone, plan: data.plan ?? null });
  const body: AdminPasswordResult = { id, password: data.password ? null : password };
  return c.json(body, 201);
});

/** PATCH /users/:id  { name?, email?, emailVerified?, phoneNumber?, phoneVerified? } */
userRoutes.patch("/:id", async (c) => {
  const data = await parseBody(c, EditUser);
  const { prisma, admin, user } = await loadTarget(c, { admins: false, guests: "Guest accounts have no profile to edit." });
  const phone = phoneFrom(data.phoneNumber);
  await assertFree(prisma, user.id, data.email, phone);
  const nextPhone = phone === undefined ? user.phoneNumber : phone;
  const changes = {
    ...(data.name !== undefined ? { name: data.name } : {}),
    ...(data.email !== undefined ? { email: data.email } : {}),
    ...(data.emailVerified !== undefined ? { emailVerified: data.emailVerified } : {}),
    ...(phone !== undefined ? { phoneNumber: phone } : {}),
    // A new number is unverified unless the admin says otherwise; no number, nothing to verify.
    ...(nextPhone === null
      ? { phoneNumberVerified: false }
      : data.phoneVerified !== undefined
        ? { phoneNumberVerified: data.phoneVerified }
        : phone !== undefined && phone !== user.phoneNumber
          ? { phoneNumberVerified: false }
          : {}),
  };
  await prisma.user.update({ where: { id: user.id }, data: changes });
  await audit(prisma, admin.id, "user.edit", user.id, changes);
  return c.json({ ok: true });
});

/** POST /users/:id/password  { password?, signOut? }: sets a new password (made up when not given). */
userRoutes.post("/:id/password", async (c) => {
  const data = await parseBody(c, NewPassword);
  const { prisma, admin, user } = await loadTarget(c, { admins: false, guests: "Guest accounts don't have a password." });
  const password = data.password || generatePassword();
  await setUserPassword(prisma, user.id, password);
  const signOut = data.signOut ?? true;
  if (signOut) await prisma.session.deleteMany({ where: { userId: user.id } });
  await audit(prisma, admin.id, "user.password", user.id, { signedOut: signOut, generated: !data.password });
  const body: AdminPasswordResult = { id: user.id, password: data.password ? null : password };
  return c.json(body);
});

userRoutes.post("/:id/grant", async (c) => {
  const data = await parseBody(c, Grant);
  const { prisma, admin, user } = await loadTarget(c);
  const plan = await prisma.plan.findUnique({ where: { id: data.planId } });
  if (!plan || plan.id === "guest") throw new ApiError(400, "bad_request", "Unknown plan.");
  if (plan.id === "free" && data.payment) throw new ApiError(400, "bad_request", "The Free plan has no payment to record.");
  const ended = await grantPass(prisma, admin.id, user.id, plan, data.days, data.payment);
  await audit(prisma, admin.id, "user.grant", user.id, {
    planId: plan.id,
    days: plan.id === "free" ? null : data.days,
    payment: data.payment ?? null,
    ended: ended.map((s) => s.planId),
  });
  return c.json({ ok: true, ended: ended.length });
});

/** POST /users/:id/ban  { reason?, days? }: for breaking the usage policy. No days: until lifted. */
userRoutes.post("/:id/ban", async (c) => {
  const { reason, days } = await parseBody(c, Ban);
  const { prisma, admin, user } = await loadTarget(c, { self: "You can't ban yourself.", admins: false });
  const banExpires = days ? new Date(Date.now() + days * DAY) : null;
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { banned: true, banReason: reason ?? null, banExpires } }),
    prisma.session.deleteMany({ where: { userId: user.id } }), // signs them out everywhere
  ]);
  await audit(prisma, admin.id, "user.ban", user.id, { reason: reason ?? null, days: days ?? null });
  return c.json({ ok: true });
});

userRoutes.post("/:id/unban", async (c) => {
  const { prisma, admin, user } = await loadTarget(c);
  await prisma.user.update({ where: { id: user.id }, data: { banned: false, banReason: null, banExpires: null } });
  await audit(prisma, admin.id, "user.unban", user.id);
  return c.json({ ok: true });
});

/** POST /users/:id/deactivate: switched off (not a ban): signed out and can't sign in until reactivated. */
userRoutes.post("/:id/deactivate", async (c) => {
  const { prisma, admin, user } = await loadTarget(c, { self: "You can't deactivate yourself.", admins: false });
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { deactivatedAt: new Date() } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
  ]);
  await audit(prisma, admin.id, "user.deactivate", user.id);
  return c.json({ ok: true });
});

userRoutes.post("/:id/activate", async (c) => {
  const { prisma, admin, user } = await loadTarget(c);
  await prisma.user.update({ where: { id: user.id }, data: { deactivatedAt: null } });
  await audit(prisma, admin.id, "user.activate", user.id);
  return c.json({ ok: true });
});

/** POST /users/:id/sign-out: ends every session (all devices, apps and bearer tokens). */
userRoutes.post("/:id/sign-out", async (c) => {
  const { prisma, admin, user } = await loadTarget(c, { self: "Sign yourself out from the menu instead." });
  const { count } = await prisma.session.deleteMany({ where: { userId: user.id } });
  await audit(prisma, admin.id, "user.sign_out", user.id, { sessions: count });
  return c.json({ ok: true, sessions: count });
});

/** POST /users/:id/devices/:sessionId/sign-out: signs one device out; it's told why when it comes back. */
userRoutes.post("/:id/devices/:sessionId/sign-out", async (c) => {
  const { prisma, admin, user } = await loadTarget(c, { self: "Sign yourself out from the menu instead." });
  if (!(await signOutDevice(prisma, user.id, c.req.param("sessionId")))) throw new ApiError(404, "not_found", "That device isn't signed in.");
  await audit(prisma, admin.id, "user.sign_out_device", user.id);
  return c.json({ ok: true });
});

userRoutes.post("/:id/reset-usage", async (c) => {
  const { prisma, admin, user } = await loadTarget(c);
  await prisma.usageWindow.deleteMany({ where: { userId: user.id } });
  await audit(prisma, admin.id, "user.reset_usage", user.id);
  return c.json({ ok: true });
});

userRoutes.post("/:id/role", async (c) => {
  const { role } = await parseBody(c, Role);
  const { prisma, admin, user } = await loadTarget(c, { guests: "Guest accounts can't be admins." });
  if (user.id === admin.id && role !== "admin") throw new ApiError(400, "bad_request", "You can't remove your own admin role.");
  await prisma.user.update({ where: { id: user.id }, data: { role } });
  await audit(prisma, admin.id, "user.role", user.id, { role });
  return c.json({ ok: true });
});

/**
 * DELETE /users/:id  { confirmEmail }: deletes the account, its chats and files. Passes, payments and
 * request logs stay in reports by id. The admin types the email to confirm (not needed for guests).
 */
userRoutes.delete("/:id", async (c) => {
  const { confirmEmail } = await parseBody(c, Delete);
  const { prisma, admin, user } = await loadTarget(c, { self: "You can't delete your own account here.", admins: false });
  if (!user.isAnonymous && confirmEmail !== user.email.toLowerCase()) {
    throw new ApiError(400, "bad_request", "Type the user's email exactly to confirm.");
  }
  const { files } = await deleteUserAccount(prisma, user.id, c.env.FILES);
  await audit(prisma, admin.id, "user.delete", user.id, { email: user.email, files });
  return c.json({ ok: true });
});

export const subscriptionRoutes = new Hono<AppEnv>();

subscriptionRoutes.post("/:id/cancel", async (c) => {
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const result = await prisma.subscription.updateMany({ where: { id, status: "ACTIVE" }, data: { status: "CANCELLED" } });
  if (result.count === 0) throw new ApiError(404, "not_found", "No active pass with that id.");
  await audit(prisma, adminUser(c).id, "subscription.cancel", id);
  return c.json({ ok: true });
});

export async function reviewerEmails(prisma: PrismaClient, ids: Array<string | null>) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map<string, string>();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, email: true } });
  return new Map(users.map((u) => [u.id, u.email]));
}
