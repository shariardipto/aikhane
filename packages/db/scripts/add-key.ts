/**
 * Adds provider API keys to a pool (until the admin panel exists).
 *
 *   pnpm key:add <providerId> <label> <apiKey> [--weight 2] [--daily 1000]
 *   pnpm key:add <providerId> <labelPrefix> --file keys.txt [--weight 2] [--daily 1000]
 *
 * keys.txt: one key per line. Lines starting with # are ignored.
 * Labels become "<labelPrefix> #1", "#2", ... so you can tell accounts apart.
 */
import { readFileSync } from "node:fs";
import { encryptSecret, importEncryptionKey, keyHint } from "@repo/core";
import { createPrisma } from "../src/node.ts";
import { loadRootEnv } from "./env.ts";

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
const [providerId, label, singleKey] = positional;
const file = option("file");
const weight = Number(option("weight") ?? 1);
const daily = option("daily") ? Number(option("daily")) : null;

if (!providerId || !label || (!singleKey && !file)) {
  console.error("Usage: pnpm key:add <providerId> <label> <apiKey> [--weight N] [--daily N]");
  console.error("       pnpm key:add <providerId> <labelPrefix> --file keys.txt [--weight N] [--daily N]");
  process.exit(1);
}

const env = loadRootEnv();
const prisma = createPrisma(env.DATABASE_URL);

try {
  const provider = await prisma.provider.findUnique({ where: { id: providerId } });
  if (!provider) {
    const ids = (await prisma.provider.findMany({ select: { id: true } })).map((p) => p.id);
    throw new Error(`Unknown provider "${providerId}". Known: ${ids.join(", ")}`);
  }

  const secrets = file
    ? readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"))
    : [singleKey!.trim()];

  const encryptionKey = await importEncryptionKey(env.ENCRYPTION_KEY);
  const existing = await prisma.providerKey.findMany({ where: { providerId }, select: { keyHint: true, label: true } });
  let added = 0;

  for (const [i, secret] of secrets.entries()) {
    const hint = keyHint(secret);
    if (existing.some((k) => k.keyHint === hint)) {
      console.warn(`skipped ${hint}: a key ending the same way is already in the ${providerId} pool`);
      continue;
    }
    await prisma.providerKey.create({
      data: {
        providerId,
        label: secrets.length > 1 ? `${label} #${i + 1}` : label,
        encryptedKey: await encryptSecret(encryptionKey, secret),
        keyHint: hint,
        weight,
        dailyRequestLimit: daily,
      },
    });
    added++;
  }

  const total = await prisma.providerKey.count({ where: { providerId, status: "ACTIVE" } });
  console.log(`Added ${added} key(s) to ${provider.name}. Active keys in this pool: ${total}.`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
