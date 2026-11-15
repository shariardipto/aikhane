import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import type { AdminLog, AdminModel, Page, ProviderSummary } from "../../shared/types.ts";
import { RequestStatusBadge } from "../components/badges.tsx";
import { Button, Card, Empty, ErrorNote, PageHeader, Select, Spinner, Table, Tag, Td, Th } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { fmtDateTime, fmtInt, fmtMs, fmtUsage, fmtUsd } from "../lib/format.ts";

/** What kind of request it was, in a few words (shown under the model). */
function notesOf(r: AdminLog): string[] {
  const search = { primary: "your server", space: "Hugging Face backup", tavily: "Tavily", wikipedia: "Wikipedia" }[r.toolSource ?? ""];
  return [
    r.mode === "CODE" && "Code workspace",
    r.incognito && "Incognito",
    r.identityQuestion && "“Who are you?”",
    r.tool === "search" && `Web search: ${search ?? "none answered"}`,
    r.tool === "image" && "Create image",
    r.language && (r.language === "banglish" ? "Banglish" : "Bangla"),
    r.draftUpstreamModel && `two-step, drafted by ${r.draftUpstreamModel}`,
    r.banglaBroken && "broken text",
  ].filter((x): x is string => Boolean(x));
}

export function Logs() {
  const [params, setParams] = useSearchParams();
  const filters = {
    status: params.get("status") ?? "",
    modelId: params.get("modelId") ?? "",
    providerId: params.get("providerId") ?? "",
    userId: params.get("userId") ?? "",
  };
  const setFilter = (key: keyof typeof filters, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();

  const models = useQuery({ queryKey: ["models"], queryFn: () => api<{ items: AdminModel[] }>("/api/admin/models") });
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api<{ items: ProviderSummary[] }>("/api/admin/providers") });
  const logs = useInfiniteQuery({
    queryKey: ["logs", query],
    queryFn: ({ pageParam }) => api<Page<AdminLog>>(`/api/admin/logs?${query}${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = logs.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <PageHeader
        title="Request logs"
        description="Every message sent to a model: who sent it, which provider and key answered, how long it took and what it cost."
      />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Select aria-label="Status" value={filters.status} onChange={(e) => setFilter("status", e.target.value)} className="w-40">
          <option value="">All statuses</option>
          <option value="OK">OK</option>
          <option value="ERROR">Errors</option>
          <option value="ABORTED">Cancelled</option>
        </Select>
        <Select aria-label="Model" value={filters.modelId} onChange={(e) => setFilter("modelId", e.target.value)} className="w-44">
          <option value="">All models</option>
          {models.data?.items.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </Select>
        <Select aria-label="Provider" value={filters.providerId} onChange={(e) => setFilter("providerId", e.target.value)} className="w-44">
          <option value="">All providers</option>
          {providers.data?.items.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        {filters.userId && (
          <Button size="sm" variant="secondary" onClick={() => setFilter("userId", "")} title="Show everyone's requests">
            Only {rows[0]?.user.email ?? "one user"} ✕
          </Button>
        )}
        {(filters.status || filters.modelId || filters.providerId || filters.userId) && (
          <button onClick={() => setParams(new URLSearchParams(), { replace: true })} className="text-xs font-medium text-accent hover:underline">
            Clear filters
          </button>
        )}
      </div>

      {logs.isPending ? (
        <Spinner />
      ) : logs.error ? (
        <ErrorNote error={logs.error} />
      ) : (
        <Card padded={false} className={logs.isFetching && !logs.isFetchingNextPage ? "opacity-70 transition-opacity" : undefined}>
          {rows.length === 0 ? (
            <Empty>No requests match these filters.</Empty>
          ) : (
            <div className="[&_td]:px-2.5 [&_th]:px-2.5">
              <Table>
                <thead>
                  <tr>
                    <Th>Time</Th>
                    <Th>User</Th>
                    <Th>Model</Th>
                    <Th>Answered by</Th>
                    <Th>Status</Th>
                    <Th className="text-right" title="Tokens × the effort's multiplier (what counts toward the user's limits), and the tokens in → out">
                      Usage
                    </Th>
                    <Th className="text-right">Cost</Th>
                    <Th className="text-right" title="The whole reply, and how long until the first word">
                      Time
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <Td className="whitespace-nowrap text-ink-2">{fmtDateTime(r.createdAt)}</Td>
                      <Td className="max-w-48">
                        <Link to={`/users/${r.user.id}`} className="block truncate hover:underline" title={r.user.email}>
                          {r.user.email}
                        </Link>
                      </Td>
                      <Td className="max-w-48">
                        <div>{r.modelId}</div>
                        {notesOf(r).length > 0 && (
                          <div className="truncate text-xs text-ink-2" title={notesOf(r).join(" · ")}>
                            {notesOf(r).map((n, i) => (
                              <span key={n} className={n.endsWith("broken text") ? "text-critical-ink" : undefined}>
                                {i > 0 && " · "}
                                {n}
                              </span>
                            ))}
                          </div>
                        )}
                      </Td>
                      <Td className="max-w-52">
                        {r.providerId ? (
                          <div className="truncate" title={`${r.providerId} · ${r.keyLabel ?? "deleted key"}`}>
                            {r.providerId}
                            <span className="text-xs text-ink-2"> · {r.keyLabel ?? "deleted key"}</span>
                          </div>
                        ) : r.identityReply ? (
                          <span className="text-xs text-ink-2">AiKhane reply (no model)</span>
                        ) : (
                          <span className="text-ink-2">–</span>
                        )}
                        {r.readerUpstreamModel && (
                          <div className="truncate text-xs text-ink-2" title={r.readerUpstreamModel}>
                            Images read by {r.readerUpstreamModel}
                          </div>
                        )}
                      </Td>
                      <Td title={r.errorCode ?? undefined}>
                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                          <RequestStatusBadge status={r.status} />
                          {r.attempts > 1 && <span className="text-xs text-ink-2">{r.attempts} tries</span>}
                        </div>
                        {r.errorCode && <div className="mt-0.5 max-w-40 truncate text-xs text-ink-2">{r.errorCode}</div>}
                      </Td>
                      <Td className="tabular text-right whitespace-nowrap" title={r.multiplier ? `${r.effort ?? ""} × ${r.multiplier}` : undefined}>
                        <div>{fmtUsage(r.weightedTokens, r.units)}</div>
                        <div className="text-xs text-ink-2">
                          {fmtInt(r.inputTokens)} → {fmtInt(r.outputTokens)}
                        </div>
                      </Td>
                      <Td className="tabular text-right">{r.costMicros ? fmtUsd(r.costMicros) : "–"}</Td>
                      <Td className="tabular text-right whitespace-nowrap">
                        <div>{fmtMs(r.latencyMs)}</div>
                        {r.ttftMs !== null && <div className="text-xs text-ink-2">first word {fmtMs(r.ttftMs)}</div>}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
          {logs.hasNextPage && (
            <div className="border-t border-line p-3 text-center">
              <Button onClick={() => logs.fetchNextPage()} loading={logs.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
