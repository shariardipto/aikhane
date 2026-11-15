import { useQuery } from "@tanstack/react-query";
import { Copy, ImageUp, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { defaultMfsInstructions, METHOD_LABEL, publicMethods, type PaymentSettings, type PublicPaymentMethod } from "@repo/shared";
import type { AdminPlan } from "../../shared/types.ts";
import { useToast } from "../components/toast.tsx";
import { Button, Card, cx, ErrorNote, Field, Input, PageHeader, Select, Spinner, Tag, Textarea, Toggle } from "../components/ui.tsx";
import { api, useAction } from "../lib/api.ts";
import { fmtBdt } from "../lib/format.ts";

interface SettingsResponse {
  settings: PaymentSettings;
  hasSslcommerzPassword: boolean;
}

const MAX_QR_BYTES = 300_000;

export function PaymentSetup() {
  const q = useQuery({ queryKey: ["settings", "payments"], queryFn: () => api<SettingsResponse>("/api/admin/settings/payments") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans") });

  if (q.isPending) return <Spinner />;
  if (q.error) return <ErrorNote error={q.error} />;
  return <Editor initial={q.data} plans={plans.data?.items ?? []} />;
}

function Editor({ initial, plans }: { initial: SettingsResponse; plans: AdminPlan[] }) {
  const toast = useToast();
  const [s, setS] = useState<PaymentSettings>(initial.settings);
  const [password, setPassword] = useState<string | undefined>(undefined); // undefined = keep the saved one
  const [sslOpen, setSslOpen] = useState(Boolean(initial.settings.sslcommerz.storeId || initial.hasSslcommerzPassword));
  useEffect(() => setS(initial.settings), [initial]);
  const dirty = JSON.stringify(s) !== JSON.stringify(initial.settings) || password !== undefined;

  const set = <K extends keyof PaymentSettings>(key: K, patch: Partial<PaymentSettings[K]>) => setS((cur) => ({ ...cur, [key]: { ...cur[key], ...patch } }));

  const save = useAction(() => api("/api/admin/settings/payments", { method: "PUT", body: { settings: s, sslcommerzStorePassword: password } }), {
    success: "Payment setup saved. Users see the changes right away.",
    invalidate: [["settings", "payments"]],
    onSuccess: () => setPassword(undefined),
  });

  const onQr = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast.show("Use a PNG, JPG or WebP image.", "critical");
    if (file.size > MAX_QR_BYTES) return toast.show("The image is larger than 300 KB. Crop it to just the QR code.", "critical");
    const reader = new FileReader();
    reader.onload = () => set("banglaQr", { qrImage: String(reader.result) });
    reader.readAsDataURL(file);
  };

  const enabledNames = publicMethods(s).map((m) => m.name);

  return (
    <div className="pb-24">
      <PageHeader
        title="Payment setup"
        description={
          <>
            How users can pay you. Users only see the methods you turn on. Plan prices are on the{" "}
            <Link to="/plans" className="text-accent hover:underline">
              Plans
            </Link>{" "}
            page; submitted payments appear under{" "}
            <Link to="/payments" className="text-accent hover:underline">
              Payments
            </Link>
            .
          </>
        }
        actions={
          <span className="text-sm text-ink-2">
            Live for users: {enabledNames.length ? enabledNames.join(", ") : <span className="text-critical-ink">nothing yet</span>}
          </span>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Mobile wallets">
            <div className="flex flex-col gap-6">
              {(["bkash", "nagad", "rocket"] as const).map((id) => (
                <MethodBlock key={id} title={METHOD_LABEL[id]} enabled={s[id].enabled} onToggle={(enabled) => set(id, { enabled })}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label="Account type"
                      hint={
                        s[id].accountType === "PERSONAL"
                          ? "Users choose “Send Money”. Personal accounts have monthly limits."
                          : "Users choose “Make Payment”. Needs a merchant account."
                      }
                    >
                      <Select
                        value={s[id].accountType}
                        onChange={(e) => {
                          const accountType = e.target.value as "PERSONAL" | "MERCHANT";
                          // Keep the steps in sync if they're still the default text.
                          const wasDefault = s[id].instructions === defaultMfsInstructions(id, s[id].accountType);
                          set(id, { accountType, ...(wasDefault ? { instructions: defaultMfsInstructions(id, accountType) } : {}) });
                        }}
                      >
                        <option value="PERSONAL">Personal</option>
                        <option value="MERCHANT">Merchant</option>
                      </Select>
                    </Field>
                    <Field label={`${METHOD_LABEL[id]} number`}>
                      <Input
                        value={s[id].number}
                        onChange={(e) => set(id, { number: e.target.value.replace(/[^\d]/g, "").slice(0, 11) })}
                        placeholder="01XXXXXXXXX"
                        inputMode="numeric"
                        className="font-mono"
                      />
                    </Field>
                  </div>
                  <Field
                    label="Steps shown to users"
                    hint={
                      <button
                        type="button"
                        className="text-accent hover:underline"
                        onClick={() => set(id, { instructions: defaultMfsInstructions(id, s[id].accountType) })}
                      >
                        Use the default steps
                      </button>
                    }
                  >
                    <Textarea rows={4} value={s[id].instructions} onChange={(e) => set(id, { instructions: e.target.value })} />
                  </Field>
                </MethodBlock>
              ))}
            </div>
          </Card>

          <Card title="Bank transfer">
            <MethodBlock title="Bank transfer" enabled={s.bank.enabled} onToggle={(enabled) => set("bank", { enabled })} bare>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Bank name">
                  <Input value={s.bank.bankName} onChange={(e) => set("bank", { bankName: e.target.value })} placeholder="e.g. Dutch-Bangla Bank" />
                </Field>
                <Field label="Account name">
                  <Input value={s.bank.accountName} onChange={(e) => set("bank", { accountName: e.target.value })} />
                </Field>
                <Field label="Account number">
                  <Input value={s.bank.accountNumber} onChange={(e) => set("bank", { accountNumber: e.target.value })} className="font-mono" />
                </Field>
                <Field label="Branch">
                  <Input value={s.bank.branch} onChange={(e) => set("bank", { branch: e.target.value })} />
                </Field>
                <Field label="Routing number" hint="Optional, helps with BEFTN/NPSB transfers.">
                  <Input value={s.bank.routingNumber} onChange={(e) => set("bank", { routingNumber: e.target.value })} className="font-mono" />
                </Field>
              </div>
              <Field label="Steps shown to users">
                <Textarea rows={3} value={s.bank.instructions} onChange={(e) => set("bank", { instructions: e.target.value })} />
              </Field>
            </MethodBlock>
          </Card>

          <Card title="Bangla QR">
            <MethodBlock title="Bangla QR" enabled={s.banglaQr.enabled} onToggle={(enabled) => set("banglaQr", { enabled })} bare>
              <div className="flex flex-col gap-4 sm:flex-row">
                <div className="flex shrink-0 flex-col items-center gap-2">
                  <div className="flex size-36 items-center justify-center overflow-hidden rounded-lg border border-line bg-white">
                    {s.banglaQr.qrImage ? (
                      <img src={s.banglaQr.qrImage} alt="Your payment QR code" className="size-full object-contain" />
                    ) : (
                      <span className="px-3 text-center text-xs text-[#52514e]">No QR uploaded</span>
                    )}
                  </div>
                  <div className="flex gap-1">
                    <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-surface-2">
                      <ImageUp className="size-3.5" aria-hidden /> {s.banglaQr.qrImage ? "Replace" : "Upload"}
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={onQr} />
                    </label>
                    {s.banglaQr.qrImage && (
                      <Button size="sm" variant="ghost" aria-label="Remove QR image" onClick={() => set("banglaQr", { qrImage: "", enabled: false })}>
                        <Trash2 className="size-3.5 text-critical-ink" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex flex-1 flex-col gap-3">
                  <Field label="Merchant name" hint="The name the QR code shows when scanned.">
                    <Input value={s.banglaQr.merchantName} onChange={(e) => set("banglaQr", { merchantName: e.target.value })} />
                  </Field>
                  <Field label="Steps shown to users">
                    <Textarea rows={3} value={s.banglaQr.instructions} onChange={(e) => set("banglaQr", { instructions: e.target.value })} />
                  </Field>
                </div>
              </div>
            </MethodBlock>
          </Card>

          <Card
            title={
              <span className="flex items-center gap-2">
                SSLCommerz <Tag>Automatic checkout · coming later</Tag>
              </span>
            }
          >
            <p className={cx("text-sm text-ink-2", sslOpen && "mb-4")}>
              Cards, bKash, Nagad and internet banking, approved automatically. It needs a trade license and an SSLCommerz merchant account. You can save your
              store details now; checkout will be switched on when it's built.{" "}
              {!sslOpen && (
                <button type="button" className="text-accent hover:underline" onClick={() => setSslOpen(true)}>
                  Add store details
                </button>
              )}
            </p>
            {sslOpen && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Store ID">
                  <Input
                    value={s.sslcommerz.storeId}
                    onChange={(e) => set("sslcommerz", { storeId: e.target.value })}
                    className="font-mono"
                    autoComplete="off"
                  />
                </Field>
                <Field
                  label="Store password"
                  hint={
                    initial.hasSslcommerzPassword && password === undefined ? (
                      <span>
                        Saved (hidden).{" "}
                        <button type="button" className="text-critical-ink hover:underline" onClick={() => setPassword("")}>
                          Remove it
                        </button>
                      </span>
                    ) : password === "" && initial.hasSslcommerzPassword ? (
                      "Will be removed when you save."
                    ) : (
                      "Encrypted when saved. It's never shown again."
                    )
                  }
                >
                  <Input
                    type="password"
                    value={password ?? ""}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={initial.hasSslcommerzPassword ? "•••••••• (leave empty to keep)" : ""}
                    autoComplete="new-password"
                  />
                </Field>
                <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
                  <span>
                    <span className="font-medium">Sandbox (test) mode</span>
                    <span className="block text-xs text-ink-2">Use SSLCommerz's test store until you go live.</span>
                  </span>
                  <Toggle checked={s.sslcommerz.sandbox} onChange={(sandbox) => set("sslcommerz", { sandbox })} label="Sandbox mode" />
                </label>
              </div>
            )}
          </Card>

          <Card title="General">
            <div className="flex flex-col gap-4">
              <Field label="Notice shown above the payment options" hint="e.g. when you check payments, and how long approval takes.">
                <Textarea rows={2} value={s.general.notice} onChange={(e) => set("general", { notice: e.target.value })} />
              </Field>
              <Field label="Support contact" hint="WhatsApp number, phone or email for payment problems.">
                <Input
                  value={s.general.supportContact}
                  onChange={(e) => set("general", { supportContact: e.target.value })}
                  placeholder="WhatsApp 01XXXXXXXXX"
                />
              </Field>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="font-medium">Ask for the sender number</span>
                  <span className="block text-xs text-ink-2">For bKash/Nagad/Rocket: makes it much easier to find the payment in your app.</span>
                </span>
                <Toggle
                  checked={s.general.requireSenderNumber}
                  onChange={(requireSenderNumber) => set("general", { requireSenderNumber })}
                  label="Ask for the sender number"
                />
              </label>
            </div>
          </Card>
        </div>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          <UserPreview settings={s} plans={plans} />
        </aside>
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur md:left-[232px]">
          <div className="mx-auto flex max-w-6xl items-center justify-end gap-3">
            <span className="mr-auto text-sm text-ink-2">You have unsaved changes.</span>
            <Button
              onClick={() => {
                setS(initial.settings);
                setPassword(undefined);
              }}
            >
              Discard
            </Button>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
              Save payment setup
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function MethodBlock({
  title,
  enabled,
  onToggle,
  children,
  bare,
}: {
  title: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  children: ReactNode;
  bare?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const open = enabled || editing;
  return (
    <div className={cx("flex flex-col gap-3", !bare && "rounded-lg border border-line p-4")}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">{bare ? "Show this option to users" : title}</span>
        <span className="flex items-center gap-2 text-xs text-ink-2">
          {enabled ? "On" : "Off"}
          <Toggle checked={enabled} onChange={onToggle} label={`${title} on`} />
        </span>
      </div>
      {open ? (
        <div className={cx("flex flex-col gap-3", !enabled && "opacity-70")}>{children}</div>
      ) : (
        <p className="-mt-1 text-xs text-ink-2">
          Users don't see this.{" "}
          <button type="button" className="text-accent hover:underline" onClick={() => setEditing(true)}>
            Edit details
          </button>
        </p>
      )}
      {editing && !enabled && (
        <button type="button" className="self-start text-xs text-accent hover:underline" onClick={() => setEditing(false)}>
          Hide details
        </button>
      )}
    </div>
  );
}

/** A mock of the payment screen in the chat app, built from the unsaved settings. */
function UserPreview({ settings, plans }: { settings: PaymentSettings; plans: AdminPlan[] }) {
  const methods = useMemo(() => publicMethods(settings), [settings]);
  const paid = plans.filter((p) => p.isPublic && p.priceBdt > 0);
  const [planId, setPlanId] = useState("");
  const [methodId, setMethodId] = useState("");
  const plan = paid.find((p) => p.id === planId) ?? paid[0];
  const method: PublicPaymentMethod | undefined = methods.find((m) => m.id === methodId) ?? methods[0];
  const toast = useToast();
  const copy = (value: string) => navigator.clipboard?.writeText(value).then(() => toast.show("Copied"));

  return (
    <section className="rounded-xl border border-line bg-surface">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">What users see</h2>
        <p className="text-xs text-ink-2">A preview of the payment screen in the app, with your unsaved changes.</p>
      </header>
      <div className="flex flex-col gap-4 p-4">
        {settings.general.notice && <p className="rounded-lg bg-surface-2 p-3 text-sm text-ink-2">{settings.general.notice}</p>}
        <Field label="Plan">
          <Select value={plan?.id ?? ""} onChange={(e) => setPlanId(e.target.value)}>
            {paid.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {fmtBdt(p.priceBdt)} / {p.durationDays} days
              </option>
            ))}
          </Select>
        </Field>

        {methods.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line p-4 text-center text-sm text-ink-2">
            No payment methods are on yet, so users can't pay. Turn one on and save.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Payment method">
              {methods.map((m) => (
                <button
                  key={m.id}
                  role="radio"
                  aria-checked={method?.id === m.id}
                  onClick={() => setMethodId(m.id)}
                  className={cx(
                    "rounded-lg border px-3 py-1.5 text-sm",
                    method?.id === m.id ? "border-accent bg-accent-wash font-medium" : "border-line text-ink-2 hover:bg-surface-2",
                  )}
                >
                  {m.name}
                </button>
              ))}
            </div>

            {method && (
              <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
                <div className="text-sm">
                  Pay <span className="font-semibold">{plan ? fmtBdt(plan.priceBdt) : "–"}</span> by {method.name}
                </div>
                {method.number && (
                  <div className="flex items-center justify-between rounded-md bg-surface-2 px-3 py-2">
                    <div>
                      <div className="font-mono text-lg font-semibold tracking-wide">{method.number}</div>
                      <div className="text-xs text-ink-2">{method.accountType === "MERCHANT" ? "Merchant · Make Payment" : "Personal · Send Money"}</div>
                    </div>
                    <Button size="sm" variant="ghost" aria-label="Copy number" onClick={() => copy(method.number!)}>
                      <Copy className="size-3.5" />
                    </Button>
                  </div>
                )}
                {method.bank && (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md bg-surface-2 px-3 py-2 text-sm">
                    {(
                      [
                        ["Bank", method.bank.bankName],
                        ["Account name", method.bank.accountName],
                        ["Account no.", method.bank.accountNumber],
                        ["Branch", method.bank.branch],
                        ["Routing", method.bank.routingNumber],
                      ] as const
                    )
                      .filter(([, v]) => v)
                      .map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-ink-2">{k}</dt>
                          <dd className="font-medium break-all">{v}</dd>
                        </div>
                      ))}
                  </dl>
                )}
                {method.qr && (
                  <div className="flex flex-col items-center gap-1">
                    <img src={method.qr.image} alt="Payment QR code" className="size-40 rounded-md bg-white object-contain p-1" />
                    {method.qr.merchantName && <span className="text-xs text-ink-2">{method.qr.merchantName}</span>}
                  </div>
                )}
                <ol className="flex flex-col gap-1 text-sm text-ink-2">
                  {method.instructions
                    .split("\n")
                    .filter((l) => l.trim())
                    .map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                </ol>
                <Input disabled placeholder="Transaction ID (TrxID)" className="font-mono" />
                {settings.general.requireSenderNumber && method.number && <Input disabled placeholder="Number you paid from" />}
                <Button variant="primary" disabled>
                  Submit for review
                </Button>
              </div>
            )}
          </>
        )}
        {settings.general.supportContact && <p className="text-xs text-ink-2">Problem with a payment? Contact {settings.general.supportContact}</p>}
      </div>
    </section>
  );
}
