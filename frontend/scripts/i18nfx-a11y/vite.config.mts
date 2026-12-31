// Vite config for the accessibility harness only (not part of the app build).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/postcss";
import path from "path";

const here = __dirname;
const frontend = path.resolve(here, "../..");

export default defineConfig({
  root: here,
  plugins: [react()],
  css: { postcss: { plugins: [tailwind({ base: frontend })] } },
  define: {
    "process.env.NEXT_PUBLIC_FEATURE_I18N_FX_UI": JSON.stringify("true"),
    "process.env.NEXT_PUBLIC_BACKEND_URL": JSON.stringify(""),
  },
  resolve: {
    alias: [
      { find: /^@\/lib\/api$/, replacement: path.join(here, "stubs/api.ts") },
      { find: /^next\/navigation$/, replacement: path.join(here, "stubs/navigation.ts") },
      { find: /^@\//, replacement: path.join(frontend, "src") + "/" },
    ],
  },
  server: { port: 5199, strictPort: true, host: "127.0.0.1", fs: { allow: [frontend] } },
  logLevel: "warn",
});
