/**
 * Public home page: a professional intro to AiKhane.
 * Owner's rule: never name AI models or describe how the platform works behind the scenes.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { PublicPlan } from "@repo/shared";
import { BrandMark } from "../components/BrandMark.tsx";
import { FeedbackDialog } from "../components/FeedbackDialogs.tsx";
import { Icon, PERSON, PixelArt, type IconName } from "../components/pixel.tsx";
import { DarkBand, SiteFooter, SiteHeader } from "../components/Site.tsx";
import { cx, Headline, Label, Price } from "../components/ui.tsx";
import { DEMO_ANSWER, fill, HOME_TEXT, type HomeText } from "../lib/home-text.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useBillingOptions } from "../lib/queries.ts";
import { useDocumentTitle } from "../lib/title.ts";

const solidBtn =
  "caps inline-flex h-12 items-center justify-between gap-8 bg-ink px-4 text-page hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red";
const outlineBtn =
  "caps inline-flex h-12 items-center gap-3 border border-line-strong px-4 text-ink hover:bg-ink hover:text-page focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red";

export function Home() {
  const { lang } = useI18n();
  const h = HOME_TEXT[lang];
  useDocumentTitle("AiKhane · সব AI, এইখানে");

  return (
    <div className="min-h-dvh">
      <SiteHeader sectionLinks />
      <main>
        <Hero h={h} />
        <Features h={h} />
        <MadeForBangladesh h={h} />
        <Steps h={h} />
        <Plans h={h} />
        <Privacy h={h} />
        <Faq h={h} />
        <Feedback h={h} />
        <FinalCall h={h} />
      </main>
      <SiteFooter />
    </div>
  );
}

/**
 * Section frame: a pixel kicker on a hairline, the two-tone headline, then the content. `split` puts the headline
 * beside the content on wide screens (it stays in view while the content scrolls).
 */
function Section({
  id,
  n,
  kicker,
  soft,
  italic,
  children,
  className,
  split,
}: {
  id?: string;
  n: string;
  kicker: string;
  soft: string;
  italic: string;
  children: ReactNode;
  className?: string;
  split?: boolean;
}) {
  return (
    <div id={id} className={cx("mx-auto max-w-6xl scroll-mt-14 px-4 py-14 md:px-8 md:py-20", className)}>
      <div className="mb-8 flex items-center justify-between border-b border-line pb-3">
        <Label className="text-ink">{kicker}</Label>
        <span className="caps text-muted">{n}</span>
      </div>
      {split ? (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start lg:gap-16">
          <Headline as="h2" soft={soft} italic={italic} className="lg:sticky lg:top-24" />
          <div>{children}</div>
        </div>
      ) : (
        <>
          <Headline as="h2" soft={soft} italic={italic} className="mb-10 max-w-3xl md:mb-12" />
          {children}
        </>
      )}
    </div>
  );
}

function Hero({ h }: { h: HomeText }) {
  return (
    <section className="mx-auto grid max-w-6xl gap-12 px-4 pt-12 pb-14 md:px-8 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-16 lg:pt-20 lg:pb-20">
      <div className="flex flex-col gap-8">
        <span className="caps text-red">{h.hero.kicker}</span>
        <Headline soft={h.hero.soft} italic={h.hero.italic} size="xl" />
        <p className="max-w-lg text-lg leading-relaxed text-ink-2">{h.hero.body}</p>
        {/* Side by side from tablet up; on phones both buttons fill the width, one above the other. */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Link to="/" className={cx(solidBtn, "w-full sm:w-auto")}>
            {h.hero.primary}
            <Icon name="arrow" size={2} />
          </Link>
          <a href="#plans" className={cx(outlineBtn, "w-full sm:w-auto")}>
            {h.hero.secondary}
          </a>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-2">
          {h.hero.trust.map((x) => (
            <li key={x} className="caps flex items-center gap-2 text-ink-2">
              <Icon name="check" size={2} className="text-red" />
              {x}
            </li>
          ))}
        </ul>
      </div>
      <DemoChat h={h} />
    </section>
  );
}

/** A still picture of a conversation, drawn with the app's own styles. */
function DemoChat({ h }: { h: HomeText }) {
  const { t } = useI18n();
  return (
    <figure className="dot-grid border border-line p-4 sm:p-8">
      <figcaption className="sr-only">Example conversation</figcaption>
      <div className="border border-line-strong bg-surface shadow-[8px_8px_0_var(--line)]">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="flex items-center gap-2">
            <Icon name="logo" size={2} />
            <span className="caps text-ink">AiKhane</span>
          </span>
          <span className="flex gap-1.5" aria-hidden>
            <span className="size-2 bg-red" />
            <span className="size-2 bg-line-strong" />
            <span className="size-2 bg-line-strong" />
          </span>
        </div>
        <div className="flex flex-col gap-5 p-4 sm:p-5">
          <div className="flex flex-col items-end gap-1.5">
            <Label className="text-muted">{h.demo.you}</Label>
            <p className="max-w-[85%] bg-ink px-4 py-3 text-page">{h.demo.question}</p>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Icon name="logo" size={2} />
              <Label className="text-ink">AiKhane</Label>
            </div>
            <div lang="bn" className="flex flex-col gap-2 text-ink">
              <p className="font-semibold">{DEMO_ANSWER.lead}</p>
              <ol className="flex flex-col gap-1.5">
                {DEMO_ANSWER.steps.map((s, i) => (
                  <li key={s} className="flex gap-2">
                    <span className="text-red">{["১", "২", "৩"][i]}.</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
              <p>
                {DEMO_ANSWER.end}
                <span className="typing-cursor" aria-hidden />
              </p>
            </div>
          </div>
        </div>
        <div className="border-t border-line p-3" aria-hidden>
          <div className="flex items-center justify-between border border-line-strong bg-page py-1.5 pr-1.5 pl-3">
            <span className="text-sm text-muted">{t("composerPlaceholder")}</span>
            <span className="inline-flex size-8 items-center justify-center bg-ink text-page">
              <Icon name="arrow" size={2} />
            </span>
          </div>
        </div>
      </div>
    </figure>
  );
}

function Features({ h }: { h: HomeText }) {
  const f = h.features;
  return (
    <section className="border-t border-line-strong">
      <Section id="features" n="01" kicker={f.kicker} soft={f.soft} italic={f.italic}>
        <div className="grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {f.items.map((it, i) => (
            <div key={it.title} className="flex flex-col gap-3 bg-page p-5 sm:p-6 md:p-8">
              {/* Number beside the title on phones (shorter cards), above it from tablet up. */}
              <div className="flex items-baseline gap-3 sm:flex-col sm:items-start">
                <span className="font-pixel text-[32px] leading-none text-red">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="font-serif text-3xl leading-none">{it.title}</h3>
              </div>
              <p className="text-ink-2">{it.body}</p>
            </div>
          ))}
        </div>
      </Section>
    </section>
  );
}

function IconCells({ items, icons, columns }: { items: Array<{ title: string; body: string }>; icons: IconName[]; columns: string }) {
  return (
    <div className={cx("grid gap-px border border-line bg-line", columns)}>
      {items.map((it, i) => (
        <div key={it.title} className="flex flex-col gap-4 bg-page p-5 sm:p-6 md:p-8">
          {/* A fixed-height slot: some icons are a pixel row shorter, and the titles should still line up. */}
          <span className="flex h-[21px] items-end">
            <Icon name={icons[i] ?? "check"} size={3} className="text-red" />
          </span>
          <h3 className="font-serif text-2xl leading-tight">{it.title}</h3>
          <p className="text-ink-2">{it.body}</p>
        </div>
      ))}
    </div>
  );
}

function MadeForBangladesh({ h }: { h: HomeText }) {
  const l = h.local;
  return (
    <DarkBand>
      <Section n="02" kicker={l.kicker} soft={l.soft} italic={l.italic}>
        <IconCells items={l.items} icons={["chat", "wallet", "check", "bolt"]} columns="sm:grid-cols-2 lg:grid-cols-4" />
      </Section>
    </DarkBand>
  );
}

function Steps({ h }: { h: HomeText }) {
  const s = h.steps;
  return (
    <section className="border-t border-line-strong">
      <Section n="03" kicker={s.kicker} soft={s.soft} italic={s.italic}>
        <ol className="grid gap-8 md:grid-cols-3">
          {s.items.map((it, i) => (
            <li key={it.title} className="flex flex-col gap-4 border-t-2 border-ink pt-5">
              <span className="font-pixel text-[48px] leading-none text-red">{i + 1}</span>
              <h3 className="font-serif text-3xl leading-tight">{it.title}</h3>
              <p className="text-ink-2">{it.body}</p>
            </li>
          ))}
        </ol>
      </Section>
    </section>
  );
}

/** What a paid plan adds, worked out from its real limits (so it stays true when the admin edits plans). */
function planPoints(plan: PublicPlan, p: HomeText["plans"]): string[] {
  const out: string[] = [];
  if (plan.usageVsFree !== null) out.push(fill(p.usageVsFree, { n: plan.usageVsFree }));
  out.push(p.resetsEvery);
  if (plan.coding) out.push(p.coding);
  return out;
}

function PlanCard({
  name,
  price,
  days,
  points,
  cta,
  to,
  highlight,
}: {
  name: string;
  price: number;
  days?: number;
  points: string[];
  cta: string;
  to: string;
  highlight?: boolean;
}) {
  const { lang } = useI18n();
  return (
    <div className={cx("flex flex-col gap-6 bg-page p-6", highlight && "outline-2 -outline-offset-2 outline-red")}>
      <h3 className="font-serif text-3xl leading-none">{name}</h3>
      {/* The period sits under the price (an empty line on Free) so long prices never wrap it and all cards line up. */}
      <div className="flex flex-col gap-2">
        <Price amount={price} className="text-[48px] leading-none" />
        <span className="caps whitespace-nowrap text-muted">{days !== undefined ? fill(HOME_TEXT[lang].plans.perDays, { n: days }) : " "}</span>
      </div>
      <ul className="flex flex-1 flex-col gap-2.5">
        {points.map((pt) => (
          <li key={pt} className="flex items-start gap-2.5 text-sm">
            <Icon name="check" size={2} className="mt-1 shrink-0 text-red" />
            <span>{pt}</span>
          </li>
        ))}
      </ul>
      <Link to={to} className={cx(highlight ? solidBtn : outlineBtn, "w-full justify-between")}>
        {cta}
        <Icon name="arrow" size={2} />
      </Link>
    </div>
  );
}

function Plans({ h }: { h: HomeText }) {
  const { t } = useI18n();
  const p = h.plans;
  const options = useBillingOptions();
  const paid = options.data?.plans ?? [];
  const featured = paid.length > 1 ? paid[paid.length - 2]!.id : null; // the middle-to-top plan gets the red outline
  return (
    <section className="border-t border-line-strong">
      <Section id="plans" n="04" kicker={p.kicker} soft={p.soft} italic={p.italic}>
        <div className={cx("grid gap-px border border-line bg-line sm:grid-cols-2", paid.length >= 3 ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
          <PlanCard name={p.freeName} price={0} points={p.freePoints} cta={h.nav.start} to="/" />
          {paid.map((plan) => (
            <PlanCard
              key={plan.id}
              name={plan.name}
              price={plan.priceBdt}
              days={plan.durationDays}
              points={planPoints(plan, p)}
              cta={t("choosePlan", { plan: plan.name })}
              to="/upgrade"
              highlight={plan.id === featured}
            />
          ))}
        </div>
        <Link to="/upgrade" className="caps mt-6 inline-flex items-center gap-2 text-ink underline underline-offset-4 hover:text-red">
          {p.compare} <Icon name="arrow" size={2} />
        </Link>
      </Section>
    </section>
  );
}

function Privacy({ h }: { h: HomeText }) {
  const p = h.trust;
  return (
    <DarkBand>
      <Section n="05" kicker={p.kicker} soft={p.soft} italic={p.italic}>
        <IconCells items={p.items} icons={["user", "heart", "lock"]} columns="md:grid-cols-3" />
        <Link to="/privacy" className="caps mt-6 inline-flex items-center gap-2 text-ink underline underline-offset-4 hover:text-red">
          {p.link} <Icon name="arrow" size={2} />
        </Link>
      </Section>
    </DarkBand>
  );
}

function Faq({ h }: { h: HomeText }) {
  const q = h.faq;
  return (
    <section className="border-t border-line-strong">
      <Section id="faq" n="06" kicker={q.kicker} soft={q.soft} italic={q.italic} split>
        <div className="border-t border-line-strong">
          {q.items.map((it) => (
            <details key={it.title} className="group border-b border-line">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 font-serif text-2xl leading-tight hover:text-red focus-visible:outline-2 focus-visible:outline-red [&::-webkit-details-marker]:hidden">
                {it.title}
                <Icon name="plus" size={2} className="shrink-0 transition-transform group-open:rotate-45" />
              </summary>
              <p className="max-w-2xl pb-6 text-ink-2">{it.body}</p>
            </details>
          ))}
        </div>
      </Section>
    </section>
  );
}

/** Feedback for everyone, visitors too (they get a guest session when they send it). */
function Feedback({ h }: { h: HomeText }) {
  const f = h.feedback;
  const [open, setOpen] = useState(false);
  return (
    <section className="border-t border-line-strong">
      <FeedbackDialog open={open} onClose={() => setOpen(false)} />
      <Section id="feedback" n="07" kicker={f.kicker} soft={f.soft} italic={f.italic} split>
        <div className="flex max-w-xl flex-col items-start gap-6">
          <p className="text-lg text-ink-2">{f.body}</p>
          <button type="button" onClick={() => setOpen(true)} className={cx(outlineBtn, "w-full sm:w-auto")}>
            {f.button}
            <Icon name="arrow" size={2} />
          </button>
          <p className="flex items-center gap-2 text-sm text-ink-2">
            <Icon name="flag" size={2} className="shrink-0 text-red" />
            {f.bug}
          </p>
        </div>
      </Section>
    </section>
  );
}

function FinalCall({ h }: { h: HomeText }) {
  const c = h.cta;
  return (
    <DarkBand className="border-t border-line-strong">
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-10 px-4 py-20 md:flex-row md:items-end md:justify-between md:px-8 md:py-28">
        <div className="flex flex-col gap-6">
          <div className="flex items-end gap-5 text-ink">
            <PixelArt rows={PERSON} size={4} />
            <PixelArt rows={["...", ".r.", "...", ".r.", "..."]} size={4} className="mb-8" />
            <BrandMark height={56} label="AiKhane" />
          </div>
          <Headline as="h2" soft={c.soft} italic={c.italic} size="xl" />
          <p className="max-w-md text-lg text-ink-2">{c.body}</p>
        </div>
        <Link to="/" className={cx(solidBtn, "w-full md:w-auto md:min-w-64")}>
          {c.button}
          <Icon name="arrow" size={2} />
        </Link>
      </div>
    </DarkBand>
  );
}
