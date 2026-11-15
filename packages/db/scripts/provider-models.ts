/**
 * Lists the model names a provider actually offers, using one of your keys.
 * Use it to check the upstream names in your model routes.
 *
 *   pnpm provider:models <providerId>
 */
import { decryptSecret, importEncryptionKey } from "@repo/core";
import { createPrisma } from "../src/node.ts";
import { loadRootEnv } from "./env.ts";

const providerId = process.argv[2];
if (!providerId) {
  console.error("Usage: pnpm provider:models <providerId>");
  process.exit(1);
}

const env = loadRootEnv();
const prisma = createPrisma(env.DATABASE_URL);

try {
  const provider = await prisma.provider.findUnique({
    where: { id: providerId },
    include: { keys: { where: { status: "ACTIVE" }, take: 1 }, routes: true },
  });
  if (!provider) throw new Error(`Unknown provider "${providerId}"`);
  const key = provider.keys[0];
  if (!key) throw new Error(`No active key for ${provider.name}. Add one with pnpm key:add first.`);

  const apiKey = await decryptSecret(await importEncryptionKey(env.ENCRYPTION_KEY), key.encryptedKey);
  const res = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/models`, { headers: { authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw new Error(`${provider.name} returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const body = (await res.json()) as { data?: Array<{ id: string }> };
  const available = new Set((body.data ?? []).map((m) => m.id));
  console.log(`${provider.name}: ${available.size} models\n`);
  for (const id of [...available].sort()) console.log(`  ${id}`);

  const missing = provider.routes.filter((r) => !available.has(r.upstreamModel));
  if (missing.length) {
    console.log(`\n⚠ Routes pointing at models this provider doesn't list:`);
    for (const r of missing) console.log(`  ${r.modelId} -> ${r.upstreamModel}`);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
