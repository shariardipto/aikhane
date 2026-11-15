import { decryptSecret, encryptSecret, importEncryptionKey } from "@repo/core";
import type { PrismaClient } from "@repo/db";
import { DEFAULT_PAYMENT_SETTINGS, PaymentSettingsSchema, type PaymentSettings } from "@repo/shared";

const KEY = "payments";

interface Stored {
  settings: unknown;
  /** Encrypted with ENCRYPTION_KEY; never sent to the browser. */
  secrets?: { sslcommerzStorePassword?: string };
}

/** Fills in fields that didn't exist when the settings were saved, so old rows keep working. */
function withDefaults(raw: unknown): PaymentSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const merged = Object.fromEntries(Object.entries(DEFAULT_PAYMENT_SETTINGS).map(([k, v]) => [k, { ...v, ...(r[k] ?? {}) }]));
  const parsed = PaymentSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_PAYMENT_SETTINGS;
}

async function readStored(prisma: PrismaClient): Promise<Stored> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  return (row?.value as Stored | undefined) ?? { settings: null };
}

export async function getPaymentSettings(prisma: PrismaClient): Promise<{ settings: PaymentSettings; hasSslcommerzPassword: boolean }> {
  const stored = await readStored(prisma);
  return { settings: withDefaults(stored.settings), hasSslcommerzPassword: Boolean(stored.secrets?.sslcommerzStorePassword) };
}

/**
 * Saves settings. `sslcommerzStorePassword`: a string replaces it, "" removes it, undefined keeps the current one.
 */
export async function savePaymentSettings(prisma: PrismaClient, encryptionKeyBase64: string, settings: PaymentSettings, sslcommerzStorePassword?: string) {
  const current = await readStored(prisma);
  const secrets = { ...current.secrets };
  if (sslcommerzStorePassword === "") delete secrets.sslcommerzStorePassword;
  else if (sslcommerzStorePassword !== undefined) {
    secrets.sslcommerzStorePassword = await encryptSecret(await importEncryptionKey(encryptionKeyBase64), sslcommerzStorePassword);
  }
  const value = JSON.parse(JSON.stringify({ settings, secrets }));
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

/** For the future SSLCommerz checkout: the decrypted store password, or null. */
export async function getSslcommerzPassword(prisma: PrismaClient, encryptionKeyBase64: string): Promise<string | null> {
  const enc = (await readStored(prisma)).secrets?.sslcommerzStorePassword;
  return enc ? decryptSecret(await importEncryptionKey(encryptionKeyBase64), enc) : null;
}
