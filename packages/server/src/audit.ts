import type { PrismaClient } from "@repo/db";

/** Records an admin action, e.g. audit(prisma, admin.id, "key.disable", key.id, { reason }). */
export async function audit(prisma: PrismaClient, actorId: string, action: string, target: string | null, data?: Record<string, unknown>) {
  await prisma.auditLog.create({
    data: { actorId, action, target, data: data === undefined ? undefined : JSON.parse(JSON.stringify(data)) },
  });
}
