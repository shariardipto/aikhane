import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Logo } from "../components/Logo.tsx";
import { BrandMark } from "../components/BrandMark.tsx";
import { Icon, PERSON, PixelArt } from "../components/pixel.tsx";
import { Button, Field, Headline, Input, PasswordInput, useToast } from "../components/ui.tsx";
import { authClient, toE164 } from "../lib/auth.ts";
import { useI18n, type MessageKey } from "../lib/i18n.tsx";
import { safeNext, withNext } from "../lib/next.ts";
import { useSignInOptions } from "../lib/queries.ts";

/** Google's "G", as Google's sign-in button guidelines ask for. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden className="shrink-0">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** Better Auth sends a failed Google sign-in back here with ?error=<code>; the codes we can explain. */
const GOOGLE_ERRORS: Record<string, MessageKey> = {
  account_not_linked: "googleAccountExists",
  access_denied: "googleCancelled",
  ACCOUNT_DEACTIVATED: "accountDeactivated",
  BANNED_USER: "accountSuspended",
};

/**
 * Editorial split: a dark pixel panel with the brand and the headline, the form on the page colour. The brand
 * shows once (the panel's logo; on phones, where the panel is hidden, the logo sits in the form's header).
 */
function AuthFrame({ soft, italic, body, art, children }: { soft: string; italic: string; body: string; art: "logo" | "person"; children: ReactNode }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      {/* Both header bands are h-18 with a bottom rule at the same height; the left rule is inset, leaving a gap in the middle. */}
      <aside className="dot-grid relative hidden flex-col justify-between border-r border-white/10 bg-[#151515] text-[#ebeae5] [--dot:rgba(235,234,229,0.09)] [--ink:#ebeae5] [--muted:#7d7c76] lg:flex">
        <div className="mx-10 flex h-18 shrink-0 items-center justify-between border-b border-white/15">
          <Link to="/" aria-label="AiKhane">
            <Logo />
          </Link>
          <span className="caps text-white/50">সব AI, এইখানে</span>
        </div>
        <div className="flex max-w-xl flex-col gap-8 px-10">
          {/* The logo or the pixel person, both 126px tall. */}
          {art === "logo" ? <BrandMark height={126} className="text-[#ebeae5]" /> : <PixelArt rows={PERSON} size={9} className="text-[#ebeae5]" />}
          <Headline soft={soft} italic={italic} size="lg" className="text-balance" />
          <p className="max-w-md text-white/65">{body}</p>
        </div>
        <span className="caps px-10 pb-10 text-white/40">© 2026 AiKhane. All rights reserved</span>
      </aside>

      <main className="flex flex-col">
        <div className="mx-4 flex h-14 shrink-0 items-center justify-between border-b border-line md:mx-8 lg:h-18">
          <button onClick={() => navigate(-1)} className="caps inline-flex items-center gap-2 text-ink-2 hover:text-red">
            <Icon name="arrowLeft" size={2} />
            {t("back")}
          </button>
          <Link to="/" className="lg:hidden" aria-label="AiKhane">
            <Logo />
          </Link>
        </div>
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-8 px-4 py-10">
          <div className="flex flex-col gap-3 lg:hidden">
            <Headline soft={soft} italic={italic} size="md" className="text-balance" />
            <p className="text-ink-2">{body}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export function AuthPage({ mode }: { mode: "signin" | "signup" }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [params, setParams] = useSearchParams();
  const oauthError = params.get("error");
  // Where to go afterwards (e.g. back to "Connect to VS Code"); only a path on this site.
  const next = safeNext(params.get("next"));
  const [error, setError] = useState<string | null>(oauthError ? t(GOOGLE_ERRORS[oauthError] ?? "googleFailed") : null);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const googleOn = useSignInOptions().data?.google === true;

  // The error is shown once; take it out of the address so a reload doesn't show it again.
  useEffect(() => {
    if (oauthError) setParams(next ? { next } : {}, { replace: true });
  }, [oauthError, setParams, next]);

  // Off to Google; it comes back to the chat. Phone verification is temporarily skipped.
  // Full addresses, because the sign-in callback is answered by the API, which may be on another port in development.
  const google = async () => {
    setGoogleBusy(true);
    setError(null);
    const origin = window.location.origin;
    const res = await authClient.signIn.social({
      provider: "google",
      callbackURL: `${origin}${next ?? "/"}`,
      // Phone verification temporarily skipped; keep the original redirect for re-enabling it.
      // newUserCallbackURL: `${origin}${withNext("/verify-phone?welcome=1", next)}`,
      newUserCallbackURL: `${origin}${next ?? "/"}`,
      errorCallbackURL: `${origin}${withNext(`/${mode}`, next)}`,
    });
    // Couldn't even start (Google not set up on the server, too many tries): a plain message, in the reader's language.
    if (res.error) {
      setGoogleBusy(false);
      setError(t("googleFailed"));
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res =
      mode === "signup"
        ? await authClient.signUp.email({ name: name.trim() || email.split("@")[0]!, email: email.trim(), password })
        : await authClient.signIn.email({ email: email.trim(), password });
    setBusy(false);
    if (res.error) {
      setError(res.error.message ?? t("genericError"));
      return;
    }
    await qc.invalidateQueries();
    // Phone verification temporarily skipped; keep the original redirect for re-enabling it.
    // navigate(mode === "signup" ? withNext("/verify-phone?welcome=1", next) : (next ?? "/"), { replace: true });
    navigate(next ?? "/", { replace: true });
  };

  const signup = mode === "signup";
  return (
    <AuthFrame
      soft={signup ? t("signUpSoft") : t("signInSoft")}
      italic={signup ? t("signUpItalic") : t("signInItalic")}
      body={signup ? t("signUpBody") : t("signInBody")}
      art={signup ? "logo" : "person"}
    >
      <div className="flex flex-col gap-5">
        <h2 className="hidden text-2xl font-semibold text-ink lg:block">{signup ? t("signUpTitle") : t("signInTitle")}</h2>
        {googleOn && (
          <>
            <button
              type="button"
              onClick={google}
              disabled={googleBusy}
              className="inline-flex h-11 w-full items-center justify-center gap-3 border border-line-strong bg-surface px-3 font-medium text-ink transition-colors hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red disabled:opacity-60"
            >
              <GoogleMark />
              {t("continueWithGoogle")}
            </button>
            <div className="flex items-center gap-3" aria-hidden>
              <span className="h-px flex-1 bg-line" />
              <span className="caps text-muted">{t("orUseEmail")}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
          </>
        )}
        <form onSubmit={submit} className="flex flex-col gap-5">
          {signup && (
            <Field label={t("name")} hint={t("nameOptional")}>
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
          )}
          <Field label={t("email")}>
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus />
          </Field>
          <Field label={t("password")} hint={signup ? t("passwordHint") : undefined}>
            <PasswordInput
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={signup ? "new-password" : "current-password"}
              showLabel={t("showPassword")}
              hideLabel={t("hidePassword")}
            />
          </Field>
          {error && (
            <p className="border border-red bg-red-wash px-3 py-2 text-sm text-red" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" arrow loading={busy}>
            {signup ? t("createAccount") : t("signIn")}
          </Button>
          {signup && (
            <p className="text-xs leading-relaxed text-ink-2">
              {t("agreeBefore")}{" "}
              <Link to="/terms" className="text-ink underline underline-offset-2 hover:text-red">
                {t("terms")}
              </Link>{" "}
              {t("agreeAnd")}{" "}
              <Link to="/privacy" className="text-ink underline underline-offset-2 hover:text-red">
                {t("privacy")}
              </Link>
              {t("agreeAfter")}
            </p>
          )}
        </form>
      </div>

      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3" aria-hidden>
          <span className="h-px flex-1 bg-line" />
          <span className="caps text-muted">{t("orWord")}</span>
          <span className="h-px flex-1 bg-line" />
        </div>
        <Link
          to="/"
          className="caps inline-flex h-10 w-full items-center justify-center border border-line-strong px-3 !text-[16px] text-ink transition-colors hover:bg-ink hover:text-page"
        >
          {t("continueAsGuest")}
        </Link>
        <p className="text-center text-sm text-ink-2">
          {signup ? t("haveAccount") : t("newHere")}{" "}
          <Link to={withNext(signup ? "/signin" : "/signup", next)} className="caps text-ink underline underline-offset-4 hover:text-red">
            {signup ? t("signIn") : t("signUpFree")}
          </Link>
        </p>
      </div>
    </AuthFrame>
  );
}

export function VerifyPhonePage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const next = safeNext(useSearchParams()[0].get("next"));
  const qc = useQueryClient();
  const toast = useToast();
  const [local, setLocal] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    const phone = toE164(local);
    if (!phone) return setError(t("invalidPhone"));
    setBusy(true);
    setError(null);
    const res = await authClient.phoneNumber.sendOtp({ phoneNumber: phone });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? t("genericError"));
    setSentTo(phone);
    setCode("");
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!sentTo) return;
    setBusy(true);
    setError(null);
    const res = await authClient.phoneNumber.verify({ phoneNumber: sentTo, code, updatePhoneNumber: true });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? t("genericError"));
    await qc.invalidateQueries();
    toast.show(t("phoneVerified"));
    navigate(next ?? "/", { replace: true });
  };

  return (
    <AuthFrame soft={t("phoneSoft")} italic={t("phoneItalic")} body={t("phoneBodyLong")} art="person">
      {!sentTo ? (
        <form onSubmit={sendCode} className="flex flex-col gap-5">
          <Field label={t("phoneLabel")} error={error}>
            <div className="flex">
              <span className="caps flex h-12 items-center border border-r-0 border-line-strong bg-sunken px-3 text-ink">+880</span>
              <Input
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="01712345678"
                value={local}
                onChange={(e) => setLocal(e.target.value.replace(/[^\d]/g, "").slice(0, 11))}
                className="font-pixel text-[16px] tracking-[2px]"
                autoFocus
              />
            </div>
          </Field>
          <Button type="submit" arrow loading={busy}>
            {t("sendCode")}
          </Button>
        </form>
      ) : (
        <form onSubmit={verify} className="flex flex-col gap-5">
          <p className="text-sm text-ink-2">{t("codeSentTo", { phone: sentTo })}</p>
          <Field label={t("codeLabel")} error={error}>
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="······"
              className="h-16 text-center font-pixel text-[32px] tracking-[12px]"
              autoFocus
            />
          </Field>
          <Button type="submit" arrow loading={busy} disabled={code.length !== 6}>
            {t("verify")}
          </Button>
          <div className="flex gap-4">
            <Button type="button" variant="link" onClick={() => sendCode()}>
              {t("sendAgain")}
            </Button>
            <Button type="button" variant="link" onClick={() => setSentTo(null)}>
              {t("changeNumber")}
            </Button>
          </div>
        </form>
      )}
      <Link to="/" className="caps text-muted underline underline-offset-4 hover:text-ink">
        {t("back")}
      </Link>
    </AuthFrame>
  );
}
