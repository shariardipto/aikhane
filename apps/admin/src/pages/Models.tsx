/**
 * Model management. Models are discovered from connected providers (never typed in) and start
 * under "Not in use". Assign any model to any categories: the same model can be in several at once.
 *   Fast / Smart / Expert  what users pick in the app (the router uses the models in priority order)
 *   Premium                each model becomes its own entry in the app's Premium menu
 *   Guest                  answers guests (they see it as "Fast")
 *   Vision                 answers messages that include images
 */
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Eye, FlaskConical, RefreshCw, Search, Settings2, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import {
  CATEGORIES,
  type CatalogModel,
  type Category,
  type CategoryEntry,
  type ModelCatalog,
  type ModelTestResult,
  type SyncSummary,
} from "../../shared/types.ts";
import { AccessBadge, HealthBadge, HealthText, ModelStatusBadge, SourcedValue } from "../components/badges.tsx";
import { useToast } from "../components/toast.tsx";
import { Button, Card, cx, Empty, ErrorNote, Input, PageHeader, Select, Spinner, Table, Td, Th } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtCompact, fmtInt, fmtRelative, fmtUsd } from "../lib/format.ts";

const LABEL: Record<Category, string> = { FAST: "Fast", SMART: "Smart", EXPERT: "Expert", CODING: "Code", GUEST: "Guest", VISION: "Vision" };
const TIER: Record<string, string> = { FRONTIER: "Frontier", LARGE: "Large", MEDIUM: "Medium", SMALL: "Small" };
const INVALIDATE = [["model-catalog"], ["models"], ["providers"], ["provider"]];
const PAGE = 60;

type Tab = "unused" | "used";
type Sort = "score" | "intelligence" | "context" | "name";
const desc = (a: number | null | undefined, b: number | null | undefined) => (b ?? -1) - (a ?? -1);
const SORTERS: Record<Sort, (a: CatalogModel, b: CatalogModel) => number> = {
  score: (a, b) => desc(a.score?.value, b.score?.value) || desc(a.intelligence?.value, b.intelligence?.value) || a.displayName.localeCompare(b.displayName),
  intelligence: (a, b) => desc(a.intelligence?.value, b.intelligence?.value) || a.displayName.localeCompare(b.displayName),
  context: (a, b) => desc(a.contextWindow?.value, b.contextWindow?.value) || a.displayName.localeCompare(b.displayName),
  name: (a, b) => a.displayName.localeCompare(b.displayName),
};

export function Models() {
  const q = useQuery({ queryKey: ["model-catalog"], queryFn: () => api<ModelCatalog>("/api/admin/model-catalog"), refetchInterval: 30_000 });
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>("unused");
  const [search, setSearch] = useState("");
  const [provider, setProvider] = useState(params.get("provider") ?? "");
  const [access, setAccess] = useState("");
  const [status, setStatus] = useState("");
  const [tier, setTier] = useState("");
  const [minContext, setMinContext] = useState(0);
  const [visionOnly, setVisionOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("score");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  // The visible width of the table, so an expanded row's details stay in view while the table scrolls sideways.
  const [visibleWidth, setVisibleWidth] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    observer.current = new ResizeObserver(() => setVisibleWidth(el.clientWidth));
    observer.current.observe(el);
  }, []);

  const syncAll = useAction(() => api<{ summaries: SyncSummary[] }>("/api/admin/sync-all", { body: {} }), {
    success: (r) =>
      `Synced ${r.summaries.length} provider${r.summaries.length === 1 ? "" : "s"}: ${fmtInt(r.summaries.reduce((s, x) => s + x.models, 0))} models, ${r.summaries.reduce((s, x) => s + x.added, 0)} new.`,
    invalidate: INVALIDATE,
  });

  const models = q.data?.models ?? [];
  const used = models.filter((m) => m.categories.length > 0);
  const unused = models.filter((m) => m.categories.length === 0);
  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (tab === "used" ? used : unused)
      .filter(
        (m) =>
          (!provider || m.providerId === provider) &&
          (!access || m.access === access) &&
          (!status || m.status === status) &&
          (!tier || (m.sizeTier?.value ?? "UNKNOWN") === tier) &&
          (!minContext || (m.contextWindow?.value ?? 0) >= minContext) &&
          (!visionOnly || m.vision?.value) &&
          (!s || m.displayName.toLowerCase().includes(s) || m.upstreamId.toLowerCase().includes(s)),
      )
      .sort(SORTERS[sort]);
  }, [tab, used, unused, provider, access, status, tier, minContext, visionOnly, search, sort]);
  const filtered = Boolean(provider || access || status || tier || minContext || visionOnly);
  const clearFilters = () => {
    setProvider("");
    setAccess("");
    setStatus("");
    setTier("");
    setMinContext(0);
    setVisionOnly(false);
    setShown(PAGE);
  };

  return (
    <div>
      <PageHeader
        title="Models"
        description="Models your connected providers offer, found in their own lists. Assign them to categories (a model can be in several); each category tries its models in order."
        actions={
          <Button onClick={() => syncAll.mutate()} loading={syncAll.isPending}>
            {!syncAll.isPending && <RefreshCw className="size-4" aria-hidden />} Sync all providers
          </Button>
        }
      />
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <>
          <CategoryBoard catalog={q.data} />

          {q.data.providers.length === 0 ? (
            <Card>
              <Empty>
                No providers connected yet.{" "}
                <Link to="/providers" className="text-accent hover:underline">
                  Connect one
                </Link>{" "}
                and its models appear here.
              </Empty>
            </Card>
          ) : (
            <Card padded={false}>
              <div className="flex flex-col gap-2 border-b border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-lg border border-line p-0.5" role="tablist" aria-label="Models">
                    {(
                      [
                        ["unused", `Not in use (${fmtInt(unused.length)})`],
                        ["used", `In use (${fmtInt(used.length)})`],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        role="tab"
                        aria-selected={tab === value}
                        onClick={() => (setTab(value), setShown(PAGE))}
                        className={cx(
                          "rounded-md px-3 py-1 text-sm whitespace-nowrap",
                          tab === value ? "bg-ink font-medium text-page" : "text-ink-2 hover:text-ink",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="relative min-w-48 flex-1 sm:max-w-sm">
                    <span className="sr-only">Search models</span>
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-2" aria-hidden />
                    <Input
                      value={search}
                      onChange={(e) => (setSearch(e.target.value), setShown(PAGE))}
                      placeholder="Search by name or ID"
                      className="h-8 pl-8 text-sm"
                    />
                  </label>
                  <Select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="ml-auto h-8 w-auto text-sm">
                    <option value="score">Best score first</option>
                    <option value="intelligence">Smartest first</option>
                    <option value="context">Longest context first</option>
                    <option value="name">By name</option>
                  </Select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select aria-label="Provider" value={provider} onChange={(e) => (setProvider(e.target.value), setShown(PAGE))} className="h-8 w-auto text-sm">
                    <option value="">All providers</option>
                    {q.data.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                  <Select aria-label="Access" value={access} onChange={(e) => (setAccess(e.target.value), setShown(PAGE))} className="h-8 w-auto text-sm">
                    <option value="">Free and paid</option>
                    <option value="FREE">Free</option>
                    <option value="PAID">Paid</option>
                    <option value="UNKNOWN">Not stated</option>
                  </Select>
                  <Select aria-label="Tier" value={tier} onChange={(e) => (setTier(e.target.value), setShown(PAGE))} className="h-8 w-auto text-sm">
                    <option value="">Any tier</option>
                    <option value="FRONTIER">Frontier</option>
                    <option value="LARGE">Large</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="SMALL">Small</option>
                    <option value="UNKNOWN">Unknown</option>
                  </Select>
                  <Select
                    aria-label="Context"
                    value={String(minContext)}
                    onChange={(e) => (setMinContext(Number(e.target.value)), setShown(PAGE))}
                    className="h-8 w-auto text-sm"
                  >
                    <option value="0">Any context</option>
                    <option value="32000">32K or more</option>
                    <option value="128000">128K or more</option>
                    <option value="256000">256K or more</option>
                    <option value="1000000">1M or more</option>
                  </Select>
                  <Select aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value), setShown(PAGE))} className="h-8 w-auto text-sm">
                    <option value="">Any status</option>
                    <option value="ACTIVE">Active</option>
                    <option value="AVAILABLE">Available</option>
                    <option value="UNAVAILABLE">Unavailable</option>
                    <option value="ERROR">Error</option>
                    <option value="INACTIVE">Inactive</option>
                  </Select>
                  <Button
                    size="sm"
                    variant={visionOnly ? "primary" : "secondary"}
                    aria-pressed={visionOnly}
                    onClick={() => (setVisionOnly((v) => !v), setShown(PAGE))}
                  >
                    <Eye className="size-3.5" aria-hidden /> Vision
                  </Button>
                  {filtered && (
                    <button onClick={clearFilters} className="text-xs font-medium text-accent hover:underline">
                      Clear filters
                    </button>
                  )}
                  <span className="ml-auto text-xs text-ink-2 tabular">
                    {fmtInt(list.length)} model{list.length === 1 ? "" : "s"}
                  </span>
                </div>
              </div>

              <p className="border-b border-line px-4 py-2 text-xs text-ink-2">
                <span className="text-good">Green</span> = measured from your chats (last 24 h) · <span className="text-ink">~</span> = estimated from the model
                name · hover a value to see where it came from.
              </p>
              {list.length === 0 ? (
                <Empty>{tab === "used" ? "No model is assigned yet. Assign one from Not in use." : "Nothing here matches."}</Empty>
              ) : (
                <div ref={measure} className="[&_td]:px-2 [&_td]:py-2 [&_th]:px-2">
                  <Table>
                    <thead>
                      <tr>
                        <Th>
                          <span className="sr-only">Details</span>
                        </Th>
                        <Th>Model</Th>
                        <Th>Status</Th>
                        <Th>Provider</Th>
                        <Th>Access</Th>
                        <Th>Tier</Th>
                        <Th className="text-right">Context</Th>
                        <Th className="text-right">Intel.</Th>
                        <Th>Speed</Th>
                        <Th>Reliability</Th>
                        <Th className="text-right">Score</Th>
                        <Th className="sticky right-0 border-l border-line bg-surface">Use in</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.slice(0, shown).map((m) => (
                        <Fragment key={m.id}>
                          <ModelRow m={m} open={open === m.id} onToggle={() => setOpen((o) => (o === m.id ? null : m.id))} />
                          {open === m.id && (
                            <tr>
                              <td colSpan={12} className="border-b border-line bg-surface-2/50 p-4">
                                <div className="sticky left-4" style={visibleWidth ? { width: visibleWidth - 32 } : undefined}>
                                  <ModelDetails m={m} replyReserve={q.data.replyReserve} />
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </Table>
                  {list.length > shown && (
                    <div className="flex justify-center border-t border-line p-3">
                      <Button size="sm" onClick={() => setShown((n) => n + PAGE)}>
                        Show more ({fmtInt(list.length - shown)} left)
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

// ── Category board ──

function CategoryBoard({ catalog }: { catalog: ModelCatalog }) {
  const remove = useAction(
    (e: CategoryEntry & { category: Category }) =>
      e.providerModelId
        ? api(`/api/admin/assignments?providerModelId=${encodeURIComponent(e.providerModelId)}&category=${e.category}`, { method: "DELETE" })
        : api(`/api/admin/routes/${e.routeId}`, { method: "DELETE" }),
    { success: "Removed", invalidate: INVALIDATE },
  );
  // Reorder by rewriting priorities 0..n in the new order.
  const reorder = useAction(
    async (v: { entries: CategoryEntry[]; from: number; to: number }) => {
      const next = [...v.entries];
      const [moved] = next.splice(v.from, 1);
      next.splice(v.to, 0, moved!);
      for (const [i, e] of next.entries()) if (e.priority !== i) await api(`/api/admin/routes/${e.routeId}`, { method: "PATCH", body: { priority: i } });
    },
    { invalidate: INVALIDATE },
  );

  return (
    <section aria-label="Categories" className="mb-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {catalog.categories.map((c) => (
        <div key={c.category} className="flex min-w-0 flex-col rounded-xl border border-line bg-surface">
          <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3">
            <div className="min-w-0">
              <h2 className="font-semibold">
                {c.label} <span className="font-normal text-ink-2">({c.entries.length})</span>
              </h2>
              <p className="text-xs text-ink-2">{c.description}</p>
            </div>
            {c.modelId && (
              <Link
                to={`/models/${c.modelId}`}
                className="inline-flex shrink-0 items-center gap-1 text-xs text-accent hover:underline"
                title={`${c.label} settings: units, context, plans, system prompt`}
              >
                <Settings2 className="size-3.5" aria-hidden /> Settings
              </Link>
            )}
          </div>
          {c.entries.length === 0 ? (
            <p className="px-4 py-4 text-sm text-ink-2">
              Nothing assigned.{" "}
              {c.category === "FAST" || c.category === "GUEST" ? "Chat won't answer here until you add a model." : "Assign models from the list below."}
            </p>
          ) : (
            <ol className="flex flex-col">
              {c.entries.map((e, i) => (
                <li key={e.routeId} className={cx("flex items-start gap-2 border-b border-line px-3 py-2.5 last:border-0", !e.enabled && "opacity-60")}>
                  <span className="tabular w-4 shrink-0 pt-0.5 text-xs text-ink-2">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-sm font-medium break-words" title={`${e.displayName}\n${e.upstreamId}`}>
                      {splitName(e.displayName).name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
                      <span>{[splitName(e.displayName).maker, e.providerName].filter(Boolean).join(" · ")}</span>
                      <HealthText health={e.health} />
                      {!e.enabled && <span>· off</span>}
                    </div>
                  </div>
                  {
                    <div className="-mr-1 flex shrink-0 items-center [&>button]:px-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Move ${e.displayName} up`}
                        disabled={i === 0 || reorder.isPending}
                        onClick={() => reorder.mutate({ entries: c.entries, from: i, to: i - 1 })}
                      >
                        <ArrowUp className="size-3.5" aria-hidden />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Move ${e.displayName} down`}
                        disabled={i === c.entries.length - 1 || reorder.isPending}
                        onClick={() => reorder.mutate({ entries: c.entries, from: i, to: i + 1 })}
                      >
                        <ArrowDown className="size-3.5" aria-hidden />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${e.displayName} from ${c.label}`}
                        title={`Remove from ${c.label}`}
                        onClick={() => remove.mutate({ ...e, category: c.category })}
                      >
                        <X className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                  }
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </section>
  );
}

// ── Model rows ──

/** "NVIDIA: Nemotron 3 Nano" → { maker: "NVIDIA", name: "Nemotron 3 Nano" }. */
const splitName = (displayName: string) => {
  const m = /^([^:]{1,30}):\s+(.+)$/.exec(displayName);
  return m ? { maker: m[1]!, name: m[2]! } : { maker: "", name: displayName };
};

const ctxLabel = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`);

function ModelRow({ m, open, onToggle }: { m: CatalogModel; open: boolean; onToggle: () => void }) {
  const flags = [m.vision?.value && (m.vision.source === "estimated" ? "~vision" : "vision"), m.tools && "tools"].filter(Boolean).join(" · ");
  return (
    <tr className={cx(m.missing && "opacity-60")}>
      <Td className="w-8">
        <Button size="sm" variant="ghost" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} details for ${m.displayName}`} onClick={onToggle}>
          {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
        </Button>
      </Td>
      <Td>
        <div className="max-w-72 truncate font-medium" title={m.displayName}>
          {m.displayName}
        </div>
        <div
          className="max-w-72 truncate text-[11px] text-ink-2"
          title={[m.upstreamId, m.vision?.source === "estimated" ? "~vision = probably reads images (from its name)" : ""].filter(Boolean).join("\n")}
        >
          {m.upstreamId !== m.displayName && <span className="font-mono">{m.upstreamId}</span>}
          {flags && `${m.upstreamId !== m.displayName ? " · " : ""}${flags}`}
          {m.missing && <span className="text-critical-ink"> · no longer listed</span>}
        </div>
      </Td>
      <Td>
        <ModelStatusBadge status={m.status} />
      </Td>
      <Td>
        <div className="text-sm whitespace-nowrap">{m.providerName}</div>
        <div className="flex max-w-32 flex-wrap gap-x-1.5">
          {m.connections.map((c) => (
            <span key={c.keyId} className="text-[11px] whitespace-nowrap text-ink-2" title={`${c.name} (${c.keyLabel}): ${c.health}`}>
              <span
                className={cx(
                  "mr-0.5 inline-block size-1.5 rounded-full",
                  c.health === "healthy"
                    ? "bg-good"
                    : c.health === "untested" || c.health === "disabled"
                      ? "bg-muted"
                      : c.health === "resting"
                        ? "bg-warning"
                        : "bg-critical",
                )}
                aria-hidden
              />
              {c.name.replace(m.providerName, "#").replace("# ", "#")}
            </span>
          ))}
        </div>
      </Td>
      <Td>
        <AccessBadge access={m.access === "UNKNOWN" ? m.providerAccess : m.access} />
      </Td>
      <Td>
        <SourcedValue v={m.sizeTier} render={(v) => TIER[v] ?? v} />
      </Td>
      <Td className="tabular text-right">
        <SourcedValue v={m.contextWindow} render={ctxLabel} />
      </Td>
      <Td className="tabular text-right">
        <SourcedValue v={m.intelligence} />
      </Td>
      <Td className="tabular">
        <SourcedValue v={m.speed} />
      </Td>
      <Td className="tabular">
        <SourcedValue v={m.reliability} />
      </Td>
      <Td className="tabular text-right" title={m.score ? `Average of ${m.score.parts.join(", ")}` : "Needs at least two of: reliability, speed, intelligence"}>
        {m.score ? m.score.value : <span className="text-ink-2">—</span>}
      </Td>
      <Td className="sticky right-0 border-l border-line bg-surface">
        <AssignMenu m={m} />
      </Td>
    </tr>
  );
}

/**
 * Where a model is used: one button ("Assign", or the categories it's in) that opens a checklist of the six
 * categories. The list floats above the page (the table scrolls sideways, which would clip it).
 */
function AssignMenu({ m }: { m: CatalogModel }) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const toggle = useAction(
    (v: { category: Category; on: boolean }) =>
      v.on
        ? api("/api/admin/assignments", { body: { providerModelId: m.id, category: v.category } })
        : api(`/api/admin/assignments?providerModelId=${encodeURIComponent(m.id)}&category=${v.category}`, { method: "DELETE" }),
    { invalidate: INVALIDATE },
  );
  const open = pos !== null;
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && setPos(null);
    const away = () => setPos(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPos(null);
        button.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role='menuitemcheckbox']") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    menu.current?.querySelector<HTMLElement>("[role='menuitemcheckbox']")?.focus();
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);
  const show = () => {
    const r = button.current!.getBoundingClientRect();
    const right = window.innerWidth - r.right;
    // Opens upward near the bottom of the window.
    setPos(window.innerHeight - r.bottom < 260 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
  };
  const inUse = CATEGORIES.filter((c) => m.categories.includes(c));
  return (
    <>
      <button
        ref={button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Categories for ${m.displayName}`}
        onClick={() => (open ? setPos(null) : show())}
        className={cx(
          "inline-flex h-7 w-36 items-center justify-between gap-1 rounded-md border px-2 text-xs font-medium transition-colors",
          inUse.length ? "border-ink bg-ink text-page" : "border-line text-ink-2 hover:border-ink hover:text-ink",
          toggle.isPending && "animate-pulse",
        )}
      >
        <span className="truncate">{inUse.length ? inUse.map((c) => LABEL[c]).join(" · ") : "Assign"}</span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      </button>
      {pos &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            aria-label={`Categories for ${m.displayName}`}
            style={{ position: "fixed", top: pos.top, bottom: pos.bottom, right: pos.right }}
            className="z-50 w-44 rounded-lg border border-line bg-surface p-1 shadow-lg"
          >
            {CATEGORIES.map((c) => {
              const on = m.categories.includes(c);
              return (
                <button
                  key={c}
                  role="menuitemcheckbox"
                  aria-checked={on}
                  disabled={toggle.isPending}
                  onClick={() => toggle.mutate({ category: c, on: !on })}
                  className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none disabled:opacity-60"
                >
                  {LABEL[c]}
                  {on ? <Check className="size-4 text-accent" aria-hidden /> : <span className="size-4" aria-hidden />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

function ModelDetails({ m, replyReserve }: { m: CatalogModel; replyReserve: number }) {
  const toast = useToast();
  const [results, setResults] = useState<ModelTestResult[] | null>(null);
  const test = useAction((keyId?: string) => api<{ results: ModelTestResult[] }>(`/api/admin/provider-models/${m.id}/test`, { body: keyId ? { keyId } : {} }), {
    invalidate: INVALIDATE,
    onSuccess: (r) => {
      setResults(r.results);
      const ok = r.results.filter((x) => x.ok).length;
      toast.show(`${ok} of ${r.results.length} connection${r.results.length === 1 ? "" : "s"} answered.`, ok ? "good" : "critical");
    },
  });
  const price = (micros: number | null) => (micros === null ? "—" : micros === 0 ? "free" : `${fmtUsd(micros)} / 1M`);

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Context window" value={m.contextWindow ? `${fmtInt(m.contextWindow.value)} tokens` : "Not reported"} />
        <Fact
          label="Usable for the conversation"
          value={
            m.usableContext ? `${fmtInt(m.usableContext)} tokens (after ${fmtInt(Math.min(m.maxOutput ?? replyReserve, replyReserve))} for the reply)` : "—"
          }
        />
        <Fact label="Max reply" value={m.maxOutput ? `${fmtInt(m.maxOutput)} tokens` : "Not reported"} />
        <Fact label="Price (input · output)" value={`${price(m.inputPriceMicros)} · ${price(m.outputPriceMicros)}`} />
        <Fact label="Intelligence" value={m.intelligence ? `${m.intelligence.value}/100 · ${m.intelligence.detail}` : "Not known"} />
        <Fact
          label="Tier"
          value={
            m.sizeTier ? `${TIER[m.sizeTier.value] ?? m.sizeTier.value}${m.sizeTier.source === "estimated" ? " (estimated from the name)" : ""}` : "Unknown"
          }
        />
        <Fact label="Guardrails" value={m.guardrails} />
        <Fact label="Seen" value={`first ${fmtRelative(m.firstSeenAt)} · last ${fmtRelative(m.lastSeenAt)}`} />
      </dl>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Connections</h3>
          <Button size="sm" onClick={() => test.mutate(undefined)} loading={test.isPending && test.variables === undefined}>
            {!(test.isPending && test.variables === undefined) && <FlaskConical className="size-3.5" aria-hidden />} Test all
          </Button>
        </div>
        {m.connections.length === 0 ? (
          <p className="text-sm text-ink-2">No connection lists this model any more.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <Table>
              <thead>
                <tr>
                  <Th>Connection</Th>
                  <Th>Health</Th>
                  <Th className="text-right">Requests (24h)</Th>
                  <Th className="text-right">Success</Th>
                  <Th className="text-right">Avg reply</Th>
                  <Th className="text-right">First word</Th>
                  <Th>Last check</Th>
                  <Th>Last error</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {m.connections.map((c) => {
                  const r = results?.find((x) => x.keyId === c.keyId);
                  return (
                    <tr key={c.keyId}>
                      <Td>
                        <div className="font-medium">{c.name}</div>
                        <div className="text-xs text-ink-2">{c.keyless ? "without a key" : c.keyLabel}</div>
                      </Td>
                      <Td>
                        <HealthBadge health={c.health} title={c.listed ? undefined : "Not in this key's model list"} />
                      </Td>
                      <Td className="tabular text-right">{fmtCompact(c.requests24h)}</Td>
                      <Td className="tabular text-right">{c.successRate24h === null ? "—" : `${Math.round(c.successRate24h)}%`}</Td>
                      <Td className="tabular text-right">{c.avgLatencyMs === null ? "—" : `${(c.avgLatencyMs / 1000).toFixed(1)} s`}</Td>
                      <Td className="tabular text-right">{c.avgFirstTokenMs === null ? "—" : `${(c.avgFirstTokenMs / 1000).toFixed(1)} s`}</Td>
                      <Td className="text-xs whitespace-nowrap text-ink-2">
                        {r
                          ? `just now · ${(r.ms / 1000).toFixed(1)} s`
                          : c.lastCheckedAt
                            ? `${fmtRelative(c.lastCheckedAt)}${c.lastLatencyMs ? ` · ${(c.lastLatencyMs / 1000).toFixed(1)} s` : ""}`
                            : "never"}
                      </Td>
                      <Td className="max-w-72 truncate text-xs text-critical-ink" title={r && !r.ok ? r.message : (c.lastError ?? undefined)}>
                        {r ? r.ok ? <span className="text-good">Answered</span> : r.message : (c.lastError ?? "")}
                      </Td>
                      <Td className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Test ${c.name}`}
                          onClick={() => test.mutate(c.keyId)}
                          loading={test.isPending && test.variables === c.keyId}
                        >
                          {!(test.isPending && test.variables === c.keyId) && <FlaskConical className="size-3.5" aria-hidden />}
                        </Button>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}
        <p className="mt-2 text-xs text-ink-2">
          Measured numbers come from real chats in the last 24 hours. “Test” sends one tiny message (“Reply with OK”) through the connection. Tier, intelligence
          and speed ranks come from FreeLLMAPI's mid-2026 model list; “~” values are worked out from the model's name.
        </p>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
