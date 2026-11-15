import { Hono } from "hono";
import type { ModelInfo, ModelsResponse } from "@repo/shared";
import { type AppEnv, ensureCategoryModels, getActivePlan, isEditorSession } from "@repo/server";

export const modelsRoutes = new Hono<AppEnv>();

/**
 * GET /api/models[?mode=code]: every enabled model the app can show, with `locked` for ones the user's
 * plan doesn't include. Hidden pools (Guest, Vision) aren't listed; they work behind the scenes. The
 * Code workspace (`?mode=code`) also lists the Code effort (Max by default): never in Chat.
 */
modelsRoutes.get("/", async (c) => {
  const prisma = c.var.prisma;
  await ensureCategoryModels(prisma);
  // No session yet = a visitor who will chat as a guest.
  const user = c.var.user;
  const isGuest = !user || Boolean(user.isAnonymous);
  const planId = (await getActivePlan(prisma, user?.id ?? null, new Date(), { isGuest })).plan.id;
  // A code editor (VS Code, Cursor…) always gets the Code workspace menu.
  const inCode = isEditorSession(c.var.session) || c.req.query("mode") === "code";

  const live = { enabled: true, provider: { enabled: true } } as const;
  const [models, included, visionRoutes, guestPool, visionPool] = await Promise.all([
    prisma.model.findMany({
      where: { enabled: true, OR: [{ menu: { not: "HIDDEN" } }, ...(inCode ? [{ category: "CODING" as const }] : [])] },
      orderBy: [{ sortOrder: "asc" }, { displayName: "asc" }],
      include: { routes: { where: live, select: { id: true }, take: 1 } },
    }),
    prisma.planModel.findMany({ where: { planId }, select: { modelId: true } }),
    // Models with at least one route to an image-reading model.
    prisma.modelRoute.findMany({ where: { ...live, providerModel: { vision: true } }, select: { modelId: true }, distinct: ["modelId"] }),
    isGuest ? prisma.model.findFirst({ where: { category: "GUEST", enabled: true }, select: { id: true } }) : null,
    prisma.model.findFirst({ where: { category: "VISION", enabled: true }, select: { id: true, routes: { where: live, select: { id: true }, take: 1 } } }),
  ]);
  const allowed = new Set(included.map((i) => i.modelId));
  const readsImages = new Set(visionRoutes.map((r) => r.modelId));

  const body: ModelInfo[] = models.map(({ routes, ...m }) => {
    // Guests' "Fast" is answered by the Guest pool, so it reads images when that pool does.
    const answeredBy = isGuest && m.category === "FAST" && guestPool ? guestPool.id : m.id;
    const vision = readsImages.has(answeredBy) && !m.capabilities.includes("vision");
    return {
      id: m.id,
      name: m.displayName,
      description: m.description,
      tier: m.tier,
      menu: m.menu,
      locked: !allowed.has(m.id),
      capabilities: vision ? [...m.capabilities, "vision"] : m.capabilities,
      contextWindow: m.contextWindow,
      // The Code effort before the admin assigns any Coding model: shown as "not available yet".
      ...(m.category === "CODING" && !routes.length ? { unavailable: true } : {}),
    };
  });

  // Images on a model that can't read them go to the Vision pool, when the plan includes it.
  const visionReady = Boolean(visionPool?.routes.length);
  const images: ModelsResponse["images"] = visionReady && allowed.has(visionPool!.id) ? "yes" : visionReady && isGuest ? "signup" : "no";
  return c.json({ models: body, images } satisfies ModelsResponse);
});
