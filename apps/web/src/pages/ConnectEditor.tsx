/**
 * "Connect to VS Code": the page the AiKhane extension opens (VS Code, Cursor, Windsurf…), the way Figma does it.
 * ?state&challenge&editor come from the extension. Signed in, one click gets a one-time code and opens
 * <editor>://aikhane.aikhane/auth?code&state; the code is also shown to copy in case the editor doesn't open.
 * See packages/server/src/services/connect.ts.
 */
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { EDITOR_SCHEMES } from "@repo/shared";
import { Logo } from "../components/Logo.tsx";
import { Button, Headline } from "../components/ui.tsx";
import { ApiError, api } from "../lib/api.ts";
import { authClient } from "../lib/auth.ts";
import { useI18n } from "../lib/i18n.tsx";
import { withNext } from "../lib/next.ts";
import { useGuestState, useMe } from "../lib/queries.ts";
import { useDocumentTitle } from "../lib/title.ts";

type Opened = { code: string; url: string };

export function ConnectEditor() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const editorKey = params.get("editor") ?? "";
  const editor = EDITOR_SCHEMES[editorKey] ?? "VS Code";
  const state = params.get("state");
  const challenge = params.get("challenge");
  const valid = Boolean(EDITOR_SCHEMES[editorKey] && state && challenge);
  const here = `/connect/vscode?${params.toString()}`;
  const { loading, isGuest } = useGuestState();
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<{ message: string; phone?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  useDocumentTitle(`${t("connectTitle", { editor })} · AiKhane`);

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Opened>("/api/connect/start", { body: { state, challenge, editor: editorKey } });
      setOpened(r);
      window.location.href = r.url;
    } catch (e) {
      const err = e as ApiError;
      setError({ message: err.message, phone: err.code === "phone_required" });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!opened) return;
    await navigator.clipboard?.writeText(opened.code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const otherAccount = async () => {
    await authClient.signOut().catch(() => {});
    navigate(withNext("/signin", here));
  };

  let body;
  if (!valid) {
    body = <p className="max-w-md text-center text-ink-2">{t("connectBadLink", { editor })}</p>;
  } else if (loading || (!isGuest && me.isPending)) {
    body = null;
  } else if (isGuest) {
    body = (
      <>
        <p className="max-w-md text-center text-ink-2">{t("connectSignInBody", { editor })}</p>
        <div className="flex w-full max-w-xs flex-col gap-3">
          <Button arrow onClick={() => navigate(withNext("/signin", here))}>
            {t("signIn")}
          </Button>
          <Button variant="outline" onClick={() => navigate(withNext("/signup", here))}>
            {t("signUpFree")}
          </Button>
        </div>
      </>
    );
  } else if (opened) {
    body = (
      <>
        <p className="text-center text-ink-2">{t("connectOpening", { editor })}</p>
        <div className="flex w-full max-w-sm flex-col items-center gap-3 border border-line-strong p-5">
          <p className="text-center text-sm text-ink-2">{t("connectFallback", { editor })}</p>
          <button
            onClick={copy}
            className="font-pixel text-[32px] tracking-[0.2em] text-ink hover:text-red"
            aria-label={`${t("copy")} ${opened.code}`}
            title={t("copy")}
          >
            {opened.code}
          </button>
          <span className="caps text-muted">{copied ? t("copied") : t("connectExpires")}</span>
        </div>
        <Button variant="outline" onClick={() => (window.location.href = opened.url)}>
          {t("connectOpenAgain", { editor })}
        </Button>
      </>
    );
  } else {
    body = (
      <>
        <div className="flex flex-col items-center gap-1 text-center">
          <span className="text-ink-2">{t("connectAs")}</span>
          <span className="text-2xl font-semibold break-all text-ink">{me.data?.user.email}</span>
        </div>
        <div className="flex w-full max-w-xs flex-col gap-3">
          <Button arrow loading={busy} onClick={open}>
            {t("connectOpen", { editor })}
          </Button>
        </div>
        {error && (
          <div className="flex max-w-md flex-col items-center gap-3 border border-red bg-red-wash px-4 py-3 text-center text-sm text-red" role="alert">
            {error.message}
            {error.phone && (
              <Button variant="outline" onClick={() => navigate(withNext("/verify-phone", here))}>
                {t("verifyNow")}
              </Button>
            )}
          </div>
        )}
        <p className="text-center text-sm text-ink-2">
          {t("connectNotYou", { email: me.data?.user.email ?? "" })}{" "}
          <button onClick={otherAccount} className="text-ink underline underline-offset-4 hover:text-red">
            {t("connectOtherAccount")}
          </button>
        </p>
        <p className="caps text-center text-muted">{t("connectOnlyCode", { editor })}</p>
      </>
    );
  }

  return (
    <div className="dot-grid flex min-h-dvh flex-col">
      <header className="mx-4 flex h-14 items-center border-b border-line md:mx-8">
        <Link to="/" aria-label="AiKhane">
          <Logo />
        </Link>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-12">
        <Headline soft={t("connectSoft")} italic={t("connectItalic", { editor })} size="md" className="text-center" />
        {body}
      </main>
    </div>
  );
}
