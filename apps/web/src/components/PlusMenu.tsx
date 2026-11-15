/**
 * The chat box's "+" menu, by device:
 *   computers:         Add images or files · Create image · Web search
 *   phones and tablets: Images · Camera · Files · Create image · Web search
 * The tools stay switched on (✓, and a pill in the chat box) until turned off. Guests see the attachment
 * options (choosing one asks them to sign up) but not the tools.
 */
import { useEffect, useRef, useState } from "react";
import { useTouchDevice } from "../lib/device.ts";
import { useI18n } from "../lib/i18n.tsx";
import { Icon, type IconName } from "./pixel.tsx";
import { cx } from "./ui.tsx";

export interface MenuTool {
  id: string;
  label: string;
  icon: IconName;
  checked: boolean;
  /** Only when it can't be used as is: "Upgrade", "None left today"… */
  hint?: string;
  onSelect: () => void;
}

export function PlusMenu({
  onImages,
  onCamera,
  onFiles,
  tools,
  disabled,
}: {
  /** Phones and tablets: the gallery. */
  onImages: () => void;
  /** Phones and tablets: the camera. */
  onCamera: () => void;
  /** Any file (on computers: images too, as "Add images or files"). */
  onFiles: () => void;
  tools: MenuTool[];
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const touch = useTouchDevice();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e.type === "keydown" && (e as KeyboardEvent).key !== "Escape") return;
      if ((e.type === "mousedown" || e.type === "touchstart") && box.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("touchstart", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("touchstart", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-label={t("plusMenu")}
        title={t("plusMenu")}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cx(
          "inline-flex size-9 shrink-0 items-center justify-center text-ink-2 hover:bg-page hover:text-ink disabled:opacity-40",
          open && "bg-page text-ink",
        )}
      >
        <Icon name="plus" size={2} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute bottom-full left-0 z-30 mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.3)]"
        >
          {touch ? (
            <>
              <Item icon="image" label={t("images")} onClick={pick(onImages)} touch />
              <Item icon="camera" label={t("camera")} onClick={pick(onCamera)} touch />
              <Item icon="clip" label={t("files")} onClick={pick(onFiles)} touch />
            </>
          ) : (
            <Item icon="clip" label={t("addImagesOrFiles")} onClick={pick(onFiles)} />
          )}
          {tools.map((tool) => (
            <Item key={tool.id} icon={tool.icon} label={tool.label} sub={tool.hint} checked={tool.checked} onClick={pick(tool.onSelect)} touch={touch} />
          ))}
        </div>
      )}
    </div>
  );
}

function Item({
  icon,
  label,
  sub,
  checked,
  onClick,
  touch,
}: {
  icon: IconName;
  label: string;
  sub?: string;
  checked?: boolean;
  onClick: () => void;
  touch?: boolean;
}) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      onClick={onClick}
      // Phones and tablets: rows tall enough to tap (44px); computers: compact rows.
      className={cx(
        "flex w-full items-center gap-3 rounded-lg px-2.5 text-left hover:bg-page focus-visible:bg-page focus-visible:outline-none",
        touch ? "min-h-11 py-2" : "min-h-9 py-1.5",
      )}
    >
      <Icon name={icon} size={2} className={cx("shrink-0", checked ? "text-red" : "text-ink-2")} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cx("text-[0.95rem]", checked ? "text-red" : "text-ink")}>{label}</span>
        {sub && <span className="text-xs text-muted">{sub}</span>}
      </span>
      {checked && <Icon name="check" size={2} className="shrink-0 text-red" />}
    </button>
  );
}
