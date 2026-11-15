import { Hono } from "hono";
import { planLimitsFromWeekly, windowStatuses } from "@repo/core";
import {
  CHAT_TOOLS,
  UpdatePreferencesSchema,
  type ChatTool,
  type Effort,
  type MeResponse,
  type ToolStatus,
  type UsageDetails,
  type UserPreferences,
} from "@repo/shared";
import {
  ApiError,
  cheapestPlanWith,
  upcomingPass,
  dhakaDay,
  getActivePlan,
  getToolsSettings,
  loadWindows,
  needUser,
  takeSignedOutDevices,
  toolLimit,
  toolReady,
  toolUsedToday,
  usageInfo,
  type AppEnv,
} from "@repo/server";
import type { PrismaClient } from "@repo/db";

export const meRoutes = new Hono<AppEnv>();

const CODE_MODEL_ID = "code";
/** The efforts a plan can include, in menu order. */
const EFFORT_IDS = ["fast", "smart", "expert", "code"] as const;

async function toolStatuses(prisma: PrismaClient, userId: string, planId: string, isGuest: boolean, now: Date) {
  const toolState = await getToolsSettings(prisma);
  const resetsAt = dhakaDay(now).end.toISOString();
  return Object.fromEntries(
    await Promise.all(
      CHAT_TOOLS.map(async (tool): Promise<[ChatTool, ToolStatus]> => {
        const limit = toolLimit(toolState.settings, planId, isGuest, tool);
        const used = limit > 0 ? await toolUsedToday(prisma, userId, tool, now) : 0;
        return [tool, { available: toolReady(toolState, tool), limit, used, resetsAt }];
      }),
    ),
  ) as Record<ChatTool, ToolStatus>;
}

async function preferencesOf(prisma: PrismaClient, userId: string): Promise<UserPreferences> {
  const row = await prisma.userPreference.findUnique({ where: { userId } });
  return {
    language: row?.language === "bn" || row?.language === "en" ? row.language : null,
    defaultEffort: row?.defaultEffort === "fast" || row?.defaultEffort === "smart" || row?.defaultEffort === "expert" ? (row.defaultEffort as Effort) : null,
  };
}

/** GET /api/me: the user, their plan, how much of each window they've used, what the plan includes, their preferences. */
meRoutes.get("/", async (c) => {
  const user = needUser(c);
  const prisma = c.var.prisma;
  const now = new Date();
  const isGuest = Boolean(user.isAnonymous);
  const { plan, subscription } = await getActivePlan(prisma, user.id, now, { isGuest });
  const [windows, tools, codeIncluded, codePlan, preferences] = await Promise.all([
    loadWindows(prisma, user.id),
    toolStatuses(prisma, user.id, plan.id, isGuest, now),
    prisma.planModel.findFirst({ where: { planId: plan.id, modelId: CODE_MODEL_ID, model: { enabled: true } }, select: { modelId: true } }),
    cheapestPlanWith(prisma, CODE_MODEL_ID),
    isGuest ? null : preferencesOf(prisma, user.id),
  ]);

  const body: MeResponse = {
    user: {
      id: user.id,
      isGuest,
      name: user.name,
      email: user.email,
      phoneNumber: user.phoneNumber ?? null,
      phoneNumberVerified: Boolean(user.phoneNumberVerified),
      role: user.role ?? null,
    },
    plan: { id: plan.id, name: plan.name, endsAt: subscription?.endsAt.toISOString() ?? null },
    usage: usageInfo(plan, windows, now),
    usageDisplay: plan.usageDisplay,
    features: { code: !isGuest && Boolean(codeIncluded), attachments: !isGuest && plan.attachments, codePlan },
    preferences: preferences ?? { language: null, defaultEffort: null },
    tools,
  };
  // Devices this sign-in pushed out (the device limit): told once, on this device.
  if (!isGuest && c.var.session) {
    const signedOut = await takeSignedOutDevices(c.var.prisma, c.var.session.id);
    if (signedOut) body.signedOutDevices = signedOut;
  }
  return c.json(body);
});

/** PATCH /api/me/preferences { language?, defaultEffort? }: saved to the account (signed-in users). */
meRoutes.patch("/preferences", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw new ApiError(403, "forbidden", "Sign up free to save your settings.", { signupRequired: true });
  const parsed = UpdatePreferencesSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "bad_request", parsed.error.issues[0]?.message ?? "Invalid settings.");
  const data = parsed.data;
  await c.var.prisma.userPreference.upsert({
    where: { userId: user.id },
    create: { userId: user.id, language: data.language ?? null, defaultEffort: data.defaultEffort ?? null },
    update: {
      ...(data.language !== undefined ? { language: data.language } : {}),
      ...(data.defaultEffort !== undefined ? { defaultEffort: data.defaultEffort } : {}),
    },
  });
  return c.json(await preferencesOf(c.var.prisma, user.id));
});

/**
 * GET /api/me/usage: the Usage tab. The windows, this week's usage by effort, a forecast for the
 * weekly allowance at the current pace, and what the plan includes. Token numbers only when the plan
 * shows them.
 */
meRoutes.get("/usage", async (c) => {
  const user = needUser(c);
  const prisma = c.var.prisma;
  const now = new Date();
  const isGuest = Boolean(user.isAnonymous);
  const { plan, subscription } = await getActivePlan(prisma, user.id, now, { isGuest });
  const stored = await loadWindows(prisma, user.id);
  const showTokens = plan.usageDisplay === "TOKENS" || plan.usageDisplay === "BOTH";
  const hidden = plan.usageDisplay === "NONE"; // "Users see: None": no numbers, bars or forecast
  const weekly = windowStatuses(planLimitsFromWeekly(plan.weeklyTokens), stored, now).find((w) => w.kind === "WEEKLY")!;
  const since = weekly.isNew ? new Date(now.getTime() - 7 * 86_400_000) : weekly.startedAt;

  const [byEffortRows, models, included, tools, next] = await Promise.all([
    prisma.requestLog.groupBy({
      by: ["effort"],
      where: { userId: user.id, createdAt: { gte: since }, weightedTokens: { gt: 0 } },
      _sum: { weightedTokens: true },
    }),
    prisma.model.findMany({ where: { id: { in: [...EFFORT_IDS] } }, select: { id: true, displayName: true, usageMultiplier: true, enabled: true } }),
    prisma.planModel.findMany({ where: { planId: plan.id }, select: { modelId: true } }),
    toolStatuses(prisma, user.id, plan.id, isGuest, now),
    isGuest ? null : upcomingPass(prisma, user.id, now),
  ]);
  const has = new Set(included.map((i) => i.modelId));
  const nameOf = (id: string) => models.find((m) => m.id === id)?.displayName ?? id;

  // Forecast: the pace since the weekly window started, carried on to its reset.
  let forecast: UsageDetails["forecast"] = { status: "none", runsOutAt: null };
  if (!weekly.isNew && weekly.used > 0 && weekly.resetsAt) {
    const elapsed = Math.max(3_600_000, now.getTime() - weekly.startedAt.getTime());
    const perMs = weekly.used / elapsed;
    const projected = weekly.used + perMs * (weekly.resetsAt.getTime() - now.getTime());
    const runsOutAt = weekly.used >= weekly.limit ? now : new Date(now.getTime() + (weekly.limit - weekly.used) / perMs);
    forecast =
      projected > weekly.limit
        ? { status: "runs_out", runsOutAt: runsOutAt.toISOString() }
        : { status: projected > weekly.limit * 0.8 ? "tight" : "fine", runsOutAt: null };
  }

  const body: UsageDetails = {
    plan: { id: plan.id, name: plan.name, endsAt: subscription?.endsAt.toISOString() ?? null, priceBdt: plan.priceBdt },
    usageDisplay: plan.usageDisplay,
    windows: usageInfo(plan, stored, now),
    byEffort: (hidden ? [] : byEffortRows)
      .filter((r) => r.effort && r._sum.weightedTokens)
      .map((r) => ({
        effort: r.effort!,
        name: nameOf(r.effort!),
        percentOfWeekly: Math.round(((r._sum.weightedTokens ?? 0) / weekly.limit) * 1000) / 10,
        ...(showTokens ? { tokens: r._sum.weightedTokens ?? 0 } : {}),
      }))
      .sort((a, b) => b.percentOfWeekly - a.percentOfWeekly),
    forecast: hidden ? { status: "none", runsOutAt: null } : forecast,
    efforts: EFFORT_IDS.filter((id) => models.some((m) => m.id === id && m.enabled)).map((id) => ({
      id,
      name: nameOf(id),
      multiplier: models.find((m) => m.id === id)?.usageMultiplier ?? 1,
      included: has.has(id),
    })),
    features: { code: !isGuest && has.has(CODE_MODEL_ID), attachments: !isGuest && plan.attachments, images: has.has("vision") },
    upcoming: next ? { planId: next.plan.id, name: next.plan.name, startsAt: next.startsAt.toISOString(), endsAt: next.endsAt.toISOString() } : null,
    tools,
  };
  return c.json(body);
});
