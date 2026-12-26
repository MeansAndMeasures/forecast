/**
 * The public-field contract (reconstruction plan steps 115 to 149).
 *
 * This is the only shape the public pages read. src/public/assemble.ts builds
 * it from stored records and GET /public/current serves it. It holds readings
 * with their labels: alerts, conditions now, the next few days, then the metro.
 *
 * Every reading names its evidence, and every evidence reference resolves to
 * an entry in `evidence`: the source, when it was observed, when Forecast
 * fetched it, and where the raw record is.
 */
import { z } from "zod";

const when = z.number().nullable();
/** `[lon, lat]`, the order maps take. */
const spot = z.tuple([z.number(), z.number()]);

export const EvidenceSchema = z.object({
  source: z.string(),
  name: z.string(),
  observed_at: when,
  retrieved_at: z.number(),
  /** Address of the raw records this came from. */
  href: z.string(),
  /** The record as upstream sent it, when that is one short line. */
  raw: z.string().optional(),
});

export const AlertSchema = z.object({
  id: z.string(),
  event: z.string().min(1),
  /** "Winter Weather Advisory, 3 AM to 3 PM Wednesday" */
  headline: z.string().min(1),
  phase: z.enum(["now", "ahead"]),
  effective_from: when,
  effective_until: when,
  /** The issuer's own text, by section. */
  what: z.string(),
  impacts: z.string().nullable(),
  instructions: z.string().nullable(),
  issuer: z.string(),
  area: z.string().nullable(),
  /** The metro counties it names, by FIPS code. */
  counties: z.array(z.string()),
  evidence: z.string(),
});

export const StationSchema = z.object({
  id: z.string(),
  name: z.string(),
  lat: z.number(),
  lon: z.number(),
  /** "Overcast", "Snow"; null when the station reported neither. */
  sky: z.string().nullable(),
  temperature_f: z.number().nullable(),
  /** "Wind chill" or "Heat index", when it applies. */
  feels_like: z.object({ label: z.string(), f: z.number() }).nullable(),
  /** "NW 15 mph, gusts to 24" */
  wind: z.string().nullable(),
  wind_mph: z.number().nullable(),
  /** Degrees the wind comes from; null when calm, variable or unreported. */
  wind_from_deg: z.number().nullable(),
  humidity_pct: z.number().nullable(),
  dewpoint_f: z.number().nullable(),
  visibility_mi: z.number().nullable(),
  barometer_in: z.number().nullable(),
  observed_at: z.number(),
  evidence: z.string(),
});

export const AirReadingSchema = z.object({
  pollutant: z.string(),
  aqi: z.number(),
  category: z.string(),
  site: z.string(),
  /** Where the monitor stands; null for one that isn't on the list in src/sources/airnow.ts. */
  at: spot.nullable(),
  observed_at: z.number(),
  evidence: z.string(),
});

export const PeriodSchema = z.object({
  /** "Tonight", "Wednesday", "Wednesday night" */
  name: z.string(),
  start: z.number(),
  end: z.number(),
  night: z.boolean(),
  temperature_f: z.number(),
  /** "80% chance of snow", "snow 1.5 in", "gusts to 45 mph" */
  lines: z.array(z.string()),
  /** The picture beside it; null when the forecast has no cloud cover. */
  look: z.enum(["clear", "partly", "cloudy", "rain", "snow"]).nullable(),
  /** The official alert whose window touches this period. */
  alert: z.string().nullable(),
});

export const CardSchema = z.object({
  topic: z.string(),
  title: z.string(),
  basis: z.enum(["reported", "forecast"]),
  summary: z.string(),
  /** What the pages say; null when no feed stands behind the card, and then the pages leave it out. */
  plain: z.string().nullable(),
  /** `at` places an item on the map; `lines` draw it there. */
  items: z.array(z.object({ name: z.string(), text: z.string(), flag: z.boolean().optional(), at: spot.optional(), lines: z.array(z.array(spot)).optional() })),
  checked_at: when,
  sources: z.array(z.string()),
});

export const CoverageSchema = z.object({
  source: z.string(),
  name: z.string(),
  what: z.string(),
  state: z.enum(["reporting", "none_found", "not_reporting", "off"]),
  /** Newest reading, or the newest answer for a source of notices. */
  latest_at: when,
  /** Its records, or null when the feed's terms bar passing them on. */
  href: z.string().nullable(),
});

export const PublicFieldSchema = z.object({
  contract: z.literal(1),
  generated_at: z.number(),
  place: z.object({
    label: z.string(),
    lat: z.number(),
    lon: z.number(),
    radius_miles: z.number(),
  }),
  /** One line for link previews: "54°F Downtown, overcast, wind NW 15 mph." */
  summary: z.string().min(1),
  alerts: z.array(AlertSchema),
  /** When the alert feed last answered; null when it isn't answering. */
  alerts_checked_at: when,
  /** Nearest first. The first one speaks for "now". */
  stations: z.array(StationSchema),
  /** Highest first. */
  air: z.array(AirReadingSchema),
  forecast: z
    .object({ county: z.string(), issued_at: when, periods: z.array(PeriodSchema), evidence: z.string() })
    .nullable(),
  /** Fires seen by satellite within the radius; null when the feed isn't answering. */
  fires: z.number().nullable(),
  fires_at: z.array(spot),
  around: z.array(CardSchema),
  coverage: z.array(CoverageSchema),
  evidence: z.record(EvidenceSchema),
});

export type Evidence = z.infer<typeof EvidenceSchema>;
export type Alert = z.infer<typeof AlertSchema>;
export type StationReading = z.infer<typeof StationSchema>;
export type AirReading = z.infer<typeof AirReadingSchema>;
export type Period = z.infer<typeof PeriodSchema>;
export type Card = z.infer<typeof CardSchema>;
export type Coverage = z.infer<typeof CoverageSchema>;
export type PublicField = z.infer<typeof PublicFieldSchema>;

/** Steps 125 to 127: every evidence reference that resolves to nothing. */
export function danglingEvidence(field: PublicField): string[] {
  const refs = [
    ...field.alerts.map((a) => a.evidence),
    ...field.stations.map((s) => s.evidence),
    ...field.air.map((a) => a.evidence),
    ...(field.forecast ? [field.forecast.evidence] : []),
  ];
  return [...new Set(refs)].filter((id) => !(id in field.evidence));
}
