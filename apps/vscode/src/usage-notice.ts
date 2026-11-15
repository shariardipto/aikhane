/**
 * The usage notice above the message box. Nothing while there's room; when 10% or less of the 5-hour or weekly limit
 * is left, "8% of your 5-hour limit left" and, once used up, "You've reached your weekly limit", each with a live
 * countdown to the reset and its time. Pure, so the panel and the tests share it.
 */
import type { UsageWindow } from "./protocol.ts";

/** Percent used from which the notice shows: 10% or less left. */
export const WARN_AT = 90;

export interface UsageNotice {
  kind: UsageWindow["kind"];
  reached: boolean;
  /** Percent left, 1–10 while not used up. */
  left: number;
  resetsAt: string | null;
}

const at = (iso: string | null) => (iso ? Date.parse(iso) : 0);

/** The limit to talk about: a used-up one (the one that frees up last), else the one closest to running out. */
export function usageNotice(usage: UsageWindow[]): UsageNotice | null {
  const low = usage.filter((w) => w.percentUsed >= WARN_AT);
  if (!low.length) return null;
  const used = low.filter((w) => w.percentUsed >= 100);
  const pick = used.length
    ? used.reduce((a, b) => (at(b.resetsAt) > at(a.resetsAt) ? b : a))
    : low.reduce((a, b) => (b.percentUsed > a.percentUsed || (b.percentUsed === a.percentUsed && b.kind === "WEEKLY") ? b : a));
  const reached = pick.percentUsed >= 100;
  return { kind: pick.kind, reached, left: reached ? 0 : Math.max(1, Math.round(100 - pick.percentUsed)), resetsAt: pick.resetsAt };
}

export function noticeTitle(n: UsageNotice): string {
  const limit = n.kind === "WEEKLY" ? "weekly" : "5-hour";
  return n.reached ? `You've reached your ${limit} limit` : `${n.left}% of your ${limit} limit left`;
}

/** 2d 4h · 1h 24m · 24m 05s · 42s */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

/** "3:40 PM" today, "Tue 9:00 AM" on another day. */
export function resetClock(iso: string, now: number): string {
  const when = new Date(iso);
  const today = when.toDateString() === new Date(now).toDateString();
  return when.toLocaleString(undefined, today ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** "Resets in 1h 24m · 3:40 PM"; "Resetting…" once the time has come; "" without a time. */
export function resetLine(n: UsageNotice, now: number): string {
  if (!n.resetsAt) return "";
  const ms = at(n.resetsAt) - now;
  return ms <= 0 ? "Resetting…" : `Resets in ${countdown(ms)} · ${resetClock(n.resetsAt, now)}`;
}
