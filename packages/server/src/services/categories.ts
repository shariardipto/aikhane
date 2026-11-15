import { CATEGORY_MODELS, type PrismaClient } from "@repo/db";

let ensured = false;

/**
 * Makes sure the five category models (Fast, Smart, Expert, Guest, Vision) exist, empty if new.
 * The seed does this too; this covers a database that was migrated but never seeded.
 * Existing ones are left alone (the admin may have changed their plans or settings).
 * Plans that don't exist yet are skipped. Runs once per server instance.
 */
export async function ensureCategoryModels(prisma: PrismaClient): Promise<void> {
  if (ensured) return;
  const existing = new Set((await prisma.model.findMany({ where: { id: { in: CATEGORY_MODELS.map((c) => c.id) } }, select: { id: true } })).map((m) => m.id));
  const missing = CATEGORY_MODELS.filter((c) => !existing.has(c.id));
  if (missing.length) {
    const plans = new Set((await prisma.plan.findMany({ select: { id: true } })).map((p) => p.id));
    for (const c of missing) {
      const planIds = c.planIds.filter((p) => plans.has(p));
      await prisma.model
        .create({
          data: {
            id: c.id,
            category: c.category,
            displayName: c.displayName,
            description: c.description,
            menu: c.menu,
            sortOrder: c.sortOrder,
            usageMultiplier: c.usageMultiplier,
            plans: planIds.length ? { create: planIds.map((planId) => ({ planId })) } : undefined,
          },
        })
        .catch((err: { code?: string }) => {
          if (err?.code !== "P2002") throw err; // another instance created it first
        });
    }
  }
  ensured = true;
}
