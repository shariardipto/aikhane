/**
 * USD → BDT exchange rate from a free service, once a day. Provider costs are in USD and revenue
 * is in BDT; each day's costs are converted at that day's rate (the latest one on or before it).
 * Only the base currency is sent to these services: nothing about AiKhane or its users.
 */
import type { PrismaClient } from "@repo/db";
import { dateValue, dhakaDate } from "./time.ts";

interface RateResult {
  rate: number;
  /** Dhaka date the rate is for. */
  date: string;
  source: string;
}

const SOURCES: Array<{ name: string; fetch(f: typeof fetch): Promise<RateResult | null> }> = [
  {
    name: "ExchangeRate-API (open.er-api.com)",
    async fetch(f) {
      const res = await f("https://open.er-api.com/v6/latest/USD", { headers: { accept: "application/json" } });
      if (!res.ok) return null;
      const body = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_unix?: number };
      const rate = body.rates?.BDT;
      if (body.result !== "success" || typeof rate !== "number" || !(rate > 0)) return null;
      const at = body.time_last_update_unix ? new Date(body.time_last_update_unix * 1000) : new Date();
      return { rate, date: dhakaDate(at), source: "ExchangeRate-API (open.er-api.com)" };
    },
  },
  {
    name: "Currency API (jsDelivr)",
    async fetch(f) {
      const res = await f("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json");
      if (!res.ok) return null;
      const body = (await res.json()) as { date?: string; usd?: Record<string, number> };
      const rate = body.usd?.bdt;
      if (typeof rate !== "number" || !(rate > 0)) return null;
      return { rate, date: body.date ?? dhakaDate(new Date()), source: "Currency API (fawazahmed0, via jsDelivr)" };
    },
  },
];

/** Fetches today's rate (first source that answers) and saves it. */
export async function refreshExchangeRate(prisma: PrismaClient, f: typeof fetch = fetch): Promise<RateResult | null> {
  for (const source of SOURCES) {
    try {
      const result = await source.fetch(f);
      if (!result) continue;
      await prisma.exchangeRate.upsert({
        where: { date: dateValue(result.date) },
        create: { date: dateValue(result.date), usdToBdt: result.rate, source: result.source },
        update: { usdToBdt: result.rate, source: result.source, fetchedAt: new Date() },
      });
      return result;
    } catch (err) {
      console.warn(`exchange rate: ${source.name} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return null;
}

/** Refreshes the rate when the newest one was fetched more than `maxAgeMs` ago. */
export async function ensureExchangeRate(prisma: PrismaClient, maxAgeMs = 20 * 3_600_000, now = new Date(), f: typeof fetch = fetch) {
  const latest = await prisma.exchangeRate.findFirst({ orderBy: { date: "desc" } });
  if (latest && now.getTime() - latest.fetchedAt.getTime() < maxAgeMs) return latest;
  await refreshExchangeRate(prisma, f);
  return prisma.exchangeRate.findFirst({ orderBy: { date: "desc" } });
}

export interface RateBook {
  /** USD→BDT for a Dhaka date: the latest rate on or before it, else the earliest known. */
  on(day: string): number | null;
  latest: { date: string; rate: number; source: string; fetchedAt: string } | null;
}

export async function loadRates(prisma: PrismaClient): Promise<RateBook> {
  const rows = await prisma.exchangeRate.findMany({ orderBy: { date: "asc" } });
  const list = rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), rate: Number(r.usdToBdt), source: r.source, fetchedAt: r.fetchedAt.toISOString() }));
  return {
    on(day) {
      if (!list.length) return null;
      let found = list[0]!.rate;
      for (const r of list) {
        if (r.date <= day) found = r.rate;
        else break;
      }
      return found;
    },
    latest: list.at(-1) ?? null,
  };
}
