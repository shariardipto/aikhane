/** Header and footer for the public pages (home, legal). The chat app has its own sidebar instead. */
import type { ReactNode } from "react";
import { Link } from "react-router";
import { CONTACT } from "../lib/contact.ts";
import { fill, HOME_TEXT } from "../lib/home-text.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useHasSession } from "../lib/queries.ts";
import { Logo } from "./Logo.tsx";
import { Icon } from "./pixel.tsx";
import { cx, Label } from "./ui.tsx";

const navLink = "caps text-ink-2 hover:text-ink";

export function SiteHeader({ sectionLinks = false }: { sectionLinks?: boolean }) {
  const { lang, setLang } = useI18n();
  const h = HOME_TEXT[lang].nav;
  const { user } = useHasSession();
  const signedIn = Boolean(user) && !(user as { isAnonymous?: boolean | null }).isAnonymous;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-page/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-8 px-4 md:px-8">
        <Link to="/about" aria-label="AiKhane" className="shrink-0">
          <Logo />
        </Link>
        {sectionLinks && (
          <nav className="hidden items-center gap-6 md:flex" aria-label="Sections">
            <a href="#features" className={navLink}>
              {h.features}
            </a>
            <a href="#plans" className={navLink}>
              {h.plans}
            </a>
            <a href="#faq" className={navLink}>
              {h.faq}
            </a>
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3 sm:gap-5">
          <button
            onClick={() => setLang(lang === "en" ? "bn" : "en")}
            className="caps border border-line px-2 py-1 text-ink-2 hover:text-ink"
            aria-label="Change language"
          >
            {lang === "en" ? "বাংলা" : "EN"}
          </button>
          {!signedIn && (
            <Link to="/signin" className={cx(navLink, "hidden sm:inline")}>
              {h.signIn}
            </Link>
          )}
          <Link
            to="/"
            className="caps inline-flex h-9 shrink-0 items-center gap-2 bg-ink px-3 text-page hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red"
          >
            {signedIn ? h.openChat : h.start}
            <Icon name="arrow" size={2} />
          </Link>
        </div>
      </div>
    </header>
  );
}

function FooterLinks({ title, links }: { title: string; links: Array<[string, string]> }) {
  return (
    <div className="flex flex-col gap-3">
      <Label as="h2" className="text-ink">
        {title}
      </Label>
      <ul className="flex flex-col gap-2">
        {links.map(([to, text]) => (
          <li key={to}>
            <Link to={to} className="text-sm text-ink-2 hover:text-red">
              {text}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SiteFooter() {
  const { lang } = useI18n();
  const f = HOME_TEXT[lang].footer;
  return (
    <footer className="border-t border-line-strong">
      {/* Phones: the brand on its own row, then Product and Legal side by side, then Contact. */}
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-10 px-4 py-12 md:grid-cols-[1.4fr_1fr_1fr_1fr] md:px-8">
        <div className="col-span-2 flex flex-col gap-3 md:col-span-1">
          <Link to="/about" aria-label="AiKhane" className="self-start">
            <Logo />
          </Link>
          <p className="text-sm text-ink-2">{f.tagline}</p>
        </div>
        <FooterLinks
          title={f.product}
          links={[
            ["/", f.start],
            ["/upgrade", f.plans],
            ["/signin", f.signIn],
          ]}
        />
        <FooterLinks
          title={f.legal}
          links={[
            ["/terms", f.terms],
            ["/privacy", f.privacy],
            ["/refund", f.refund],
          ]}
        />
        <div className="flex flex-col gap-3">
          <Label as="h2" className="text-ink">
            {f.contact}
          </Label>
          <ul className="flex flex-col gap-2 text-sm text-ink-2">
            <li>
              <a href={`mailto:${CONTACT.email}`} className="break-all hover:text-red">
                {CONTACT.email}
              </a>
            </li>
            <li>
              <a href={CONTACT.whatsappHref} target="_blank" rel="noopener noreferrer" className="hover:text-red">
                {f.whatsapp}
              </a>
            </li>
            <li>{CONTACT.address[lang]}</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto max-w-6xl px-4 py-4 md:px-8">
          <span className="caps text-muted">{fill(f.rights, { year: new Date().getFullYear() })}</span>
        </div>
      </div>
    </footer>
  );
}

/** A full-width band in the dark palette (whatever the theme), with the dot texture. */
export function DarkBand({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section
      id={id}
      className={cx(
        "dot-grid scroll-mt-14 bg-[#121212] text-[#ebeae5]",
        "[--dot:rgba(235,234,229,0.09)] [--ink:#ebeae5] [--ink-2:#b8b7b1] [--muted:#8f8e88] [--line:rgba(235,234,229,0.14)] [--line-strong:rgba(235,234,229,0.6)] [--page:#121212] [--red:#e2483a]",
        className,
      )}
    >
      {children}
    </section>
  );
}
