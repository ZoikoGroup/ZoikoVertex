// Vite config for the ISOLATED LOCAL PREVIEW of the i18n/FX features (not part of the app build).
// The page mounts the real components; /api goes to the local preview backend
// (backend/scripts/i18nfx-preview/server.ts), which has no route to Supabase.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";
import path from "path";

const here = __dirname;
const frontend = path.resolve(here, "../..");
const previewLocales = process.env.PREVIEW_LOCALES ?? "";
if (!previewLocales) throw new Error("set PREVIEW_LOCALES (same list as the preview backend)");

export default defineConfig({
  root: here,
  plugins: [react()],
  css: { postcss: { plugins: [tailwind({ base: frontend })] } },
  define: {
    // Local preview only: these values exist in this dev server, never in the app's env files.
    "process.env.NEXT_PUBLIC_FEATURE_I18N_FX_UI": JSON.stringify("true"),
    "process.env.NEXT_PUBLIC_I18N_ALLOW_UNREVIEWED_PREVIEW": JSON.stringify("true"),
    "process.env.NEXT_PUBLIC_I18N_PREVIEW_LOCALES": JSON.stringify(previewLocales),
    "process.env.NEXT_PUBLIC_BACKEND_URL": JSON.stringify(""),
    "process.env.NODE_ENV": JSON.stringify("development"),
  },
  resolve: {
    alias: [
      { find: /^@\/lib\/api$/, replacement: path.join(here, "stubs/api.ts") },
      { find: /^next\/navigation$/, replacement: path.join(here, "stubs/navigation.ts") },
      { find: /^@\//, replacement: path.join(frontend, "src") + "/" },
    ],
  },
  server: {
    port: 5198, strictPort: true, host: "127.0.0.1", fs: { allow: [frontend] },
    proxy: { "/api": { target: `http://127.0.0.1:${process.env.PREVIEW_BACKEND_PORT ?? 5106}`, changeOrigin: false } },
  },
  logLevel: "warn",
});
