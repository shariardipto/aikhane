/**
 * Search chats (sidebar button or Ctrl/⌘+K): titles and message text of the user's own chats, in Chat and
 * Code, English, Bangla and Banglish alike. Before typing it lists recent chats. ↑↓ move, Enter opens (at
 * the matching message), Esc closes. Guests have no saved chats, so it asks them to sign up.
 */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import type { ChatMode, ChatSearchResult } from "@repo/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useConversations, useHasSession, useMe } from "../lib/queries.ts";
import { Icon } from "./pixel.tsx";
import { chatPath } from "./Sidebar.tsx";
import { Button, cx } from "./ui.tsx";

interface Item {
  conversationId: string;
  title: string;
  mode: ChatMode;
  updatedAt: string;
  messageId: string | null;
  snippet: string | null;
}

/** Text with every match of the query in red. */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-transparent font-semibold text-red">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}

export function SearchChats({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { hasSession } = useHasSession();
  const me = useMe();
  const isGuest = !hasSession || Boolean(me.data?.user.isGuest);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  // Search a moment after typing stops.
  useEffect(() => {
    const id = setTimeout(() => setQuery(input.replace(/\s+/g, " ").trim()), 250);
    return () => clearTimeout(id);
  }, [input]);
  useEffect(() => {
    if (!open) {
      setInput("");
      setQuery("");
    }
  }, [open]);

  const searching = query.length >= 2;
  const results = useQuery({
    queryKey: ["chat-search", query],
    queryFn: () => api<{ results: ChatSearchResult[] }>(`/api/conversations/search?q=${encodeURIComponent(query)}`).then((r) => r.results),
    enabled: open && !isGuest && searching,
    placeholderData: keepPreviousData,
  });
  const chats = useConversations("chat");
  const code = useConversations("code");
  const recent = useMemo<Item[]>(
    () =>
      [...(chats.data ?? []), ...(code.data ?? [])]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 8)
        .map((c) => ({ conversationId: c.id, title: c.title, mode: c.mode, updatedAt: c.updatedAt, messageId: null, snippet: null })),
    [chats.data, code.data],
  );
  const items: Item[] = searching ? (results.data ?? []) : recent;
  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const openItem = (item: Item | undefined) => {
    if (!item) return;
    onClose();
    navigate(`${chatPath(item.mode, item.conversationId)}${item.messageId ? `?m=${encodeURIComponent(item.messageId)}` : ""}`);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      openItem(items[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang === "bn" ? "bn-BD" : "en-GB", { day: "numeric", month: "short" });

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 md:pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("searchChats")}
        className="flex h-full w-full flex-col bg-page md:h-auto md:max-h-[70vh] md:w-[min(640px,92vw)] md:border md:border-line-strong md:shadow-[6px_6px_0_var(--line)]"
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Icon name="search" size={2} className="shrink-0 text-ink-2" />
          <input
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            disabled={isGuest}
            className="h-14 min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-muted"
          />
          <button onClick={onClose} className="caps shrink-0 text-muted hover:text-red" aria-label={t("close")}>
            Esc
          </button>
        </div>

        {isGuest ? (
          <div className="flex flex-col items-start gap-3 px-4 py-6">
            <p className="text-sm text-ink-2">{t("searchGuest")}</p>
            <Button
              arrow
              onClick={() => {
                onClose();
                navigate("/signup");
              }}
              className="w-auto"
            >
              {t("signUpFree")}
            </Button>
          </div>
        ) : (
          <>
            <div className="caps px-4 pt-3 pb-1 text-muted">{searching ? t("searchResults") : t("searchRecent")}</div>
            <ul
              ref={list}
              role="listbox"
              aria-label={t("searchChats")}
              className={cx("min-h-0 flex-1 overflow-y-auto pb-2", results.isFetching && "opacity-80")}
            >
              {items.length === 0 ? (
                <li className="px-4 py-6 text-sm text-ink-2">
                  {searching ? (results.isPending ? t("searching") : t("searchNone", { q: query })) : t("chatsEmpty")}
                </li>
              ) : (
                items.map((item, i) => (
                  <li key={item.conversationId} data-index={i} role="option" aria-selected={i === active}>
                    <button
                      onMouseMove={() => setActive(i)}
                      onClick={() => openItem(item)}
                      className={cx("flex w-full items-start gap-3 px-4 py-2.5 text-left", i === active && "bg-sunken")}
                    >
                      <Icon name={item.mode === "code" ? "code" : "chats"} size={2} className={cx("mt-1 shrink-0", i === active ? "text-red" : "text-muted")} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate text-sm font-medium text-ink">
                            <Highlight text={item.title} query={searching ? query : ""} />
                          </span>
                          <span className="ml-auto shrink-0 text-xs text-muted">{day(item.updatedAt)}</span>
                        </span>
                        {item.snippet && (
                          <span className="line-clamp-2 text-xs leading-relaxed text-ink-2">
                            <Highlight text={item.snippet} query={query} />
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
            <div className="hidden border-t border-line px-4 py-2 text-xs text-muted md:block">{t("searchKeys")}</div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
