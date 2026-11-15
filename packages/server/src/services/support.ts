import type { PrismaClient } from "@repo/db";

const KEY = "support";

/** How users can reach AiKhane (Support page). Empty means not shown. */
export interface SupportSettings {
  email: string;
  /** A phone number in international form (+8801…), opened as wa.me. */
  whatsapp: string;
  /** A Facebook page or Messenger link. */
  facebook: string;
  /** Show the contact form (messages go to the admin's Support inbox). */
  form: boolean;
}

export const DEFAULT_SUPPORT: SupportSettings = { email: "", whatsapp: "", facebook: "", form: true };

export async function getSupportSettings(prisma: PrismaClient): Promise<SupportSettings> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  return { ...DEFAULT_SUPPORT, ...((row?.value as Partial<SupportSettings> | undefined) ?? {}) };
}

export async function saveSupportSettings(prisma: PrismaClient, s: SupportSettings) {
  const value = JSON.parse(JSON.stringify(s));
  await prisma.setting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}
