import { fileURLToPath } from "node:url";
import { config } from "dotenv";

/** Loads the repo-root .env and returns the values the scripts need. */
export function loadRootEnv() {
  config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
  const required = (name: string): string => {
    const value = process.env[name];
    if (!value) {
      console.error(`Missing ${name} in .env. Run "pnpm env:init" at the repo root first.`);
      process.exit(1);
    }
    return value;
  };
  return { DATABASE_URL: required("DATABASE_URL"), ENCRYPTION_KEY: required("ENCRYPTION_KEY") };
}
