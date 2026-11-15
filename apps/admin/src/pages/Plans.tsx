import { useQuery } from "@tanstack/react-query";
import { Calculator, Check, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { AdminPlan } from "../../shared/types.ts";
import { Button, Card, cx, ErrorNote, Field, Input, PageHeader, Spinner, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtInt } from "../lib/format.ts";

/** "Users see": what the plan's users see of their usage. */
const DISPLAY: Array<{ id: AdminPlan["usageDisplay"]; label: string }> = [
  { id: "PERCENT", label: "Percent" },
  { id: "TOKENS", label: "Tokens" },
  { id: "BOTH", label: "Both" },
  { id: "NONE", label: "None" },
];

/** The preview's example: a window 65% used. */
const EXAMPLE_USED = 65;
/** 52,500 → "52.5K", written the way the app writes it on the usage bars. */
const compact = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(Math.max(0, n));
/** What one usage bar says at 65% used, for a window of `limit` tokens (the app's own wording). */
function barText(display: AdminPlan["usageDisplay"], limit: number): string {
  const left = compact(Math.round((limit * (100 - EXAMPLE_USED)) / 100));
  if (display === "TOKENS") return `${left} tokens left`;
  if (display === "BOTH") return `${EXAMPLE_USED}% used · ${left} tokens left`;
  return `${EXAMPLE_USED}% used · ${100 - EXAMPLE_USED}% left`;
}

/** The efforts a plan can include. Every plan has the Code workspace; the Code effort inside it is per plan (Max by default). */
const EFFORTS = [
  { id: "fast", label: "Fast" },
  { id: "smart", label: "Smart" },
  { id: "expert", label: "Expert" },
  { id: "code", label: "Code effort" },
] as const;
type EffortId = (typeof EFFORTS)[number]["id"];

/**
 * The 5-hour limit: the weekly allowance spread evenly, weekly ÷ 7 days ÷ 24 hours × 5 hours
 * (1,000 a week → 30 per 5 hours). Same formula as fiveHourTokens in packages/core/src/limits.ts.
 */
const fiveHour = (weekly: number) => Math.max(1, Math.round((weekly * 5) / 168));

export function Plans() {
  const q = useQuery({ queryKey: ["plans"], queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans") });
  const subscriptions = q.data?.items.filter((p) => p.id !== "guest") ?? [];
  const visitors = q.data?.items.find((p) => p.id === "guest");
  return (
    <div>
      <PageHeader
        title="Plans"
        description="Usage is counted in weighted tokens: a message's tokens × its effort's multiplier (Fast 1×, Smart 2×, Expert 3×, Code 4×; set on each model's page). Every plan has a weekly allowance, and a 5-hour limit that spreads it evenly over the week (weekly ÷ 7 days ÷ 24 hours × 5). Changes apply to the next message."
      />
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {subscriptions.map((p) => (
              <PlanCard key={p.id} plan={p} />
            ))}
          </div>
          {visitors && (
            <div className="grid gap-6 lg:grid-cols-2">
              <PlanCard plan={visitors} visitors />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Percent · Tokens · Both · None, across the card, with what this plan's users would see under it,
 * worked out from its own (live) weekly allowance and 5-hour limit.
 */
function UsersSee({ value, weekly, onChange }: { value: AdminPlan["usageDisplay"]; weekly: number; onChange: (v: AdminPlan["usageDisplay"]) => void }) {
  return (
    <div className="col-span-2 flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">Users see</span>
      <div className="grid grid-cols-4 gap-0.5 rounded-md border border-line bg-surface-2 p-0.5" role="radiogroup" aria-label="Users see">
        {DISPLAY.map((d) => (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={value === d.id}
            onClick={() => onChange(d.id)}
            className={cx(
              "h-8 rounded border text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
              value === d.id ? "border-line bg-surface font-medium text-ink shadow-sm" : "border-transparent text-ink-2 hover:text-ink",
            )}
          >
            {d.label}
          </button>
        ))}
      </div>
      {/* One line: the weekly bar (the 5-hour bar reads the same with its own number; hover shows it). */}
      {value === "NONE" ? (
        <span className="truncate text-xs text-ink-2">No usage bars or numbers; only a notice when they reach a limit.</span>
      ) : (
        <span
          className="truncate text-xs text-ink-2"
          title={value === "PERCENT" ? undefined : `5-hour bar at ${EXAMPLE_USED}%: “${barText(value, fiveHour(weekly))}”`}
        >
          At {EXAMPLE_USED}% used, {value === "PERCENT" ? "their bars read" : "their weekly bar reads"}{" "}
          <span className="font-medium text-ink">“{barText(value, weekly)}”</span>
        </span>
      )}
    </div>
  );
}

/** A titled group inside a plan card, divided from the one above. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** A switch with its label, the label on the left. */
function SwitchField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex h-9 items-center justify-between gap-2 rounded-md border border-line px-3 text-sm text-ink">
      {label}
      <Toggle checked={checked} label={label} onChange={onChange} />
    </label>
  );
}

function PlanCard({ plan, visitors }: { plan: AdminPlan; visitors?: boolean }) {
  const init = () => ({
    name: plan.name,
    priceBdt: String(plan.priceBdt),
    durationDays: String(plan.durationDays),
    weeklyTokens: String(plan.weeklyTokens),
    usageDisplay: plan.usageDisplay,
    perMinute: String(plan.perMinute),
    priority: String(plan.priority),
    isPublic: plan.isPublic,
    efforts: EFFORTS.map((e) => e.id).filter((id) => plan.modelIds.includes(id)) as EffortId[],
    vision: plan.modelIds.includes("vision"),
    attachments: plan.attachments,
    searchPerDay: String(plan.tools.search),
    imagePerDay: String(plan.tools.image),
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<typeof f>) => setF((s) => ({ ...s, ...patch }));
  const weekly = Math.max(7, Math.round(Number(f.weeklyTokens) || 0));
  // Free and Visitors have no price or pass to set.
  const paid = plan.id !== "free" && !visitors;
  // Kept in the menu's order, so ticking and unticking back counts as unchanged.
  const toggleEffort = (id: EffortId) => set({ efforts: EFFORTS.map((e) => e.id).filter((x) => (x === id ? !f.efforts.includes(id) : f.efforts.includes(x))) });
  const count = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const dirty = JSON.stringify(f) !== JSON.stringify(init());

  const save = useAction(
    () =>
      api(`/api/admin/plans/${plan.id}`, {
        method: "PATCH",
        body: {
          name: f.name,
          priceBdt: Number(f.priceBdt) || 0,
          durationDays: Number(f.durationDays) || 30,
          weeklyTokens: weekly,
          usageDisplay: f.usageDisplay,
          perMinute: Number(f.perMinute) || 1,
          priority: Number(f.priority) || 0,
          isPublic: f.isPublic,
          // Visitors always use the Guest pool and never get attachments or tools.
          ...(visitors
            ? {}
            : {
                efforts: f.efforts,
                vision: f.vision,
                attachments: f.attachments,
                tools: { search: count(f.searchPerDay), image: count(f.imagePerDay) },
              }),
        },
      }),
    { success: `${f.name} saved`, invalidate: [["plans"], ["tools"]] },
  );

  return (
    <Card
      title={
        visitors ? (
          <span>
            Visitors <span className="font-normal text-ink-2">· chatting without an account</span>
          </span>
        ) : (
          <span>
            {plan.name}{" "}
            <span className="font-normal text-ink-2">
              · {fmtInt(plan.activePasses)} active {plan.activePasses === 1 ? "pass" : "passes"}
            </span>
          </span>
        )
      }
      actions={
        <>
          {!visitors && (
            <label className="flex items-center gap-2 text-xs text-ink-2">
              On pricing page
              <Toggle checked={f.isPublic} label="Shown on pricing page" onChange={(isPublic) => set({ isPublic })} />
            </label>
          )}
          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-ink-2">{plan.id}</span>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Group title="Plan">
          {paid ? (
            <div className="grid grid-cols-[1fr_7rem_6rem] gap-3">
              <Field label="Name">
                <Input value={f.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <Field label="Price (৳)">
                <Input type="number" min={0} value={f.priceBdt} onChange={(e) => set({ priceBdt: e.target.value })} />
              </Field>
              <Field label="Days">
                <Input type="number" min={1} max={366} value={f.durationDays} onChange={(e) => set({ durationDays: e.target.value })} />
              </Field>
            </div>
          ) : (
            <div className="grid grid-cols-2 items-end gap-3">
              <Field label="Name">
                <Input value={f.name} onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <p className="flex h-9 items-center text-xs text-ink-2">
                {visitors ? "Not a subscription: no price or pass." : "Always free: no price or pass."}
              </p>
            </div>
          )}
        </Group>

        <Group title="Usage">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Weekly allowance" hint={`${compact(weekly)} weighted tokens a week`}>
              <Input type="number" min={7} step={1000} value={f.weeklyTokens} onChange={(e) => set({ weeklyTokens: e.target.value })} />
            </Field>
            <Field label="5-hour limit" hint="Weekly ÷ 33.6, spread evenly">
              {/* Worked out from the weekly allowance: shaped like the input beside it, dashed to show it's not typed. */}
              <div
                className="flex h-9 items-center justify-between gap-2 rounded-md border border-dashed border-line bg-surface-2 px-3 text-sm"
                title="Weekly ÷ 7 days ÷ 24 hours × 5 hours"
                aria-live="polite"
              >
                <span className="truncate tabular font-medium text-ink">
                  {fmtInt(fiveHour(weekly))} <span className="font-normal text-ink-2">tokens</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-2">
                  <Calculator className="size-3.5" aria-hidden />
                  Auto
                </span>
              </div>
            </Field>
            <UsersSee value={f.usageDisplay} weekly={weekly} onChange={(usageDisplay) => set({ usageDisplay })} />
          </div>
        </Group>

        <Group title="Access">
          {visitors ? (
            <p className="text-sm text-ink-2">Visitors chat with the Guest pool only. They can't attach files or use Web search and Create image.</p>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-ink">Efforts</span>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Efforts">
                  {EFFORTS.map((e) => {
                    const on = f.efforts.includes(e.id);
                    return (
                      <button
                        key={e.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleEffort(e.id)}
                        className={cx(
                          "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                          on ? "border-accent bg-accent-wash font-medium text-ink" : "border-line text-ink-2 hover:text-ink",
                        )}
                      >
                        {on ? <Check className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
                        {e.label}
                      </button>
                    );
                  })}
                </div>
                {f.efforts.length === 0 && <span className="text-xs text-critical-ink">With no effort on, this plan can't chat.</span>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <SwitchField label="Read images" checked={f.vision} onChange={(vision) => set({ vision })} />
                <SwitchField label="Attach files" checked={f.attachments} onChange={(attachments) => set({ attachments })} />
                <Field label="Web searches a day" hint="0 turns it off">
                  <Input type="number" min={0} value={f.searchPerDay} onChange={(e) => set({ searchPerDay: e.target.value })} />
                </Field>
                <Field label="Pictures a day" hint="Create image; 0 turns it off">
                  <Input type="number" min={0} value={f.imagePerDay} onChange={(e) => set({ imagePerDay: e.target.value })} />
                </Field>
              </div>
            </>
          )}
        </Group>

        <Group title="Limits">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Messages per minute" hint="Stops bots">
              <Input type="number" min={1} value={f.perMinute} onChange={(e) => set({ perMinute: e.target.value })} />
            </Field>
            <Field label="Priority" hint="Higher is served first when busy">
              <Input type="number" min={0} value={f.priority} onChange={(e) => set({ priority: e.target.value })} />
            </Field>
          </div>
        </Group>
      </div>

      <div className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-4">
        {dirty && <span className="mr-auto text-xs text-ink-2">Unsaved changes</span>}
        <Button onClick={() => setF(init())} disabled={!dirty || save.isPending}>
          Undo
        </Button>
        <Button variant="primary" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
          Save {visitors ? "visitor limits" : plan.name}
        </Button>
      </div>
    </Card>
  );
}
