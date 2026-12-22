/**
 * RideKC service alerts and live bus positions, from the feeds behind RideKC's
 * own trip planner. RideKC runs on both sides of the state line. Neither feed
 * is documented, so the schemas ask only for the fields Forecast uses.
 */
import { z } from "zod";
import { inMetro } from "../metro";
import { MINUTE } from "../temporal";
import { Source, SourceContext, boundsFrom, fetchJson, parseOrThrow } from "./types";

const BASE = "https://lets.ridekc.org";
const text = z.string().nullable().optional();
const id = z.union([z.string(), z.number()]).nullable().optional();

export const RideKcAlertSchema = z.object({
  effectText: text,
  causeText: text,
  severityText: text,
  /** Kansas City local time with no zone, e.g. 2026-12-01T00:00:00. */
  activePeriodStart: text,
  activePeriodEnd: text,
  activePeriodDescription: text,
  headerText: text,
  fullDescriptionText: text,
  moreInfoUrl: text,
  externalServiceAlertId: id,
});
export type RideKcAlert = z.infer<typeof RideKcAlertSchema>;

export const RideKcVehicleSchema = z.object({
  vehicleId: id,
  routeId: id,
  routeShortName: text,
  headsign: text,
  latitude: z.number(),
  longitude: z.number(),
  bearing: z.number().nullable().optional(),
  speed: z.number().nullable().optional(),
  /** UTC with no zone, e.g. 2026-12-22T22:56:03. */
  timeStamp: z.string(),
});
export type RideKcVehicle = z.infer<typeof RideKcVehicleSchema>;

function envelope<T extends z.ZodTypeAny>(item: T) {
  return z.object({ success: z.boolean(), result: z.array(item) });
}

async function ridekc<T extends z.ZodTypeAny>(name: string, path: string, item: T): Promise<z.infer<T>[]> {
  const body = parseOrThrow(name, envelope(item), await fetchJson(name, `${BASE}/${path}`));
  if (!body.success) throw new Error(`${name} answered success: false`);
  return body.result as z.infer<T>[];
}

/** Epoch ms of a zone-less Kansas City wall-clock time, daylight saving included. */
export function centralTimeMs(local: string | null | undefined): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2})?)/.exec(local ?? "");
  if (!m) return null;
  const asUtc = Date.parse(`${m[1]}T${m[2]}Z`);
  if (!Number.isFinite(asUtc)) return null;
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Chicago",
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
      })
        .formatToParts(t)
        .map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / 60_000) * 60_000;
  };
  // Two passes settle the hour either side of a clock change.
  const first = asUtc - offsetAt(asUtc);
  return asUtc - offsetAt(first);
}

/** Epoch ms of a vehicle report. The feed writes UTC without saying so. */
export function vehicleTimeMs(v: Pick<RideKcVehicle, "timeStamp">): number | null {
  const t = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(v.timeStamp) ? v.timeStamp : `${v.timeStamp}Z`);
  return Number.isFinite(t) ? t : null;
}

/**
 * RideKC's terms (ridekc.org/legal) ask developers to register before using its
 * real-time data. Both feeds stay off until RIDEKC_REGISTERED is "1".
 */
const registered = (ctx: SourceContext) => inMetro(ctx) && ctx.env.RIDEKC_REGISTERED === "1";

const seconds = (ms: number | null) => Math.floor((ms ?? Date.now()) / 1000);

export const rideKcAlertsSource: Source<RideKcAlert> = {
  name: "RIDEKC_ALERTS",
  context: true,
  cadenceMs: 10 * MINUTE,
  schema: z.array(RideKcAlertSchema),
  isEnabled: registered,
  fetch: () => ridekc("RideKC alerts", "service-alerts", RideKcAlertSchema),
  observedAt: (data) => boundsFrom(data, (a) => seconds(centralTimeMs(a.activePeriodStart))),
};

export const rideKcVehiclesSource: Source<RideKcVehicle> = {
  name: "RIDEKC_VEHICLES",
  context: true,
  cadenceMs: 10 * MINUTE,
  schema: z.array(RideKcVehicleSchema),
  isEnabled: registered,
  /** Only buses on a route; parked and unassigned vehicles say nothing to a rider. */
  async fetch() {
    const rows = await ridekc("RideKC vehicles", "vehicle-positions", RideKcVehicleSchema);
    return rows.filter((v) => v.routeId !== null && v.routeId !== undefined);
  },
  observedAt: (data) => boundsFrom(data, (v) => seconds(vehicleTimeMs(v))),
};
