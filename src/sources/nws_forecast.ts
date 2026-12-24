/**
 * National Weather Service hourly forecast grid, one point per metro county.
 *
 * Each record is one county's grid cell with the layers people plan around,
 * kept in the upstream's own units and `validTime/value` pairs, cut to the
 * first 60 hours after the forecast was issued.
 */
import { z } from "zod";
import { METRO_COUNTIES, inMetro } from "../metro";
import { HOUR } from "../temporal";
import { Source, boundsFrom, fetchJson, parseOrThrow } from "./types";

export const FORECAST_LAYERS = [
  "temperature",
  "apparentTemperature",
  "windGust",
  "probabilityOfPrecipitation",
  "quantitativePrecipitation",
  "snowfallAmount",
  "iceAccumulation",
  "skyCover",
] as const;
export type ForecastLayerName = (typeof FORECAST_LAYERS)[number];

const LayerSchema = z.object({
  uom: z.string().optional(),
  values: z.array(z.object({ validTime: z.string(), value: z.number().nullable() })),
});
export type ForecastLayer = z.infer<typeof LayerSchema>;

export const NwsForecastSchema = z.object({
  county: z.string(),
  state: z.string(),
  fips: z.string(),
  gridId: z.string(),
  gridX: z.number(),
  gridY: z.number(),
  updateTime: z.string(),
  layers: z.record(LayerSchema),
});
export type NwsForecast = z.infer<typeof NwsForecastSchema>;

const PointSchema = z.object({
  properties: z.object({ gridId: z.string(), gridX: z.number(), gridY: z.number() }),
});
const GridSchema = z.object({
  properties: z
    .object({
      updateTime: z.string(),
      ...(Object.fromEntries(FORECAST_LAYERS.map((l) => [l, LayerSchema.optional()])) as Record<
        ForecastLayerName,
        z.ZodOptional<typeof LayerSchema>
      >),
    })
    .passthrough(),
});

const KEEP_MS = 60 * HOUR;

/** `2026-12-22T14:00:00+00:00/PT2H` as epoch ms, end exclusive. Null when unreadable. */
export function parseValidTime(validTime: string): { start: number; end: number } | null {
  const [at, duration] = validTime.split("/");
  const start = Date.parse(at);
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(duration ?? "");
  if (!Number.isFinite(start) || !m) return null;
  const length = (Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * HOUR + Number(m[3] ?? 0) * 60_000;
  return length > 0 ? { start, end: start + length } : null;
}

/** A point's grid cell never moves in practice; remember it for the isolate's life. */
const gridCells = new Map<string, z.infer<typeof PointSchema>["properties"]>();

export function clearGridCellCache(): void {
  gridCells.clear();
}

async function countyForecast(c: (typeof METRO_COUNTIES)[number]): Promise<NwsForecast> {
  let cell = gridCells.get(c.fips);
  if (!cell) {
    const url = `https://api.weather.gov/points/${c.lat},${c.lon}`;
    cell = parseOrThrow("NWS point", PointSchema, await fetchJson("NWS point", url, { Accept: "application/geo+json" })).properties;
    gridCells.set(c.fips, cell);
  }
  const url = `https://api.weather.gov/gridpoints/${cell.gridId}/${cell.gridX},${cell.gridY}`;
  let raw: unknown;
  try {
    raw = await fetchJson("NWS forecast", url, { Accept: "application/geo+json" });
  } catch (err) {
    gridCells.delete(c.fips); // NWS does redraw grids now and then; look the point up again next time.
    throw err;
  }
  const grid = parseOrThrow("NWS forecast", GridSchema, raw).properties;
  const until = Date.parse(grid.updateTime) + KEEP_MS;
  const layers: Record<string, ForecastLayer> = {};
  for (const name of FORECAST_LAYERS) {
    const layer = grid[name] as ForecastLayer | undefined;
    if (!layer || layer.values.length === 0) continue;
    layers[name] = {
      uom: layer.uom,
      values: layer.values
        .filter((v) => (parseValidTime(v.validTime)?.start ?? Infinity) < until)
        .map((v) => ({ validTime: v.validTime, value: v.value })),
    };
  }
  return {
    county: c.name,
    state: c.state,
    fips: c.fips,
    gridId: cell.gridId,
    gridX: cell.gridX,
    gridY: cell.gridY,
    updateTime: grid.updateTime,
    layers,
  };
}

export const nwsForecastSource: Source<NwsForecast> = {
  name: "NWS_FORECAST",
  context: true,
  cadenceMs: HOUR,
  schema: z.array(NwsForecastSchema),
  isEnabled: inMetro,
  async fetch() {
    const results = await Promise.allSettled(METRO_COUNTIES.map(countyForecast));
    const rows = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    // One county's grid being down shouldn't hide the other six.
    if (rows.length === 0) throw (results[0] as PromiseRejectedResult).reason;
    return rows;
  },
  observedAt(data) {
    return boundsFrom(data, (f) => Math.floor(Date.parse(f.updateTime) / 1000));
  },
};
