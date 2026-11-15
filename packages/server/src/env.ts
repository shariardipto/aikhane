/** Everything the API reads from its environment (wrangler vars, secrets and bindings). */
export interface AppBindings {
  ENVIRONMENT?: string;

  /** Direct Postgres URL. Used locally; in production prefer the HYPERDRIVE binding. */
  DATABASE_URL?: string;
  HYPERDRIVE?: { connectionString: string };

  /** 32-byte base64 key that encrypts provider API keys. Never change it without re-encrypting. */
  ENCRYPTION_KEY: string;

  BETTER_AUTH_SECRET: string;
  /** Public URL of this API, e.g. https://api.yoursite.com */
  BETTER_AUTH_URL: string;
  /** Comma-separated origins of your web apps, e.g. https://yoursite.com,http://localhost:3000 */
  TRUSTED_ORIGINS?: string;
  /** Login cookie name prefix. The admin panel uses its own so it never shares the chat app's session. */
  AUTH_COOKIE_PREFIX?: string;

  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Cloudflare Turnstile secret. When set, sign-up, sign-in and OTP requests need a captcha token. */
  TURNSTILE_SECRET_KEY?: string;

  /** "false" lets people chat before verifying a phone number (local development only). */
  REQUIRE_PHONE_VERIFICATION?: string;
  /** Guest (no account) messages per day from one network/IP, across all guests. Default 40. */
  GUEST_IP_DAILY_LIMIT?: string;

  /** Attached files (R2 bucket). Uploads are refused while it isn't bound. */
  FILES?: import("./services/attachments.ts").FileStore;
  /** Files per message (default 10), bytes per file (default 5 MB), days files are kept (default 15). */
  ATTACHMENT_MAX_FILES?: string;
  ATTACHMENT_MAX_BYTES?: string;
  ATTACHMENT_RETENTION_DAYS?: string;
  /** "console" (prints OTPs, dev only) or "http" (calls SMS_HTTP_URL). */
  SMS_PROVIDER?: string;
  /**
   * SMS gateway URL with placeholders, e.g.
   * https://gateway.example/api?key=XXX&to={to}&msg={message}
   * {to} = 8801XXXXXXXXX, {to_e164} = +8801XXXXXXXXX, {message} = text (all URL-encoded).
   */
  SMS_HTTP_URL?: string;
}

export function splitList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
