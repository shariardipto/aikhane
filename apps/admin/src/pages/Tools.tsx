/**
 * Chat tools: the services behind the chat box's "+" menu (Create image, Web search), their keys,
 * and how many each plan gets per day. Web search tries your own SearXNG server first, then the Hugging
 * Face backup, then Wikipedia; Tavily is optional.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { AdminToolsSettings, AdminToolTest, SearchSourceKey } from "../../shared/types.ts";
import { Button, Card, ErrorNote, Field, Input, PageHeader, Select, Spinner, Status, Table, Td, Th, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtInt, fmtRelative } from "../lib/format.ts";

type Settings = AdminToolsSettings["settings"];
type Secret = "cloudflareToken" | "tavilyKey" | "primaryKey" | "spaceKey";
type TestKey = "image" | SearchSourceKey;

/** A key the admin typed (replaces the saved one) or asked to remove. */
type SecretEdits = Partial<Record<Secret, { value: string; remove: boolean }>>;

/** A long random key for your search server, easy to paste into its settings. */
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

export function Tools() {
  const q = useQuery({ queryKey: ["tools"], queryFn: () => api<AdminToolsSettings>("/api/admin/settings/tools") });
  const [draft, setDraft] = useState<Settings | null>(null);
  const [secrets, setSecrets] = useState<SecretEdits>({});
  const [tests, setTests] = useState<Partial<Record<TestKey, AdminToolTest | "running">>>({});
  useEffect(() => {
    if (q.data && !draft) setDraft(q.data.settings);
  }, [q.data, draft]);

  const secretBody = Object.fromEntries(Object.entries(secrets).flatMap(([k, e]) => (e?.value.trim() ? [[k, e.value.trim()]] : e?.remove ? [[k, ""]] : [])));
  const save = useAction(() => api("/api/admin/settings/tools", { method: "PUT", body: { settings: draft, ...secretBody } }), {
    success: "Saved",
    invalidate: [["tools"], ["plans"]],
    onSuccess: () => {
      setSecrets({});
      setDraft(null);
    },
  });
  const runTest = async (key: TestKey) => {
    setTests((t) => ({ ...t, [key]: "running" }));
    try {
      const r = await api<AdminToolTest>("/api/admin/settings/tools/test", { body: key === "image" ? { tool: "image" } : { tool: "search", source: key } });
      setTests((t) => ({ ...t, [key]: r }));
    } catch (err) {
      setTests((t) => ({ ...t, [key]: { ok: false, message: err instanceof Error ? err.message : String(err), ms: 0 } }));
    }
  };

  if (q.isPending || (!draft && !q.error)) return <Spinner />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const s = draft!;
  const set = (patch: (s: Settings) => Settings) => setDraft(patch(s));
  const setSearch = (patch: Partial<Settings["search"]>) => set((x) => ({ ...x, search: { ...x.search, ...patch } }));
  const dirty = JSON.stringify(s) !== JSON.stringify(d.settings) || Object.keys(secretBody).length > 0;
  const has: Record<Secret, boolean> = {
    cloudflareToken: d.hasCloudflareToken,
    tavilyKey: d.hasTavilyKey,
    primaryKey: d.hasPrimaryKey,
    spaceKey: d.hasSpaceKey,
  };
  const secretField = (name: Secret, placeholder = "") => ({
    value: secrets[name]?.value ?? "",
    removing: Boolean(secrets[name]?.remove),
    saved: has[name],
    placeholder,
    onChange: (value: string) => setSecrets((x) => ({ ...x, [name]: { value, remove: false } })),
    onToggleRemove: () => setSecrets((x) => ({ ...x, [name]: { value: "", remove: !x[name]?.remove } })),
  });

  return (
    <div>
      <PageHeader
        title="Chat tools"
        description="The services behind the chat box's + menu. Signed-in users get a daily allowance per plan; guests are asked to sign up."
        actions={
          <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Web search" actions={d.ready.search ? <Status tone="good">On</Status> : <Status tone="neutral">Off</Status>}>
          <div className="flex flex-col gap-5">
            <p className="text-sm text-ink-2">
              Searches go to your own SearXNG server first, then the Hugging Face backup, then Wikipedia. No paid search API needed.
              {d.usedToday.search > 0 &&
                ` ${fmtInt(d.usedToday.search)} searches today${
                  Object.keys(d.searchesBySource).length
                    ? ` (${Object.entries(d.searchesBySource)
                        .map(([k, n]) => `${LABEL[k as SearchSourceKey]} ${n}`)
                        .join(", ")})`
                    : ""
                }.`}
            </p>
            <SwitchRow label="Switched on" checked={s.search.enabled} onChange={(v) => setSearch({ enabled: v })} />
            {d.searchOrder.length > 0 && <p className="text-xs text-ink-2">Tried in this order: {d.searchOrder.map((o) => o.label).join(" → ")}.</p>}

            <Source
              title="Your search server"
              hint="SearXNG on your VPS. See infra/search/README.md."
              health={d.searchHealth.primary}
              test={tests.primary}
              onTest={() => runTest("primary")}
              testDisabled={dirty}
            >
              <Field label="Address">
                <Input
                  value={s.search.primaryUrl}
                  onChange={(e) => setSearch({ primaryUrl: e.target.value })}
                  placeholder="https://203-0-113-5.sslip.io"
                  className="font-mono"
                />
              </Field>
              <SecretInput
                label="Secret key"
                hint="The same key as SEARCH_KEY on the server. Only requests with it are answered."
                {...secretField("primaryKey")}
                extra={
                  <Button variant="ghost" onClick={() => setSecrets((x) => ({ ...x, primaryKey: { value: newKey(), remove: false } }))}>
                    Generate
                  </Button>
                }
                reveal
              />
            </Source>

            <Source
              title="Hugging Face backup"
              hint="A free Hugging Face Space, used when your server doesn't answer. Lighter than SearXNG: fewer search engines. See infra/search/README.md."
              health={d.searchHealth.space}
              test={tests.space}
              onTest={() => runTest("space")}
              testDisabled={dirty}
            >
              <Field label="Address">
                <Input
                  value={s.search.spaceUrl}
                  onChange={(e) => setSearch({ spaceUrl: e.target.value })}
                  placeholder="https://your-name-search.hf.space"
                  className="font-mono"
                />
              </Field>
              <SecretInput
                label="Secret key"
                hint="The same key as the SEARCH_KEY secret in the Space's settings. Use a different key from your other servers."
                {...secretField("spaceKey")}
                extra={
                  <Button variant="ghost" onClick={() => setSecrets((x) => ({ ...x, spaceKey: { value: newKey(), remove: false } }))}>
                    Generate
                  </Button>
                }
                reveal
              />
            </Source>

            <Source
              title="Wikipedia"
              hint="Last resort: free, no key. Good for facts, not news."
              test={tests.wikipedia}
              onTest={() => runTest("wikipedia")}
              testDisabled={dirty}
            >
              <SwitchRow label="Use Wikipedia when the servers fail" checked={s.search.wikipedia} onChange={(v) => setSearch({ wikipedia: v })} />
            </Source>

            <details className="text-sm">
              <summary className="cursor-pointer text-ink-2">Tavily (optional, a paid API)</summary>
              <div className="mt-3 flex flex-col gap-3">
                <SwitchRow label="Use Tavily after your servers" checked={s.search.tavily} onChange={(v) => setSearch({ tavily: v })} />
                <SecretInput label="Tavily API key" hint="From app.tavily.com → API keys." {...secretField("tavilyKey", "tvly-…")} />
                <TestRow result={tests.tavily} onTest={() => runTest("tavily")} disabled={dirty} />
              </div>
            </details>

            <Field label="Pages per search" hint="More pages: better answers, longer prompts.">
              <Select value={s.search.maxResults} onChange={(e) => setSearch({ maxResults: Number(e.target.value) })}>
                {[3, 5, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Card>

        {/* Right column: Create image, then the daily allowances per plan. */}
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Create image" actions={d.ready.image ? <Status tone="good">On</Status> : <Status tone="neutral">Off</Status>}>
            <div className="flex flex-col gap-4">
              <p className="text-sm text-ink-2">
                Cloudflare Workers AI: 10,000 free neurons a day on any Cloudflare account (resets at 6 am Dhaka time). Each model below shows how many pictures
                that covers. Every request is checked by a safety model first.
                {d.usedToday.image > 0 && ` ${fmtInt(d.usedToday.image)} made today.`}
              </p>
              <SwitchRow label="Switched on" checked={s.image.enabled} onChange={(v) => set((x) => ({ ...x, image: { ...x.image, enabled: v } }))} />
              <Field label="Cloudflare account ID" hint="Cloudflare dashboard → AI → Workers AI → Use REST API.">
                <Input
                  value={s.image.accountId}
                  onChange={(e) => set((x) => ({ ...x, image: { ...x.image, accountId: e.target.value } }))}
                  className="font-mono"
                />
              </Field>
              <SecretInput
                label="API token"
                hint='Create one with the "Workers AI" permission (Read and Edit). Add "Browser Run – Edit" too: chats use it to make PDF files (without it, PDFs come as Word files).'
                {...secretField("cloudflareToken")}
              />
              <Field label="Image model">
                <Select value={s.image.model} onChange={(e) => set((x) => ({ ...x, image: { ...x.image, model: e.target.value } }))}>
                  {d.imageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <TestRow result={tests.image} onTest={() => runTest("image")} disabled={dirty} />
            </div>
          </Card>
          <Card title="Per plan, per day" padded={false}>
            <p className="px-4 pt-3 text-sm text-ink-2">
              Counts start again at midnight in Dhaka. 0 turns a tool off for that plan (users see "Upgrade"). Guests can't use the tools.
            </p>
            <Table>
              <thead>
                <tr>
                  <Th>Plan</Th>
                  <Th>Pictures</Th>
                  <Th>Web searches</Th>
                </tr>
              </thead>
              <tbody>
                {d.plans.map((p) => {
                  const lim = s.limits[p.id] ?? s.limits.free ?? { image: 0, search: 0 };
                  const setLim = (k: "image" | "search", v: string) =>
                    set((x) => ({ ...x, limits: { ...x.limits, [p.id]: { ...lim, [k]: Math.max(0, Math.floor(Number(v) || 0)) } } }));
                  return (
                    <tr key={p.id}>
                      <Td className="font-medium">{p.name}</Td>
                      <Td>
                        <Input
                          type="number"
                          min={0}
                          value={lim.image}
                          onChange={(e) => setLim("image", e.target.value)}
                          className="h-8 w-24"
                          aria-label={`${p.name}: pictures per day`}
                        />
                      </Td>
                      <Td>
                        <Input
                          type="number"
                          min={0}
                          value={lim.search}
                          onChange={(e) => setLim("search", e.target.value)}
                          className="h-8 w-24"
                          aria-label={`${p.name}: web searches per day`}
                        />
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        </div>
      </div>
    </div>
  );
}

const LABEL: Record<SearchSourceKey, string> = { primary: "your server", space: "Hugging Face", tavily: "Tavily", wikipedia: "Wikipedia" };

/** One search source: its settings, whether it's working, and a Test button. */
function Source({
  title,
  hint,
  health,
  test,
  onTest,
  testDisabled,
  children,
}: {
  title: string;
  hint: string;
  health?: AdminToolsSettings["searchHealth"][SearchSourceKey];
  test: AdminToolTest | "running" | undefined;
  onTest: () => void;
  testDisabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="text-xs text-ink-2">{hint}</p>
        </div>
        {health &&
          (health.ok ? (
            <Status tone="good" title={health.lastOk ? `Last answered ${fmtRelative(health.lastOk)}` : undefined}>
              Working
            </Status>
          ) : (
            <Status tone="critical" title={health.lastError ?? undefined}>
              Down {health.failingSince ? `since ${fmtRelative(health.failingSince)}` : ""}
            </Status>
          ))}
      </div>
      {health && !health.ok && health.lastError && <p className="text-xs text-critical-ink">{health.lastError}</p>}
      {children}
      <TestRow result={test} onTest={onTest} disabled={testDisabled} />
    </section>
  );
}

function SecretInput({
  label,
  hint,
  value,
  removing,
  saved,
  placeholder,
  onChange,
  onToggleRemove,
  extra,
  reveal,
}: {
  label: string;
  hint: string;
  value: string;
  removing: boolean;
  saved: boolean;
  placeholder: string;
  onChange: (v: string) => void;
  onToggleRemove: () => void;
  extra?: React.ReactNode;
  /** Show what's typed (a generated key has to be copied to the server). */
  reveal?: boolean;
}) {
  return (
    <Field
      label={label}
      hint={
        saved ? (removing ? "Will be removed when you save." : value ? "Replaces the saved one when you save." : "Saved. Type a new one to replace it.") : hint
      }
    >
      <div className="flex gap-2">
        <Input
          type={reveal && value ? "text" : "password"}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={saved ? "••••••••  saved" : placeholder}
          className="font-mono"
        />
        {extra}
        {saved && !value && (
          <Button variant="ghost" onClick={onToggleRemove}>
            {removing ? "Keep" : "Remove"}
          </Button>
        )}
      </div>
    </Field>
  );
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="font-medium">{label}</span>
      <Toggle checked={checked} label={label} onChange={onChange} />
    </div>
  );
}

function TestRow({ result, onTest, disabled }: { result: AdminToolTest | "running" | undefined; onTest: () => void; disabled: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={onTest} loading={result === "running"} disabled={disabled} title={disabled ? "Save first" : undefined}>
          Test
        </Button>
        <span className="text-xs text-ink-2">{disabled ? "Save your changes first." : "Makes one real call with the saved settings."}</span>
      </div>
      {result && result !== "running" && (
        <div className="flex flex-col gap-2 text-sm">
          <span className="flex items-start gap-2">
            {result.ok ? <Status tone="good">Works</Status> : <Status tone="critical">Failed</Status>}
            <span className="text-ink-2">
              {result.message}
              {result.ms ? ` (${(result.ms / 1000).toFixed(1)} s)` : ""}
            </span>
          </span>
          {result.preview && <img src={result.preview} alt="Test picture" className="size-40 rounded-md border border-line object-cover" />}
        </div>
      )}
    </div>
  );
}
