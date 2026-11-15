import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ModelInfo } from "@repo/shared";
import { useI18n } from "../lib/i18n.tsx";
import { Icon, type IconName } from "./pixel.tsx";
import { cx } from "./ui.tsx";

const PANEL = "w-[min(22rem,calc(100vw-2rem))] border border-line-strong bg-page shadow-[6px_6px_0_var(--line)]";

/** The Code effort (Code workspace only) has its own sign. */
const iconOf = (m: ModelInfo): IconName => (m.id === "code" ? "code" : "bolt");

/**
 * The model picker in the message box, opening upward: the efforts (Fast, Smart, Expert; in the Code
 * workspace also Code). Locked ones stay visible with a lock and a reason; one with nothing to answer
 * it yet shows "Not available yet" and can't be picked.
 */
export function ModelPicker({
  models,
  value,
  onChange,
  onLocked,
  lockedNote,
  isGuest,
}: {
  models: ModelInfo[];
  value: string | null;
  onChange: (id: string) => void;
  onLocked: (m: ModelInfo) => void;
  /** A locked model's own reason ("Max only"); otherwise "Sign up free to use" / "Upgrade to use". */
  lockedNote?: (m: ModelInfo) => string | undefined;
  isGuest: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const current = models.find((m) => m.id === value);
  // The efforts, and in the Code workspace the Code effort (listed by the API only there).
  const main = models.filter((m) => m.menu === "MAIN" || m.id === "code");

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  // Keyboard users land on the chosen item (or the first).
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    (list?.querySelector<HTMLElement>("[aria-checked='true']") ?? list?.querySelector<HTMLElement>("[role^='menuitem']"))?.focus();
  }, [open]);

  const pick = (m: ModelInfo) => {
    if (m.unavailable && !m.locked) return;
    setOpen(false);
    triggerRef.current?.focus();
    if (m.locked) onLocked(m);
    else onChange(m.id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  };

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cx(
          "caps inline-flex h-9 max-w-[min(18rem,60vw)] items-center gap-2 border px-2.5 text-ink-2 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-red",
          open ? "border-line-strong bg-sunken text-ink" : "border-transparent",
        )}
      >
        <Icon name={current ? iconOf(current) : "bolt"} size={2} className="shrink-0" />
        <span className="truncate">{current?.name ?? t("model")}</span>
        <Icon name="chevron" size={1.5} className={cx("shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div ref={listRef} onKeyDown={onKeyDown} role="menu" aria-label={t("model")} className={cx(PANEL, "absolute bottom-11 left-0 z-30")}>
          {main.map((m) => (
            <ModelRow
              key={m.id}
              m={m}
              selected={m.id === value}
              lockedNote={lockedNote?.(m) ?? (isGuest ? t("signUpToUse") : t("upgradeToUse"))}
              unavailableNote={t("notAvailableYet")}
              onPick={() => pick(m)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ModelRow({
  m,
  selected,
  lockedNote,
  unavailableNote,
  onPick,
}: {
  m: ModelInfo;
  selected: boolean;
  lockedNote: string;
  unavailableNote: string;
  onPick: () => void;
}) {
  // Locked comes first: it says how to get it. Not available (nothing assigned yet) can't be picked at all.
  const unavailable = !m.locked && Boolean(m.unavailable);
  const dim = m.locked || unavailable;
  return (
    <button
      role="menuitemradio"
      aria-checked={selected}
      aria-disabled={dim}
      onClick={onPick}
      className={cx(
        "flex w-full items-start gap-3 border-b border-line px-3 py-3 text-left last:border-b-0 hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none",
        selected && "bg-sunken",
      )}
    >
      <span className={cx("mt-0.5", dim ? "text-muted" : "text-ink")}>
        <Icon name={m.locked ? "lock" : iconOf(m)} size={2} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cx("font-serif text-lg leading-none", dim && "text-ink-2")}>{m.name}</span>
        {m.description && <span className="text-xs text-ink-2">{m.description}</span>}
        {m.locked && <span className="caps mt-1 text-red">{lockedNote} →</span>}
        {unavailable && <span className="caps mt-1 text-muted">{unavailableNote}</span>}
      </span>
      {selected && <Icon name="check" size={2} className="mt-1 text-ink" />}
    </button>
  );
}
