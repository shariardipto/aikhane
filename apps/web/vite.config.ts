import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The chat app talks to the API on the same origin (/api/*). In development Vite forwards
// those calls to the API Worker, so login cookies work without any CORS setup.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8787" },
      "/health": { target: "http://127.0.0.1:8787" },
    },
  },
});
