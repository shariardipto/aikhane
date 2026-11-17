/**
 * The admin command centre: one page, seven tabs, one filter bar. The tab, range and filters live
 * in the URL, so any view can be bookmarked or shared with another admin.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, BarChart3, Boxes, Coins, Download, Gauge, HeartPulse, RefreshCw, Users, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import type { OptionsResponse, RangePreset } from "../../shared/analytics.ts";
import { Button, cx, Input, Select, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { LoadingGrid, useDashboardParams } from "./dashboard/common.tsx";

// Each tab loads when it's first opened.
const SummaryTab = lazy(() => import("./dashboard/SummaryTab.tsx").then((m) => ({ default: m.SummaryTab })));
const TokensTab = lazy(() => import("./dashboard/TokensTab.tsx").then((m) => ({ default: m.TokensTab })));
const ProvidersTab = lazy(() => import("./dashboard/ProvidersTab.tsx").then((m) => ({ default: m.ProvidersTab })));
const UsersTab = lazy(() => import("./dashboard/UsersTab.tsx").then((m) => ({ default: m.UsersTab })));
const ActivityTab = lazy(() => import("./dashboard/ActivityTab.tsx").then((m) => ({ default: m.ActivityTab })));
const HealthTab = lazy(() => import("./dashboard/HealthTab.tsx").then((m) => ({ default: m.HealthTab })));
const FinanceTab = lazy(() => import("./dashboard/FinanceTab.tsx").then((m) => ({ default: m.FinanceTab })));

const TABS = [
  { id: "summary", label: "Summary", icon: Gauge, exports: ["daily", "plans", "alerts"] },
  { id: "tokens", label: "Tokens & capacity", icon: BarChart3, exports: ["daily", "providers"] },
  { id: "providers", label: "Providers & models", icon: Boxes, exports: ["providers", "models", "costs"] },
  { id: "users", label: "Users & plans", icon: Users, exports: ["plans", "users"] },
  { id: "activity", label: "Activity", icon: Activity, exports: ["daily"] },
  { id: "health", label: "System health", icon: HeartPulse, exports: ["providers", "alerts"] },
  { id: "finance", label: "Finance", icon: Coins, exports: ["payments", "passes", "costs", "expenses"] },
] as const;

const MOBILE_LABELS: Record<(typeof TABS)[number]["id"], string> = {
  summary: "Summary",
  tokens: "Capacity",
  providers: "Providers",
  users: "Users",
  activity: "Activity",
  health: "Health",
  finance: "Finance",
};

/** A compact overview of every section, with a larger home tile. */
function MobileSections({ active, onSelect }: { active: string; onSelect: (id: string) => void }) {
  return (
    <nav className="admin-section-dock mb-4 md:hidden" aria-label="Dashboard sections">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          className={cx("admin-section-tile", t.id === "summary" && "admin-section-home")}
          aria-label={t.label}
          aria-pressed={active === t.id}
          aria-controls="dashboard-panel"
          onClick={() => onSelect(t.id)}
        >
          <span className="admin-section-icon">
            <t.icon size={19} strokeWidth={1.7} aria-hidden />
          </span>
          <span className="admin-section-name">
            {MOBILE_LABELS[t.id]}
            {t.id === "summary" && <span className="admin-section-caption">At a glance</span>}
          </span>
          <span className="admin-section-indicator" aria-hidden />
        </button>
      ))}
    </nav>
  );
}

const REPORT_NAMES: Record<string, string> = {
  daily: "Usage by day",
  providers: "Providers and connections",
  models: "Models and connections",
  costs: "Costs by provider, model and plan",
  plans: "Plans",
  users: "Heaviest users",
  payments: "Payments",
  passes: "Passes and their cost",
  expenses: "Other expenses",
  alerts: "Alerts",
};

const PRESETS: Array<{ id: RangePreset; label: string }> = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "month", label: "This month" },
  { id: "custom", label: "Custom" },
];

const todayDhaka = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

export function Dashboard() {
  const p = useDashboardParams();
  const tab = TABS.find((t) => t.id === p.tab) ?? TABS[0];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Dashboard</h1>
          <p className="mt-1 text-sm text-ink-2">Usage, capacity, health and money across AiKhane. Times are Dhaka time.</p>
        </div>
      </div>
      <MobileSections active={tab.id} onSelect={(id) => p.set({ tab: id === "summary" ? null : id })} />
      <FilterBar exports={tab.exports as readonly string[]} />
      {/* Scrolls sideways on narrow screens; the baseline sits inside the scroller so the active
          tab's underline never makes it overflow vertically (no up/down scroll arrows). */}
      <div className="mb-6 hidden overflow-x-auto overflow-y-hidden md:block" role="tablist" aria-label="Dashboard sections">
        <div className="flex w-max min-w-full gap-1 border-b border-line">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab.id === t.id}
              onClick={() => p.set({ tab: t.id === "summary" ? null : t.id })}
              className={cx(
                "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                tab.id === t.id ? "border-accent font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink",
              )}
            >
              <t.icon className="size-4" aria-hidden />
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div id="dashboard-panel" role="tabpanel" aria-label={tab.label}>
        <Suspense fallback={<LoadingGrid />}>
          {tab.id === "summary" && <SummaryTab />}
          {tab.id === "tokens" && <TokensTab />}
          {tab.id === "providers" && <ProvidersTab />}
          {tab.id === "users" && <UsersTab />}
          {tab.id === "activity" && <ActivityTab />}
          {tab.id === "health" && <HealthTab />}
          {tab.id === "finance" && <FinanceTab />}
        </Suspense>
      </div>
    </div>
  );
}

function FilterBar({ exports }: { exports: readonly string[] }) {
  const p = useDashboardParams();
  const qc = useQueryClient();
  const range = (p.get("range") || "7d") as RangePreset;
  const compare = p.get("compare") !== "0";
  const options = useQuery({ queryKey: ["analytics-options"], queryFn: () => api<OptionsResponse>("/api/admin/analytics/options"), staleTime: 60_000 });
  const [exportOpen, setExportOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const refresh = useAction(() => api("/api/admin/analytics/refresh", { method: "POST" }), {
    success: "Dashboard refreshed",
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["analytics"] }),
  });
  const filtered = Boolean(p.get("plan") || p.get("provider") || p.get("key") || p.get("model"));
  const keys = (options.data?.keys ?? []).filter((k) => !p.get("provider") || k.providerId === p.get("provider"));

  return (
    <div className="admin-filters z-20 -mx-4 mb-4 border-b border-line bg-page/95 px-4 py-3 backdrop-blur max-md:relative sm:-mx-6 sm:px-6 lg:sticky lg:top-0">
      <div className="flex flex-wrap items-center gap-2">
        <div className="admin-date-presets flex flex-wrap rounded-lg border border-line bg-surface p-0.5" role="radiogroup" aria-label="Date range">
          {PRESETS.map((r) => (
            <button
              key={r.id}
              role="radio"
              aria-checked={range === r.id}
              onClick={() =>
                p.set({
                  range: r.id === "7d" ? null : r.id,
                  ...(r.id === "custom" ? { from: p.get("from") || todayDhaka(), to: p.get("to") || todayDhaka() } : { from: null, to: null }),
                })
              }
              className={cx(
                "rounded-md px-2.5 py-1 text-sm whitespace-nowrap",
                range === r.id ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:text-ink",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        {range === "custom" && (
          <div className="admin-custom-dates flex items-center gap-1.5">
            <Input
              type="date"
              aria-label="From"
              value={p.get("from")}
              max={p.get("to") || todayDhaka()}
              onChange={(e) => p.set({ from: e.target.value })}
              className="h-8 w-36 text-sm"
            />
            <span className="text-ink-2">–</span>
            <Input
              type="date"
              aria-label="To"
              value={p.get("to")}
              min={p.get("from")}
              max={todayDhaka()}
              onChange={(e) => p.set({ to: e.target.value })}
              className="h-8 w-36 text-sm"
            />
          </div>
        )}
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <Toggle checked={compare} onChange={(v) => p.set({ compare: v ? null : "0" })} label="Compare with the previous period" />
          Compare
        </label>
        <div className="admin-dashboard-actions ml-auto flex items-center gap-2">
          <div className="md:relative">
            <Button size="sm" onClick={() => setExportOpen((o) => !o)} aria-expanded={exportOpen}>
              <Download className="size-3.5" aria-hidden /> Export
            </Button>
            {exportOpen && (
              <div
                className="absolute right-0 z-30 mt-1 w-64 rounded-lg border border-line bg-surface p-1 shadow-lg max-md:inset-x-4 max-md:w-auto"
                onMouseLeave={() => setExportOpen(false)}
              >
                <div className="px-2 py-1 text-xs text-ink-2">CSV for the selected range (opens in Excel)</div>
                {exports.map((t) => (
                  <a
                    key={t}
                    href={`/api/admin/analytics/export?table=${t}&${p.query()}`}
                    className="block rounded-md px-2 py-1.5 text-sm text-ink hover:bg-surface-2"
                    onClick={() => setExportOpen(false)}
                    download
                  >
                    {REPORT_NAMES[t]}
                  </a>
                ))}
              </div>
            )}
          </div>
          <Button size="sm" variant="ghost" onClick={() => refresh.mutate()} loading={refresh.isPending} aria-label="Refresh now">
            {!refresh.isPending && <RefreshCw className="size-3.5" aria-hidden />} Refresh
          </Button>
        </div>
      </div>
      <button
        type="button"
        className="mt-2 flex min-h-11 w-full items-center justify-between rounded-md border border-line px-3 text-sm font-medium md:hidden"
        aria-expanded={filtersOpen}
        aria-controls="dashboard-filters"
        onClick={() => setFiltersOpen(!filtersOpen)}
      >
        <span>Filters{filtered ? ` (${["plan", "provider", "key", "model"].filter((key) => p.get(key)).length} active)` : ""}</span>
        <span>{filtersOpen ? "Hide" : "Show"}</span>
      </button>
      <div id="dashboard-filters" className={cx("admin-filter-fields mt-2 flex-wrap items-center gap-2 md:flex", filtersOpen ? "flex" : "hidden")}>
        <Select aria-label="Plan" value={p.get("plan")} onChange={(e) => p.set({ plan: e.target.value })} className="h-8 w-auto text-sm">
          <option value="">All plans</option>
          {options.data?.plans.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Provider" value={p.get("provider")} onChange={(e) => p.set({ provider: e.target.value, key: null })} className="h-8 w-auto text-sm">
          <option value="">All providers</option>
          {options.data?.providers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Connection"
          value={p.get("key")}
          onChange={(e) => p.set({ key: e.target.value })}
          className="h-8 w-auto text-sm"
          disabled={!keys.length}
        >
          <option value="">All connections</option>
          {keys.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Model" value={p.get("model")} onChange={(e) => p.set({ model: e.target.value })} className="h-8 w-auto max-w-56 text-sm">
          <option value="">All models</option>
          {options.data?.models.map((x) => (
            <option key={x.key} value={x.key}>
              {x.name}
            </option>
          ))}
        </Select>
        {filtered && (
          <Button size="sm" variant="ghost" onClick={() => p.set({ plan: null, provider: null, key: null, model: null })}>
            <X className="size-3.5" aria-hidden /> Clear filters
          </Button>
        )}
      </div>
    </div>
  );
}
