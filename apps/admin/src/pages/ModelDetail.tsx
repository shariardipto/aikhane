import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import type { AdminBanglaStats, AdminBanglaTest, AdminModel, AdminPlan, AdminRoute, BanglaMode, Category, ModelMenu, ModelTier } from "../../shared/types.ts";
import {
  Button,
  Card,
  cx,
  Empty,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Status,
  Table,
  Tag,
  Td,
  Textarea,
  Th,
  Toggle,
} from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { MENU_HINT, MENU_LABEL } from "../lib/model-menu.ts";

const toMicros = (usd: string) => Math.round((Number(usd) || 0) * 1_000_000);
const toUsd = (micros: number) => String(micros / 1_000_000);

const CATEGORY_NOTE: Record<Category, [label: string, note: string]> = {
  FAST: ["Fast", "Shown in the app as Fast. The router tries the assigned models top to bottom."],
  SMART: ["Smart", "Shown in the app as Smart. The router tries the assigned models top to bottom."],
  EXPERT: ["Expert", "Shown in the app as Expert. The router tries the assigned models top to bottom."],
  CODING: [
    "Coding",
    "The Code effort's models: picked in the Code workspace on the plans below (Max by default). Fast, Smart and Expert keep their own models there; Chat never uses these.",
  ],
  GUEST: ["Guest", "Answers guests (they see it as Fast). Not shown in any menu."],
  VISION: ["Vision", "Answers messages with images when the chosen model can't read them. Not shown in any menu."],
};
const INVALIDATE = [["models"], ["providers"], ["model-catalog"]];

export function ModelDetail() {
  const { id = "" } = useParams();
  const models = useQuery({ queryKey: ["models"], queryFn: () => api<{ items: AdminModel[] }>("/api/admin/models") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans") });

  if (models.isPending || plans.isPending) return <Spinner />;
  if (models.error || plans.error) return <ErrorNote error={models.error ?? plans.error} />;
  const model = models.data.items.find((m) => m.id === id);
  if (!model) return <Empty>Model not found.</Empty>;

  return (
    <div>
      <Link to="/models" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> All models
      </Link>
      <PageHeader
        title={model.displayName}
        description={
          <span className="flex flex-col gap-1.5">
            <span className="inline-flex items-center gap-2">
              {model.category && <Tag tone="accent">{CATEGORY_NOTE[model.category][0]}</Tag>}
              <span className="font-mono">{model.id}</span>
            </span>
            {model.category && <span>{CATEGORY_NOTE[model.category][1]}</span>}
          </span>
        }
      />
      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-6">
          <RoutesEditor model={model} />
          {hasBanglaRouting(model) && <BanglaCard model={model} />}
        </div>
        <ModelForm key={model.id} model={model} plans={plans.data.items} />
      </div>
    </div>
  );
}

/** "nvidia/nemotron-…:free" wraps after the "/", keeping the model's own name in one piece. */
const withBreaks = (name: string) => {
  const cut = name.lastIndexOf("/") + 1;
  return (
    <>
      {name.slice(0, cut)}
      {cut > 0 && <wbr />}
      <span className="whitespace-nowrap">{name.slice(cut)}</span>
    </>
  );
};

/** Categories (not Premium entries) route Bangla and Banglish to the models marked for it. */
const hasBanglaRouting = (model: AdminModel) => Boolean(model.category);
const useBanglaStats = (model: AdminModel) =>
  useQuery({ queryKey: ["bangla", model.id], queryFn: () => api<AdminBanglaStats>(`/api/admin/models/${model.id}/bangla`), enabled: hasBanglaRouting(model) });

function RoutesEditor({ model }: { model: AdminModel }) {
  const invalidate = INVALIDATE;
  const bangla = hasBanglaRouting(model);
  const stats = useBanglaStats(model);
  const statFor = (r: AdminRoute) => stats.data?.routes.find((s) => s.providerId === r.providerId && s.upstreamModel === r.upstreamModel);
  const patch = useAction((v: { id: string; body: Record<string, unknown> }) => api(`/api/admin/routes/${v.id}`, { method: "PATCH", body: v.body }), {
    invalidate,
  });
  const remove = useAction((routeId: string) => api(`/api/admin/routes/${routeId}`, { method: "DELETE" }), { success: "Removed", invalidate });

  // Swap priorities with the neighbour to move a route up or down.
  const move = async (index: number, dir: -1 | 1) => {
    const a = model.routes[index];
    const b = model.routes[index + dir];
    if (!a || !b) return;
    const [pa, pb] = a.priority === b.priority ? [index + dir, index] : [b.priority, a.priority];
    await patch.mutateAsync({ id: a.id, body: { priority: pa } });
    await patch.mutateAsync({ id: b.id, body: { priority: pb } });
  };

  return (
    <Card title="Assigned models (tried top to bottom)" padded={false}>
      {model.routes.length === 0 ? (
        <Empty>
          Nothing assigned, so this can't answer yet.{" "}
          <Link to="/models" className="text-accent hover:underline">
            Assign models
          </Link>
          .
        </Empty>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Order</Th>
              <Th>Model</Th>
              <Th>Connections</Th>
              {bangla && <Th>Bangla</Th>}
              <Th>On</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {model.routes.map((r, i) => (
              <tr key={r.id}>
                <Td>
                  <div className="flex items-center gap-0.5">
                    <span className="w-5 text-ink-2 tabular">{i + 1}</span>
                    <Button size="sm" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Move down" disabled={i === model.routes.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown className="size-3.5" />
                    </Button>
                  </div>
                </Td>
                <Td>
                  <div className="font-mono text-xs wrap-anywhere">{withBreaks(r.upstreamModel)}</div>
                  <Link to={`/providers/${r.providerId}`} className="text-xs text-ink-2 hover:text-ink hover:underline">
                    {r.providerName}
                  </Link>
                  {!r.providerEnabled && <span className="text-xs text-critical-ink"> · provider is off</span>}
                </Td>
                <Td>{r.availableKeys > 0 ? <Status tone="good">{r.availableKeys} ready</Status> : <Status tone="critical">None ready</Status>}</Td>
                {bangla && (
                  <Td>
                    <div className="flex flex-col items-start gap-1">
                      <Toggle
                        checked={r.bangla}
                        label={`${r.upstreamModel} answers Bangla`}
                        onChange={(on) => patch.mutate({ id: r.id, body: { bangla: on } })}
                      />
                      <BanglaStat stat={statFor(r)} />
                    </div>
                  </Td>
                )}
                <Td>
                  <Toggle checked={r.enabled} label={`${r.upstreamModel} enabled`} onChange={(enabled) => patch.mutate({ id: r.id, body: { enabled } })} />
                </Td>
                <Td>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${r.upstreamModel}`}
                    onClick={() => confirm(`Remove ${r.upstreamModel} (${r.providerName}) from this list?`) && remove.mutate(r.id)}
                  >
                    <Trash2 className="size-3.5 text-critical-ink" />
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="border-t border-line px-4 py-3 text-xs text-ink-2">
        Add or remove models on the{" "}
        <Link to="/models" className="text-accent hover:underline">
          Models page
        </Link>
        . A model can be in several categories.
      </p>
    </Card>
  );
}

/** A model's Bangla record in this category (last 30 days). */
function BanglaStat({ stat }: { stat?: AdminBanglaStats["routes"][number] }) {
  if (!stat || stat.replies + stat.switched + stat.drafts === 0) return null;
  const parts = [
    stat.replies ? `${stat.replies} ${stat.replies === 1 ? "reply" : "replies"}` : null,
    stat.drafts ? `${stat.drafts} draft${stat.drafts === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return (
    <span className="text-xs whitespace-nowrap text-ink-2" title="Bangla / Banglish, last 30 days">
      {parts.join(", ")}
      {stat.broken > 0 && <span className="text-critical-ink">, {stat.broken} broken</span>}
      {stat.switched > 0 && <span className="text-critical-ink">, {stat.switched} switched away</span>}
    </span>
  );
}

const MODE_LABEL: Record<BanglaMode, string> = { DIRECT: "Direct", TWO_STEP: "Two-step" };
const MODE_NOTE: Record<BanglaMode, string> = {
  DIRECT: "A Bangla model answers on its own. Faster.",
  TWO_STEP: "Another model works out the answer in English, then a Bangla model writes it. Better, slower, and both calls count.",
};

/**
 * How this category answers Bangla and Banglish: which mode, how it went (last 30 days), and a test that
 * asks every model the same Bangla / Banglish questions so the admin can pick the ones that write it well.
 */
function BanglaCard({ model }: { model: AdminModel }) {
  const stats = useBanglaStats(model);
  const save = useAction((banglaMode: BanglaMode) => api(`/api/admin/models/${model.id}`, { method: "PATCH", body: { banglaMode } }), {
    success: "Saved",
    invalidate: INVALIDATE,
  });
  const [tests, setTests] = useState<Record<string, AdminBanglaTest | "running" | { error: string }>>({});
  const testable = model.routes.filter((r) => r.enabled && r.providerEnabled);
  const running = Object.values(tests).includes("running");
  const banglaRoutes = model.routes.filter((r) => r.bangla && r.enabled);
  const thinkers = model.routes.filter((r) => !r.bangla && r.enabled);

  const runTests = async () => {
    setTests(Object.fromEntries(testable.map((r) => [r.id, "running" as const])));
    // Three models at a time, so free providers aren't flooded.
    for (let i = 0; i < testable.length; i += 3) {
      await Promise.all(
        testable.slice(i, i + 3).map(async (r) => {
          try {
            const res = await api<AdminBanglaTest>(`/api/admin/models/${model.id}/bangla-test`, { body: { routeId: r.id } });
            setTests((t) => ({ ...t, [r.id]: res }));
          } catch (err) {
            setTests((t) => ({ ...t, [r.id]: { error: err instanceof Error ? err.message : String(err) } }));
          }
        }),
      );
    }
  };

  return (
    <Card title="Bangla & Banglish">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-2">
          Bangla and Banglish go only to the models with <strong className="text-ink">Bangla</strong> on above; English uses all of them. A reply that starts
          broken is replaced by the next Bangla model before the user sees it.
        </p>
        {banglaRoutes.length === 0 && (
          <p className="flex items-start gap-2 text-sm">
            <Status tone="warning">No Bangla models yet</Status>
            <span className="text-ink-2">
              Bangla messages go to all the models above, and some may write broken Bangla. Run the test below, then switch on Bangla for the ones that write it
              well.
            </span>
          </p>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">How Bangla is answered</span>
          <div
            className="grid max-w-sm grid-cols-2 gap-0.5 rounded-md border border-line bg-surface-2 p-0.5"
            role="radiogroup"
            aria-label="How Bangla is answered"
          >
            {(Object.keys(MODE_LABEL) as BanglaMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={model.banglaMode === m}
                disabled={model.category === "VISION" || save.isPending}
                onClick={() => model.banglaMode !== m && save.mutate(m)}
                className={cx(
                  "h-8 rounded border text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60",
                  model.banglaMode === m ? "border-line bg-surface font-medium text-ink shadow-sm" : "border-transparent text-ink-2 hover:text-ink",
                )}
              >
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <span className="text-xs text-ink-2">
            {model.category === "VISION"
              ? "Messages with pictures are always answered directly."
              : `${MODE_NOTE[model.banglaMode]} Pictures and "who are you" questions are always direct.`}
          </span>
        </div>
        {model.banglaMode === "TWO_STEP" && model.category !== "VISION" && (banglaRoutes.length === 0 || thinkers.length === 0) && (
          <p className="flex items-start gap-2 text-sm">
            <Status tone="warning">Not in use yet</Status>
            <span className="text-ink-2">
              Two-step needs at least one model marked Bangla (the writer) and one not marked (the thinker). Until then, Bangla is answered directly.
            </span>
          </p>
        )}
        {stats.data && stats.data.messages > 0 && (
          <p className="text-xs text-ink-2">
            Last {stats.data.days} days: {stats.data.messages} Bangla / Banglish message{stats.data.messages === 1 ? "" : "s"}
            {stats.data.twoStep ? `, ${stats.data.twoStep} answered in two steps` : ""}.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button onClick={runTests} loading={running} disabled={!testable.length}>
            Test all models
          </Button>
          <span className="text-xs text-ink-2">3 questions to every model above (2 Bangla, 1 Banglish). Uses a little free allowance.</span>
        </div>
        {testable
          .filter((r) => tests[r.id])
          .map((r) => (
            <BanglaTestResult key={r.id} route={r} result={tests[r.id]!} />
          ))}
      </div>
    </Card>
  );
}

function BanglaTestResult({ route, result }: { route: AdminRoute; result: AdminBanglaTest | "running" | { error: string } }) {
  const verdict =
    result === "running" ? (
      <Status tone="neutral">Testing…</Status>
    ) : "error" in result ? (
      <Status tone="critical">Test failed</Status>
    ) : result.results.some((q) => q.broken) ? (
      <Status tone="critical">Broken text</Status>
    ) : result.results.every((q) => q.error) ? (
      <Status tone="neutral">Didn't answer</Status>
    ) : (
      <Status tone="good">No broken text</Status>
    );
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs">{route.upstreamModel}</span>
        <span className="text-xs text-ink-2">{route.providerName}</span>
        {route.bangla && <Tag tone="accent">Bangla</Tag>}
        {verdict}
      </div>
      {result !== "running" && "error" in result && <p className="text-xs text-critical-ink">{result.error}</p>}
      {result !== "running" && "results" in result && (
        <div className="grid gap-3 md:grid-cols-3">
          {result.results.map((q) => (
            <div key={q.question} className="flex flex-col gap-1">
              <p className="text-xs text-ink-2">{q.question}</p>
              {q.error ? (
                <p className="text-xs text-critical-ink">{q.error}</p>
              ) : (
                <div className={`max-h-56 overflow-auto border p-2 text-sm whitespace-pre-wrap ${q.broken ? "border-critical" : "border-line"}`}>
                  {q.answer}
                </div>
              )}
              <p className="text-xs text-ink-2">
                {(q.ms / 1000).toFixed(1)} s{q.broken ? " · broken text" : ""}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** A titled group in the settings card, divided from the one above. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-semibold tracking-wide text-ink-2 uppercase">{title}</h3>
      {children}
    </section>
  );
}

function ModelForm({ model, plans }: { model: AdminModel; plans: AdminPlan[] }) {
  const init = () => ({
    displayName: model.displayName,
    description: model.description ?? "",
    tier: model.tier,
    menu: model.menu,
    sortOrder: String(model.sortOrder),
    contextWindow: String(model.contextWindow),
    maxOutputTokens: String(model.maxOutputTokens),
    capabilities: model.capabilities.join(", "),
    systemPrompt: model.systemPrompt ?? "",
    usageMultiplier: String(model.usageMultiplier),
    inputPrice: toUsd(model.inputPriceMicros),
    outputPrice: toUsd(model.outputPriceMicros),
    // In the plans' own order, so switching one off and on again counts as unchanged.
    planIds: plans.map((p) => p.id).filter((id) => model.planIds.includes(id)),
  });
  const [f, setF] = useState(init);
  useEffect(() => setF(init()), [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<typeof f>) => setF((s) => ({ ...s, ...patch }));
  const togglePlan = (id: string) => set({ planIds: plans.map((p) => p.id).filter((x) => (x === id ? !f.planIds.includes(id) : f.planIds.includes(x))) });
  const dirty = JSON.stringify(f) !== JSON.stringify(init());
  // Categories are always Free (the multiplier sets the cost) and their menu is fixed.
  const category = Boolean(model.category);

  const save = useAction(
    () =>
      api(`/api/admin/models/${model.id}`, {
        method: "PATCH",
        body: {
          displayName: f.displayName,
          description: f.description || null,
          tier: f.tier,
          menu: f.menu,
          sortOrder: Number(f.sortOrder) || 0,
          contextWindow: Number(f.contextWindow),
          maxOutputTokens: Number(f.maxOutputTokens),
          capabilities: f.capabilities
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          systemPrompt: f.systemPrompt || null,
          usageMultiplier: Number(f.usageMultiplier) || 1,
          inputPriceMicros: toMicros(f.inputPrice),
          outputPriceMicros: toMicros(f.outputPrice),
          planIds: f.planIds,
        },
      }),
    { success: "Saved", invalidate: [["models"], ["plans"], ["model-catalog"]] },
  );

  return (
    <Card title="Settings">
      <div className="flex flex-col gap-4">
        <Group title="Shown to users">
          <Field label="Name">
            <Input value={f.displayName} onChange={(e) => set({ displayName: e.target.value })} />
          </Field>
          <Field label="Description">
            <Input value={f.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
        </Group>

        <Group title="Usage & plans">
          {f.tier === "FREE" ? (
            <Field label="Usage multiplier" hint="Tokens count this many times (Fast 1×, Smart 2×, Expert 3×, Code 4×)">
              <div className="flex w-32 items-center rounded-md border border-line bg-surface pr-3 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent-wash">
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={f.usageMultiplier}
                  onChange={(e) => set({ usageMultiplier: e.target.value })}
                  className="h-9 w-full min-w-0 bg-transparent px-3 text-sm text-ink outline-none"
                  aria-label="Usage multiplier"
                />
                <span className="text-sm text-ink-2">×</span>
              </div>
            </Field>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Input price" hint="USD per 1M tokens">
                <Input type="number" step="0.01" min={0} value={f.inputPrice} onChange={(e) => set({ inputPrice: e.target.value })} />
              </Field>
              <Field label="Output price" hint="USD per 1M tokens">
                <Input type="number" step="0.01" min={0} value={f.outputPrice} onChange={(e) => set({ outputPrice: e.target.value })} />
              </Field>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink">Included in plans</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Included in plans">
              {plans.map((p) => {
                const on = f.planIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    title={`${p.name}: ৳${p.priceBdt}`}
                    onClick={() => togglePlan(p.id)}
                    className={cx(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                      on ? "border-accent bg-accent-wash font-medium text-ink" : "border-line text-ink-2 hover:text-ink",
                    )}
                  >
                    {on ? <Check className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
                    {p.name}
                  </button>
                );
              })}
            </div>
            {f.planIds.length === 0 && <span className="text-xs text-critical-ink">In no plan: nobody can use it.</span>}
          </div>
        </Group>

        <Group title="Limits">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Context window" hint="Tokens">
              <Input type="number" value={f.contextWindow} onChange={(e) => set({ contextWindow: e.target.value })} />
            </Field>
            <Field label="Max reply" hint="Tokens">
              <Input type="number" value={f.maxOutputTokens} onChange={(e) => set({ maxOutputTokens: e.target.value })} />
            </Field>
          </div>
        </Group>

        {/* Rarely changed: folded away, with a reminder when a system prompt is set. */}
        <details className="group border-t border-line pt-4" open={!category}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold tracking-wide text-ink-2 uppercase [&::-webkit-details-marker]:hidden">
            <span>
              More settings
              {f.systemPrompt.trim() && <span className="ml-2 font-normal tracking-normal normal-case">· system prompt set</span>}
            </span>
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            {category ? (
              <Field label="Sort order" hint="Lower comes first in the app's menu">
                <Input type="number" value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} className="w-32" />
              </Field>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Tier">
                  <Select value={f.tier} onChange={(e) => set({ tier: e.target.value as ModelTier })}>
                    <option value="FREE">Free</option>
                    <option value="PREMIUM">Premium</option>
                  </Select>
                </Field>
                <Field label="Sort order">
                  <Input type="number" value={f.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
                </Field>
                <Field label="Shows in" hint={MENU_HINT} className="col-span-2">
                  <Select value={f.menu} onChange={(e) => set({ menu: e.target.value as ModelMenu })}>
                    <option value="MAIN">{MENU_LABEL.MAIN}</option>
                    <option value="PREMIUM_MENU">{MENU_LABEL.PREMIUM_MENU}</option>
                    <option value="HIDDEN">{MENU_LABEL.HIDDEN}</option>
                  </Select>
                </Field>
              </div>
            )}
            <Field label="Capabilities" hint='Comma-separated, e.g. "vision, reasoning"'>
              <Input value={f.capabilities} onChange={(e) => set({ capabilities: e.target.value })} />
            </Field>
            <Field label="System prompt" hint="Optional: sent before every chat with this model">
              <Textarea rows={4} value={f.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} />
            </Field>
          </div>
        </details>

        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          {dirty && <span className="mr-auto text-xs text-ink-2">Unsaved changes</span>}
          <Button onClick={() => setF(init())} disabled={!dirty || save.isPending}>
            Undo
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      </div>
    </Card>
  );
}
