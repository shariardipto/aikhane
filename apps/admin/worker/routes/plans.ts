import { Hono } from "hono";
import { z } from "zod";
import { ApiError, audit, getToolsSettings, saveToolsSettings, toolLimit, type AppEnv } from "@repo/server";
import type { AdminPlan } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { parseBody } from "../validate.ts";

/** The efforts a plan can include (each is a category model: Fast, Smart, Expert, Code). */
const EFFORTS = ["fast", "smart", "expert", "code"] as const;
const VISION = "vision";

const PlanUpdate = z
  .object({
    name: z.string().trim().min(1).max(40),
    description: z.string().trim().max(500).nullable(),
    priceBdt: z.number().int().min(0),
    durationDays: z.number().int().min(1).max(366),
    /** Weighted tokens per week (the 5-hour limit is weekly ÷ 33.6: spread evenly over the week). */
    weeklyTokens: z.number().int().min(7).max(2_000_000_000),
    usageDisplay: z.enum(["PERCENT", "TOKENS", "BOTH", "NONE"]),
    perMinute: z.number().int().min(1).max(600),
    priority: z.number().int().min(0).max(100),
    isPublic: z.boolean(),
    sortOrder: z.number().int(),
    attachments: z.boolean(),
    /** Which efforts the plan includes. */
    efforts: z.array(z.enum(EFFORTS)),
    /** Reading images (the Vision pool, for efforts whose models can't). */
    vision: z.boolean(),
    /** The "+" tools per day (also on the Chat tools page). */
    tools: z.object({ image: z.number().int().min(0).max(1000), search: z.number().int().min(0).max(5000) }),
  })
  .partial();

export const planRoutes = new Hono<AppEnv>();

planRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  const now = new Date();
  const [plans, passes, tools] = await Promise.all([
    prisma.plan.findMany({ orderBy: { sortOrder: "asc" }, include: { models: { select: { modelId: true } } } }),
    prisma.subscription.groupBy({
      by: ["planId"],
      where: { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gt: now } },
      _count: { _all: true },
    }),
    getToolsSettings(prisma),
  ]);
  const items: AdminPlan[] = plans.map(({ models, createdAt: _c, updatedAt: _u, ...p }) => ({
    ...p,
    modelIds: models.map((m) => m.modelId),
    activePasses: passes.find((x) => x.planId === p.id)?._count._all ?? 0,
    tools: { image: toolLimit(tools.settings, p.id, p.id === "guest", "image"), search: toolLimit(tools.settings, p.id, p.id === "guest", "search") },
  }));
  return c.json({ items });
});

planRoutes.patch("/:id", async (c) => {
  const { efforts, vision, tools, ...data } = await parseBody(c, PlanUpdate);
  const prisma = c.var.prisma;
  const id = c.req.param("id");
  if (!(await prisma.plan.findUnique({ where: { id }, select: { id: true } }))) throw new ApiError(404, "not_found", "Plan not found.");

  await prisma.$transaction([
    ...(Object.keys(data).length ? [prisma.plan.update({ where: { id }, data })] : []),
    // Efforts: the plan's links to the effort models are replaced; its other links (Vision, Guest) stay.
    ...(efforts
      ? [
          prisma.planModel.deleteMany({ where: { planId: id, modelId: { in: [...EFFORTS] } } }),
          prisma.planModel.createMany({ data: efforts.map((modelId) => ({ planId: id, modelId })), skipDuplicates: true }),
        ]
      : []),
    ...(vision === undefined
      ? []
      : vision
        ? [prisma.planModel.createMany({ data: [{ planId: id, modelId: VISION }], skipDuplicates: true })]
        : [prisma.planModel.deleteMany({ where: { planId: id, modelId: VISION } })]),
  ]);
  if (tools) {
    const state = await getToolsSettings(prisma);
    const settings = { ...state.settings, limits: { ...state.settings.limits, [id]: tools } };
    await saveToolsSettings(prisma, c.env.ENCRYPTION_KEY, settings);
  }
  await audit(prisma, adminUser(c).id, "plan.update", id, {
    ...data,
    ...(efforts ? { efforts } : {}),
    ...(vision !== undefined ? { vision } : {}),
    ...(tools ? { tools } : {}),
  });
  return c.json({ ok: true });
});
