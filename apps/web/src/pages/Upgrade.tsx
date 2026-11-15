import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { PublicPaymentMethod, PublicPlan } from "@repo/shared";
import { Icon } from "../components/pixel.tsx";
import { Button, Callout, cx, Field, Headline, Input, Label, Price, Row, Stepper, useToast } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { fmtBdt, fmtDate } from "../lib/format.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useBillingOptions, useHasSession, useMe, useMyPayments } from "../lib/queries.ts";
import { PageFrame } from "./PageFrame.tsx";

type Step = { name: "plan" } | { name: "pay"; plan: PublicPlan } | { name: "done"; plan: PublicPlan; method: PublicPaymentMethod; trx: string };

export function Upgrade({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { hasSession } = useHasSession();
  const me = useMe();
  const options = useBillingOptions();
  const isGuest = !hasSession || Boolean(me.data?.user.isGuest);
  const payments = useMyPayments(hasSession && !isGuest);
  const [step, setStep] = useState<Step>({ name: "plan" });
  const current = step.name === "plan" ? 0 : step.name === "pay" ? 1 : 2;
  // A cheaper plan (or the same one again) bought during a pass starts when that pass ends.
  const currentPrice = options.data?.plans.find((p) => p.id === me.data?.plan.id)?.priceBdt ?? 0;
  const startsLater = (p: PublicPlan) => (!isGuest && currentPrice > 0 && p.priceBdt <= currentPrice ? (me.data?.plan.endsAt ?? null) : null);
  // /upgrade?plan=plus (from Settings → Usage → Downgrade) goes straight to paying for that plan.
  const [params, setParams] = useSearchParams();
  const wanted = params.get("plan");
  useEffect(() => {
    if (!wanted || !options.data || !me.data || me.data.user.isGuest) return;
    const p = options.data.plans.find((x) => x.id === wanted);
    if (p && p.id !== me.data.plan.id) setStep({ name: "pay", plan: p });
    setParams({}, { replace: true });
  }, [wanted, options.data, me.data, setParams]);

  return (
    <PageFrame title={t("upgrade")} onOpenMenu={onOpenMenu}>
      <div className="flex flex-col gap-10">
        <div className="flex flex-col gap-4">
          <Headline soft={t("upgradeSoft")} italic={t("upgradeItalic")} />
          <p className="max-w-xl text-ink-2">{t("upgradeBody")}</p>
        </div>
        <Stepper steps={[t("stepPlan"), t("stepPay"), t("stepDone")]} current={current} />

        {options.data?.notice && step.name !== "done" && <p className="border-l-2 border-red pl-3 text-sm text-ink-2">{options.data.notice}</p>}

        {step.name === "plan" && (
          <div className="grid gap-px border border-line bg-line md:grid-cols-3">
            {options.data?.plans.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                isCurrent={me.data?.plan.id === p.id}
                downgrade={Boolean(startsLater(p)) && p.priceBdt < currentPrice}
                onChoose={() => (isGuest ? navigate("/signup") : setStep({ name: "pay", plan: p }))}
              />
            ))}
          </div>
        )}
        {step.name === "plan" && isGuest && (
          <Callout
            title={t("needAccount")}
            icon="user"
            action={
              <Button arrow onClick={() => navigate("/signup")}>
                {t("signUpFree")}
              </Button>
            }
          />
        )}

        {step.name === "pay" && options.data && (
          <PayStep
            plan={step.plan}
            startsOn={startsLater(step.plan)}
            currentName={me.data?.plan.name ?? ""}
            methods={options.data.methods}
            requireSender={options.data.requireSenderNumber}
            onBack={() => setStep({ name: "plan" })}
            onDone={(method, trx) => setStep({ name: "done", plan: step.plan, method, trx })}
          />
        )}

        {step.name === "done" && <DoneStep plan={step.plan} method={step.method} trx={step.trx} startsOn={startsLater(step.plan)} />}

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {options.data?.supportContact && <p className="caps text-muted">{t("support", { contact: options.data.supportContact })}</p>}
          <Link to="/refund" className="caps text-ink-2 underline underline-offset-4 hover:text-red">
            {t("refundPolicy")} →
          </Link>
        </div>

        {payments.data && payments.data.length > 0 && (
          <section className="flex flex-col gap-3">
            <Label as="h2" className="text-ink">
              {t("yourPayments")}
            </Label>
            <div className="border-t border-line">
              {payments.data.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
                  <div className="flex flex-col">
                    <span className="font-serif text-xl leading-tight">
                      {p.planName} · {fmtBdt(p.amountBdt)}
                    </span>
                    <span className="caps text-muted">
                      {p.method} · {p.transactionId}
                    </span>
                  </div>
                  <PaymentStatus status={p.status} note={p.note} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </PageFrame>
  );
}

function PaymentStatus({ status, note }: { status: "PENDING" | "APPROVED" | "REJECTED" | "REFUNDED"; note: string | null }) {
  const { t } = useI18n();
  const label =
    status === "PENDING" ? t("statusPending") : status === "APPROVED" ? t("statusApproved") : status === "REFUNDED" ? t("statusRefunded") : t("statusRejected");
  return (
    <span className="flex flex-col items-end gap-1">
      <span
        className={cx(
          "caps border px-2 py-1",
          status === "APPROVED" ? "border-ink bg-ink text-page" : status === "REJECTED" ? "border-red text-red" : "border-line-strong text-ink",
        )}
      >
        {label}
      </span>
      {note && <span className="text-xs text-ink-2">{note}</span>}
    </span>
  );
}

/** The plan's models (Fast, Smart, Expert…), the Code effort (Code workspace) and attachments. */
function PlanModels({ plan }: { plan: PublicPlan }) {
  const { t } = useI18n();
  const main = plan.models.filter((m) => m.menu === "MAIN").map((m) => m.name);
  const yes = (on: boolean) => <span className={cx("text-sm", on ? "text-ink" : "text-muted")}>{on ? t("included") : "–"}</span>;
  return (
    <>
      {main.length > 0 && <Row k={t("models")} v={<span className="text-sm">{main.join(", ")}</span>} />}
      <Row k={t("codeEffort")} v={yes(plan.coding)} />
      <Row k={t("planFiles")} v={yes(plan.attachments)} />
    </>
  );
}

function PlanCard({ plan, isCurrent, downgrade, onChoose }: { plan: PublicPlan; isCurrent: boolean; downgrade: boolean; onChoose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-5 bg-page p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="font-serif text-4xl leading-none">{plan.name}</span>
        {isCurrent && <span className="caps border border-red px-1.5 py-0.5 text-red">{t("currentPlan")}</span>}
      </div>
      <div className="flex items-baseline gap-2">
        <Price amount={plan.priceBdt} className="text-[48px] leading-none" />
        <span className="caps text-muted">/ {t("perDays", { n: plan.durationDays })}</span>
      </div>
      <div>
        {plan.usageVsFree !== null && <Row k={t("planUsage")} v={<span className="text-sm">{t("usageVsFree", { n: plan.usageVsFree })}</span>} />}
        <Row k={t("resets")} v={<span className="text-sm">{t("usageResets")}</span>} />
        <PlanModels plan={plan} />
      </div>
      <Button arrow onClick={onChoose} disabled={isCurrent} className="mt-auto">
        {downgrade ? t("downgradeTo", { plan: plan.name }) : t("choosePlan", { plan: plan.name })}
      </Button>
    </div>
  );
}

function PayStep({
  plan,
  startsOn,
  currentName,
  methods,
  requireSender,
  onBack,
  onDone,
}: {
  plan: PublicPlan;
  /** When it starts, if it waits for the current pass to end (a downgrade or renewal). */
  startsOn: string | null;
  currentName: string;
  methods: PublicPaymentMethod[];
  requireSender: boolean;
  onBack: () => void;
  onDone: (method: PublicPaymentMethod, trx: string) => void;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const [methodId, setMethodId] = useState(methods[0]?.id);
  const [trx, setTrx] = useState("");
  const [sender, setSender] = useState("");
  const method = methods.find((m) => m.id === methodId);
  const needSender = Boolean(requireSender && method?.number);

  const submit = useMutation({
    mutationFn: () =>
      api("/api/billing/payments", {
        body: { planId: plan.id, method: method!.method, transactionId: trx.trim(), senderNumber: needSender ? sender : undefined },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-payments"] });
      onDone(method!, trx.trim().toUpperCase());
    },
    onError: (e) => toast.show(e instanceof ApiError ? e.message : t("genericError"), "red"),
  });

  if (methods.length === 0)
    return (
      <Callout
        title={t("noMethods")}
        icon="wallet"
        tone="plain"
        action={
          <Button variant="outline" onClick={onBack}>
            {t("back")}
          </Button>
        }
      />
    );

  const copy = (v: string) => navigator.clipboard?.writeText(v).then(() => toast.show(t("copied")));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit.mutate();
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
      {startsOn && (
        <p className="border-l-2 border-red pl-3 text-sm text-ink-2 lg:col-span-2">
          {t("startsLaterNote", { plan: plan.name, current: currentName, date: fmtDate(startsOn, lang) })}
        </p>
      )}
      <div className="flex flex-col gap-5">
        <Label className="text-ink">{t("payWith")}</Label>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("payWith")}>
          {methods.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={m.id === methodId}
              onClick={() => setMethodId(m.id)}
              className={cx("caps h-10 border px-3", m.id === methodId ? "border-ink bg-ink text-page" : "border-line-strong text-ink hover:bg-sunken")}
            >
              {m.name}
            </button>
          ))}
        </div>

        {method && (
          <div className="flex flex-col gap-4 border border-line-strong p-5">
            <p className="font-serif text-2xl leading-tight">{t("sendExactly", { amount: fmtBdt(plan.priceBdt) })}</p>
            {method.number && (
              <div className="flex items-center justify-between gap-3 bg-[#151515] px-4 py-4 text-[#ebeae5]">
                <div>
                  <div className="font-pixel text-[32px] leading-none tracking-[2px] sm:text-[48px]">{method.number}</div>
                  <div className="caps mt-1 text-white/55">{method.accountType === "MERCHANT" ? "Merchant · Make Payment" : "Personal · Send Money"}</div>
                </div>
                <button onClick={() => copy(method.number!)} className="caps inline-flex items-center gap-1.5 text-white/70 hover:text-white">
                  <Icon name="copy" size={2} /> {t("copy")}
                </button>
              </div>
            )}
            {method.bank && (
              <div>
                {(
                  [
                    ["Bank", method.bank.bankName],
                    ["Account", method.bank.accountName],
                    ["A/C no.", method.bank.accountNumber],
                    ["Branch", method.bank.branch],
                    ["Routing", method.bank.routingNumber],
                  ] as const
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <Row key={k} k={k} v={<span className="font-medium break-all">{v}</span>} />
                  ))}
              </div>
            )}
            {method.qr && (
              <div className="flex flex-col items-center gap-2">
                <img src={method.qr.image} alt="Bangla QR code" className="size-52 border border-line bg-white object-contain p-2" />
                {method.qr.merchantName && <span className="caps text-ink-2">{method.qr.merchantName}</span>}
              </div>
            )}
            <ol className="flex flex-col gap-1.5 text-sm text-ink-2">
              {method.instructions
                .split("\n")
                .filter((l) => l.trim())
                .map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
            </ol>
          </div>
        )}
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-5 self-start border border-line bg-surface p-5">
        <div>
          <Row k={t("plan")} v={<span className="font-serif text-xl">{plan.name}</span>} />
          <Row k="Total" v={<Price amount={plan.priceBdt} className="text-[32px] leading-none" />} />
        </div>
        <Field label={t("trxLabel")}>
          <Input
            value={trx}
            onChange={(e) => setTrx(e.target.value.toUpperCase())}
            required
            minLength={6}
            maxLength={40}
            className="font-pixel text-[16px] tracking-[2px]"
            placeholder="ABC123XYZ9"
            autoComplete="off"
          />
        </Field>
        {needSender && (
          <Field label={t("senderLabel")}>
            <Input
              value={sender}
              onChange={(e) => setSender(e.target.value.replace(/\D/g, "").slice(0, 11))}
              required
              inputMode="numeric"
              placeholder="01XXXXXXXXX"
              className="font-pixel text-[16px] tracking-[2px]"
            />
          </Field>
        )}
        <Button type="submit" arrow loading={submit.isPending} disabled={trx.trim().length < 6 || (needSender && sender.length !== 11)}>
          {t("submitPayment")}
        </Button>
        <Button type="button" variant="link" onClick={onBack} className="self-start">
          ← {t("back")}
        </Button>
      </form>
    </div>
  );
}

function DoneStep({ plan, method, trx, startsOn }: { plan: PublicPlan; method: PublicPaymentMethod; trx: string; startsOn: string | null }) {
  const { t, lang } = useI18n();
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Headline soft={t("doneSoft")} italic={t("doneItalic")} size="md" />
        <p className="text-ink-2">{startsOn ? t("doneQueuedBody", { plan: plan.name, date: fmtDate(startsOn, lang) }) : t("doneBody")}</p>
      </div>
      {/* Dark "confirmed" card, after Kismet's FRIDAY · 19:30 · SOMERVILLE block. */}
      <div className="bg-[#151515] p-6 text-[#ebeae5]">
        <span className="caps text-white/55">{t("statusPending")}</span>
        <div className="mt-4">
          <Row dark k={t("plan")} v={<span className="font-pixel text-[32px] leading-none uppercase">{plan.name}</span>} />
          <Row dark k="Total" v={<Price amount={plan.priceBdt} className="text-[32px] leading-none" />} />
          <Row dark k={t("payWith")} v={<span className="font-pixel text-[16px] uppercase">{method.name}</span>} />
          <Row dark k="TrxID" v={<span className="font-pixel text-[16px] break-all">{trx}</span>} />
          <Row dark k="Date" v={<span className="font-pixel text-[16px] uppercase">{fmtDate(new Date().toISOString(), lang)}</span>} />
        </div>
      </div>
    </div>
  );
}
