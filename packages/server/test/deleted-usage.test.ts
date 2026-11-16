import { describe, expect, it } from "vitest";
import { carryOverUsage, cleanupDeletedUsage, DELETED_USAGE_KEEP_MS, rememberUsage } from "../src/services/deleted-usage.ts";

type Kind = "FIVE_HOUR" | "WEEKLY";
interface Win {
  userId: string;
  kind: Kind;
  startedAt: Date;
  tokensUsed: number;
}
interface Saved {
  phoneHash: string;
  windows: unknown;
  expiresAt: Date;
}

/** Just enough of the database for these functions: usage windows and deleted-usage rows, in memory. */
function fakeDb(windows: Win[] = []) {
  const saved = new Map<string, Saved>();
  const db = {
    usageWindow: {
      findMany: async ({ where }: { where: { userId: string; tokensUsed?: { gt: number } } }) =>
        windows.filter((w) => w.userId === where.userId && (where.tokensUsed ? w.tokensUsed > where.tokensUsed.gt : true)),
      findUnique: async ({ where }: { where: { userId_kind: { userId: string; kind: Kind } } }) =>
        windows.find((w) => w.userId === where.userId_kind.userId && w.kind === where.userId_kind.kind) ?? null,
      upsert: async ({ where, create, update }: { where: { userId_kind: { userId: string; kind: Kind } }; create: Win; update: Partial<Win> }) => {
        const found = windows.find((w) => w.userId === where.userId_kind.userId && w.kind === where.userId_kind.kind);
        if (found) Object.assign(found, update);
        else windows.push({ ...create });
      },
    },
    deletedUsage: {
      upsert: async ({ where, create, update }: { where: { phoneHash: string }; create: Saved; update: Partial<Saved> }) => {
        saved.set(where.phoneHash, { ...(saved.get(where.phoneHash) ?? create), ...update });
      },
      findUnique: async ({ where }: { where: { phoneHash: string } }) => saved.get(where.phoneHash) ?? null,
      delete: async ({ where }: { where: { phoneHash: string } }) => saved.delete(where.phoneHash),
      deleteMany: async ({ where }: { where: { expiresAt: { lt: Date } } }) => {
        let count = 0;
        for (const [k, v] of saved) if (v.expiresAt < where.expiresAt.lt) (saved.delete(k), count++);
        return { count };
      },
    },
  };
  return { db: db as never, windows, saved };
}

const SECRET = "test-secret";
const PHONE = "+8801700000001";
const now = new Date("2026-11-16T10:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

describe("deleted accounts' usage", () => {
  it("a new account with the same phone continues from the deleted one's usage", async () => {
    const { db, windows, saved } = fakeDb([
      { userId: "old", kind: "WEEKLY", startedAt: hoursAgo(30), tokensUsed: 9000 },
      { userId: "old", kind: "FIVE_HOUR", startedAt: hoursAgo(1), tokensUsed: 1200 },
    ]);
    expect(await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now)).toBe(true);
    // Only a hash is stored, never the number.
    const [hash] = [...saved.keys()];
    expect(hash).not.toContain("1700000001");
    expect(saved.get(hash!)!.expiresAt.getTime()).toBe(now.getTime() + DELETED_USAGE_KEEP_MS);

    expect(await carryOverUsage(db, "new", PHONE, SECRET, now)).toBe(true);
    const mine = windows.filter((w) => w.userId === "new");
    expect(mine.map((w) => [w.kind, w.tokensUsed, w.startedAt.toISOString()]).sort()).toEqual(
      [
        ["FIVE_HOUR", 1200, hoursAgo(1).toISOString()],
        ["WEEKLY", 9000, hoursAgo(30).toISOString()],
      ].sort(),
    );
    expect(saved.size).toBe(0); // used once, then gone
  });

  it("a different phone, or no verified phone, carries nothing over", async () => {
    const { db, windows, saved } = fakeDb([{ userId: "old", kind: "WEEKLY", startedAt: hoursAgo(2), tokensUsed: 500 }]);
    expect(await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: false }, SECRET, now)).toBe(false);
    expect(await rememberUsage(db, { id: "old", phoneNumber: null, phoneNumberVerified: true }, SECRET, now)).toBe(false);
    expect(saved.size).toBe(0);
    await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now);
    expect(await carryOverUsage(db, "new", "+8801700000002", SECRET, now)).toBe(false);
    expect(windows.some((w) => w.userId === "new")).toBe(false);
  });

  it("an account that used nothing leaves nothing behind", async () => {
    const { db, saved } = fakeDb([{ userId: "old", kind: "WEEKLY", startedAt: hoursAgo(2), tokensUsed: 0 }]);
    expect(await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now)).toBe(false);
    expect(saved.size).toBe(0);
  });

  it("after 7 days nothing carries over, and the daily cleanup removes the row", async () => {
    const { db, windows, saved } = fakeDb([{ userId: "old", kind: "WEEKLY", startedAt: hoursAgo(2), tokensUsed: 700 }]);
    await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now);
    const later = new Date(now.getTime() + DELETED_USAGE_KEEP_MS + 1000);
    expect(await cleanupDeletedUsage(db, later)).toBe(1);
    expect(saved.size).toBe(0);
    await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now);
    expect(await carryOverUsage(db, "new", PHONE, SECRET, later)).toBe(false);
    expect(windows.some((w) => w.userId === "new")).toBe(false);
  });

  it("a window that has already used more keeps its own usage", async () => {
    const { db, windows } = fakeDb([
      { userId: "old", kind: "WEEKLY", startedAt: hoursAgo(5), tokensUsed: 300 },
      { userId: "new", kind: "WEEKLY", startedAt: hoursAgo(1), tokensUsed: 800 },
    ]);
    await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now);
    await carryOverUsage(db, "new", PHONE, SECRET, now);
    expect(windows.find((w) => w.userId === "new" && w.kind === "WEEKLY")!.tokensUsed).toBe(800);
  });

  it("a saved window that has ended since carries nothing, and never replaces a running one", async () => {
    const { db, windows } = fakeDb([
      // The deleted account's 5-hour window started 6 days ago: it reset long since.
      { userId: "old", kind: "FIVE_HOUR", startedAt: hoursAgo(6 * 24), tokensUsed: 2000 },
      { userId: "new", kind: "FIVE_HOUR", startedAt: hoursAgo(1), tokensUsed: 500 },
    ]);
    await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now);
    await carryOverUsage(db, "new", PHONE, SECRET, now);
    const mine = windows.find((w) => w.userId === "new" && w.kind === "FIVE_HOUR")!;
    expect(mine.tokensUsed).toBe(500);
    expect(mine.startedAt).toEqual(hoursAgo(1));
  });

  it("a running saved window replaces one of the new account's that has already ended", async () => {
    const { db, windows } = fakeDb([
      { userId: "old", kind: "FIVE_HOUR", startedAt: hoursAgo(2), tokensUsed: 300 },
      // The new account's own window ended (started 6 hours ago): it counts as empty.
      { userId: "new", kind: "FIVE_HOUR", startedAt: hoursAgo(6), tokensUsed: 900 },
    ]);
    await rememberUsage(db, { id: "old", phoneNumber: PHONE, phoneNumberVerified: true }, SECRET, now);
    await carryOverUsage(db, "new", PHONE, SECRET, now);
    const mine = windows.find((w) => w.userId === "new" && w.kind === "FIVE_HOUR")!;
    expect(mine).toMatchObject({ tokensUsed: 300, startedAt: hoursAgo(2) });
  });
});
