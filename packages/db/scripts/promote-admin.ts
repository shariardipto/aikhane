/**
 * Gives an existing user the admin role.
 *
 *   pnpm admin:promote <email>
 */
import { createPrisma } from "../src/node.ts";
import { loadRootEnv } from "./env.ts";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error("Usage: pnpm admin:promote <email>");
  process.exit(1);
}

const prisma = createPrisma(loadRootEnv().DATABASE_URL);
try {
  const result = await prisma.user.updateMany({ where: { email }, data: { role: "admin" } });
  console.log(result.count ? `${email} is now an admin.` : `No user with email ${email}. Sign up first.`);
} finally {
  await prisma.$disconnect();
}
