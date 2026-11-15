import { fiveHourTokens } from "@repo/core";
import { Hono } from "hono";
import { ApiError, getPaymentSettings, needUser, type AppEnv } from "@repo/server";
import { publicMethods, SubmitPaymentSchema, type BillingOptions, type MyPayment } from "@repo/shared";

/** Most pending payments one user can have waiting at once (stops spam). */
const MAX_PENDING = 3;

export const billingRoutes = new Hono<AppEnv>();

/** GET /api/billing/options: plans you can buy and how to pay (only enabled methods, no secrets). */
billingRoutes.get("/options", async (c) => {
  const prisma = c.var.prisma;
  const [{ settings }, plans, free] = await Promise.all([
    getPaymentSettings(prisma),
    prisma.plan.findMany({
      where: { isPublic: true, priceBdt: { gt: 0 } },
      orderBy: { sortOrder: "asc" },
      include: { models: { include: { model: { select: { displayName: true, enabled: true, sortOrder: true, menu: true, tier: true } } } } },
    }),
    prisma.plan.findUnique({ where: { id: "free" }, select: { weeklyTokens: true } }),
  ]);
  const vsFree = (weekly: number) => {
    if (!free || free.weeklyTokens <= 0) return null;
    const x = weekly / free.weeklyTokens;
    return x >= 10 ? Math.round(x) : Math.round(x * 10) / 10;
  };
  const body: BillingOptions = {
    plans: plans.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      priceBdt: p.priceBdt,
      durationDays: p.durationDays,
      weeklyTokens: p.weeklyTokens,
      fiveHourTokens: fiveHourTokens(p.weeklyTokens),
      usageVsFree: vsFree(p.weeklyTokens),
      coding: p.models.some((m) => m.modelId === "code" && m.model.enabled),
      attachments: p.attachments,
      models: p.models
        .filter((m) => m.model.enabled)
        .sort((a, b) => a.model.sortOrder - b.model.sortOrder)
        .map(({ model }) => ({ name: model.displayName, menu: model.menu, tier: model.tier })),
    })),
    methods: publicMethods(settings),
    notice: settings.general.notice,
    supportContact: settings.general.supportContact,
    requireSenderNumber: settings.general.requireSenderNumber,
  };
  return c.json(body);
});

/** POST /api/billing/payments  { planId, method, transactionId, senderNumber? } → waits for admin review. */
billingRoutes.post("/payments", async (c) => {
  const user = needUser(c);
  // A plan bought on a guest account would vanish with it (guests are deleted after 30 idle days).
  if (user.isAnonymous) throw new ApiError(403, "forbidden", "Sign up free before buying a plan.", { signupRequired: true });
  const parsed = SubmitPaymentSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "bad_request", parsed.error.issues[0]?.message ?? "Invalid payment details.");
  const data = parsed.data;
  const prisma = c.var.prisma;

  const { settings } = await getPaymentSettings(prisma);
  const method = publicMethods(settings).find((m) => m.method === data.method);
  if (!method) throw new ApiError(400, "bad_request", "That payment method isn't available right now.");
  const isMobile = method.method === "BKASH" || method.method === "NAGAD" || method.method === "ROCKET";
  if (isMobile && settings.general.requireSenderNumber && !data.senderNumber) {
    throw new ApiError(400, "bad_request", "Enter the number you paid from.");
  }

  const plan = await prisma.plan.findUnique({ where: { id: data.planId } });
  if (!plan || !plan.isPublic || plan.priceBdt <= 0) throw new ApiError(400, "bad_request", "That plan can't be bought.");

  const [pending, duplicate] = await Promise.all([
    prisma.payment.count({ where: { userId: user.id, status: "PENDING" } }),
    prisma.payment.findUnique({ where: { method_transactionId: { method: data.method, transactionId: data.transactionId } } }),
  ]);
  if (duplicate) throw new ApiError(400, "bad_request", "This transaction ID has already been submitted.");
  if (pending >= MAX_PENDING) throw new ApiError(429, "rate_limited", "You already have payments waiting for review. Please wait for them first.");

  const payment = await prisma.payment
    .create({
      data: {
        userId: user.id,
        kind: "PLAN",
        planId: plan.id,
        method: data.method,
        amountBdt: plan.priceBdt, // the price comes from the server, never from the app
        transactionId: data.transactionId,
        senderNumber: data.senderNumber || null,
      },
    })
    .catch((err: unknown) => {
      // Two submissions of the same transaction at once: the unique index catches the second.
      if ((err as { code?: string }).code === "P2002") throw new ApiError(400, "bad_request", "This transaction ID has already been submitted.");
      throw err;
    });
  return c.json({ id: payment.id, status: payment.status }, 201);
});

/** GET /api/billing/payments: this user's payments, newest first. */
billingRoutes.get("/payments", async (c) => {
  const user = needUser(c);
  const rows = await c.var.prisma.payment.findMany({
    where: { userId: user.id },
    include: { plan: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const body: MyPayment[] = rows.map((p) => ({
    id: p.id,
    createdAt: p.createdAt.toISOString(),
    planName: p.plan?.name ?? null,
    method: p.method,
    amountBdt: p.amountBdt,
    transactionId: p.transactionId,
    status: p.status,
    note: p.status === "REJECTED" ? p.note : null,
  }));
  return c.json({ payments: body });
});
