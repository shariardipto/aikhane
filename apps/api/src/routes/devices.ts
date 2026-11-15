import { Hono } from "hono";
import type { SessionNotice, UserDevice } from "@repo/shared";
import { ApiError, deviceIdFrom, listDevices, needUser, signOutDevice, takeSessionNotice, type AppEnv } from "@repo/server";

/** Settings → Account → Devices: the account's signed-in devices, and signing one out. */
export const deviceRoutes = new Hono<AppEnv>();

/** GET /api/devices/notice: why this device was signed out (device limit, or from another device), told once. No sign-in needed. */
deviceRoutes.get("/notice", async (c) => {
  const id = deviceIdFrom(c.req.raw.headers);
  const notice = id ? await takeSessionNotice(c.var.prisma, id, c.env.BETTER_AUTH_SECRET) : null;
  return c.json({ notice } satisfies { notice: SessionNotice | null });
});

function needAccount(c: Parameters<typeof needUser>[0]) {
  const user = needUser(c);
  if (user.isAnonymous) throw new ApiError(403, "forbidden", "Sign up free to manage your devices.", { signupRequired: true });
  return user;
}

/** GET /api/devices: this device first, then the most recently used. */
deviceRoutes.get("/", async (c) => {
  const user = needAccount(c);
  const devices = await listDevices(c.var.prisma, user.id, c.var.session?.id ?? null);
  return c.json({ devices } satisfies { devices: UserDevice[] });
});

/** DELETE /api/devices/:id: signs that device out. This device signs out with the normal Sign out. */
deviceRoutes.delete("/:id", async (c) => {
  const user = needAccount(c);
  const id = c.req.param("id");
  if (id === c.var.session?.id) throw new ApiError(400, "bad_request", "Use Sign out to sign out of this device.");
  if (!(await signOutDevice(c.var.prisma, user.id, id))) throw new ApiError(404, "not_found", "That device isn't signed in.");
  return c.json({ ok: true });
});
