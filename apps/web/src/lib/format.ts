import type { Lang } from "./i18n.tsx";

export const fmtBdt = (n: number) => `৳${n.toLocaleString("en-IN")}`;

export function fmtUsd(micros: number): string {
  const usd = micros / 1_000_000;
  return `$${usd.toFixed(usd >= 10 || Number.isInteger(usd) ? 0 : 2)}`;
}

/** "3h 20m" / "৩ ঘ ২০ মি" until a moment. */
export function fmtUntil(iso: string, lang: Lang, now = Date.now()): string {
  const ms = Math.max(0, new Date(iso).getTime() - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.max(1, Math.floor((ms % 3_600_000) / 60_000));
  if (lang === "bn") return d ? `${d} দিন ${h} ঘণ্টা` : h ? `${h} ঘণ্টা ${m} মিনিট` : `${m} মিনিট`;
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export function fmtDate(iso: string, lang: Lang): string {
  return new Date(iso).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Groups items by Today / Yesterday / Earlier using their updatedAt. */
export function dayBucket(iso: string, now = new Date()): "today" | "yesterday" | "earlier" {
  const d = new Date(iso);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= start) return "today";
  if (d.getTime() >= start - 86_400_000) return "yesterday";
  return "earlier";
}

/**
 * Model families for short summaries: "Claude Opus 5.5" → "Claude", "GPT-6.1 Sol" → "GPT", "Qwen3 235B" → "Qwen".
 * Keeps first-seen order and drops duplicates and dev-only models.
 */
export function modelFamilies(names: string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    if (name.includes("(dev)")) continue;
    const family = name.split(" ")[0]!.replace(/-?[\d.]+$/, "");
    if (family && !out.includes(family)) out.push(family);
  }
  return out;
}
