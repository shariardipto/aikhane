import { anonymousClient, phoneNumberClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Better Auth on the same origin (/api/auth), so the login cookie is first-party. */
export const authClient = createAuthClient({
  baseURL: window.location.origin,
  basePath: "/api/auth",
  plugins: [anonymousClient(), phoneNumberClient()],
});

export const useSession = authClient.useSession;

/** Makes sure there is a session to chat with: reuses the current one, or starts a guest session. */
export async function ensureSession(): Promise<void> {
  const current = await authClient.getSession();
  if (current.data?.user) return;
  const res = await authClient.signIn.anonymous();
  if (res.error) throw new Error(res.error.message ?? "Couldn't start a guest session.");
}

/** "01712345678" → "+8801712345678" (Better Auth stores E.164). */
export function toE164(local: string): string | null {
  const digits = local.replace(/\D/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return `+88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return `+${digits}`;
  return null;
}
