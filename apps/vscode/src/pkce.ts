/**
 * The secret behind signing in (PKCE): a random verifier only this VS Code window keeps, and its SHA-256 (the
 * challenge) that goes to the website. The one-time code the website hands back is useless without the verifier.
 */
import { createHash, randomBytes } from "node:crypto";

export const createVerifier = () => randomBytes(48).toString("base64url"); // 64 characters
export const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
export const createState = () => randomBytes(24).toString("base64url"); // 32 characters
/** This VS Code's own random id (sent as X-AK-Device), so AiKhane can tell it later why it was signed out. */
export const createDeviceId = () => randomBytes(16).toString("hex");

/** "abcd1234", "ABCD-1234 " → "ABCD-1234"; null when it isn't 8 letters and numbers. */
export function normalizeCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-Z0-9]{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4)}` : null;
}
