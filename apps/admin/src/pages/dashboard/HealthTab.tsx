import { Database, Server, Shapes, Waypoints, Workflow } from "lucide-react";
import type { HealthResponse } from "../../../shared/analytics.ts";
import { BarList, TimeChart } from "../../components/charts.tsx";
import { Empty, ErrorNote, Status, Table, Td, Th } from "../../components/ui.tsx";
import { fmtRelative } from "../../lib/format.ts";
import { AlertList, fmtNum, fmtRate, fmtSeconds, Folded, HealthPill, LevelPill, LoadingGrid, Panel, Section, StatusBanner, useAnalytics } from "./common.tsx";

const LAYER_ICON: Record<string, typeof Server> = { database: Database, jobs: Workflow, chat: Waypoints, modes: Shapes, providers: Server };
const GROUP: Record<string, { name: string; color: string; note: string }> = {
  setup: { name: "Setup", color: "var(--s4)", note: "No model assigned, or no usable connection" },
  rejected: { name: "Rejected requests", color: "var(--s2)", note: "The provider said the request was invalid (often too long)" },
  provider: { name: "Provider failures", color: "var(--critical)", note: "Rate limits, refused keys, timeouts, outages" },
  stream: { name: "Broken replies", color: "var(--s7)", note: "The reply started but stopped, or came back empty" },
  cancelled: { name: "Cancelled", color: "var(--muted)", note: "The person stopped the reply" },
};
const KIND: Record<string, string> = {
  rate_limited: "Rate limited",
  model_busy: "Model busy upstream",
  quota: "Quota used up",
  auth: "Key refused",
  forbidden: "Model not allowed",
  region: "Region blocked",
  not_found: "Model not found",
  server: "Provider error",
  network: "Unreachable",
  timeout: "Timed out",
  providers_unavailable: "All providers busy",
  no_routes: "No model assigned",
  no_keys: "No usable connection",
  bad_request: "Invalid request",
  stream_error: "Reply broke off",
  empty_reply: "Empty reply",
  aborted: "Cancelled",
};

export function HealthTab() {
  const q = useAnalytics<HealthResponse>("health", { refetchMs: 30_000 });
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const open = d.alerts.filter((a) => !a.resolvedAt);
  const resolved = d.alerts.filter((a) => a.resolvedAt);
  // Problems first, then the busiest; quiet working routes fold away.
  const broken = (r: (typeof d.routes)[number]) => r.enabled && r.working === 0;
  const routes = [...d.routes].sort((a, b) => Number(broken(b)) - Number(broken(a)) || b.calls.attempts - a.calls.attempts);
  const groups = Object.keys(GROUP).map((g) => ({ g, count: d.failures.filter((f) => f.group === g).reduce((s, f) => s + f.count, 0) }));

  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      <StatusBanner
        level={d.status.level}
        reasons={d.status.reasons}
        alerts={d.status.openAlerts}
        action={<span className="text-xs text-ink-2">Checks every 30 seconds while open</span>}
      />

      <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {d.layers.map((l) => {
          const Icon = LAYER_ICON[l.id] ?? Server;
          return (
            <div key={l.id} className="rounded-xl border border-line bg-surface p-4">
              <div className="mb-2 flex flex-col items-start gap-1.5">
                <span className="flex items-center gap-2 text-sm font-medium text-ink">
                  <Icon className="size-4 text-ink-2" aria-hidden />
                  {l.name}
                </span>
                <LevelPill level={l.level} />
              </div>
              <p className="text-xs text-ink-2">{l.detail}</p>
            </div>
          );
        })}
      </div>

      <Section title="Incidents and alerts" description="Open problems first. Alerts resolve themselves when the problem clears.">
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title={`Open (${open.length})`}>
            <AlertList alerts={open} />
          </Panel>
          <Panel title={`Resolved in this range (${resolved.length})`}>
            <AlertList alerts={resolved} merge first={5} empty="Nothing resolved in this range." />
          </Panel>
        </div>
      </Section>

      <Section title="Failed messages" description={`${d.range.label}. Where a failure comes from tells you what to fix.`}>
        <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
          <Panel title="By cause">
            <BarList
              rows={groups
                .filter((x) => x.count > 0)
                .map((x) => ({ key: x.g, label: GROUP[x.g]!.name, value: x.count, color: GROUP[x.g]!.color, detail: GROUP[x.g]!.note }))}
              format={fmtNum}
              empty="No failed messages in this range."
            />
          </Panel>
          <Panel title="By reason" padded={false}>
            {d.failures.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Reason</Th>
                    <Th>Cause</Th>
                    <Th className="text-right">Messages</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.failures.map((f) => (
                    <tr key={f.kind}>
                      <Td>{KIND[f.kind] ?? f.kind}</Td>
                      <Td className="text-ink-2">{GROUP[f.group]?.name}</Td>
                      <Td className="tabular text-right">{fmtNum(f.count)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <Empty>No failed messages in this range.</Empty>
            )}
          </Panel>
        </div>
      </Section>

      <Section title="Providers and connections">
        <Panel title="Health by provider" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Provider / connection</Th>
                <Th>Status</Th>
                <Th className="text-right">Calls</Th>
                <Th className="text-right">Success</Th>
                <Th className="text-right">Failure</Th>
                <Th className="text-right">Rate limited</Th>
                <Th className="text-right">Timeouts</Th>
                <Th className="text-right">Refused</Th>
                <Th className="text-right">Quota</Th>
                <Th className="text-right">Avg call</Th>
                <Th>Last success</Th>
                <Th>Last failure</Th>
              </tr>
            </thead>
            <tbody>
              {d.providers
                .filter((p) => !p.deleted)
                .flatMap((p) => [
                  { id: p.id, name: p.name, health: p.health, calls: p.calls, sub: false },
                  ...p.keys.filter((k) => !k.deleted).map((k) => ({ id: k.id, name: k.name, health: k.health, calls: k.calls, sub: true })),
                ])
                .map((r) => {
                  const failed = r.calls.attempts - r.calls.okCalls;
                  return (
                    <tr key={r.id} className={r.sub ? "bg-surface-2/40" : undefined}>
                      <Td className={r.sub ? "pl-8 text-sm" : "font-medium"}>{r.name}</Td>
                      <Td>
                        <HealthPill health={r.health} />
                      </Td>
                      <Td className="tabular text-right">{fmtNum(r.calls.attempts)}</Td>
                      <Td className="tabular text-right">{r.calls.attempts ? fmtRate(r.calls.okCalls / r.calls.attempts) : "–"}</Td>
                      <Td className="tabular text-right">{r.calls.attempts ? fmtRate(failed / r.calls.attempts) : "–"}</Td>
                      <Td className="tabular text-right">{fmtNum(r.calls.rateLimited)}</Td>
                      <Td className="tabular text-right">{fmtNum(r.calls.timeouts)}</Td>
                      <Td className="tabular text-right">{fmtNum(r.calls.authErrors)}</Td>
                      <Td className="tabular text-right">{fmtNum(r.calls.quotaErrors)}</Td>
                      <Td className="tabular text-right">{fmtSeconds(r.calls.avgCallMs)}</Td>
                      <Td className="text-xs whitespace-nowrap text-ink-2">{r.calls.lastOkAt ? fmtRelative(r.calls.lastOkAt) : "never"}</Td>
                      <Td className="text-xs whitespace-nowrap text-ink-2">{r.calls.lastFailAt ? fmtRelative(r.calls.lastFailAt) : "–"}</Td>
                    </tr>
                  );
                })}
            </tbody>
          </Table>
        </Panel>
        <Panel title="Assigned models" hint="Each mode's models and whether a connection can serve them right now." padded={false} className="mt-4">
          {d.routes.length ? (
            <Folded items={routes} first={8} bar>
              {(shown) => (
                <Table>
                  <thead>
                    <tr>
                      <Th>Mode</Th>
                      <Th>Model</Th>
                      <Th>Provider</Th>
                      <Th>Available</Th>
                      <Th className="text-right">Calls</Th>
                      <Th className="text-right">Success</Th>
                      <Th>Last success</Th>
                      <Th>Last failure</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={`${r.modelId}|${r.providerId}|${r.upstreamModel}`}>
                        <Td className="font-medium">{r.mode}</Td>
                        <Td className="font-mono text-xs">{r.upstreamModel}</Td>
                        <Td>{r.providerName}</Td>
                        <Td>
                          {!r.enabled ? (
                            <Status tone="neutral">Off</Status>
                          ) : r.working > 0 ? (
                            <Status tone="good">{`${r.working} of ${r.connections} connections`}</Status>
                          ) : (
                            <Status tone="critical">{r.connections ? "No working connection" : "No connection"}</Status>
                          )}
                        </Td>
                        <Td className="tabular text-right">{fmtNum(r.calls.attempts)}</Td>
                        <Td className="tabular text-right">{r.calls.attempts ? fmtRate(r.calls.okCalls / r.calls.attempts) : "–"}</Td>
                        <Td className="text-xs text-ink-2">{r.calls.lastOkAt ? fmtRelative(r.calls.lastOkAt) : "never"}</Td>
                        <Td className="text-xs text-ink-2">{r.calls.lastFailAt ? fmtRelative(r.calls.lastFailAt) : "–"}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Folded>
          ) : (
            <Empty>No model is assigned to any mode yet.</Empty>
          )}
        </Panel>
      </Section>

      <Section title="Infrastructure">
        <div className="grid gap-4 xl:grid-cols-[1fr_2fr]">
          <Panel title="Uptime and database">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-ink-2">Uptime (checks passing)</dt>
                <dd className="text-xl font-semibold">{d.uptime.ratio === null ? "–" : `${(d.uptime.ratio * 100).toFixed(2)}%`}</dd>
              </div>
              <div>
                <dt className="text-ink-2">Database now</dt>
                <dd className="text-xl font-semibold">{fmtSeconds(d.uptime.liveDbMs)}</dd>
              </div>
              <div>
                <dt className="text-ink-2">Checks in range</dt>
                <dd>{fmtNum(d.uptime.checks)}</dd>
              </div>
              <div>
                <dt className="text-ink-2">Last check</dt>
                <dd>{d.uptime.lastCheckAt ? fmtRelative(d.uptime.lastCheckAt) : "none yet"}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted">
              The API Worker checks the database every 5 minutes. Uptime is the share of 5-minute slots with a passing check since checks began. There's no
              request queue to watch: each message goes straight to a provider.
            </p>
          </Panel>
          <Panel title="Database response time">
            <TimeChart
              x={d.dbSeries.map((s) => ({ label: s.label, fullLabel: s.fullLabel }))}
              kind="line"
              ariaLabel="Database response time"
              format={(n) => `${Math.round(n)} ms`}
              series={[{ key: "db", name: "Response time", color: "var(--s1)", values: d.dbSeries.map((s) => s.ms) }]}
              empty="No health checks recorded in this range."
            />
          </Panel>
        </div>
      </Section>

      <Section title="Recent errors" description="The latest failed provider calls and messages that couldn't be sent. No message text is shown.">
        <Panel title="Error log" padded={false}>
          {d.recentErrors.length ? (
            <Folded items={d.recentErrors} first={6} bar>
              {(shown) => (
                <Table>
                  <thead>
                    <tr>
                      <Th>When</Th>
                      <Th>Where</Th>
                      <Th>Reason</Th>
                      <Th>Provider said</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((e, i) => (
                      <tr key={i}>
                        <Td className="text-xs whitespace-nowrap text-ink-2">{fmtRelative(e.at)}</Td>
                        <Td className="text-sm">
                          {e.connection ?? "–"}
                          {e.model && <div className="font-mono text-[11px] text-ink-2">{e.model}</div>}
                        </Td>
                        <Td className="text-sm whitespace-nowrap">
                          {KIND[e.kind] ?? e.kind}
                          {e.status && <span className="text-ink-2"> ({e.status})</span>}
                        </Td>
                        <Td className="max-w-md truncate text-xs text-ink-2" title={e.message ?? undefined}>
                          {e.message ?? "–"}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Folded>
          ) : (
            <Empty>No errors recorded.</Empty>
          )}
        </Panel>
      </Section>
      <p className="text-xs text-muted">Health is worked out from real messages and the 5-minute database check: watching this page never calls a provider.</p>
    </div>
  );
}
