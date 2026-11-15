import type { PrismaClient } from "@repo/db";

/** Guest accounts idle this long are deleted (with their chats and usage). */
export const GUEST_RETENTION_DAYS = 30;

/**
 * Deletes guest (anonymous) accounts older than the retention period that no longer
 * have a live session. Runs daily from the API Worker's cron trigger.
 */
export async function cleanupGuests(prisma: PrismaClient, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - GUEST_RETENTION_DAYS * 86_400_000);
  const result = await prisma.user.deleteMany({
    where: {
      isAnonymous: true,
      createdAt: { lt: cutoff },
      sessions: { none: { expiresAt: { gt: now } } },
    },
  });
  return result.count;
}
