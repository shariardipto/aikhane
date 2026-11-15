/**
 * Devices: an account can be signed in on DEVICE_LIMIT devices at once. Each sign-in (a Better Auth session) records
 * where it came from (Cloudflare's approximate city and country) and, from the device's API requests, when it was last
 * active. Signing in on one more device signs out the one used least recently; that device is told why when it comes
 * back (by its own random id, sent as X-AK-Device and kept only as a keyed hash), and the new device is told which
 * device went. Guests, admins and an admin's "sign in as" sessions don't count.
 */
import { describeDevice } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { DEVICE_LIMIT, type SessionNotice, type SignedOutDevice, type UserDevice } from "@repo/shared";
import { hashIp } from "./plan.ts";

export const DEVICE_HEADER = "x-ak-device";
/** "Last active" is written at most this often (one small write per device per 10 minutes). */
const ACTIVE_EVERY_MS = 10 * 60_000;
/** How long a "you were signed out" notice waits for its device. */
const NOTICE_KEEP_MS = 30 * 86_400_000;

type Db = Pick<PrismaClient, "user" | "session" | "sessionEnd">;

/** Approximately where a request comes from: Cloudflare's own data for the connecting IP. */
export function requestPlace(request?: Request | null): { city: string | null; country: string | null } {
  const cf = (request as (Request & { cf?: { city?: unknown; country?: unknown } }) | null | undefined)?.cf;
  const city = typeof cf?.city === "string" && cf.city.trim() ? cf.city.trim() : null;
  const raw = typeof cf?.country === "string" ? cf.country : (request?.headers.get("cf-ipcountry") ?? null);
  // XX: unknown; T1: Tor.
  const country = raw && /^[A-Z]{2}$/.test(raw) && raw !== "XX" && raw !== "T1" ? raw : null;
  return { city, country };
}

/** The browser's own random id, if it sent a sensible one. */
export function deviceIdFrom(headers: Headers): string | null {
  const id = headers.get(DEVICE_HEADER);
  return id && /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : null;
}

export const deviceHashOf = (deviceId: string, secret: string) => hashIp(`device:${deviceId}`, secret);

interface SessionRow {
  id: string;
  userAgent: string | null;
  city: string | null;
  country: string | null;
  ipAddress?: string | null;
  createdAt: Date;
  lastActiveAt: Date | null;
  deviceHash?: string | null;
}

/** When the device was last used: its last API request, or its sign-in if it hasn't made one yet. */
const lastUsed = (s: Pick<SessionRow, "lastActiveAt" | "createdAt">) => Math.max(s.lastActiveAt?.getTime() ?? 0, s.createdAt.getTime());

const deviceOf = (s: SessionRow) => ({ ...describeDevice(s.userAgent), city: s.city, country: s.country });

/**
 * After a sign-in: if the account is now on more than DEVICE_LIMIT devices, sign out the ones used least recently
 * (never the new one). Returns how many were signed out.
 */
export async function enforceDeviceLimit(prisma: Db, session: { id: string; userId: string }, now = new Date()): Promise<number> {
  const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { isAnonymous: true, role: true } });
  if (!user || user.isAnonymous || user.role === "admin") return 0;
  const active: SessionRow[] = await prisma.session.findMany({
    where: { userId: session.userId, expiresAt: { gt: now }, impersonatedBy: null },
    select: { id: true, userAgent: true, city: true, country: true, createdAt: true, lastActiveAt: true, deviceHash: true },
  });
  if (active.length <= DEVICE_LIMIT) return 0;
  const mine = active.find((s) => s.id === session.id);
  const out = active
    .filter((s) => s.id !== session.id)
    .sort((a, b) => lastUsed(b) - lastUsed(a))
    .slice(DEVICE_LIMIT - 1);
  await prisma.session.deleteMany({ where: { id: { in: out.map((s) => s.id) } } });
  const by = mine ? JSON.stringify({ userAgent: mine.userAgent, city: mine.city, country: mine.country }) : null;
  for (const s of out) if (s.deviceHash) await rememberSignOut(prisma, s.deviceHash, "device_limit", by, now);
  const notice: SignedOutDevice[] = out.map((s) => ({ ...deviceOf(s), lastActiveAt: new Date(lastUsed(s)).toISOString() }));
  await prisma.session.update({ where: { id: session.id }, data: { notice: JSON.stringify(notice) } }).catch(() => {});
  return out.length;
}

async function rememberSignOut(prisma: Db, deviceHash: string, reason: SessionNotice["reason"], byDevice: string | null, now: Date) {
  const data = { reason, byDevice, endedAt: now, expiresAt: new Date(now.getTime() + NOTICE_KEEP_MS) };
  await prisma.sessionEnd.upsert({ where: { deviceHash }, create: { deviceHash, ...data }, update: data });
}

/**
 * On a signed-in API request: note that the device is active (at most every 10 minutes) and, the first time it sends
 * its id, remember the id's hash. A browser that signed in again without signing out leaves its old sign-in behind;
 * that one is the same device, so it goes.
 */
export async function touchSession(
  prisma: Db,
  session: { id: string; userId: string; lastActiveAt?: Date | string | null; deviceHash?: string | null },
  deviceId: string | null,
  secret: string,
  now = new Date(),
): Promise<void> {
  const last = session.lastActiveAt ? new Date(session.lastActiveAt).getTime() : 0;
  const newHash = !session.deviceHash && deviceId ? await deviceHashOf(deviceId, secret) : null;
  if (!newHash && now.getTime() - last < ACTIVE_EVERY_MS) return;
  await prisma.session.update({ where: { id: session.id }, data: { lastActiveAt: now, ...(newHash ? { deviceHash: newHash } : {}) } });
  if (newHash) {
    await prisma.session.deleteMany({ where: { userId: session.userId, deviceHash: newHash, id: { not: session.id } } });
    // A notice waiting for this browser is out of date now that it's signed in again.
    await prisma.sessionEnd.deleteMany({ where: { deviceHash: newHash } });
  }
}

/** The account's signed-in devices: this one first, then the most recently used. */
export async function listDevices(
  prisma: Db,
  userId: string,
  currentSessionId: string | null,
  opts: { withIp?: boolean } = {},
  now = new Date(),
): Promise<UserDevice[]> {
  const rows: SessionRow[] = await prisma.session.findMany({
    where: { userId, expiresAt: { gt: now }, impersonatedBy: null },
    select: { id: true, userAgent: true, city: true, country: true, ipAddress: true, createdAt: true, lastActiveAt: true },
  });
  return rows
    .map((s) => ({
      id: s.id,
      ...deviceOf(s),
      signedInAt: s.createdAt.toISOString(),
      lastActiveAt: new Date(lastUsed(s)).toISOString(),
      current: s.id === currentSessionId,
      ...(opts.withIp ? { ipAddress: s.ipAddress ?? null } : {}),
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
}

/** Signs one device out (Settings on another device, or an admin); it's told why when it comes back. */
export async function signOutDevice(prisma: Db, userId: string, sessionId: string, now = new Date()): Promise<boolean> {
  const s = await prisma.session.findFirst({ where: { id: sessionId, userId }, select: { id: true, deviceHash: true } });
  if (!s) return false;
  await prisma.session.delete({ where: { id: s.id } });
  if (s.deviceHash) await rememberSignOut(prisma, s.deviceHash, "remote", null, now);
  return true;
}

/** Why this device was signed out, told once. */
export async function takeSessionNotice(prisma: Db, deviceId: string, secret: string, now = new Date()): Promise<SessionNotice | null> {
  const deviceHash = await deviceHashOf(deviceId, secret);
  const row = await prisma.sessionEnd.findUnique({ where: { deviceHash } });
  if (!row) return null;
  await prisma.sessionEnd.delete({ where: { deviceHash } }).catch(() => {});
  if (row.expiresAt <= now) return null;
  let by: SessionNotice["by"] = null;
  if (row.byDevice) {
    try {
      const d = JSON.parse(row.byDevice) as { userAgent: string | null; city: string | null; country: string | null };
      by = { ...describeDevice(d.userAgent), city: d.city ?? null, country: d.country ?? null };
    } catch {
      by = null;
    }
  }
  return { reason: row.reason === "device_limit" ? "device_limit" : "remote", by, at: row.endedAt.toISOString() };
}

/** The devices this sign-in pushed out, told once (then cleared). */
export async function takeSignedOutDevices(prisma: Db, sessionId: string): Promise<SignedOutDevice[] | undefined> {
  const row = await prisma.session.findUnique({ where: { id: sessionId }, select: { notice: true } });
  if (!row?.notice) return undefined;
  await prisma.session.update({ where: { id: sessionId }, data: { notice: null } }).catch(() => {});
  try {
    const list = JSON.parse(row.notice) as SignedOutDevice[];
    return Array.isArray(list) && list.length ? list : undefined;
  } catch {
    return undefined;
  }
}

/** Daily: notices nobody came back for. */
export async function cleanupSessionEnds(prisma: Db, now = new Date()): Promise<number> {
  return (await prisma.sessionEnd.deleteMany({ where: { expiresAt: { lt: now } } })).count;
}
