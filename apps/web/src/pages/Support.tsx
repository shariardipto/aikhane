import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Icon, type IconName } from "../components/pixel.tsx";
import { Button, Callout, cx, Field, Headline, Input, Label, useToast } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { ensureSession } from "../lib/auth.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useMe, useSupportChannels } from "../lib/queries.ts";
import { PageFrame } from "./PageFrame.tsx";

/** "+880 1712-345678" → "8801712345678" for wa.me links. */
const waNumber = (n: string) => n.replace(/\D/g, "");

/** How to reach AiKhane: the channels the admin filled in, and a contact form. */
export function Support({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { t } = useI18n();
  const channels = useSupportChannels();
  const c = channels.data;
  const links: Array<{ icon: IconName; label: string; value: string; href: string }> = c
    ? [
        ...(c.email ? [{ icon: "mail" as const, label: t("email"), value: c.email, href: `mailto:${c.email}` }] : []),
        ...(c.whatsapp ? [{ icon: "chat" as const, label: t("whatsapp"), value: c.whatsapp, href: `https://wa.me/${waNumber(c.whatsapp)}` }] : []),
        ...(c.facebook ? [{ icon: "globe" as const, label: t("facebook"), value: c.facebook.replace(/^https?:\/\/(www\.)?/, ""), href: c.facebook }] : []),
      ]
    : [];

  return (
    <PageFrame title={t("supportNav")} onOpenMenu={onOpenMenu}>
      <div className="flex max-w-2xl flex-col gap-10">
        <div className="flex flex-col gap-4">
          <Headline soft={t("supportSoft")} italic={t("supportItalic")} />
          <p className="max-w-xl text-ink-2">{t("supportBody")}</p>
        </div>

        {c && links.length > 0 && (
          <ul className="grid gap-px border border-line bg-line sm:grid-cols-2">
            {links.map((l, i) => (
              // An odd last card takes the whole row, so no empty cell is left.
              <li key={l.label} className={cx("bg-page", links.length % 2 === 1 && i === links.length - 1 && "sm:col-span-2")}>
                <a
                  href={l.href}
                  target={l.href.startsWith("mailto:") ? undefined : "_blank"}
                  rel="noopener noreferrer"
                  className="group flex items-start gap-3 p-4 hover:bg-ink hover:text-page"
                >
                  <Icon name={l.icon} size={2} className="mt-1 shrink-0 text-red group-hover:text-page" />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="caps text-ink-2 group-hover:text-page/80">{l.label}</span>
                    <span className="break-all">{l.value}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}

        {c?.form && <ContactForm />}

        {c && links.length === 0 && !c.form && <p className="text-sm text-muted">{t("noChannels")}</p>}
      </div>
    </PageFrame>
  );
}

function ContactForm() {
  const { t } = useI18n();
  const toast = useToast();
  const me = useMe();
  const u = me.data && !me.data.user.isGuest ? me.data.user : null;
  const [f, setF] = useState({ name: "", email: "", subject: "", body: "" });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  // A signed-in user's name and email are filled in for them.
  useEffect(() => {
    if (u) setF((x) => ({ ...x, name: x.name || u.name, email: x.email || u.email }));
  }, [u?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = f.name.trim() && /\S+@\S+\.\S+/.test(f.email) && f.subject.trim() && f.body.trim().length >= 10;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setSending(true);
    try {
      await ensureSession(); // visitors get a guest session, so a few messages a day can be counted
      await api("/api/support/messages", { body: f });
      setSent(true);
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : t("genericError"), "red");
    } finally {
      setSending(false);
    }
  };

  if (sent) return <Callout title={t("messageSent")} icon="check" tone="plain" />;

  return (
    <Wrapper title={t("contactForm")}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("name")}>
            <Input value={f.name} onChange={set("name")} maxLength={100} autoComplete="name" required />
          </Field>
          <Field label={t("email")}>
            <Input type="email" value={f.email} onChange={set("email")} maxLength={200} autoComplete="email" required />
          </Field>
        </div>
        <Field label={t("subject")}>
          <Input value={f.subject} onChange={set("subject")} maxLength={200} required />
        </Field>
        <Field label={t("message")} hint={t("messageHint")}>
          <textarea
            value={f.body}
            onChange={set("body")}
            rows={6}
            minLength={10}
            maxLength={5000}
            required
            className="w-full resize-y border border-line-strong bg-surface px-3 py-2.5 text-[0.95rem] text-ink placeholder:text-muted focus:outline-2 focus:outline-offset-0 focus:outline-red"
          />
        </Field>
        <Button type="submit" arrow loading={sending} disabled={!ready} className="sm:w-auto sm:min-w-56 sm:self-start">
          {t("sendMessage")}
        </Button>
      </form>
    </Wrapper>
  );
}

function Wrapper({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t border-line-strong pt-4">
      <Label as="h2" className="text-ink">
        {title}
      </Label>
      {children}
    </section>
  );
}
