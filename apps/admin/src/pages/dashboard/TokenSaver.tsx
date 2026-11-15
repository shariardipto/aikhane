/**
 * Dashboard → Tokens & capacity → Token saver: what trimming saved (or would save) in the range, and its
 * settings. The numbers are estimates (characters ÷ 4) of the input the chat sends; providers' own counts
 * are in the charts above.
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { TokenSaverSettingsBody, TokenSaverStats } from "../../../shared/analytics.ts";
import { Button, cx, ErrorNote, Input, Spinner, Toggle } from "../../components/ui.tsx";
import { api, useAction } from "../../lib/api.ts";
import { fmtNum, fmtPct, Panel, Section } from "./common.tsx";

const MODES: Array<{ id: TokenSaverSettingsBody["mode"]; label: string; note: string }> = [
  { id: "OFF", label: "Off", note: "Nothing is measured or trimmed." },
  { id: "MEASURE", label: "Measure only", note: "Every message is sent as before; what On would save is measured." },
  { id: "ON", label: "On", note: "Messages are sent trimmed, with the fixed instructions first so providers can reuse a cached start." },
];
const BUDGETS: Array<[keyof TokenSaverSettingsBody["historyBudget"], string]> = [
  ["FAST", "Fast"],
  ["SMART", "Smart"],
  ["EXPERT", "Expert"],
  ["CODING", "Code"],
  ["GUEST", "Guest"],
  ["VISION", "Vision"],
];

export function TokenSaverSection({ stats }: { stats: TokenSaverStats }) {
  return (
    <Section
      title="Token saver"
      description="Trims what every message re-sends: the oldest messages of long chats (beyond each effort's budget), the text of files attached earlier, and earlier versions of files the AI made. No AI calls, except a short summary of long chats when it's on."
    >
      <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <Savings stats={stats} />
        <Settings />
      </div>
    </Section>
  );
}

function Savings({ stats: s }: { stats: TokenSaverStats }) {
  const saved = s.before - s.after;
  const pct = s.before ? (saved / s.before) * 100 : 0;
  return (
    <Panel title="Savings in this range" hint="Estimated input tokens (characters ÷ 4) of what the chat sends, before and after trimming.">
      {s.measured === 0 ? (
        <p className="text-sm text-ink-2">No messages measured in this range yet. Measuring starts with the next message once the saver is on or measuring.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-3xl font-semibold text-ink tabular">−{fmtPct(pct)}</span>
            <span className="text-sm text-ink-2">
              {fmtNum(s.before)} → {fmtNum(s.after)} input tokens across {fmtNum(s.measured)} message{s.measured === 1 ? "" : "s"}
            </span>
          </div>
          <div className="flex flex-col gap-1.5" aria-hidden>
            <div className="h-2 rounded-full bg-[var(--s1)]" />
            <div className="h-2 rounded-full bg-surface-2">
              <div className="h-2 rounded-full bg-[var(--s3)]" style={{ width: `${s.before ? Math.max(1, (s.after / s.before) * 100) : 0}%` }} />
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Fact label="Long chats trimmed" value={`${fmtNum(s.historyTrimmed)} message${s.historyTrimmed === 1 ? "" : "s"}`} />
            <Fact label="Sent trimmed (On)" value={`${fmtNum(s.sentTrimmed)} of ${fmtNum(s.measured)}`} />
            <Fact label="Time per message" value={s.avgMs === null ? "–" : s.avgMs < 1 ? "under 1 ms" : `${s.avgMs.toFixed(1)} ms`} />
            <Fact label="Cached by providers" value={`${fmtNum(s.cachedTokens)} tokens`} />
            <Fact
              label="Summaries of long chats"
              value={`${fmtNum(s.summaryCalls)} call${s.summaryCalls === 1 ? "" : "s"} · ${fmtNum(s.summaryTokens)} tokens`}
            />
          </dl>
          {s.sentTrimmed === 0 && <p className="text-xs text-ink-2">Measure only: nothing has been trimmed yet. These are the savings On would have made.</p>}
          <p className="text-xs text-muted">Summary calls go to a Fast model after the reply and aren't charged to users. "Cached" is what providers report.</p>
        </div>
      )}
    </Panel>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="font-medium text-ink">{value}</dd>
    </div>
  );
}

function Settings() {
  const q = useQuery({ queryKey: ["settings", "token-saver"], queryFn: () => api<TokenSaverSettingsBody>("/api/admin/settings/token-saver") });
  const [f, setF] = useState<TokenSaverSettingsBody | null>(null);
  useEffect(() => {
    if (q.data) setF(q.data);
  }, [q.data]);
  const save = useAction(() => api<TokenSaverSettingsBody>("/api/admin/settings/token-saver", { method: "PUT", body: f }), {
    success: "Token saver saved. Chats use it within half a minute.",
    invalidate: [["settings", "token-saver"], ["analytics"]],
  });
  if (q.error) return <ErrorNote error={q.error} />;
  if (!f) return <Spinner />;
  const dirty = JSON.stringify(f) !== JSON.stringify(q.data);
  const setBudget = (k: keyof TokenSaverSettingsBody["historyBudget"], v: string) =>
    setF({ ...f, historyBudget: { ...f.historyBudget, [k]: Math.round(Number(v) || 0) } });

  return (
    <Panel title="Settings">
      <div className="flex flex-col gap-4">
        <div>
          <div className="flex w-fit rounded-lg border border-line p-0.5" role="radiogroup" aria-label="Token saver mode">
            {MODES.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={f.mode === m.id}
                onClick={() => setF({ ...f, mode: m.id })}
                className={cx("rounded-md px-3 py-1 text-sm whitespace-nowrap", f.mode === m.id ? "bg-ink font-medium text-page" : "text-ink-2 hover:text-ink")}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-ink-2">{MODES.find((m) => m.id === f.mode)?.note}</p>
        </div>

        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            <span className="font-medium">Summarize long chats</span>
            <span className="block text-xs text-ink-2">
              On only: messages past the budget become a short running summary, so the chat still remembers them.
            </span>
          </span>
          <Toggle checked={f.summaries} label="Summarize long chats" onChange={(summaries) => setF({ ...f, summaries })} />
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Earlier messages each effort sends (tokens)</legend>
          <div className="grid grid-cols-3 gap-2">
            {BUDGETS.map(([k, label]) => (
              <label key={k} className="flex flex-col gap-1 text-xs text-ink-2">
                {label}
                <Input type="number" min={1000} step={1000} value={f.historyBudget[k]} onChange={(e) => setBudget(k, e.target.value)} className="h-8 text-sm" />
              </label>
            ))}
          </div>
          <label className="mt-1 flex items-center justify-between gap-3 text-xs text-ink-2">
            Text of files attached earlier (tokens)
            <Input
              type="number"
              min={1000}
              step={1000}
              value={f.fileBudget}
              onChange={(e) => setF({ ...f, fileBudget: Math.round(Number(e.target.value) || 0) })}
              className="h-8 w-28 text-sm"
            />
          </label>
          <p className="text-xs text-muted">
            Short chats never reach these. The newest messages always stay whole, and a file the message names keeps its full text.
          </p>
        </fieldset>

        <div className="flex items-center justify-end gap-2">
          {dirty && <span className="mr-auto text-xs text-ink-2">Unsaved changes</span>}
          <Button disabled={!dirty} onClick={() => q.data && setF(q.data)}>
            Undo
          </Button>
          <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      </div>
    </Panel>
  );
}
