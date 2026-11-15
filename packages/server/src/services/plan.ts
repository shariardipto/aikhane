import { planLimitsFromWeekly, type PlanLimits } from "@repo/core";
import type { PrismaClient } from "@repo/db";

/** Plan for people chatting without an account. */
export const GUEST_PLAN_ID = "guest";

async function planById(prisma: PrismaClient, id: string) {
  const plan = await prisma.plan.findUnique({ where: { id } });
  if (!plan) throw new Error(`The "${id}" plan is missing. Run the database seed.`);
  return plan;
}

/**
 * The user's best active pass, or the free plan.
 * Guests (anonymous users, or no session at all) always get the guest plan.
 */
export async function getActivePlan(prisma: PrismaClient, userId: string | null, now: Date, opts: { isGuest?: boolean } = {}) {
  if (!userId || opts.isGuest) return { plan: await planById(prisma, GUEST_PLAN_ID), subscription: null };

  const subscription = await prisma.subscription.findFirst({
    where: { userId, status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
    include: { plan: true },
    orderBy: { plan: { priority: "desc" } },
  });
  if (subscription) return { plan: subscription.plan, subscription };
  return { plan: await planById(prisma, "free"), subscription: null };
}

/**
 * When a pass the user bought starts. An upgrade (or a first pass) starts now. A cheaper plan, or the
 * same plan again, bought during a pass waits until the passes at that price or above have ended, so a
 * downgrade starts "next month" and the user keeps the days they paid for.
 */
export async function passStartFor(db: { subscription: PrismaClient["subscription"] }, userId: string, plan: { priceBdt: number }, now: Date): Promise<Date> {
  const passes = await db.subscription.findMany({
    where: { userId, status: "ACTIVE", endsAt: { gt: now } },
    select: { endsAt: true, plan: { select: { priceBdt: true } } },
  });
  const ahead = passes.filter((p) => p.plan.priceBdt >= plan.priceBdt);
  return ahead.reduce((latest, p) => (p.endsAt > latest ? p.endsAt : latest), now);
}

/** The next pass waiting to start (a downgrade or renewal bought during the current pass), if any. */
export async function upcomingPass(prisma: PrismaClient, userId: string, now: Date) {
  return prisma.subscription.findFirst({
    where: { userId, status: "ACTIVE", startsAt: { gt: now } },
    orderBy: { startsAt: "asc" },
    select: { startsAt: true, endsAt: true, plan: { select: { id: true, name: true } } },
  });
}

/** Hides the guest's IP: a salted SHA-256, shortened. Same IP → same hash, but it can't be reversed. */
export async function hashIp(ip: string, salt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The caller's IP. On Cloudflare, cf-connecting-ip is set by Cloudflare and can't be faked.
 * When moving to a VPS, only trust x-forwarded-for if your own proxy (Caddy/nginx) overwrites it.
 */
export function clientIp(headers: Headers): string {
  return headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
}

/** The plan's 5-hour and weekly limits in weighted tokens (5-hour = weekly ÷ 33.6, see fiveHourTokens). */
export function planLimits(plan: { weeklyTokens: number }): PlanLimits {
  return planLimitsFromWeekly(plan.weeklyTokens);
}

/** The cheapest plan that includes a model (for "Upgrade to Max" prompts); null if none does. */
export async function cheapestPlanWith(prisma: PrismaClient, modelId: string): Promise<{ id: string; name: string } | null> {
  const row = await prisma.planModel.findFirst({
    where: { modelId, plan: { isPublic: true, priceBdt: { gt: 0 } } },
    orderBy: { plan: { priceBdt: "asc" } },
    select: { plan: { select: { id: true, name: true } } },
  });
  return row?.plan ?? null;
}
