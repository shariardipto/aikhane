import { Hono } from "hono";
import { z } from "zod";
import { BANGLA_STYLE, decryptSecret, importEncryptionKey, isKeyAvailable, looksBroken, openChatStream } from "@repo/core";
import { ApiError, audit, keyReporter, loadRoutes, type AppEnv } from "@repo/server";
import type { AdminBanglaStats, AdminBanglaTest, AdminModel } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { parseBody } from "../validate.ts";

const ModelFields = z.object({
  displayName: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).nullable(),
  tier: z.enum(["FREE", "PREMIUM"]),
  menu: z.enum(["MAIN", "PREMIUM_MENU", "HIDDEN"]),
  enabled: z.boolean(),
  sortOrder: z.number().int(),
  contextWindow: z.number().int().min(1000),
  maxOutputTokens: z.number().int().min(16),
  capabilities: z.array(z.string().trim().min(1).max(30)).max(20),
  systemPrompt: z.string().max(20_000).nullable(),
  usageMultiplier: z.number().int().min(1).max(100),
  inputPriceMicros: z.number().int().min(0),
  outputPriceMicros: z.number().int().min(0),
  banglaMode: z.enum(["DIRECT", "TWO_STEP"]),
  planIds: z.array(z.string()),
});
const ModelCreate = ModelFields.partial().extend({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,40}$/, "Use 2–40 lowercase letters, numbers or dashes."),
  displayName: z.string().trim().min(1).max(80),
});
const ModelUpdate = ModelFields.partial();

const RouteCreate = z.object({
  providerId: z.string().min(1),
  upstreamModel: z.string().trim().min(1).max(200),
  priority: z.number().int().min(0).max(1000).default(0),
});
const RouteUpdate = RouteCreate.omit({ providerId: true }).partial().extend({ enabled: z.boolean().optional(), bangla: z.boolean().optional() });

export const modelRoutes = new Hono<AppEnv>();

modelRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const now = new Date();
  const models = await prisma.model.findMany({
    orderBy: [{ sortOrder: "asc" }, { displayName: "asc" }],
    include: {
      plans: { select: { planId: true } },
      routes: {
        orderBy: { priority: "asc" },
        include: { provider: { include: { keys: { where: { status: "ACTIVE" } } } } },
      },
    },
  });
  const items: AdminModel[] = models.map(({ plans, routes, createdAt: _c, updatedAt: _u, ...m }) => ({
    ...m,
    planIds: plans.map((p) => p.planId),
    routes: routes.map((r) => ({
      id: r.id,
      providerId: r.providerId,
      providerName: r.provider.name,
      providerModelId: r.providerModelId,
      upstreamModel: r.upstreamModel,
      priority: r.priority,
      enabled: r.enabled,
      providerEnabled: r.provider.enabled,
      availableKeys: r.provider.keys.filter((k) => isKeyAvailable(k, now)).length,
      bangla: r.bangla,
    })),
  }));
  return c.json({ items });
});

modelRoutes.post("/", async (c) => {
  const { planIds, ...data } = await parseBody(c, ModelCreate);
  const prisma = c.var.prisma;
  if (await prisma.model.findUnique({ where: { id: data.id } })) {
    throw new ApiError(400, "bad_request", `A model with id "${data.id}" already exists.`);
  }
  await prisma.model.create({
    data: { ...data, plans: planIds?.length ? { create: planIds.map((planId) => ({ planId })) } : undefined },
  });
  await audit(prisma, adminUser(c).id, "model.create", data.id, { displayName: data.displayName, tier: data.tier, menu: data.menu });
  return c.json({ ok: true });
});

modelRoutes.patch("/:id", async (c) => {
  const { planIds, ...data } = await parseBody(c, ModelUpdate);
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  if (!(await prisma.model.findUnique({ where: { id } }))) throw new ApiError(404, "not_found", "Model not found.");
  await prisma.$transaction([
    prisma.model.update({ where: { id }, data }),
    ...(planIds
      ? [prisma.planModel.deleteMany({ where: { modelId: id } }), prisma.planModel.createMany({ data: planIds.map((planId) => ({ planId, modelId: id })) })]
      : []),
  ]);
  await audit(prisma, adminUser(c).id, "model.update", id, { ...data, ...(planIds ? { planIds } : {}) });
  return c.json({ ok: true });
});

modelRoutes.post("/:id/routes", async (c) => {
  const data = await parseBody(c, RouteCreate);
  const prisma = c.var.prisma;
  const modelId = c.req.param("id");
  const exists = await prisma.modelRoute.findUnique({
    where: { modelId_providerId_upstreamModel: { modelId, providerId: data.providerId, upstreamModel: data.upstreamModel } },
  });
  if (exists) throw new ApiError(400, "bad_request", "That route already exists.");
  await prisma.modelRoute.create({ data: { modelId, ...data } });
  await audit(prisma, adminUser(c).id, "route.create", modelId, data);
  return c.json({ ok: true });
});

/** GET /models/:id/bangla: how each of this category's models did with Bangla / Banglish (last 30 days). */
modelRoutes.get("/:id/bangla", async (c) => {
  const prisma = c.var.prisma;
  const modelId = c.req.param("id");
  const days = 30;
  const since = new Date(Date.now() - days * 86_400_000);
  const where = { modelId, language: { not: null }, createdAt: { gte: since } };
  const [messages, twoStep, replies, broken, drafts, switched] = await Promise.all([
    prisma.requestLog.count({ where }),
    prisma.requestLog.count({ where: { ...where, draftUpstreamModel: { not: null } } }),
    prisma.requestLog.groupBy({ by: ["providerId", "upstreamModel"], where: { ...where, status: "OK" }, _count: { _all: true } }),
    prisma.requestLog.groupBy({ by: ["providerId", "upstreamModel"], where: { ...where, banglaBroken: true }, _count: { _all: true } }),
    prisma.requestLog.groupBy({
      by: ["draftProviderId", "draftUpstreamModel"],
      where: { ...where, draftUpstreamModel: { not: null } },
      _count: { _all: true },
    }),
    // Replies that started broken and were handed to the next model (see BANGLA_CHECK_CHARS in the API).
    prisma.$queryRaw<Array<{ providerId: string; upstreamModel: string | null; n: bigint }>>`
      select a."providerId", a."upstreamModel", count(*) as n
      from request_attempt a join request_log r on r.id = a."requestId"
      where r."modelId" = ${modelId} and r."createdAt" >= ${since} and a.message = 'broken Bangla text'
      group by 1, 2`,
  ]);
  const rows = new Map<string, AdminBanglaStats["routes"][number]>();
  const row = (providerId: string | null, upstreamModel: string | null) => {
    const key = `${providerId ?? ""}|${upstreamModel ?? ""}`;
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { providerId: providerId ?? "", upstreamModel: upstreamModel ?? "", replies: 0, broken: 0, switched: 0, drafts: 0 }));
    return r;
  };
  for (const g of replies) row(g.providerId, g.upstreamModel).replies = g._count._all;
  for (const g of broken) row(g.providerId, g.upstreamModel).broken = g._count._all;
  for (const g of drafts) row(g.draftProviderId, g.draftUpstreamModel).drafts = g._count._all;
  for (const g of switched) row(g.providerId, g.upstreamModel).switched = Number(g.n);
  const body: AdminBanglaStats = { days, messages, twoStep, routes: [...rows.values()] };
  return c.json(body);
});

/** The questions every model gets in the admin's Bangla test: two in Bangla, one in Banglish. */
const BANGLA_TEST: Array<{ language: "bn" | "banglish"; question: string }> = [
  { language: "bn", question: "বাংলাদেশের ছয়টি ঋতুর নাম বলো, আর প্রতিটা নিয়ে এক লাইন লেখো।" },
  { language: "bn", question: "ইন্টারনেট কীভাবে কাজ করে? সহজ বাংলায় ৩-৪ লাইনে বুঝিয়ে বলো।" },
  { language: "banglish", question: "ami kal theke gym shuru korte chai, beginner der jonno ekta simple routine bolo" },
];

/**
 * POST /models/:id/bangla-test { routeId }: asks one of this category's models the Bangla test questions
 * (with the same Bangla style instructions real chats get) and returns its answers, checked for broken text.
 */
modelRoutes.post("/:id/bangla-test", async (c) => {
  const { routeId } = await parseBody(c, z.object({ routeId: z.string().min(1) }));
  const prisma = c.var.prisma;
  const modelId = c.req.param("id");
  const route = (await loadRoutes(prisma, modelId)).find((r) => r.routeId === routeId);
  if (!route) throw new ApiError(400, "bad_request", "That model is switched off here, or its provider is.");
  const encryptionKey = await importEncryptionKey(c.env.ENCRYPTION_KEY);
  const reporter = keyReporter(prisma);
  const results = await Promise.all(
    BANGLA_TEST.map(async ({ language, question }): Promise<AdminBanglaTest["results"][number]> => {
      const started = Date.now();
      const result = (answer: string, error: string | null) => ({
        question,
        language,
        answer,
        ms: Date.now() - started,
        broken: looksBroken(answer, language),
        error,
      });
      try {
        const opened = await openChatStream({
          routes: [route],
          request: {
            messages: [
              { role: "system", content: BANGLA_STYLE[language] },
              { role: "user", content: question },
            ],
            maxTokens: 700,
          },
          decryptKey: (k) => decryptSecret(encryptionKey, k.encryptedKey),
          reporter,
          signal: AbortSignal.timeout(60_000),
        });
        if (!opened.ok) return result("", opened.attempts.at(-1)?.message ?? opened.error.message);
        let answer = "";
        let error: string | null = null;
        for await (const e of opened.events) {
          if (e.type === "text") answer += e.text;
          else if (e.type === "error") {
            error = e.message;
            break;
          }
        }
        return result(answer, answer.trim() ? null : (error ?? "empty reply"));
      } catch (err) {
        return result("", err instanceof Error ? err.message : String(err));
      }
    }),
  );
  const body: AdminBanglaTest = { routeId, results };
  return c.json(body);
});

export const routeRoutes = new Hono<AppEnv>();

routeRoutes.patch("/:id", async (c) => {
  const data = await parseBody(c, RouteUpdate);
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const result = await prisma.modelRoute.updateMany({ where: { id }, data });
  if (result.count === 0) throw new ApiError(404, "not_found", "Route not found.");
  await audit(prisma, adminUser(c).id, "route.update", id, data);
  return c.json({ ok: true });
});

routeRoutes.delete("/:id", async (c) => {
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  const route = await prisma.modelRoute.findUnique({ where: { id } });
  if (!route) throw new ApiError(404, "not_found", "Route not found.");
  await prisma.modelRoute.delete({ where: { id } });
  await audit(prisma, adminUser(c).id, "route.delete", id, {
    modelId: route.modelId,
    providerId: route.providerId,
    upstreamModel: route.upstreamModel,
  });
  return c.json({ ok: true });
});
