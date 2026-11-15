/**
 * Everything an admin can do to a user account: one action menu (list rows and the user page) and
 * the dialogs behind it. Admin accounts are protected: only a plan, a usage reset or the role can be
 * changed until their admin access is turned off.
 */
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Gift, KeyRound, LogOut, MoreHorizontal, Pencil, Power, RotateCcw, ShieldBan, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { PAYMENT_METHODS, type AdminPasswordResult, type AdminPlan, type AdminUserRow, type PaymentMethod } from "../../shared/types.ts";
import { api, useAction } from "../lib/api.ts";
import { fmtBdt } from "../lib/format.ts";
import { Button, cx, Field, Input, Modal, Select, Spinner, Textarea, Toggle } from "./ui.tsx";

export type UserDialog = "grant" | "edit" | "password" | "ban" | "delete";
type Target = Pick<AdminUserRow, "id" | "name" | "email" | "role" | "banned" | "deactivated" | "isGuest" | "phoneNumber" | "phoneNumberVerified"> & {
  emailVerified?: boolean;
};

/** Query keys to refresh after any change to this user. */
const keysFor = (id: string) => [["users"], ["user", id], ["overview"]];

// ── The menu ──

interface MenuItem {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  danger?: boolean;
}

/** A "⋯" button with a menu. Placed with fixed positioning, so table overflow never clips it. */
export function ActionMenu({ items, label, note }: { items: MenuItem[]; label: string; note?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      const m = menu.current?.getBoundingClientRect();
      if (!b || !m) return;
      const below = b.bottom + 4 + m.height <= window.innerHeight - 8;
      setPos({
        top: below ? b.bottom + 4 : Math.max(8, b.top - 4 - m.height),
        left: Math.max(8, Math.min(b.right - m.width, window.innerWidth - m.width - 8)),
      });
    };
    place();
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if (e.type === "mousedown" && (menu.current?.contains(e.target as Node) || button.current?.contains(e.target as Node))) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setPos(null);
          setOpen((o) => !o);
        }}
        className="inline-flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
            className="z-50 min-w-52 rounded-lg border border-line bg-surface py-1 shadow-xl"
          >
            {items.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                type="button"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cx(
                  "flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-surface-2",
                  item.danger ? "text-critical-ink" : "text-ink",
                )}
              >
                <span className="text-muted [&>svg]:size-4">{item.icon}</span>
                {item.label}
              </button>
            ))}
            {note && <p className="mt-1 border-t border-line px-3 pt-2 pb-1 text-xs text-ink-2">{note}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * The actions for one user, as a menu plus the dialog it opens. `include` limits the menu (the user
 * page shows some as buttons); `onDeleted` runs after the account is deleted.
 */
export function UserActions({
  user,
  open: openFromOutside,
  onOpenChange,
  onDeleted,
  exclude = [],
  showOpen,
}: {
  user: Target;
  /** A dialog opened by a button outside the menu. */
  open?: UserDialog | null;
  onOpenChange?: (d: UserDialog | null) => void;
  onDeleted?: () => void;
  exclude?: Array<UserDialog | "reset" | "signOut" | "deactivate">;
  /** Adds "Open" (list rows). */
  showOpen?: boolean;
}) {
  const navigate = useNavigate();
  const [own, setOwn] = useState<UserDialog | null>(null);
  const dialog = openFromOutside !== undefined ? openFromOutside : own;
  const setDialog = onOpenChange ?? setOwn;
  const invalidate = keysFor(user.id);
  const admin = user.role === "admin";

  const resetUsage = useAction(() => api(`/api/admin/users/${user.id}/reset-usage`, { body: {} }), { success: "Usage reset to zero", invalidate });
  const signOut = useAction(() => api<{ sessions: number }>(`/api/admin/users/${user.id}/sign-out`, { body: {} }), {
    success: (r) => (r.sessions ? `Signed out of ${r.sessions} device${r.sessions === 1 ? "" : "s"}` : "No devices were signed in"),
    invalidate,
  });
  const deactivate = useAction(() => api(`/api/admin/users/${user.id}/deactivate`, { body: {} }), {
    success: "Account deactivated and signed out",
    invalidate,
  });
  const activate = useAction(() => api(`/api/admin/users/${user.id}/activate`, { body: {} }), { success: "Account reactivated", invalidate });
  const unban = useAction(() => api(`/api/admin/users/${user.id}/unban`, { body: {} }), { success: "Ban lifted", invalidate });

  const items: MenuItem[] = [];
  const skip = (k: (typeof exclude)[number]) => exclude.includes(k);
  if (showOpen) items.push({ label: "Open", icon: <UserRound />, onSelect: () => navigate(`/users/${user.id}`) });
  if (!user.isGuest && !skip("grant")) items.push({ label: "Give a plan", icon: <Gift />, onSelect: () => setDialog("grant") });
  if (!skip("reset"))
    items.push({
      label: "Reset usage",
      icon: <RotateCcw />,
      onSelect: () => confirm(`Reset ${user.name}'s 12-hour, weekly and daily usage to zero?`) && resetUsage.mutate(),
    });
  if (!admin && !user.isGuest) {
    if (!skip("edit")) items.push({ label: "Edit details", icon: <Pencil />, onSelect: () => setDialog("edit") });
    if (!skip("password")) items.push({ label: "Set a new password", icon: <KeyRound />, onSelect: () => setDialog("password") });
    if (!skip("signOut"))
      items.push({
        label: "Sign out everywhere",
        icon: <LogOut />,
        onSelect: () => confirm(`Sign ${user.name} out of every device and app?`) && signOut.mutate(),
      });
  }
  if (!admin && !skip("deactivate")) {
    items.push(
      user.deactivated
        ? { label: "Reactivate account", icon: <Power />, onSelect: () => activate.mutate() }
        : {
            label: "Deactivate account",
            icon: <Power />,
            onSelect: () =>
              confirm(`Deactivate ${user.name}?\n\nThey're signed out and can't sign in until you reactivate the account. Nothing is deleted.`) &&
              deactivate.mutate(),
          },
    );
  }
  if (!admin && !skip("ban")) {
    items.push(
      user.banned
        ? { label: "Lift the ban", icon: <ShieldCheck />, onSelect: () => confirm(`Lift ${user.name}'s ban?`) && unban.mutate() }
        : { label: "Ban for a policy violation", icon: <ShieldBan />, onSelect: () => setDialog("ban"), danger: true },
    );
  }
  if (!admin && !skip("delete")) items.push({ label: "Delete account", icon: <Trash2 />, onSelect: () => setDialog("delete"), danger: true });

  const close = () => setDialog(null);
  return (
    <>
      {items.length > 0 && (
        <ActionMenu
          items={items}
          label={`Actions for ${user.name}`}
          note={admin ? "Admin account: turn off its admin access to edit, ban, deactivate or delete it." : undefined}
        />
      )}
      {dialog === "grant" && <GrantPlanDialog userId={user.id} onClose={close} />}
      {dialog === "edit" && <EditUserDialog user={user} onClose={close} />}
      {dialog === "password" && <PasswordDialog user={user} onClose={close} />}
      {dialog === "ban" && <BanDialog user={user} onClose={close} />}
      {dialog === "delete" && (
        <DeleteUserDialog
          user={user}
          onClose={close}
          onDeleted={() => {
            close();
            onDeleted?.();
          }}
        />
      )}
    </>
  );
}

// ── Dialogs ──

function GrantPlanDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const plans = useGrantablePlans();
  const [planId, setPlanId] = useState("");
  const [days, setDays] = useState("30");
  const [withPayment, setWithPayment] = useState(true);
  const [method, setMethod] = useState<PaymentMethod>("BKASH");
  const [amount, setAmount] = useState("");
  const [trx, setTrx] = useState("");
  const [sender, setSender] = useState("");
  const selected = plans.data?.find((p) => p.id === (planId || plans.data?.[0]?.id));
  // Free: no pass and no payment; the current pass just ends.
  const isFree = selected?.id === "free";
  const recordPayment = withPayment && !isFree;

  const grant = useAction(
    () =>
      api(`/api/admin/users/${userId}/grant`, {
        body: {
          planId: selected?.id,
          days: Number(days) || 30,
          payment: recordPayment ? { method, amountBdt: Number(amount || selected?.priceBdt || 0), transactionId: trx, senderNumber: sender || null } : null,
        },
      }),
    { success: isFree ? "Moved to Free" : "Plan given", invalidate: keysFor(userId), onSuccess: onClose },
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Give a plan"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!selected || (recordPayment && trx.trim().length < 3)} loading={grant.isPending} onClick={() => grant.mutate()}>
            {isFree ? "Move to Free" : `Give ${selected?.name ?? "plan"}`}
          </Button>
        </>
      }
    >
      {plans.isPending ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Plan">
              <Select value={selected?.id ?? ""} onChange={(e) => setPlanId(e.target.value)}>
                {plans.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === "free" ? `${p.name} (ends the current pass)` : `${p.name} (${fmtBdt(p.priceBdt)})`}
                  </option>
                ))}
              </Select>
            </Field>
            {!isFree && (
              <Field label="Days">
                <Input type="number" min={1} max={366} value={days} onChange={(e) => setDays(e.target.value)} />
              </Field>
            )}
          </div>
          <p className="text-sm text-ink-2">
            {isFree
              ? "Their current pass ends now and they're on Free from their next message. Nothing is refunded here (record refunds on the Payments page)."
              : "This replaces their current plan from now on: any pass they have ends, and this one starts with the new plan's limits."}
          </p>
          {!isFree && <SwitchRow label="Record a payment" hint="Turn off for free gifts or testing." checked={withPayment} onChange={setWithPayment} />}
          {recordPayment && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Method">
                <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Amount (৳)">
                <Input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={String(selected?.priceBdt ?? "")} />
              </Field>
              <Field label="Transaction ID">
                <Input value={trx} onChange={(e) => setTrx(e.target.value)} placeholder="e.g. BKX7Q2M9P1" className="font-mono" />
              </Field>
              <Field label="Sender number">
                <Input value={sender} onChange={(e) => setSender(e.target.value)} placeholder="01XXXXXXXXX" />
              </Field>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function EditUserDialog({ user, onClose }: { user: Target; onClose: () => void }) {
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [emailVerified, setEmailVerified] = useState(Boolean(user.emailVerified));
  const [phone, setPhone] = useState(user.phoneNumber ? user.phoneNumber.replace(/^\+88/, "") : "");
  const [phoneVerified, setPhoneVerified] = useState(user.phoneNumberVerified);
  const save = useAction(
    () =>
      api(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: { name, email, emailVerified, phoneNumber: phone.trim() || null, phoneVerified: phone.trim() ? phoneVerified : false },
      }),
    { success: "Details saved", invalidate: keysFor(user.id), onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${user.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim() || !email.trim()} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" hint="They sign in with this email.">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <SwitchRow label="Email verified" checked={emailVerified} onChange={setEmailVerified} />
        <Field label="Phone number" hint="Bangladeshi mobile, like 01712345678. Leave empty to remove it.">
          <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01712345678" />
        </Field>
        <SwitchRow
          label="Phone verified"
          hint="Verified numbers can chat. Turn on when you've confirmed the number yourself."
          checked={phoneVerified && Boolean(phone.trim())}
          disabled={!phone.trim()}
          onChange={setPhoneVerified}
        />
      </div>
    </Modal>
  );
}

function PasswordDialog({ user, onClose }: { user: Target; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [signOut, setSignOut] = useState(true);
  const [made, setMade] = useState<string | null>(null);
  const save = useAction(() => api<AdminPasswordResult>(`/api/admin/users/${user.id}/password`, { body: { password: password || null, signOut } }), {
    success: "Password changed",
    invalidate: keysFor(user.id),
    onSuccess: (r) => (r.password ? setMade(r.password) : onClose()),
  });
  if (made) return <PasswordShown title="New password" who={user} password={made} onClose={onClose} />;
  return (
    <Modal
      open
      onClose={onClose}
      title={`New password for ${user.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={password.length > 0 && password.length < 8} loading={save.isPending} onClick={() => save.mutate()}>
            {password ? "Set password" : "Make one up"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="New password" hint="At least 8 characters. Leave empty and one is made up for you to pass on.">
          <Input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="font-mono" />
        </Field>
        <SwitchRow label="Sign out of all devices" hint="Anyone using the old password is signed out." checked={signOut} onChange={setSignOut} />
      </div>
    </Modal>
  );
}

const BAN_REASONS = ["Spam or abuse", "Harmful or illegal content", "Harassment", "Payment fraud", "Several free accounts", "Other"];
const BAN_LENGTHS: Array<{ label: string; days: number | null }> = [
  { label: "1 day", days: 1 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "Until I lift it", days: null },
];

function BanDialog({ user, onClose }: { user: Target; onClose: () => void }) {
  const [reason, setReason] = useState(BAN_REASONS[0]!);
  const [details, setDetails] = useState("");
  const [length, setLength] = useState(BAN_LENGTHS.length - 1);
  const ban = useAction(
    () =>
      api(`/api/admin/users/${user.id}/ban`, {
        body: { reason: details.trim() ? `${reason}: ${details.trim()}` : reason, days: BAN_LENGTHS[length]!.days },
      }),
    { success: "User banned and signed out", invalidate: keysFor(user.id), onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Ban ${user.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={ban.isPending} onClick={() => ban.mutate()}>
            Ban
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-2">
          They're signed out everywhere and told their account is suspended for breaking the usage policy. Their chats and payments are kept.
        </p>
        <Field label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            {BAN_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <Field label="Details" hint="Only admins see this.">
          <Textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What happened (optional)" />
        </Field>
        <Field label="How long">
          <Select value={length} onChange={(e) => setLength(Number(e.target.value))}>
            {BAN_LENGTHS.map((l, i) => (
              <option key={l.label} value={i}>
                {l.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

function DeleteUserDialog({ user, onClose, onDeleted }: { user: Target; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState("");
  const matches = user.isGuest || typed.trim().toLowerCase() === user.email.toLowerCase();
  const del = useAction(() => api(`/api/admin/users/${user.id}`, { method: "DELETE", body: { confirmEmail: typed } }), {
    success: "Account deleted",
    invalidate: [["users"], ["overview"]],
    onSuccess: onDeleted,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${user.name}?`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={!matches} loading={del.isPending} onClick={() => del.mutate()}>
            Delete for good
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <div>
          <p className="font-medium">Deleted now, and can't be undone:</p>
          <p className="text-ink-2">the account and its sign-in, chats, attached files and usage.</p>
        </div>
        <div>
          <p className="font-medium">Kept for your records, by id only:</p>
          <p className="text-ink-2">passes, payments and request logs, so reports and revenue don't change.</p>
        </div>
        {!user.isGuest && (
          <Field label={`Type ${user.email} to confirm`}>
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </Field>
        )}
        {!user.isGuest && <p className="text-xs text-ink-2">To only stop them signing in, deactivate the account instead.</p>}
      </div>
    </Modal>
  );
}

/** "Add user": a new account with email and password, optionally a verified phone and a plan. */
export function CreateUserDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const plans = usePaidPlans();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneVerified, setPhoneVerified] = useState(true);
  const [planId, setPlanId] = useState("free");
  const [days, setDays] = useState("30");
  const [made, setMade] = useState<{ id: string; password: string } | null>(null);

  const create = useAction(
    () =>
      api<AdminPasswordResult>("/api/admin/users", {
        body: {
          name,
          email,
          password: password || null,
          phoneNumber: phone.trim() || null,
          phoneVerified,
          plan: planId === "free" ? null : { planId, days: Number(days) || 30 },
        },
      }),
    {
      success: "User added",
      invalidate: [["users"], ["overview"]],
      onSuccess: (r) => (r.password ? setMade({ id: r.id, password: r.password }) : (onClose(), navigate(`/users/${r.id}`))),
    },
  );
  if (made) {
    return (
      <PasswordShown
        title="User added"
        who={{ name, email }}
        password={made.password}
        onClose={() => {
          onClose();
          navigate(`/users/${made.id}`);
        }}
      />
    );
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a user"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || !email.includes("@") || (password.length > 0 && password.length < 8)}
            loading={create.isPending}
            onClick={() => create.mutate()}
          >
            Add user
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        <Field label="Password" hint="At least 8 characters. Leave empty and one is made up for you to pass on.">
          <Input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="font-mono" />
        </Field>
        <Field label="Phone number (optional)" hint="Bangladeshi mobile, like 01712345678.">
          <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01712345678" />
        </Field>
        {phone.trim() && <SwitchRow label="Phone verified" hint="Lets them chat without a code." checked={phoneVerified} onChange={setPhoneVerified} />}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Plan">
            <Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
              <option value="free">Free</option>
              {plans.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({fmtBdt(p.priceBdt)})
                </option>
              ))}
            </Select>
          </Field>
          {planId !== "free" && (
            <Field label="Days">
              <Input type="number" min={1} max={366} value={days} onChange={(e) => setDays(e.target.value)} />
            </Field>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** A password the server made up, shown once with a copy button. */
function PasswordShown({ title, who, password, onClose }: { title: string; who: { name: string; email: string }; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          {who.name} signs in with <span className="font-medium">{who.email}</span> and this password:
        </p>
        <div className="flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2">
          <code className="flex-1 font-mono text-base tracking-wide select-all">{password}</code>
          <Button
            size="sm"
            onClick={async () => {
              await navigator.clipboard?.writeText(password);
              setCopied(true);
            }}
          >
            {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="text-xs text-ink-2">It's shown only now. Pass it on privately.</p>
      </div>
    </Modal>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-xs text-ink-2">{hint}</span>}
      </span>
      <Toggle checked={checked} label={label} onChange={onChange} disabled={disabled} />
    </div>
  );
}

/** Plans an admin can give (not Free or Guest). */
function usePaidPlans() {
  return useQuery({
    queryKey: ["plans"],
    queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans"),
    select: (d) => d.items.filter((p) => p.id !== "free" && p.id !== "guest"),
  });
}

/** The plans a user can be given: the paid ones, then Free (which ends their pass). */
function useGrantablePlans() {
  return useQuery({
    queryKey: ["plans"],
    queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans"),
    select: (d) => [...d.items.filter((p) => p.id !== "free" && p.id !== "guest"), ...d.items.filter((p) => p.id === "free")],
  });
}
