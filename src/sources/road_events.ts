/**
 * Work zones, closures and detours from the two state road departments, both
 * published in the national WZDx format: MoDOT for Missouri, KDOT for Kansas.
 *
 * They are two sources, not one, so a state whose feed is down reads as
 * missing instead of as a state with no closures. Both files cover a whole
 * state; events outside the metro counties are dropped before validation. The path of
 * each road segment is thinned to points that bend it by 15 yards or more;
 * nothing else is changed.
 */
import { z } from "zod";
import { inMetro, inMetroCounty } from "../metro";
import { HOUR, parseUpstreamTime } from "../temporal";
import { Source, fetchJson, parseOrThrow } from "./types";

const text = z.string().nullable().optional();

export const RoadEventSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  event_type: z.string(),
  road_names: z.array(z.string()),
  direction: text,
  description: text,
  update_date: text,
  start_date: z.string(),
  end_date: text,
  vehicle_impact: text,
  event_status: text,
  /** First and last point of the segment, `[lon, lat]`. */
  ends: z.array(z.tuple([z.number(), z.number()])),
  /** The segment itself, thinned. Snapshots before 2026-12-26 have only its ends. */
  path: z.array(z.tuple([z.number(), z.number()])).optional(),
});
export type RoadEvent = z.infer<typeof RoadEventSchema>;

const FeedSchema = z.object({
  features: z.array(z.object({ geometry: z.unknown(), properties: z.record(z.unknown()) }).passthrough()),
});

type Position = [number, number];

/** Every `[lon, lat]` in a GeoJSON geometry, whatever its type. */
function positions(geometry: unknown): Position[] {
  const out: Position[] = [];
  const walk = (c: unknown) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number" && typeof c[1] === "number") out.push([c[0], c[1]]);
    else c.forEach(walk);
  };
  walk((geometry as { coordinates?: unknown } | null)?.coordinates);
  return out;
}

/** The path without the points that hardly bend it (Douglas-Peucker). */
function thin(path: Position[], degrees = 0.00015): Position[] {
  if (path.length < 3) return path;
  const [a, b] = [path[0], path[path.length - 1]];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  const off = (p: Position) => (length ? Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / length : Math.hypot(p[0] - a[0], p[1] - a[1]));
  let far = 0;
  for (let i = 1; i < path.length - 1; i++) if (off(path[i]) > (far ? off(path[far]) : degrees)) far = i;
  return far ? [...thin(path.slice(0, far + 1), degrees).slice(0, -1), ...thin(path.slice(far), degrees)] : [a, b];
}
/** Five decimals is about a yard. */
const rounded = (path: Position[]) => path.map(([lon, lat]): Position => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]);

const UPCOMING_MS = 7 * 24 * HOUR;

export function decodeRoadEvents(name: string, raw: unknown, now: number): RoadEvent[] {
  const { features } = parseOrThrow(name, FeedSchema, raw);
  // A whole state with nothing going on is a broken file, not a quiet day.
  if (features.length === 0) throw new Error(`${name} answered with no events for the whole state`);
  const rows: unknown[] = [];
  for (const f of features) {
    const path = positions(f.geometry);
    if (!path.some(([lon, lat]) => inMetroCounty(lat, lon))) continue;
    const p = f.properties;
    const core = (p.core_details ?? {}) as Record<string, unknown>;
    const starts = parseUpstreamTime(p.start_date as string);
    const ends = parseUpstreamTime(p.end_date as string);
    if (ends !== null && ends < now) continue;
    if (starts !== null && starts > now + UPCOMING_MS) continue;
    rows.push({
      id: f.id,
      event_type: core.event_type,
      road_names: core.road_names,
      direction: core.direction,
      description: core.description,
      update_date: core.update_date,
      start_date: p.start_date,
      end_date: p.end_date,
      vehicle_impact: p.vehicle_impact,
      event_status: p.event_status,
      ends: path.length > 1 ? [path[0], path[path.length - 1]] : path,
      ...(path.length > 2 ? { path: rounded(thin(path)) } : {}),
    });
  }
  return parseOrThrow(name, z.array(RoadEventSchema), rows);
}

/** Events in effect now. A cancelled or finished event is never in effect. */
export function roadEventInEffect(e: RoadEvent, now: number): boolean {
  if (/^(cancelled|completed|planned|pending)$/.test(e.event_status ?? "")) return false;
  const starts = parseUpstreamTime(e.start_date);
  const ends = parseUpstreamTime(e.end_date);
  return starts !== null && starts <= now && (ends === null || ends > now);
}

function roadSource(name: string, label: string, url: string, headers?: Record<string, string>): Source<RoadEvent> {
  return {
    name,
    context: true,
    cadenceMs: HOUR,
    schema: z.array(RoadEventSchema) as Source<RoadEvent>["schema"],
    isEnabled: inMetro,
    async fetch() {
      return decodeRoadEvents(label, await fetchJson(label, url, headers), Date.now());
    },
    observedAt(data) {
      const times = data.flatMap((e) => parseUpstreamTime(e.update_date) ?? parseUpstreamTime(e.start_date) ?? []);
      if (times.length === 0) times.push(Date.now());
      return { min: Math.floor(Math.min(...times) / 1000), max: Math.floor(Math.max(...times) / 1000) };
    },
  };
}

export const modotRoadsSource = roadSource(
  "MODOT_ROADS",
  "MoDOT road events",
  "https://traveler.modot.org/timconfig/feed/desktop/mo_wzdx.json",
  // MoDOT's server answered 403 to the plain name the other feeds take.
  { "User-Agent": "Mozilla/5.0 (compatible; MeansMeasuresForecast/2.0; +https://forecast.meansandmeasures.com/)" },
);
export const kdotRoadsSource = roadSource("KDOT_ROADS", "KDOT road events", "https://ks.carsprogram.org/carsapi_v1/api/wzdx");
