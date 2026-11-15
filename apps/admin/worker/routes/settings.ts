import { Hono } from "hono";
import { z } from "zod";
import { PaymentSettingsSchema, publicMethods } from "@repo/shared";
import {
  ApiError,
  audit,
  checkImagePrompt,
  cleanServerKey,
  dhakaDay,
  generateImage,
  getPaymentSettings,
  getToolKeys,
  getSearchHealth,
  getToolsSettings,
  IMAGE_MODELS,
  searchSourceIds,
  searchWithSource,
  SEARCH_SOURCE_LABEL,
  savePaymentSettings,
  saveToolsSettings,
  toBase64,
  toolReady,
  BUDGET_MAX,
  BUDGET_MIN,
  getTokenSaverSettings,
  saveTokenSaverSettings,
  type AppEnv,
} from "@repo/server";
import type { AdminToolsSettings, AdminToolTest } from "../../shared/types.ts";
import { adminUser } from "../guard.ts";
import { parseBody } from "../validate.ts";

const SavePayments = z.object({
  settings: PaymentSettingsSchema,
  /** New SSLCommerz store password; omit to keep the saved one, "" to remove it. */
  sslcommerzStorePassword: z.string().max(200).optional(),
});

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.get("/payments", async (c) => {
  const { settings, hasSslcommerzPassword } = await getPaymentSettings(c.var.prisma);
  return c.json({ settings, hasSslcommerzPassword, enabledForUsers: publicMethods(settings).map((m) => m.name) });
});

settingsRoutes.put("/payments", async (c) => {
  const { settings, sslcommerzStorePassword } = await parseBody(c, SavePayments);
  // Automatic checkout isn't built yet, so SSLCommerz can't be switched on for users.
  const safe = { ...settings, sslcommerz: { ...settings.sslcommerz, enabled: false } };
  await savePaymentSettings(c.var.prisma, c.env.ENCRYPTION_KEY, safe, sslcommerzStorePassword);
  await audit(c.var.prisma, adminUser(c).id, "settings.payments", null, {
    enabled: publicMethods(safe).map((m) => m.id),
    sslcommerzPasswordChanged: sslcommerzStorePassword !== undefined,
  });
  return c.json({ ok: true });
});

// ── Token saver (Dashboard → Tokens & capacity) ──

const Budget = z.number().int().min(BUDGET_MIN).max(BUDGET_MAX);
const TokenSaverSchema = z.object({
  mode: z.enum(["OFF", "MEASURE", "ON"]),
  summaries: z.boolean(),
  historyBudget: z.object({ FAST: Budget, SMART: Budget, EXPERT: Budget, CODING: Budget, GUEST: Budget, VISION: Budget }),
  fileBudget: Budget,
});

settingsRoutes.get("/token-saver", async (c) => c.json(await getTokenSaverSettings(c.var.prisma, 0)));

settingsRoutes.put("/token-saver", async (c) => {
  const body = await parseBody(c, TokenSaverSchema);
  const saved = await saveTokenSaverSettings(c.var.prisma, body);
  await audit(c.var.prisma, adminUser(c).id, "settings.token-saver", null, { mode: saved.mode, summaries: saved.summaries });
  return c.json(saved);
});

// ── Chat tools (the "+" menu): Create image and Web search ──

const ToolLimits = z.record(z.string(), z.object({ image: z.number().int().min(0).max(1000), search: z.number().int().min(0).max(5000) }));
const ToolsSchema = z.object({
  image: z.object({
    enabled: z.boolean(),
    accountId: z.string().trim().max(64),
    model: z.enum(IMAGE_MODELS.map((m) => m.id) as [string, ...string[]]),
    baseUrl: z.string().url().optional(),
  }),
  search: z.object({
    enabled: z.boolean(),
    maxResults: z.number().int().min(1).max(10),
    primaryUrl: z.union([z.literal(""), z.string().trim().url("The search server address must start with https://")]),
    spaceUrl: z.union([z.literal(""), z.string().trim().url("The Hugging Face address must start with https://")]),
    wikipedia: z.boolean(),
    tavily: z.boolean(),
    baseUrl: z.string().url().optional(),
    wikipediaUrl: z.string().url().optional(),
  }),
  limits: ToolLimits,
});
const ServerKey = z.string().max(200).transform(cleanServerKey).optional();
const SaveTools = z.object({
  settings: ToolsSchema,
  /** A new key replaces the saved one, "" removes it, left out keeps it. */
  cloudflareToken: z.string().max(200).optional(),
  tavilyKey: z.string().max(200).optional(),
  /** Sent to your search server in the X-AiKhane-Key header. */
  primaryKey: ServerKey,
  /** Sent to the Hugging Face backup in the X-AiKhane-Key header. */
  spaceKey: ServerKey,
});

settingsRoutes.get("/tools", async (c) => {
  const prisma = c.var.prisma;
  const state = await getToolsSettings(prisma);
  const { start } = dhakaDay();
  const [plans, imagesMade, searches, health, bySource] = await Promise.all([
    prisma.plan.findMany({ where: { id: { not: "guest" } }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
    // Counted the way users' allowances are: pictures actually made, searches that ran.
    prisma.requestLog.count({ where: { tool: "image", status: "OK", createdAt: { gte: start } } }),
    prisma.requestLog.count({ where: { tool: "search", createdAt: { gte: start } } }),
    getSearchHealth(prisma),
    prisma.requestLog.groupBy({ by: ["toolSource"], where: { tool: "search", createdAt: { gte: start } }, _count: { _all: true } }),
  ]);
  const body: AdminToolsSettings = {
    ...state,
    ready: { image: toolReady(state, "image"), search: toolReady(state, "search") },
    imageModels: IMAGE_MODELS.map((m) => ({ id: m.id, name: m.name })),
    plans,
    usedToday: { image: imagesMade, search: searches },
    searchOrder: searchSourceIds(state).map((id) => ({ id, label: SEARCH_SOURCE_LABEL[id] })),
    searchHealth: health,
    searchesBySource: Object.fromEntries(bySource.filter((b) => b.toolSource).map((b) => [b.toolSource!, b._count._all])),
  };
  return c.json(body);
});

settingsRoutes.put("/tools", async (c) => {
  const { settings, cloudflareToken, tavilyKey, primaryKey, spaceKey } = await parseBody(c, SaveTools);
  const prisma = c.var.prisma;
  const current = await getToolsSettings(prisma);
  const hasToken = cloudflareToken !== undefined ? cloudflareToken !== "" : current.hasCloudflareToken;
  const hasKey = tavilyKey !== undefined ? tavilyKey !== "" : current.hasTavilyKey;
  if (settings.image.enabled && (!settings.image.accountId || !hasToken)) {
    throw new ApiError(400, "bad_request", "To switch on Create image, add the Cloudflare account ID and API token first.");
  }
  const hasPrimaryKey = primaryKey !== undefined ? primaryKey !== "" : current.hasPrimaryKey;
  if (settings.search.primaryUrl && !hasPrimaryKey) {
    throw new ApiError(400, "bad_request", "Add the secret key for your search server (the same one as on the server), so only AiKhane can use it.");
  }
  if (settings.search.enabled && !searchSourceIds({ settings, hasTavilyKey: hasKey }).length) {
    throw new ApiError(400, "bad_request", "To switch on Web search, add your search server's address (or switch on Wikipedia).");
  }
  const hasSpaceKey = spaceKey !== undefined ? spaceKey !== "" : current.hasSpaceKey;
  if (settings.search.spaceUrl && !hasSpaceKey) {
    throw new ApiError(
      400,
      "bad_request",
      "Add the secret key for the Hugging Face backup (the same one as in the Space's secrets), so only AiKhane can use it.",
    );
  }
  await saveToolsSettings(prisma, c.env.ENCRYPTION_KEY, settings, { cloudflareToken, tavilyKey, primaryKey, spaceKey });
  await audit(prisma, adminUser(c).id, "settings.tools", null, {
    image: settings.image.enabled,
    search: settings.search.enabled,
    model: settings.image.model,
    cloudflareTokenChanged: cloudflareToken !== undefined,
    tavilyKeyChanged: tavilyKey !== undefined,
    searchOrder: searchSourceIds({ settings, hasTavilyKey: hasKey }),
    primaryKeyChanged: primaryKey !== undefined,
    spaceKeyChanged: spaceKey !== undefined,
  });
  return c.json({ ok: true });
});

/**
 * POST /settings/tools/test  { tool, source? }: one real call with the saved settings. Image: the safety
 * check and one small picture (returned for a preview). Search: one search with the given source.
 */
settingsRoutes.post("/tools/test", async (c) => {
  const { tool, source } = await parseBody(
    c,
    z.object({ tool: z.enum(["image", "search"]), source: z.enum(["primary", "space", "tavily", "wikipedia"]).optional() }),
  );
  const prisma = c.var.prisma;
  const state = await getToolsSettings(prisma);
  const { settings } = state;
  const keys = await getToolKeys(prisma, c.env.ENCRYPTION_KEY);
  const started = Date.now();
  const result = (ok: boolean, message: string, extra: Partial<AdminToolTest> = {}): AdminToolTest => ({ ok, message, ms: Date.now() - started, ...extra });
  try {
    if (tool === "image") {
      if (!settings.image.accountId || !keys.cloudflareToken) return c.json(result(false, "Add the Cloudflare account ID and API token, then save."));
      const verdict = await checkImagePrompt(settings.image, keys.cloudflareToken, "a red apple on a wooden table");
      if (!verdict.safe) return c.json(result(false, "The safety check answered, but called a harmless test unsafe. Check the model access."));
      // A small picture with few steps: same model and settings, a fraction of the free daily allowance.
      const image = await generateImage(settings.image, keys.cloudflareToken, "a red apple on a wooden table, soft daylight", undefined, {
        size: 512,
        steps: 4,
      });
      return c.json(
        result(true, `Safety check and picture both worked (a small test picture, ${Math.round(image.bytes.length / 1024)} KB).`, {
          preview: `data:${image.mime};base64,${toBase64(image.bytes)}`,
        }),
      );
    }
    const id = source ?? searchSourceIds(state)[0];
    if (!id) return c.json(result(false, "Add your search server's address (or switch on Wikipedia), then save."));
    const found = await searchWithSource(state, keys, id, "Dhaka weather today", { timeoutMs: id === "space" ? 60_000 : 20_000 });
    return c.json(
      result(
        true,
        `${SEARCH_SOURCE_LABEL[id]} works: ${found.length} result${found.length === 1 ? "" : "s"}${found[0] ? `, first: "${found[0].title}"` : ""}.`,
      ),
    );
  } catch (err) {
    return c.json(result(false, err instanceof Error ? err.message : String(err)));
  }
});
