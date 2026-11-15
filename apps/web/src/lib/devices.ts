/**
 * This browser as a device: its own random id (sent to the API as X-AK-Device, so it can be told later why it was
 * signed out), and how devices are described in the app ("Chrome on Windows", "Dhaka, Bangladesh").
 */
import type { DeviceKind, UserDevice } from "@repo/shared";
import type { IconName } from "../components/pixel.tsx";
import { countryName } from "./format.ts";
import type { Lang, MessageKey } from "./i18n.tsx";

const ID_KEY = "ak-device";
/** Set while an account is signed in on this browser; finding it on a signed-out visit means "ask why". */
const ACCOUNT_KEY = "ak-account";
let cached: string | null = null;

export function deviceId(): string | null {
  if (cached) return cached;
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = crypto.randomUUID().replace(/-/g, "");
      localStorage.setItem(ID_KEY, id);
    }
    return (cached = id);
  } catch {
    return null; // storage blocked: no id, so no "why" later; everything else works
  }
}

export function markAccountSignedIn() {
  try {
    localStorage.setItem(ACCOUNT_KEY, "1");
  } catch {
    /* ignore */
  }
}

/** True once after an account was signed in here and isn't any more. */
export function takeAccountSignedOut(): boolean {
  try {
    const was = localStorage.getItem(ACCOUNT_KEY) === "1";
    localStorage.removeItem(ACCOUNT_KEY);
    return was;
  } catch {
    return false;
  }
}

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function deviceLabel(d: Pick<UserDevice, "browser" | "os">, t: T): string {
  if (d.browser && d.os) return t("deviceOn", { browser: d.browser, os: d.os });
  return d.browser ?? d.os ?? t("unknownDevice");
}

export function placeLabel(d: Pick<UserDevice, "city" | "country">, lang: Lang, t: T): string {
  const parts = [d.city, d.country ? countryName(d.country, lang) : null].filter(Boolean);
  return parts.length ? parts.join(", ") : t("unknownPlace");
}

export const DEVICE_ICON: Record<DeviceKind, IconName> = { phone: "phone", tablet: "tablet", computer: "screen", app: "phone", unknown: "screen" };
