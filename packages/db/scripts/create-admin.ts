/**
 * Creates an admin account that can sign in to the admin panel.
 * Admins can only be created here, never from the website.
 *
 *   pnpm admin:create <email> [name]               new admin, prints a generated password
 *   pnpm admin:create <email> --reset-password     existing admin, new generated password
 */
import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { createPrisma } from "../src/node.ts";
import { loadRootEnv } from "./env.ts";

const args = process.argv.slice(2);
const resetPassword = args.includes("--reset-password");
const [rawEmail, ...nameParts] = args.filter((a) => !a.startsWith("--"));
const email = rawEmail?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Usage: pnpm admin:create <email> [name]   |   pnpm admin:create <email> --reset-password");
  process.exit(1);
}

const prisma = createPrisma(loadRootEnv().DATABASE_URL);
const newPassword = () => randomBytes(12).toString("base64url"); // 16 characters

try {
  const existing = await prisma.user.findUnique({ where: { email }, include: { accounts: { where: { providerId: "credential" } } } });

  if (!existing) {
    const password = newPassword();
    const id = randomBytes(16).toString("hex");
    await prisma.user.create({
      data: {
        id,
        email,
        name: nameParts.join(" ") || email.split("@")[0]!,
        emailVerified: true,
        role: "admin",
        accounts: { create: { id: randomBytes(16).toString("hex"), accountId: id, providerId: "credential", password: await hashPassword(password) } },
      },
    });
    console.log(`Admin created.\n  email:    ${email}\n  password: ${password}\nSave this password now; it won't be shown again.`);
  } else if (resetPassword) {
    const password = newPassword();
    const hash = await hashPassword(password);
    const account = existing.accounts[0];
    if (account) await prisma.account.update({ where: { id: account.id }, data: { password: hash } });
    else
      await prisma.account.create({
        data: { id: randomBytes(16).toString("hex"), accountId: existing.id, providerId: "credential", userId: existing.id, password: hash },
      });
    await prisma.user.update({ where: { id: existing.id }, data: { role: "admin" } });
    await prisma.session.deleteMany({ where: { userId: existing.id } });
    console.log(`Password reset and admin role set.\n  email:    ${email}\n  password: ${password}`);
  } else {
    await prisma.user.update({ where: { id: existing.id }, data: { role: "admin" } });
    console.log(`${email} already exists and is now an admin. Sign in with its current password, or re-run with --reset-password.`);
  }
} finally {
  await prisma.$disconnect();
}
