/**
 * RideKC service alerts and live bus positions, on both sides of the state
 * line, from Swiftly, the company that runs RideKC's real-time feed. Both are
 * GTFS-realtime asked for as JSON:
 * https://docs.goswift.ly/docs/realtime-standalone/d08fc97489edb-swiftly-api-reference
 *
 * Swiftly's license (https://www.goswift.ly/api-license) lets Forecast show the
 * data and bars passing it on, so both sources are `restricted`.
 */
import { z } from "zod";
import { inMetro } from "../metro";
import { MINUTE } from "../temporal";
import { Source, SourceContext, boundsFrom, fetchJson, parseOrThrow } from "./types";

const BASE = "https://api.goswift.ly/real-time/kcata";

// ── What Forecast keeps ────────────────────────────────────────────────────

const text = z.string().nullable();
/** Epoch seconds, as GTFS-realtime writes every time. */
const instant = z.number().nullable();

export const RideKcAlertSchema = z.object({
  id: z.string(),
  header: text,
  description: text,
  /** GTFS-realtime names, e.g. DETOUR and CONSTRUCTION. */
  effect: text,
  cause: text,
  /** When it applies. Empty means for as long as the feed carries it. */
  periods: z.array(z.object({ start: instant, end: instant })),
  route_ids: z.array(z.string()),
});
export type RideKcAlert = z.infer<typeof RideKcAlertSchema>;

export const RideKcVehicleSchema = z.object({
  vehicle_id: z.string(),
  route_id: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  bearing: z.number().nullable(),
  /** Meters per second. */
  speed: z.number().nullable(),
  /** Epoch seconds of the bus's own report. */
  reported_at: z.number(),
});
export type RideKcVehicle = z.infer<typeof RideKcVehicleSchema>;

// ── What Swiftly sends ─────────────────────────────────────────────────────

const id = z.union([z.string(), z.number()]).transform(String);
/** JSON made from protocol buffers writes 64-bit times as strings. Zero means unset. */
const time = z
  .union([z.string().regex(/^\d+$/), z.number()])
  .nullish()
  .transform((v) => Number(v ?? 0) || null);
const words = z
  .object({ translation: z.array(z.object({ text: z.string(), language: z.string().nullish() })).default([]) })
  .nullish()
  .transform((t) => {
    const said = t?.translation ?? [];
    return (said.find((x) => !x.language || /^en/i.test(x.language)) ?? said[0])?.text.trim() || null;
  });
const name = z.string().nullish().transform((v) => v ?? null);

const AlertEntity = z.object({
  id,
  alert: z.object({
    active_period: z.array(z.object({ start: time, end: time })).default([]),
    informed_entity: z.array(z.object({ route_id: id.nullish() })).default([]),
    cause: name,
    effect: name,
    header_text: words,
    description_text: words,
  }),
});

const VehicleEntity = z.object({
  id,
  vehicle: z.object({
    trip: z.object({ route_id: id.nullish() }).nullish(),
    position: z.object({ latitude: z.number(), longitude: z.number(), bearing: z.number().nullish(), speed: z.number().nullish() }).nullish(),
    timestamp: time,
    vehicle: z.object({ id: id.nullish() }).nullish(),
  }),
});

/** `activePeriod` to `active_period`, all the way down: JSON writers use either. */
function snakeKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(snakeKeys);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), snakeKeys(x)]));
}

/**
 * The feed's entities. The header is always there, so an answer without one is
 * a broken answer; a feed with nothing to say leaves the entity list out.
 */
async function swiftly<T extends z.ZodTypeAny>(label: string, path: string, entity: T, ctx: SourceContext): Promise<z.infer<T>[]> {
  const raw = snakeKeys(await fetchJson(label, `${BASE}/${path}?format=json`, { Authorization: ctx.env.SWIFTLY_API_KEY! }));
  const feed = z.object({ header: z.object({ timestamp: time }), entity: z.array(entity).nullish(), entities: z.array(entity).nullish() });
  const body = parseOrThrow(label, feed, raw);
  return (body.entity ?? body.entities ?? []) as z.infer<T>[];
}

// ── Sources ────────────────────────────────────────────────────────────────

const hasKey = (ctx: SourceContext) => inMetro(ctx) && Boolean(ctx.env.SWIFTLY_API_KEY);

export const rideKcAlertsSource: Source<RideKcAlert> = {
  name: "RIDEKC_ALERTS",
  context: true,
  restricted: true,
  cadenceMs: 10 * MINUTE,
  schema: z.array(RideKcAlertSchema),
  isEnabled: hasKey,
  async fetch(ctx) {
    const rows = await swiftly("RideKC alerts", "gtfs-rt-alerts/v2", AlertEntity, ctx);
    return rows.map(({ id, alert: a }) => ({
      id,
      header: a.header_text,
      description: a.description_text,
      effect: a.effect,
      cause: a.cause,
      periods: a.active_period,
      route_ids: [...new Set(a.informed_entity.flatMap((e) => e.route_id ?? []))],
    }));
  },
  observedAt: (data) => boundsFrom(data, (a) => a.periods[0]?.start ?? Math.floor(Date.now() / 1000)),
};

export const rideKcVehiclesSource: Source<RideKcVehicle> = {
  name: "RIDEKC_VEHICLES",
  context: true,
  restricted: true,
  cadenceMs: 10 * MINUTE,
  schema: z.array(RideKcVehicleSchema),
  isEnabled: hasKey,
  /** Only buses on a route that say where and when; parked ones say nothing to a rider. */
  async fetch(ctx) {
    const rows = await swiftly("RideKC vehicles", "gtfs-rt-vehicle-positions", VehicleEntity, ctx);
    return rows.flatMap(({ id, vehicle: v }) => {
      const route_id = v.trip?.route_id;
      if (!route_id || !v.position || !v.timestamp) return [];
      const { latitude, longitude, bearing = null, speed = null } = v.position;
      return [{ vehicle_id: v.vehicle?.id ?? id, route_id, latitude, longitude, bearing, speed, reported_at: v.timestamp }];
    });
  },
  observedAt: (data) => boundsFrom(data, (v) => v.reported_at),
};
