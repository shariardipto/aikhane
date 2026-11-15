import { Activity, Clock, Flame, Layers, MessagesSquare, Timer, Zap } from "lucide-react";
import type { ActivityResponse } from "../../../shared/analytics.ts";
import { BarList, Heatmap, SplitBar, TimeChart } from "../../components/charts.tsx";
import { cx, ErrorNote, Table, Td, Th } from "../../components/ui.tsx";
import {
  fmtDollars,
  fmtDuration,
  fmtNum,
  plural,
  fmtSeconds,
  KpiTile,
  LoadingGrid,
  MODE_COLOR,
  Panel,
  Section,
  useAnalytics,
  useDashboardParams,
} from "./common.tsx";

/** "Tue 10 Nov, 21:00" in Dhaka time. */
const at = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Dhaka",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

const METRICS = [
  { id: "requests", label: "Messages" },
  { id: "tokens", label: "Tokens" },
  { id: "users", label: "Active people" },
] as const;

export function ActivityTab() {
  const p = useDashboardParams();
  const metric = (p.get("metric") || "requests") as ActivityResponse["metric"];
  const q = useAnalytics<ActivityResponse>("activity");
  if (q.isPending) return <LoadingGrid />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const pk = d.peaks;
  const grid = d.heatmap[metric].map((row, dow) => row.map((v) => (d.heatmap.days[dow] ? v / d.heatmap.days[dow]! : 0)));
  const c = d.conversations;
  const compare = d.hourProfile.some((h) => h.prev !== null);

  return (
    <div className={q.isFetching ? "opacity-90 transition-opacity" : undefined}>
      <div className="mb-6 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Busiest hour"
          value={pk.busiestHour ? `${fmtNum(pk.busiestHour.requests)} msgs` : "–"}
          icon={<Flame className="size-3.5" />}
          color="var(--s2)"
          sub={pk.busiestHour ? at(pk.busiestHour.at) : "No messages yet"}
        />
        <KpiTile
          label="Peak per minute"
          value={pk.peakPerMinute ? fmtNum(pk.peakPerMinute.requests) : "–"}
          icon={<Zap className="size-3.5" />}
          color="var(--s5)"
          sub={pk.peakPerMinute ? `messages at ${at(pk.peakPerMinute.at)}` : "–"}
        />
        <KpiTile
          label="Most at once"
          value={pk.peakConcurrent ? fmtNum(pk.peakConcurrent.chats) : "–"}
          icon={<Layers className="size-3.5" />}
          color="var(--s7)"
          sub={pk.peakConcurrent ? `chats in progress at ${at(pk.peakConcurrent.at)}` : "–"}
          hint="The most replies being written at the same moment."
        />
        <KpiTile
          label="Most tokens in an hour"
          value={pk.mostTokensHour ? fmtNum(pk.mostTokensHour.tokens) : "–"}
          icon={<Activity className="size-3.5" />}
          color="var(--s1)"
          sub={pk.mostTokensHour ? at(pk.mostTokensHour.at) : "–"}
        />
        <KpiTile
          label="Average per hour"
          value={pk.avgPerHour < 10 ? pk.avgPerHour.toFixed(2) : fmtNum(pk.avgPerHour)}
          icon={<Clock className="size-3.5" />}
          color="var(--s3)"
          sub={`${pk.avgPerMinute.toFixed(3)} per minute`}
        />
        <KpiTile
          label="Average reply"
          value={fmtSeconds(pk.avgLatencyMs)}
          icon={<Timer className="size-3.5" />}
          color="var(--s4)"
          sub={`95% within ${fmtSeconds(pk.p95LatencyMs)} (approx.)`}
          hint="Time from sending a message to the end of the reply, for answered messages."
        />
        <KpiTile
          label="First word after"
          value={fmtSeconds(pk.avgTtftMs)}
          icon={<Timer className="size-3.5" />}
          color="var(--s6)"
          sub="Average time until the reply starts"
        />
        <KpiTile
          label="Session length"
          value={fmtDuration(c.avgSessionSeconds)}
          icon={<MessagesSquare className="size-3.5" />}
          color="var(--s8)"
          sub={c.avgMessagesPerSession === null ? "–" : `${c.avgMessagesPerSession.toFixed(1)} messages per session`}
          hint="Estimated: messages less than 30 minutes apart count as one session."
        />
      </div>

      <Section
        title="When people use AiKhane"
        description="Average per day for each hour of the week, in Dhaka time."
        actions={
          <div className="flex rounded-lg border border-line bg-surface p-0.5" role="radiogroup" aria-label="Heatmap shows">
            {METRICS.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={metric === m.id}
                onClick={() => p.set({ metric: m.id === "requests" ? null : m.id })}
                className={cx("rounded-md px-2.5 py-1 text-sm", metric === m.id ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:text-ink")}
              >
                {m.label}
              </button>
            ))}
          </div>
        }
      >
        <Panel title="Weekly heatmap">
          <Heatmap grid={grid} unit={METRICS.find((m) => m.id === metric)!.label.toLowerCase()} />
        </Panel>
        <Panel title="Hour of day" hint="Average messages per day in each hour." className="mt-4">
          <TimeChart
            x={d.hourProfile.map((h) => ({
              label: String(h.hour).padStart(2, "0"),
              fullLabel: `${String(h.hour).padStart(2, "0")}:00–${String((h.hour + 1) % 24).padStart(2, "0")}:00`,
            }))}
            ariaLabel="Average messages per hour of day"
            format={(n) => (n < 10 ? (Math.round(n * 10) / 10).toString() : fmtNum(n))}
            series={[
              { key: "now", name: "This period", color: "var(--s1)", values: d.hourProfile.map((h) => h.requests) },
              ...(compare ? [{ key: "prev", name: "Previous period", color: "var(--muted)", values: d.hourProfile.map((h) => h.prev), overlay: true }] : []),
            ]}
          />
        </Panel>
      </Section>

      <Section title="What people use" description="Modes are what people picked. Guests' Fast is answered by the Guest pool.">
        <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
          <Panel title="Modes" padded={false}>
            <div className="p-4">
              <SplitBar parts={d.modes.map((m) => ({ key: m.id, name: m.name, value: m.requests, color: MODE_COLOR[m.id] ?? "var(--s8)" }))} format={fmtNum} />
            </div>
            <Table>
              <thead>
                <tr>
                  <Th>Mode</Th>
                  <Th className="text-right">Messages</Th>
                  <Th className="text-right">People</Th>
                  <Th className="text-right">Tokens</Th>
                  <Th className="text-right">Cost</Th>
                  <Th className="text-right">Cost / message</Th>
                </tr>
              </thead>
              <tbody>
                {d.modes.map((m) => (
                  <tr key={m.id}>
                    <Td>
                      <span className="flex items-center gap-2 font-medium">
                        <span className="inline-block size-2.5 rounded-sm" style={{ background: MODE_COLOR[m.id] }} aria-hidden />
                        {m.name}
                      </span>
                    </Td>
                    <Td className="tabular text-right">{fmtNum(m.requests)}</Td>
                    <Td className="tabular text-right">{fmtNum(m.users)}</Td>
                    <Td className="tabular text-right">{fmtNum(m.tokens)}</Td>
                    <Td className="tabular text-right">{fmtDollars(m.costMicros)}</Td>
                    <Td className="tabular text-right">{m.requests ? fmtDollars(m.costMicros / m.requests) : "–"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
          <Panel title="Features" padded={false}>
            <Table>
              <thead>
                <tr>
                  <Th>Feature</Th>
                  <Th className="text-right">Messages</Th>
                  <Th className="text-right">People</Th>
                  <Th className="text-right">Cost</Th>
                </tr>
              </thead>
              <tbody>
                {d.features.map((f) => (
                  <tr key={f.id}>
                    <Td>{f.name}</Td>
                    <Td className="tabular text-right">{fmtNum(f.requests)}</Td>
                    <Td className="tabular text-right">{fmtNum(f.users)}</Td>
                    <Td className="tabular text-right">{fmtDollars(f.costMicros)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Panel title="Code workspace (every plan)">
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
              <KpiTile label="Requests" value={fmtNum(d.coding.workspace.requests)} color="var(--s5)" />
              <KpiTile label="People" value={fmtNum(d.coding.workspace.users)} color="var(--s5)" />
              <KpiTile
                label="Usage taken"
                value={fmtNum(d.coding.workspace.weightedTokens)}
                color="var(--s5)"
                sub={`${fmtNum(d.coding.workspace.tokens)} actual tokens`}
              />
              <KpiTile label="API cost" value={fmtDollars(d.coding.workspace.costMicros)} color="var(--s5)" />
            </div>
            {d.coding.workspace.efforts.length > 0 && (
              <div className="mt-4">
                <BarList
                  rows={d.coding.workspace.efforts.map((e) => ({ key: e.id, label: e.name, value: e.requests, color: MODE_COLOR[e.id] ?? "var(--s5)" }))}
                  format={(n) => plural(n, "message")}
                />
              </div>
            )}
          </Panel>
          <Panel title="Code effort (Max)">
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-3">
              <KpiTile label="Requests" value={fmtNum(d.coding.effort.requests)} color="var(--s5)" />
              <KpiTile label="People" value={fmtNum(d.coding.effort.users)} color="var(--s5)" />
              <KpiTile label="Tokens" value={fmtNum(d.coding.effort.tokens)} color="var(--s5)" sub="Actual" />
              <KpiTile label="Usage taken" value={fmtNum(d.coding.effort.weightedTokens)} color="var(--s5)" sub="Tokens × Code multiplier" />
              <KpiTile label="API cost" value={fmtDollars(d.coding.effort.costMicros)} color="var(--s5)" />
              <KpiTile
                label="Error rate"
                value={d.coding.effort.errorRate === null ? "–" : `${(d.coding.effort.errorRate * 100).toFixed(1)}%`}
                color="var(--s5)"
                sub={plural(d.coding.effort.errors, "error")}
              />
            </div>
            {d.coding.effort.models.length > 0 && (
              <div className="mt-4">
                <BarList
                  rows={d.coding.effort.models.map((m) => ({ key: m.key, label: m.name, value: m.requests, color: "var(--s5)" }))}
                  format={(n) => plural(n, "message")}
                />
              </div>
            )}
          </Panel>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Panel title="Most used models">
            <BarList
              rows={d.topModels.map((m) => ({ key: m.key, label: m.name, value: m.requests, color: "var(--s7)" }))}
              format={(n) => plural(n, "message")}
            />
          </Panel>
          <Panel title="Most used providers">
            <BarList rows={d.topProviders.map((x) => ({ key: x.id, label: x.name, value: x.requests }))} format={(n) => plural(n, "message")} />
          </Panel>
        </div>
      </Section>

      <Section title="Conversations" description="Signed-in people only: guest chats aren't stored.">
        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
          <KpiTile label="Conversations started" value={fmtNum(c.started)} color="var(--s1)" />
          <KpiTile
            label="Messages per conversation"
            value={c.avgMessages === null ? "–" : c.avgMessages.toFixed(1)}
            color="var(--s2)"
            sub="Questions and replies"
          />
          <KpiTile label="Tokens per conversation" value={c.avgTokens === null ? "–" : fmtNum(c.avgTokens)} color="var(--s7)" />
          <KpiTile
            label="Messages per person"
            value={c.avgRequestsPerUser === null ? "–" : c.avgRequestsPerUser.toFixed(1)}
            color="var(--s3)"
            sub="Everyone active in the range, guests included"
          />
        </div>
      </Section>
    </div>
  );
}
