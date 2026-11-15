/**
 * Connecting a code editor (VS Code, Cursor, Windsurf…) to an account, the way Figma does it:
 *
 *  1. The extension opens /connect/vscode in the browser with a random `state`, a PKCE `challenge` (the SHA-256 of a
 *     secret `verifier` only that VS Code window holds) and which editor it is.
 *  2. The signed-in person clicks "Open AiKhane in VS Code": the website gets a one-time code (10 minutes, single use)
 *     and opens <editor>://aikhane.aikhane/auth?code&state. The same code is shown to copy, for when the link can't
 *     open the editor (blocked by the browser, remote SSH, Codespaces).
 *  3. The extension swaps the code and its verifier for a sign-in of its own: a session marked client "vscode",
 *     which counts as a device and can use only the Code workspace (see editorMayUse).
 *
 * The code alone is useless: without the verifier nobody else can swap it, so it can travel in a link.
 */
import type { PrismaClient } from "@repo/db";
import { EDITOR_SCHEMES } from "@repo/shared";
import { enforceDeviceLimit, requestPlace } from "./devices.ts";

/** The extension's id in the marketplaces: publisher "aikhane", name "aikhane". */
export const EXTENSION_ID = "aikhane.aikhane";
/** The editors the extension runs in (their link scheme → name). Only these schemes are ever opened. */
export const EDITORS = EDITOR_SCHEMES;
export const EDITOR_CLIENT = "vscode";
const CODE_TTL_MS = 10 * 60_000;
/** No 0/O, 1/I: easy to read and type. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SESSION_DAYS = 7; // Better Auth's default; using the editor keeps extending it, like any sign-in

type Db = Pick<PrismaClient, "verification" | "user" | "session">;

function randomString(length: number, alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** "khn4-821x" / "KHN4821X" → "KHN4821X". */
const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Shown as XXXX-XXXX. */
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
const identifierFor = async (code: string) => `editor-connect:${hex(await sha256(normalizeCode(code)))}`;

/** PKCE S256: what the extension sent as the challenge for its verifier. */
export async function challengeFor(verifier: string): Promise<string> {
  return base64url(await sha256(verifier));
}

export const isState = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(s);
export const isChallenge = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s);
export const isVerifier = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(s);
export const isEditor = (s: unknown): s is string => typeof s === "string" && Object.hasOwn(EDITORS, s);

/** Step 2: a one-time code for this person, and the link that opens their editor with it. */
export async function startEditorConnect(
  prisma: Db,
  input: { userId: string; state: string; challenge: string; editor: string },
  now = new Date(),
): Promise<{ code: string; url: string; expiresAt: string }> {
  const code = randomString(8, ALPHABET);
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  await prisma.verification.create({
    data: {
      id: randomString(32),
      identifier: await identifierFor(code),
      value: JSON.stringify({ userId: input.userId, challenge: input.challenge, state: input.state, editor: input.editor }),
      expiresAt,
    },
  });
  const url = `${input.editor}://${EXTENSION_ID}/auth?${new URLSearchParams({ code: formatCode(code), state: input.state })}`;
  return { code: formatCode(code), url, expiresAt: expiresAt.toISOString() };
}

export type FinishResult = { ok: true; token: string; user: { name: string; email: string } } | { ok: false; reason: "invalid" | "expired" | "account" };

/** Step 3: the code and the verifier → the editor's own sign-in. The code works once, whatever happens. */
export async function finishEditorConnect(prisma: Db, input: { code: string; verifier: string; request: Request }, now = new Date()): Promise<FinishResult> {
  const identifier = await identifierFor(input.code);
  const row = await prisma.verification.findFirst({ where: { identifier } });
  if (!row) return { ok: false, reason: "invalid" };
  await prisma.verification.delete({ where: { id: row.id } }).catch(() => {});
  if (row.expiresAt <= now) return { ok: false, reason: "expired" };
  const saved = JSON.parse(row.value) as { userId: string; challenge: string; editor: string };
  if ((await challengeFor(input.verifier)) !== saved.challenge) return { ok: false, reason: "invalid" };

  const user = await prisma.user.findUnique({
    where: { id: saved.userId },
    select: { id: true, name: true, email: true, isAnonymous: true, banned: true, banExpires: true, deactivatedAt: true },
  });
  const banned = user?.banned && (!user.banExpires || user.banExpires > now);
  if (!user || user.isAnonymous || banned || user.deactivatedAt) return { ok: false, reason: "account" };

  const headers = input.request.headers;
  const token = randomString(32);
  const session = await prisma.session.create({
    data: {
      id: randomString(32),
      token,
      userId: user.id,
      expiresAt: new Date(now.getTime() + SESSION_DAYS * 86_400_000),
      ipAddress: headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: headers.get("user-agent"),
      ...requestPlace(input.request),
      lastActiveAt: now,
      client: EDITOR_CLIENT,
    },
  });
  await enforceDeviceLimit(prisma as never, session, now).catch((err) => console.error("connect: couldn't apply the device limit", err));
  return { ok: true, token, user: { name: user.name, email: user.email } };
}

/**
 * What a code editor's sign-in may use: the Code workspace and what it needs (the menu, usage, Code chats, files),
 * nothing else (Chat, images, settings, payments, devices). Routes check the details: Code chats only, no images.
 */
export function editorMayUse(method: string, path: string): boolean {
  if (method === "GET" && (path === "/api/me" || path === "/api/me/usage" || path === "/api/models" || path === "/api/devices/notice")) return true;
  if (path === "/api/chat") return method === "POST";
  if (path === "/api/conversations" || path === "/api/conversations/search") return method === "GET";
  if (/^\/api\/conversations\/[^/]+$/.test(path)) return ["GET", "PATCH", "DELETE"].includes(method);
  if (path === "/api/attachments") return method === "POST";
  if (/^\/api\/attachments\/[^/]+$/.test(path)) return ["GET", "DELETE"].includes(method);
  return false;
}

export const isEditorSession = (session: { client?: string | null } | null | undefined) => session?.client === EDITOR_CLIENT;
