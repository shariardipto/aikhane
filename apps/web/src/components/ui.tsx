/** Kismet-style building blocks: sharp corners, hairlines, pixel labels, one red. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { Icon, PixelLoader, type IconName } from "./pixel.tsx";

export const cx = (...p: Array<string | false | null | undefined>) => p.filter(Boolean).join(" ");

/** Small uppercase mono label, like "THE LAST 200 M". */
export function Label({ children, className, as: As = "span" }: { children: ReactNode; className?: string; as?: "span" | "div" | "h2" | "p" }) {
  return <As className={cx("caps text-ink-2", className)}>{children}</As>;
}

/** Two-tone editorial headline: a soft gray line, then an italic line. */
/** The two-tone headline. A page's main one is the h1; section headlines below it pass as="h2". */
export function Headline({
  soft,
  italic,
  className,
  size = "lg",
  as: Tag = "h1",
}: {
  soft: string;
  italic: string;
  className?: string;
  size?: "md" | "lg" | "xl";
  as?: "h1" | "h2";
}) {
  const sizes = { md: "text-4xl sm:text-5xl", lg: "text-5xl sm:text-6xl", xl: "text-6xl sm:text-7xl" };
  return (
    <Tag className={cx("headline", sizes[size], className)}>
      <span className="soft block">{soft}</span>
      <em className="block">{italic}</em>
    </Tag>
  );
}

export const Rule = ({ className }: { className?: string }) => <hr className={cx("border-0 border-t border-line", className)} />;

type Variant = "solid" | "outline" | "ghost" | "link" | "red";

/** Full-width solid button with a pixel label and an arrow on the right is the signature CTA. */
export function Button({
  variant = "solid",
  arrow,
  icon,
  loading,
  block,
  compact,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  arrow?: boolean;
  icon?: IconName;
  loading?: boolean;
  block?: boolean;
  /** The outline button's height (40px), for a solid or red button beside one, as in a dialog's Cancel / Send. */
  compact?: boolean;
}) {
  const base =
    "caps inline-flex items-center gap-3 transition-[background,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red disabled:cursor-not-allowed disabled:opacity-45";
  const variants: Record<Variant, string> = {
    solid: `${compact ? "h-10 px-3" : "h-12 px-4"} bg-ink text-page hover:opacity-90 [&_.caps]:text-page`,
    red: `${compact ? "h-10 px-3" : "h-12 px-4"} bg-red text-white hover:opacity-90`,
    outline: "h-10 px-3 border border-line-strong text-ink hover:bg-ink hover:text-page",
    ghost: "h-9 px-2.5 text-ink-2 hover:text-ink hover:bg-sunken",
    link: "h-auto px-0 text-ink underline underline-offset-4 decoration-1 hover:text-red",
  };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(base, variants[variant], (arrow || block) && "w-full", arrow ? "justify-between" : "justify-center", "!text-[16px]", className)}
    >
      <span className="inline-flex items-center gap-2">
        {icon && <Icon name={icon} size={2} />}
        {children}
      </span>
      {loading ? <PixelLoader className="[&>span]:bg-current" /> : arrow && <Icon name="arrow" size={2} />}
    </button>
  );
}

/** Square icon button with an accessible name. */
export function IconButton({ icon, label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex size-9 shrink-0 items-center justify-center text-ink-2 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-red disabled:opacity-40",
        className,
      )}
    >
      <Icon name={icon} size={2} />
    </button>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <Label>{label}</Label>
      {children}
      {error ? (
        <span className="text-sm text-red" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="text-xs text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...rest}
      className={cx(
        "h-12 w-full border border-line-strong bg-surface px-3 text-[0.95rem] text-ink placeholder:text-muted focus:outline-2 focus:outline-offset-0 focus:outline-red",
        className,
      )}
    />
  );
}

/** "৳" in the text font (the pixel face has no taka sign), digits in Pixel Operator HB. */
export function Price({ amount, className }: { amount: number; className?: string }) {
  return (
    <span className={cx("inline-flex items-baseline gap-1", className)}>
      <span className="font-sans font-semibold">৳</span>
      <span className="font-pixel">{amount.toLocaleString("en-IN")}</span>
    </span>
  );
}

/** Password input with an eye button that shows or hides what was typed. */
export function PasswordInput({
  className,
  showLabel,
  hideLabel,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { showLabel: string; hideLabel: string }) {
  const [visible, setVisible] = useState(false);
  const label = visible ? hideLabel : showLabel;
  return (
    <div className="relative">
      <Input {...rest} type={visible ? "text" : "password"} className={cx("pr-12", className)} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={label}
        aria-pressed={visible}
        title={label}
        className="absolute inset-y-0 right-0 inline-flex w-12 items-center justify-center text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-red"
      >
        <Icon name={visible ? "eyeClosed" : "eye"} size={2} />
      </button>
    </div>
  );
}

/** Red-outlined note with a pixel icon: the "Bring something red." callout. */
export function Callout({
  title,
  children,
  icon = "heart",
  tone = "red",
  action,
}: {
  title: string;
  children?: ReactNode;
  icon?: IconName;
  tone?: "red" | "plain";
  action?: ReactNode;
}) {
  return (
    <div className={cx("flex gap-3 border p-4", tone === "red" ? "border-red bg-red-wash" : "border-line-strong")} role="status">
      <Icon name={icon} size={2} className={cx("mt-1 shrink-0", tone === "red" ? "text-red" : "text-ink")} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-serif text-xl leading-tight">{title}</p>
        {children && <div className="text-sm text-ink-2">{children}</div>}
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}

/** Segmented progress line with labels; the current step is red. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${steps.length}, 1fr)` }} aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s} aria-current={i === current ? "step" : undefined} className="flex flex-col gap-1.5">
          <span className="h-[3px]" style={{ background: i === current ? "var(--red)" : i < current ? "var(--ink)" : "var(--line)" }} />
          <span className={cx("caps", i === current ? "text-ink" : "text-muted")}>{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** Key → value row with a hairline, like the Kismet "CONFIRMED" card. */
export function Row({ k, v, dark }: { k: ReactNode; v: ReactNode; dark?: boolean }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-4 border-b py-3", dark ? "border-white/15" : "border-line")}>
      <span className={cx("caps", dark ? "text-white/55" : "text-ink-2")}>{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

// ── Dialog (native <dialog>: focus + Escape for free) ──

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cx("m-auto w-[calc(100vw-2rem)] border border-line-strong bg-page p-0 text-ink backdrop:bg-black/50", wide ? "max-w-xl" : "max-w-md")}
    >
      {open && (
        <div className="flex flex-col">
          <header className="flex items-center justify-between border-b border-line px-5 py-3">
            <Label className="text-ink">{title}</Label>
            <IconButton icon="close" label="Close" onClick={onClose} />
          </header>
          <div className="p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}

// ── Toasts ──

const ToastCtx = createContext<{ show: (message: string, tone?: "plain" | "red") => void }>({ show: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Array<{ id: number; message: string; tone: "plain" | "red" }>>([]);
  const show = useCallback((message: string, tone: "plain" | "red" = "plain") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-2), { id, message, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), tone === "red" ? 6000 : 2800);
  }, []);
  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-4" role="status" aria-live="polite">
        {items.map((t) => (
          <div
            key={t.id}
            className={cx(
              "caps pointer-events-auto max-w-md border px-4 py-3",
              t.tone === "red" ? "border-red bg-red text-white" : "border-line-strong bg-ink text-page",
            )}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
