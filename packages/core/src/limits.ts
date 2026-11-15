/**
 * Usage allowances: a 5-hour window and a weekly window, counted in weighted tokens
 * ((input + output tokens) × the effort's multiplier: Fast 1×, Smart 2×, Expert 3×, Code 4× by default).
 *
 * A window starts with the user's first message and lasts a fixed time, like Claude's limits; when it
 * ends, the next message starts a fresh one. The 5-hour limit is the weekly allowance spread evenly over
 * the week: weekly ÷ 7 days ÷ 24 hours × 5 hours = weekly ÷ 33.6 (1,000 a week → 30 per 5 hours). A
 * message is allowed while both windows have room left; a reply that runs past the limit is never cut
 * off, but the next message waits for the reset.
 */

export type WindowKind = "FIVE_HOUR" | "WEEKLY";

export const WINDOW_MS: Record<WindowKind, number> = {
  FIVE_HOUR: 5 * 60 * 60 * 1000,
  WEEKLY: 7 * 24 * 60 * 60 * 1000,
};

/** Weighted tokens allowed per window. */
export type PlanLimits = Record<WindowKind, number>;

/** Hours in a week, and in one 5-hour window. */
const WEEK_HOURS = 7 * 24;
const WINDOW_HOURS = 5;

/** The 5-hour limit: the weekly allowance spread evenly, weekly ÷ 7 ÷ 24 × 5 (= weekly ÷ 33.6), rounded. */
export function fiveHourTokens(weeklyTokens: number): number {
  return Math.max(1, Math.round((weeklyTokens * WINDOW_HOURS) / WEEK_HOURS));
}

/** A plan's limits from its weekly allowance. */
export function planLimitsFromWeekly(weeklyTokens: number): PlanLimits {
  return { FIVE_HOUR: fiveHourTokens(weeklyTokens), WEEKLY: Math.max(1, weeklyTokens) };
}

/** What a message takes from the allowance. */
export function weightedTokens(inputTokens: number, outputTokens: number, multiplier: number): number {
  return Math.max(0, Math.round((Math.max(0, inputTokens) + Math.max(0, outputTokens)) * Math.max(1, multiplier)));
}

export interface StoredWindow {
  kind: WindowKind;
  startedAt: Date;
  tokensUsed: number;
}

export interface WindowStatus {
  kind: WindowKind;
  limit: number;
  used: number;
  /** When the current window was started (or would start, if new). */
  startedAt: Date;
  /** null if no message has started this window yet. */
  resetsAt: Date | null;
  /** True when there was no active window, so the next charge starts a new one. */
  isNew: boolean;
}

export function windowStatus(kind: WindowKind, limit: number, stored: StoredWindow | undefined, now: Date): WindowStatus {
  const active = stored && now.getTime() < stored.startedAt.getTime() + WINDOW_MS[kind];
  if (active) {
    return {
      kind,
      limit,
      used: stored.tokensUsed,
      startedAt: stored.startedAt,
      resetsAt: new Date(stored.startedAt.getTime() + WINDOW_MS[kind]),
      isNew: false,
    };
  }
  return { kind, limit, used: 0, startedAt: now, resetsAt: null, isNew: true };
}

export function windowStatuses(limits: PlanLimits, stored: readonly StoredWindow[], now: Date): WindowStatus[] {
  return (Object.keys(WINDOW_MS) as WindowKind[]).map((kind) =>
    windowStatus(
      kind,
      limits[kind],
      stored.find((w) => w.kind === kind),
      now,
    ),
  );
}

/** Share of a window used, 0–100 (rounded; 100 once it's used up). */
export function percentUsed(w: { used: number; limit: number }): number {
  if (w.limit <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((w.used / w.limit) * 100)));
}

export type Allowance = { allowed: true; windows: WindowStatus[] } | { allowed: false; windows: WindowStatus[]; blockedBy: WindowStatus };

/** Is there room left in both windows? (The window that's furthest over blocks.) */
export function checkAllowance(limits: PlanLimits, stored: readonly StoredWindow[], now: Date): Allowance {
  const windows = windowStatuses(limits, stored, now);
  const full = windows.filter((w) => w.used >= w.limit);
  if (!full.length) return { allowed: true, windows };
  // When both are full, the one that resets last is the one that matters.
  const blockedBy = full.reduce((a, b) => ((b.resetsAt?.getTime() ?? 0) > (a.resetsAt?.getTime() ?? 0) ? b : a));
  return { allowed: false, windows, blockedBy };
}
