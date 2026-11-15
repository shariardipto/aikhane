import { Link } from "react-router";
import type { CapacityBucket, CapacityOverview, Grain, TokensResponse } from "../../../shared/analytics.ts";
import { Meter, SplitBar, TimeChart } from "../../components/charts.tsx";
import { cx, ErrorNote, Table, Td, Th } from "../../components/ui.tsx";
import { fmtRelative } from "../../lib/format.ts";
import { fmtDollars, fmtNum, fmtPct, KpiTile, LoadingGrid, Panel, Section, useAnalytics, useDashboardParams } from "./common.tsx";
import { TokenSaverSection } from "./TokenSaver.tsx";

const BUCKET_LABEL: Record<string, string> = {
  "tokens:day": "Tokens per day",
  "requests:day": "Requests per day",
  "tokens:month": "Tokens per month",
  "requests:month": "Requests per month",
  "usd:total": "Credit balance",
  "tokens:total": "Tokens (total)",
  "requests:total": "Requests (total)",
  "usd:day": "Credit per day",
  "usd:month": "Credit per month",
};
export const bucketLabel = (b: { unit: string; window: string }) => BUCKET_LABEL[`${b.unit}:${b.window}`] ?? `${b.unit} per ${b.window}`;
export const unitFormat = (unit: string) => (unit === "usd" ? (n: number) => `$${n.toFixed(n < 10 ? 2 : 0)}` : fmtNum);

export function CapacityPanel({ capacity, compact }: { capacity: CapacityOverview; compact?: boolean }) {
  const c = capacity;
  return (
    <Panel
      title="Capacity"
      hint="What your connections are allowed, where it's known: limits you entered on a provider's page, limits providers report in their replies, and credit balances. Different units and time windows are never added together; connections marked as the same account count once."
    >
      {c.buckets.length ? (
        <div className="flex flex-col gap-3">
          {c.buckets.map((b) => (
            <div key={`${b.unit}:${b.window}`}>
              <Meter used={b.used} limit={b.limit} label={bucketLabel(b)} format={unitFormat(b.unit)} />
              <div className="mt-0.5 text-xs text-muted">
                {unitFormat(b.unit)(b.remaining)} left · known for {b.covered} of {c.connections} connection{c.connections === 1 ? "" : "s"}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink-2">
          No limits known yet. Providers that report limits show up here after their first message; you can also enter a connection's quota on its provider's
          page.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-3 text-xs text-ink-2">
        <span>
          {c.connections} active connection{c.connections === 1 ? "" : "s"}
        </span>
        <span>{c.unlimited} with no limit</span>
        <span className={cx(c.notReported > 0 && "text-ink")}>{c.notReported} not reported</span>
      </div>
      {!compact && c.other.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-accent">Per-minute and other limits ({c.other.length})</summary>
          <p className="mt-1 text-xs text-ink-2">Short windows refill constantly, so they're shown here but not added into the totals above.</p>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {c.other.map((o, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2">
                <span className="text-ink">
                  {o.connection}
                  {o.model && <span className="text-ink-2"> · {o.model}</span>}
                </span>
                <span className="tabular text-ink-2">
                  {o.remaining === null ? "–" : fmtNum(o.remaining)} / {o.limit === null ? "–" : fmtNum(o.limit)} {o.unit} per{" "}
                  {o.window === "unknown" ? "window (not stated)" : o.window}
                  {o.observedAt && ` · seen ${fmtRelative(o.observedAt)}`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

export function CapacityCell({ buckets }: { buckets: CapacityBucket[] }) {
  const main = buckets.find((b) => b.unit === "tokens") ?? buckets[0];
  if (!main) return <span className="text-xs text-ink-2">Not reported</span>;
  return (
    <div className="w-44">
      <Meter used={main.used} limit={main.limit} small />
      <div className="mt-0.5 text-xs text-ink-2">
        {unitFormat(main.unit)(main.remaining)} of {unitFormat(main.unit)(main.limit)} {bucketLabel(main).toLowerCase()} left
      </div>
    </div>
  );
}

const GRAINS: Array<{ id: Grain; label: string }> = [
  { id: "hour", label: "Hourly" },
  { id: "day", label: "Daily" },
  { id: "week", label: "Weekly" },
  { id: "month", label: "Monthly" },
];

export function TokensTab() {
  const q = useAnalytics<TokensResponse>("tokens");
  const p = useDashboardParams();
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const t = d.totals;
  const prev = d.previous;
  const total = t.inputTokens + t.outputTokens;
  const k = (v: number, pv: number | undefined) => ({ value: v, previous: pv ?? null });
  const x = d.series.map((s) => ({ label: s.label, fullLabel: s.fullLabel }));

  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      <div className="mb-6 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Tokens used"
          value={fmtNum(total)}
          k={k(total, prev ? prev.inputTokens + prev.outputTokens : undefined)}
          better="none"
          color="var(--s7)"
          spark={d.series.map((s) => s.inputTokens + s.outputTokens)}
          sub={d.range.label}
        />
        <KpiTile
          label="Input tokens"
          value={fmtNum(t.inputTokens)}
          k={k(t.inputTokens, prev?.inputTokens)}
          better="none"
          color="var(--s1)"
          sub="Sent to models: questions and history"
        />
        <KpiTile
          label="Output tokens"
          value={fmtNum(t.outputTokens)}
          k={k(t.outputTokens, prev?.outputTokens)}
          better="none"
          color="var(--s2)"
          sub="Written by models"
        />
        <KpiTile
          label="Per answered message"
          value={t.ok ? fmtNum(total / t.ok) : "–"}
          color="var(--s3)"
          sub={`${fmtPct(t.requests ? (t.estimatedRequests / t.requests) * 100 : 0)} of messages had estimated counts`}
          hint="Some providers don't report token usage; those counts are estimated from the text (about 4 characters per token)."
        />
      </div>

      <Section
        title="Token usage over time"
        description={prev ? `Dashed line: the previous period (${d.range.previous?.label}).` : undefined}
        actions={
          <div className="flex rounded-lg border border-line bg-surface p-0.5" role="radiogroup" aria-label="Group by">
            {GRAINS.map((g) => (
              <button
                key={g.id}
                role="radio"
                aria-checked={d.range.grain === g.id}
                onClick={() => p.set({ grain: g.id })}
                className={cx("rounded-md px-2.5 py-1 text-sm", d.range.grain === g.id ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:text-ink")}
              >
                {g.label}
              </button>
            ))}
          </div>
        }
      >
        <Panel title="Input and output tokens">
          <TimeChart
            x={x}
            ariaLabel="Tokens over time"
            series={[
              { key: "in", name: "Input", color: "var(--s1)", values: d.series.map((s) => s.inputTokens) },
              { key: "out", name: "Output", color: "var(--s2)", values: d.series.map((s) => s.outputTokens) },
              ...(prev
                ? [{ key: "prev", name: "Previous period", color: "var(--muted)", values: d.series.map((s) => s.prev?.tokens ?? 0), overlay: true }]
                : []),
            ]}
          />
          <div className="mt-4">
            <SplitBar
              parts={[
                { key: "in", name: "Input", value: t.inputTokens, color: "var(--s1)" },
                { key: "out", name: "Output", value: t.outputTokens, color: "var(--s2)" },
              ]}
            />
          </div>
        </Panel>
      </Section>

      <Section title="Capacity" description="How much your connections can still use, where providers or you have said so.">
        <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
          <CapacityPanel capacity={d.capacity} />
          <Panel title="By provider" padded={false}>
            <Table>
              <thead>
                <tr>
                  <Th>Provider</Th>
                  <Th className="text-right">Tokens in range</Th>
                  <Th className="text-right">Share</Th>
                  <Th>Remaining quota</Th>
                </tr>
              </thead>
              <tbody>
                {d.byProvider.map((pr) => {
                  const tokens = pr.inputTokens + pr.outputTokens;
                  return (
                    <tr key={pr.id}>
                      <Td>
                        {pr.deleted ? (
                          <span className="font-medium text-ink-2">{pr.name}</span>
                        ) : (
                          <Link to={`/providers/${pr.id}`} className="font-medium hover:underline">
                            {pr.name}
                          </Link>
                        )}
                      </Td>
                      <Td className="tabular text-right">{fmtNum(tokens)}</Td>
                      <Td className="tabular text-right">{total ? fmtPct((tokens / total) * 100) : "–"}</Td>
                      <Td>{pr.deleted ? <span className="text-xs text-ink-2">Disconnected</span> : <CapacityCell buckets={pr.capacity} />}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Panel>
        </div>
      </Section>
      <TokenSaverSection stats={d.saver} />
      <p className="text-xs text-muted">
        Provider cost for these tokens: {fmtDollars(t.inputCostMicros + t.outputCostMicros)} ({fmtDollars(t.inputCostMicros)} input,{" "}
        {fmtDollars(t.outputCostMicros)} output)
        {t.unknownCostRequests > 0 && ` · ${fmtNum(t.unknownCostRequests)} messages used a paid model with no known price and aren't included`}.
      </p>
    </div>
  );
}
