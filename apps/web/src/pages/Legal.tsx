/**
 * Terms of Service, Privacy Policy and Refund Policy.
 * Written to match what the app really does (data kept, limits, manual payments, file and guest cleanup); update them
 * when that changes. Never name AI models here: they are "AI technology partners".
 * English only; a short Bangla note points this out. Have a lawyer review before launch.
 */
import { useEffect, type ReactNode } from "react";
import { Link } from "react-router";
import { Icon } from "../components/pixel.tsx";
import { SiteFooter, SiteHeader } from "../components/Site.tsx";
import { cx, Headline, Label } from "../components/ui.tsx";
import { CONTACT } from "../lib/contact.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useDocumentTitle } from "../lib/title.ts";

const LEGAL_UPDATED = "16 November 2026";

type Slug = "terms" | "privacy" | "refund";

interface LegalDoc {
  slug: Slug;
  title: string;
  soft: string;
  italic: string;
  intro: ReactNode;
  /** The short version, shown in a box at the top. The full text is what applies. */
  summary: ReactNode[];
  sections: Array<{ title: string; body: ReactNode }>;
}

// ── Small building blocks for readable legal text ──

const P = ({ children }: { children: ReactNode }) => <p>{children}</p>;

function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="text-red">
            —
          </span>
          <span>{it}</span>
        </li>
      ))}
    </ul>
  );
}

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-ink">{children}</strong>;

const linkClass = "text-ink underline underline-offset-4 hover:text-red";

function DocLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={linkClass}>
      {children}
    </Link>
  );
}

/** How long a manual payment check takes, said the same way everywhere. */
const CONFIRMATION = (
  <>
    We check every payment by hand. <B>Confirmation usually takes 1 to 6 hours</B>, and your plan starts as soon as your payment is confirmed. If it hasn't been
    confirmed after 6 hours, contact us with your transaction ID.
  </>
);

/** Email, phone, WhatsApp and address, as a small card. */
function ContactCard() {
  // Email, WhatsApp and address side by side (one above the other on phones). The phone number isn't shown.
  const rows: Array<[string, ReactNode]> = [
    [
      "Email",
      <a href={`mailto:${CONTACT.email}`} className={cx(linkClass, "break-all")}>
        {CONTACT.email}
      </a>,
    ],
    [
      "WhatsApp",
      <a href={CONTACT.whatsappHref} target="_blank" rel="noopener noreferrer" className={linkClass}>
        Message us
      </a>,
    ],
    ["Address", CONTACT.address.en],
  ];
  return (
    <>
      <dl className="grid gap-px border border-line bg-line sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-2 bg-page p-4 md:p-5">
            <dt>
              <Label className="text-muted">{label}</Label>
            </dt>
            <dd className="text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <P>
        You can also write to us from <DocLink to="/support">Help</DocLink> in the app.
      </P>
    </>
  );
}

// ── Terms of Service ──

const TERMS: LegalDoc = {
  slug: "terms",
  title: "Terms of Service",
  soft: "Terms of",
  italic: "Service.",
  intro: (
    <P>
      These terms are the agreement between you and AiKhane (“AiKhane”, “we”, “us”), based in Uttara, Dhaka, Bangladesh, for using the AiKhane website and apps
      (the “Service”). By using the Service, you agree to these terms, our <DocLink to="/privacy">Privacy Policy</DocLink> and our{" "}
      <DocLink to="/refund">Refund Policy</DocLink>. If you don't agree, please don't use AiKhane.
    </P>
  ),
  summary: [
    "Try AiKhane free, with or without an account. An account keeps your chats.",
    "Use it lawfully and respectfully, with one free account per person.",
    "AI replies can be wrong and aren't professional advice. Check anything important.",
    "Paid plans are 30-day passes, confirmed by hand (usually within 1 to 6 hours), and never renew by themselves.",
  ],
  sections: [
    {
      title: "About AiKhane",
      body: (
        <P>
          AiKhane is an AI assistant for writing, learning, coding, planning and everyday questions, in Bangla and English. Replies are generated using AI
          technology from our partners.
        </P>
      ),
    },
    {
      title: "Who can use AiKhane",
      body: (
        <List
          items={[
            "You must be at least 13 years old. If you are under 18, you need a parent's or guardian's permission, including before buying a plan.",
            "You can try AiKhane as a guest, without an account. Guest chats aren't saved: they stay only in your open browser tab and are gone when you reload or close it.",
          ]}
        />
      ),
    },
    {
      title: "Your account",
      body: (
        <List
          items={[
            "You can sign up with your email address and a password, or with Continue with Google.",
            "Give accurate information, keep your password private, and tell us straight away if you think someone else is using your account. You're responsible for activity on your account.",
            "We may ask you to verify a Bangladeshi mobile number with a one-time code before you can use some features.",
            "Each person may have only one free account. Don't create extra accounts to get around usage limits.",
            "Accounts are personal. Don't share, sell or transfer yours.",
            <>
              You can be signed in on <B>up to 3 devices at once</B>. Signing in on another device signs out the one you've used least recently, and that device
              is told why. You can see your devices and sign any of them out in Settings → Account → Devices.
            </>,
          ]}
        />
      ),
    },
    {
      title: "Acceptable use",
      body: (
        <>
          <P>You agree not to use AiKhane to:</P>
          <List
            items={[
              "break the laws of Bangladesh or any law that applies to you;",
              "create or share content that sexually exploits or endangers children;",
              "harass, threaten, defame or impersonate anyone, or promote violence or hatred;",
              "create sexual, violent or hateful images, or images that show a real person in a false or harmful way;",
              "deceive people, commit fraud, or spread scams or spam;",
              "create malware, break into systems, or harm other people's devices or data;",
              "collect other people's personal information without their permission;",
              "get around usage limits, verification, payments or security, for example with multiple accounts, scripts or bots;",
              "resell, rent out or share access to AiKhane, or use it through automated means other than features we provide;",
              "reverse engineer the Service or interfere with how it runs.",
            ]}
          />
          <P>
            Requests to create images are checked automatically. We may refuse requests, remove content, and limit, suspend or close accounts that break these
            rules.
          </P>
        </>
      ),
    },
    {
      title: "AI replies",
      body: (
        <List
          items={[
            "Replies are generated automatically by artificial intelligence. They can be wrong, incomplete, out of date or inappropriate, even when they sound confident.",
            <>
              Replies are <B>not professional advice</B>. Don't rely on AiKhane for medical, legal, financial or other decisions where a mistake could cause
              harm. Check important information with a qualified person or a trusted source.
            </>,
            "You're responsible for how you use replies, including checking them before you publish, submit or act on them. Follow your school's or workplace's rules on using AI.",
            "Other people may receive similar replies to similar questions.",
          ]}
        />
      ),
    },
    {
      title: "Your content and files",
      body: (
        <List
          items={[
            "You keep ownership of the messages and files you send. Subject to these terms and the law, you may use the replies, images and files you receive.",
            "You allow us to store, process and transmit your content only as needed to run the Service: to generate replies, keep your chat history, apply limits, prevent abuse and meet legal duties.",
            <>
              Files you attach, images you create and files AiKhane makes for you are <B>deleted automatically after 15 days</B>. Download anything you want to
              keep.
            </>,
            "Don't submit content you don't have the right to share, and avoid putting sensitive information (passwords, bank details, health records) in chats.",
          ]}
        />
      ),
    },
    {
      title: "Usage limits",
      body: (
        <List
          items={[
            "Every plan, including Free, has a 5-hour limit and a weekly limit. Settings → Usage shows how much you've used and when it resets.",
            "Long chats, attached files and stronger options (such as Expert and Code) use your allowance faster. Create image and Web search also have daily limits.",
            "Guests have smaller limits. To keep AiKhane fair and running, we may change limits, features and the technology behind the Service.",
          ]}
        />
      ),
    },
    {
      title: "Plans and payment",
      body: (
        <List
          items={[
            "Paid plans are 30-day passes priced in Bangladeshi taka (BDT). You see the price before you pay.",
            "Pay with any method shown at checkout (bKash, Nagad, Rocket, bank transfer or Bangla QR), then submit the transaction ID and, if asked, the number you paid from.",
            CONFIRMATION,
            <>
              Plans <B>don't renew automatically</B>. When a pass ends, your account goes back to the free plan.
            </>,
            "Unused allowance has no cash value, can't be transferred and doesn't carry over to the next pass.",
            "If you submit false payment details, we will reject the payment and may suspend your account.",
            "We may change prices for future passes. A price change never affects a pass you've already paid for.",
          ]}
        />
      ),
    },
    {
      title: "Refunds",
      body: (
        <P>
          Refunds are covered by our <DocLink to="/refund">Refund Policy</DocLink>.
        </P>
      ),
    },
    {
      title: "Availability and changes",
      body: (
        <List
          items={[
            "We work to keep AiKhane available, but we can't promise it will always be available, uninterrupted or error-free. We may pause it for maintenance or for reasons outside our control.",
            "We may add, change or remove features. If a change significantly reduces what you paid for during an active pass, we'll extend your pass or refund you under the Refund Policy.",
          ]}
        />
      ),
    },
    {
      title: "Suspension and closing your account",
      body: (
        <List
          items={[
            <>
              You can stop using AiKhane at any time, and delete your account yourself in <B>Settings → Account → Delete account</B>. Deleting is permanent:
              your account, chats and files are erased and can't be recovered. An active plan ends with it and isn't refunded (see our{" "}
              <DocLink to="/refund">Refund Policy</DocLink>).
            </>,
            "You can sign up again at any time, with the same email or phone number, but you start with an empty account. Deleting doesn't reset your usage limits: if you verify the same phone number within 7 days, your new account continues from the usage you had already used.",
            "We may suspend or close your account if you break these terms, if the law requires it, or to protect users or the Service. Where reasonable, we'll tell you why.",
          ]}
        />
      ),
    },
    {
      title: "Disclaimers and liability",
      body: (
        <List
          items={[
            "AiKhane is provided “as is” and “as available”. As far as the law allows, we make no warranties, express or implied, including about accuracy, fitness for a particular purpose or uninterrupted use.",
            "As far as the law allows, we are not liable for indirect or consequential losses, or for lost data, profits or opportunities, arising from your use of AiKhane. Our total liability for any claim is limited to the amount you paid us in the 3 months before the claim.",
            "Nothing in these terms takes away rights you have under Bangladeshi law that can't be limited by contract, including under the Consumer Rights Protection Act, 2009.",
          ]}
        />
      ),
    },
    {
      title: "Governing law",
      body: (
        <P>
          These terms are governed by the laws of the People's Republic of Bangladesh. The courts of Dhaka have jurisdiction over any dispute, unless the law
          gives you the right to use another court. Before going to court, please contact us so we can try to sort it out.
        </P>
      ),
    },
    {
      title: "Changes to these terms",
      body: (
        <P>
          We may update these terms. We'll change the “last updated” date, and for significant changes we'll tell you in the app or by email before they take
          effect. If you keep using AiKhane after that, you accept the updated terms.
        </P>
      ),
    },
    { title: "Contact us", body: <ContactCard /> },
  ],
};

// ── Privacy Policy ──

const PRIVACY: LegalDoc = {
  slug: "privacy",
  title: "Privacy Policy",
  soft: "Privacy",
  italic: "Policy.",
  intro: (
    <P>
      This policy explains what information AiKhane collects when you use our website and apps, how we use it, who we share it with, how long we keep it and the
      choices you have.
    </P>
  ),
  summary: [
    "We collect only what we need to run AiKhane, and we never sell your information.",
    "To answer you, your messages are sent to our AI technology partners. Don't share sensitive details in chats.",
    "Guest and incognito chats aren't saved. Files and images are deleted after 15 days.",
    "Delete any chat at any time, or delete your whole account yourself in Settings. Deleting is permanent.",
  ],
  sections: [
    {
      title: "Information we collect",
      body: (
        <List
          items={[
            <>
              <B>Account details:</B> your name, email address and password. Passwords are stored only in a protected (hashed) form, never as plain text. If you
              use Continue with Google, Google shares your name, email address and profile picture with us; we never see your Google password.
            </>,
            <>
              <B>Mobile number:</B> the Bangladeshi number you verify with a one-time code.
            </>,
            <>
              <B>Conversations:</B> if you have an account, the messages you send and the replies you receive, so you can see your chat history, plus a short
              summary of long chats that helps keep replies on track. Guest chats and incognito chats aren't saved.
            </>,
            <>
              <B>Files and images:</B> files you attach, images you create with Create image, and files AiKhane makes for you, such as documents. Guests can't
              attach files.
            </>,
            <>
              <B>Usage records:</B> for each message, which option you used, how much of your limit it took, its size, how long the reply took, which tools were
              used and whether it worked. These records don't contain the text of your messages, and they keep only a scrambled (hashed) form of your IP
              address.
            </>,
            <>
              <B>Devices:</B> for each device you're signed in on, its IP address, browser and operating system, roughly where it is (city and country, worked
              out from your network, not GPS), when it signed in and when it was last active. We use this to keep your account secure and to apply the 3-device
              limit, and you can see it in Settings → Account → Devices. Your browser also keeps a random code so we can tell it why it was signed out.
            </>,
            <>
              <B>Payments:</B> the plan, amount, payment method, transaction ID and, if asked, the number you paid from. We never receive your PIN, password or
              card details.
            </>,
            <>
              <B>Preferences:</B> your theme, language and last-used option are saved in your browser, not on our servers.
            </>,
            <>
              <B>Support:</B> what you send us through Help, email or WhatsApp.
            </>,
            <>
              <B>Feedback and bug reports:</B> what you write, the rating you give if you give one, and details that help us find a problem: the page you were
              on, your browser and device, and for a reply you report, which AiKhane option answered it and whether it worked. A bug report also includes the
              conversation up to that reply, unless you untick “Include this conversation”.
            </>,
            <>
              <B>Reply ratings (👍 / 👎):</B> your rating of a reply and the reason, if you pick one, with which option answered it. Ratings don't contain the
              text of your messages.
            </>,
          ]}
        />
      ),
    },
    {
      title: "How we use it",
      body: (
        <>
          <List
            items={[
              "to provide AiKhane: create replies, save and show your chats, and run your account;",
              "to apply plan limits and usage allowances, and to confirm payments;",
              "to verify phone numbers and prevent fraud, spam and abuse of free limits, including with bot protection;",
              "to keep the Service secure, fix problems and understand overall usage so we can make it more reliable;",
              "to improve AiKhane from your feedback, bug reports and reply ratings;",
              "to reply when you contact us and send important notices about your account or these policies;",
              "to meet legal obligations.",
            ]}
          />
          <P>
            We don't use your conversations for advertising, and we <B>never sell your personal information</B>.
          </P>
        </>
      ),
    },
    {
      title: "AI partners, web search and images",
      body: (
        <>
          <P>
            To generate a reply, the text of your conversation (and any files you attach) is sent securely to the AI technology partners that power AiKhane.
            They process it to produce the reply, under their own terms and privacy commitments. Some partners may keep data for a limited time for safety and
            abuse monitoring, and some may use it to improve their services.
          </P>
          <List
            items={[
              <>
                <B>Web search:</B> when it's on, a search query based on your message is sent to web search services to find current information.
              </>,
              <>
                <B>Create image:</B> your description is checked by an automatic safety filter and sent to our image partner to make the picture.
              </>,
            ]}
          />
          <P>
            For this reason, <B>please don't share passwords, financial details or other sensitive personal information in your chats</B>.
          </P>
        </>
      ),
    },
    {
      title: "Who we share information with",
      body: (
        <>
          <P>We share information only as needed to run AiKhane:</P>
          <List
            items={[
              "AI technology partners and web search services, as described above;",
              "hosting, database, file storage, security and bot-protection providers that run or protect our systems;",
              "the SMS provider that delivers your one-time code (your mobile number and the code);",
              "Google, if you choose Continue with Google, to confirm your sign-in;",
              "authorities, when the law requires it or to protect the rights and safety of our users and others;",
              "a buyer or successor if AiKhane is merged, acquired or reorganised, under the same protections.",
            ]}
          />
          <P>We don't sell or rent your personal information to anyone.</P>
        </>
      ),
    },
    {
      title: "Cookies and local storage",
      body: (
        <P>
          We use a small number of essential cookies to keep you signed in, protect sign-in and complete Continue with Google safely. Your preferences (theme,
          language and last-used option) are kept in your browser's local storage. We don't use advertising or third-party tracking cookies.
        </P>
      ),
    },
    {
      title: "How long we keep information",
      body: (
        <List
          items={[
            "Account details and saved chats: while your account is open. You can delete any chat at any time, and it's removed from your history.",
            "Files and images: deleted automatically 15 days after they're uploaded or created.",
            "Incognito chats: never saved. Files attached to them are deleted as soon as the reply is done.",
            "Guest chats: never saved. The temporary guest account we use to apply guest limits is deleted after 30 days, unless it's still in use.",
            "One-time codes and expired sign-in sessions: deleted regularly.",
            "Devices: kept while you're signed in on them, and deleted when that device signs out, is signed out, or its sign-in expires. A note saying why a device was signed out waits up to 30 days for that device, then is deleted.",
            <>
              <B>When you delete your account</B> (Settings → Account → Delete account), your account details, sign-ins, chats and files are deleted
              permanently, straight away. They can't be recovered, by you or by us. You can sign up again at any time, but nothing from the old account is
              restored.
            </>,
            "Usage limits after deleting: so that deleting an account can't reset free limits, we keep a scrambled (keyed hash) form of your verified phone number and how much of your usage limits you had used, for up to 7 days. It can't be turned back into your number and holds nothing else. If a new account verifies the same number in that time, it continues from that usage; then, or after 7 days, it's deleted.",
            "Usage and payment records: kept for accounting, refunds, fraud prevention and legal requirements. After you delete your account, they're kept only under an internal ID, no longer linked to your name or email.",
            "Feedback and bug reports: kept while they help us improve AiKhane, and deleted when you delete your account. Reply ratings are kept as counts; after you delete your account, they're no longer linked to you.",
          ]}
        />
      ),
    },
    {
      title: "Security",
      body: (
        <P>
          We use encrypted connections, store passwords in hashed form, limit who on our side can access data, and protect sign-in with rate limits and bot
          protection. No system is perfectly secure, so please use a strong password that you don't use anywhere else.
        </P>
      ),
    },
    {
      title: "Your choices and rights",
      body: (
        <>
          <List
            items={[
              "See and update your account details, and see your plan and usage, in Settings.",
              "Delete any of your chats in the app, or use an incognito chat when you don't want a chat saved.",
              "Delete your account yourself, at any time, in Settings → Account → Delete account. It's permanent.",
              "Ask us for a copy of your information, or to correct it, by contacting us.",
            ]}
          />
          <P>We reply to requests within 30 days.</P>
        </>
      ),
    },
    {
      title: "Children",
      body: (
        <P>
          AiKhane is not meant for children under 13, and we don't knowingly collect their information. If you believe a child under 13 has given us
          information, contact us and we'll delete it.
        </P>
      ),
    },
    {
      title: "Where information is processed",
      body: <P>Our service providers and AI technology partners may store or process information outside Bangladesh. We choose providers that protect it.</P>,
    },
    {
      title: "Changes to this policy",
      body: (
        <P>
          We may update this policy. We'll change the “last updated” date, and for significant changes we'll tell you in the app or by email before they take
          effect.
        </P>
      ),
    },
    { title: "Contact us", body: <ContactCard /> },
  ],
};

// ── Refund Policy ──

const REFUND: LegalDoc = {
  slug: "refund",
  title: "Refund Policy",
  soft: "Refund",
  italic: "Policy.",
  intro: (
    <P>
      AiKhane plans are 30-day passes that you pay for once, by bKash, Nagad, Rocket, bank transfer or Bangla QR. This policy explains how payments are
      confirmed and when you can get your money back. It's part of our <DocLink to="/terms">Terms of Service</DocLink>.
    </P>
  ),
  summary: [
    "Payments are checked by hand and usually confirmed within 1 to 6 hours.",
    "Paid twice, paid too much, or we couldn't start your plan? You get the money back within 24 hours.",
    "Changed your mind? Full refund within 24 hours of your plan starting, if you've sent 5 messages or fewer.",
    "Approved refunds go back to the wallet or bank you paid from within 3 working days.",
  ],
  sections: [
    {
      title: "How payments are confirmed",
      body: (
        <List
          items={[
            "After you pay, submit your transaction ID (and, if asked, the number you paid from) on the Upgrade page.",
            CONFIRMATION,
            "You can see whether your payment is waiting, confirmed or rejected on the Upgrade page.",
          ]}
        />
      ),
    },
    {
      title: "If we can't confirm your payment",
      body: (
        <List
          items={[
            "If we can't find a matching payment (for example a wrong transaction ID or amount), we reject the request and no plan starts. Contact us if you think this is a mistake.",
            "If we received your money but can't start your plan (for example, the plan is no longer offered), we refund the full amount.",
          ]}
        />
      ),
    },
    {
      title: "Wrong or duplicate payments",
      body: (
        <List
          items={[
            "If you paid twice for the same pass, or more than the plan price, we refund the extra amount.",
            "If you paid less than the plan price, we either refund what you sent or start the plan once you pay the difference, as you prefer.",
          ]}
        />
      ),
    },
    {
      title: "After your plan starts",
      body: (
        <>
          <P>Access starts as soon as we confirm your payment, so active passes are generally not refundable. The exceptions:</P>
          <List
            items={[
              <>
                <B>Changed your mind:</B> if you ask within 24 hours of your plan starting and have sent no more than 5 messages on it, we refund the full
                amount.
              </>,
              <>
                <B>Outages:</B> if AiKhane is unavailable for more than 72 hours in total during your pass because of a problem on our side, we extend your pass
                by the lost time or refund the unused days, whichever you prefer.
              </>,
              <>
                <B>Removed features:</B> if we remove a main feature of your plan during an active pass, we refund the unused days.
              </>,
            ]}
          />
        </>
      ),
    },
    {
      title: "Usage allowances",
      body: (
        <P>The usage allowance included in a plan has no cash value and isn't refunded separately. Unused allowance doesn't carry over to the next pass.</P>
      ),
    },
    {
      title: "If you delete your account",
      body: (
        <List
          items={[
            "Deleting your account ends any active plan straight away, and the remaining days aren't refunded.",
            "If a payment of yours is still waiting to be confirmed, contact us before deleting your account, so we can refund it or start your plan.",
          ]}
        />
      ),
    },
    {
      title: "Accounts closed for breaking the rules",
      body: (
        <P>
          If we suspend or close your account because you broke our <DocLink to="/terms">Terms of Service</DocLink>, the remaining time on your pass isn't
          refunded.
        </P>
      ),
    },
    {
      title: "How to ask for a refund",
      body: (
        <>
          <P>Contact us by email or WhatsApp within 7 days of the payment (or of the outage), and include:</P>
          <List
            items={[
              "the email address of your AiKhane account;",
              "the plan and the payment method;",
              "the transaction ID, and the number or account you paid from.",
            ]}
          />
          <P>We reply within 3 working days.</P>
        </>
      ),
    },
    {
      title: "How refunds are paid",
      body: (
        <List
          items={[
            "Approved refunds go back to the same mobile wallet or bank account you paid from, within 7 working days.",
            "We refund the amount we received. We can't refund fees charged by your bank or mobile wallet.",
          ]}
        />
      ),
    },
    {
      title: "Cancelling",
      body: <P>Plans don't renew automatically, so there's nothing to cancel. Your plan simply ends after 30 days.</P>,
    },
    { title: "Contact us", body: <ContactCard /> },
  ],
};

const DOCS: Record<Slug, LegalDoc> = { terms: TERMS, privacy: PRIVACY, refund: REFUND };

export function LegalPage({ slug }: { slug: Slug }) {
  const { t, lang } = useI18n();
  const doc = DOCS[slug];
  useDocumentTitle(`${doc.title} · AiKhane`);
  // Start each document at the top. Braces matter: newer browsers return a Promise from scrollTo,
  // and React treats an effect's return value as its cleanup function.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [slug]);

  const tabs: Array<[Slug, string]> = [
    ["terms", t("terms")],
    ["privacy", t("privacy")],
    ["refund", t("refundPolicy")],
  ];

  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto grid max-w-6xl gap-10 px-4 py-12 md:px-8 md:py-16 lg:grid-cols-[15rem_1fr] lg:gap-16">
        {/* Left: the three documents, then this document's sections. */}
        <aside className="flex flex-col gap-8 lg:sticky lg:top-24 lg:self-start">
          <nav aria-label={t("legal")} className="flex flex-col gap-1">
            <Label className="mb-2 text-muted">{t("legal")}</Label>
            {tabs.map(([s, label]) => (
              <Link
                key={s}
                to={`/${s}`}
                aria-current={s === slug ? "page" : undefined}
                className={cx("border-l-2 py-1.5 pl-3 text-sm", s === slug ? "border-red text-ink" : "border-transparent text-ink-2 hover:text-ink")}
              >
                {label}
              </Link>
            ))}
          </nav>
          <nav aria-label="On this page" className="hidden flex-col gap-1 lg:flex">
            <Label className="mb-2 text-muted">On this page</Label>
            {doc.sections.map((s, i) => (
              <a key={s.title} href={`#s${i + 1}`} className="py-1 text-sm text-ink-2 hover:text-red">
                {s.title}
              </a>
            ))}
          </nav>
        </aside>

        <article className="flex max-w-3xl min-w-0 flex-col gap-10">
          <header className="flex flex-col gap-6">
            <span className="caps text-red">
              {t("legal")} · Last updated {LEGAL_UPDATED}
            </span>
            <Headline soft={doc.soft} italic={doc.italic} size="lg" />
            {lang === "bn" && (
              <p className="border-l-2 border-red pl-3 text-sm text-ink-2">
                এই নীতিমালা ইংরেজিতে লেখা। কোনো অংশ বুঝতে সমস্যা হলে ইমেইল বা হোয়াটসঅ্যাপে আমাদের জানাও।
              </p>
            )}
            <div className="flex flex-col gap-4 text-lg leading-relaxed text-ink-2">{doc.intro}</div>
            {/* The short version, clearly marked as a summary. */}
            <section aria-label="At a glance" className="flex flex-col gap-4 border border-line-strong bg-surface p-5 md:p-6">
              <Label className="text-ink">At a glance</Label>
              <ul className="flex flex-col gap-3">
                {doc.summary.map((line, i) => (
                  <li key={i} className="flex gap-3 text-ink">
                    <Icon name="check" size={2} className="mt-1.5 shrink-0 text-red" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted">A short summary to help you. The full text below is what applies.</p>
            </section>
          </header>

          {doc.sections.map((s, i) => (
            <section key={s.title} id={`s${i + 1}`} className="flex scroll-mt-20 flex-col gap-4 border-t border-line pt-6">
              <h2 className="flex items-baseline gap-4 font-serif text-3xl leading-tight">
                <span className="font-pixel text-[16px] text-red">{String(i + 1).padStart(2, "0")}</span>
                {s.title}
              </h2>
              <div className="flex flex-col gap-4 leading-7 text-ink-2">{s.body}</div>
            </section>
          ))}
        </article>
      </main>
      <SiteFooter />
    </div>
  );
}
