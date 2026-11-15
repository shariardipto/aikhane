import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// One dev server runs both the admin UI and its Worker API (same origin, so login cookies just work).
// After `prisma generate`, restart it so the Worker picks up the new Prisma client.
export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  server: { port: 5174, strictPort: true },
});
