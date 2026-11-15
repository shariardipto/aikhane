import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Monitor, Smartphone, Tablet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { DEVICE_LIMIT, type DeviceKind, type UserDevice } from "@repo/shared";
import type { AdminUserDetail } from "../../shared/types.ts";
import { PaymentStatusBadge, RequestStatusBadge } from "../components/badges.tsx";
import { UserActions, type UserDialog } from "../components/UserActions.tsx";
import { Button, Card, Empty, ErrorNote, PageHeader, Spinner, Status, Table, Tag, Td, Th, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtBdt, fmtDate, fmtDateTime, fmtInt, fmtMs, fmtRelative, fmtUsage, fmtUsd, WINDOW_LABEL } from "../lib/format.ts";

/** "Chrome on Windows", or whatever part is known. */
function deviceName(d: UserDevice): string {
  if (d.browser && d.os) return `${d.browser} on ${d.os}`;
  return d.browser ?? d.os ?? "Unknown device";
}

/** "Dhaka, Bangladesh": approximate, from the network the device signed in from. */
function devicePlace(d: UserDevice): string {
  let country = d.country;
  try {
    if (d.country) country = new Intl.DisplayNames(["en"], { type: "region" }).of(d.country) ?? d.country;
  } catch {
    /* keep the code */
  }
  return [d.city, country].filter(Boolean).join(", ") || "Unknown";
}

function DeviceIcon({ kind }: { kind: DeviceKind }) {
  const Icon = kind === "phone" || kind === "app" ? Smartphone : kind === "tablet" ? Tablet : Monitor;
  return <Icon className="size-4 shrink-0 text-ink-2" aria-hidden />;
}

export function UserDetail() {
  const { id = "" } = useParams();
  const key = ["user", id];
  const q = useQuery({ queryKey: key, queryFn: () => api<AdminUserDetail>(`/api/admin/users/${id}`) });
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<UserDialog | null>(null);
  // Old passes and requests fold away; the current ones always show.
  const [allPasses, setAllPasses] = useState(false);
  const [allRequests, setAllRequests] = useState(false);
  const invalidate = [key, ["users"], ["overview"]];

  const unban = useAction(() => api(`/api/admin/users/${id}/unban`, { body: {} }), { success: "Ban lifted", invalidate });
  const activate = useAction(() => api(`/api/admin/users/${id}/activate`, { body: {} }), { success: "Account reactivated", invalidate });
  const setRole = useAction((role: "admin" | "user") => api(`/api/admin/users/${id}/role`, { body: { role } }), { success: "Role updated", invalidate });
  const cancel = useAction((subId: string) => api(`/api/admin/subscriptions/${subId}/cancel`, { body: {} }), { success: "Pass cancelled", invalidate });
  const signOutDevice = useAction((sessionId: string) => api(`/api/admin/users/${id}/devices/${sessionId}/sign-out`, { body: {} }), {
    success: "Signed out of that device",
    invalidate,
  });

  if (q.isPending) return <Spinner />;
  if (q.error) return <ErrorNote error={q.error} />;
  const d = q.data;
  const u = d.user;
  // Current passes (active or still to come) always show; cancelled and ended ones fold away (the latest shows if none is current).
  const current = d.subscriptions.filter((x) => x.status === "ACTIVE");
  const shownPasses = current.length ? current : d.subscriptions.slice(0, 1);
  const passes = allPasses ? d.subscriptions : shownPasses;
  const earlierPasses = d.subscriptions.length - shownPasses.length;
  const protectedAccount = u.role === "admin" || u.isGuest;

  return (
    <div>
      <Link to="/users" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> All users
      </Link>
      <PageHeader
        title={u.name}
        description={
          <>
            {u.email} · {u.phoneNumber ?? "no phone"} {u.phoneNumber && (u.phoneNumberVerified ? "(verified)" : "(unverified)")} · joined {fmtDate(u.createdAt)}
          </>
        }
        actions={
          <>
            {!u.isGuest && (
              <Button variant="primary" onClick={() => setDialog("grant")}>
                Give a plan
              </Button>
            )}
            {!protectedAccount && <Button onClick={() => setDialog("edit")}>Edit details</Button>}
            {!protectedAccount && <Button onClick={() => setDialog("password")}>Set password</Button>}
            <UserActions
              user={u}
              open={dialog}
              onOpenChange={setDialog}
              exclude={["grant", "edit", "password"]}
              onDeleted={() => navigate("/users", { replace: true })}
            />
          </>
        }
      />

      {u.banned && (
        <Banner
          status={<Status tone="critical">Banned</Status>}
          action={
            <Button size="sm" onClick={() => confirm(`Lift ${u.name}'s ban?`) && unban.mutate()} loading={unban.isPending}>
              Lift the ban
            </Button>
          }
        >
          {u.banReason ?? "No reason given."} · {u.banExpires ? `until ${fmtDateTime(u.banExpires)} (${fmtRelative(u.banExpires)})` : "until an admin lifts it"}
        </Banner>
      )}
      {u.deactivatedAt && (
        <Banner
          status={<Status tone="neutral">Deactivated</Status>}
          action={
            <Button size="sm" onClick={() => activate.mutate()} loading={activate.isPending}>
              Reactivate
            </Button>
          }
        >
          Since {fmtDateTime(u.deactivatedAt)}. They can't sign in until the account is reactivated.
        </Banner>
      )}

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card title="Plan">
          <div className="text-2xl font-semibold">{d.plan.name}</div>
          <div className="mt-1 text-sm text-ink-2">
            {d.plan.endsAt ? `Ends ${fmtDateTime(d.plan.endsAt)} (${fmtRelative(d.plan.endsAt)})` : "Free plan, no end date"}
          </div>
          <div className="mt-4 text-sm text-ink-2">{fmtInt(d.conversations)} conversations</div>
        </Card>

        <Card title="Usage right now" className="lg:col-span-2">
          {d.usage.length === 0 ? (
            <p className="text-sm text-ink-2">No usage yet.</p>
          ) : (
            <div className="flex flex-col gap-4">
              {d.usage.map((w) => (
                <Meter
                  key={w.kind}
                  label={`${WINDOW_LABEL[w.kind]} limit`}
                  used={w.used ?? 0}
                  limit={w.limit ?? 0}
                  format={fmtInt}
                  sub={w.resetsAt ? `Resets ${fmtDateTime(w.resetsAt)}` : "Starts with the next message"}
                />
              ))}
            </div>
          )}
          <div className="mt-5 flex items-center justify-between border-t border-line pt-4 text-sm">
            <span>
              <span className="font-medium">Admin access</span>
              <span className="block text-xs text-ink-2">Can sign in to this admin panel.</span>
            </span>
            <Toggle
              checked={u.role === "admin"}
              label="Admin access"
              onChange={(on) => confirm(on ? "Give this user full admin access?" : "Remove admin access?") && setRole.mutate(on ? "admin" : "user")}
            />
          </div>
        </Card>
      </div>

      <Card title="Account" className="mb-6">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Signs in with">
            {[d.account.hasPassword && "Email and password", ...d.account.providers.map((p) => (p === "google" ? "Google" : p))].filter(Boolean).join(", ") ||
              (u.isGuest ? "Nothing (guest)" : "No sign-in method")}
          </Fact>
          <Fact label="Email">{u.emailVerified ? <Status tone="good">Verified</Status> : <Status tone="warning">Not verified</Status>}</Fact>
          <Fact label="Phone">
            {u.phoneNumber ? (
              u.phoneNumberVerified ? (
                <Status tone="good">Verified</Status>
              ) : (
                <Status tone="warning">Not verified</Status>
              )
            ) : (
              <span className="text-ink-2">None</span>
            )}
          </Fact>
          <Fact label="Signed in on">
            {d.account.sessions === 0 ? "No devices" : `${d.account.sessions} device${d.account.sessions === 1 ? "" : "s"}`}
            {d.account.lastActiveAt && <span className="block text-xs text-ink-2">last active {fmtRelative(d.account.lastActiveAt)}</span>}
          </Fact>
        </dl>
      </Card>

      <Card
        title="Devices"
        padded={false}
        className="mb-6"
        actions={
          <span className="text-sm text-ink-2">
            {u.role === "admin" || u.isGuest ? "No device limit" : `${d.account.devices.length} of ${DEVICE_LIMIT} allowed`}
          </span>
        }
      >
        {d.account.devices.length === 0 ? (
          <Empty>Not signed in on any device.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Device</Th>
                <Th>Location</Th>
                <Th title="The address it signed in from">IP address</Th>
                <Th>Signed in</Th>
                <Th>Last active</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {d.account.devices.map((dev) => (
                <tr key={dev.id}>
                  <Td className="font-medium">
                    <span className="flex items-center gap-2">
                      <DeviceIcon kind={dev.kind} />
                      {deviceName(dev)}
                    </span>
                  </Td>
                  <Td className="text-ink-2">{devicePlace(dev)}</Td>
                  <Td className="font-mono text-xs text-ink-2">{dev.ipAddress ?? "—"}</Td>
                  <Td className="text-ink-2">{fmtDateTime(dev.signedInAt)}</Td>
                  <Td className="text-ink-2">{fmtRelative(dev.lastActiveAt)}</Td>
                  <Td className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        confirm(`Sign ${u.name} out of ${deviceName(dev)}? That device is told why the next time it opens AiKhane.`) &&
                        signOutDevice.mutate(dev.id)
                      }
                    >
                      Sign out
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card
        title="Passes"
        padded={false}
        className="mb-6"
        actions={
          earlierPasses > 0 && (
            <button onClick={() => setAllPasses(!allPasses)} className="text-sm text-accent hover:underline">
              {allPasses ? "Show current only" : `Show ${earlierPasses} earlier pass${earlierPasses === 1 ? "" : "es"}`}
            </button>
          )
        }
      >
        {d.subscriptions.length === 0 ? (
          <Empty>No passes yet.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Plan</Th>
                <Th>Starts</Th>
                <Th>Ends</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {passes.map((s) => (
                <tr key={s.id} className={s.status === "ACTIVE" ? undefined : "[&>td]:text-ink-2"}>
                  <Td className="font-medium">{s.planName}</Td>
                  <Td className="text-ink-2">{fmtDateTime(s.startsAt)}</Td>
                  <Td className="text-ink-2">{fmtDateTime(s.endsAt)}</Td>
                  <Td>
                    {s.status === "ACTIVE" ? (
                      <Status tone="good">Active</Status>
                    ) : s.status === "EXPIRED" ? (
                      <Status tone="neutral">Expired</Status>
                    ) : (
                      <Status tone="critical">Cancelled</Status>
                    )}
                  </Td>
                  <Td className="text-right">
                    {s.status === "ACTIVE" && (
                      <Button size="sm" variant="ghost" onClick={() => confirm(`Cancel this ${s.planName} pass now?`) && cancel.mutate(s.id)}>
                        Cancel
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card title="Payments" padded={false} className="mb-6">
        {d.payments.length === 0 ? (
          <Empty>No payments.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Plan</Th>
                <Th>Method</Th>
                <Th className="text-right">Amount</Th>
                <Th>Transaction ID</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {d.payments.map((p) => (
                <tr key={p.id}>
                  <Td className="text-ink-2">{fmtDateTime(p.createdAt)}</Td>
                  <Td>{p.planName ?? p.kind}</Td>
                  <Td>{p.method}</Td>
                  <Td className="tabular text-right">{fmtBdt(p.amountBdt)}</Td>
                  <Td className="font-mono text-xs">{p.transactionId}</Td>
                  <Td>
                    <PaymentStatusBadge status={p.status} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card
        title="Recent requests"
        padded={false}
        actions={
          <Link to={`/logs?userId=${u.id}`} className="text-sm text-accent hover:underline">
            All of this user's requests →
          </Link>
        }
      >
        {d.recentRequests.length === 0 ? (
          <Empty>No requests yet.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Time</Th>
                <Th>Model</Th>
                <Th>Status</Th>
                <Th className="text-right">Usage (tokens × effort)</Th>
                <Th className="text-right">Time taken</Th>
              </tr>
            </thead>
            <tbody>
              {(allRequests ? d.recentRequests : d.recentRequests.slice(0, 10)).map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap text-ink-2">{fmtDateTime(r.createdAt)}</Td>
                  <Td>{r.modelId}</Td>
                  <Td>
                    <RequestStatusBadge status={r.status} />
                  </Td>
                  <Td className="tabular text-right">{fmtUsage(r.weightedTokens, r.units)}</Td>
                  <Td className="tabular text-right">{fmtMs(r.latencyMs)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {d.recentRequests.length > 10 && (
          <button
            onClick={() => setAllRequests(!allRequests)}
            className="w-full border-t border-line px-4 py-2.5 text-sm font-medium text-accent hover:bg-surface-2"
          >
            {allRequests ? "Show fewer" : `Show all ${d.recentRequests.length}`}
          </button>
        )}
      </Card>
    </div>
  );
}

function Banner({ status, action, children }: { status: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-3 text-sm" role="status">
      <span className="flex flex-wrap items-center gap-2">
        {status}
        <span className="text-ink-2">{children}</span>
      </span>
      {action}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

/** Meter: the fill carries severity (accent → warning → critical); the track is a lighter step. */
function Meter({ label, used, limit, format, sub }: { label: string; used: number; limit: number; format: (n: number) => string; sub?: string }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const fill = pct >= 100 ? "var(--critical)" : pct >= 80 ? "var(--warning)" : "var(--accent)";
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular text-ink-2">
          {format(used)} / {format(limit)} {pct >= 100 && <Status tone="critical">Limit reached</Status>}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-accent-wash"
        role="meter"
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-label={label}
      >
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: fill }} />
      </div>
      {sub && <div className="mt-1 text-xs text-ink-2">{sub}</div>}
    </div>
  );
}
