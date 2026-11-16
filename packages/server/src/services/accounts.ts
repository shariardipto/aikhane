/**
 * Account changes made by an admin: passwords, phone numbers, new accounts, deletion.
 * Passwords are hashed with Better Auth's own function, so these accounts sign in like any other.
 */
import { hashPassword } from "better-auth/crypto";
import type { PrismaClient } from "@repo/db";
import { textKey, type FileStore } from "./attachments.ts";

/** Bangladeshi mobile numbers in E.164, as the phone sign-in accepts them. */
const BD_MOBILE = /^\+8801[3-9]\d{8}$/;

/**
 * "01712345678", "8801712345678", "+880 1712-345678" → "+8801712345678".
 * Null when it isn't a Bangladeshi mobile number.
 */
export function normalizeBdPhone(input: string): string | null {
  const digits = input.replace(/[\s\-()]/g, "");
  const e164 = digits.startsWith("+") ? digits : digits.startsWith("880") ? `+${digits}` : digits.startsWith("0") ? `+88${digits}` : digits;
  return BD_MOBILE.test(e164) ? e164 : null;
}

const randomId = () => crypto.randomUUID().replace(/-/g, "");

/** A password that's easy to read out to someone: 16 letters and digits. */
export function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Sets (or adds) the email-and-password sign-in for a user. */
export async function setUserPassword(prisma: PrismaClient, userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  const account = await prisma.account.findFirst({ where: { userId, providerId: "credential" }, select: { id: true } });
  if (account) await prisma.account.update({ where: { id: account.id }, data: { password: hash } });
  else await prisma.account.create({ data: { id: randomId(), userId, accountId: userId, providerId: "credential", password: hash } });
}

/** A new email-and-password account, ready to sign in. */
export async function createUserWithPassword(
  prisma: PrismaClient,
  data: { name: string; email: string; password: string; phoneNumber?: string | null; phoneVerified?: boolean },
): Promise<string> {
  const id = randomId();
  await prisma.user.create({
    data: {
      id,
      name: data.name,
      email: data.email,
      emailVerified: true, // an admin created it
      role: "user",
      phoneNumber: data.phoneNumber ?? null,
      phoneNumberVerified: Boolean(data.phoneNumber && data.phoneVerified),
      accounts: { create: { id: randomId(), accountId: id, providerId: "credential", password: await hashPassword(data.password) } },
    },
  });
  return id;
}

/** A user's stored files (each file and the text read from it), to delete together with the account. */
export async function storedFileKeys(prisma: PrismaClient, userId: string): Promise<string[]> {
  const stored = await prisma.attachment.findMany({ where: { userId, storageKey: { not: null } }, select: { storageKey: true } });
  return stored.flatMap((a) => [a.storageKey!, textKey(a.storageKey!)]);
}

/** Deletes stored files. The bucket's 15-day rule removes anything this misses. */
export async function deleteStoredFiles(files: FileStore | undefined, keys: string[]): Promise<void> {
  if (keys.length && files) await files.delete(keys).catch((err) => console.warn("accounts: couldn't delete stored files", err));
}

/**
 * What a deleted account leaves of its feedback: its feedback and bug reports go (they can hold chat text); its 👍 / 👎
 * stay as counts per model, no longer tied to anyone.
 */
export function forgetFeedback(prisma: PrismaClient, userId: string) {
  return [prisma.feedback.deleteMany({ where: { userId } }), prisma.messageRating.updateMany({ where: { userId }, data: { userId: null } })];
}

/**
 * Deletes an account: sign-ins, sessions, chats and attached files (stored files too, when the file
 * store is bound). Request logs, passes and payments refer to users by id only, so reports keep them.
 */
export async function deleteUserAccount(prisma: PrismaClient, userId: string, files?: FileStore): Promise<{ files: number }> {
  const keys = await storedFileKeys(prisma, userId);
  await prisma.$transaction([
    // Files not sent yet have no message to cascade from.
    prisma.attachment.deleteMany({ where: { userId } }),
    ...forgetFeedback(prisma, userId),
    prisma.user.delete({ where: { id: userId } }), // sessions, accounts, usage windows, chats and their messages go with it
  ]);
  await deleteStoredFiles(files, keys);
  return { files: keys.length / 2 };
}
