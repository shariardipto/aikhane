const intFmt = new Intl.NumberFormat("en-US");
const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const fmtInt = (n: number) => intFmt.format(n);

/** 1,284 / 12.9K / 4.2M: full under 10,000, compact above. */
export const fmtCompact = (n: number) => (Math.abs(n) < 10_000 ? intFmt.format(n) : compactFmt.format(n));

/** Micro-dollars to "$1.23" (more decimals for tiny amounts). */
export function fmtUsd(micros: number): string {
  const usd = micros / 1_000_000;
  if (usd === 0) return "$0";
  if (Math.abs(usd) < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A request's usage: weighted tokens (tokens × effort), or the old per-message units; "–" for none. */
export const fmtUsage = (weightedTokens: number | null, units: number) =>
  weightedTokens !== null ? fmtInt(weightedTokens) : units ? `${fmtInt(units)} unit${units === 1 ? "" : "s"}` : "–";

export const fmtBdt = (n: number) => `৳${n.toLocaleString("en-IN")}`;

export function fmtMs(ms: number | null): string {
  if (ms === null) return "–";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function fmtDateTime(iso: string | null): string {
  if (!iso) return "–";
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "–";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** "5 min ago" / "in 2 h" */
export function fmtRelative(iso: string | null, now = Date.now()): string {
  if (!iso) return "never";
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const units: Array<[number, string]> = [
    [86_400_000, "d"],
    [3_600_000, "h"],
    [60_000, "min"],
  ];
  for (const [size, unit] of units) {
    if (abs >= size) {
      const n = Math.floor(abs / size);
      return diff < 0 ? `${n} ${unit} ago` : `in ${n} ${unit}`;
    }
  }
  return diff < 0 ? "just now" : "in under a minute";
}

export const WINDOW_LABEL = { FIVE_HOUR: "5-hour", WEEKLY: "Weekly" } as const;
