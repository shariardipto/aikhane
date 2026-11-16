import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin, anonymous, bearer, captcha, phoneNumber } from "better-auth/plugins";
import type { PrismaClient } from "@repo/db";
import { BRAND } from "@repo/shared";
import { splitList, type AppBindings } from "./env.ts";
import { deleteStoredFiles, forgetFeedback, storedFileKeys } from "./services/accounts.ts";
import { carryOverUsage, rememberUsage } from "./services/deleted-usage.ts";
import { enforceDeviceLimit, requestPlace } from "./services/devices.ts";
import { createSmsSender } from "./sms.ts";

/** Bangladeshi mobile numbers in E.164: +8801 followed by an operator digit (3-9) and 8 digits. */
const BD_MOBILE = /^\+8801[3-9]\d{8}$/;

/** Endpoints that need a Turnstile token when TURNSTILE_SECRET_KEY is set. */
const CAPTCHA_ENDPOINTS = ["/sign-up/email", "/sign-in/email", "/request-password-reset", "/phone-number/send-otp", "/sign-in/anonymous"];

/** New guest sessions allowed per IP per hour. Generous because mobile networks share IPs. */
const GUEST_SESSIONS_PER_IP_PER_HOUR = 20;

export function createAuth(env: AppBindings, prisma: PrismaClient) {
  const sms = createSmsSender(env);
  const turnstileSecret = env.TURNSTILE_SECRET_KEY;
  /** Stored files of an account being deleted, from before the delete to after it. */
  const filesToDelete = new Map<string, string[]>();

  return betterAuth({
    appName: BRAND.name,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    trustedOrigins: splitList(env.TRUSTED_ORIGINS),
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    // "Continue with Google", on when both are set. Google has already verified the email. Google always shows
    // its account chooser, so people with several Gmail accounts pick the right one.
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, prompt: "select_account" } }
        : {},
    // A Google sign-in joins an existing account with the same email only if that account's email was verified.
    // Emails typed at sign-up aren't verified, so someone who registered a victim's Gmail with a password can't
    // take over the account when the real owner later uses Google (they get "account_not_linked" instead).
    account: { accountLinking: { requireLocalEmailVerified: true } },
    // People delete their own account in Settings (POST /api/auth/delete-user): with their password, or, for a
    // Google account, from a sign-in in the last day. It's permanent: the account, sign-ins, chats (cascaded) and
    // files go. Request logs, passes and payments refer to users by id only, so they stay, unlinked.
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          if ((user as { role?: string | null }).role === "admin") {
            throw new APIError("FORBIDDEN", { message: "Admin accounts can't be deleted here.", code: "ADMIN_ACCOUNT" });
          }
          filesToDelete.set(user.id, await storedFileKeys(prisma, user.id));
          // Deleting doesn't reset the usage limits: a new account with the same phone continues from here.
          await rememberUsage(prisma, user as { id: string; phoneNumber?: string | null; phoneNumberVerified?: boolean | null }, env.BETTER_AUTH_SECRET);
        },
        afterDelete: async (user) => {
          // Unsent drafts have no message to cascade from; then the stored copies.
          await prisma.attachment.deleteMany({ where: { userId: user.id } });
          await prisma.$transaction(forgetFeedback(prisma, user.id));
          await deleteStoredFiles(env.FILES, filesToDelete.get(user.id) ?? []);
          filesToDelete.delete(user.id);
        },
      },
    },
    // Stored in the database so the limit holds across all Worker instances.
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 30,
      customRules: { "/sign-in/anonymous": { window: 3600, max: GUEST_SESSIONS_PER_IP_PER_HOUR } },
    },
    databaseHooks: {
      session: {
        create: {
          // An account an admin switched off can't sign in (its sessions were ended when it was switched off).
          // Each sign-in records roughly where it came from (see devices.ts).
          before: async (session, ctx) => {
            const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { deactivatedAt: true } });
            if (user?.deactivatedAt) {
              throw new APIError("FORBIDDEN", {
                message: "This account has been deactivated. Contact support to turn it back on.",
                code: "ACCOUNT_DEACTIVATED",
              });
            }
            return { data: { ...session, ...requestPlace(ctx?.request) } };
          },
          // Over the device limit: sign out the devices used least recently. Never stops the sign-in itself.
          after: async (session) => {
            await enforceDeviceLimit(prisma, session).catch((err) => console.error("devices: couldn't apply the device limit", err));
          },
        },
      },
    },
    // Device details on each sign-in (devices.ts). Set by the server only, never by a request.
    session: {
      additionalFields: {
        city: { type: "string", required: false, input: false },
        country: { type: "string", required: false, input: false },
        lastActiveAt: { type: "date", required: false, input: false },
        deviceHash: { type: "string", required: false, input: false },
        notice: { type: "string", required: false, input: false, returned: false },
        // "vscode" for a code editor's sign-in (connect.ts): it can use only the Code workspace.
        client: { type: "string", required: false, input: false },
      },
    },
    hooks: {
      // A verified phone is what limits free accounts to one per person. The phone plugin already stops
      // "update profile" from setting a number without a code, but it lets a number be cleared, which
      // would free it for a second account. Numbers only change through a code (verify with updatePhoneNumber).
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/update-user" && ctx.body && typeof ctx.body === "object" && "phoneNumber" in ctx.body) {
          throw new APIError("BAD_REQUEST", { message: "Your phone number can only be changed by verifying a new one." });
        }
      }),
    },
    advanced: {
      // The admin panel sets its own prefix so its login cookie is separate from the chat app's.
      cookiePrefix: env.AUTH_COOKIE_PREFIX ?? "better-auth",
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
    },
    plugins: [
      admin({
        // Shown when a banned account tries to sign in (a timed ban lifts itself when it runs out).
        bannedUserMessage: "This account has been suspended for breaking our usage policy. If you think this is a mistake, contact support.",
      }),
      bearer(), // mobile, desktop and extensions send "Authorization: Bearer <token>"
      // Guests chat without signing up (limited "guest" plan). When a guest signs up or
      // signs in, their chats move to the real account and the guest account is deleted.
      anonymous({
        emailDomainName: "guest.aikhane.invalid",
        generateName: () => "Guest",
        onLinkAccount: async ({ anonymousUser, newUser }) => {
          const from = anonymousUser.user.id;
          const to = newUser.user.id;
          // Guest chats are never stored, so only the usage records move to the new account.
          await prisma.requestLog.updateMany({ where: { userId: from }, data: { userId: to } });
        },
      }),
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        phoneNumberValidator: (value) => BD_MOBILE.test(value),
        sendOTP: async ({ phoneNumber: to, code }) => {
          await sms.send(to, `${BRAND.name} code: ${code}. Valid for 5 minutes. Never share it.`);
        },
        // A deleted account with this number left usage behind: this account continues from it (see deleted-usage.ts).
        callbackOnVerification: async ({ phoneNumber: number, user }) => {
          await carryOverUsage(prisma, user.id, number, env.BETTER_AUTH_SECRET);
        },
      }),
      // An empty endpoint list falls back to Better Auth's defaults, so when Turnstile
      // isn't configured we point it at a path that never exists.
      captcha({
        provider: "cloudflare-turnstile",
        secretKey: turnstileSecret ?? "not-configured",
        endpoints: turnstileSecret ? CAPTCHA_ENDPOINTS : ["/__captcha-not-configured__"],
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthUser = Auth["$Infer"]["Session"]["user"];
export type AuthSession = Auth["$Infer"]["Session"]["session"];
