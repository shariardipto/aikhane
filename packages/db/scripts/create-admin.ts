
import { createPrisma } from "../src/node.ts";
import {
  isEmail,
  makeAdmin,
  resetAdminPassword
} from "./admin.ts";
import { loadRootEnv } from "./env.ts";

const args = process.argv.slice(2);

const resetPassword = args.includes("--reset-password");
const manualPassword = args.includes("--manual-password");

const [rawEmail, ...nameParts] = args.filter(
  (a) => !a.startsWith("--")
);

const email = rawEmail?.trim().toLowerCase();

if (!isEmail(email)) {
  console.error(
    "Usage: pnpm admin:create <email> " +
    "[--reset-password] [--manual-password]"
  );
  process.exit(1);
}

if (manualPassword && !resetPassword) {
  throw new Error(
    "--manual-password requires --reset-password"
  );
}

const databaseUrl = loadRootEnv().DATABASE_URL;

const suppliedPassword = manualPassword
  ? process.env.ADMIN_NEW_PASSWORD
  : undefined;

if (manualPassword) {
  if (!suppliedPassword) {
    throw new Error("ADMIN_NEW_PASSWORD is missing.");
  }

  // Prevent accidental changes to local development data.
  if (
    !process.env.DATABASE_URL ||
    process.env.DATABASE_URL !== databaseUrl
  ) {
    throw new Error(
      "Production DATABASE_URL is not configured correctly."
    );
  }

  const target = new URL(databaseUrl);

  if (
    !target.hostname.endsWith(".neon.tech") ||
    target.pathname !== "/neondb"
  ) {
    throw new Error(
      "STOP: Expected Neon production database."
    );
  }

  console.log(
    "Target database:",
    target.hostname,
    target.pathname
  );
}

const prisma = createPrisma(databaseUrl);

try {
  if (resetPassword) {
    const password = await resetAdminPassword(
      prisma,
      email,
      suppliedPassword
    );

    if (!password) {
      console.log(`No account with email ${email}.`);
    } else if (manualPassword) {
      console.log("Admin password updated successfully.");
      console.log("All existing sessions revoked.");
    } else {
      console.log(
        `Password reset and admin role set.\n` +
        `email: ${email}\n` +
        `password: ${password}`
      );
    }
  } else {
    const result = await makeAdmin(
      prisma,
      email,
      nameParts.join(" ")
    );

    if (result.created) {
      console.log(
        `Admin created.\n` +
        `email: ${email}\n` +
        `password: ${result.password}\n` +
        `Save this password now.`
      );
    } else if (result.wasAdmin) {
      console.log(
        `${email} is already an admin. ` +
        `Use --reset-password to reset it.`
      );
    } else {
      console.log(
        `${email} already has an account. ` +
        `Use --reset-password to reset and promote it, ` +
        `or admin:promote to preserve its password.`
      );
    }
  }
} finally {
  await prisma.$disconnect();
}
