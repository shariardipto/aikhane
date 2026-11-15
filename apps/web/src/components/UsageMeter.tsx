import type { UsageDisplay, UsageWindowInfo } from "@repo/shared";
import { fmtUntil } from "../lib/format.ts";
import { useI18n, type Lang, type MessageKey } from "../lib/i18n.tsx";
import { PixelMeter } from "./pixel.tsx";

const WINDOW_LABEL: Record<UsageWindowInfo["kind"], MessageKey> = { FIVE_HOUR: "usage5h", WEEKLY: "usageWeekly" };

/** The window that's closest to running out is the one to show. */
export function tightestWindow(usage: UsageWindowInfo[]): UsageWindowInfo | null {
  return usage.reduce<UsageWindowInfo | null>((best, w) => (!best || w.percentUsed > best.percentUsed ? w : best), null);
}

/** 35,000 → "35K" (Bangla digits in Bangla). */
export function fmtTokens(n: number, lang: Lang): string {
  return new Intl.NumberFormat(lang === "bn" ? "bn-BD" : "en", { notation: "compact", maximumFractionDigits: 1 }).format(Math.max(0, n));
}

/** "65% used · 35% left", "35K tokens left", or both, as the user's plan shows it. */
export function usageText(w: UsageWindowInfo, display: UsageDisplay, t: ReturnType<typeof useI18n>["t"], lang: Lang): string {
  const left = w.used !== undefined && w.limit !== undefined ? fmtTokens(w.limit - w.used, lang) : null;
  if (display === "TOKENS" && left) return t("tokensLeft", { n: left });
  if (display === "BOTH" && left) return t("percentUsedTokensLeft", { used: w.percentUsed, n: left });
  return t("percentUsedLeft", { used: w.percentUsed, left: 100 - w.percentUsed });
}

/** The 5-hour and weekly bars, as the plan shows them (percent, tokens or both). */
export function UsageMeter({ usage, display, compact }: { usage: UsageWindowInfo[]; display: UsageDisplay; compact?: boolean }) {
  const { t, lang } = useI18n();
  const windows = compact ? [tightestWindow(usage)].filter((w): w is UsageWindowInfo => Boolean(w)) : usage;
  return (
    <div className="flex flex-col gap-3">
      {windows.map((w) => (
        <div key={w.kind} className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="caps text-ink-2">{t(WINDOW_LABEL[w.kind])}</span>
            <span className="caps text-ink">{usageText(w, display, t, lang)}</span>
          </div>
          <PixelMeter used={w.percentUsed} limit={100} />
          <span className="caps text-muted">{w.resetsAt ? t("resetsIn", { time: fmtUntil(w.resetsAt, lang) }) : t("startsNext")}</span>
        </div>
      ))}
    </div>
  );
}
