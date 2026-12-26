/**
 * Cuts the layers overture.py wrote into gzipped vector tiles, zoom 6 to 12,
 * and packs them into the one file the build unpacks (web/vite.config.mjs).
 *
 *   node --max-old-space-size=6000 scripts/basemap/tiles.mjs /tmp/basemap web/basemap.tar
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import GeoJSONVT from "geojson-vt";
import vtpbf from "vt-pbf";

const [from, to] = process.argv.slice(2);
const [WEST, SOUTH, EAST, NORTH] = [-95.45, 38.25, -93.3, 39.9];
const LAYERS = ["counties", "green", "water", "rivers", "roads", "lines", "towns"];
const [MIN, MAX] = [6, 12];

const col = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const row = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

const cut = LAYERS.map((name) => [
  name,
  new GeoJSONVT(JSON.parse(readFileSync(join(from, `${name}.json`), "utf8")), { maxZoom: MAX, indexMaxZoom: 5, tolerance: 4, buffer: name === "towns" ? 0 : 48, extent: 4096 }),
]);

const dir = mkdtempSync(join(tmpdir(), "tiles-"));
let count = 0, bytes = 0;
for (let z = MIN; z <= MAX; z++) {
  for (let x = col(WEST, z); x <= col(EAST, z); x++) {
    mkdirSync(join(dir, `${z}/${x}`), { recursive: true });
    for (let y = row(NORTH, z); y <= row(SOUTH, z); y++) {
      const layers = {};
      for (const [name, index] of cut) {
        const tile = index.getTile(z, x, y);
        // `_z` is the zoom a feature first shows at. Far out, a street has no room for its name.
        const features = (tile?.features ?? []).filter((f) => f.tags._z <= z).map((f) => {
          const { _z, ...tags } = f.tags;
          if (name === "roads" && z < 10) delete tags.name;
          return { ...f, tags };
        });
        if (features.length) layers[name] = { ...tile, features };
      }
      if (Object.keys(layers).length === 0) continue;
      const data = gzipSync(vtpbf.fromGeojsonVt(layers, { version: 2, extent: 4096 }), { level: 9 });
      writeFileSync(join(dir, `${z}/${x}/${y}.bin`), data);
      count++;
      bytes += data.length;
    }
  }
}
execFileSync("tar", ["-cf", resolve(to), "--owner=0", "--group=0", "--mtime=2026-01-01", "--sort=name", "-C", dir, "."]);
rmSync(dir, { recursive: true });
console.log(`${count} tiles, ${(bytes / 1e6).toFixed(1)} MB`);
