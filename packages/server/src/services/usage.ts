import { checkAllowance, percentUsed, planLimitsFromWeekly, windowStatuses, type PlanLimits, type StoredWindow, type WindowStatus } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import type { UsageDisplay, UsageWindowInfo } from "@repo/shared";

/**
 * What a user sees about their 5-hour and weekly windows (Admin → Plans → "Users see"): percentages,
 * plus token numbers when the plan shows them; nothing at all for "None" (the limits still apply, and
 * a limit notice still says when it resets).
 */
export function usageInfo(plan: { weeklyTokens: number; usageDisplay: UsageDisplay }, stored: readonly StoredWindow[], now: Date): UsageWindowInfo[] {
  if (plan.usageDisplay === "NONE") return [];
  const showTokens = plan.usageDisplay === "TOKENS" || plan.usageDisplay === "BOTH";
  return windowStatuses(planLimitsFromWeekly(plan.weeklyTokens), stored, now).map((w) => ({
    kind: w.kind,
    percentUsed: percentUsed(w),
    ...(showTokens ? { used: w.used, limit: w.limit } : {}),
    resetsAt: w.resetsAt?.toISOString() ?? null,
  }));
}

export async function loadWindows(prisma: PrismaClient, userId: string): Promise<StoredWindow[]> {
  const rows = await prisma.usageWindow.findMany({ where: { userId } });
  return rows.map((r) => ({ kind: r.kind, startedAt: r.startedAt, tokensUsed: r.tokensUsed }));
}

/** The estimate taken from both windows for a message being answered; settleUsage swaps in the real amount. */
export interface UsageReservation {
  userId: string;
  tokens: number;
  windows: WindowStatus[];
}

export type ReserveResult = { allowed: true; reservation: UsageReservation } | { allowed: false; blockedBy: WindowStatus; windows: WindowStatus[] };

/**
 * Takes `estimate` weighted tokens from both windows for a message about to be answered, if both have
 * room left. It runs under a per-user lock, so messages sent at the same moment (other tabs, other
 * devices) are checked one after another: once one of them fills a window, the next is refused
 * instead of every one of them slipping past the limit.
 */
export async function reserveUsage(prisma: PrismaClient, userId: string, limits: PlanLimits, estimate: number, now: Date): Promise<ReserveResult> {
  const tokens = Math.max(0, Math.round(estimate));
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`usage:${userId}`}))`;
    const rows = await tx.usageWindow.findMany({ where: { userId } });
    const allowance = checkAllowance(
      limits,
      rows.map((r) => ({ kind: r.kind, startedAt: r.startedAt, tokensUsed: r.tokensUsed })),
      now,
    );
    if (!allowance.allowed) return { allowed: false as const, blockedBy: allowance.blockedBy, windows: allowance.windows };
    for (const w of allowance.windows) {
      await tx.usageWindow.upsert({
        where: { userId_kind: { userId, kind: w.kind } },
        create: { userId, kind: w.kind, startedAt: w.startedAt, tokensUsed: tokens },
        update: w.isNew ? { startedAt: w.startedAt, tokensUsed: tokens } : { tokensUsed: { increment: tokens } },
      });
    }
    return { allowed: true as const, reservation: { userId, tokens, windows: allowance.windows } };
  });
}

/**
 * Swaps the reserved estimate for what the reply really used (0 when no reply came, so nothing is
 * charged). Only the windows the estimate went into are changed: one that has since ended and
 * restarted is left alone.
 */
export async function settleUsage(prisma: PrismaClient, reservation: UsageReservation, actual: number) {
  const delta = Math.round(actual) - reservation.tokens;
  if (delta === 0) return;
  for (const w of reservation.windows) {
    await prisma.$executeRaw`
      UPDATE "usage_window"
      SET "tokensUsed" = GREATEST(0, "tokensUsed" + ${delta}), "updatedAt" = now()
      WHERE "userId" = ${reservation.userId} AND "kind" = ${w.kind}::"UsageWindowKind" AND "startedAt" = ${w.startedAt}`;
  }
}

const WINDOW_LABEL: Record<WindowStatus["kind"], string> = {
  FIVE_HOUR: "5-hour",
  WEEKLY: "weekly",
};

export function limitMessage(w: WindowStatus): string {
  const when = w.resetsAt ? ` It resets at ${w.resetsAt.toISOString()}.` : "";
  return `You've reached your ${WINDOW_LABEL[w.kind]} limit.${when}`;
}
