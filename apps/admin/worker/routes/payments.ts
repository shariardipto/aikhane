import { Hono } from "hono";
import { z } from "zod";
import { ApiError, audit, passStartFor, type AppEnv } from "@repo/server";
import type { PaymentStatus } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { lookupNames, PAYMENT_INCLUDE, paginate, toAdminPayment } from "../serialize.ts";
import { parseBody } from "../validate.ts";
import { reviewerEmails } from "./users.ts";

const PAGE = 50;
const DAY = 86_400_000;
const STATUSES: PaymentStatus[] = ["PENDING", "APPROVED", "REJECTED", "REFUNDED"];
const Reject = z.object({ note: z.string().trim().max(300).nullable().optional() });
const Refund = z.object({
  amountBdt: z.number().int().min(1),
  note: z.string().trim().max(300).nullable().optional(),
  /** End the pass this payment bought, now. */
  endPass: z.boolean().default(true),
});

export const paymentRoutes = new Hono<AppEnv>();

/** GET /payments?status=PENDING&cursor= */
paymentRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const status = (c.req.query("status") ?? "PENDING") as PaymentStatus;
  if (!STATUSES.includes(status)) throw new ApiError(400, "bad_request", "Unknown status.");
  const cursor = c.req.query("cursor");
  const rows = await prisma.payment.findMany({
    where: { status },
    include: PAYMENT_INCLUDE,
    orderBy: [{ createdAt: status === "PENDING" ? "asc" : "desc" }, { id: "desc" }], // oldest pending first
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = paginate(rows, PAGE);
  const reviewers = await reviewerEmails(
    prisma,
    page.items.map((p) => p.reviewedBy),
  );
  const names = await lookupNames(prisma, page.items);
  const counts = await prisma.payment.groupBy({ by: ["status"], _count: { _all: true } });
  return c.json({
    items: page.items.map((p) => toAdminPayment(p, reviewers, names)),
    nextCursor: page.nextCursor,
    counts: Object.fromEntries(STATUSES.map((s) => [s, counts.find((x) => x.status === s)?._count._all ?? 0])),
  });
});

/**
 * Approving a plan payment gives the user its pass: right away for an upgrade or a first pass; a
 * downgrade (or the same plan again) bought during a pass starts when that pass ends (see passStartFor).
 */
paymentRoutes.post("/:id/approve", async (c) => {
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const id = c.req.param("id");
  const now = new Date();

  const startsAt = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id }, include: { plan: true } });
    if (!payment) throw new ApiError(404, "not_found", "Payment not found.");
    if (payment.status !== "PENDING") throw new ApiError(400, "bad_request", "This payment was already reviewed.");
    // Claim it atomically so two admins can't approve the same payment twice.
    const claimed = await tx.payment.updateMany({
      where: { id, status: "PENDING" },
      data: { status: "APPROVED", reviewedBy: admin.id, reviewedAt: now },
    });
    if (claimed.count === 0) throw new ApiError(409, "bad_request", "This payment was just reviewed by someone else.");
    if (payment.kind === "PLAN" && payment.plan) {
      const start = await passStartFor(tx, payment.userId, payment.plan, now);
      await tx.subscription.create({
        data: {
          userId: payment.userId,
          planId: payment.plan.id,
          startsAt: start,
          endsAt: new Date(start.getTime() + payment.plan.durationDays * DAY),
          paymentId: payment.id,
        },
      });
      return start;
    }
    return null;
  });
  const later = startsAt && startsAt > now ? startsAt.toISOString() : null;
  await audit(prisma, admin.id, "payment.approve", id, later ? { startsAt: later } : undefined);
  // startsAt: set when the pass waits for the current one to end (a downgrade or renewal).
  return c.json({ ok: true, startsAt: later });
});

paymentRoutes.post("/:id/reject", async (c) => {
  const { note } = await parseBody(c, Reject);
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const id = c.req.param("id");
  const result = await prisma.payment.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "REJECTED", reviewedBy: admin.id, reviewedAt: new Date(), note: note ?? null },
  });
  if (result.count === 0) throw new ApiError(400, "bad_request", "Only pending payments can be rejected.");
  await audit(prisma, admin.id, "payment.reject", id, { note: note ?? null });
  return c.json({ ok: true });
});

/**
 * Records money paid back for an approved payment (bKash/Nagad refunds are done outside the app).
 * The kept amount stays as revenue; the pass can end now so its remaining days aren't used.
 */
paymentRoutes.post("/:id/refund", async (c) => {
  const { amountBdt, note, endPass } = await parseBody(c, Refund);
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const id = c.req.param("id");
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id }, include: { subscription: true } });
    if (!payment) throw new ApiError(404, "not_found", "Payment not found.");
    if (payment.status !== "APPROVED") throw new ApiError(400, "bad_request", "Only approved payments can be refunded.");
    if (amountBdt > payment.amountBdt) throw new ApiError(400, "bad_request", "The refund can't be more than the payment.");
    await tx.payment.update({
      where: { id },
      data: { status: "REFUNDED", refundBdt: amountBdt, refundedAt: now, refundedBy: admin.id, note: note ?? payment.note },
    });
    const pass = payment.subscription;
    if (endPass && pass && pass.endsAt > now) {
      await tx.subscription.update({ where: { id: pass.id }, data: { status: "CANCELLED", endsAt: pass.startsAt > now ? pass.startsAt : now } });
    }
  });
  await audit(prisma, admin.id, "payment.refund", id, { amountBdt, endPass, note: note ?? null });
  return c.json({ ok: true });
});
