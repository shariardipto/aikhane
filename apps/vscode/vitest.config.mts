import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The real vscode module exists only inside the editor: tests get a small stand-in.
  resolve: { alias: { vscode: fileURLToPath(new URL("./test/vscode-stub.ts", import.meta.url)) } },
});
