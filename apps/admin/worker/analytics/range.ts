/**
 * Date ranges, buckets and filters for the dashboard. Pure functions (tested in range.test.ts).
 * All day boundaries are Dhaka midnight; buckets are labelled in Dhaka time.
 */
import type { Grain, RangeInfo, RangePreset } from "../../shared/analytics.ts";

export const DHAKA_MS = 6 * 3_600_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export interface Range {
  preset: RangePreset;
  from: Date;
  to: Date;
  grain: Grain;
  previous: { from: Date; to: Date } | null;
}

export interface Filters {
  plan?: string;
  provider?: string;
  key?: string;
  model?: string;
}

const dayStart = (t: number) => Math.floor((t + DHAKA_MS) / DAY) * DAY - DHAKA_MS;
/** Dhaka calendar date of an instant. */
export const dhakaDay = (t: Date | number) => new Date((typeof t === "number" ? t : t.getTime()) + DHAKA_MS).toISOString().slice(0, 10);
/** Instant a Dhaka date starts. */
export const dhakaStart = (date: string) => new Date(`${date}T00:00:00.000Z`).getTime() - DHAKA_MS;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function autoGrain(from: Date, to: Date): Grain {
  const span = to.getTime() - from.getTime();
  if (span <= 2 * DAY) return "hour";
  if (span <= 92 * DAY) return "day";
  if (span <= 400 * DAY) return "week";
  return "month";
}

/** Reads ?range=&from=&to=&grain=&compare= (dates are Dhaka calendar dates for custom ranges). */
export function parseRange(q: Record<string, string | undefined>, now = new Date()): Range {
  const preset = (["today", "yesterday", "7d", "30d", "month", "custom"].includes(q.range ?? "") ? q.range : "7d") as RangePreset;
  const today = dayStart(now.getTime());
  let from: number;
  let to = now.getTime();
  switch (preset) {
    case "today":
      from = today;
      break;
    case "yesterday":
      from = today - DAY;
      to = today;
      break;
    case "30d":
      from = today - 29 * DAY;
      break;
    case "month": {
      const d = dhakaDay(now);
      from = dhakaStart(`${d.slice(0, 7)}-01`);
      break;
    }
    case "custom": {
      const a = DATE_RE.test(q.from ?? "") ? dhakaStart(q.from!) : today - 6 * DAY;
      const b = DATE_RE.test(q.to ?? "") ? dhakaStart(q.to!) + DAY : today + DAY;
      from = Math.min(a, b - DAY);
      to = Math.min(Math.max(b, from + DAY), now.getTime());
      // Cap at ~3 years.
      from = Math.max(from, to - 1100 * DAY);
      break;
    }
    default:
      from = today - 6 * DAY;
  }
  if (to <= from) to = from + HOUR;
  const fromDate = new Date(from);
  const toDate = new Date(to);
  const grain = (["hour", "day", "week", "month"].includes(q.grain ?? "") ? q.grain : autoGrain(fromDate, toDate)) as Grain;
  // Previous period: same length just before. "Today so far" compares with yesterday up to the same time.
  const span = to - from;
  let previous: Range["previous"] = null;
  if (q.compare !== "0") {
    previous =
      preset === "today"
        ? { from: new Date(from - DAY), to: new Date(from - DAY + span) }
        : preset === "yesterday"
          ? { from: new Date(from - DAY), to: new Date(from) }
          : { from: new Date(from - span), to: new Date(from) };
  }
  return { preset, from: fromDate, to: toDate, grain: grain === "hour" && span > 31 * DAY ? "day" : grain, previous };
}

const fmtDate = (t: number, opts: Intl.DateTimeFormatOptions) => new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", ...opts });

export function rangeLabel(from: Date, to: Date): string {
  const a = dhakaDay(from);
  const b = dhakaDay(to.getTime() - 1);
  const d = (s: string) => fmtDate(dhakaStart(s) + DHAKA_MS / 2, { day: "numeric", month: "short", year: "numeric" });
  return a === b ? d(a) : `${d(a)} – ${d(b)}`;
}

export function rangeInfo(r: Range): RangeInfo {
  return {
    preset: r.preset,
    from: r.from.toISOString(),
    to: r.to.toISOString(),
    fromDate: dhakaDay(r.from),
    toDate: dhakaDay(r.to.getTime() - 1),
    label: rangeLabel(r.from, r.to),
    grain: r.grain,
    previous: r.previous ? { from: r.previous.from.toISOString(), to: r.previous.to.toISOString(), label: rangeLabel(r.previous.from, r.previous.to) } : null,
    timeZone: "Asia/Dhaka",
  };
}

/** Bucket starts covering [from, to) at a grain, in Dhaka time. Weeks start on Saturday (Bangladesh). */
export function buckets(from: Date, to: Date, grain: Grain): number[] {
  const out: number[] = [];
  let t = bucketStart(from.getTime(), grain);
  while (t < to.getTime() && out.length < 2000) {
    out.push(t);
    t = nextBucket(t, grain);
  }
  return out;
}

export function bucketStart(t: number, grain: Grain): number {
  if (grain === "hour") return Math.floor(t / HOUR) * HOUR;
  const day = dayStart(t);
  if (grain === "day") return day;
  if (grain === "week") {
    const weekday = new Date(day + DHAKA_MS).getUTCDay(); // 0 = Sunday
    return day - ((weekday + 1) % 7) * DAY; // back to Saturday
  }
  const d = dhakaDay(t);
  return dhakaStart(`${d.slice(0, 7)}-01`);
}

function nextBucket(t: number, grain: Grain): number {
  if (grain === "hour") return t + HOUR;
  if (grain === "day") return t + DAY;
  if (grain === "week") return t + 7 * DAY;
  const d = dhakaDay(t);
  const [y, m] = [Number(d.slice(0, 4)), Number(d.slice(5, 7))];
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return dhakaStart(next);
}

export function bucketLabels(t: number, grain: Grain): { label: string; fullLabel: string } {
  if (grain === "hour") {
    const time = fmtDate(t, { hour: "2-digit", minute: "2-digit", hour12: false });
    const end = fmtDate(t + HOUR, { hour: "2-digit", minute: "2-digit", hour12: false });
    return { label: time, fullLabel: `${fmtDate(t, { day: "numeric", month: "short" })}, ${time}–${end}` };
  }
  if (grain === "day")
    return {
      label: fmtDate(t + DHAKA_MS, { day: "numeric", month: "short" }),
      fullLabel: fmtDate(t + DHAKA_MS, { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
    };
  if (grain === "week")
    return {
      label: fmtDate(t + DHAKA_MS, { day: "numeric", month: "short" }),
      fullLabel: `Week from ${fmtDate(t + DHAKA_MS, { day: "numeric", month: "short", year: "numeric" })}`,
    };
  return { label: fmtDate(t + DHAKA_MS, { month: "short" }), fullLabel: fmtDate(t + DHAKA_MS, { month: "long", year: "numeric" }) };
}

export function parseFilters(q: Record<string, string | undefined>): Filters {
  const clean = (v?: string) => (v && v.length <= 200 ? v : undefined);
  return { plan: clean(q.plan), provider: clean(q.provider), key: clean(q.key), model: clean(q.model) };
}

/** Approximate percentile from bucket counts (linear inside the bucket). */
export function percentile(hist: number[], edges: readonly number[], p: number): number | null {
  const total = hist.reduce((s, n) => s + n, 0);
  if (!total) return null;
  const target = p * total;
  let seen = 0;
  for (let i = 0; i < hist.length; i++) {
    const n = hist[i] ?? 0;
    if (seen + n >= target && n > 0) {
      const lower = i === 0 ? 0 : edges[i - 1]!;
      const upper = i < edges.length ? edges[i]! : lower * 2;
      return Math.round(lower + ((target - seen) / n) * (upper - lower));
    }
    seen += n;
  }
  return edges.at(-1)! * 2;
}

/** Part of a pass's price earned inside [from, to): the price spread evenly over the pass's days. */
export function earnedShare(amount: number, start: Date, end: Date, from: Date, to: Date): number {
  const length = end.getTime() - start.getTime();
  if (length <= 0) return start >= from && start < to ? amount : 0;
  const overlap = Math.min(end.getTime(), to.getTime()) - Math.max(start.getTime(), from.getTime());
  return overlap > 0 ? (amount * overlap) / length : 0;
}
