import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import { Link } from "react-router";
import type { CallStats, KeyRow, ModelRow, ProviderRow, ProvidersResponse, QuotaLine, UsageRow } from "../../../shared/analytics.ts";
import { BarList } from "../../components/charts.tsx";
import { Button, cx, Empty, ErrorNote, Status, Table, Tag, Td, Th } from "../../components/ui.tsx";
import { fmtRelative } from "../../lib/format.ts";
import { fmtDollars, fmtNum, fmtRate, fmtSeconds, Folded, HealthPill, LoadingGrid, Panel, Section, useAnalytics } from "./common.tsx";
import { CapacityCell, unitFormat } from "./TokensTab.tsx";

function Chevron({ open, onClick, label }: { open: boolean; onClick: () => void; label: string }) {
  return (
    <Button size="sm" variant="ghost" aria-expanded={open} aria-label={label} onClick={onClick} className="px-1.5">
      {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
    </Button>
  );
}

function usageCells(u: UsageRow) {
  return (
    <>
      <Td className="tabular text-right">{fmtNum(u.requests)}</Td>
      <Td className="tabular text-right" title={`${fmtNum(u.ok)} answered, ${fmtNum(u.errors)} failed`}>
        {fmtRate(u.successRate)}
      </Td>
      <Td className="tabular text-right" title={`${fmtNum(u.inputTokens)} in · ${fmtNum(u.outputTokens)} out`}>
        {fmtNum(u.inputTokens + u.outputTokens)}
      </Td>
      <Td className="tabular text-right" title={u.unknownCostRequests ? `${u.unknownCostRequests} messages with no known price aren't included` : undefined}>
        {fmtDollars(u.inputCostMicros + u.outputCostMicros)}
        {u.unknownCostRequests > 0 && <span className="text-critical-ink">*</span>}
      </Td>
      <Td className="tabular text-right" title={u.avgTtftMs !== null ? `First word after ${fmtSeconds(u.avgTtftMs)} on average` : undefined}>
        {fmtSeconds(u.avgLatencyMs)}
      </Td>
    </>
  );
}

function callProblems(c: CallStats) {
  const parts = [
    c.rateLimited && `${fmtNum(c.rateLimited)} rate limited`,
    c.timeouts && `${fmtNum(c.timeouts)} timeouts`,
    c.authErrors && `${fmtNum(c.authErrors)} refused`,
    c.quotaErrors && `${fmtNum(c.quotaErrors)} quota`,
    c.otherErrors && `${fmtNum(c.otherErrors)} other`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : c.attempts ? "None" : "–";
}

function quotaText(q: QuotaLine) {
  const f = unitFormat(q.unit);
  const window = q.window === "total" ? "balance" : q.window === "unknown" ? "per window" : `per ${q.window}`;
  const value = q.limit === null ? `${q.remaining === null ? "–" : f(q.remaining)} left` : `${q.used === null ? "–" : f(q.used)} / ${f(q.limit)}`;
  const source = q.source === "admin" ? "you entered" : q.source === "balance" ? "balance check" : "reported by the provider";
  return `${q.unit === "usd" ? "Credit" : q.unit[0]!.toUpperCase() + q.unit.slice(1)} ${window}: ${value}${q.model ? ` (${q.model})` : ""} · ${source}`;
}

function KeyRowView({ k }: { k: KeyRow }) {
  return (
    <tr className="bg-surface-2/40">
      <Td />
      <Td>
        <div className="pl-2 text-sm">
          <span className="font-medium">{k.name}</span>
          {k.label && k.label !== k.name && <span className="text-ink-2"> · {k.label}</span>}
          {k.deleted && <Tag>deleted</Tag>}
        </div>
        {k.quotas.length > 0 ? (
          <ul className="mt-0.5 pl-2 text-xs text-ink-2">
            {k.quotas.map((q, i) => (
              <li key={i}>{quotaText(q)}</li>
            ))}
          </ul>
        ) : (
          <div className="pl-2 text-xs text-muted">{k.unlimited ? "No limit (you said so)" : "Quota not reported"}</div>
        )}
      </Td>
      <Td>
        <HealthPill health={k.health} title={k.status === "INVALID" ? "The provider rejected this key" : undefined} />
      </Td>
      <Td />
      {usageCells(k.usage)}
      <Td className="text-xs text-ink-2">{callProblems(k.calls)}</Td>
      <Td className="text-xs whitespace-nowrap text-ink-2">
        {k.calls.lastOkAt ? fmtRelative(k.calls.lastOkAt) : "never"}
        {k.calls.lastFailAt && <div className="text-critical-ink">failed {fmtRelative(k.calls.lastFailAt)}</div>}
      </Td>
    </tr>
  );
}

function ProviderTable({ providers }: { providers: ProviderRow[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  // A new set every time: React may run this twice (StrictMode), so it must not change the old one.
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  if (!providers.length) return <Empty>No providers.</Empty>;
  return (
    <Table>
      <thead>
        <tr>
          <Th className="w-8" />
          <Th>Provider</Th>
          <Th>Health</Th>
          <Th>Quota left</Th>
          <Th className="text-right">Messages</Th>
          <Th className="text-right">Success</Th>
          <Th className="text-right">Tokens</Th>
          <Th className="text-right">Cost</Th>
          <Th className="text-right">Avg reply</Th>
          <Th>Failed calls</Th>
          <Th>Last answer</Th>
        </tr>
      </thead>
      <tbody>
        {providers.map((pr) => (
          <Fragment key={pr.id}>
            <tr>
              <Td>
                {pr.keys.length > 0 && (
                  <Chevron open={open.has(pr.id)} onClick={() => toggle(pr.id)} label={`${open.has(pr.id) ? "Hide" : "Show"} ${pr.name}'s connections`} />
                )}
              </Td>
              <Td>
                {pr.deleted ? (
                  <span className="font-medium text-ink-2">{pr.name}</span>
                ) : (
                  <Link to={`/providers/${pr.id}`} className="font-medium hover:underline">
                    {pr.name}
                  </Link>
                )}
                <div className="text-xs text-ink-2">
                  {pr.deleted ? "Disconnected (history only)" : `${pr.connections} connection${pr.connections === 1 ? "" : "s"}`}
                  {pr.keys.length > 1 && " · combined"}
                </div>
              </Td>
              <Td>
                <HealthPill health={pr.health} />
              </Td>
              <Td>{pr.deleted ? "–" : <CapacityCell buckets={pr.capacity} />}</Td>
              {usageCells(pr.usage)}
              <Td className="text-xs text-ink-2">{callProblems(pr.calls)}</Td>
              <Td className="text-xs whitespace-nowrap text-ink-2">{pr.calls.lastOkAt ? fmtRelative(pr.calls.lastOkAt) : pr.deleted ? "–" : "never"}</Td>
            </tr>
            {open.has(pr.id) && pr.keys.map((k) => <KeyRowView key={k.id} k={k} />)}
          </Fragment>
        ))}
      </tbody>
    </Table>
  );
}

const CONN_STATUS: Record<string, ["good" | "warning" | "critical" | "neutral", string]> = {
  OK: ["good", "Working"],
  UNKNOWN: ["neutral", "Not tested"],
  UNAVAILABLE: ["critical", "Refused"],
  ERROR: ["warning", "Errors"],
  GONE: ["neutral", "Removed"],
};

function ModelTable({ models }: { models: ModelRow[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  // A new set every time: React may run this twice (StrictMode), so it must not change the old one.
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  if (!models.length) return <Empty>No model was used or assigned in this range.</Empty>;
  // Every model with messages shows; assigned ones with none fold away.
  const used = models.filter((m) => m.usage.requests > 0).length;
  return (
    <Folded items={models} first={Math.max(used, 5)} bar more={(n) => `Show ${n} more with no messages in this range`}>
      {(shown) => (
        <Table>
          <thead>
            <tr>
              <Th className="w-8" />
              <Th>Model</Th>
              <Th>Providers</Th>
              <Th className="text-right">Working</Th>
              <Th className="text-right">Messages</Th>
              <Th className="text-right">Success</Th>
              <Th className="text-right">Tokens</Th>
              <Th className="text-right">Cost</Th>
              <Th className="text-right">Avg reply</Th>
              <Th className="text-right">First word</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <Fragment key={m.key}>
                <tr>
                  <Td>
                    {m.connections.length > 0 && (
                      <Chevron open={open.has(m.key)} onClick={() => toggle(m.key)} label={`${open.has(m.key) ? "Hide" : "Show"} connections for ${m.name}`} />
                    )}
                  </Td>
                  <Td>
                    <div className="font-medium">{m.name}</div>
                    {m.assignedTo.length > 0 && (
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {m.assignedTo.map((a) => (
                          <Tag key={a} tone="accent">
                            {a}
                          </Tag>
                        ))}
                      </div>
                    )}
                  </Td>
                  <Td className="text-sm text-ink-2">{m.providers.join(", ") || "–"}</Td>
                  <Td className="tabular text-right" title="Connections that can serve this model now / all connections listing it">
                    {m.connectionsTotal ? `${m.available}/${m.connectionsTotal}` : "–"}
                  </Td>
                  {usageCells(m.usage)}
                  <Td className="tabular text-right">{fmtSeconds(m.usage.avgTtftMs)}</Td>
                </tr>
                {open.has(m.key) &&
                  m.connections.map((c) => {
                    const [tone, label] = CONN_STATUS[c.status] ?? ["neutral", c.status];
                    return (
                      <tr key={`${c.keyId}|${c.providerModelId}|${c.upstreamModel}`} className="bg-surface-2/40">
                        <Td />
                        <Td>
                          <div className="pl-2 text-sm">{c.keyName}</div>
                          <div className="pl-2 font-mono text-[11px] text-ink-2">{c.upstreamModel}</div>
                        </Td>
                        <Td>
                          <Status tone={tone}>{label}</Status>
                        </Td>
                        <Td className="text-xs text-ink-2">{callProblems(c.calls)}</Td>
                        {usageCells(c.usage)}
                        <Td className="tabular text-right">{fmtSeconds(c.usage.avgTtftMs)}</Td>
                      </tr>
                    );
                  })}
              </Fragment>
            ))}
          </tbody>
        </Table>
      )}
    </Folded>
  );
}

export function ProvidersTab() {
  const q = useAnalytics<ProvidersResponse>("providers");
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const live = d.providers.filter((p) => p.usage.requests > 0);
  const providersTotal = d.providers.reduce((s, p) => s + p.usage.requests, 0);
  const anyCost = live.some((p) => p.usage.inputCostMicros + p.usage.outputCostMicros > 0);
  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      <Section
        title="Providers"
        description="Combined figures per provider; open one to see each connection (API key) on its own. Quotas are what's known: limits you entered, limits the provider reports, or balances."
      >
        <Panel title={`${d.providers.filter((p) => !p.deleted).length} connected`} padded={false}>
          <ProviderTable providers={d.providers} />
        </Panel>
        <p className="mt-2 text-xs text-muted">
          {fmtNum(providersTotal)} messages through providers + {fmtNum(d.notRouted.requests)} not routed (identity replies and messages with no model or key to
          send them to) = {fmtNum(d.totals.requests)} in total. * = some messages used a paid model with no known price.
        </p>
      </Section>

      {live.length > 1 && (
        <Section title="Provider comparison" description="Only providers with messages in the range.">
          <div className={cx("grid gap-4", anyCost ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
            <Panel title="Success rate">
              <BarList
                rows={live.map((p) => ({ key: p.id, label: p.name, value: (p.usage.successRate ?? 0) * 100, color: "var(--s3)" }))}
                format={(n) => `${n.toFixed(1)}%`}
              />
            </Panel>
            <Panel title="Average reply time" hint="Lower is better.">
              <BarList
                rows={live.map((p) => ({ key: p.id, label: p.name, value: p.usage.avgLatencyMs ?? 0, color: "var(--s2)" }))}
                format={(n) => fmtSeconds(n)}
              />
            </Panel>
            {anyCost && (
              <Panel title="Cost per 1,000 tokens">
                <BarList
                  rows={live.map((p) => {
                    const tokens = p.usage.inputTokens + p.usage.outputTokens;
                    return {
                      key: p.id,
                      label: p.name,
                      value: tokens ? ((p.usage.inputCostMicros + p.usage.outputCostMicros) / tokens) * 1000 : 0,
                      color: "var(--s5)",
                    };
                  })}
                  format={(n) => fmtDollars(n)}
                  empty="All free."
                />
              </Panel>
            )}
          </div>
          {!anyCost && <p className="mt-2 text-xs text-muted">No provider cost in this range: every message used a free model.</p>}
        </Section>
      )}

      <Section
        title="Models"
        description="The same model from several providers is shown once; open it to see each connection that serves it. Assigned models are listed even when unused."
      >
        <Panel title={`${d.models.length} model${d.models.length === 1 ? "" : "s"}`} padded={false}>
          <ModelTable models={d.models} />
        </Panel>
      </Section>
    </div>
  );
}
