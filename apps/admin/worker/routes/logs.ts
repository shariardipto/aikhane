import { Hono } from "hono";
import type { PrismaClient } from "@repo/db";
import type { AppEnv } from "@repo/server";
import type { AdminAudit, RequestStatus } from "../../shared/types.ts";
import { lookupNames, paginate, toAdminLog } from "../serialize.ts";

const PAGE = 50;
const STATUSES: RequestStatus[] = ["OK", "ERROR", "ABORTED"];

export const logRoutes = new Hono<AppEnv>();

/** GET /logs?status=&modelId=&providerId=&userId=&cursor= */
logRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const status = c.req.query("status") as RequestStatus | undefined;
  const modelId = c.req.query("modelId") || undefined;
  const providerId = c.req.query("providerId") || undefined;
  const userId = c.req.query("userId") || undefined;
  const cursor = c.req.query("cursor");
  const rows = await prisma.requestLog.findMany({
    where: {
      status: status && STATUSES.includes(status) ? status : undefined,
      modelId,
      providerId,
      userId,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = paginate(rows, PAGE);
  const names = await lookupNames(prisma, page.items);
  return c.json({ items: page.items.map((r) => toAdminLog(r, names)), nextCursor: page.nextCursor });
});

export const auditRoutes = new Hono<AppEnv>();

/** The audit areas the page filters by: the action names start with these. */
const AREAS: Record<string, string[]> = {
  models: ["model.", "route."],
  providers: ["provider.", "key."],
  users: ["user.", "subscription."],
  plans: ["plan."],
  payments: ["payment.", "expense.", "fx."],
  settings: ["settings.", "support.", "analytics."],
};

/** GET /audit?area=&cursor= */
auditRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const cursor = c.req.query("cursor");
  const prefixes = AREAS[c.req.query("area") ?? ""];
  const rows = await prisma.auditLog.findMany({
    where: prefixes ? { OR: prefixes.map((p) => ({ action: { startsWith: p } })) } : undefined,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = paginate(rows, PAGE);
  const actorIds = [...new Set(page.items.map((r) => r.actorId))];
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
  const names = await targetNames(prisma, page.items);
  const items: AdminAudit[] = page.items.map((r) => ({
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    actor: actors.get(r.actorId) ?? r.actorId,
    action: r.action,
    target: r.target,
    targetName: r.target ? (names.get(`${r.action.split(".")[0]}:${r.target}`) ?? null) : null,
    data: r.data,
  }));
  return c.json({ items, nextCursor: page.nextCursor });
});

/**
 * Readable names for audit targets (an email instead of a user id, a model name instead of a row id), looked
 * up in one query per kind. Deleted things have no name; the page shows the id then.
 */
async function targetNames(prisma: PrismaClient, rows: Array<{ action: string; target: string | null }>) {
  const ids = (area: string[]) => [...new Set(rows.filter((r) => r.target && area.includes(r.action.split(".")[0]!)).map((r) => r.target!))];
  const [users, models, routes, keys, payments] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids(["user", "subscription"]) } }, select: { id: true, email: true } }),
    prisma.providerModel.findMany({ where: { id: { in: ids(["model"]) } }, select: { id: true, displayName: true, provider: { select: { name: true } } } }),
    prisma.modelRoute.findMany({ where: { id: { in: ids(["route"]) } }, select: { id: true, upstreamModel: true, model: { select: { displayName: true } } } }),
    prisma.providerKey.findMany({ where: { id: { in: ids(["key"]) } }, select: { id: true, label: true } }),
    prisma.payment.findMany({ where: { id: { in: ids(["payment"]) } }, select: { id: true, userId: true, amountBdt: true } }),
  ]);
  const payers = new Map(
    (await prisma.user.findMany({ where: { id: { in: payments.map((p) => p.userId) } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]),
  );
  const out = new Map<string, string>();
  for (const u of users) {
    out.set(`user:${u.id}`, u.email);
    out.set(`subscription:${u.id}`, u.email);
  }
  for (const m of models) out.set(`model:${m.id}`, `${m.displayName} (${m.provider.name})`);
  for (const r of routes) out.set(`route:${r.id}`, `${r.model.displayName}: ${r.upstreamModel}`);
  for (const k of keys) out.set(`key:${k.id}`, k.label);
  for (const p of payments) out.set(`payment:${p.id}`, `৳${p.amountBdt} from ${payers.get(p.userId) ?? "a deleted user"}`);
  return out;
}
