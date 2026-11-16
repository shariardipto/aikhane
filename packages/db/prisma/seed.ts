/**
 * Starting data: plans and the empty model categories (Fast, Smart, Expert, Guest, Vision).
 * No providers and no models: providers are connected in the admin panel, their models are
 * discovered from the providers' own lists, and you assign them to categories yourself.
 *
 * Re-running is safe: existing rows are never overwritten, so changes you make later
 * (in the admin panel or Prisma Studio) are kept. It also makes the default admin (ADMIN_EMAIL in .env) while
 * there's no admin yet.
 *
 *   pnpm db:seed
 */
import { isEmail, makeAdmin } from "../scripts/admin.ts";
import { loadRootEnv } from "../scripts/env.ts";
import { CATEGORY_MODELS, createPrisma, type Prisma } from "../src/node.ts";

const env = loadRootEnv();
const prisma = createPrisma(env.DATABASE_URL);

// Limits are in units (~1 normal message on a standard model). Tune them in the admin panel
// once you see how much capacity your providers really have.
const PLANS: Prisma.PlanCreateInput[] = [
  // People chatting without an account, answered by the Guest category.
  {
    id: "guest",
    name: "Guest",
    description: "Chatting without an account. Sign up for more.",
    priceBdt: 0,
    weeklyTokens: 100_000,
    perMinute: 3,
    priority: 0,
    isPublic: false,
    sortOrder: -1,
  },
  // Weekly allowances in weighted tokens (tokens × the effort's multiplier); the 5-hour limit is weekly ÷ 33.6.
  { id: "free", name: "Free", priceBdt: 0, weeklyTokens: 150_000, perMinute: 6, priority: 0, sortOrder: 0 },
  { id: "plus", name: "Plus", priceBdt: 499, weeklyTokens: 1_500_000, perMinute: 10, priority: 1, sortOrder: 1 },
  { id: "pro", name: "Pro", priceBdt: 999, weeklyTokens: 4_000_000, perMinute: 15, priority: 2, sortOrder: 2 },
  {
    id: "max",
    name: "Max",
    priceBdt: 1999,
    weeklyTokens: 10_000_000,
    perMinute: 20,
    priority: 3,
    sortOrder: 3,
  },
];

async function main() {
  for (const plan of PLANS) await prisma.plan.upsert({ where: { id: plan.id }, create: plan, update: {} });

  for (const c of CATEGORY_MODELS) {
    await prisma.model.upsert({
      where: { id: c.id },
      create: {
        id: c.id,
        category: c.category,
        displayName: c.displayName,
        description: c.description,
        menu: c.menu,
        sortOrder: c.sortOrder,
        usageMultiplier: c.usageMultiplier,
      },
      update: { category: c.category, menu: c.menu },
    });
    await prisma.planModel.createMany({ data: c.planIds.map((planId) => ({ planId, modelId: c.id })), skipDuplicates: true });
  }

  const [plans, categories] = await Promise.all([prisma.plan.count(), prisma.model.count({ where: { category: { not: null } } })]);
  console.log(`Seeded: ${plans} plans, ${categories} model categories (empty: connect providers and assign models in the admin panel).`);

  await defaultAdmin();
}

/**
 * The default admin: ADMIN_EMAIL (and optionally ADMIN_NAME) in .env, made only while there's no admin yet, so a new
 * setup or server always gets one and re-running never touches existing admins. A new account gets a made-up
 * password, printed once.
 *
 * An account that already has that email is never made admin here: sign-up emails aren't verified, so someone else
 * could have registered it first. `pnpm admin:create <email> --reset-password` takes it over deliberately (a new
 * password, every session signed out).
 */
async function defaultAdmin() {
  const admins = await prisma.user.count({ where: { role: "admin" } });
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (admins > 0) {
    console.log(`Admin: already set up (${admins} admin account${admins === 1 ? "" : "s"}).`);
    return;
  }
  if (!email) {
    console.log("Admin: none yet. Set ADMIN_EMAIL in .env and run `pnpm db:seed` again, or run `pnpm admin:create <email>`.");
    return;
  }
  if (!isEmail(email)) {
    console.error(`Admin: ADMIN_EMAIL "${email}" isn't an email address.`);
    process.exitCode = 1;
    return;
  }
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    console.warn(
      `Admin: an account with ${email} already exists, so it wasn't made an admin (anyone could have signed up with that email).\n` +
        `  If it's yours, run \`pnpm admin:create ${email} --reset-password\`: it becomes an admin with a new password and is signed out everywhere.`,
    );
    process.exitCode = 1;
    return;
  }
  const result = await makeAdmin(prisma, email, process.env.ADMIN_NAME);
  if (result.created) {
    console.log(
      `Admin created (the default admin from ADMIN_EMAIL).\n  email:    ${email}\n  password: ${result.password}\nSave this password now; it won't be shown again.`,
    );
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
