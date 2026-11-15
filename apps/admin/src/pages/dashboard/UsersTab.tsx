import { CalendarCheck, CalendarDays, CalendarRange, Crown, Phone, UserPlus, Users, Wifi } from "lucide-react";
import { Link } from "react-router";
import type { UsersResponse } from "../../../shared/analytics.ts";
import { BarList, Sparkline, SplitBar, TimeChart } from "../../components/charts.tsx";
import { Empty, ErrorNote, Table, Tag, Td, Th } from "../../components/ui.tsx";
import { fmtRelative, WINDOW_LABEL } from "../../lib/format.ts";
import { fmtDollars, fmtDuration, fmtNum, fmtRate, fmtTaka, KpiTile, LoadingGrid, Panel, planColor, Section, useAnalytics } from "./common.tsx";

export function UsersTab() {
  const q = useAnalytics<UsersResponse>("users");
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const k = d.kpis;
  const x = d.daily.map((r) => ({ label: r.label, fullLabel: r.date }));
  const paid = d.plans.filter((p) => p.priceBdt > 0);

  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      <div className="mb-6 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Registered"
          value={fmtNum(k.registered.value)}
          k={k.registered}
          icon={<Users className="size-3.5" />}
          color="var(--s1)"
          sub={`${fmtNum(k.phoneVerified.value)} phone-verified`}
        />
        <KpiTile
          label="Online now"
          value={fmtNum(k.onlineNow.value)}
          icon={<Wifi className="size-3.5" />}
          color="var(--s6)"
          sub="Sent a message in the last 5 minutes"
        />
        <KpiTile
          label="New sign-ups"
          value={fmtNum(k.newUsers.value)}
          k={k.newUsers}
          icon={<UserPlus className="size-3.5" />}
          color="var(--s3)"
          sub={d.range.label}
        />
        <KpiTile
          label="Guests active"
          value={fmtNum(k.activeGuests.value)}
          k={k.activeGuests}
          icon={<Users className="size-3.5" />}
          color="var(--s4)"
          sub="Chatting without an account"
        />
        <KpiTile
          label="Daily active"
          value={fmtNum(k.dau.value)}
          k={k.dau}
          icon={<CalendarCheck className="size-3.5" />}
          color="var(--s1)"
          sub="Signed-in people today (vs yesterday)"
        />
        <KpiTile
          label="Weekly active"
          value={fmtNum(k.wau.value)}
          k={k.wau}
          icon={<CalendarDays className="size-3.5" />}
          color="var(--s2)"
          sub="Last 7 days (vs the 7 before)"
        />
        <KpiTile
          label="Monthly active"
          value={fmtNum(k.mau.value)}
          k={k.mau}
          icon={<CalendarRange className="size-3.5" />}
          color="var(--s7)"
          sub="Last 30 days (vs the 30 before)"
        />
        <KpiTile
          label="Paying now"
          value={fmtNum(d.passes.reduce((s, p) => s + p.active, 0))}
          icon={<Crown className="size-3.5" />}
          color="var(--s5)"
          sub={`${fmtNum(k.freeUsers.value)} on Free · ${fmtNum(k.complimentary.value)} complimentary`}
          hint="People with an active paid pass. Complimentary passes were given by an admin without a payment."
        />
      </div>

      <Section title="People on each plan" description="Right now. Free means a registered account without an active pass.">
        <Panel title="Plan distribution">
          <SplitBar
            parts={[
              { key: "free", name: "Free", value: k.freeUsers.value, color: planColor("free") },
              ...d.passes.map((p, i) => ({ key: p.planId, name: p.name, value: p.active, color: planColor(p.planId, i) })),
            ]}
            format={fmtNum}
          />
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {d.passes.map((p, i) => (
              <div key={p.planId} className="rounded-lg border border-line p-3">
                <div className="flex items-center gap-2 text-sm text-ink-2">
                  <span className="inline-block size-2.5 rounded-sm" style={{ background: planColor(p.planId, i) }} aria-hidden />
                  {p.name}
                </div>
                <div className="mt-1 text-xl font-semibold">{fmtNum(p.active)}</div>
                <div className="text-xs text-ink-2">
                  {p.previous === null ? "active passes" : `active passes · ${fmtNum(p.previous)} at the end of the previous period`}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </Section>

      <Section title="Activity and growth">
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Active people per day">
            <TimeChart
              x={x}
              ariaLabel="Active signed-in people and guests per day"
              series={[
                { key: "users", name: "Signed in", color: "var(--s1)", values: d.daily.map((r) => r.activeUsers) },
                { key: "guests", name: "Guests", color: "var(--s4)", values: d.daily.map((r) => r.activeGuests) },
              ]}
            />
          </Panel>
          <Panel title="Active paid passes per day" hint="From the daily snapshot taken at the end of each Dhaka day.">
            <TimeChart
              x={x}
              ariaLabel="Active paid passes per day by plan"
              series={paid.map((p, i) => ({ key: p.id, name: p.name, color: planColor(p.id, i), values: d.daily.map((r) => r.passes[p.id] ?? 0) }))}
              empty="No paid passes in this period."
            />
          </Panel>
          <Panel title="New sign-ups per day">
            <TimeChart
              x={x}
              ariaLabel="New sign-ups per day"
              series={[{ key: "new", name: "Sign-ups", color: "var(--s3)", values: d.daily.map((r) => r.newUsers) }]}
              empty="No sign-ups in this period."
            />
          </Panel>
          <Panel title="Registered accounts" hint="Total registered accounts at the end of each day.">
            <TimeChart
              x={x}
              kind="line"
              ariaLabel="Registered accounts over time"
              series={[{ key: "reg", name: "Registered", color: "var(--s7)", values: d.daily.map((r) => r.registered || null) }]}
            />
          </Panel>
        </div>
      </Section>

      <Section title="Usage by plan" description="What each plan's people used in the range, and what serving them cost.">
        <Panel title="Plans" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Plan</Th>
                <Th className="text-right">People now</Th>
                <Th className="text-right">Active</Th>
                <Th className="text-right">Messages</Th>
                <Th className="text-right">Input</Th>
                <Th className="text-right">Output</Th>
                <Th className="text-right">Tokens / person</Th>
                <Th>Most used</Th>
                <Th className="text-right">Cost</Th>
                <Th className="text-right">Cost / person</Th>
                <Th className="text-right">Revenue earned</Th>
                <Th>Trend</Th>
              </tr>
            </thead>
            <tbody>
              {d.plans.map((p, i) => (
                <tr key={p.id}>
                  <Td>
                    <span className="flex items-center gap-2 font-medium whitespace-nowrap">
                      <span className="inline-block size-2.5 rounded-sm" style={{ background: planColor(p.id, i) }} aria-hidden />
                      {p.name}
                    </span>
                    {p.priceBdt > 0 && <div className="text-xs text-ink-2">{fmtTaka(p.priceBdt)} / pass</div>}
                  </Td>
                  <Td className="tabular text-right">{fmtNum(p.holders)}</Td>
                  <Td className="tabular text-right">{fmtNum(p.activeUsers)}</Td>
                  <Td className="tabular text-right" title={`${fmtRate(p.usage.successRate)} answered`}>
                    {fmtNum(p.usage.requests)}
                  </Td>
                  <Td className="tabular text-right">{fmtNum(p.usage.inputTokens)}</Td>
                  <Td className="tabular text-right">{fmtNum(p.usage.outputTokens)}</Td>
                  <Td className="tabular text-right">{p.avgTokensPerUser === null ? "–" : fmtNum(p.avgTokensPerUser)}</Td>
                  <Td className="text-xs text-ink-2">{p.topModes.map((m) => `${m.name} ${fmtNum(m.requests)}`).join(" · ") || "–"}</Td>
                  <Td className="tabular text-right">{fmtDollars(p.usage.inputCostMicros + p.usage.outputCostMicros)}</Td>
                  <Td className="tabular text-right">{p.costPerUserMicros === null ? "–" : fmtDollars(p.costPerUserMicros)}</Td>
                  <Td className="tabular text-right">{p.priceBdt > 0 ? fmtTaka(p.revenueEarnedBdt) : "–"}</Td>
                  <Td>
                    <Sparkline values={p.trend} color={planColor(p.id, i)} label={`${p.name} messages per day`} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Panel title="Tokens by plan">
            <BarList
              rows={d.plans.map((p, i) => ({ key: p.id, label: p.name, value: p.usage.inputTokens + p.usage.outputTokens, color: planColor(p.id, i) }))}
              empty="No tokens used in this range."
            />
          </Panel>
          <Panel title="Provider cost by plan">
            <BarList
              rows={d.plans.map((p, i) => ({ key: p.id, label: p.name, value: p.usage.inputCostMicros + p.usage.outputCostMicros, color: planColor(p.id, i) }))}
              format={fmtDollars}
              empty="No provider cost in this range (free models only)."
            />
          </Panel>
        </div>
      </Section>

      <Section title="People to look at">
        <div className="grid gap-4 xl:grid-cols-2">
          <Panel title="Heaviest users" hint="By tokens in the range." padded={false}>
            {d.heavyUsers.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Person</Th>
                    <Th className="text-right">Messages</Th>
                    <Th className="text-right">Tokens</Th>
                    <Th className="text-right">Cost</Th>
                    <Th className="text-right">Failed</Th>
                    <Th className="text-right">Time active</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.heavyUsers.map((u) => (
                    <tr key={u.id}>
                      <Td>
                        {u.deleted ? (
                          <span className="text-ink-2">Deleted account</span>
                        ) : (
                          <Link to={`/users/${u.id}`} className="font-medium hover:underline">
                            {u.name}
                          </Link>
                        )}{" "}
                        <Tag>{u.planId}</Tag>
                      </Td>
                      <Td className="tabular text-right">{fmtNum(u.requests)}</Td>
                      <Td className="tabular text-right">{fmtNum(u.tokens)}</Td>
                      <Td className="tabular text-right">{fmtDollars(u.costMicros)}</Td>
                      <Td className="tabular text-right">{fmtNum(u.errors)}</Td>
                      <Td className="tabular text-right" title={`${fmtNum(u.sessions)} sessions`}>
                        {fmtDuration(u.activeSeconds)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <Empty>Nobody chatted in this range.</Empty>
            )}
          </Panel>
          <Panel title="Near their plan's limits" hint="People who have used 80% or more of a usage window right now." padded={false}>
            {d.nearLimit.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Person</Th>
                    <Th>Window</Th>
                    <Th className="text-right">Used</Th>
                    <Th>Resets</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.nearLimit.map((u) => (
                    <tr key={`${u.id}-${u.window}`}>
                      <Td>
                        <Link to={`/users/${u.id}`} className="font-medium hover:underline">
                          {u.name}
                        </Link>{" "}
                        <Tag>{u.planId}</Tag>
                      </Td>
                      <Td>{WINDOW_LABEL[u.window as keyof typeof WINDOW_LABEL] ?? u.window}</Td>
                      <Td className="tabular text-right">
                        {fmtNum(u.used)} / {fmtNum(u.limit)}
                      </Td>
                      <Td className="text-xs text-ink-2">{u.resetsAt ? fmtRelative(u.resetsAt) : "–"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <Empty>Nobody is close to a limit right now.</Empty>
            )}
          </Panel>
        </div>
      </Section>
    </div>
  );
}
