import { z } from "zod";
import { METRO_COUNTIES, countiesInGeocode, countiesPhrase, inMetro, nwsCountyCode } from "../metro";
import { Source, SourceContext, boundsFrom } from "./types";

const NullableString = z.string().nullable().optional();

export const NwsAlertSchema = z.object({
  id: z.string(),
  event: z.string(),
  headline: NullableString,
  description: NullableString,
  instruction: NullableString,
  severity: NullableString,
  urgency: NullableString,
  certainty: NullableString,
  sent: NullableString,
  effective: NullableString,
  onset: NullableString,
  expires: NullableString,
  ends: NullableString,
  senderName: NullableString,
  /** The counties or zones the alert covers, in NWS's own words. */
  areaDesc: NullableString,
  /** UGC zone and SAME county codes; the only location a zone-based alert carries. */
  geocode: z
    .object({ UGC: z.array(z.string()).optional(), SAME: z.array(z.string()).optional() })
    .nullable()
    .optional(),
  /**
   * The alert's polygon when NWS drew one (storm-based warnings), else null.
   * Zone-based alerts come without geometry and are located by `geocode`.
   */
  geometry: z
    .object({
      type: z.string(),
      coordinates: z.array(z.unknown()).optional(),
      geometries: z.array(z.unknown()).optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
});

const NwsResponseSchema = z.object({
  features: z.array(
    z.object({
      id: z.string(),
      geometry: NwsAlertSchema.shape.geometry,
      properties: NwsAlertSchema.omit({ id: true, geometry: true }),
    }),
  ),
});

const NwsAlertsSchema = z.array(NwsAlertSchema);
export type NwsAlert = z.infer<typeof NwsAlertSchema>;

function epochSeconds(value?: string | null): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

export function activeHeatAlert(rows: unknown[], now = Date.now()): NwsAlert | undefined {
  return rows
    .map((row) => NwsAlertSchema.safeParse(row))
    .filter((result): result is { success: true; data: NwsAlert } => result.success)
    .map((result) => result.data)
    .find((alert) => {
      if (!/(extreme heat|heat advisory)/i.test(alert.event)) return false;
      const starts = Date.parse(alert.onset ?? alert.effective ?? "");
      const ends = Date.parse(alert.ends ?? alert.expires ?? "");
      return (!Number.isFinite(starts) || starts <= now) && (!Number.isFinite(ends) || ends > now);
    });
}

/**
 * "For Platte County, MO, and Leavenworth County, KS." Empty when the alert
 * covers every metro county or its codes name none of them.
 */
function alertWhere(alert: Pick<NwsAlert, "geocode">): string {
  const covered = countiesInGeocode(alert.geocode);
  if (covered.length === 0 || covered.length === METRO_COUNTIES.length) return "";
  return ` For ${countiesPhrase(covered)}.`;
}

export function alertWhat(alert: Pick<NwsAlert, "event" | "description"> & Partial<Pick<NwsAlert, "geocode">>): string {
  const description = alert.description ?? "";
  const match = description.match(/\*\s*WHAT\.\.\.([\s\S]*?)(?:\n\s*\n|\*\s*WHERE)/i);
  const what = (match?.[1] ?? description.split(/\n\s*\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  const lead = `${alert.event} is in effect.${alertWhere(alert)}`;
  return what ? `${lead} ${what}` : lead;
}

export const nwsAlertsSource: Source<NwsAlert> = {
  name: "NWS_ALERTS",
  cadenceMs: 5 * 60 * 1000,
  schema: NwsAlertsSchema,
  isEnabled() {
    return true;
  },
  async fetch(ctx: SourceContext) {
    // Forecast's own area is every metro county in two states, so ask for all of
    // them; a person's chosen spot gets the alerts for that spot.
    const area = ctx.scope === "area" && inMetro(ctx);
    const url = area
      ? `https://api.weather.gov/alerts/active?zone=${METRO_COUNTIES.flatMap((c) => [c.zone, nwsCountyCode(c)]).join(",")}`
      : `https://api.weather.gov/alerts/active?point=${ctx.lat},${ctx.lon}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/geo+json",
        "User-Agent": "Means+Measures Forecast contact@meansandmeasures.com",
      },
    });
    if (!res.ok) {
      throw new Error(`NWS alerts fetch failed: ${res.status} ${res.statusText}`);
    }
    const parsed = NwsResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      throw new Error(JSON.stringify(parsed.error.format(), null, 2));
    }
    const alerts = parsed.data.features.map((feature) => ({
      id: feature.id,
      ...feature.properties,
      geometry: feature.geometry ?? null,
    }));
    // Readers that show one alert take the first, so lead with warnings, then
    // watches, then whatever covers the most of the metro.
    const rank = (a: NwsAlert) => (/warning/i.test(a.event) ? 200 : /watch/i.test(a.event) ? 100 : 0) + countiesInGeocode(a.geocode).length;
    return area ? alerts.sort((a, b) => rank(b) - rank(a)) : alerts;
  },
  observedAt(data) {
    return boundsFrom(data, (alert) => epochSeconds(alert.onset ?? alert.effective ?? alert.sent) ?? Math.floor(Date.now() / 1000));
  },
};
