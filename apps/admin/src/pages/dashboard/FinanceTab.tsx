import { Banknote, Clock, Coins, HandCoins, PiggyBank, Receipt, RefreshCw, Trash2, Undo2, XCircle } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { EXPENSE_CATEGORIES, type FinanceResponse } from "../../../shared/analytics.ts";
import { BarList, SplitBar, TimeChart, Waterfall } from "../../components/charts.tsx";
import { Button, Empty, ErrorNote, Field, Input, Select, Table, Tag, Td, Th } from "../../components/ui.tsx";
import { api, useAction } from "../../lib/api.ts";
import { fmtDate } from "../../lib/format.ts";
import { fmtDollars, fmtNum, fmtPct, Folded, KpiTile, LoadingGrid, Panel, planColor, Section, useAnalytics } from "./common.tsx";

const todayDhaka = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

export function FinanceTab() {
  const q = useAnalytics<FinanceResponse>("finance");
  const [currency, setCurrency] = useState<"BDT" | "USD">("BDT");
  const refreshFx = useAction(() => api<{ rate: number }>("/api/admin/analytics/fx/refresh", { method: "POST" }), {
    success: (r) => `Exchange rate updated: ৳${r.rate.toFixed(2)} per $1`,
    invalidate: [["analytics"]],
  });
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  // Nothing cost money: one line instead of empty breakdowns.
  const noCost = d.costs.inputMicros + d.costs.outputMicros === 0 && d.costs.byProvider.every((x) => x.costMicros === 0);
  // Passes that were paid for or cost something first; the rest (nothing paid, nothing spent) fold away.
  const matters = (x: (typeof d.passes)[number]) => x.paidBdt > 0 || x.costBdt > 0;
  const passes = [...d.passes.filter(matters), ...d.passes.filter((x) => !matters(x))];
  const paidPasses = d.passes.filter(matters).length;
  const c = d.cards;
  const rate = d.fx.rate;
  const usdMode = currency === "USD" && rate !== null;
  /** Money that's in taka; shown in dollars when chosen. */
  const bdt = (n: number) =>
    usdMode ? `$${(n / rate!).toLocaleString("en-US", { maximumFractionDigits: n / rate! < 100 ? 2 : 0 })}` : `৳${Math.round(n).toLocaleString("en-IN")}`;
  const kpi = (k: { value: number; previous: number | null }) => k;

  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="text-sm">
          {rate !== null ? (
            <>
              <span className="text-lg font-semibold text-ink">$1 = ৳{rate.toFixed(2)}</span>
              <span className="ml-2 text-ink-2">
                {d.fx.source} · rate for {fmtDate(d.fx.date)} · fetched{" "}
                {d.fx.fetchedAt
                  ? new Date(d.fx.fetchedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
                  : "–"}
              </span>
              <div className="mt-0.5 text-xs text-ink-2">
                Provider costs are converted day by day at that day's rate. Profit figures are estimates, not accounting figures.
              </div>
            </>
          ) : (
            <span className="text-ink-2">No exchange rate yet: amounts in taka for provider costs can't be shown. Refresh to fetch one.</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-line bg-surface p-0.5" role="radiogroup" aria-label="Show money in">
            {(["BDT", "USD"] as const).map((cur) => (
              <button
                key={cur}
                role="radio"
                aria-checked={currency === cur}
                disabled={cur === "USD" && rate === null}
                onClick={() => setCurrency(cur)}
                className={`rounded-md px-2.5 py-1 text-sm ${currency === cur ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:text-ink"}`}
              >
                {cur === "BDT" ? "৳ Taka" : "$ Dollars"}
              </button>
            ))}
          </div>
          <Button size="sm" onClick={() => refreshFx.mutate()} loading={refreshFx.isPending}>
            {!refreshFx.isPending && <RefreshCw className="size-3.5" aria-hidden />} Refresh rate
          </Button>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Cash collected"
          value={bdt(c.cashBdt.value)}
          k={kpi(c.cashBdt)}
          icon={<Banknote className="size-3.5" />}
          color="var(--s3)"
          sub="Approved in the range, less refunds"
        />
        <KpiTile
          label="Revenue earned"
          value={bdt(c.earnedBdt.value)}
          k={kpi(c.earnedBdt)}
          icon={<HandCoins className="size-3.5" />}
          color="var(--s1)"
          sub="Pass prices spread over their days"
          hint="A 30-day pass bought on the 28th mostly counts next month, when it's used. This is what profit is measured against."
        />
        <KpiTile
          label="Provider cost"
          value={usdMode || rate === null ? fmtDollars(c.costMicros.value) : bdt(c.costBdt.value)}
          k={usdMode || rate === null ? kpi(c.costMicros) : kpi(c.costBdt)}
          better="down"
          icon={<Coins className="size-3.5" />}
          color="var(--s2)"
          sub={`${fmtDollars(c.costMicros.value)} paid to AI providers${c.unknownCostRequests ? ` · ${fmtNum(c.unknownCostRequests)} unpriced messages not included` : ""}`}
        />
        <KpiTile
          label="Estimated profit"
          value={bdt(c.profitBdt.value)}
          k={kpi(c.profitBdt)}
          icon={<PiggyBank className="size-3.5" />}
          color={c.profitBdt.value >= 0 ? "var(--s6)" : "var(--critical)"}
          sub={`After ${bdt(c.expensesBdt.value)} other expenses`}
        />
        <KpiTile
          label="Waiting for review"
          value={fmtNum(c.pending.count)}
          icon={<Clock className="size-3.5" />}
          color="var(--s4)"
          sub={`${bdt(c.pending.amountBdt)} pending (not counted as revenue)`}
        />
        <KpiTile
          label="Approved"
          value={fmtNum(c.approved.count)}
          icon={<Receipt className="size-3.5" />}
          color="var(--s3)"
          sub={`${bdt(c.approved.amountBdt)} in the range`}
        />
        <KpiTile
          label="Rejected"
          value={fmtNum(c.rejected.count)}
          icon={<XCircle className="size-3.5" />}
          color="var(--s8)"
          sub={`${bdt(c.rejected.amountBdt)} in the range`}
        />
        <KpiTile
          label="Refunded"
          value={fmtNum(c.refunded.count)}
          icon={<Undo2 className="size-3.5" />}
          color="var(--s5)"
          sub={`${bdt(c.refunded.amountBdt)} paid back in the range`}
        />
      </div>

      <div className="mb-8 grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Panel title="Profit for the range" hint="Revenue earned, minus what providers charged, minus other expenses.">
          <Waterfall
            format={bdt}
            steps={[
              { key: "rev", name: "Earned", value: c.earnedBdt.value, kind: "start" },
              { key: "cost", name: "Providers", value: c.costBdt.value, kind: "minus" },
              { key: "exp", name: "Expenses", value: c.expensesBdt.value, kind: "minus" },
              { key: "net", name: "Profit", value: c.profitBdt.value, kind: "total" },
            ]}
          />
        </Panel>
        <Panel title="Last 12 months" hint="Earned revenue against provider cost and other expenses, per Dhaka calendar month.">
          <TimeChart
            x={d.monthly.map((m) => ({ label: m.label, fullLabel: m.month }))}
            kind="line"
            ariaLabel="Revenue, costs and profit per month"
            format={bdt}
            series={[
              { key: "earned", name: "Earned", color: "var(--s1)", values: d.monthly.map((m) => m.earnedBdt) },
              { key: "cash", name: "Cash", color: "var(--s3)", values: d.monthly.map((m) => m.cashBdt) },
              { key: "cost", name: "Providers + expenses", color: "var(--s2)", values: d.monthly.map((m) => m.costBdt + m.expensesBdt) },
            ]}
          />
        </Panel>
      </div>

      <Section title="Profit by plan" description="For paid plans: what subscribers paid (earned in the range) against what serving them cost.">
        <Panel title="Plans" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Plan</Th>
                <Th className="text-right">Paying</Th>
                <Th className="text-right">Complimentary</Th>
                <Th className="text-right">Cash</Th>
                <Th className="text-right">Earned</Th>
                <Th className="text-right">Provider cost</Th>
                <Th className="text-right">Revenue / payer</Th>
                <Th className="text-right">Cost / subscriber</Th>
                <Th className="text-right">Gross profit</Th>
                <Th className="text-right">Margin</Th>
              </tr>
            </thead>
            <tbody>
              {d.byPlan.map((p, i) => (
                <tr key={p.planId}>
                  <Td>
                    <span className="flex items-center gap-2 font-medium">
                      <span className="inline-block size-2.5 rounded-sm" style={{ background: planColor(p.planId, i) }} aria-hidden />
                      {p.name}
                    </span>
                    <div className="text-xs text-ink-2">{bdt(p.priceBdt)} / pass</div>
                  </Td>
                  <Td className="tabular text-right">{fmtNum(p.payingSubscribers)}</Td>
                  <Td className="tabular text-right">{fmtNum(p.complimentary)}</Td>
                  <Td className="tabular text-right">{bdt(p.cashBdt)}</Td>
                  <Td className="tabular text-right">{bdt(p.earnedBdt)}</Td>
                  <Td className="tabular text-right" title={fmtDollars(p.costMicros)}>
                    {bdt(p.costBdt)}
                  </Td>
                  <Td className="tabular text-right">{p.avgRevenuePerSubscriberBdt === null ? "–" : bdt(p.avgRevenuePerSubscriberBdt)}</Td>
                  <Td className="tabular text-right">{p.avgCostPerSubscriberBdt === null ? "–" : bdt(p.avgCostPerSubscriberBdt)}</Td>
                  <Td className={`tabular text-right font-medium ${p.grossProfitBdt < 0 ? "text-critical-ink" : ""}`}>{bdt(p.grossProfitBdt)}</Td>
                  <Td className="tabular text-right">{fmtPct(p.marginPct)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      </Section>

      <Section title="Where the money goes" description="Provider cost in the range. Free models cost nothing and don't appear here.">
        {noCost ? (
          <p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">
            No provider cost in this range: every message used a free model, so there's nothing to break down by provider, model or plan.
          </p>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-3">
              <Panel title="By provider">
                <BarList
                  rows={d.costs.byProvider.map((x) => ({
                    key: x.id,
                    label: x.name,
                    value: x.costMicros,
                    detail: `${fmtNum(x.requests)} messages`,
                    color: "var(--s2)",
                  }))}
                  format={fmtDollars}
                  empty="No provider cost in this range."
                />
              </Panel>
              <Panel title="By model">
                <BarList
                  rows={d.costs.byModel.map((x) => ({
                    key: x.key,
                    label: x.name,
                    value: x.costMicros,
                    detail: `${fmtNum(x.requests)} messages`,
                    color: "var(--s7)",
                  }))}
                  format={fmtDollars}
                  empty="No provider cost in this range."
                />
              </Panel>
              <Panel title="By plan">
                <BarList
                  rows={d.costs.byPlan.map((x, i) => ({
                    key: x.id,
                    label: `${x.name} (${fmtNum(x.users)} active)`,
                    value: x.costMicros,
                    color: planColor(x.id, i),
                  }))}
                  format={fmtDollars}
                  empty="No provider cost in this range."
                />
              </Panel>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <Panel title="Input and output">
                <SplitBar
                  parts={[
                    { key: "in", name: "Input tokens", value: d.costs.inputMicros, color: "var(--s1)" },
                    { key: "out", name: "Output tokens", value: d.costs.outputMicros, color: "var(--s2)" },
                  ]}
                  format={fmtDollars}
                />
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-ink-2">Per answered message</dt>
                    <dd className="font-semibold">{d.costs.perMessageMicros === null ? "–" : fmtDollars(d.costs.perMessageMicros)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-2">Per active person</dt>
                    <dd className="font-semibold">{d.costs.perActiveUserMicros === null ? "–" : fmtDollars(d.costs.perActiveUserMicros)}</dd>
                  </div>
                </dl>
              </Panel>
              <Panel title="Free versus paying people">
                <SplitBar
                  parts={[
                    { key: "free", name: "Guest + Free", value: d.costs.freeUsersMicros, color: "var(--s4)" },
                    { key: "paid", name: "Paid plans", value: d.costs.paidUsersMicros, color: "var(--s3)" },
                  ]}
                  format={fmtDollars}
                />
                <p className="mt-3 text-xs text-ink-2">What it costs to serve people who don't pay, against people on a paid pass.</p>
              </Panel>
            </div>
          </>
        )}
      </Section>

      <Section
        title="Passes: paid versus cost"
        description="Passes active in the range, most expensive to serve first. Cost covers the whole pass so far (in taka at today's rate)."
      >
        <Panel title={`${d.passes.length} passes`} padded={false}>
          {d.passes.length ? (
            <Folded
              items={passes}
              first={paidPasses || 5}
              bar
              more={(n) => (n === passes.length - paidPasses ? `Show ${n} more with nothing paid or spent` : `Show ${n} more`)}
            >
              {(shown) => (
                <Table>
                  <thead>
                    <tr>
                      <Th>Person</Th>
                      <Th>Plan</Th>
                      <Th>Period</Th>
                      <Th>Status</Th>
                      <Th className="text-right">Paid</Th>
                      <Th className="text-right">Earned in range</Th>
                      <Th className="text-right">Provider cost</Th>
                      <Th className="text-right">Margin</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => (
                      <tr key={p.id}>
                        <Td>
                          <Link to={`/users/${p.userId}`} className="hover:underline">
                            {p.user}
                          </Link>
                        </Td>
                        <Td>{p.planName}</Td>
                        <Td className="text-xs whitespace-nowrap text-ink-2">
                          {fmtDate(p.startsAt)} – {fmtDate(p.endsAt)}
                        </Td>
                        <Td>
                          <Tag>{p.status}</Tag>
                        </Td>
                        <Td className="tabular text-right">{bdt(p.paidBdt)}</Td>
                        <Td className="tabular text-right">{bdt(p.earnedInRangeBdt)}</Td>
                        <Td className="tabular text-right" title={fmtDollars(p.costMicros)}>
                          {bdt(p.costBdt)}
                        </Td>
                        <Td className={`tabular text-right font-medium ${p.marginBdt < 0 ? "text-critical-ink" : ""}`}>{bdt(p.marginBdt)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Folded>
          ) : (
            <Empty>No passes were active in this range.</Empty>
          )}
        </Panel>
      </Section>

      <Section
        title="This month's forecast"
        description="Projected from the last 7 days of cost and the last 30 days of payments. A projection, not a promise."
      >
        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
          <KpiTile
            label="Provider cost so far"
            value={fmtDollars(d.forecast.costMtdMicros)}
            color="var(--s2)"
            sub={`Day ${Math.floor(d.forecast.daysElapsed) + 1} of ${d.forecast.daysInMonth}`}
          />
          <KpiTile
            label="Projected month cost"
            value={fmtDollars(d.forecast.costMonthMicros)}
            color="var(--s2)"
            sub={`${fmtDollars(d.forecast.costPerDayMicros)} a day lately`}
          />
          <KpiTile label="Projected month cash" value={bdt(d.forecast.cashMonthBdt)} color="var(--s3)" sub={`${bdt(d.forecast.cashMtdBdt)} collected so far`} />
          <KpiTile
            label="Passes ending this week"
            value={fmtNum(d.forecast.expiringPasses)}
            color="var(--s1)"
            sub={`${bdt(d.forecast.expiringValueBdt)} if they all renew`}
          />
        </div>
        <p className="mt-2 text-xs text-ink-2">
          Lately {fmtNum(d.forecast.requestsPerDay)} messages and {fmtNum(d.forecast.tokensPerDay)} tokens a day, or about{" "}
          {fmtNum(d.forecast.requestsPerDay * 30)} messages and {fmtNum(d.forecast.tokensPerDay * 30)} tokens over 30 days.
        </p>
      </Section>

      <Expenses expenses={d.expenses} bdt={bdt} />
    </div>
  );
}

function Expenses({ expenses, bdt }: { expenses: FinanceResponse["expenses"]; bdt: (n: number) => string }) {
  const [form, setForm] = useState({ date: todayDhaka(), category: EXPENSE_CATEGORIES[0] as string, amount: "", currency: "BDT" as "BDT" | "USD", note: "" });
  const add = useAction(() => api("/api/admin/analytics/expenses", { body: { ...form, amount: Number(form.amount), note: form.note || null } }), {
    success: "Expense added",
    invalidate: [["analytics"]],
    onSuccess: () => setForm((f) => ({ ...f, amount: "", note: "" })),
  });
  const remove = useAction((id: string) => api(`/api/admin/analytics/expenses/${id}`, { method: "DELETE" }), {
    success: "Expense removed",
    invalidate: [["analytics"]],
  });
  return (
    <Section
      title="Other expenses"
      description="Running costs besides AI providers: hosting, SMS, payment fees, salaries… They count in the month you date them."
    >
      <div className="grid gap-4 xl:grid-cols-[1fr_1.6fr]">
        <Panel title="Add an expense">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (Number(form.amount) > 0) add.mutate();
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date">
                <Input type="date" value={form.date} max={todayDhaka()} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
              </Field>
              <Field label="Category">
                <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat}>{cat}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Amount">
                <Input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  required
                  placeholder="0"
                />
              </Field>
              <Field label="Currency">
                <Select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as "BDT" | "USD" })}>
                  <option value="BDT">৳ Taka</option>
                  <option value="USD">$ Dollars</option>
                </Select>
              </Field>
            </div>
            <Field label="Note (optional)">
              <Input
                value={form.note}
                maxLength={200}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                placeholder="e.g. Cloudflare Workers paid plan"
              />
            </Field>
            <div>
              <Button type="submit" variant="primary" loading={add.isPending} disabled={!(Number(form.amount) > 0)}>
                Add expense
              </Button>
            </div>
          </form>
        </Panel>
        <Panel title={`In this range (${expenses.length})`} padded={false}>
          {expenses.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Category</Th>
                  <Th className="text-right">Amount</Th>
                  <Th className="text-right">In taka</Th>
                  <Th>Note</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {expenses.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap">{fmtDate(e.date)}</Td>
                    <Td>{e.category}</Td>
                    <Td className="tabular text-right">{e.currency === "USD" ? `$${e.amount.toFixed(2)}` : `৳${e.amount.toLocaleString("en-IN")}`}</Td>
                    <Td className="tabular text-right">{e.amountBdt === null ? "–" : bdt(e.amountBdt)}</Td>
                    <Td className="text-xs text-ink-2">{e.note ?? ""}</Td>
                    <Td>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${e.category} expense`}
                        onClick={() => confirm("Remove this expense?") && remove.mutate(e.id)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty>No expenses entered for this range.</Empty>
          )}
        </Panel>
      </div>
    </Section>
  );
}
