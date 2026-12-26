import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// One HTML file and one small script. The Worker serves the file at every
// page's address, and src/main.tsx draws the page that address names.
const OUT = resolve(import.meta.dirname, "../web-dist");

/** The styles go inside the page, so a page is never drawn without them. */
const styles = {
  name: "styles",
  closeBundle() {
    const page = `${OUT}/index.html`;
    const html = readFileSync(page, "utf8");
    const link = /<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/;
    const css = readFileSync(OUT + html.match(link)[1], "utf8");
    writeFileSync(page, html.replace(link, () => `<style>${css}</style>`));
  },
};

/** The map's streets: one archive here, one file per tile once built (scripts/basemap). */
const tiles = {
  name: "tiles",
  closeBundle() {
    mkdirSync(`${OUT}/tiles`, { recursive: true });
    execFileSync("tar", ["-xf", resolve(import.meta.dirname, "basemap.tar"), "-C", `${OUT}/tiles`]);
  },
};

export default defineConfig({
  plugins: [styles, tiles],
  root: import.meta.dirname,
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: { outDir: OUT, emptyOutDir: true },
});
