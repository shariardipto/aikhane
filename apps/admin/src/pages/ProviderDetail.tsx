import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FlaskConical, Pencil, Plug, Plus, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { AdminKey, KeyMode, KeyTestResult, ProviderAccess, ProviderDetail as Detail, SyncSummary } from "../../shared/types.ts";
import { AddKeyDialog, syncMessage } from "../components/AddKeyDialog.tsx";
import { AccessBadge, KeyHealthBadge, KeyModeBadge } from "../components/badges.tsx";
import { useToast } from "../components/toast.tsx";
import {
  Button,
  Card,
  Empty,
  ErrorNote,
  Field,
  Input,
  Modal,
  numOrNull,
  PageHeader,
  Select,
  Spinner,
  StatTile,
  Table,
  Tag,
  Td,
  Textarea,
  Th,
  Toggle,
  cx,
} from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtCompact, fmtInt, fmtRelative } from "../lib/format.ts";

export function ProviderDetail() {
  const { id = "" } = useParams();
  const key = ["provider", id];
  const q = useQuery({ queryKey: key, queryFn: () => api<Detail>(`/api/admin/providers/${id}`), refetchInterval: 30_000 });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AdminKey | null>(null);
  const [editingProvider, setEditingProvider] = useState(false);
  const toast = useToast();
  const invalidate = [key, ["providers"], ["overview"], ["models"], ["model-catalog"]];

  const update = useAction((v: { keyId: string; body: Record<string, unknown> }) => api(`/api/admin/keys/${v.keyId}`, { method: "PATCH", body: v.body }), {
    success: "Key updated",
    invalidate,
  });
  const navigate = useNavigate();
  const remove = useAction((keyId: string) => api<{ providerRemoved: boolean }>(`/api/admin/keys/${keyId}`, { method: "DELETE" }), {
    success: (r) => (r.providerRemoved ? `Key deleted. ${q.data?.name ?? "The provider"} is disconnected.` : "Key deleted"),
    invalidate,
    onSuccess: (r) => r.providerRemoved && navigate("/providers"),
  });
  const disconnect = useAction(() => api(`/api/admin/providers/${id}`, { method: "DELETE" }), {
    success: `${q.data?.name ?? "Provider"} disconnected`,
    invalidate: [["providers"], ["overview"], ["models"], ["model-catalog"]],
    onSuccess: () => navigate("/providers"),
  });
  /** What disconnecting removes, for the confirmation. */
  const losing = (name: string, models: number, inUse: number) =>
    `${name} will be disconnected: its ${models} discovered model${models === 1 ? "" : "s"} are removed${inUse ? `, including ${inUse} assigned to categories` : ""}.`;
  const test = useAction((keyId: string) => api<KeyTestResult>(`/api/admin/keys/${keyId}/test`, { body: {} }), {
    onSuccess: (r) =>
      toast.show(r.ok ? `Key works (${r.ms} ms).` : `Key failed${r.status ? ` (HTTP ${r.status})` : ""}: ${r.message}`, r.ok ? "good" : "critical"),
  });
  const sync = useAction((keyId?: string) => api<SyncSummary>(keyId ? `/api/admin/keys/${keyId}/sync` : `/api/admin/providers/${id}/sync`, { body: {} }), {
    success: (r) => `Synced.${syncMessage(r)}`,
    invalidate,
  });
  const setEnabled = useAction((enabled: boolean) => api(`/api/admin/providers/${id}`, { method: "PATCH", body: { enabled } }).then(() => enabled), {
    success: (enabled) => `${q.data?.name ?? "Provider"} turned ${enabled ? "on" : "off"}`,
    invalidate,
  });
  const connectAnonymous = useAction(() => api<{ sync: SyncSummary }>(`/api/admin/providers/${id}/connect-anonymous`, { body: {} }), {
    success: (r) => `Connected without a key.${syncMessage(r.sync)}`,
    invalidate,
  });

  if (q.isPending) return <Spinner />;
  if (q.error) return <ErrorNote error={q.error} />;
  const p = q.data;
  const usedIn = groupByCategory(p.routeList);

  return (
    <div>
      <Link to="/providers" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> All providers
      </Link>
      <PageHeader
        title={p.name}
        description={
          <>
            <span className="mr-2 inline-flex gap-1 align-middle">
              <AccessBadge access={p.access} />
              <KeyModeBadge mode={p.keyMode} />
              {!p.enabled && <Tag>Off</Tag>}
            </span>
            <span className="break-all">{p.baseUrl}</span> · synced {p.lastSyncedAt ? fmtRelative(p.lastSyncedAt) : "never"}
            {p.lastSyncError && <span className="block text-critical-ink">Last sync failed: {p.lastSyncError}</span>}
          </>
        }
        actions={
          <>
            <label className="flex h-9 items-center gap-2 rounded-md border border-line bg-surface px-3 text-sm font-medium">
              On
              <Toggle checked={p.enabled} label={`${p.name} on`} disabled={setEnabled.isPending} onChange={(on) => setEnabled.mutate(on)} />
            </label>
            <Button onClick={() => setEditingProvider(true)}>
              <Pencil className="size-4" aria-hidden /> Edit provider
            </Button>
            <Button onClick={() => sync.mutate(undefined)} loading={sync.isPending && sync.variables === undefined}>
              {!(sync.isPending && sync.variables === undefined) && <RefreshCw className="size-4" aria-hidden />} Sync models
            </Button>
            {p.keyMode !== "REQUIRED" && !p.keyList.some((k) => k.keyless) && (
              <Button onClick={() => connectAnonymous.mutate()} loading={connectAnonymous.isPending}>
                Connect without a key
              </Button>
            )}
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add keys
            </Button>
            <Button
              variant="danger"
              loading={disconnect.isPending}
              onClick={() =>
                confirm(`${losing(p.name, p.models, p.modelsInUse)} All its connections are deleted. This can't be undone.`) && disconnect.mutate()
              }
            >
              {!disconnect.isPending && <Plug className="size-4" aria-hidden />} Disconnect
            </Button>
          </>
        }
      />

      {!p.enabled && (
        <p className="mb-6 rounded-xl border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2">
          {p.name} is off: none of its models answer chats, and the hourly sync skips it. Turn it on to use it again.
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Active connections" value={fmtInt(p.keys.active)} sub={`${fmtInt(p.keys.resting)} resting · ${fmtInt(p.keys.invalid)} invalid`} />
        <StatTile label="Models" value={fmtInt(p.models)} sub="Discovered from this provider" />
        <StatTile
          label="In use"
          value={fmtInt(p.modelsInUse)}
          sub={
            <Link to={`/models?provider=${p.id}`} className="text-accent hover:underline">
              Assign on the Models page →
            </Link>
          }
        />
        <StatTile label="Requests (24h)" value={fmtInt(p.requests24h)} sub={`${fmtInt(p.errors24h)} errors`} />
      </div>

      <Card title={`Connections (${p.keyList.length})`} padded={false} className="mb-6">
        {p.keyList.length === 0 ? (
          <Empty>No keys yet. Add keys from your {p.name} accounts to start using this provider.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Connection</Th>
                <Th>Key</Th>
                <Th>Status</Th>
                <Th className="text-right">Models</Th>
                <Th className="text-right">Weight</Th>
                <Th className="text-right">Today</Th>
                <Th className="text-right">Total</Th>
                <Th>Last used</Th>
                <Th>On</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {p.keyList.map((k) => (
                <tr key={k.id}>
                  <Td>
                    <div className="font-medium">
                      {p.name} {k.instance}
                    </div>
                    <div className="text-xs text-ink-2">{k.label}</div>
                    {k.lastSyncError && (
                      <div className="max-w-xs truncate text-xs text-critical-ink" title={k.lastSyncError}>
                        Sync: {k.lastSyncError}
                      </div>
                    )}
                    {k.lastError && (
                      <div className="max-w-xs truncate text-xs text-critical-ink" title={k.lastError}>
                        {k.lastError}
                      </div>
                    )}
                  </Td>
                  <Td className="font-mono text-xs whitespace-nowrap text-ink-2">{k.keyHint}</Td>
                  <Td>
                    <KeyHealthBadge health={k.health} cooldownUntil={k.cooldownUntil} />
                  </Td>
                  <Td className="tabular text-right">
                    <div>{fmtInt(k.modelCount)}</div>
                    <div className={cx("text-xs whitespace-nowrap", k.lastSyncError ? "text-critical-ink" : "text-ink-2")}>
                      {k.lastSyncedAt ? `${k.lastSyncError ? "failed" : "synced"} ${fmtRelative(k.lastSyncedAt)}` : "never synced"}
                    </div>
                  </Td>
                  <Td className="tabular text-right">{k.weight}</Td>
                  <Td className="tabular text-right">
                    {fmtInt(k.dayRequests)}
                    {k.dailyRequestLimit ? <span className="text-ink-2"> / {fmtInt(k.dailyRequestLimit)}</span> : null}
                  </Td>
                  <Td className="tabular text-right" title={`${fmtInt(k.totalTokens)} tokens`}>
                    {fmtCompact(k.totalRequests)}
                  </Td>
                  <Td className="whitespace-nowrap text-ink-2">{fmtRelative(k.lastUsedAt)}</Td>
                  <Td>
                    <Toggle
                      checked={k.status !== "DISABLED"}
                      disabled={k.status === "INVALID"}
                      label={`${k.label} enabled`}
                      onChange={(on) => update.mutate({ keyId: k.id, body: { status: on ? "ACTIVE" : "DISABLED" } })}
                    />
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Re-read this connection's model list"
                        aria-label={`Sync ${k.label}`}
                        onClick={() => sync.mutate(k.id)}
                        loading={sync.isPending && sync.variables === k.id}
                      >
                        {!(sync.isPending && sync.variables === k.id) && <RefreshCw className="size-3.5" aria-hidden />}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Test this key"
                        aria-label={`Test ${k.label}`}
                        onClick={() => test.mutate(k.id)}
                        loading={test.isPending && test.variables === k.id}
                      >
                        {!(test.isPending && test.variables === k.id) && <FlaskConical className="size-3.5" aria-hidden />}
                      </Button>
                      {(k.health === "resting" || k.health === "invalid") && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Clear the rest/invalid state"
                          aria-label={`Reset ${k.label}`}
                          onClick={() => update.mutate({ keyId: k.id, body: { reset: true } })}
                        >
                          <RotateCcw className="size-3.5" aria-hidden />
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" aria-label={`Edit ${k.label}`} onClick={() => setEditing(k)}>
                        <Pencil className="size-3.5" aria-hidden />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Delete ${k.label}`}
                        onClick={() =>
                          confirm(
                            p.keyList.length === 1
                              ? `"${k.label}" is ${p.name}'s last connection. ${losing(p.name, p.models, p.modelsInUse)} Replacing the key? Add the new one first. Delete it anyway?`
                              : `Delete key "${k.label}" (${k.keyHint})? This can't be undone.`,
                          ) && remove.mutate(k.id)
                        }
                      >
                        <Trash2 className="size-3.5 text-critical-ink" aria-hidden />
                      </Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card
        title={usedIn.length ? `Used in ${usedIn.length} categor${usedIn.length === 1 ? "y" : "ies"}` : "Used in categories"}
        actions={usedIn.length > 0 && <span className="text-xs text-ink-2">{p.routeList.length} assignments · in priority order within this provider</span>}
        padded={false}
      >
        {usedIn.length === 0 ? (
          <Empty>
            None of this provider's models is assigned yet. Assign them on the{" "}
            <Link to={`/models?provider=${p.id}`} className="text-accent hover:underline">
              Models page
            </Link>
            .
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {usedIn.map((c) => (
              <li key={c.modelId} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                <Link to={`/models/${c.modelId}`} className="w-24 shrink-0 pt-0.5 font-medium hover:underline">
                  {c.modelName}
                </Link>
                <ol className="flex min-w-0 flex-wrap gap-1.5">
                  {c.routes.map((r, i) => (
                    <li
                      key={r.id}
                      title={`Priority ${r.priority}${r.enabled ? "" : " · off"}`}
                      className={cx(
                        "inline-flex max-w-full items-center gap-1.5 rounded-md border border-line px-2 py-0.5 font-mono text-xs",
                        r.enabled ? "bg-surface text-ink" : "bg-surface-2 text-muted line-through",
                      )}
                    >
                      <span className="text-ink-2 tabular">{i + 1}</span>
                      <span className="truncate">{r.upstreamModel}</span>
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <AddKeyDialog open={adding} onClose={() => setAdding(false)} initialPlatform={p.id} />
      {editing && <EditKey k={editing} onClose={() => setEditing(null)} invalidate={invalidate} />}
      {editingProvider && <EditProvider p={p} onClose={() => setEditingProvider(false)} invalidate={invalidate} />}
    </div>
  );
}

const CATEGORY_ORDER = ["fast", "smart", "expert", "code", "guest", "vision"];
/** A provider's routes as one entry per category, each in priority order. */
function groupByCategory(routes: Detail["routeList"]) {
  const byModel = new Map<string, { modelId: string; modelName: string; routes: Detail["routeList"] }>();
  for (const r of routes) {
    const g = byModel.get(r.modelId) ?? { modelId: r.modelId, modelName: r.modelName, routes: [] };
    g.routes.push(r);
    byModel.set(r.modelId, g);
  }
  const rank = (id: string) => (CATEGORY_ORDER.includes(id) ? CATEGORY_ORDER.indexOf(id) : CATEGORY_ORDER.length);
  return [...byModel.values()]
    .map((g) => ({ ...g, routes: [...g.routes].sort((a, b) => a.priority - b.priority) }))
    .sort((a, b) => rank(a.modelId) - rank(b.modelId) || a.modelName.localeCompare(b.modelName));
}

function EditKey({ k, onClose, invalidate }: { k: AdminKey; onClose: () => void; invalidate: unknown[][] }) {
  const [label, setLabel] = useState(k.label);
  const [weight, setWeight] = useState(String(k.weight));
  const [daily, setDaily] = useState(k.dailyRequestLimit ? String(k.dailyRequestLimit) : "");
  const [dayTokens, setDayTokens] = useState(k.dailyTokenLimit ? String(k.dailyTokenLimit) : "");
  const [monthTokens, setMonthTokens] = useState(k.monthlyTokenLimit ? String(k.monthlyTokenLimit) : "");
  const [unlimited, setUnlimited] = useState(k.unlimited);
  const [group, setGroup] = useState(k.quotaGroup ?? "");
  const save = useAction(
    () =>
      api(`/api/admin/keys/${k.id}`, {
        method: "PATCH",
        body: {
          label,
          weight: Number(weight) || 1,
          dailyRequestLimit: numOrNull(daily),
          dailyTokenLimit: unlimited ? null : numOrNull(dayTokens),
          monthlyTokenLimit: unlimited ? null : numOrNull(monthTokens),
          unlimited,
          quotaGroup: group.trim() || null,
        },
      }),
    { success: "Key updated", invalidate: [...invalidate, ["analytics"]], onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${k.keyHint}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Label">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Weight">
            <Input type="number" min={1} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} />
          </Field>
          <Field label="Daily request cap">
            <Input type="number" min={1} value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="No cap" />
          </Field>
        </div>
        <fieldset className="flex flex-col gap-3 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-medium text-ink">Quota</legend>
          <p className="text-xs text-ink-2">
            What the provider allows this connection, for the dashboard's capacity view. Leave empty when you don't know: limits the provider reports in its
            replies are picked up automatically.
          </p>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} className="size-4 accent-[var(--accent)]" />
            No limit on this connection
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tokens per day">
              <Input type="number" min={1} value={dayTokens} disabled={unlimited} onChange={(e) => setDayTokens(e.target.value)} placeholder="Not known" />
            </Field>
            <Field label="Tokens per month">
              <Input type="number" min={1} value={monthTokens} disabled={unlimited} onChange={(e) => setMonthTokens(e.target.value)} placeholder="Not known" />
            </Field>
          </div>
          <Field label="Same account as" hint="Connections with the same name here share one quota, so it's counted once.">
            <Input value={group} onChange={(e) => setGroup(e.target.value)} placeholder="e.g. groq-main" maxLength={60} />
          </Field>
        </fieldset>
      </div>
    </Modal>
  );
}

function EditProvider({ p, onClose, invalidate }: { p: Detail; onClose: () => void; invalidate: unknown[][] }) {
  const [form, setForm] = useState({
    name: p.name,
    baseUrl: p.baseUrl,
    access: p.access,
    keyMode: p.keyMode,
    supportsStreamUsage: p.supportsStreamUsage,
    notes: p.notes ?? "",
  });
  const save = useAction(() => api(`/api/admin/providers/${p.id}`, { method: "PATCH", body: { ...form, notes: form.notes || null } }), {
    success: "Provider updated",
    invalidate,
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${p.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Base URL">
          <Input value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Access" hint="Both = free and paid models or tiers.">
            <Select value={form.access} onChange={(e) => setForm({ ...form, access: e.target.value as ProviderAccess })}>
              <option value="FREE">Free</option>
              <option value="BOTH">Both</option>
              <option value="PAID">Paid</option>
            </Select>
          </Field>
          <Field label="API key">
            <Select value={form.keyMode} onChange={(e) => setForm({ ...form, keyMode: e.target.value as KeyMode })}>
              <option value="REQUIRED">Required</option>
              <option value="OPTIONAL">Optional</option>
              <option value="NONE">Not used</option>
            </Select>
          </Field>
        </div>
        <label className="flex items-center justify-between text-sm font-medium">
          Reports token usage while streaming
          <Toggle checked={form.supportsStreamUsage} label="Stream usage" onChange={(v) => setForm({ ...form, supportsStreamUsage: v })} />
        </label>
        <Field label="Notes">
          <Textarea
            rows={3}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Free-tier limits, sign-up link, anything to remember"
          />
        </Field>
      </div>
    </Modal>
  );
}
