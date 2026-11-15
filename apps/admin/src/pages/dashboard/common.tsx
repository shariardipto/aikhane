/** Pieces shared by the dashboard tabs. */
import { useQuery } from "@tanstack/react-query";
import { AlertOctagon, AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, Info, Minus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { AlertItem, HealthLevel, Kpi, Level, Severity } from "../../../shared/analytics.ts";
import { Sparkline } from "../../components/charts.tsx";
import { Button, cx, Status } from "../../components/ui.tsx";
import { api, useAction } from "../../lib/api.ts";
import { fmtCompact, fmtRelative } from "../../lib/format.ts";

// ── State in the URL (bookmarkable) ──

export const PARAM_KEYS = ["range", "from", "to", "compare", "plan", "provider", "key", "model", "grain", "metric"] as const;

export function useDashboardParams() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === "") next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );
  /** Query string for the API: only the analytics parameters. */
  const query = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams();
    for (const k of PARAM_KEYS) if (params.get(k)) q.set(k, params.get(k)!);
    if (!q.get("range")) q.set("range", "7d");
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    return q.toString();
  };
  return { get, set, query, tab: get("tab") || "summary" };
}

export function useAnalytics<T>(endpoint: string, opts: { refetchMs?: number; extra?: Record<string, string> } = {}) {
  const { query } = useDashboardParams();
  const qs = query(opts.extra);
  return useQuery({
    queryKey: ["analytics", endpoint, qs],
    queryFn: () => api<T>(`/api/admin/analytics/${endpoint}?${qs}`),
    staleTime: 30_000,
    refetchInterval: opts.refetchMs,
    placeholderData: (prev) => prev,
  });
}

// ── Formatting ──

export const fmtPct = (n: number | null, digits = 1) => (n === null || !Number.isFinite(n) ? "–" : `${n.toFixed(digits).replace(/\.0+$/, "")}%`);
export const fmtRate = (r: number | null) => (r === null ? "–" : fmtPct(r * 100));
export function fmtDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "–";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}
export const fmtSeconds = (ms: number | null) => (ms === null ? "–" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
export const fmtTaka = (n: number) => `৳${Math.round(n).toLocaleString("en-IN")}`;
export function fmtDollars(micros: number): string {
  const usd = micros / 1e6;
  if (usd === 0) return "$0";
  if (Math.abs(usd) < 0.01) return `$${usd.toFixed(4)}`;
  if (Math.abs(usd) < 1000) return `$${usd.toFixed(2)}`;
  return `$${fmtCompact(Math.round(usd))}`;
}
export const fmtNum = (n: number) => fmtCompact(Math.round(n));
/** "1 message", "12 messages". */
export const plural = (n: number, one: string, many = `${one}s`) => `${fmtNum(n)} ${Math.round(n) === 1 ? one : many}`;

/** Fixed colours per plan and per mode (the same everywhere on the dashboard). */
export const PLAN_COLOR: Record<string, string> = { guest: "var(--s4)", free: "var(--s1)", plus: "var(--s3)", pro: "var(--s2)", max: "var(--s5)" };
export const MODE_COLOR: Record<string, string> = {
  fast: "var(--s1)",
  smart: "var(--s2)",
  expert: "var(--s3)",
  code: "var(--s5)",
  guest: "var(--s4)",
  other: "var(--muted)",
};
export const planColor = (id: string, i = 0) => PLAN_COLOR[id] ?? `var(--s${(i % 3) + 6})`;

// ── KPI tile ──

/** Change against the previous period. `better` says which direction is good. */
export function Delta({ k, better = "up" }: { k: Kpi; better?: "up" | "down" | "none" }) {
  if (k.previous === null) return null;
  const diff = k.value - k.previous;
  if (k.previous === 0 && k.value === 0) return <span className="text-xs text-ink-2">no change</span>;
  const pct = k.previous === 0 ? null : (diff / Math.abs(k.previous)) * 100;
  const flat = Math.abs(diff) < 1e-9 || (pct !== null && Math.abs(pct) < 0.5);
  const good = better === "none" || flat ? null : diff > 0 === (better === "up");
  const Icon = flat ? Minus : diff > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cx("inline-flex items-center gap-0.5 text-xs font-medium", good === null ? "text-ink-2" : good ? "text-good-ink" : "text-critical-ink")}
      title={`Previous period: ${fmtCompact(Math.round(k.previous * 100) / 100)}`}
    >
      <Icon className="size-3.5" aria-hidden />
      {flat ? "same" : pct === null ? "new" : `${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`}
      <span className="sr-only">{flat ? " versus previous period" : diff > 0 ? " up versus previous period" : " down versus previous period"}</span>
    </span>
  );
}

export function KpiTile({
  label,
  value,
  k,
  better = "up",
  sub,
  hint,
  icon,
  color = "var(--s1)",
  spark,
}: {
  label: string;
  value: ReactNode;
  k?: Kpi;
  better?: "up" | "down" | "none";
  sub?: ReactNode;
  hint?: string;
  icon?: ReactNode;
  color?: string;
  spark?: number[];
}) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-xl border border-line bg-surface p-4" title={hint}>
      <div className="absolute inset-x-0 top-0 h-1" style={{ background: color }} aria-hidden />
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-ink-2">
          {icon && (
            <span
              className="grid size-6 shrink-0 place-items-center rounded-md"
              style={{ background: `color-mix(in oklab, ${color} 16%, transparent)`, color }}
              aria-hidden
            >
              {icon}
            </span>
          )}
          <span className="truncate">{label}</span>
          {hint && <Info className="size-3.5 shrink-0 text-muted" aria-label={hint} />}
        </div>
        {k && <Delta k={k} better={better} />}
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="min-w-0 truncate text-2xl font-semibold text-ink">{value}</div>
        {spark && <Sparkline values={spark} color={color} label={`${label} over the period`} width={80} height={26} />}
      </div>
      {sub && <div className="mt-1 text-xs text-ink-2">{sub}</div>}
    </div>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("mb-8", className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {description && <p className="mt-0.5 max-w-3xl text-sm text-ink-2">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

// ── Status ──

const LEVEL: Record<Level, { label: string; tone: "good" | "warning" | "critical"; wash: string; Icon: typeof CheckCircle2 }> = {
  operational: { label: "Operational", tone: "good", wash: "var(--good)", Icon: CheckCircle2 },
  degraded: { label: "Degraded", tone: "warning", wash: "var(--warning)", Icon: AlertTriangle },
  partial: { label: "Partially unavailable", tone: "warning", wash: "var(--serious)", Icon: AlertTriangle },
  down: { label: "Down", tone: "critical", wash: "var(--critical)", Icon: AlertOctagon },
};

export function LevelPill({ level }: { level: Level }) {
  const l = LEVEL[level];
  return <Status tone={l.tone}>{l.label}</Status>;
}

export function StatusBanner({
  level,
  reasons,
  alerts,
  action,
}: {
  level: Level;
  reasons: string[];
  alerts: { critical: number; warning: number; info: number };
  action?: ReactNode;
}) {
  const l = LEVEL[level];
  return (
    <div className="mb-6 rounded-xl border border-line p-4" style={{ background: `color-mix(in oklab, ${l.wash} 10%, var(--surface))` }} role="status">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-full" style={{ background: `color-mix(in oklab, ${l.wash} 22%, transparent)` }}>
            <l.Icon className="size-5" style={{ color: l.wash }} aria-hidden />
          </span>
          <div>
            <div className="text-lg font-semibold text-ink">System {l.label.toLowerCase()}</div>
            <div className="text-sm text-ink-2">
              {alerts.critical + alerts.warning + alerts.info === 0
                ? "No open alerts."
                : [
                    alerts.critical && `${alerts.critical} critical`,
                    alerts.warning && `${alerts.warning} warning`,
                    alerts.info && `${alerts.info} for information`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </div>
          </div>
        </div>
        {action}
      </div>
      {reasons.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-sm text-ink">
          {reasons.map((r) => (
            <li key={r} className="flex gap-2">
              <span aria-hidden className="text-ink-2">
                •
              </span>
              {r}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const HEALTH: Record<HealthLevel, ["good" | "warning" | "critical" | "neutral", string]> = {
  healthy: ["good", "Healthy"],
  degraded: ["warning", "Degraded"],
  down: ["critical", "Down"],
  idle: ["neutral", "Idle"],
  off: ["neutral", "Off"],
};
export function HealthPill({ health, title }: { health: HealthLevel; title?: string }) {
  const [tone, label] = HEALTH[health];
  return (
    <Status tone={tone} title={title}>
      {label}
    </Status>
  );
}

const SEV: Record<Severity, { Icon: typeof Info; color: string; label: string }> = {
  CRITICAL: { Icon: AlertOctagon, color: "var(--critical)", label: "Critical" },
  WARNING: { Icon: AlertTriangle, color: "var(--warning)", label: "Warning" },
  INFO: { Icon: Info, color: "var(--accent)", label: "Info" },
};

/**
 * The first few items of a long list, with "Show N more" / "Show fewer" under them (nothing when they all fit).
 * `bar` is a full-width row under a table; otherwise a link.
 */
export function Folded<T>({
  items,
  first,
  more,
  bar,
  children,
}: {
  items: T[];
  first: number;
  more?: (hidden: number) => string;
  bar?: boolean;
  children: (shown: T[]) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const hidden = items.length - first;
  return (
    <>
      {children(all || hidden <= 0 ? items : items.slice(0, first))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className={
            bar
              ? "w-full border-t border-line px-4 py-2.5 text-sm font-medium text-accent hover:bg-surface-2"
              : "mt-1 text-sm font-medium text-accent hover:underline"
          }
        >
          {all ? "Show fewer" : (more?.(hidden) ?? `Show ${hidden} more`)}
        </button>
      )}
    </>
  );
}

/** The same alert raised again and again (same rule, place and title) as one row with a count. */
function mergeRepeats(alerts: AlertItem[]): Array<{ a: AlertItem; times: number; lastResolvedAt: string | null }> {
  const byKey = new Map<string, { a: AlertItem; times: number; lastResolvedAt: string | null }>();
  for (const a of alerts) {
    const key = `${a.rule}|${a.scopeId}|${a.title}`;
    const g = byKey.get(key);
    if (!g) byKey.set(key, { a, times: 1, lastResolvedAt: a.resolvedAt });
    else {
      g.times++;
      if (a.resolvedAt && (!g.lastResolvedAt || a.resolvedAt > g.lastResolvedAt)) g.lastResolvedAt = a.resolvedAt;
    }
  }
  return [...byKey.values()];
}

export function AlertList({
  alerts,
  empty = "No open alerts. Everything checked out.",
  merge,
  first,
}: {
  alerts: AlertItem[];
  empty?: string;
  /** Show repeats of the same alert once, with how many times it happened. */
  merge?: boolean;
  /** Show this many, with "Show more". */
  first?: number;
}) {
  const ack = useAction((id: string) => api(`/api/admin/analytics/alerts/${id}/ack`, { method: "POST" }), {
    success: "Marked as seen",
    invalidate: [["analytics"]],
  });
  if (!alerts.length)
    return (
      <p className="flex items-center gap-2 py-4 text-sm text-ink-2">
        <CheckCircle2 className="size-4 text-good" aria-hidden /> {empty}
      </p>
    );
  const rows = merge ? mergeRepeats(alerts) : alerts.map((a) => ({ a, times: 1, lastResolvedAt: a.resolvedAt }));
  return (
    <Folded items={rows} first={first ?? rows.length}>
      {(shown) => (
        <ul className="flex flex-col divide-y divide-line">
          {shown.map(({ a, times, lastResolvedAt }) => {
            const s = SEV[a.severity];
            return (
              <li key={a.id} className={cx("flex gap-3 py-3", (a.acknowledgedAt || a.resolvedAt) && "opacity-70")}>
                <s.Icon className="mt-0.5 size-4 shrink-0" style={{ color: s.color }} aria-label={s.label} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-ink">{a.title}</div>
                  {a.detail && <div className="mt-0.5 text-xs text-ink-2">{a.detail}</div>}
                  <div className="mt-1 text-xs text-muted">
                    {s.label}
                    {times > 1 ? ` · ${times} times` : ` · since ${fmtRelative(a.firstSeenAt)}`}
                    {lastResolvedAt
                      ? ` · ${times > 1 ? "last " : ""}resolved ${fmtRelative(lastResolvedAt)}`
                      : a.acknowledgedAt
                        ? ` · seen by ${a.acknowledgedBy ?? "an admin"}`
                        : ""}
                  </div>
                </div>
                {!a.resolvedAt && !a.acknowledgedAt && (
                  <Button size="sm" variant="ghost" onClick={() => ack.mutate(a.id)} disabled={ack.isPending}>
                    Mark seen
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Folded>
  );
}

/** Small "ⓘ" with an explanation on hover/focus. */
export function Hint({ text }: { text: string }) {
  return (
    <span className="inline-flex align-middle" title={text} tabIndex={0} aria-label={text}>
      <Info className="size-3.5 text-muted" aria-hidden />
    </span>
  );
}

export function Panel({
  title,
  hint,
  actions,
  children,
  className,
  padded = true,
}: {
  title: ReactNode;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={cx("min-w-0 rounded-xl border border-line bg-surface", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          {title}
          {hint && <Hint text={hint} />}
        </h3>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className={padded ? "p-4" : undefined}>{children}</div>
    </section>
  );
}

export function LoadingGrid() {
  return (
    <div className="grid animate-pulse grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Loading">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-28 rounded-xl border border-line bg-surface" />
      ))}
      <div className="col-span-2 h-64 rounded-xl border border-line bg-surface lg:col-span-4" />
    </div>
  );
}
