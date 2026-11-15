import type { ConnectionHealth, KeyHealth, KeyMode, ModelStatus, PaymentStatus, ProviderAccess, RequestStatus, Sourced } from "../../shared/types.ts";
import { fmtRelative } from "../lib/format.ts";
import { cx, Status, StatusText, Tag } from "./ui.tsx";

/** Free / Both / Paid. "Both" means free and paid models or tiers. */
export function AccessBadge({ access }: { access: ProviderAccess | "UNKNOWN" }) {
  if (access === "FREE") return <Tag tone="accent">Free</Tag>;
  if (access === "BOTH") return <Tag>Both</Tag>;
  if (access === "PAID") return <Tag>Paid</Tag>;
  return <Tag>Not stated</Tag>;
}

export function KeyModeBadge({ mode }: { mode: KeyMode }) {
  if (mode === "REQUIRED") return <Tag>API key</Tag>;
  if (mode === "OPTIONAL") return <Tag tone="accent">Key optional</Tag>;
  return <Tag tone="accent">No key</Tag>;
}

const HEALTH: Record<ConnectionHealth, [tone: "good" | "warning" | "critical" | "neutral", label: string]> = {
  healthy: ["good", "Healthy"],
  untested: ["neutral", "Not tested"],
  resting: ["warning", "Resting"],
  error: ["critical", "Errors"],
  unavailable: ["critical", "Unavailable"],
  down: ["critical", "Key invalid"],
  disabled: ["neutral", "Disabled"],
};
export function HealthBadge({ health, title }: { health: ConnectionHealth; title?: string }) {
  const [tone, label] = HEALTH[health];
  return (
    <Status tone={tone} title={title}>
      {label}
    </Status>
  );
}

/** A connection's health as small text (icon + word), for lists. */
export function HealthText({ health, title }: { health: ConnectionHealth; title?: string }) {
  const [tone, label] = HEALTH[health];
  return (
    <StatusText tone={tone} title={title}>
      {label}
    </StatusText>
  );
}

const MODEL_STATUS: Record<ModelStatus, [tone: "good" | "warning" | "critical" | "neutral", label: string]> = {
  ACTIVE: ["good", "Active"],
  AVAILABLE: ["neutral", "Available"],
  INACTIVE: ["neutral", "Inactive"],
  UNAVAILABLE: ["critical", "Unavailable"],
  ERROR: ["critical", "Error"],
};
export function ModelStatusBadge({ status }: { status: ModelStatus }) {
  const [tone, label] = MODEL_STATUS[status];
  return <Status tone={tone}>{label}</Status>;
}

export const SOURCE_LABEL = {
  measured: "Measured from your chats",
  provider: "Reported by the provider",
  catalog: "From FreeLLMAPI's model list (mid-2026)",
  estimated: "Estimated from the model name",
} as const;
/**
 * A value that shows where it came from without extra words: measured values are green, estimates
 * start with "~", and hovering gives the source and detail.
 */
export function SourcedValue<T>({ v, render, className }: { v: Sourced<T> | null; render?: (value: T) => string; className?: string }) {
  if (!v) return <span className="text-ink-2">—</span>;
  return (
    <span
      className={cx("whitespace-nowrap", v.source === "measured" && "text-good", v.source === "estimated" && "text-ink-2", className)}
      title={v.detail ? `${SOURCE_LABEL[v.source]}: ${v.detail}` : SOURCE_LABEL[v.source]}
    >
      {v.source === "estimated" && "~"}
      {render ? render(v.value) : String(v.value)}
    </span>
  );
}

export function KeyHealthBadge({ health, cooldownUntil }: { health: KeyHealth; cooldownUntil?: string | null }) {
  switch (health) {
    case "active":
      return <Status tone="good">Active</Status>;
    case "resting":
      return (
        <Status tone="warning" title={cooldownUntil ? `Back ${fmtRelative(cooldownUntil)}` : undefined}>
          Resting{cooldownUntil ? ` · back ${fmtRelative(cooldownUntil)}` : ""}
        </Status>
      );
    case "invalid":
      return <Status tone="critical">Invalid</Status>;
    case "disabled":
      return <Status tone="neutral">Disabled</Status>;
  }
}

export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  if (status === "OK") return <Status tone="good">OK</Status>;
  if (status === "ERROR") return <Status tone="critical">Error</Status>;
  return <Status tone="neutral">Cancelled</Status>;
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  if (status === "PENDING") return <Status tone="warning">Pending</Status>;
  if (status === "APPROVED") return <Status tone="good">Approved</Status>;
  if (status === "REFUNDED") return <Status tone="neutral">Refunded</Status>;
  return <Status tone="critical">Rejected</Status>;
}
