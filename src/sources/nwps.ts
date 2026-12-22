/**
 * Creek and river gauges from NOAA's National Water Prediction Service.
 *
 * The service marks "no reading" with sentinels (a level of -999, a year-1
 * timestamp, categories such as `obs_not_current`). They are stored as sent
 * and read through `gaugeReading`, so a silent gauge is never "not flooding".
 */
import { z } from "zod";
import { inMetro } from "../metro";
import { HOUR, MINUTE } from "../temporal";
import { Source, fetchJson, parseOrThrow } from "./types";

const StageSchema = z.object({
  primary: z.number(),
  primaryUnit: z.string(),
  secondary: z.number().optional(),
  secondaryUnit: z.string().optional(),
  floodCategory: z.string(),
  validTime: z.string(),
});
export type GaugeStage = z.infer<typeof StageSchema>;

export const NwpsGaugeSchema = z.object({
  lid: z.string(),
  name: z.string(),
  state: z.object({ abbreviation: z.string() }).optional(),
  latitude: z.number(),
  longitude: z.number(),
  status: z.object({ observed: StageSchema, forecast: StageSchema.optional() }),
});
export type NwpsGauge = z.infer<typeof NwpsGaugeSchema>;

const ResponseSchema = z.object({ gauges: z.array(NwpsGaugeSchema) });

/** Flood categories in rising order; anything else is not a flood category. */
export const FLOOD_LEVELS = ["no_flooding", "action", "minor", "moderate", "major"] as const;

const READING_MAX_AGE_MS = 6 * HOUR;

/** The stage as a real reading, or null when the service sent a stand-in for none. */
export function gaugeReading(stage: GaugeStage | undefined): { at: number; level: number; unit: string; flood: number | null } | null {
  if (!stage || stage.primary <= -999) return null;
  const at = Date.parse(stage.validTime);
  if (!Number.isFinite(at) || at <= 0) return null;
  const flood = FLOOD_LEVELS.indexOf(stage.floodCategory as (typeof FLOOD_LEVELS)[number]);
  return { at, level: stage.primary, unit: stage.primaryUnit, flood: flood === -1 ? null : flood };
}

/** The observed reading when it is recent enough to speak for now. */
export function currentGaugeReading(g: NwpsGauge, now: number) {
  if (/^(obs_not_current|out_of_service)$/.test(g.status.observed.floodCategory)) return null;
  const r = gaugeReading(g.status.observed);
  return r && now - r.at <= READING_MAX_AGE_MS ? r : null;
}

export const nwpsSource: Source<NwpsGauge> = {
  name: "NWPS",
  context: true,
  cadenceMs: 15 * MINUTE,
  schema: z.array(NwpsGaugeSchema),
  isEnabled: inMetro,
  async fetch(ctx) {
    const dLat = ctx.radiusMiles / 69;
    const dLon = ctx.radiusMiles / (69 * Math.cos((ctx.lat * Math.PI) / 180));
    const box = new URLSearchParams({
      "bbox.xmin": (ctx.lon - dLon).toFixed(4),
      "bbox.ymin": (ctx.lat - dLat).toFixed(4),
      "bbox.xmax": (ctx.lon + dLon).toFixed(4),
      "bbox.ymax": (ctx.lat + dLat).toFixed(4),
      srid: "EPSG_4326",
    });
    const raw = await fetchJson("NWPS", `https://api.water.noaa.gov/nwps/v1/gauges?${box}`);
    return parseOrThrow("NWPS", ResponseSchema, raw).gauges;
  },
  observedAt(data) {
    const times = data.flatMap((g) => gaugeReading(g.status.observed)?.at ?? []).map((t) => Math.floor(t / 1000));
    if (times.length === 0) times.push(Math.floor(Date.now() / 1000));
    return { min: Math.min(...times), max: Math.max(...times) };
  },
};
