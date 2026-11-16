import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { AdminAudit, Page } from "../../shared/types.ts";
import { Button, Card, cx, Empty, ErrorNote, PageHeader, Spinner, Table, Tag, Td, Th } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { fmtDateTime } from "../lib/format.ts";

/** What each action did, in words. Unknown actions show their code. */
const ACTIONS: Record<string, string> = {
  "model.assign": "Assigned a model",
  "model.unassign": "Removed a model",
  "model.create": "Added a model entry",
  "model.update": "Changed category settings",
  "route.create": "Added a route",
  "route.update": "Changed a route",
  "route.delete": "Deleted a route",
  "provider.create": "Connected a provider",
  "provider.update": "Changed a provider",
  "provider.disconnect": "Disconnected a provider",
  "provider.sync": "Synced a provider",
  "provider.sync-all": "Synced all providers",
  "key.add": "Added keys",
  "key.update": "Changed a key",
  "key.delete": "Deleted a key",
  "key.reset": "Reset a key",
  "user.create": "Added a user",
  "user.edit": "Edited a user",
  "user.grant": "Gave a plan",
  "user.password": "Set a new password",
  "user.role": "Changed admin access",
  "user.ban": "Banned a user",
  "user.unban": "Lifted a ban",
  "user.activate": "Reactivated a user",
  "user.deactivate": "Deactivated a user",
  "user.delete": "Deleted a user",
  "user.reset_usage": "Reset usage",
  "user.sign_out": "Signed a user out everywhere",
  "user.sign_out_device": "Signed a user out of one device",
  "subscription.cancel": "Cancelled a pass",
  "plan.update": "Changed a plan",
  "payment.approve": "Approved a payment",
  "payment.reject": "Rejected a payment",
  "payment.refund": "Refunded a payment",
  "expense.create": "Added an expense",
  "expense.delete": "Deleted an expense",
  "fx.refresh": "Refreshed the exchange rate",
  "settings.payments": "Changed payment setup",
  "settings.support": "Changed support channels",
  "settings.tools": "Changed chat tools",
  "settings.token-saver": "Changed the token saver",
  "support.update": "Updated a support message",
  "feedback.update": "Updated feedback or a bug report",
  "analytics.rebuild": "Rebuilt the analytics",
  "analytics.refresh": "Refreshed the analytics",
};

/** The filter tabs; the API matches them by action prefix. */
const AREAS: Array<[area: string, label: string]> = [
  ["", "All"],
  ["models", "Models"],
  ["providers", "Providers & keys"],
  ["users", "Users"],
  ["plans", "Plans"],
  ["payments", "Payments"],
  ["settings", "Settings"],
];
const AREA_OF: Record<string, string> = {
  model: "Models",
  route: "Models",
  provider: "Providers",
  key: "Providers",
  user: "Users",
  subscription: "Users",
  plan: "Plans",
  payment: "Payments",
  expense: "Payments",
  fx: "Payments",
  settings: "Settings",
  support: "Settings",
  analytics: "Settings",
};

/** A value in a few words: lists joined, yes/no, nested objects as short JSON. */
const show = (v: unknown): string =>
  v === null || v === undefined
    ? "none"
    : typeof v === "boolean"
      ? v
        ? "yes"
        : "no"
      : Array.isArray(v)
        ? v.length
          ? v.map(show).join(", ")
          : "none"
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
/** "upstreamId" → "upstream id". */
const words = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();

export function Audit() {
  const [area, setArea] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["audit", area],
    queryFn: ({ pageParam }) =>
      api<Page<AdminAudit>>(`/api/admin/audit?${new URLSearchParams({ ...(area ? { area } : {}), ...(pageParam ? { cursor: pageParam } : {}) })}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <PageHeader title="Audit log" description="Every change made in this admin panel: who did it, what changed and when." />
      <div className="mb-4 flex flex-wrap rounded-lg border border-line p-0.5 sm:w-fit" role="radiogroup" aria-label="Show changes to">
        {AREAS.map(([value, label]) => (
          <button
            key={value}
            role="radio"
            aria-checked={area === value}
            onClick={() => setArea(value)}
            className={cx("rounded-md px-2.5 py-1 text-xs whitespace-nowrap", area === value ? "bg-ink font-medium text-page" : "text-ink-2 hover:text-ink")}
          >
            {label}
          </button>
        ))}
      </div>
      {q.isPending ? (
        <Spinner />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <Card padded={false} className={q.isPlaceholderData ? "opacity-70 transition-opacity" : undefined}>
          {rows.length === 0 ? (
            <Empty>{area ? "No changes here yet." : "No admin actions yet."}</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Time</Th>
                  <Th>What</Th>
                  <Th>On</Th>
                  <Th>Details</Th>
                  <Th>By</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const kind = r.action.split(".")[0] ?? "";
                  const entries = r.data && typeof r.data === "object" && !Array.isArray(r.data) ? Object.entries(r.data as Record<string, unknown>) : [];
                  return (
                    <tr key={r.id} className="align-top">
                      <Td className="whitespace-nowrap text-ink-2">{fmtDateTime(r.createdAt)}</Td>
                      <Td className="whitespace-nowrap">
                        <div className="font-medium" title={r.action}>
                          {ACTIONS[r.action] ?? r.action}
                        </div>
                        {AREA_OF[kind] && <Tag>{AREA_OF[kind]}</Tag>}
                      </Td>
                      <Td className="max-w-52">
                        <div className={cx("truncate", !r.targetName && "font-mono text-xs text-ink-2")} title={r.target ?? undefined}>
                          {r.targetName ?? r.target ?? "–"}
                        </div>
                      </Td>
                      <Td className="max-w-88 text-xs text-ink-2">
                        {entries.length === 0 ? (
                          r.data ? (
                            <span className="font-mono">{show(r.data)}</span>
                          ) : (
                            "–"
                          )
                        ) : (
                          <details className="group">
                            <summary className="cursor-pointer list-none truncate marker:hidden [&::-webkit-details-marker]:hidden" title="Show everything">
                              {entries.map(([k, v], i) => (
                                <span key={k}>
                                  {i > 0 && " · "}
                                  <span className="text-muted">{words(k)}:</span> <span className="text-ink">{show(v)}</span>
                                </span>
                              ))}
                            </summary>
                            <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-surface-2 p-2 font-mono text-[11px] whitespace-pre-wrap text-ink">
                              {JSON.stringify(r.data, null, 2)}
                            </pre>
                          </details>
                        )}
                      </Td>
                      <Td className="max-w-36 truncate text-ink-2" title={r.actor}>
                        {r.actor.split("@")[0]}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          {q.hasNextPage && (
            <div className="border-t border-line p-3 text-center">
              <Button onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
