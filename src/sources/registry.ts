import { AnySource } from "./types";
import { metarSource } from "./metar";
import { airnowSource } from "./airnow";
import { firmsSource } from "./firms";
import { hrrrSmokeSource } from "./hrrr_smoke";
import { nexradSource } from "./nexrad";
import { nldnSource } from "./nldn";
import { eventsSource } from "./events";
import { nwsAlertsSource } from "./nws_alerts";
import { notamSource } from "./notam";
import { nwsForecastSource } from "./nws_forecast";
import { nwpsSource } from "./nwps";
import { rideKcAlertsSource, rideKcVehiclesSource } from "./ridekc";
import { kdotRoadsSource, modotRoadsSource } from "./road_events";
import { cdcEdSource } from "./cdc_ed";

/**
 * Every source the tick polls. NOTAM is polled from the FAA NMS API (enabled by
 * FAA_NMS_CLIENT_ID / FAA_NMS_CLIENT_SECRET); POST /ingest/notam still accepts
 * pushed batches from the optional SWIM relay into the same NOTAM snapshots.
 */
export const registry: AnySource[] = [
  metarSource,
  airnowSource,
  firmsSource,
  hrrrSmokeSource,
  nexradSource,
  nldnSource,
  eventsSource,
  nwsAlertsSource,
  notamSource,
  nwsForecastSource,
  nwpsSource,
  rideKcAlertsSource,
  rideKcVehiclesSource,
  modotRoadsSource,
  kdotRoadsSource,
  cdcEdSource,
];

export const NOTAM_SOURCE_NAME = "NOTAM";

export function sourceNames(): string[] {
  return registry.map((s) => s.name);
}

/**
 * Names of sources that can have stored snapshots: the polled registry plus
 * anything that can also arrive by push (NOTAM, via /ingest/notam).
 */
export function knownSourceNames(): string[] {
  return [...new Set([...sourceNames(), NOTAM_SOURCE_NAME])];
}

/** Sources whose stored records anyone may take from `/snapshots/{SOURCE}`. */
export function publicSourceNames(): string[] {
  return knownSourceNames().filter((name) => !findSource(name)?.restricted);
}

/** Sources that belong in the hourly cross-source collation. */
export function collatedSourceNames(): string[] {
  return knownSourceNames().filter((name) => !findSource(name)?.context);
}

export function findSource(name: string): AnySource | undefined {
  return registry.find((s) => s.name === name);
}
