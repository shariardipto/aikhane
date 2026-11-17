import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  History,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  MessageSquareHeart,
  LogOut,
  Menu,
  Monitor,
  Moon,
  ScrollText,
  Sparkles,
  Sun,
  Tags,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router";
import { BRAND } from "@repo/shared";
import type { AdminMe } from "../../shared/types.ts";
import { api, queryClient } from "../lib/api.ts";
import { cx } from "./ui.tsx";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, badge: "alerts" as const },
  { to: "/providers", label: "Providers & keys", icon: KeyRound },
  { to: "/models", label: "Models", icon: Boxes },
  { to: "/plans", label: "Plans", icon: Tags },
  { to: "/users", label: "Users", icon: Users },
  { to: "/payments", label: "Payments", icon: Wallet, badge: "payments" as const, end: true },
  { to: "/payments/setup", label: "Payment setup", icon: Landmark },
  { to: "/tools", label: "Chat tools", icon: Sparkles },
  { to: "/support", label: "Support", icon: LifeBuoy, badge: "support" as const },
  { to: "/feedback", label: "Feedback", icon: MessageSquareHeart, badge: "feedback" as const },
  { to: "/logs", label: "Request logs", icon: ScrollText },
  { to: "/audit", label: "Audit log", icon: History },
];

type Theme = "system" | "light" | "dark";
function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const t = localStorage.getItem("admin-theme");
      return t === "light" || t === "dark" ? t : "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("admin-theme", theme);
    } catch {
      // private mode: theme just won't be remembered
    }
  }, [theme]);
  const next = () => setTheme((t) => (t === "system" ? "light" : t === "light" ? "dark" : "system"));
  return [theme, next];
}

export function Layout({ me, children }: { me: AdminMe; children: ReactNode }) {
  const [theme, nextTheme] = useTheme();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    const dialog = menuRef.current;
    if (!dialog || !open) return;
    dialog.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
      desktop.removeEventListener("change", closeOnDesktop);
    };
  }, [open]);
  const section =
    [...NAV].reverse().find((item) => (item.to === "/" ? location.pathname === "/" : location.pathname.startsWith(item.to)))?.label ?? "Admin panel";

  const pending = useQuery({
    queryKey: ["payments", "pending-count"],
    queryFn: () => api<{ counts: Record<string, number> }>("/api/admin/payments?status=PENDING"),
    refetchInterval: 60_000,
  });
  const pendingCount = pending.data?.counts.PENDING ?? 0;
  // Open alerts nobody has marked as seen (info-only alerts don't count).
  const alerts = useQuery({
    queryKey: ["analytics", "alert-count"],
    queryFn: () => api<{ critical: number; warning: number }>("/api/admin/analytics/alerts/count"),
    refetchInterval: 60_000,
  });
  const alertCount = (alerts.data?.critical ?? 0) + (alerts.data?.warning ?? 0);
  // Contact-form messages nobody has closed yet.
  const support = useQuery({
    queryKey: ["support", "open-count"],
    queryFn: () => api<{ counts: Record<string, number> }>("/api/admin/support/messages?status=OPEN"),
    refetchInterval: 60_000,
  });
  const openSupport = support.data?.counts.OPEN ?? 0;
  // Feedback and bug reports nobody has looked at yet.
  const feedback = useQuery({
    queryKey: ["feedback", "summary"],
    queryFn: () => api<{ new: Record<string, number> }>("/api/admin/feedback/summary"),
    refetchInterval: 60_000,
  });
  const newFeedback = (feedback.data?.new.FEEDBACK ?? 0) + (feedback.data?.new.BUG ?? 0);

  const signOut = async () => {
    await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" });
    queryClient.clear();
    window.location.href = "/";
  };

  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;

  const sidebar = (
    <nav className="admin-nav flex h-full flex-col gap-1 p-3" aria-label="Admin sections">
      <div className="mb-4 px-2 pt-1">
        <div className="text-sm font-semibold text-ink">{BRAND.name}</div>
        <div className="text-xs text-ink-2">Admin panel</div>
      </div>
      {NAV.map(({ to, label, icon: Icon, end, badge }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cx(
              "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
              isActive ? "bg-accent-wash font-medium text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )
          }
        >
          <Icon className="size-4" aria-hidden />
          <span className="flex-1">{label}</span>
          {badge === "alerts" && alertCount > 0 && (
            <span
              className={cx("rounded-full px-1.5 text-xs font-semibold text-white tabular", alerts.data?.critical ? "bg-critical" : "bg-serious")}
              aria-label={`${alertCount} unseen ${alerts.data?.critical ? "critical " : ""}alerts`}
              title={`${alerts.data?.critical ?? 0} critical, ${alerts.data?.warning ?? 0} warning`}
            >
              {alertCount}
            </span>
          )}
          {badge === "support" && openSupport > 0 && (
            <span className="rounded-full bg-ink px-1.5 text-xs font-semibold text-page tabular" aria-label={`${openSupport} open`}>
              {openSupport}
            </span>
          )}
          {badge === "feedback" && newFeedback > 0 && (
            <span
              className="rounded-full bg-ink px-1.5 text-xs font-semibold text-page tabular"
              aria-label={`${newFeedback} new`}
              title={`${feedback.data?.new.BUG ?? 0} bug reports, ${feedback.data?.new.FEEDBACK ?? 0} feedback`}
            >
              {newFeedback}
            </span>
          )}
          {badge === "payments" && pendingCount > 0 && (
            <span className="rounded-full bg-ink px-1.5 text-xs font-semibold text-page tabular" aria-label={`${pendingCount} pending`}>
              {pendingCount}
            </span>
          )}
        </NavLink>
      ))}
      <div className="mt-auto flex flex-col gap-1 border-t border-line pt-3">
        <div className="truncate px-2.5 pb-1 text-xs text-ink-2" title={me.email}>
          {me.email}
        </div>
        <button onClick={nextTheme} className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink">
          <ThemeIcon className="size-4" aria-hidden /> Theme: {theme}
        </button>
        <button onClick={signOut} className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink">
          <LogOut className="size-4" aria-hidden /> Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-dvh border-r border-line bg-surface md:block">{sidebar}</aside>

      <div className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2 md:hidden">
        <div className="min-w-0">
          <span className="text-xs text-ink-2">{BRAND.name} admin</span>
          <div className="truncate text-sm font-semibold">{section}</div>
        </div>
        <button
          onClick={() => setOpen(true)}
          aria-label="Open menu"
          aria-expanded={open}
          aria-controls="admin-mobile-menu"
          className="grid size-11 shrink-0 place-items-center rounded-md text-ink-2 hover:bg-surface-2"
        >
          <Menu className="size-5" />
        </button>
      </div>
      <dialog
        ref={menuRef}
        id="admin-mobile-menu"
        aria-label="Admin navigation"
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === menuRef.current) setOpen(false);
        }}
        className="admin-mobile-menu fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-[min(88vw,320px)] max-w-none border-0 bg-surface p-0 text-ink md:hidden"
      >
        <div className="relative min-h-full">
          <button
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            className="absolute top-2 right-2 grid size-11 place-items-center rounded-md text-ink-2 hover:bg-surface-2"
          >
            <X className="size-5" />
          </button>
          {sidebar}
        </div>
      </dialog>

      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
