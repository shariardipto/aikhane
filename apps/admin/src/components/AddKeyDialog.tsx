/**
 * "Add key": one dialog, three ways in (modelled on freellmapi's Keys page):
 *   Provider key     pick a platform from the catalog, paste one or several keys
 *   Import file      .env / JSON / JSONC / CSV / Markdown / text, previewed before anything is saved
 *   Custom endpoint  any OpenAI-compatible URL with its models, in one step
 */
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, ListPlus, SlidersHorizontal, Upload } from "lucide-react";
import { useMemo, useState, type ChangeEvent } from "react";
import { ACCESS_LABEL, findPreset, PROVIDER_CATALOG, type ProviderPreset } from "../../shared/catalog.ts";
import type { ProviderSummary, SyncSummary } from "../../shared/types.ts";
import { api, queryClient, useAction } from "../lib/api.ts";
import { findKeys, type FoundKey } from "../lib/key-import.ts";
import { useToast } from "./toast.tsx";
import { Button, cx, Field, Input, Modal, numOrNull, Select, Table, Td, Textarea, Th } from "./ui.tsx";

type Pane = "provider" | "import" | "custom";
const INVALIDATE = [["providers"], ["provider"], ["overview"], ["models"], ["model-catalog"]];

interface QuickResult {
  providerId: string;
  providerName: string;
  providerCreated: boolean;
  added: number;
  skipped: string[];
  /** The model sync that runs after keys are added. */
  sync?: SyncSummary | null;
}

export function AddKeyDialog({ open, onClose, initialPlatform }: { open: boolean; onClose: () => void; initialPlatform?: string }) {
  const [pane, setPane] = useState<Pane>("provider");
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api<{ items: ProviderSummary[] }>("/api/admin/providers"), enabled: open });

  return (
    <Modal open={open} onClose={onClose} title="Add key" wide="xl">
      <div className="mb-5 flex w-full rounded-xl border border-line p-1 sm:inline-flex sm:w-auto" role="tablist" aria-label="How to add keys">
        {(
          [
            ["provider", "Provider key"],
            ["import", "Import file"],
            ["custom", "Custom endpoint"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            role="tab"
            aria-selected={pane === value}
            onClick={() => setPane(value)}
            className={cx(
              "flex-1 rounded-lg px-2 py-1.5 text-xs whitespace-nowrap transition-colors sm:flex-none sm:px-3 sm:text-sm",
              pane === value ? "bg-ink font-medium text-page" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {pane === "provider" && <ProviderKeyPane providers={providers.data?.items ?? []} initialPlatform={initialPlatform} onDone={onClose} />}
      {pane === "import" && <ImportPane providers={providers.data?.items ?? []} onDone={onClose} />}
      {pane === "custom" && <CustomEndpointPane onDone={onClose} />}
    </Modal>
  );
}

/** The catalog grouped the way the Providers page labels it. */
const GROUPS: Array<[string, (p: ProviderPreset) => boolean]> = [
  ["Work without a key", (p) => p.keyMode !== "required"],
  ["Free", (p) => p.keyMode === "required" && p.access === "free"],
  ["Free + paid (Both)", (p) => p.keyMode === "required" && p.access === "both"],
  ["Paid", (p) => p.keyMode === "required" && p.access === "paid"],
];

/** Platform dropdown: your own providers, then the catalog by Free / Both / Paid / no key. */
function PlatformSelect({
  value,
  onChange,
  providers,
  id,
  placeholder = "Select a provider",
}: {
  value: string;
  onChange: (v: string) => void;
  providers: ProviderSummary[];
  id?: string;
  placeholder?: string;
}) {
  const existing = new Map(providers.map((p) => [p.id, p]));
  const count = (pid: string) => {
    const p = existing.get(pid);
    if (!p) return "";
    const n = p.keys.active + p.keys.resting + p.keys.invalid + p.keys.disabled;
    return ` · ${n} key${n === 1 ? "" : "s"}`;
  };
  const own = providers.filter((p) => !findPreset(p.id));
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {own.length > 0 && (
        <optgroup label="Your providers">
          {own.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {count(p.id)}
            </option>
          ))}
        </optgroup>
      )}
      {GROUPS.map(([label, test]) => (
        <optgroup key={label} label={label}>
          {PROVIDER_CATALOG.filter(test).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {count(p.id)}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

const splitKeys = (text: string) =>
  text
    .split(/[\r\n,;]+/)
    .map((k) => k.trim())
    .filter((k) => k && !k.startsWith("#"));

/** "3 models found (3 new). They're under Not in use on the Models page." */
export function syncMessage(s: SyncSummary | null | undefined) {
  if (!s) return "";
  if (!s.models) return ` Couldn't list models: ${s.errors[0] ?? "no chat models found"}.`;
  return ` Found ${s.models} model${s.models === 1 ? "" : "s"}${s.added ? ` (${s.added} new, under Not in use on the Models page)` : ""}.${s.keysFailed ? ` ${s.keysFailed} connection${s.keysFailed === 1 ? "" : "s"} failed: ${s.errors[0]}` : ""}`;
}

function resultMessage(r: QuickResult) {
  const dup = r.skipped.length ? `, skipped ${r.skipped.length} already in the pool` : "";
  const what = r.added ? `Added ${r.added} key${r.added === 1 ? "" : "s"} to ${r.providerName}` : `Connected ${r.providerName}`;
  return `${what}${r.providerCreated ? " (new provider)" : ""}${dup}.${syncMessage(r.sync)}`;
}

// ── Pane 1: Provider key ──

function ProviderKeyPane({ providers, initialPlatform, onDone }: { providers: ProviderSummary[]; initialPlatform?: string; onDone: () => void }) {
  const [platform, setPlatform] = useState(initialPlatform ?? "");
  const [several, setSeveral] = useState(false);
  const [text, setText] = useState("");
  const [label, setLabel] = useState("");
  const [showOptions, setShowOptions] = useState(false);
  const [weight, setWeight] = useState("1");
  const [daily, setDaily] = useState("");
  const preset = findPreset(platform);
  const keys = several ? splitKeys(text) : text.trim() ? [text.trim()] : [];

  const add = useAction(
    () =>
      api<QuickResult>("/api/admin/quick-keys", {
        body: { platform, keys, label: label || undefined, weight: Number(weight) || 1, dailyRequestLimit: numOrNull(daily) },
      }),
    { success: resultMessage, invalidate: INVALIDATE, onSuccess: onDone },
  );
  const connectAnonymous = useAction(() => api<QuickResult>("/api/admin/connect", { body: { platform } }), {
    success: resultMessage,
    invalidate: INVALIDATE,
    onSuccess: onDone,
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (platform && keys.length) add.mutate();
      }}
      className="flex flex-col gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,17rem)_1fr]">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ak-platform" className="text-sm font-medium">
            Platform
          </label>
          <PlatformSelect id="ak-platform" value={platform} onChange={setPlatform} providers={providers} />
          {preset && (
            <div className="flex flex-col gap-1 text-xs text-ink-2">
              <span>
                {ACCESS_LABEL[preset.access]} · {preset.keyMode === "required" ? "needs an API key" : "works without a key"}
                {preset.keyFormat ? ` · key format: ${preset.keyFormat}` : ""}
              </span>
              <a href={preset.keyUrl} target="_blank" rel="noreferrer noopener" className="inline-flex w-fit items-center gap-1 text-accent hover:underline">
                Get API key <ExternalLink className="size-3" aria-hidden />
              </a>
              {preset.note && <span>{preset.note}</span>}
              {preset.caveat && <span className="text-critical-ink">{preset.caveat}</span>}
              {preset.keyMode !== "required" && (
                <Button type="button" size="sm" className="mt-1 self-start" loading={connectAnonymous.isPending} onClick={() => connectAnonymous.mutate()}>
                  Connect without a key
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="ak-key" className="text-sm font-medium">
              API key{several && keys.length > 0 ? `s (${keys.length})` : ""}
            </label>
            <button type="button" onClick={() => setSeveral((s) => !s)} className="text-xs text-ink-2 hover:text-ink">
              {several ? "Paste one" : "Paste several"}
            </button>
          </div>
          {several ? (
            <Textarea
              id="ak-key"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"one key per line\n(commas work too)"}
              className="font-mono text-xs"
              spellCheck={false}
              autoComplete="off"
            />
          ) : (
            <Input
              id="ak-key"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={preset?.keyPlaceholder ?? "paste key here"}
              className="font-mono"
              spellCheck={false}
              autoComplete="off"
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Label" className="w-60">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="optional" className="w-60" />
        </Field>
        <Button type="submit" variant="primary" disabled={!platform || keys.length === 0} loading={add.isPending}>
          {keys.length > 1 ? `Add ${keys.length} keys` : "Add key"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setShowOptions((s) => !s)} aria-expanded={showOptions}>
          <SlidersHorizontal className="size-4" aria-hidden /> Options
        </Button>
      </div>

      {showOptions && (
        <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
          <Field label="Weight" hint="Higher = picked more often.">
            <Input type="number" min={1} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} />
          </Field>
          <Field label="Daily request cap" hint="Optional. Leave empty if unknown.">
            <Input type="number" min={1} value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="No cap" />
          </Field>
        </div>
      )}
      <p className="text-xs text-ink-2">Keys are encrypted before they're saved and are never shown again. A key already in the pool is skipped.</p>
    </form>
  );
}

// ── Pane 2: Import file ──

interface Row extends FoundKey {
  include: boolean;
}

function ImportPane({ providers, onDone }: { providers: ProviderSummary[]; onDone: () => void }) {
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const knownIds = useMemo(() => [...new Set([...providers.map((p) => p.id), ...PROVIDER_CATALOG.map((p) => p.id)])], [providers]);
  const validPlatform = (id: string | null) => Boolean(id && knownIds.includes(id));

  const choose = (e: ChangeEvent<HTMLInputElement>) => {
    setFiles(Array.from(e.target.files ?? []));
    setRows(null);
  };

  const preview = async () => {
    const found: Row[] = [];
    for (const file of files) {
      if (file.size > 1_000_000) {
        toast.show(`${file.name} is larger than 1 MB, skipped.`, "critical");
        continue;
      }
      for (const k of findKeys(await file.text(), file.name, knownIds)) {
        const platform = validPlatform(k.platform) ? k.platform : null;
        found.push({ ...k, platform, include: platform !== null });
      }
    }
    const seen = new Set<string>();
    setRows(found.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true))));
  };

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs?.map((r, j) => (j === i ? { ...r, ...patch } : r)) ?? null);
  const selected = rows?.filter((r) => r.include && r.platform) ?? [];
  const unknown = rows?.filter((r) => !r.platform).length ?? 0;

  const importNow = async () => {
    setBusy(true);
    const groups = new Map<string, Row[]>();
    for (const r of selected) groups.set(r.platform!, [...(groups.get(r.platform!) ?? []), r]);
    let added = 0;
    let skipped = 0;
    const failed: string[] = [];
    for (const [platform, group] of groups) {
      try {
        const res = await api<QuickResult>("/api/admin/quick-keys", {
          body: { platform, keys: group.map((r) => r.key), labels: group.map((r) => r.name || undefined) },
        });
        added += res.added;
        skipped += res.skipped.length;
      } catch (err) {
        failed.push(`${platform}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setBusy(false);
    await Promise.all(INVALIDATE.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    if (failed.length) toast.show(`Imported ${added}. Failed: ${failed.join("; ")}`, "critical");
    else {
      toast.show(
        `Imported ${added} key${added === 1 ? "" : "s"} into ${groups.size} provider${groups.size === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} already in the pool` : ""}.`,
      );
      onDone();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-2">Upload .env, JSON, JSONC, CSV, Markdown, or text files. Nothing is saved until you press Import.</p>
        <Button onClick={preview} disabled={files.length === 0}>
          <Upload className="size-4" aria-hidden /> Preview
        </Button>
      </div>
      <Field label="Files">
        <input
          type="file"
          multiple
          accept=".env,.json,.jsonc,.csv,.md,.txt,text/plain"
          onChange={choose}
          className="h-10 w-full cursor-pointer rounded-md border border-line bg-surface text-sm text-ink-2 file:mr-3 file:h-full file:cursor-pointer file:border-0 file:border-r file:border-line file:bg-surface-2 file:px-3 file:text-sm file:font-medium file:text-ink"
        />
      </Field>

      {rows && rows.length === 0 && <p className="text-sm text-ink-2">No keys found in {files.length === 1 ? "that file" : "those files"}.</p>}
      {rows && rows.length > 0 && (
        <>
          <p className="text-sm text-ink-2">
            Found {rows.length} key{rows.length === 1 ? "" : "s"}
            {unknown > 0 && ` · ${unknown} need a provider (choose one to include them)`}.
          </p>
          <div className="max-h-80 overflow-y-auto rounded-lg border border-line">
            <Table>
              <thead>
                <tr>
                  <Th>
                    <span className="sr-only">Include</span>
                  </Th>
                  <Th>Provider</Th>
                  <Th>Key</Th>
                  <Th>Label</Th>
                  <Th>File</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.key}>
                    <Td>
                      <input
                        type="checkbox"
                        checked={r.include && Boolean(r.platform)}
                        disabled={!r.platform}
                        onChange={(e) => update(i, { include: e.target.checked })}
                        aria-label={`Include key ending ${r.key.slice(-4)}`}
                        className="size-4 accent-accent"
                      />
                    </Td>
                    <Td className="min-w-48">
                      <PlatformSelect
                        value={r.platform ?? ""}
                        onChange={(v) => update(i, { platform: v || null, include: Boolean(v) })}
                        providers={providers}
                        placeholder="Choose…"
                      />
                    </Td>
                    <Td className="font-mono text-xs whitespace-nowrap text-ink-2">…{r.key.slice(-4)}</Td>
                    <Td className="min-w-40">
                      <Input value={r.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="optional" className="h-8 w-full" />
                    </Td>
                    <Td className="max-w-32 truncate text-xs text-ink-2" title={r.source}>
                      {r.source}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" disabled={selected.length === 0} loading={busy} onClick={importNow}>
              Import {selected.length} key{selected.length === 1 ? "" : "s"}
            </Button>
          </div>
        </>
      )}
      <details className="text-xs text-ink-2">
        <summary className="cursor-pointer hover:text-ink">What formats work?</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            <code>.env</code>: <code>GROQ_API_KEY=gsk_…</code>, <code>export GEMINI_KEY_2="AIza…"</code>
          </li>
          <li>
            JSON / JSONC: <code>{'{ "groq": ["gsk_…", "gsk_…"] }'}</code> or records with <code>platform</code> and <code>key</code>
          </li>
          <li>
            CSV: <code>platform,key,label</code> (header optional)
          </li>
          <li>Text / Markdown: one key per line; keys like gsk_…, AIza…, sk-or-…, nvapi-…, hf_… are recognised by themselves</li>
        </ul>
      </details>
    </div>
  );
}

// ── Pane 3: Custom endpoint ──

function CustomEndpointPane({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [access, setAccess] = useState<"FREE" | "PAID" | "BOTH">("FREE");
  const [baseUrl, setBaseUrl] = useState("");
  const [models, setModels] = useState("");
  const [name, setName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const list = models
    .split(/[\r\n,]+/)
    .map((m) => m.trim())
    .filter(Boolean);
  const urlOk = /^https?:\/\/\S+$/i.test(baseUrl.trim());

  const fetchModels = useAction(
    () => api<{ models: string[] }>("/api/admin/probe-models", { body: { baseUrl: baseUrl.trim(), apiKey: apiKey || undefined } }),
    {
      onSuccess: (r) => {
        if (r.models.length === 0) toast.show("The endpoint answered but listed no models.", "critical");
        else {
          setModels(r.models.join("\n"));
          toast.show(`Found ${r.models.length} model${r.models.length === 1 ? "" : "s"}. Remove any you don't want.`);
        }
      },
    },
  );

  const add = useAction(
    () =>
      api<{ providerName: string; sync: SyncSummary; registered: number }>("/api/admin/custom-endpoint", {
        body: { name: name || undefined, baseUrl: baseUrl.trim(), apiKey: apiKey || undefined, models: list, access },
      }),
    {
      success: (r) =>
        r.registered
          ? `${r.providerName} connected. It has no model list, so ${r.registered} typed model${r.registered === 1 ? " was" : "s were"} added under Not in use.`
          : `${r.providerName} connected.${syncMessage(r.sync)}`,
      invalidate: INVALIDATE,
      onSuccess: onDone,
    },
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-2">
        Connect any OpenAI-compatible endpoint: a provider that isn't in the list, a relay, or your own server. Its models are discovered from its model list
        and wait under Not in use for you to assign. The API key is optional for open servers.
      </p>
      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Field label="Access">
              <Select value={access} onChange={(e) => setAccess(e.target.value as "FREE" | "PAID" | "BOTH")}>
                <option value="FREE">Free</option>
                <option value="BOTH">Both (free and paid)</option>
                <option value="PAID">Paid</option>
              </Select>
            </Field>
            <Field label="Base URL">
              <Input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.example.com/v1"
                className="font-mono text-xs"
                spellCheck={false}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="optional" />
            </Field>
            <Field label="API key">
              <Input
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="optional"
                className="font-mono"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="ce-models" className="text-sm font-medium">
              Models{list.length ? ` (${list.length})` : ""}
            </label>
            <Button size="sm" variant="ghost" disabled={!urlOk} loading={fetchModels.isPending} onClick={() => fetchModels.mutate()}>
              {!fetchModels.isPending && <ListPlus className="size-3.5" aria-hidden />} Fetch models
            </Button>
          </div>
          <Textarea
            id="ce-models"
            rows={7}
            value={models}
            onChange={(e) => setModels(e.target.value)}
            placeholder={"model-name-1\nmodel-name-2"}
            className="font-mono text-xs"
            spellCheck={false}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={!urlOk} loading={add.isPending} onClick={() => add.mutate()}>
          Connect endpoint
        </Button>
        <span className="text-xs text-ink-2">
          Model names are only needed when the endpoint has no model list. Nothing is assigned to a category until you do it on the Models page.
        </span>
      </div>
    </div>
  );
}
