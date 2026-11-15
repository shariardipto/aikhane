import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { AdminPayment, Page, PaymentStatus } from "../../shared/types.ts";
import { PaymentStatusBadge } from "../components/badges.tsx";
import { Button, Card, cx, Empty, ErrorNote, PageHeader, Spinner, Table, Td, Th } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtBdt, fmtDateTime, fmtInt } from "../lib/format.ts";

const TABS: Array<{ status: PaymentStatus; label: string }> = [
  { status: "PENDING", label: "Waiting for review" },
  { status: "APPROVED", label: "Approved" },
  { status: "REJECTED", label: "Rejected" },
  { status: "REFUNDED", label: "Refunded" },
];

export function Payments() {
  const [status, setStatus] = useState<PaymentStatus>("PENDING");
  const q = useQuery({
    queryKey: ["payments", status],
    queryFn: () => api<Page<AdminPayment> & { counts: Record<PaymentStatus, number> }>(`/api/admin/payments?status=${status}`),
    placeholderData: keepPreviousData,
  });
  const invalidate = [["payments"], ["analytics"], ["users"], ["user"]];
  const approve = useAction((id: string) => api<{ ok: boolean; startsAt: string | null }>(`/api/admin/payments/${id}/approve`, { body: {} }), {
    // A downgrade (or the same plan again) bought during a pass starts when that pass ends.
    success: (r) =>
      r.startsAt ? `Approved. The new pass starts ${fmtDateTime(r.startsAt)}, when their current pass ends.` : "Approved. The user's pass has started.",
    invalidate,
  });
  const reject = useAction((v: { id: string; note: string | null }) => api(`/api/admin/payments/${v.id}/reject`, { body: { note: v.note } }), {
    success: "Payment rejected",
    invalidate,
  });
  const refund = useAction(
    (v: { id: string; amountBdt: number; note: string | null; endPass: boolean }) =>
      api(`/api/admin/payments/${v.id}/refund`, { body: { amountBdt: v.amountBdt, note: v.note, endPass: v.endPass } }),
    { success: "Refund recorded", invalidate },
  );
  /** Records a refund you've already sent back by bKash/Nagad/bank. */
  const askRefund = (p: AdminPayment) => {
    const raw = prompt(
      `Refund how much of ${fmtBdt(p.amountBdt)}? Send the money back in your bKash/Nagad/bank app first; this only records it.`,
      String(p.amountBdt),
    );
    if (raw === null) return;
    const amountBdt = Math.round(Number(raw));
    if (!(amountBdt > 0) || amountBdt > p.amountBdt) return alert(`Enter an amount between 1 and ${p.amountBdt}.`);
    const endPass = confirm("End the pass this payment bought now? (Cancel keeps the pass running.)");
    const note = prompt("Note (optional, e.g. the refund transaction ID)") || null;
    refund.mutate({ id: p.id, amountBdt, note, endPass });
  };

  return (
    <div>
      <PageHeader
        title="Payments"
        description="Users send a transaction ID after paying. Find it in your bKash, Nagad or bank app, then approve: their pass starts right away."
        actions={
          <Link
            to="/payments/setup"
            className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surface-2"
          >
            Payment setup →
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-1" role="tablist">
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
      ) : (
        <Card padded={false} className={q.isPlaceholderData ? "opacity-70 transition-opacity" : undefined}>
          {q.data.items.length === 0 ? (
            <Empty>{status === "PENDING" ? "Nothing waiting for review." : "No payments here yet."}</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Submitted</Th>
                  <Th>User</Th>
                  <Th>Plan</Th>
                  <Th>Method</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Transaction ID</Th>
                  <Th>Sender</Th>
                  <Th>{status === "PENDING" ? "" : "Reviewed"}</Th>
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((p) => (
                  <tr key={p.id}>
                    <Td className="whitespace-nowrap text-ink-2">{fmtDateTime(p.createdAt)}</Td>
                    <Td>
                      <Link to={`/users/${p.user.id}`} className="font-medium hover:underline">
                        {p.user.name}
                      </Link>
                      <div className="text-xs text-ink-2">{p.user.email}</div>
                    </Td>
                    <Td>{p.planName ?? p.kind}</Td>
                    <Td>{p.method}</Td>
                    <Td className="tabular text-right font-medium">{fmtBdt(p.amountBdt)}</Td>
                    <Td className="font-mono text-xs">{p.transactionId}</Td>
                    <Td className="tabular text-ink-2">{p.senderNumber ?? "–"}</Td>
                    <Td>
                      {p.status === "PENDING" ? (
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="primary" loading={approve.isPending && approve.variables === p.id} onClick={() => approve.mutate(p.id)}>
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              const note = prompt("Why is this payment rejected? (the user may see this)");
                              if (note !== null) reject.mutate({ id: p.id, note: note || null });
                            }}
                          >
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          <PaymentStatusBadge status={p.status} />
                          <span className="text-xs text-ink-2">
                            {p.reviewedBy ?? "–"} · {fmtDateTime(p.reviewedAt)}
                          </span>
                          {p.note && <span className="text-xs text-ink-2">{p.note}</span>}
                          {p.status === "REFUNDED" && p.refundBdt !== null && (
                            <span className="text-xs text-ink-2">
                              {fmtBdt(p.refundBdt)} paid back · {fmtDateTime(p.refundedAt)}
                            </span>
                          )}
                          {p.status === "APPROVED" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="mt-1 self-start"
                              onClick={() => askRefund(p)}
                              loading={refund.isPending && refund.variables?.id === p.id}
                            >
                              Record refund
                            </Button>
                          )}
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}
