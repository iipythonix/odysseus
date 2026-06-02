import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

// The app is served by FastAPI under /app/, so assets must resolve there.
// Build output goes into ../static/reactapp so FastAPI's existing /static mount
// can serve the hashed asset files; FastAPI adds a catch-all for /app routes.
export default defineConfig({
  base: "/app/",
  plugins: [react()],
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  build: {
    outDir: path.resolve(__dirname, "../static/reactapp"),
    emptyOutDir: true,
  },
  server: {
    // dev-only proxy so `npm run dev` can hit the Python API
    proxy: { "/api": "http://127.0.0.1:7000" },
  },
});
