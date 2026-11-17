import { Hono } from "hono";
import {
  ApiError,
  finishEditorConnect,
  isChallenge,
  isEditor,
  isEditorSession,
  isState,
  isVerifier,
  needUser,
  startEditorConnect,
  type AppEnv,
} from "@repo/server";

/** Connecting a code editor (VS Code, Cursor, Windsurf…): see packages/server/src/services/connect.ts. */
export const connectRoutes = new Hono<AppEnv>();

/**
 * POST /api/connect/start { state, challenge, editor }: from the website's "Connect to VS Code" page, signed in.
 * → { code, url, expiresAt }: the link opens the editor; the code is shown to copy if it doesn't.
 */
connectRoutes.post("/start", async (c) => {
  const user = needUser(c);
  if (user.isAnonymous) throw new ApiError(403, "forbidden", "Sign up free to use AiKhane in VS Code.", { signupRequired: true });
  if (isEditorSession(c.var.session)) throw new ApiError(403, "forbidden", "Connect from your browser.");
  // Phone verification temporarily skipped for email-only sign-up.
  // if (c.env.REQUIRE_PHONE_VERIFICATION !== "false" && !user.phoneNumberVerified) {
  //   throw new ApiError(403, "phone_required", "Verify your phone number first, then connect VS Code.");
  // }
  const body = (await c.req.json().catch(() => null)) as { state?: unknown; challenge?: unknown; editor?: unknown } | null;
  if (!isState(body?.state) || !isChallenge(body?.challenge) || !isEditor(body?.editor)) {
    throw new ApiError(400, "bad_request", "This link is incomplete. Start again from VS Code.");
  }
  return c.json(await startEditorConnect(c.var.prisma, { userId: user.id, state: body.state, challenge: body.challenge, editor: body.editor }));
});

/** POST /api/connect/exchange { code, verifier }: from the extension, no sign-in. → { token, user } */
connectRoutes.post("/exchange", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { code?: unknown; verifier?: unknown } | null;
  if (typeof body?.code !== "string" || body.code.length > 20 || !isVerifier(body.verifier)) throw new ApiError(400, "bad_request", "That code isn't valid.");
  const result = await finishEditorConnect(c.var.prisma, { code: body.code, verifier: body.verifier, request: c.req.raw });
  if (!result.ok) {
    const message =
      result.reason === "expired"
        ? "That code has expired. Sign in again from VS Code."
        : result.reason === "account"
          ? "This account can't be used in VS Code. Check it on the AiKhane website."
          : "That code isn't valid. Sign in again from VS Code.";
    throw new ApiError(400, "bad_request", message);
  }
  return c.json({ token: result.token, user: result.user });
});
