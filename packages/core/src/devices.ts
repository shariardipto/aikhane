/**
 * Turns a browser's user-agent string into something a person recognises: the browser, the operating system and the
 * kind of device ("Chrome on Windows", a phone). Deliberately small: the common browsers and systems people in
 * Bangladesh use; anything else is "unknown" rather than a guess.
 */

export type DeviceKind = "phone" | "tablet" | "computer" | "app" | "unknown";

export interface DeviceInfo {
  browser: string | null;
  os: string | null;
  kind: DeviceKind;
}

const BROWSERS: Array<[RegExp, string]> = [
  [/EdgA?\/|EdgiOS\//, "Edge"],
  [/OPR\/|OPT\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/UCBrowser\//, "UC Browser"],
  [/YaBrowser\//, "Yandex"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/CriOS\/|Chrome\//, "Chrome"],
  [/Version\/[\d.]+.*Safari\//, "Safari"],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/Windows NT/, "Windows"],
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Macintosh|Mac OS X/, "Mac"],
  [/Linux/, "Linux"],
];

export function describeDevice(userAgent: string | null | undefined): DeviceInfo {
  const ua = userAgent ?? "";
  if (!ua.trim()) return { browser: null, os: null, kind: "unknown" };
  // Our code-editor extension: "AiKhane-VSCode/0.1.0 (Windows; Cursor)" → "Cursor" on Windows.
  const editor = /AiKhane-VSCode\/[\d.]+\s*\(([^;)]+);\s*([^)]+)\)/.exec(ua);
  if (editor) return { browser: editor[2]!.trim(), os: editor[1]!.trim(), kind: "computer" };
  // Our own apps say who they are.
  const app = /AiKhane\/[\d.]+(?:\s*\(([^;)]+))?/.exec(ua);
  if (app) return { browser: "AiKhane app", os: app[1]?.trim() || null, kind: "app" };

  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1] ?? null;
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1] ?? null;
  const kind: DeviceKind =
    /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))
      ? "tablet"
      : /iPhone|Mobile|Android/.test(ua)
        ? "phone"
        : browser || os
          ? "computer"
          : "unknown";
  return { browser, os, kind };
}
