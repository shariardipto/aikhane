/**
 * The "Add key" dialog's backend. Every path ends with a model sync, so the provider's models
 * appear under "Not in use" right away. Nothing is assigned to a category automatically.
 *   POST /quick-keys        pick a provider, paste keys (creates the provider from the catalog the first time)
 *   POST /connect           connect a key-optional provider without a key
 *   POST /custom-endpoint   any OpenAI-compatible URL (+ key)
 *   POST /probe-models      list models at a URL before it's saved ("Fetch models")
 */
import { Hono } from "hono";
import { z } from "zod";
import { authHeader, parseModelList } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { ApiError, audit, type AppEnv } from "@repo/server";
import { adminUser } from "../guard.ts";
import { parseBody } from "../validate.ts";
import { addKeylessConnection, addKeysToProvider, ensureCatalogProvider, runSync } from "./providers.ts";

const KEY = z.string().trim().min(8, "That doesn't look like an API key.").max(500);

const QuickKeys = z.object({
  /** A catalog id (e.g. "groq") or the id of a provider you already have. */
  platform: z.string().trim().min(1).max(60),
  keys: z.array(KEY).min(1).max(500),
  label: z.string().trim().max(80).optional(),
  /** Per-key labels from a file import, same order as `keys`. */
  labels: z.array(z.string().max(200).optional()).max(500).optional(),
  weight: z.number().int().min(1).max(100).optional(),
  dailyRequestLimit: z.number().int().min(1).nullable().optional(),
});

const Connect = z.object({ platform: z.string().trim().min(1).max(60) });

const CustomEndpoint = z.object({
  name: z.string().trim().max(80).optional(),
  baseUrl: z.url().max(300),
  apiKey: z.string().trim().max(500).optional(),
  /** Model names to register if the endpoint has no /models list. */
  models: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  access: z.enum(["FREE", "PAID", "BOTH"]).default("FREE"),
});

const Probe = z.object({ baseUrl: z.url().max(300), apiKey: z.string().trim().max(500).optional() });

const slug = (s: string, max = 40) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");

async function uniqueProviderId(prisma: PrismaClient, base: string): Promise<string> {
  const root = slug(base, 34) || "custom";
  for (let n = 1; n < 100; n++) {
    const id = n === 1 ? root : `${root}-${n}`;
    if (!(await prisma.provider.findUnique({ where: { id } }))) return id;
  }
  throw new ApiError(400, "bad_request", "Couldn't pick a provider id. Give it a different display name.");
}

export const quickRoutes = new Hono<AppEnv>();

quickRoutes.post("/quick-keys", async (c) => {
  const data = await parseBody(c, QuickKeys);
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const { provider, created } = await ensureCatalogProvider(prisma, admin.id, data.platform);

  const result = await addKeysToProvider(prisma, c.env.ENCRYPTION_KEY, provider.id, {
    keys: data.keys,
    label: data.label || `${provider.name} account`,
    labels: data.labels,
    weight: data.weight,
    dailyRequestLimit: data.dailyRequestLimit,
  });
  await audit(prisma, admin.id, "key.add", provider.id, { added: result.added, skipped: result.skipped.length });
  const sync = result.added || created ? await runSync(prisma, c.env.ENCRYPTION_KEY, provider.id) : null;
  return c.json({ providerId: provider.id, providerName: provider.name, providerCreated: created, ...result, sync });
});

quickRoutes.post("/connect", async (c) => {
  const { platform } = await parseBody(c, Connect);
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const { provider, created } = await ensureCatalogProvider(prisma, admin.id, platform);
  if (provider.keyMode === "REQUIRED") throw new ApiError(400, "bad_request", `${provider.name} needs an API key.`);
  const { added } = await addKeylessConnection(prisma, c.env.ENCRYPTION_KEY, provider.id);
  if (added) await audit(prisma, admin.id, "key.add", provider.id, { keyless: true });
  const sync = await runSync(prisma, c.env.ENCRYPTION_KEY, provider.id);
  return c.json({ providerId: provider.id, providerName: provider.name, providerCreated: created, added, skipped: [], sync });
});

quickRoutes.post("/probe-models", async (c) => {
  const { baseUrl, apiKey } = await parseBody(c, Probe);
  return c.json({ models: await listModels(baseUrl, apiKey) });
});

/**
 * Any OpenAI-compatible endpoint (vLLM, LM Studio, a gateway…). Its models are discovered like any
 * provider's; if it has no /models list, the names typed in the dialog are registered instead.
 */
quickRoutes.post("/custom-endpoint", async (c) => {
  const data = await parseBody(c, CustomEndpoint);
  const prisma = c.var.prisma;
  const admin = adminUser(c);
  const baseUrl = data.baseUrl.replace(/\/+$/, "");

  // Same URL as an existing provider → add to it instead of making a duplicate.
  let provider = await prisma.provider.findFirst({ where: { baseUrl } });
  if (!provider) {
    const name = data.name || new URL(baseUrl).host;
    provider = await prisma.provider.create({
      data: {
        id: await uniqueProviderId(prisma, name),
        name,
        baseUrl,
        access: data.access,
        isPaid: data.access === "PAID",
        keyMode: data.apiKey ? "REQUIRED" : "NONE",
      },
    });
    await audit(prisma, admin.id, "provider.create", provider.id, { from: "custom-endpoint", baseUrl });
  }

  if (data.apiKey) {
    await addKeysToProvider(prisma, c.env.ENCRYPTION_KEY, provider.id, { keys: [data.apiKey], label: `${provider.name} key` });
  } else if (!(await prisma.providerKey.count({ where: { providerId: provider.id } }))) {
    await addKeylessConnection(prisma, c.env.ENCRYPTION_KEY, provider.id);
  }

  const sync = await runSync(prisma, c.env.ENCRYPTION_KEY, provider.id);
  // No model list at that URL: register the names that were typed, so they can be assigned.
  let registered = 0;
  if (!sync.models && data.models.length) {
    const keys = await prisma.providerKey.findMany({ where: { providerId: provider.id }, select: { id: true } });
    for (const name of [...new Set(data.models)]) {
      const pm = await prisma.providerModel.upsert({
        where: { providerId_upstreamId: { providerId: provider.id, upstreamId: name } },
        create: {
          providerId: provider.id,
          upstreamId: name,
          displayName: name,
          access: data.access === "BOTH" ? "UNKNOWN" : data.access,
          sources: { added: "manual" },
        },
        update: { missing: false },
      });
      await prisma.providerKeyModel.createMany({ data: keys.map((k) => ({ keyId: k.id, providerModelId: pm.id, listed: true })), skipDuplicates: true });
      registered++;
    }
  }
  await audit(prisma, admin.id, "custom-endpoint.add", provider.id, { models: sync.models, registered });
  return c.json({ providerId: provider.id, providerName: provider.name, sync, registered });
});

async function listModels(baseUrl: string, apiKey?: string): Promise<string[]> {
  const url = `${baseUrl.replace(/\/+$/, "")}/models`;
  let res: Response;
  try {
    res = await fetch(url, { headers: authHeader(apiKey ?? ""), signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    throw new ApiError(502, "upstream_error", `Couldn't reach ${url}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) throw new ApiError(502, "upstream_error", `${url} returned HTTP ${res.status}.`);
  return parseModelList(await res.json().catch(() => null)).map((m) => m.upstreamId);
}
