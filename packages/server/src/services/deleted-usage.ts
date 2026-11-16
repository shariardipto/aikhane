/**
 * Deleting an account doesn't reset its usage limits. When an account with a verified phone number is deleted, how
 * much of its 5-hour and weekly windows it had used is kept under a keyed hash of the number (never the number
 * itself) for up to 7 days, the longest window. A new account that verifies the same number continues from that
 * usage, and the saved row is removed. Nothing else from the old account is kept or restored: the person can sign up
 * again straight away, they just don't get fresh limits by deleting.
 */
import { WINDOW_MS } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { hashIp } from "./plan.ts";

/** The longest window (weekly): after this, nothing carried over would still count. */
export const DELETED_USAGE_KEEP_MS = 7 * 86_400_000;

type Kind = "FIVE_HOUR" | "WEEKLY";
interface SavedWindow {
  kind: Kind;
  startedAt: string;
  tokensUsed: number;
}

/** The subset of the database these functions use (so tests can pass a stand-in). */
type Db = Pick<PrismaClient, "usageWindow" | "deletedUsage">;

/** Keyed with the server secret, so the stored value can't be turned back into the number by trying them all. */
const phoneHash = (phone: string, secret: string) => hashIp(`phone:${phone}`, secret);

/** Called just before an account is deleted. Accounts without a verified phone have no free limits to protect. */
export async function rememberUsage(
  prisma: Db,
  user: { id: string; phoneNumber?: string | null; phoneNumberVerified?: boolean | null },
  secret: string,
  now = new Date(),
): Promise<boolean> {
  if (!user.phoneNumber || !user.phoneNumberVerified) return false;
  const rows = await prisma.usageWindow.findMany({ where: { userId: user.id, tokensUsed: { gt: 0 } } });
  if (!rows.length) return false;
  const windows: SavedWindow[] = rows.map((r) => ({ kind: r.kind, startedAt: r.startedAt.toISOString(), tokensUsed: r.tokensUsed }));
  const hash = await phoneHash(user.phoneNumber, secret);
  const expiresAt = new Date(now.getTime() + DELETED_USAGE_KEEP_MS);
  await prisma.deletedUsage.upsert({
    where: { phoneHash: hash },
    create: { phoneHash: hash, windows: windows as never, expiresAt },
    update: { windows: windows as never, expiresAt },
  });
  return true;
}

/**
 * Called when an account verifies a phone number: if a deleted account with that number left usage behind, this
 * account continues from it. Only saved windows still running count, and a window keeps whichever running one has
 * used more (an ended window is as good as empty). The saved row is removed either way.
 */
export async function carryOverUsage(prisma: Db, userId: string, phoneNumber: string, secret: string, now = new Date()): Promise<boolean> {
  const hash = await phoneHash(phoneNumber, secret);
  const saved = await prisma.deletedUsage.findUnique({ where: { phoneHash: hash } });
  if (!saved) return false;
  await prisma.deletedUsage.delete({ where: { phoneHash: hash } }).catch(() => {});
  if (saved.expiresAt <= now) return false;
  const running = (kind: Kind, startedAt: Date) => now.getTime() < startedAt.getTime() + WINDOW_MS[kind];
  for (const w of saved.windows as unknown as SavedWindow[]) {
    const startedAt = new Date(w.startedAt);
    if (!running(w.kind, startedAt)) continue; // it has reset since: nothing left to carry
    const existing = await prisma.usageWindow.findUnique({ where: { userId_kind: { userId, kind: w.kind } } });
    if (existing && running(w.kind, existing.startedAt) && existing.tokensUsed >= w.tokensUsed) continue;
    const data = { startedAt, tokensUsed: w.tokensUsed };
    await prisma.usageWindow.upsert({ where: { userId_kind: { userId, kind: w.kind } }, create: { userId, kind: w.kind, ...data }, update: data });
  }
  return true;
}

/** Daily: rows past their 7 days. */
export async function cleanupDeletedUsage(prisma: Db, now = new Date()): Promise<number> {
  return (await prisma.deletedUsage.deleteMany({ where: { expiresAt: { lt: now } } })).count;
}
