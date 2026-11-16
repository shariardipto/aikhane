import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { Link, Navigate, NavLink, useNavigate, useParams, useSearchParams } from "react-router";
import { DEVICE_LIMIT, type Effort, type MeResponse, type UsageDetails, type UserDevice } from "@repo/shared";
import { Icon, PixelMeter } from "../components/pixel.tsx";
import { Button, cx, Dialog, Field, Headline, Input, Label, PasswordInput, Price, Row, useToast } from "../components/ui.tsx";
import { UsageMeter, fmtTokens } from "../components/UsageMeter.tsx";
import { api } from "../lib/api.ts";
import { authClient } from "../lib/auth.ts";
import { DEVICE_ICON, deviceLabel, placeLabel } from "../lib/devices.ts";
import { fmtAgo, fmtDate, fmtDateTime, fmtUntil } from "../lib/format.ts";
import { useI18n, type Lang } from "../lib/i18n.tsx";
import { useBillingOptions, useHasSession, useIsTopPlan, useMe, useModels, useSavePreferences, useSetLanguage, useUsageDetails } from "../lib/queries.ts";
import { useTheme, type Theme } from "../lib/theme.ts";
import { PageFrame } from "./PageFrame.tsx";

type Tab = "general" | "account" | "usage";
const TABS: Tab[] = ["general", "account", "usage"];

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<[T, string, boolean?]>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="inline-flex max-w-full flex-wrap self-start border border-line-strong" role="radiogroup" aria-label={label}>
      {options.map(([v, text, disabled]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          disabled={disabled}
          onClick={() => onChange(v)}
          className={cx("caps h-9 px-3 disabled:cursor-not-allowed disabled:opacity-40", value === v ? "bg-ink text-page" : "text-ink hover:bg-sunken")}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-line-strong pt-4">
      <Label as="h2" className="text-ink">
        {title}
      </Label>
      {children}
    </section>
  );
}

export function Settings({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { t } = useI18n();
  const { tab = "general" } = useParams();
  const { hasSession } = useHasSession();
  const me = useMe();
  const isGuest = !hasSession || Boolean(me.data?.user.isGuest);
  // Set while the account is being deleted: once it's gone, the visitor goes to the chat, not to Settings.
  const deletingAccount = useRef(false);
  if (!TABS.includes(tab as Tab)) return <Navigate to="/settings" replace />;
  // Guests have no account to manage.
  if (tab === "account" && isGuest && !me.isPending) return <Navigate to={deletingAccount.current ? "/" : "/settings"} replace />;
  const label: Record<Tab, string> = { general: t("general"), account: t("account"), usage: t("usage") };

  return (
    <PageFrame title={t("settings")} onOpenMenu={onOpenMenu}>
      <div className="flex max-w-2xl flex-col gap-8">
        <Headline soft={t("settingsSoft")} italic={t("settingsItalic")} />
        <nav className="flex border-b border-line-strong" aria-label={t("settings")}>
          {TABS.filter((x) => x !== "account" || !isGuest).map((x) => (
            <NavLink
              key={x}
              to={x === "general" ? "/settings" : `/settings/${x}`}
              end
              className={({ isActive }) =>
                cx("caps -mb-px border-b-2 px-3 py-2.5", isActive ? "border-red text-ink" : "border-transparent text-ink-2 hover:text-ink")
              }
            >
              {label[x]}
            </NavLink>
          ))}
        </nav>
        {tab === "general" && <GeneralTab me={me.data} isGuest={isGuest} />}
        {tab === "account" && me.data && <AccountTab me={me.data} deletingAccount={deletingAccount} />}
        {tab === "usage" && <UsageTab enabled={hasSession} isGuest={isGuest} />}
      </div>
    </PageFrame>
  );
}

// ── General: language, theme, default model, legal ──

function GeneralTab({ me, isGuest }: { me: MeResponse | undefined; isGuest: boolean }) {
  const { t, lang } = useI18n();
  const setLanguage = useSetLanguage();
  const [theme, setTheme] = useTheme();
  const models = useModels();
  const savePrefs = useSavePreferences();
  const toast = useToast();
  const navigate = useNavigate();
  const efforts = (models.data?.models ?? []).filter((m) => m.menu === "MAIN");
  const current = me?.preferences.defaultEffort ?? "";

  return (
    <div className="flex flex-col gap-10">
      {isGuest && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-red pl-3">
          <p className="text-sm text-ink-2">{t("guestSettingsNote")}</p>
          <Button variant="outline" onClick={() => navigate("/signup")}>
            {t("signUpFree")} →
          </Button>
        </div>
      )}

      <Section title={t("language")}>
        <Segmented<Lang>
          label={t("language")}
          value={lang}
          onChange={setLanguage}
          options={[
            ["en", "English"],
            ["bn", "বাংলা"],
          ]}
        />
      </Section>

      <Section title={t("theme")}>
        <Segmented<Theme>
          label={t("theme")}
          value={theme}
          onChange={setTheme}
          options={[
            ["system", t("system")],
            ["light", t("light")],
            ["dark", t("dark")],
          ]}
        />
      </Section>

      {!isGuest && efforts.length > 0 && (
        <Section title={t("defaultModel")}>
          <Segmented<"" | Effort>
            label={t("defaultModel")}
            value={current}
            onChange={(v) => savePrefs({ defaultEffort: v || null }).catch((e: Error) => toast.show(e.message, "red"))}
            options={[["", t("lastUsed")], ...efforts.map((m): ["" | Effort, string, boolean] => [m.id as Effort, m.name, m.locked])]}
          />
          <p className="text-xs text-muted">{t("defaultModelHint")}</p>
        </Section>
      )}

      <Section title={t("legal")}>
        <ul className="flex flex-col">
          {(
            [
              ["/", t("aboutAiKhane")],
              ["/terms", t("terms")],
              ["/privacy", t("privacy")],
              ["/refund", t("refundPolicy")],
            ] as const
          ).map(([to, label]) => (
            <li key={to}>
              <Link to={to} className="flex items-center justify-between border-b border-line py-3 text-sm text-ink-2 hover:text-red">
                {label} <span aria-hidden>→</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

// ── Account: name, email, phone, password, sessions, chats ──

function AccountTab({ me, deletingAccount }: { me: MeResponse; deletingAccount: RefObject<boolean> }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const u = me.user;
  const [name, setName] = useState(u.name);
  useEffect(() => setName(u.name), [u.name]);
  const [savingName, setSavingName] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "" });
  const [savingPw, setSavingPw] = useState(false);
  const [busy, setBusy] = useState<"everywhere" | "chats" | null>(null);
  // How this account signs in: a password ("credential") and/or Google. Google-only accounts have no password to
  // change, and confirm deleting with a recent Google sign-in instead.
  const methods = useQuery({
    queryKey: ["sign-in-methods"],
    queryFn: async () => {
      const res = await authClient.listAccounts();
      if (res.error) throw new Error(res.error.message ?? t("genericError"));
      return res.data.map((a) => a.providerId);
    },
  });
  const hasPassword = methods.data ? methods.data.includes("credential") : true;
  // ?delete=1: back from signing in with Google again, to finish deleting the account.
  const [params, setParams] = useSearchParams();
  const [deleting, setDeleting] = useState(params.get("delete") === "1");
  useEffect(() => {
    if (params.get("delete")) setParams({}, { replace: true });
  }, [params, setParams]);

  const leave = () => {
    qc.clear();
    navigate("/", { replace: true });
  };
  const saveName = async (e: FormEvent) => {
    e.preventDefault();
    const v = name.trim();
    if (!v || v === u.name) return;
    setSavingName(true);
    const res = await authClient.updateUser({ name: v });
    setSavingName(false);
    if (res.error) return toast.show(res.error.message ?? t("genericError"), "red");
    await qc.invalidateQueries({ queryKey: ["me"] });
    toast.show(t("saved"));
  };
  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw.current || pw.next.length < 8) return;
    setSavingPw(true);
    const res = await authClient.changePassword({ currentPassword: pw.current, newPassword: pw.next, revokeOtherSessions: true });
    setSavingPw(false);
    if (res.error) return toast.show(res.error.message ?? t("genericError"), "red");
    setPw({ current: "", next: "" });
    toast.show(t("passwordChanged"));
  };
  const signOutEverywhere = async () => {
    if (!confirm(t("signOutEverywhereConfirm"))) return;
    setBusy("everywhere");
    await authClient.revokeSessions();
    await authClient.signOut().catch(() => {});
    leave();
  };
  const deleteAllChats = async () => {
    if (!confirm(t("deleteAllChatsConfirm"))) return;
    setBusy("chats");
    try {
      await api("/api/conversations", { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.removeQueries({ queryKey: ["conversation"] });
      toast.show(t("chatsDeleted"));
    } catch (e) {
      toast.show((e as Error).message, "red");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-10">
      <Section title={t("account")}>
        <form onSubmit={saveName} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label={t("name")}>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
            </Field>
          </div>
          <Button type="submit" variant="outline" className="h-12" loading={savingName} disabled={!name.trim() || name.trim() === u.name}>
            {t("save")}
          </Button>
        </form>
        <div>
          <Row k={t("email")} v={<span className="break-all">{u.email}</span>} />
          <Row
            k={t("phone")}
            v={
              u.phoneNumberVerified ? (
                <span className="font-pixel text-[16px]">{u.phoneNumber}</span>
              ) : (
                <button onClick={() => navigate("/verify-phone")} className="caps text-red underline underline-offset-4">
                  {t("notVerified")} · {t("verifyNow")} →
                </button>
              )
            }
          />
        </div>
      </Section>

      <Section title={t("security")}>
        {!hasPassword && <p className="text-sm text-ink-2">{t("googleNoPassword")}</p>}
        <form onSubmit={changePassword} className={cx("flex flex-col gap-3", !hasPassword && "hidden")}>
          <Field label={t("currentPassword")}>
            <PasswordInput
              value={pw.current}
              onChange={(e) => setPw((p) => ({ ...p, current: e.target.value }))}
              autoComplete="current-password"
              showLabel={t("showPassword")}
              hideLabel={t("hidePassword")}
            />
          </Field>
          <Field label={t("newPassword")} hint={t("passwordHint")}>
            <PasswordInput
              value={pw.next}
              onChange={(e) => setPw((p) => ({ ...p, next: e.target.value }))}
              autoComplete="new-password"
              minLength={8}
              showLabel={t("showPassword")}
              hideLabel={t("hidePassword")}
            />
          </Field>
          <Button type="submit" variant="outline" className="self-start" loading={savingPw} disabled={!pw.current || pw.next.length < 8}>
            {t("changePassword")}
          </Button>
        </form>
      </Section>

      <Section title={t("devices")}>
        <DeviceList />
        <Button variant="outline" className="self-start" loading={busy === "everywhere"} onClick={signOutEverywhere}>
          {t("signOutEverywhere")}
        </Button>
      </Section>

      <Section title={t("yourData")}>
        <Button
          variant="outline"
          icon="trash"
          className="self-start hover:border-red hover:bg-red hover:text-white"
          loading={busy === "chats"}
          onClick={deleteAllChats}
        >
          {t("deleteAllChats")}
        </Button>
      </Section>

      <Button
        variant="outline"
        onClick={async () => {
          await authClient.signOut();
          leave();
        }}
        className="self-start"
      >
        {t("signOut")}
      </Button>

      {/* Last, apart from everything else: deleting the account. */}
      <Section title={t("deleteAccount")}>
        <p className="text-sm text-ink-2">{t("deleteAccountBody")}</p>
        <Button variant="outline" icon="trash" className="self-start hover:border-red hover:bg-red hover:text-white" onClick={() => setDeleting(true)}>
          {t("deleteAccount")}
        </Button>
      </Section>
      {deleting && <DeleteAccountDialog me={me} hasPassword={hasPassword} deletingAccount={deletingAccount} onClose={() => setDeleting(false)} />}
    </div>
  );
}

/**
 * The account's signed-in devices (up to DEVICE_LIMIT): what each is, roughly where it signed in, when, and when it
 * was last active. Any other device can be signed out from here; it's told why the next time it opens AiKhane.
 */
function DeviceList() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => api<{ devices: UserDevice[] }>("/api/devices").then((r) => r.devices) });
  const signOut = useMutation({
    mutationFn: (d: UserDevice) => api(`/api/devices/${d.id}`, { method: "DELETE" }),
    onSuccess: (_, d) => {
      toast.show(t("deviceSignedOut", { device: deviceLabel(d, t) }));
      void qc.invalidateQueries({ queryKey: ["devices"] });
    },
    onError: (e) => toast.show((e as Error).message, "red"),
  });

  return (
    <>
      <p className="text-sm text-ink-2">{t("devicesNote", { n: DEVICE_LIMIT.toLocaleString(lang === "bn" ? "bn-BD" : "en") })}</p>
      <ul className="border-t border-line">
        {(devices.data ?? []).map((d) => (
          <li key={d.id} className="flex items-center gap-3 border-b border-line py-3">
            <Icon name={DEVICE_ICON[d.kind]} size={3} className="shrink-0 text-ink-2" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2 text-ink">
                {deviceLabel(d, t)}
                {d.current && <span className="caps border border-red px-1.5 py-0.5 text-red">{t("thisDevice")}</span>}
              </span>
              <span className="text-sm text-ink-2">
                {placeLabel(d, lang, t)} · {t("signedInOn", { date: fmtDateTime(d.signedInAt, lang) })} ·{" "}
                {d.current ? t("activeNow") : t("lastActive", { time: fmtAgo(d.lastActiveAt, lang) })}
              </span>
            </div>
            {!d.current && (
              <Button
                variant="outline"
                className="shrink-0"
                loading={signOut.isPending && signOut.variables?.id === d.id}
                onClick={() => confirm(t("signOutDeviceConfirm", { device: deviceLabel(d, t) })) && signOut.mutate(d)}
              >
                {t("signOut")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Deleting the account for good. A password account confirms with its password; a Google account needs a sign-in
 * from the last day, so after a longer while it signs in with Google again and comes back here (?delete=1).
 * An active paid plan ends with the account and isn't refunded (the Refund Policy says so too).
 */
function DeleteAccountDialog({
  me,
  hasPassword,
  deletingAccount,
  onClose,
}: {
  me: MeResponse;
  hasPassword: boolean;
  deletingAccount: RefObject<boolean>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reauth, setReauth] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    // Settings may notice the session is gone before this call returns; this tells it where to send the visitor.
    deletingAccount.current = true;
    const res = await authClient.deleteUser(hasPassword ? { password } : {});
    if (res.error) {
      deletingAccount.current = false;
      setBusy(false);
      if (res.error.code === "SESSION_EXPIRED") return setReauth(true);
      return setError(res.error.code === "INVALID_PASSWORD" ? t("wrongPassword") : (res.error.message ?? t("genericError")));
    }
    // The account and its sessions are gone: leave Settings first (it would send a visitor elsewhere), then forget
    // everything cached for the old account and start again as a visitor.
    navigate("/", { replace: true });
    qc.clear();
    toast.show(t("accountDeleted"));
  };
  const googleAgain = () => {
    const origin = window.location.origin;
    void authClient.signIn.social({
      provider: "google",
      callbackURL: `${origin}/settings/account?delete=1`,
      errorCallbackURL: `${origin}/settings/account`,
    });
  };

  return (
    <Dialog open onClose={onClose} title={t("deleteAccountTitle")}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-ink-2">{t("deleteAccountBody")}</p>
        <p className="text-sm text-ink-2">{t("deleteAccountAgain")}</p>
        {me.plan.endsAt && <p className="border-l-2 border-red pl-3 text-sm text-ink">{t("deleteAccountPlan", { plan: me.plan.name })}</p>}
        {hasPassword && (
          <Field label={t("deleteAccountPassword")}>
            <PasswordInput
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              showLabel={t("showPassword")}
              hideLabel={t("hidePassword")}
            />
          </Field>
        )}
        {reauth && (
          <div className="flex flex-col gap-3 border border-line-strong p-3">
            <p className="text-sm text-ink">{t("deleteAccountReauth")}</p>
            <Button type="button" variant="outline" className="self-start" onClick={googleAgain}>
              {t("signInAgainGoogle")}
            </Button>
          </div>
        )}
        {error && (
          <p className="border border-red bg-red-wash px-3 py-2 text-sm text-red" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="red" compact loading={busy} disabled={(hasPassword && !password) || reauth}>
            {t("deleteAccountConfirm")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// ── Usage: the windows, this week by model, the forecast, and what the plan includes ──

function UsageTab({ enabled, isGuest }: { enabled: boolean; isGuest: boolean }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const q = useUsageDetails(enabled);
  const topPlan = useIsTopPlan();
  const [downgrading, setDowngrading] = useState(false);
  if (!enabled) {
    return (
      <Button variant="outline" className="self-start" onClick={() => navigate("/signup")}>
        {t("signUpFree")} →
      </Button>
    );
  }
  if (!q.data) return q.error ? <p className="text-sm text-red">{q.error.message}</p> : <p className="caps text-muted">{t("loading")}</p>;
  const d = q.data;

  return (
    <div className="flex flex-col gap-10">
      <Section title={t("plan")}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-serif text-4xl leading-none">{d.plan.name}</p>
            {d.plan.endsAt && <p className="caps mt-2 text-muted">{t("endsOn", { date: fmtDate(d.plan.endsAt, lang) })}</p>}
            {d.upcoming && <p className="caps mt-1 text-ink-2">{t("nextPlan", { plan: d.upcoming.name, date: fmtDate(d.upcoming.startsAt, lang) })}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {/* A paid plan can step down; the change waits for the current pass to end. */}
            {!isGuest && d.plan.priceBdt > 0 && d.plan.endsAt && (
              <Button variant="outline" onClick={() => setDowngrading(true)}>
                {t("downgrade")}
              </Button>
            )}
            {!topPlan && (
              <Button variant="outline" onClick={() => navigate(isGuest ? "/signup" : "/upgrade")}>
                {isGuest ? t("signUpFree") : t("upgrade")} →
              </Button>
            )}
          </div>
        </div>
        {downgrading && d.plan.endsAt && <DowngradeDialog plan={d.plan} endsAt={d.plan.endsAt} upcoming={d.upcoming} onClose={() => setDowngrading(false)} />}
        {d.usageDisplay === "NONE" ? (
          // The plan shows no usage: no bars, numbers or forecast.
          <p className="border-l-2 border-line-strong pl-3 text-sm text-ink-2">{t("usageHiddenNote")}</p>
        ) : (
          <>
            <div className="mt-2">
              <UsageMeter usage={d.windows} display={d.usageDisplay} />
            </div>
            <Forecast forecast={d.forecast} />
            <p className="text-xs text-muted">{t("usageExplain")}</p>
          </>
        )}
      </Section>

      {d.byEffort.length > 0 && (
        <Section title={t("byModelThisWeek")}>
          <ul className="flex flex-col gap-3">
            {d.byEffort.map((e) => (
              <li key={e.effort} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm">{e.name}</span>
                  <span className="caps text-ink-2">
                    {t("ofWeekly", { n: e.percentOfWeekly })}
                    {e.tokens !== undefined && ` · ${fmtTokens(e.tokens, lang)}`}
                  </span>
                </div>
                <PixelMeter used={e.percentOfWeekly} limit={100} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

/** The cheaper plans, each starting when the current pass ends; or Free, which needs nothing. */
function DowngradeDialog({
  plan,
  endsAt,
  upcoming,
  onClose,
}: {
  plan: UsageDetails["plan"];
  endsAt: string;
  upcoming: UsageDetails["upcoming"];
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const options = useBillingOptions();
  const date = fmtDate(endsAt, lang);
  const cheaper = (options.data?.plans ?? []).filter((p) => p.priceBdt < plan.priceBdt).sort((a, b) => b.priceBdt - a.priceBdt);
  return (
    <Dialog open onClose={onClose} title={t("downgradeTitle")}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-2">{t("downgradeBody", { plan: plan.name, date })}</p>
        <ul className="border-t border-line">
          {cheaper.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 border-b border-line py-3">
              <span className="flex flex-col gap-1">
                <span className="font-serif text-2xl leading-none">{p.name}</span>
                <span className="caps text-muted">{t("startsOn", { date })}</span>
              </span>
              <span className="flex items-center gap-3">
                <Price amount={p.priceBdt} className="text-[32px] leading-none" />
                <Button variant="outline" onClick={() => navigate(`/upgrade?plan=${p.id}`)}>
                  {t("choose")}
                </Button>
              </span>
            </li>
          ))}
          {/* Free needs no action, unless another pass is already waiting to start. */}
          {!upcoming && (
            <li className="flex flex-col gap-1 border-b border-line py-3">
              <span className="font-serif text-2xl leading-none">{t("free")}</span>
              <span className="text-sm text-ink-2">{t("downgradeFreeNote", { date })}</span>
            </li>
          )}
        </ul>
      </div>
    </Dialog>
  );
}

function Forecast({ forecast }: { forecast: UsageDetails["forecast"] }) {
  const { t, lang } = useI18n();
  const text =
    forecast.status === "runs_out" && forecast.runsOutAt
      ? t("forecastRunsOut", { time: fmtUntil(forecast.runsOutAt, lang) })
      : forecast.status === "tight"
        ? t("forecastTight")
        : forecast.status === "fine"
          ? t("forecastFine")
          : t("forecastNone");
  return <p className={cx("border-l-2 pl-3 text-sm", forecast.status === "runs_out" ? "border-red text-ink" : "border-line-strong text-ink-2")}>{text}</p>;
}
