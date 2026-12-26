import { resolve } from "node:path";
import { defineConfig } from "vite";

// One HTML file and one small script. The Worker serves the file at every
// page's address, and src/main.tsx draws the page that address names.
export default defineConfig({
  root: import.meta.dirname,
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: { outDir: resolve(import.meta.dirname, "../web-dist"), emptyOutDir: true },
});
