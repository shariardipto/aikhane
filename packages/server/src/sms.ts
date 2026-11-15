import type { AppBindings } from "./env.ts";

export interface SmsSender {
  send(to: string, message: string): Promise<void>;
}

/**
 * Most Bangladeshi SMS gateways take a simple HTTP GET, so one template URL
 * covers them. Swap in a dedicated client later if a gateway needs POST/JSON.
 */
export function createSmsSender(env: AppBindings): SmsSender {
  const provider = env.SMS_PROVIDER ?? "console";

  if (provider === "http") {
    return {
      async send(to, message) {
        const template = env.SMS_HTTP_URL;
        if (!template) throw new Error("SMS_HTTP_URL is not set");
        const url = template
          .replaceAll("{to_e164}", encodeURIComponent(to))
          .replaceAll("{to}", encodeURIComponent(to.replace(/^\+/, "")))
          .replaceAll("{message}", encodeURIComponent(message));
        const res = await fetch(url);
        if (!res.ok) throw new Error(`SMS gateway returned HTTP ${res.status}`);
      },
    };
  }

  return {
    async send(to, message) {
      if (env.ENVIRONMENT === "production") {
        throw new Error("SMS_PROVIDER=console can't be used in production. Set SMS_PROVIDER=http and SMS_HTTP_URL.");
      }
      console.log(`[sms:console] to ${to}: ${message}`);
    },
  };
}
