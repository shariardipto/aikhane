import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import type { ChatMode, ConversationSummary } from "@repo/shared";
import { api } from "../lib/api.ts";
import { authClient } from "../lib/auth.ts";
import { dayBucket } from "../lib/format.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useConversations, useGuestState, useIsTopPlan, useMe, useSetLanguage } from "../lib/queries.ts";
import { Logo } from "./Logo.tsx";
import { BugReportDialog, FeedbackDialog } from "./FeedbackDialogs.tsx";
import { Icon, type IconName } from "./pixel.tsx";
import { Button, cx, IconButton, Label, useToast } from "./ui.tsx";

/** /code and /code/:id are the Code workspace; everything else in the app belongs to Chat. */
export const modeOfPath = (pathname: string): ChatMode | null =>
  pathname === "/code" || pathname.startsWith("/code/") ? "code" : pathname === "/" || pathname.startsWith("/c/") ? "chat" : null;
export const chatPath = (mode: ChatMode, id?: string) => (mode === "code" ? (id ? `/code/${id}` : "/code") : id ? `/c/${id}` : "/");

/** The workspace shown in the sidebar: the current page's, or the last one used (on Settings, Upgrade…). */
function useWorkspace(): ChatMode {
  const { pathname } = useLocation();
  const [last, setLast] = useState<ChatMode>(() => {
    try {
      return localStorage.getItem("ak-mode") === "code" ? "code" : "chat";
    } catch {
      return "chat";
    }
  });
  const here = modeOfPath(pathname);
  useEffect(() => {
    if (!here) return;
    setLast(here);
    try {
      localStorage.setItem("ak-mode", here);
    } catch {
      // not remembered
    }
  }, [here]);
  return here ?? last;
}

export function Sidebar({ onNavigate, onSearch }: { onNavigate?: () => void; onSearch?: () => void }) {
  const { t, lang } = useI18n();
  const setLanguage = useSetLanguage();
  const navigate = useNavigate();
  const me = useMe();
  const mode = useWorkspace();
  const conversations = useConversations(mode);
  const { loading, isGuest } = useGuestState();
  // On the top plan there's nothing to upgrade to (the menu's "Upgrade plan" goes too).
  const topPlan = useIsTopPlan();
  // The red Upgrade button is only for Free users (no pass); paid plans upgrade from the menu or Usage.
  const onFree = Boolean(me.data) && !me.data!.plan.endsAt;
  const go = (to: string) => {
    navigate(to);
    onNavigate?.();
  };

  const groups = {
    pinned: [] as ConversationSummary[],
    today: [] as ConversationSummary[],
    yesterday: [] as ConversationSummary[],
    earlier: [] as ConversationSummary[],
  };
  for (const c of conversations.data ?? []) groups[c.pinned ? "pinned" : dayBucket(c.updatedAt)].push(c);

  return (
    <nav className="dot-grid flex h-full flex-col bg-page" aria-label={t("chats")}>
      {/* Same height as the chat's top bar, so the two header rules run as one line. */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <Link to="/" onClick={onNavigate} aria-label={t("newChat")}>
          <Logo />
        </Link>
        <WorkspaceSwitch mode={mode} onPick={(m) => go(chatPath(m))} />
      </div>

      <div className="px-4 pt-4">
        <Button variant="outline" block icon={mode === "code" ? "code" : "plus"} onClick={() => go(chatPath(mode))} className="justify-start">
          {mode === "code" ? t("newCodeChat") : t("newChat")}
        </Button>
        {/* Guests have no saved chats to search. */}
        {onSearch && !loading && !isGuest && (
          <Button variant="outline" block icon="search" onClick={onSearch} className="mt-2 justify-start">
            {t("searchChats")}
          </Button>
        )}
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {loading || (!isGuest && conversations.isPending) ? null : isGuest ? (
          // Guest chats are never stored, so there is no history to list.
          <p className="px-2 py-6 text-sm text-muted">{t("guestNoHistory")}</p>
        ) : (conversations.data?.length ?? 0) === 0 ? (
          <p className="px-2 py-6 text-sm text-muted">{mode === "code" ? t("codeChatsEmpty") : t("chatsEmpty")}</p>
        ) : (
          (["pinned", "today", "yesterday", "earlier"] as const).map(
            (bucket) =>
              groups[bucket].length > 0 && (
                <section key={bucket} className="mb-4">
                  <Label as="h2" className="px-2 pb-1.5 text-muted">
                    {t(bucket)}
                  </Label>
                  <ul>
                    {groups[bucket].map((c) => (
                      <ConversationItem key={c.id} c={c} mode={mode} onNavigate={onNavigate} />
                    ))}
                  </ul>
                </section>
              ),
          )
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-line bg-page p-4">
        {loading ? (
          // The account row's height, so nothing jumps when it appears.
          <div className="h-10" aria-hidden />
        ) : isGuest ? (
          // Guests: the two ways in as buttons, then About and the language in one quiet row.
          <div className="flex flex-col gap-3">
            <p className="text-xs text-ink-2">{t("guestChatsNote")}</p>
            <div className="flex flex-col gap-2">
              <Button arrow onClick={() => go("/signup")}>
                {t("signUpFree")}
              </Button>
              <Button variant="outline" block onClick={() => go("/signin")}>
                {t("signIn")}
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Link
                to="/about"
                onClick={onNavigate}
                className="caps inline-flex items-center gap-2 text-muted hover:text-red hover:[&_[data-accent]]:fill-black"
              >
                <Icon name="logo" size={2} />
                {t("aboutShort")}
              </Link>
              <button
                onClick={() => setLanguage(lang === "en" ? "bn" : "en")}
                className="caps inline-flex items-center gap-2 text-muted hover:text-red"
                aria-label={t("language")}
              >
                <Icon name="globe" size={2} />
                {lang === "en" ? "বাংলা" : "EN"}
              </button>
            </div>
          </div>
        ) : (
          <ProfileMenu
            name={me.data?.user.name ?? ""}
            plan={me.data?.plan.name ?? ""}
            canUpgrade={!topPlan}
            onGo={go}
            upgrade={
              onFree ? (
                <NavLink to="/upgrade" onClick={onNavigate} className="caps mr-2 shrink-0 border border-red px-2 py-1 text-red hover:bg-red hover:text-white">
                  {t("upgrade")}
                </NavLink>
              ) : null
            }
          />
        )}
      </div>
    </nav>
  );
}

/**
 * Chat | Code: two pixel icons in a square outlined tray, the current one filled (names in the tooltip and for
 * screen readers). Both workspaces are open to everyone; only the Code effort inside Code is Max-only.
 */
function WorkspaceSwitch({ mode, onPick }: { mode: ChatMode; onPick: (m: ChatMode) => void }) {
  const { t } = useI18n();
  const tabs: Array<{ id: ChatMode; label: string; icon: IconName }> = [
    { id: "chat", label: t("modeChat"), icon: "chats" },
    { id: "code", label: t("modeCode"), icon: "code" },
  ];
  return (
    <div className="inline-flex gap-0.5 border border-line-strong p-0.5" role="radiogroup" aria-label={t("workspace")}>
      {tabs.map((tab) => {
        const on = mode === tab.id;
        return (
          <button
            key={tab.id}
            role="radio"
            aria-checked={on}
            aria-label={tab.label}
            title={tab.label}
            onClick={() => onPick(tab.id)}
            className={cx(
              "inline-flex h-8 w-10 items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-red",
              on ? "bg-ink text-page" : "text-ink-2 hover:bg-sunken hover:text-red",
            )}
          >
            <Icon name={tab.icon} size={2} />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The account row: the person icon, the name and plan, and a chevron (red on hover), across the sidebar's width (Free users
 * also get the Upgrade pill). Opens Settings, Usage, Upgrade plan, Support, Learn more › (About AiKhane, Terms,
 * Privacy, Refund) and Sign out above it.
 */
function ProfileMenu({
  name,
  plan,
  canUpgrade,
  onGo,
  upgrade,
}: {
  name: string;
  plan: string;
  canUpgrade: boolean;
  onGo: (to: string) => void;
  upgrade?: ReactNode;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState(false);
  /** "Learn more" open: beside the menu on computers, in place on phones. */
  const [learnOpen, setLearnOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const learnRef = useRef<HTMLButtonElement>(null);
  const learnMenuRef = useRef<HTMLDivElement>(null);
  /** Computers with a mouse open "Learn more" on hover. */
  const flyout = () => window.matchMedia("(hover: hover) and (min-width: 768px)").matches;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const signOut = async () => {
    await authClient.signOut();
    qc.clear();
    navigate("/", { replace: true });
  };
  const items: Array<{ label: string; icon: IconName; run: () => void }> = [
    { label: t("settings"), icon: "gear", run: () => onGo("/settings") },
    { label: t("usage"), icon: "clock", run: () => onGo("/settings/usage") },
    ...(canUpgrade ? [{ label: t("upgradePlan"), icon: "crown" as const, run: () => onGo("/upgrade") }] : []),
    { label: t("supportNav"), icon: "heart", run: () => onGo("/support") },
    { label: t("feedbackNav"), icon: "chat", run: () => setFeedback(true) },
  ];
  const learn: Array<{ label: string; icon: IconName; run: () => void }> = [
    { label: t("aboutNav"), icon: "logo", run: () => onGo("/about") },
    { label: t("terms"), icon: "file", run: () => onGo("/terms") },
    { label: t("privacy"), icon: "lock", run: () => onGo("/privacy") },
    { label: t("refundPolicy"), icon: "wallet", run: () => onGo("/refund") },
  ];
  const signOutItem: { label: string; icon: IconName; run: () => void } = { label: t("signOut"), icon: "arrowLeft", run: () => void signOut() };

  // Red on hover / keyboard focus (the logo's red eyes go black on red).
  const itemClass =
    "group flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-sunken hover:text-red hover:[&_[data-accent]]:fill-black focus-visible:bg-sunken focus-visible:text-red focus-visible:outline-none focus-visible:[&_[data-accent]]:fill-black";
  /** A 16px slot: the logo is a little wider than the 7×7 icons, so every label starts in line. */
  const slot = (icon: IconName, active = false) => (
    <span className="flex w-4 shrink-0 justify-center">
      <Icon name={icon} size={2} className={cx("text-ink-2 group-hover:text-red group-focus-visible:text-red", active && "text-red")} />
    </span>
  );
  const row = (it: { label: string; icon: IconName; run: () => void }, extra?: string) => (
    <button
      key={it.label}
      role="menuitem"
      onClick={() => {
        setOpen(false);
        it.run();
      }}
      className={cx(itemClass, extra)}
    >
      {slot(it.icon)}
      {it.label}
    </button>
  );

  return (
    <div ref={ref} className="relative -mx-2 flex items-center gap-2">
      <FeedbackDialog open={feedback} onClose={() => setFeedback(false)} />
      <button
        ref={triggerRef}
        onClick={() => {
          setOpen(!open);
          setLearnOpen(false);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("accountMenu")}
        className={cx(
          "group flex min-w-0 flex-1 items-center gap-2.5 border px-2 py-1.5 text-left text-ink hover:border-line hover:bg-sunken hover:text-red focus-visible:outline-2 focus-visible:outline-red",
          open ? "border-line bg-sunken text-red" : "border-transparent",
        )}
      >
        <Icon name="user" size={2} className="shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-sm leading-tight">{name}</span>
          <span className="caps truncate text-muted">{plan}</span>
        </span>
        {/* Free users have the Upgrade pill in this spot. */}
        {!upgrade && (
          <Icon name="chevron" size={1.5} className={cx("shrink-0 text-muted transition-transform group-hover:text-red", open ? "text-red" : "rotate-180")} />
        )}
      </button>
      {upgrade}
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("accountMenu")}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const list = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
            const i = list.indexOf(document.activeElement as HTMLElement);
            list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
          }}
          className="absolute inset-x-0 bottom-full z-30 mb-2 divide-y divide-line border border-line-strong bg-page shadow-[6px_6px_0_var(--line)]"
        >
          {items.map((it) => row(it))}
          {/* Learn more ›: About AiKhane and the legal pages. */}
          <div
            className="relative"
            onMouseEnter={() => flyout() && setLearnOpen(true)}
            onMouseLeave={() => flyout() && setLearnOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" && document.activeElement === learnRef.current) {
                e.preventDefault();
                setLearnOpen(true);
                requestAnimationFrame(() => learnMenuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus());
              } else if (e.key === "ArrowLeft" && learnOpen) {
                e.preventDefault();
                setLearnOpen(false);
                learnRef.current?.focus();
              }
            }}
          >
            <button
              ref={learnRef}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={learnOpen}
              onClick={() => setLearnOpen(flyout() || !learnOpen)}
              className={cx(itemClass, learnOpen && "bg-sunken text-red")}
            >
              {slot("globe", learnOpen)}
              <span className="flex-1">{t("learnMore")}</span>
              <Icon
                name="next"
                size={2}
                className={cx("shrink-0 text-muted transition-transform group-hover:text-red", learnOpen && "text-red max-md:rotate-90")}
              />
            </button>
            {learnOpen && (
              <div
                ref={learnMenuRef}
                role="menu"
                aria-label={t("learnMore")}
                className="divide-y divide-line border-t border-line md:absolute md:bottom-0 md:left-full md:w-56 md:border md:border-line-strong md:bg-page md:shadow-[6px_6px_0_var(--line)]"
              >
                {learn.map((it) => row(it, "max-md:pl-10"))}
              </div>
            )}
          </div>
          {row(signOutItem)}
        </div>
      )}
    </div>
  );
}

function ConversationItem({ c, mode, onNavigate }: { c: ConversationSummary; mode: ChatMode; onNavigate?: () => void }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(c.title);
  const href = chatPath(mode, c.id);
  const active = pathname === href;

  const [menu, setMenu] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const [reporting, setReporting] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rename = useMutation({
    mutationFn: (newTitle: string) => api(`/api/conversations/${c.id}`, { method: "PATCH", body: { title: newTitle } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["conversations"] }),
    onError: (e) => toast.show(e.message, "red"),
  });
  const pin = useMutation({
    mutationFn: (pinned: boolean) => api(`/api/conversations/${c.id}`, { method: "PATCH", body: { pinned } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["conversations"] }),
    onError: (e) => toast.show(e.message, "red"),
  });
  // The menu floats above the page (the chat list scrolls, which would cut it off); it closes on a click
  // elsewhere, Escape, scrolling or resizing.
  useEffect(() => {
    if (!menu) return;
    const outside = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && !moreRef.current?.contains(e.target as Node) && setMenu(null);
    const away = () => setMenu(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        moreRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [menu]);
  const openMenu = () => {
    const r = moreRef.current!.getBoundingClientRect();
    const right = window.innerWidth - r.right;
    setMenu(window.innerHeight - r.bottom < 180 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right });
  };
  const menuItems: Array<{ label: string; icon: IconName; danger?: boolean; run: () => void }> = [
    { label: c.pinned ? t("unpin") : t("pin"), icon: "pin", run: () => pin.mutate(!c.pinned) },
    { label: t("rename"), icon: "pencil", run: () => (setTitle(c.title), setEditing(true)) },
    { label: t("reportBug"), icon: "flag", run: () => setReporting(true) },
    { label: t("delete"), icon: "trash", danger: true, run: () => confirm(t("deleteConfirm")) && remove.mutate() },
  ];
  const remove = useMutation({
    mutationFn: () => api(`/api/conversations/${c.id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["conversations"] });
      if (active) navigate(chatPath(mode));
    },
    onError: (e) => toast.show(e.message, "red"),
  });

  if (editing) {
    return (
      <li className="px-1 py-0.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const v = title.trim();
            if (v && v !== c.title) rename.mutate(v);
            setEditing(false);
          }}
        >
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
            className="h-9 w-full border border-red bg-surface px-2 text-sm outline-none"
            aria-label={t("rename")}
          />
        </form>
      </li>
    );
  }

  return (
    <li className="group relative">
      <BugReportDialog target={reporting ? { conversationId: c.id } : null} onClose={() => setReporting(false)} />
      <Link
        to={href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cx(
          "flex h-9 items-center gap-2 border-l-2 pr-16 pl-2 text-sm",
          active ? "border-red bg-sunken text-ink" : "border-transparent text-ink-2 hover:bg-sunken hover:text-ink",
        )}
      >
        <span className="truncate">{c.title}</span>
      </Link>
      <div
        className={cx(
          "absolute top-0 right-0 h-9 items-center group-focus-within:flex group-hover:flex [@media(pointer:coarse)]:flex",
          menu ? "flex" : "hidden",
        )}
      >
        <IconButton
          icon="pin"
          label={c.pinned ? t("unpin") : t("pin")}
          onClick={() => pin.mutate(!c.pinned)}
          className={cx("size-8 hover:!text-red [@media(pointer:coarse)]:hidden", c.pinned && "text-red")}
        />
        <button
          ref={moreRef}
          aria-label={t("moreOptions")}
          title={t("moreOptions")}
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          onClick={() => (menu ? setMenu(null) : openMenu())}
          className={cx(
            "inline-flex size-8 shrink-0 items-center justify-center text-ink-2 hover:bg-sunken hover:text-red focus-visible:outline-2 focus-visible:outline-red",
            menu && "bg-sunken text-red",
          )}
        >
          <Icon name="more" size={1.5} />
        </button>
      </div>
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={t("moreOptions")}
            style={{ position: "fixed", top: menu.top, bottom: menu.bottom, right: menu.right }}
            className="z-50 w-44 border border-line-strong bg-page shadow-[6px_6px_0_var(--line)]"
          >
            {menuItems.map((it) => (
              <button
                key={it.label}
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  it.run();
                }}
                className={cx(
                  "group/item flex w-full items-center gap-3 border-b border-line px-3 py-2.5 text-left text-sm last:border-b-0 focus-visible:outline-none",
                  it.danger
                    ? "text-red hover:bg-red-wash focus-visible:bg-red-wash"
                    : "text-ink hover:bg-sunken hover:text-red focus-visible:bg-sunken focus-visible:text-red",
                )}
              >
                <Icon name={it.icon} size={2} className={cx("shrink-0", it.danger ? "text-red" : "text-ink-2 group-hover/item:text-red")} />
                {it.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </li>
  );
}
