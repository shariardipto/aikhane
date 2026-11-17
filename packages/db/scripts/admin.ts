
/**
 * Admin account creation and password management.
 * Supports random passwords and manually supplied passwords.
 */

import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import type { PrismaClient } from "../src/node.ts";

const newId = () => randomBytes(16).toString("hex");

export const newPassword = () =>
  randomBytes(12).toString("base64url");

export const isEmail = (
  s: string | undefined
): s is string =>
  Boolean(s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

export type MakeAdminResult =
  | {
      created: true;
      email: string;
      password: string;
    }
  | {
      created: false;
      email: string;
      wasAdmin: boolean;
    };

/**
 * Create a new administrator.
 * Existing accounts are not modified.
 */
export async function makeAdmin(
  prisma: PrismaClient,
  rawEmail: string,
  name?: string
): Promise<MakeAdminResult> {
  const email = rawEmail.trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, role: true }
  });

  if (existing) {
    return {
      created: false,
      email,
      wasAdmin: existing.role === "admin"
    };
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
      accounts: {
        create: {
          id: newId(),
          accountId: id,
          providerId: "credential",
          password: await hashPassword(password)
        }
      }
    }
  });

  return {
    created: true,
    email,
    password
  };
}

/**
 * Reset an existing account's password.
 *
 * If customPassword is supplied, use it.
 * Otherwise, generate a random password.
 *
 * Revokes all existing sessions.
 */
export async function resetAdminPassword(
  prisma: PrismaClient,
  rawEmail: string,
  customPassword?: string
): Promise<string | null> {
  const email = rawEmail.trim().toLowerCase();

  if (customPassword !== undefined) {
    if (
      customPassword.length < 6 ||
      customPassword.length > 128
    ) {
      throw new Error(
        "Password must contain 6 to 128 characters."
      );
    }
  }

  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      accounts: {
        where: { providerId: "credential" }
      }
    }
  });

  if (!user) return null;

  const password = customPassword ?? newPassword();

  // Better Auth-compatible password hashing.
  const hash = await hashPassword(password);

  const account = user.accounts[0];

  await prisma.$transaction(async (tx) => {
    if (account) {
      await tx.account.update({
        where: { id: account.id },
        data: { password: hash }
      });
    } else {
      await tx.account.create({
        data: {
          id: newId(),
          accountId: user.id,
          providerId: "credential",
          userId: user.id,
          password: hash
        }
      });
    }

    await tx.user.update({
      where: { id: user.id },
      data: { role: "admin" }
    });

    // Sign out all active sessions.
    await tx.session.deleteMany({
      where: { userId: user.id }
    });
  });

  return password;
}
