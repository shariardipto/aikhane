// Creates .env (scripts, Prisma) and apps/api/.dev.vars (local API) with fresh secrets.
// Safe to re-run: existing files are left alone.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const DATABASE_URL = "postgresql://app:app@localhost:5544/everythingfree";

function readVar(file, name) {
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim() || undefined;
}

// Both files must share one ENCRYPTION_KEY, or the API can't read keys the scripts saved.
const encryptionKey = readVar(".env", "ENCRYPTION_KEY") ?? readVar("apps/api/.dev.vars", "ENCRYPTION_KEY") ?? randomBytes(32).toString("base64");

const files = {
  ".env": `# Used by Prisma and the scripts in packages/db. Never commit this file.
DATABASE_URL=${DATABASE_URL}
ENCRYPTION_KEY=${encryptionKey}
# The default admin: "pnpm db:seed" creates this account (and prints its password once) while there's no admin yet.
ADMIN_EMAIL=
# ADMIN_NAME=
`,
  "apps/api/.dev.vars": `# Local values for "pnpm dev". Never commit this file.
ENVIRONMENT=development
DATABASE_URL=${DATABASE_URL}
ENCRYPTION_KEY=${encryptionKey}
BETTER_AUTH_SECRET=${randomBytes(32).toString("base64")}
BETTER_AUTH_URL=http://localhost:8787
TRUSTED_ORIGINS=http://localhost:3000,http://localhost:5173
REQUIRE_PHONE_VERIFICATION=false
SMS_PROVIDER=console
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# TURNSTILE_SECRET_KEY=
`,
  "apps/admin/.dev.vars": `# Local values for "pnpm dev:admin". Never commit this file.
ENVIRONMENT=development
DATABASE_URL=${DATABASE_URL}
ENCRYPTION_KEY=${encryptionKey}
BETTER_AUTH_SECRET=${randomBytes(32).toString("base64")}
BETTER_AUTH_URL=http://localhost:5174
TRUSTED_ORIGINS=http://localhost:5174
AUTH_COOKIE_PREFIX=ef-admin
`,
};

for (const [file, content] of Object.entries(files)) {
  if (existsSync(file)) {
    console.log(`• ${file} already exists, leaving it alone`);
  } else {
    writeFileSync(file, content);
    console.log(`✓ created ${file}`);
  }
}
