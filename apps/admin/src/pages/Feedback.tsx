/**
 * Feedback: what people send from the app (Feedback in the account menu and on the About page; Report a bug under a
 * reply or in a chat's menu) and their 👍 / 👎 on replies. A bug report opens to the request behind the reply and,
 * when the person left it ticked, the conversation.
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { AdminFeedbackDetail, AdminFeedbackItem, AdminRatings, FeedbackKind, FeedbackStatus, Page } from "../../shared/types.ts";
import { Button, Card, cx, Empty, ErrorNote, Field, PageHeader, Select, Spinner, StatTile, Table, Tag, Td, Textarea, Th } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtDateTime, fmtInt } from "../lib/format.ts";

type Tab = "FEEDBACK" | "BUG" | "RATINGS";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "FEEDBACK", label: "Feedback" },
  { id: "BUG", label: "Bug reports" },
  { id: "RATINGS", label: "Reply ratings" },
];
const STATUSES: Array<{ id: FeedbackStatus | "ALL"; label: string }> = [
  { id: "NEW", label: "New" },
  { id: "SEEN", label: "Seen" },
  { id: "PLANNED", label: "Planned" },
  { id: "FIXED", label: "Fixed" },
  { id: "WONT_FIX", label: "Won't fix" },
  { id: "ALL", label: "All" },
];
const CATEGORY: Record<string, string> = {
  idea: "Idea",
  like: "Something they like",
  problem: "A problem",
  other: "Something else",
  wrong: "Wrong or made-up answer",
  format: "Broken formatting",
  stopped: "Stopped or came back empty",
  error: "Got an error",
  slow: "Too slow",
};
const DOWN_REASON: Record<string, string> = {
  wrong: "Wrong",
  unhelpful: "Not helpful",
  format: "Formatting",
  language: "Wrong language",
  unsafe: "Harmful",
  other: "Other",
  none: "No reason given",
};

export function Feedback() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.id === params.get("tab")) ? params.get("tab") : "FEEDBACK") as Tab;
  const summary = useQuery({ queryKey: ["feedback", "summary"], queryFn: () => api<{ new: Record<FeedbackKind, number> }>("/api/admin/feedback/summary") });
  return (
    <div>
      <PageHeader
        title="Feedback"
        description="What people tell you from the app: feedback (account menu, About page), bug reports (the flag under a reply, a chat's menu) and 👍 / 👎 on replies."
      />
      <div className="mb-4 flex flex-wrap items-center gap-1" role="tablist">
        {TABS.map((t) => {
          const fresh = t.id === "RATINGS" ? 0 : (summary.data?.new[t.id] ?? 0);
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setParams({ tab: t.id })}
              className={cx(
                "rounded-md px-3 py-1.5 text-sm",
                tab === t.id ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              {t.label}
              {fresh > 0 && <span className="ml-1.5 rounded-full bg-ink px-1.5 text-xs font-semibold text-page tabular">{fresh} new</span>}
            </button>
          );
        })}
      </div>
      {tab === "RATINGS" ? <Ratings /> : <Inbox kind={tab} />}
    </div>
  );
}

function Inbox({ kind }: { kind: FeedbackKind }) {
  const [status, setStatus] = useState<FeedbackStatus | "ALL">("NEW");
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => setCursor(null), [kind, status]);
  const q = useQuery({
    queryKey: ["feedback", kind, status, cursor],
    queryFn: () =>
      api<Page<AdminFeedbackItem> & { counts: Record<string, number> }>(
        `/api/admin/feedback?kind=${kind}&status=${status}${cursor ? `&cursor=${cursor}` : ""}`,
      ),
    placeholderData: keepPreviousData,
  });
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-1">
        {STATUSES.map((s) => (
          <button
            key={s.id}
            onClick={() => setStatus(s.id)}
            className={cx(
              "rounded-md px-2.5 py-1 text-sm",
              status === s.id ? "bg-surface-2 font-medium text-ink ring-1 ring-line" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            {s.label}
            {q.data && <span className="ml-1.5 text-ink-2 tabular">{fmtInt(q.data.counts[s.id] ?? 0)}</span>}
          </button>
        ))}
      </div>
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : q.data.items.length === 0 ? (
        <Card>
          <Empty>{status === "NEW" ? `No new ${kind === "BUG" ? "bug reports" : "feedback"}.` : "Nothing here."}</Empty>
        </Card>
      ) : (
        <div className={cx("flex flex-col gap-3", q.isPlaceholderData && "opacity-70 transition-opacity")}>
          {q.data.items.map((f) => (
            <FeedbackCard key={f.id} f={f} />
          ))}
          {q.data.nextCursor && (
            <Button className="self-center" onClick={() => setCursor(q.data.nextCursor)}>
              Older
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Stars({ n }: { n: number }) {
  return (
    <span className="tabular" title={`${n} out of 5`} aria-label={`${n} out of 5`}>
      <span className="text-accent">{"★".repeat(n)}</span>
      <span className="text-ink-2/40">{"★".repeat(5 - n)}</span>
    </span>
  );
}

function FeedbackCard({ f }: { f: AdminFeedbackItem }) {
  const [note, setNote] = useState(f.note ?? "");
  const [status, setStatus] = useState<FeedbackStatus>(f.status);
  const [open, setOpen] = useState(false);
  useEffect(() => setNote(f.note ?? ""), [f.note]);
  useEffect(() => setStatus(f.status), [f.status]);
  const update = useAction((body: { status?: FeedbackStatus; note?: string | null }) => api(`/api/admin/feedback/${f.id}`, { method: "PATCH", body }), {
    success: "Saved",
    invalidate: [["feedback"]],
  });
  const changed = note.trim() !== (f.note ?? "") || status !== f.status;
  const bug = f.kind === "BUG";
  const who = f.userId ? (
    <Link to={`/users/${f.userId}`} className="font-medium hover:underline">
      {f.guest ? "Guest" : (f.name ?? f.email ?? "A user")}
    </Link>
  ) : (
    <span className="font-medium">{f.guest ? "Guest" : (f.name ?? f.email ?? "Deleted account")}</span>
  );

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {CATEGORY[f.category] ?? f.category}
          {f.rating && <Stars n={f.rating} />}
          {f.status === "NEW" && <Tag tone="accent">New</Tag>}
        </span>
      }
      actions={<span className="whitespace-nowrap text-xs text-ink-2">{fmtDateTime(f.createdAt)}</span>}
    >
      <div className="flex flex-wrap gap-x-2 gap-y-1 text-sm text-ink-2">
        {who}
        {f.email && !f.guest && (
          <a href={`mailto:${f.email}`} className="hover:underline">
            {f.email}
          </a>
        )}
        {[f.planId && `plan ${f.planId}`, f.device, f.language && (f.language === "bn" ? "Bangla" : "English"), f.page].filter(Boolean).map((x) => (
          <span key={x as string}>· {x}</span>
        ))}
      </div>
      {f.message ? (
        <p className="mt-3 whitespace-pre-wrap break-words text-sm">{f.message}</p>
      ) : (
        <p className="mt-3 text-sm text-ink-2">(No details written.)</p>
      )}
      {bug && (
        <div className="mt-3 flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink-2">
            {f.modelId && <span>Effort: {f.modelId}</span>}
            {f.conversationId && <span>Chat {f.conversationId.slice(0, 10)}…</span>}
            {f.messageId ? <span>About one reply</span> : <span>About the whole chat</span>}
            <span>{f.hasTranscript ? "Conversation included" : "No conversation"}</span>
          </div>
          {f.errorText && <p className="rounded-md border border-critical/40 bg-critical/5 px-3 py-2 text-critical">They saw: {f.errorText}</p>}
          <Button size="sm" className="self-start" onClick={() => setOpen(!open)}>
            {open ? "Hide details" : "Show the request and conversation"}
          </Button>
          {open && <BugDetail id={f.id} />}
        </div>
      )}
      <div className="mt-4 grid gap-3 border-t border-line pt-3 sm:grid-cols-[12rem_1fr]">
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value as FeedbackStatus)}>
            {STATUSES.filter((s) => s.id !== "ALL").map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Private note" hint="Only admins see this">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {f.handledBy && (
          <span className="mr-auto text-xs text-ink-2">
            Last changed by {f.handledBy} · {fmtDateTime(f.handledAt)}
          </span>
        )}
        {f.status === "NEW" && !changed && (
          <Button size="sm" loading={update.isPending} onClick={() => update.mutate({ status: "SEEN" })}>
            Mark seen
          </Button>
        )}
        {changed && (
          <Button size="sm" variant="primary" loading={update.isPending} onClick={() => update.mutate({ status, note: note.trim() || null })}>
            Save
          </Button>
        )}
      </div>
    </Card>
  );
}

function BugDetail({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["feedback", "detail", id], queryFn: () => api<AdminFeedbackDetail>(`/api/admin/feedback/${id}/detail`) });
  if (q.isPending) return <Spinner />;
  if (q.error) return <ErrorNote error={q.error} />;
  const { request: r, transcript } = q.data;
  return (
    <div className="flex flex-col gap-3">
      {r ? (
        <div className="rounded-lg border border-line p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-2">The request behind it</div>
          <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <span>
              Result: <b className={r.status === "OK" ? "text-good" : "text-critical"}>{r.status}</b>
              {r.errorCode ? ` · ${r.errorCode}` : ""}
            </span>
            <span>When: {fmtDateTime(r.createdAt)}</span>
            <span>Effort: {r.model ?? "—"}</span>
            <span>
              Answered by: {r.provider ?? "—"}
              {r.upstreamModel ? ` · ${r.upstreamModel}` : ""}
            </span>
            <span>
              Time: {fmtInt(r.latencyMs)} ms{r.ttftMs ? ` (first words after ${fmtInt(r.ttftMs)} ms)` : ""}
            </span>
            <span>
              Tokens: {fmtInt(r.inputTokens)} in · {fmtInt(r.outputTokens)} out
            </span>
          </div>
          {r.attempts.length > 0 && (
            <div className="mt-3">
              <Table>
                <thead>
                  <tr>
                    <Th>Provider</Th>
                    <Th>Model</Th>
                    <Th>Outcome</Th>
                    <Th className="text-right">ms</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.attempts.map((a, i) => (
                    <tr key={i}>
                      <Td>{a.provider}</Td>
                      <Td className="break-all">{a.upstreamModel ?? "—"}</Td>
                      <Td title={a.message ?? undefined}>
                        <span className={a.kind === "ok" ? "text-good" : "text-critical"}>{a.kind}</span>
                        {a.httpStatus ? ` (${a.httpStatus})` : ""}
                        {a.message && a.kind !== "ok" ? <div className="max-w-md truncate text-xs text-ink-2">{a.message}</div> : null}
                      </Td>
                      <Td className="text-right tabular">{fmtInt(a.ms)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-ink-2">No request found for it (sent from outside a reply, or before replies were recorded).</p>
      )}
      {transcript?.length ? (
        <div className="rounded-lg border border-line">
          <div className="border-b border-line px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-2">
            The conversation ({transcript.length} message{transcript.length === 1 ? "" : "s"}, up to the report)
          </div>
          <div className="flex max-h-[28rem] flex-col gap-3 overflow-auto p-3">
            {transcript.map((m, i) => (
              <div key={i} className={cx("rounded-md px-3 py-2 text-sm", m.role === "user" ? "self-end bg-surface-2" : "border border-line")}>
                <div className="mb-1 text-xs font-semibold text-ink-2">{m.role === "user" ? "Them" : "AiKhane"}</div>
                <div className="whitespace-pre-wrap break-words">{m.content}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink-2">They didn't include the conversation.</p>
      )}
    </div>
  );
}

function Ratings() {
  const [days, setDays] = useState(30);
  const q = useQuery({
    queryKey: ["feedback", "ratings", days],
    queryFn: () => api<AdminRatings>(`/api/admin/feedback/ratings?days=${days}`),
    placeholderData: keepPreviousData,
  });
  if (q.isPending) return <Spinner />;
  if (q.error) return <ErrorNote error={q.error} />;
  const r = q.data;
  const total = r.totals.up + r.totals.down;
  const pct = (a: number, b: number) => (a + b ? Math.round((a / (a + b)) * 100) : 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="text-sm text-ink-2">Period</span>
        <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-36">
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              Last {d} days
            </option>
          ))}
        </Select>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="👍 Good" value={fmtInt(r.totals.up)} />
        <StatTile label="👎 Bad" value={fmtInt(r.totals.down)} />
        <StatTile label="Rated good" value={total ? `${pct(r.totals.up, r.totals.down)}%` : "—"} sub={`${fmtInt(total)} ratings`} />
      </div>
      <Card title="By model" padded={false}>
        {r.byModel.length === 0 ? (
          <div className="p-4">
            <Empty>No ratings yet in this period.</Empty>
          </div>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Effort</Th>
                <Th>Model</Th>
                <Th>Provider</Th>
                <Th className="text-right">👍</Th>
                <Th className="text-right">👎</Th>
                <Th>Bad</Th>
              </tr>
            </thead>
            <tbody>
              {r.byModel.map((m, i) => {
                const bad = pct(m.down, m.up);
                return (
                  <tr key={i}>
                    <Td>{m.modelId ?? "—"}</Td>
                    <Td className="break-all">{m.upstreamModel ?? "—"}</Td>
                    <Td>{m.provider ?? "—"}</Td>
                    <Td className="text-right tabular">{fmtInt(m.up)}</Td>
                    <Td className="text-right tabular">{fmtInt(m.down)}</Td>
                    <Td>
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-24 overflow-hidden rounded-full bg-surface-2">
                          <span className={cx("block h-full", bad >= 40 ? "bg-critical" : bad >= 20 ? "bg-serious" : "bg-good")} style={{ width: `${bad}%` }} />
                        </span>
                        <span className="tabular text-xs">{bad}%</span>
                      </span>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Why replies got 👎">
          {r.reasons.length === 0 ? (
            <Empty>None yet.</Empty>
          ) : (
            <ul className="flex flex-col gap-1.5 text-sm">
              {r.reasons.map((x) => (
                <li key={x.reason} className="flex justify-between gap-3">
                  <span>{DOWN_REASON[x.reason] ?? x.reason}</span>
                  <span className="tabular text-ink-2">{fmtInt(x.count)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Latest 👎" padded={false}>
          {r.recentDown.length === 0 ? (
            <div className="p-4">
              <Empty>None yet.</Empty>
            </div>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Effort · model</Th>
                  <Th>Why</Th>
                </tr>
              </thead>
              <tbody>
                {r.recentDown.map((x, i) => (
                  <tr key={i}>
                    <Td className="whitespace-nowrap text-xs">{fmtDateTime(x.at)}</Td>
                    <Td className="break-all text-xs">
                      {x.modelId ?? "—"} · {x.upstreamModel ?? "—"}
                    </Td>
                    <Td className="text-xs">
                      {x.userId ? (
                        <Link to={`/users/${x.userId}`} className="hover:underline">
                          {DOWN_REASON[x.reason ?? "none"] ?? x.reason}
                        </Link>
                      ) : (
                        (DOWN_REASON[x.reason ?? "none"] ?? x.reason)
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}
