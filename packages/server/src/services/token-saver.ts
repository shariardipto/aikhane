/**
 * The token saver's settings (Dashboard → Tokens & capacity → Token saver):
 *   mode       OFF: nothing measured or changed · MEASURE: every message is sent as before, and what ON would
 *              have sent is measured · ON: the trimmed request is sent (see optimizeMessages in @repo/core)
 *   summaries  ON only: a long chat's older part is replaced by a short running summary (one short call to
 *              a Fast model after the reply, never charged to the user)
 *   budgets    tokens of earlier messages per category, and of earlier attachments' text
 * Starts in MEASURE, so nothing changes until the admin has seen the numbers.
 */
import type { PrismaClient } from "@repo/db";
import type { OptimizerMode } from "@repo/core";

const KEY = "tokenSaver";
export const BUDGET_CATEGORIES = ["FAST", "SMART", "EXPERT", "CODING", "GUEST", "VISION"] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];

export interface TokenSaverSettings {
  mode: OptimizerMode;
  summaries: boolean;
  /** Tokens of earlier messages each category sends. */
  historyBudget: Record<BudgetCategory, number>;
  /** Tokens of the text of files attached to earlier messages. */
  fileBudget: number;
}

export const DEFAULT_TOKEN_SAVER: TokenSaverSettings = {
  mode: "MEASURE",
  summaries: true,
  historyBudget: { FAST: 6_000, SMART: 12_000, EXPERT: 20_000, CODING: 24_000, GUEST: 4_000, VISION: 8_000 },
  fileBudget: 4_000,
};
/** Budgets outside this range are clamped (below it a chat would forget too much). */
export const BUDGET_MIN = 1_000;
export const BUDGET_MAX = 200_000;

const clamp = (n: unknown, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(BUDGET_MAX, Math.max(BUDGET_MIN, Math.round(n))) : fallback;

/** Stored settings with defaults filled in and values kept in range. */
export function withTokenSaverDefaults(raw: unknown): TokenSaverSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<TokenSaverSettings>;
  const d = DEFAULT_TOKEN_SAVER;
  const budgets = (v.historyBudget ?? {}) as Partial<Record<BudgetCategory, unknown>>;
  return {
    mode: v.mode === "OFF" || v.mode === "MEASURE" || v.mode === "ON" ? v.mode : d.mode,
    summaries: typeof v.summaries === "boolean" ? v.summaries : d.summaries,
    historyBudget: Object.fromEntries(BUDGET_CATEGORIES.map((c) => [c, clamp(budgets[c], d.historyBudget[c])])) as Record<BudgetCategory, number>,
    fileBudget: clamp(v.fileBudget, d.fileBudget),
  };
}

// Read on every message: kept for a short while, so a chat doesn't wait on the database for it.
let cached: { at: number; value: TokenSaverSettings } | null = null;
const CACHE_MS = 30_000;

export async function getTokenSaverSettings(prisma: PrismaClient, now = Date.now()): Promise<TokenSaverSettings> {
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const value = withTokenSaverDefaults(row?.value);
  cached = { at: now, value };
  return value;
}

export async function saveTokenSaverSettings(prisma: PrismaClient, raw: unknown): Promise<TokenSaverSettings> {
  const value = withTokenSaverDefaults(raw);
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value: { ...value } }, update: { value: { ...value } } });
  cached = null;
  return value;
}

/** The history budget for a category (unknown categories use Fast's). */
export const historyBudgetFor = (s: TokenSaverSettings, category: string | null | undefined) =>
  s.historyBudget[(BUDGET_CATEGORIES as readonly string[]).includes(category ?? "") ? (category as BudgetCategory) : "FAST"];
