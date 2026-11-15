import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Search, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { AdminUserRow, Page } from "../../shared/types.ts";
import { CreateUserDialog, UserActions } from "../components/UserActions.tsx";
import { Button, Card, Empty, ErrorNote, Input, PageHeader, Select, Spinner, Status, Table, Tag, Td, Th, Toggle } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { fmtDate } from "../lib/format.ts";

export function Users() {
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [guests, setGuests] = useState(false);
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const users = useInfiniteQuery({
    queryKey: ["users", q, guests, status],
    queryFn: ({ pageParam }) =>
      api<Page<AdminUserRow>>(
        `/api/admin/users?q=${encodeURIComponent(q)}${guests ? "&guests=1" : ""}${status ? `&status=${status}` : ""}${pageParam ? `&cursor=${pageParam}` : ""}`,
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = users.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <PageHeader
        title="Users"
        description="Open a user for their plan, usage and history; ⋯ gives a plan, resets usage, changes the password, bans or deletes."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <UserPlus className="size-4" aria-hidden /> Add user
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search by email, name or phone"
            className="pl-9"
            aria-label="Search users"
          />
        </div>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className="w-44">
          <option value="">Everyone</option>
          <option value="active">Active</option>
          <option value="banned">Banned</option>
          <option value="deactivated">Deactivated</option>
          <option value="admins">Admins</option>
        </Select>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <Toggle checked={guests} onChange={setGuests} label="Show guests instead" />
          Show guests (no account)
        </label>
      </div>
      {users.isPending ? (
        <Spinner />
      ) : users.error ? (
        <ErrorNote error={users.error} />
      ) : (
        <Card padded={false} className={users.isFetching && !users.isFetchingNextPage ? "opacity-70 transition-opacity" : undefined}>
          {rows.length === 0 ? (
            <Empty>{q ? `No users match “${q}”.` : status ? "No users with this status." : "No users yet."}</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>User</Th>
                  <Th>Phone</Th>
                  <Th>Plan</Th>
                  <Th>Status</Th>
                  <Th>Joined</Th>
                  <Th className="sticky right-0 bg-surface">
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id}>
                    <Td>
                      <Link to={`/users/${u.id}`} className="font-medium hover:underline">
                        {u.name}
                      </Link>
                      <div className="text-xs text-ink-2">{u.email}</div>
                    </Td>
                    <Td>
                      {u.phoneNumber ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="tabular">{u.phoneNumber}</span>
                          {u.phoneNumberVerified ? <Status tone="good">Verified</Status> : <Status tone="warning">Unverified</Status>}
                        </span>
                      ) : (
                        <span className="text-ink-2">–</span>
                      )}
                    </Td>
                    <Td>{u.isGuest ? <Tag>Guest</Tag> : u.plan.id === "free" ? <Tag>Free</Tag> : <Tag tone="accent">{u.plan.name}</Tag>}</Td>
                    <Td>
                      <div className="flex gap-1.5">
                        {u.banned ? (
                          <Status tone="critical">Banned</Status>
                        ) : u.deactivated ? (
                          <Status tone="neutral">Deactivated</Status>
                        ) : (
                          <Status tone="good">Active</Status>
                        )}
                        {u.role === "admin" && <Tag tone="accent">Admin</Tag>}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap text-ink-2">{fmtDate(u.createdAt)}</Td>
                    {/* Pinned to the right edge, so the menu is reachable when the table scrolls on a phone. */}
                    <Td className="sticky right-0 w-10 bg-surface text-right">
                      <UserActions user={u} showOpen />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {users.hasNextPage && (
            <div className="border-t border-line p-3 text-center">
              <Button onClick={() => users.fetchNextPage()} loading={users.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          )}
        </Card>
      )}
      {adding && <CreateUserDialog onClose={() => setAdding(false)} />}
    </div>
  );
}
