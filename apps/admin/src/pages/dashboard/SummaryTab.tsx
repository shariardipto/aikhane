import { Banknote, Bot, Coins, Gauge, MessageSquare, PiggyBank, Timer, UserCheck, Wifi } from "lucide-react";
import { Link } from "react-router";
import type { SummaryResponse } from "../../../shared/analytics.ts";
import { BarList, ShareBar, TimeChart } from "../../components/charts.tsx";
import { cx, ErrorNote, Table, Td, Th } from "../../components/ui.tsx";
import {
  AlertList,
  plural,
  fmtDollars,
  fmtNum,
  fmtPct,
  fmtRate,
  fmtSeconds,
  fmtTaka,
  KpiTile,
  LoadingGrid,
  Panel,
  planColor,
  StatusBanner,
  useAnalytics,
  useDashboardParams,
} from "./common.tsx";
import { CapacityPanel } from "./TokensTab.tsx";

export function SummaryTab() {
  const q = useAnalytics<SummaryResponse>("summary", { refetchMs: 60_000 });
  const p = useDashboardParams();
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const k = d.kpis;
  const x = d.series.map((s) => ({ label: s.label, fullLabel: s.fullLabel }));
  const compare = Boolean(d.range.previous);
  // Capacity gets its own box only when some limit is known.
  const knownLimits = d.capacity.buckets.length > 0;
  const fx = d.fx.rate ? `at ৳${d.fx.rate.toFixed(2)}/$` : "no exchange rate yet";

  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      {/* The Alerts card below lists the problems, so the banner only states the status. */}
      <StatusBanner
        level={d.status.level}
        reasons={[]}
        alerts={d.status.openAlerts}
        action={
          <button className="text-sm text-accent hover:underline" onClick={() => p.set({ tab: "health" })}>
            System health →
          </button>
        }
      />
      <p className="mb-3 text-sm text-ink-2">
        {d.range.label}
        {compare && <> · compared with {d.range.previous!.label}</>}
      </p>

      <div className="mb-6 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Messages answered"
          value={fmtNum(k.answered.value)}
          k={k.answered}
          icon={<MessageSquare className="size-3.5" />}
          color="var(--s1)"
          spark={d.series.map((s) => s.ok)}
          sub={`${fmtNum(k.requests.value)} sent · ${fmtNum(k.failed.value)} failed`}
        />
        <KpiTile
          label="Active people"
          value={fmtNum(k.activeUsers.value)}
          k={k.activeUsers}
          icon={<UserCheck className="size-3.5" />}
          color="var(--s3)"
          sub={`+${plural(k.newUsers.value, "sign-up")} · ${plural(k.activeGuests.value, "guest")}`}
          hint="Signed-in people who sent at least one message in the range. Guests are counted separately."
        />
        <KpiTile
          label="Tokens"
          value={fmtNum(k.tokens.value)}
          k={k.tokens}
          better="none"
          icon={<Bot className="size-3.5" />}
          color="var(--s7)"
          spark={d.series.map((s) => s.inputTokens + s.outputTokens)}
          sub={`${fmtNum(k.inputTokens.value)} in · ${fmtNum(k.outputTokens.value)} out`}
        />
        <KpiTile
          label="Online now"
          value={fmtNum(k.onlineNow.value)}
          icon={<Wifi className="size-3.5" />}
          color="var(--s6)"
          sub="Sent a message in the last 5 minutes"
        />
        <KpiTile
          label="Provider cost"
          value={fmtDollars(k.costMicros.value)}
          k={k.costMicros}
          better="down"
          icon={<Coins className="size-3.5" />}
          color="var(--s2)"
          spark={d.series.map((s) => s.costMicros)}
          sub={d.fx.rate ? `≈ ${fmtTaka(k.costBdt.value)} ${fx}` : fx}
          hint="What AiKhane pays AI providers for the messages in this range. Free models cost nothing."
        />
        <KpiTile
          label="Revenue earned"
          value={fmtTaka(k.revenueEarnedBdt.value)}
          k={k.revenueEarnedBdt}
          icon={<Banknote className="size-3.5" />}
          color="var(--s3)"
          sub={`${fmtTaka(k.cashBdt.value)} cash collected`}
          hint="Each pass's price spread evenly over its days; the part inside this range. Cash collected is what was approved in the range, less refunds."
        />
        <KpiTile
          label="Estimated profit"
          value={fmtTaka(k.profitBdt.value)}
          k={k.profitBdt}
          icon={<PiggyBank className="size-3.5" />}
          color={k.profitBdt.value >= 0 ? "var(--s6)" : "var(--critical)"}
          sub="Earned − provider cost − other expenses"
          hint="An estimate for running the business, not accounting figures."
        />
        <KpiTile
          label="Success rate"
          value={fmtPct(k.successRate.value)}
          k={k.successRate}
          icon={<Gauge className="size-3.5" />}
          color="var(--s5)"
          sub={
            <span className="inline-flex items-center gap-1">
              <Timer className="size-3" aria-hidden /> Typical reply {fmtSeconds(k.p50LatencyMs.value || null)}
            </span>
          }
          hint="Answered ÷ (answered + failed). Messages people cancelled aren't counted."
        />
      </div>

      <div className="mb-6 grid gap-4 xl:grid-cols-[2fr_1fr]">
        <Panel title="Messages" hint="Answered and failed messages per period; the dashed line is the previous period's total.">
          <TimeChart
            x={x}
            ariaLabel="Messages answered and failed over time"
            series={[
              { key: "ok", name: "Answered", color: "var(--s1)", values: d.series.map((s) => s.ok) },
              { key: "err", name: "Failed", color: "var(--critical)", values: d.series.map((s) => s.errors) },
              ...(compare
                ? [{ key: "prev", name: "Previous period", color: "var(--muted)", values: d.series.map((s) => s.prev?.requests ?? 0), overlay: true }]
                : []),
            ]}
          />
        </Panel>
        <Panel
          title="Alerts"
          actions={
            <button className="text-sm text-accent hover:underline" onClick={() => p.set({ tab: "health" })}>
              All alerts
            </button>
          }
        >
          <div className="max-h-80 overflow-y-auto pr-1">
            <AlertList alerts={d.alerts} />
          </div>
        </Panel>
      </div>

      <div className={cx("mb-6 grid gap-4", knownLimits && "xl:grid-cols-[2fr_1fr]")}>
        <Panel title="Tokens" hint="Tokens sent to models (input) and generated by them (output).">
          <TimeChart
            x={x}
            ariaLabel="Input and output tokens over time"
            series={[
              { key: "in", name: "Input", color: "var(--s1)", values: d.series.map((s) => s.inputTokens) },
              { key: "out", name: "Output", color: "var(--s2)", values: d.series.map((s) => s.outputTokens) },
              ...(compare
                ? [{ key: "prev", name: "Previous period", color: "var(--muted)", values: d.series.map((s) => s.prev?.tokens ?? 0), overlay: true }]
                : []),
            ]}
          />
          {!knownLimits && (
            <p className="mt-3 border-t border-line pt-3 text-xs text-ink-2">
              Capacity: no limits known yet ({d.capacity.connections} active connection{d.capacity.connections === 1 ? "" : "s"}, {d.capacity.notReported} not
              reported).{" "}
              <button className="text-accent hover:underline" onClick={() => p.set({ tab: "tokens" })}>
                Tokens &amp; capacity →
              </button>
            </p>
          )}
        </Panel>
        {knownLimits && <CapacityPanel capacity={d.capacity} compact />}
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Panel
          title="Busiest providers"
          actions={
            <button className="text-sm text-accent hover:underline" onClick={() => p.set({ tab: "providers" })}>
              Details
            </button>
          }
        >
          <BarList
            rows={d.topProviders.map((x) => ({
              key: x.id,
              label: x.name,
              value: x.requests,
              detail: `${fmtNum(x.tokens)} tokens · ${fmtDollars(x.costMicros)} · ${fmtRate(x.successRate)} success`,
            }))}
            format={(n) => plural(n, "message")}
            empty="No provider answered anything in this range."
          />
        </Panel>
        <Panel title="Busiest models">
          <BarList
            rows={d.topModels.map((x) => ({
              key: x.key,
              label: x.name,
              value: x.requests,
              color: "var(--s7)",
              detail: `${fmtNum(x.tokens)} tokens · ${fmtRate(x.successRate)} success`,
            }))}
            format={(n) => plural(n, "message")}
            empty="No model answered anything in this range."
          />
        </Panel>
      </div>

      <Panel
        title="Plans at a glance"
        padded={false}
        actions={
          <button className="text-sm text-accent hover:underline" onClick={() => p.set({ tab: "users" })}>
            Users & plans
          </button>
        }
      >
        <Table>
          <thead>
            <tr>
              <Th>Plan</Th>
              <Th className="text-right">People now</Th>
              <Th className="text-right">Active</Th>
              <Th className="text-right">Messages</Th>
              <Th className="text-right">Tokens</Th>
              <Th className="text-right">Provider cost</Th>
              <Th className="text-right">Revenue earned</Th>
              <Th>Share of messages</Th>
            </tr>
          </thead>
          <tbody>
            {d.plans.map((pl, i) => {
              const total = d.plans.reduce((s, x) => s + x.usage.requests, 0);
              return (
                <tr key={pl.id}>
                  <Td>
                    <span className="flex items-center gap-2 font-medium">
                      <span className="inline-block size-2.5 rounded-sm" style={{ background: planColor(pl.id, i) }} aria-hidden />
                      {pl.name}
                    </span>
                  </Td>
                  <Td className="tabular text-right">{fmtNum(pl.holders)}</Td>
                  <Td className="tabular text-right">{fmtNum(pl.activeUsers)}</Td>
                  <Td className="tabular text-right">{fmtNum(pl.usage.requests)}</Td>
                  <Td className="tabular text-right">{fmtNum(pl.usage.inputTokens + pl.usage.outputTokens)}</Td>
                  <Td className="tabular text-right">{fmtDollars(pl.usage.inputCostMicros + pl.usage.outputCostMicros)}</Td>
                  <Td className="tabular text-right">{pl.priceBdt > 0 ? fmtTaka(pl.revenueEarnedBdt) : "–"}</Td>
                  <Td className="w-40">
                    <ShareBar value={pl.usage.requests} total={total} color={planColor(pl.id, i)} />
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Panel>
      <p className="mt-4 text-xs text-muted">
        Data refreshed {d.refreshedAt ? new Date(d.refreshedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "–"}. Request details are
        in{" "}
        <Link to="/logs" className="text-accent hover:underline">
          Request logs
        </Link>
        .
      </p>
    </div>
  );
}
