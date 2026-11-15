/** Converts database rows into the shapes in shared/types.ts. Never includes encrypted keys. */
import { DAY_MS } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import type { AdminKey, AdminLog, AdminPayment, KeyCounts, KeyHealth } from "../shared/types.ts";

interface KeyRow {
  id: string;
  label: string;
  keyHint: string;
  status: "ACTIVE" | "DISABLED" | "INVALID";
  weight: number;
  dailyRequestLimit: number | null;
  dayStartedAt: Date | null;
  dayRequests: number;
  cooldownUntil: Date | null;
  consecutiveFailures: number;
  lastError: string | null;
  lastUsedAt: Date | null;
  totalRequests: number;
  totalTokens: bigint;
  createdAt: Date;
  keyless: boolean;
  modelCount: number;
  lastSyncedAt: Date | null;
  lastSyncError: string | null;
  dailyTokenLimit: number | null;
  monthlyTokenLimit: number | null;
  unlimited: boolean;
  quotaGroup: string | null;
}

export function keyHealth(k: { status: string; cooldownUntil: Date | null }, now: Date): KeyHealth {
  if (k.status === "INVALID") return "invalid";
  if (k.status === "DISABLED") return "disabled";
  return k.cooldownUntil && k.cooldownUntil > now ? "resting" : "active";
}

export function countKeys(keys: Array<{ status: string; cooldownUntil: Date | null }>, now: Date): KeyCounts {
  const counts: KeyCounts = { active: 0, resting: 0, invalid: 0, disabled: 0 };
  for (const k of keys) counts[keyHealth(k, now)]++;
  return counts;
}

/** `instance` is the key's number within its provider (oldest first): "OpenRouter 1", "OpenRouter 2"… */
export function toAdminKey(k: KeyRow, now: Date, instance: number): AdminKey {
  const dayActive = k.dayStartedAt && now.getTime() - k.dayStartedAt.getTime() < DAY_MS;
  return {
    id: k.id,
    label: k.label,
    keyHint: k.keyless ? "no key" : k.keyHint,
    instance,
    keyless: k.keyless,
    modelCount: k.modelCount,
    lastSyncedAt: k.lastSyncedAt?.toISOString() ?? null,
    lastSyncError: k.lastSyncError,
    status: k.status,
    health: keyHealth(k, now),
    weight: k.weight,
    dailyRequestLimit: k.dailyRequestLimit,
    dailyTokenLimit: k.dailyTokenLimit,
    monthlyTokenLimit: k.monthlyTokenLimit,
    unlimited: k.unlimited,
    quotaGroup: k.quotaGroup,
    dayRequests: dayActive ? k.dayRequests : 0,
    cooldownUntil: k.cooldownUntil && k.cooldownUntil > now ? k.cooldownUntil.toISOString() : null,
    consecutiveFailures: k.consecutiveFailures,
    lastError: k.lastError,
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    totalRequests: k.totalRequests,
    totalTokens: Number(k.totalTokens),
    createdAt: k.createdAt.toISOString(),
  };
}

export function toAdminLog(
  r: {
    id: string;
    createdAt: Date;
    userId: string;
    modelId: string;
    premium: boolean;
    providerId: string | null;
    providerKeyId: string | null;
    upstreamModel: string | null;
    answeredBy: "MODEL" | "IDENTITY";
    identityQuestion: boolean;
    tool: string | null;
    toolSource: string | null;
    language: string | null;
    banglaBroken: boolean | null;
    draftUpstreamModel: string | null;
    readerUpstreamModel: string | null;
    mode: "CHAT" | "CODE" | null;
    incognito: boolean;
    status: "OK" | "ERROR" | "ABORTED";
    errorCode: string | null;
    attempts: number;
    inputTokens: number;
    outputTokens: number;
    units: number;
    weightedTokens: number | null;
    effort: string | null;
    multiplier: number | null;
    costMicros: number;
    latencyMs: number;
    ttftMs: number | null;
  },
  names: Names,
): AdminLog {
  const user = names.user(r.userId);
  return {
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    user: { id: user.id, email: user.email },
    modelId: r.modelId,
    premium: r.premium,
    providerId: r.providerId,
    keyLabel: r.providerKeyId ? (names.keys.get(r.providerKeyId) ?? "Deleted connection") : null,
    identityReply: r.answeredBy === "IDENTITY",
    identityQuestion: r.identityQuestion,
    tool: r.tool,
    toolSource: r.toolSource,
    language: r.language,
    banglaBroken: r.banglaBroken,
    draftUpstreamModel: r.draftUpstreamModel,
    readerUpstreamModel: r.readerUpstreamModel,
    mode: r.mode,
    incognito: r.incognito,
    upstreamModel: r.upstreamModel,
    status: r.status,
    errorCode: r.errorCode,
    attempts: r.attempts,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    units: r.units,
    weightedTokens: r.weightedTokens,
    effort: r.effort,
    multiplier: r.multiplier,
    costMicros: r.costMicros,
    latencyMs: r.latencyMs,
    ttftMs: r.ttftMs,
  };
}

/** Names for rows that keep only ids (request logs, payments): deleted accounts and keys still read sensibly. */
export interface Names {
  user(id: string): { id: string; email: string; name: string };
  keys: Map<string, string>;
}

const DELETED_USER = "Deleted account";

export async function lookupNames(prisma: PrismaClient, rows: Array<{ userId: string; providerKeyId?: string | null }>): Promise<Names> {
  const userIds = [...new Set(rows.map((r) => r.userId))];
  const keyIds = [...new Set(rows.map((r) => r.providerKeyId).filter((k): k is string => Boolean(k)))];
  const [users, keys, archived] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, name: true } }) : [],
    keyIds.length ? prisma.providerKey.findMany({ where: { id: { in: keyIds } }, select: { id: true, label: true } }) : [],
    keyIds.length ? prisma.archivedConnection.findMany({ where: { keyId: { in: keyIds } }, select: { keyId: true, label: true } }) : [],
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  return {
    user: (id) => byId.get(id) ?? { id, email: DELETED_USER, name: DELETED_USER },
    keys: new Map([...archived.map((a) => [a.keyId, `${a.label} (deleted)`] as const), ...keys.map((k) => [k.id, k.label] as const)]),
  };
}

export function toAdminPayment(
  p: {
    id: string;
    createdAt: Date;
    userId: string;
    kind: "PLAN" | "TOPUP";
    planId: string | null;
    plan: { name: string } | null;
    method: AdminPayment["method"];
    amountBdt: number;
    transactionId: string;
    senderNumber: string | null;
    status: AdminPayment["status"];
    note: string | null;
    reviewedAt: Date | null;
    reviewedBy: string | null;
    refundBdt: number | null;
    refundedAt: Date | null;
  },
  reviewerEmails: Map<string, string>,
  names: Names,
): AdminPayment {
  return {
    id: p.id,
    createdAt: p.createdAt.toISOString(),
    user: names.user(p.userId),
    kind: p.kind,
    planId: p.planId,
    planName: p.plan?.name ?? null,
    method: p.method,
    amountBdt: p.amountBdt,
    transactionId: p.transactionId,
    senderNumber: p.senderNumber,
    status: p.status,
    note: p.note,
    reviewedAt: p.reviewedAt?.toISOString() ?? null,
    reviewedBy: p.reviewedBy ? (reviewerEmails.get(p.reviewedBy) ?? p.reviewedBy) : null,
    refundBdt: p.refundBdt,
    refundedAt: p.refundedAt?.toISOString() ?? null,
  };
}

export const PAYMENT_INCLUDE = {
  plan: { select: { name: true } },
} as const;

/** Cursor pagination helper: fetch one extra row to know whether there's a next page. */
export function paginate<T extends { id: string }>(rows: T[], pageSize: number) {
  const items = rows.slice(0, pageSize);
  return { items, nextCursor: rows.length > pageSize ? (items.at(-1)?.id ?? null) : null };
}
