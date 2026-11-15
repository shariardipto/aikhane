import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { DeviceNotices } from "./components/DeviceNotices.tsx";
import { SearchChats } from "./components/SearchChats.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { IconButton } from "./components/ui.tsx";
import { useGuestState, useSyncedLanguage } from "./lib/queries.ts";
import { useDocumentTitle } from "./lib/title.ts";
import { AuthPage, VerifyPhonePage } from "./pages/Auth.tsx";

// Loaded when first opened, so the home page and sign-in download only what they need
// (the chat page brings the Markdown and code-highlighting libraries).
const Chat = lazy(() => import("./pages/Chat.tsx").then((m) => ({ default: m.Chat })));
// The About page loads only when opened, so the chat (the home page) doesn't download it.
const Home = lazy(() => import("./pages/Home.tsx").then((m) => ({ default: m.Home })));
// "Connect to VS Code" (the AiKhane extension opens it): see pages/ConnectEditor.tsx.
const ConnectEditor = lazy(() => import("./pages/ConnectEditor.tsx").then((m) => ({ default: m.ConnectEditor })));
const Upgrade = lazy(() => import("./pages/Upgrade.tsx").then((m) => ({ default: m.Upgrade })));
const Settings = lazy(() => import("./pages/Settings.tsx").then((m) => ({ default: m.Settings })));
const Support = lazy(() => import("./pages/Support.tsx").then((m) => ({ default: m.Support })));
const LegalPage = lazy(() => import("./pages/Legal.tsx").then((m) => ({ default: m.LegalPage })));

/** Sidebar + main column. On phones the sidebar slides in as a drawer. */
function Shell() {
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const location = useLocation();
  useEffect(() => setOpen(false), [location.pathname]);
  // Ctrl+K (⌘K on a Mac) opens Search chats from anywhere, for accounts (guests have no saved chats to search).
  const { loading, isGuest } = useGuestState();
  const canSearch = !loading && !isGuest;
  useEffect(() => {
    if (!canSearch) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canSearch]);
  useDocumentTitle("AiKhane");
  useSyncedLanguage(); // a signed-in user's language follows them to this device
  const openMenu = () => setOpen(true);

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="hidden w-72 shrink-0 border-r border-line md:block">
        <Sidebar onSearch={() => setSearching(true)} />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[85vw] max-w-80 border-r border-line-strong">
            <Sidebar
              onNavigate={() => setOpen(false)}
              onSearch={() => {
                setOpen(false);
                setSearching(true);
              }}
            />
            <IconButton icon="close" label="Close menu" onClick={() => setOpen(false)} className="absolute top-3 -right-11 bg-page" />
          </aside>
        </div>
      )}
      <SearchChats open={searching} onClose={() => setSearching(false)} />
      <DeviceNotices />
      <main className="min-w-0 flex-1">
        <Suspense fallback={null}>
          <Routes>
            {/* One Chat per workspace: switching between Chat and Code starts fresh. The chat is the home page. */}
            <Route path="/" element={<Chat key="chat" mode="chat" onOpenMenu={openMenu} />} />
            <Route path="/chat" element={<Navigate to="/" replace />} />
            <Route path="/c/:id" element={<Chat key="chat" mode="chat" onOpenMenu={openMenu} />} />
            <Route path="/code" element={<Chat key="code" mode="code" onOpenMenu={openMenu} />} />
            <Route path="/code/:id" element={<Chat key="code" mode="code" onOpenMenu={openMenu} />} />
            <Route path="/upgrade" element={<Upgrade onOpenMenu={openMenu} />} />
            <Route path="/settings/:tab?" element={<Settings onOpenMenu={openMenu} />} />
            <Route path="/support" element={<Support onOpenMenu={openMenu} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

/** An incognito chat: the whole window, no sidebar; only × leads out (like Claude's). */
function IncognitoPage() {
  useDocumentTitle("Incognito · AiKhane");
  return (
    <div className="h-dvh">
      <Chat key="incognito" mode="chat" incognito onOpenMenu={() => {}} />
    </div>
  );
}

/**
 * The chat is the home page ("/": a new chat, for guests too; /c/:id a saved chat); the Code workspace is at
 * /code and /code/:id. Public pages: the intro at /about (/home leads there) and the legal pages.
 */
export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/about" element={<Home />} />
          <Route path="/home" element={<Navigate to="/about" replace />} />
          <Route path="/terms" element={<LegalPage slug="terms" />} />
          <Route path="/privacy" element={<LegalPage slug="privacy" />} />
          <Route path="/refund" element={<LegalPage slug="refund" />} />
          <Route path="/signin" element={<AuthPage mode="signin" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="/verify-phone" element={<VerifyPhonePage />} />
          <Route path="/connect/vscode" element={<ConnectEditor />} />
          <Route path="/incognito" element={<IncognitoPage />} />
          <Route path="/*" element={<Shell />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
