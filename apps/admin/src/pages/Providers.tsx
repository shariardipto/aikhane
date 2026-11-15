import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Plus, RefreshCw, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { CatalogProvider, ProviderSummary, SyncSummary } from "../../shared/types.ts";
import { AddKeyDialog, syncMessage } from "../components/AddKeyDialog.tsx";
import { AccessBadge, KeyModeBadge } from "../components/badges.tsx";
import { Button, Card, cx, Empty, ErrorNote, Input, PageHeader, Spinner, Status, Table, Tag, Td, Th, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtInt, fmtRelative } from "../lib/format.ts";

type Filter = "all" | "FREE" | "BOTH" | "PAID" | "nokey";
const FILTERS: Array<[Filter, string]> = [
  ["all", "All"],
  ["FREE", "Free"],
  ["BOTH", "Both"],
  ["PAID", "Paid"],
  ["nokey", "No key needed"],
];
const matches = (p: CatalogProvider, f: Filter) => (f === "all" ? true : f === "nokey" ? p.keyMode !== "REQUIRED" : p.access === f);
/** Catalog rows shown before "Show all" (the catalog lists the most useful providers first). */
const FIRST = 10;
const INVALIDATE = [["providers"], ["overview"], ["model-catalog"]];

export function Providers() {
  const q = useQuery({
    queryKey: ["providers"],
    queryFn: () => api<{ items: ProviderSummary[]; catalog: CatalogProvider[] }>("/api/admin/providers"),
    refetchInterval: 30_000,
  });
  const [adding, setAdding] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const toggle = useAction((p: { id: string; enabled: boolean }) => api(`/api/admin/providers/${p.id}`, { method: "PATCH", body: { enabled: p.enabled } }), {
    success: "Provider updated",
    invalidate: INVALIDATE,
  });
  const sync = useAction((id: string) => api<SyncSummary>(`/api/admin/providers/${id}/sync`, { body: {} }), {
    success: (r) => `Synced.${syncMessage(r)}`,
    invalidate: INVALIDATE,
  });
  const syncAll = useAction(() => api<{ summaries: SyncSummary[] }>("/api/admin/sync-all", { body: {} }), {
    success: (r) =>
      `Synced ${r.summaries.length} provider${r.summaries.length === 1 ? "" : "s"}: ${r.summaries.reduce((s, x) => s + x.models, 0)} models, ${r.summaries.reduce((s, x) => s + x.added, 0)} new.`,
    invalidate: INVALIDATE,
  });
  const connect = useAction((platform: string) => api<{ providerName: string; sync: SyncSummary }>("/api/admin/connect", { body: { platform } }), {
    success: (r) => `Connected ${r.providerName}.${syncMessage(r.sync)}`,
    invalidate: INVALIDATE,
  });

  const all = q.data?.catalog ?? [];
  const s = search.trim().toLowerCase();
  const found = all.filter((p) => matches(p, filter) && (!s || p.name.toLowerCase().includes(s) || (p.note ?? "").toLowerCase().includes(s)));
  // Searching or filtering shows every match; otherwise the first few, with "Show all".
  const narrowed = Boolean(s) || filter !== "all";
  const shown = narrowed || showAll ? found : found.slice(0, FIRST);

  return (
    <div>
      <PageHeader
        title="Providers & keys"
        description="Each API key is its own connection; requests spread across the healthy ones. Providers, keys and models sync on their own every hour."
        actions={
          <>
            <Button onClick={() => syncAll.mutate()} loading={syncAll.isPending}>
              {!syncAll.isPending && <RefreshCw className="size-4" aria-hidden />} Sync all
            </Button>
            <Button variant="primary" onClick={() => setAdding("")}>
              <Plus className="size-4" aria-hidden /> Add key
            </Button>
          </>
        }
      />
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <>
          <Card title={`Connected (${q.data.items.length})`} padded={false} className="mb-8">
            {q.data.items.length === 0 ? (
              <Empty>No providers yet. Pick one below to connect it.</Empty>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Provider</Th>
                    <Th>Connections</Th>
                    <Th>Models in use</Th>
                    <Th>Last sync</Th>
                    <Th className="text-right">Requests (24h)</Th>
                    <Th>On</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((p) => {
                    const total = p.keys.active + p.keys.resting + p.keys.invalid + p.keys.disabled;
                    const syncing = sync.isPending && sync.variables === p.id;
                    return (
                      <tr key={p.id} className={cx(!p.enabled && "[&>td]:text-ink-2")}>
                        <Td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link to={`/providers/${p.id}`} className="font-medium hover:underline">
                              {p.name}
                            </Link>
                            <AccessBadge access={p.access} />
                            {p.keyMode !== "REQUIRED" && <KeyModeBadge mode={p.keyMode} />}
                            {!p.enabled && <Tag>Off</Tag>}
                          </div>
                          <div className="max-w-xs truncate text-xs text-ink-2" title={p.baseUrl}>
                            {p.baseUrl}
                          </div>
                        </Td>
                        <Td>
                          <div className="flex flex-wrap gap-1.5">
                            <Status tone={p.keys.active ? "good" : "neutral"}>
                              {p.keys.active} of {total} active
                            </Status>
                            {p.keys.resting > 0 && <Status tone="warning">{p.keys.resting} resting</Status>}
                            {p.keys.invalid > 0 && <Status tone="critical">{p.keys.invalid} invalid</Status>}
                          </div>
                        </Td>
                        <Td>
                          <Link
                            to={`/models?provider=${p.id}`}
                            className="tabular whitespace-nowrap hover:underline"
                            title="Assigned to a category, of all discovered"
                          >
                            <span className="font-medium">{fmtInt(p.modelsInUse)}</span>
                            <span className="text-ink-2"> of {fmtInt(p.models)}</span>
                          </Link>
                        </Td>
                        <Td className="text-xs whitespace-nowrap">
                          {p.lastSyncError ? (
                            <span className="text-critical-ink" title={p.lastSyncError}>
                              Failed {fmtRelative(p.lastSyncedAt)}
                            </span>
                          ) : (
                            <span className="text-ink-2">{p.lastSyncedAt ? fmtRelative(p.lastSyncedAt) : "Never"}</span>
                          )}
                        </Td>
                        <Td className="tabular text-right">{fmtInt(p.requests24h)}</Td>
                        <Td>
                          <Toggle checked={p.enabled} label={`${p.name} on`} onChange={(enabled) => toggle.mutate({ id: p.id, enabled })} />
                        </Td>
                        <Td>
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Sync this provider's models now"
                              aria-label={`Sync ${p.name}`}
                              loading={syncing}
                              onClick={() => sync.mutate(p.id)}
                            >
                              {!syncing && <RefreshCw className="size-3.5" aria-hidden />}
                            </Button>
                            <Link
                              to={`/providers/${p.id}`}
                              className="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 text-xs font-medium whitespace-nowrap text-ink hover:bg-surface-2"
                            >
                              Manage keys
                            </Link>
                          </div>
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>

          <section aria-labelledby="add-provider">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 id="add-provider" className="text-base font-semibold">
                Add a provider
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="Filter providers">
                  {FILTERS.map(([value, label]) => (
                    <button
                      key={value}
                      role="radio"
                      aria-checked={filter === value}
                      onClick={() => setFilter(value)}
                      className={cx(
                        "rounded-md px-2.5 py-1 text-xs whitespace-nowrap",
                        filter === value ? "bg-ink font-medium text-page" : "text-ink-2 hover:text-ink",
                      )}
                    >
                      {label}{" "}
                      <span className={cx("tabular", filter === value ? "opacity-70" : "text-muted")}>{all.filter((p) => matches(p, value)).length}</span>
                    </button>
                  ))}
                </div>
                <label className="relative">
                  <span className="sr-only">Search providers</span>
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-2" aria-hidden />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="h-8 w-44 pl-8 text-sm" />
                </label>
              </div>
            </div>
            <Card padded={false}>
              {found.length === 0 ? (
                <Empty>No providers match.</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {shown.map((p) => (
                    <li key={p.id} className="flex flex-col gap-2 px-4 py-3 md:grid md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] md:items-center md:gap-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{p.name}</span>
                        <AccessBadge access={p.access} />
                        {p.keyMode !== "REQUIRED" && <KeyModeBadge mode={p.keyMode} />}
                      </div>
                      <div className="min-w-0 text-xs">
                        {p.note && (
                          <p className="text-ink-2 md:truncate" title={p.note}>
                            {p.note}
                          </p>
                        )}
                        {p.caveat && (
                          <p className="text-critical-ink md:truncate" title={p.caveat}>
                            {p.caveat}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 md:justify-end">
                        <a
                          href={p.keyUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-accent hover:underline"
                        >
                          Get a key <ExternalLink className="size-3" aria-hidden />
                        </a>
                        {p.keyMode !== "REQUIRED" && (
                          <Button size="sm" loading={connect.isPending && connect.variables === p.id} onClick={() => connect.mutate(p.id)}>
                            Connect without a key
                          </Button>
                        )}
                        <Button size="sm" variant="primary" onClick={() => setAdding(p.id)}>
                          Add key
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {!narrowed && found.length > FIRST && (
                <button
                  onClick={() => setShowAll(!showAll)}
                  className="w-full border-t border-line px-4 py-2.5 text-sm font-medium text-accent hover:bg-surface-2"
                >
                  {showAll ? "Show fewer" : `Show all ${found.length} providers`}
                </button>
              )}
            </Card>
            <p className="mt-2 text-xs text-ink-2">
              Free: free models or tier only · Both: free and paid · Paid: pay to use · No key needed: works without an API key.
            </p>
          </section>
        </>
      )}
      <AddKeyDialog key={adding ?? "closed"} open={adding !== null} onClose={() => setAdding(null)} initialPlatform={adding || undefined} />
    </div>
  );
}
