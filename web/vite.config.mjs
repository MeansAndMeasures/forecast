import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// One HTML file and one small script. The Worker serves the file at every
// page's address, and src/main.tsx draws the page that address names.
const OUT = resolve(import.meta.dirname, "../web-dist");

/** The map's streets: one archive here, one file per tile once built (scripts/basemap). */
const tiles = {
  name: "tiles",
  closeBundle() {
    mkdirSync(`${OUT}/tiles`, { recursive: true });
    execFileSync("tar", ["-xf", resolve(import.meta.dirname, "basemap.tar"), "-C", `${OUT}/tiles`]);
  },
};

export default defineConfig({
  plugins: [tiles],
  root: import.meta.dirname,
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: { outDir: OUT, emptyOutDir: true },
});
