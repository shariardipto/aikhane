/** Display names for ids in the summaries, including deleted providers, connections and models. */
import type { PrismaClient } from "@repo/db";
import { findPreset } from "../../shared/catalog.ts";

export interface Directory {
  provider(id: string): { name: string; deleted: boolean };
  key(id: string): { name: string; label: string; providerId: string; deleted: boolean };
  model(key: string): string;
  providerModel(id: string): { upstreamId: string; displayName: string; providerId: string } | null;
  plan(id: string): { name: string; priceBdt: number; sortOrder: number };
  mode(id: string): string;
  plans: Array<{ id: string; name: string; priceBdt: number; sortOrder: number }>;
  providers: Array<{ id: string; name: string; enabled: boolean }>;
  keys: Array<{
    id: string;
    providerId: string;
    name: string;
    label: string;
    status: "ACTIVE" | "DISABLED" | "INVALID";
    cooldownUntil: Date | null;
    unlimited: boolean;
    quotaGroup: string | null;
    dailyRequestLimit: number | null;
    dailyTokenLimit: number | null;
    monthlyTokenLimit: number | null;
    lastUsedAt: Date | null;
  }>;
}

const MODE_NAMES: Record<string, string> = { fast: "Fast", smart: "Smart", expert: "Expert", guest: "Guest", vision: "Vision" };

export async function loadDirectory(prisma: PrismaClient): Promise<Directory> {
  const [providers, archived, models, plans, publicModels] = await Promise.all([
    prisma.provider.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        enabled: true,
        keys: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            label: true,
            status: true,
            cooldownUntil: true,
            unlimited: true,
            quotaGroup: true,
            dailyRequestLimit: true,
            dailyTokenLimit: true,
            monthlyTokenLimit: true,
            lastUsedAt: true,
          },
        },
      },
    }),
    prisma.archivedConnection.findMany(),
    prisma.providerModel.findMany({ select: { id: true, upstreamId: true, displayName: true, providerId: true } }),
    prisma.plan.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, priceBdt: true, sortOrder: true } }),
    prisma.model.findMany({ select: { id: true, displayName: true } }),
  ]);

  const providerById = new Map(providers.map((p) => [p.id, p]));
  const keys = providers.flatMap((p) => p.keys.map((k, i) => ({ ...k, providerId: p.id, name: `${p.name} ${i + 1}` })));
  const keyById = new Map(keys.map((k) => [k.id, k]));
  const archivedById = new Map(archived.map((a) => [a.keyId, a]));
  const archivedProvider = new Map(archived.map((a) => [a.providerId, a.providerName]));
  const pmById = new Map(models.map((m) => [m.id, m]));
  const planById = new Map(plans.map((p) => [p.id, p]));
  const publicName = new Map(publicModels.map((m) => [m.id, m.displayName]));

  return {
    provider(id) {
      const p = providerById.get(id);
      if (p) return { name: p.name, deleted: false };
      return { name: archivedProvider.get(id) ?? findPreset(id)?.name ?? (id || "None"), deleted: Boolean(id) };
    },
    key(id) {
      const k = keyById.get(id);
      if (k) return { name: k.name, label: k.label, providerId: k.providerId, deleted: false };
      const a = archivedById.get(id);
      if (a) return { name: `${a.providerName} (deleted)`, label: a.label, providerId: a.providerId, deleted: true };
      return { name: id ? "Deleted connection" : "None", label: "", providerId: "", deleted: Boolean(id) };
    },
    // The model key is already a readable, provider-neutral name ("llama-3.3-70b").
    model(key) {
      return key || "None";
    },
    providerModel(id) {
      return pmById.get(id) ?? null;
    },
    plan(id) {
      return planById.get(id) ?? { name: id || "Unknown", priceBdt: 0, sortOrder: 99 };
    },
    mode(id) {
      return MODE_NAMES[id] ?? publicName.get(id) ?? (id.startsWith("p-") ? id.slice(2) : id);
    },
    plans,
    providers: providers.map((p) => ({ id: p.id, name: p.name, enabled: p.enabled })),
    keys,
  };
}
