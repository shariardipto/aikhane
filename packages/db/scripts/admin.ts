/**
 * Admin accounts, for the CLI scripts and the seed. Admins can only be made here (or by another admin in the admin
 * panel), never from the website. Passwords are made up, hashed like Better Auth's own, and shown once.
 */
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import type { PrismaClient } from "../src/node.ts";

const newId = () => randomBytes(16).toString("hex");
/** 16 characters, easy to copy. */
export const newPassword = () => randomBytes(12).toString("base64url");

export const isEmail = (s: string | undefined): s is string => Boolean(s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

export type MakeAdminResult = { created: true; email: string; password: string } | { created: false; email: string; wasAdmin: boolean };

/**
 * Makes `email` an admin: a new account with a made-up password, or an existing account given the admin role
 * (keeping its own password).
 */
export async function makeAdmin(prisma: PrismaClient, rawEmail: string, name?: string): Promise<MakeAdminResult> {
  const email = rawEmail.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (existing) {
    if (existing.role !== "admin") await prisma.user.update({ where: { id: existing.id }, data: { role: "admin" } });
    return { created: false, email, wasAdmin: existing.role === "admin" };
  }
  const password = newPassword();
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      email,
      name: name?.trim() || email.split("@")[0]!,
      emailVerified: true,
      role: "admin",
      accounts: { create: { id: newId(), accountId: id, providerId: "credential", password: await hashPassword(password) } },
    },
  });
  return { created: true, email, password };
}

/** A new made-up password for an existing account (made an admin too), signing it out everywhere. */
export async function resetAdminPassword(prisma: PrismaClient, rawEmail: string): Promise<string | null> {
  const email = rawEmail.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email }, include: { accounts: { where: { providerId: "credential" } } } });
  if (!user) return null;
  const password = newPassword();
  const hash = await hashPassword(password);
  const account = user.accounts[0];
  if (account) await prisma.account.update({ where: { id: account.id }, data: { password: hash } });
  else await prisma.account.create({ data: { id: newId(), accountId: user.id, providerId: "credential", userId: user.id, password: hash } });
  await prisma.user.update({ where: { id: user.id }, data: { role: "admin" } });
  await prisma.session.deleteMany({ where: { userId: user.id } });
  return password;
}
