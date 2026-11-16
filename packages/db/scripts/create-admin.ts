/**
 * Creates an admin account that can sign in to the admin panel.
 * Admins can only be created here (or by the seed's default admin, ADMIN_EMAIL), never from the website.
 *
 *   pnpm admin:create <email> [name]               new admin, prints a generated password
 *   pnpm admin:create <email> --reset-password     existing admin, new generated password
 */
import { createPrisma } from "../src/node.ts";
import { isEmail, makeAdmin, resetAdminPassword } from "./admin.ts";
import { loadRootEnv } from "./env.ts";

const args = process.argv.slice(2);
const resetPassword = args.includes("--reset-password");
const [rawEmail, ...nameParts] = args.filter((a) => !a.startsWith("--"));
const email = rawEmail?.trim().toLowerCase();
if (!isEmail(email)) {
  console.error("Usage: pnpm admin:create <email> [name]   |   pnpm admin:create <email> --reset-password");
  process.exit(1);
}

const prisma = createPrisma(loadRootEnv().DATABASE_URL);

try {
  if (resetPassword) {
    const password = await resetAdminPassword(prisma, email);
    console.log(password ? `Password reset and admin role set.\n  email:    ${email}\n  password: ${password}` : `No account with email ${email}.`);
  } else {
    const result = await makeAdmin(prisma, email, nameParts.join(" "));
    if (result.created) console.log(`Admin created.\n  email:    ${email}\n  password: ${result.password}\nSave this password now; it won't be shown again.`);
    else if (result.wasAdmin) console.log(`${email} is already an admin. Forgot the password? Re-run with --reset-password.`);
    else
      console.log(
        `${email} already has an account, so it wasn't made an admin (anyone can sign up with any email).\n` +
          `  To make it an admin with a new password, signed out everywhere: pnpm admin:create ${email} --reset-password\n` +
          `  If you're sure it's yours and want to keep its password: pnpm admin:promote ${email}`,
      );
  }
} finally {
  await prisma.$disconnect();
}
