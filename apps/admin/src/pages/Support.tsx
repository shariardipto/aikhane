/**
 * Support: how users reach AiKhane (shown on the app's Help page) and the
 * contact-form inbox.
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { AdminSupportMessage, AdminSupportSettings, Page, SupportStatus } from "../../shared/types.ts";
import { Button, Card, cx, Empty, ErrorNote, Field, Input, PageHeader, Spinner, Textarea, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtDateTime, fmtInt } from "../lib/format.ts";

const TABS: Array<{ status: SupportStatus; label: string }> = [
  { status: "OPEN", label: "Open" },
  { status: "CLOSED", label: "Closed" },
];

export function Support() {
  return (
    <div>
      <PageHeader
        title="Support"
        description="The ways to reach you, shown on the app's Help page (empty ones are hidden), and the messages people send from its contact form."
      />
      <div className="flex flex-col gap-6">
        <Channels />
        <Inbox />
      </div>
    </div>
  );
}

function Channels() {
  const q = useQuery({ queryKey: ["support", "settings"], queryFn: () => api<AdminSupportSettings>("/api/admin/support/settings") });
  const [f, setF] = useState<AdminSupportSettings | null>(null);
  useEffect(() => {
    if (q.data) setF(q.data);
  }, [q.data]);
  const save = useAction(() => api("/api/admin/support/settings", { method: "PUT", body: f }), {
    success: "Support channels saved",
    invalidate: [["support", "settings"]],
  });
  if (q.isPending || !f) return q.error ? <ErrorNote error={q.error} /> : <Spinner />;
  const set = (patch: Partial<AdminSupportSettings>) => setF((s) => (s ? { ...s, ...patch } : s));
  const dirty = JSON.stringify(f) !== JSON.stringify(q.data);
  // What users see on the Help page now (the saved settings).
  const live = q.data
    ? [q.data.email && "Email", q.data.whatsapp && "WhatsApp", q.data.facebook && "Facebook", q.data.form && "Contact form"].filter(Boolean)
    : [];

  return (
    <Card
      title="Channels"
      actions={<span className="text-xs text-ink-2">{live.length ? `Users see: ${live.join(", ")}` : "Users see no way to reach you yet"}</span>}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Email" hint="Opens the user's mail app">
          <Input type="email" placeholder="support@example.com" value={f.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label="WhatsApp" hint="Number with country code, like +8801…">
          <Input inputMode="tel" placeholder="+8801…" value={f.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} />
        </Field>
        <Field label="Facebook" hint="Your page or Messenger link">
          <Input type="url" placeholder="https://facebook.com/…" value={f.facebook} onChange={(e) => set({ facebook: e.target.value })} />
        </Field>
        <label className="flex items-center justify-between gap-2 self-center text-sm font-medium">
          Contact form (messages arrive below)
          <Toggle checked={f.form} label="Contact form" onChange={(form) => set({ form })} />
        </label>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        {dirty && <span className="mr-auto text-xs text-ink-2">Unsaved changes</span>}
        <Button disabled={!dirty} onClick={() => q.data && setF(q.data)}>
          Undo
        </Button>
        <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
          Save channels
        </Button>
      </div>
    </Card>
  );
}

function Inbox() {
  const [status, setStatus] = useState<SupportStatus>("OPEN");
  const q = useQuery({
    queryKey: ["support", "messages", status],
    queryFn: () => api<Page<AdminSupportMessage> & { counts: Record<SupportStatus, number> }>(`/api/admin/support/messages?status=${status}`),
    placeholderData: keepPreviousData,
  });

  return (
    <section aria-label="Messages">
      <div className="mb-3 flex flex-wrap items-center gap-1" role="tablist">
        <h2 className="mr-3 text-base font-semibold">Messages</h2>
        {TABS.map((t) => (
          <button
            key={t.status}
            role="tab"
            aria-selected={status === t.status}
            onClick={() => setStatus(t.status)}
            className={cx(
              "rounded-md px-3 py-1.5 text-sm",
              status === t.status ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            {t.label}
            {q.data && <span className="ml-1.5 text-ink-2 tabular">{fmtInt(q.data.counts[t.status] ?? 0)}</span>}
          </button>
        ))}
      </div>
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : q.data.items.length === 0 ? (
        <Card>
          <Empty>{status === "OPEN" ? "No open messages." : "No closed messages yet."}</Empty>
        </Card>
      ) : (
        <div className={cx("flex flex-col gap-3", q.isPlaceholderData && "opacity-70 transition-opacity")}>
          {q.data.items.map((m) => (
            <MessageCard key={m.id} message={m} />
          ))}
        </div>
      )}
    </section>
  );
}

function MessageCard({ message: m }: { message: AdminSupportMessage }) {
  const [note, setNote] = useState(m.note ?? "");
  useEffect(() => setNote(m.note ?? ""), [m.note]);
  const invalidate = [["support"]];
  const update = useAction((body: { status?: SupportStatus; note?: string | null }) => api(`/api/admin/support/messages/${m.id}`, { method: "PATCH", body }), {
    success: "Saved",
    invalidate,
  });
  const noteChanged = note.trim() !== (m.note ?? "");

  return (
    <Card
      title={<span className="break-words">{m.subject}</span>}
      actions={<span className="whitespace-nowrap text-xs text-ink-2">{fmtDateTime(m.createdAt)}</span>}
    >
      <div className="text-sm">
        <span className="font-medium">
          {m.userId ? (
            <Link to={`/users/${m.userId}`} className="hover:underline">
              {m.name}
            </Link>
          ) : (
            m.name
          )}
        </span>{" "}
        ·{" "}
        <a href={`mailto:${m.email}?subject=${encodeURIComponent(`Re: ${m.subject}`)}`} className="text-ink-2 hover:underline">
          {m.email}
        </a>
      </div>
      <p className="mt-3 whitespace-pre-wrap break-words text-sm">{m.body}</p>
      <div className="mt-4 border-t border-line pt-3">
        <Field label="Private note" hint="Only admins see this">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {m.handledBy && (
            <span className="mr-auto text-xs text-ink-2">
              {m.status === "CLOSED" ? "Closed" : "Reopened"} by {m.handledBy} · {fmtDateTime(m.handledAt)}
            </span>
          )}
          {noteChanged && (
            <Button size="sm" loading={update.isPending && update.variables?.status === undefined} onClick={() => update.mutate({ note: note.trim() || null })}>
              Save note
            </Button>
          )}
          <Button
            size="sm"
            variant={m.status === "OPEN" ? "primary" : undefined}
            loading={update.isPending && update.variables?.status !== undefined}
            onClick={() => update.mutate({ status: m.status === "OPEN" ? "CLOSED" : "OPEN", ...(noteChanged ? { note: note.trim() || null } : {}) })}
          >
            {m.status === "OPEN" ? "Close" : "Reopen"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
