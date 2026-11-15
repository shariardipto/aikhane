/**
 * Reporting time: every day boundary in analytics is Dhaka midnight (UTC+6, no daylight saving),
 * so "Today" in the dashboard matches the admin's clock. Hours are the same in UTC and Dhaka.
 */
export const REPORT_TIME_ZONE = "Asia/Dhaka";
export const DHAKA_OFFSET_MS = 6 * 3_600_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS_ = 86_400_000;

/** Start of the Dhaka day containing `t`, as an instant. */
export function dhakaDayStart(t: Date): Date {
  return new Date(Math.floor((t.getTime() + DHAKA_OFFSET_MS) / DAY_MS_) * DAY_MS_ - DHAKA_OFFSET_MS);
}

/** "2026-11-11": the Dhaka calendar date of `t`. */
export function dhakaDate(t: Date): string {
  return new Date(t.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/** A calendar date as stored in @db.Date columns (midnight UTC of that date). */
export function dateValue(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The Dhaka day that starts at this instant… as a date string. */
export function dayOfStart(start: Date): string {
  return dhakaDate(start);
}

/** Instant where a Dhaka calendar date starts. */
export function dhakaDateStart(day: string): Date {
  return new Date(dateValue(day).getTime() - DHAKA_OFFSET_MS);
}

export function floorHour(t: Date): Date {
  return new Date(Math.floor(t.getTime() / HOUR_MS) * HOUR_MS);
}

/** Every Dhaka date from `from` to `to` inclusive. */
export function dhakaDatesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = dateValue(from).getTime(); t <= dateValue(to).getTime(); t += DAY_MS_) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
