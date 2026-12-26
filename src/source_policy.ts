/**
 * Per-source and per-metric temporal policy (reconstruction plan steps 79 to
 * 85 and 91). docs/temporal.md gives the reasoning behind each number.
 *
 * Retrieval cadence here is what production does, not what `cadenceMs` says:
 * the Worker's cron fires every 5 minutes and runs every enabled source each
 * time, ignoring `cadenceMs` (only the Node loop honours it). The exception is
 * a source marked `context`, which the Worker asks at its own `cadenceMs`; a
 * test holds the two numbers equal.
 */
import { readAirNow, airnowObservedAtSeconds } from "./sources/airnow";
import { weekEndMs } from "./sources/cdc_ed";
import { currentGaugeReading, NwpsGauge } from "./sources/nwps";
import { RideKcAlert, RideKcVehicle } from "./sources/ridekc";
import {
  CLOCK_SKEW_MS,
  HOUR,
  MINUTE,
  EvidenceKind,
  Instant,
  TemporalPolicy,
  TemporalStamps,
  fromEpochSeconds,
  parseUpstreamTime,
} from "./temporal";

/**
 * What an empty answer from a source that was queried successfully means.
 *
 * - none_found  a valid zero: the source monitors for occurrences and found none
 *               (no fire detections, no active alerts).
 * - unknown     no data, which says nothing about conditions (no station
 *               reported, the model returned nothing).
 */
export type EmptyMeaning = "none_found" | "unknown";

/**
 * Standing limits of what a source can see, as codes. They are not public
 * wording: the content registry (F6) turns the ones a page needs into text.
 */
export type CoverageQualification =
  | "airport_stations_only"
  | "nearest_reporting_area"
  | "satellite_overpass_only"
  | "cloud_can_hide_detections"
  | "upload_time_not_scan_time"
  | "metadata_only"
  | "network_detection_efficiency"
  | "model_estimate"
  | "catalog_listed_only"
  | "metro_counties_or_point_only"
  | "aviation_notices_only"
  | "one_point_per_county"
  | "gauged_streams_only"
  | "reported_vehicles_only"
  | "state_reported_only"
  | "hospital_area_not_county";

export type SourcePolicy = TemporalPolicy & {
  source: string;
  /** Step 79: how often upstream publishes new information. Null when it publishes as things happen. */
  publishCadenceMs: number | null;
  /** Step 81: how often production asks. */
  retrievalCadenceMs: number;
  /** How old the last successful query may be before monitoring counts as lapsed. */
  monitoringLapseMs: number;
  emptyMeans: EmptyMeaning;
  qualifications: CoverageQualification[];
};

/** Production retrieval: the 5-minute cron, every enabled source each firing. */
export const WORKER_RETRIEVAL_MS = 5 * MINUTE;

/** Three missed cron firings, the same grace for every source asked each time. */
const LAPSE = 3 * WORKER_RETRIEVAL_MS;

/** A source on its own cadence gets the same grace: three missed fetches. */
function ownCadence(ms: number): Pick<SourcePolicy, "retrievalCadenceMs" | "monitoringLapseMs"> {
  return { retrievalCadenceMs: ms, monitoringLapseMs: 3 * ms };
}

export const SOURCE_POLICIES: Record<string, SourcePolicy> = {
  METAR: {
    source: "METAR",
    kind: "observation",
    publishCadenceMs: HOUR, // routine reports hourly, specials in between
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    currentMaxAgeMs: 90 * MINUTE, // one missed routine report
    monitoringLapseMs: LAPSE,
    emptyMeans: "unknown",
    qualifications: ["airport_stations_only"],
  },
  AIRNOW: {
    source: "AIRNOW",
    kind: "observation",
    publishCadenceMs: HOUR, // hourly NowCast AQI, posted after the hour closes
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    currentMaxAgeMs: 3 * HOUR, // posting lag of an hour or two, plus one missed hour
    monitoringLapseMs: LAPSE,
    emptyMeans: "unknown",
    qualifications: ["nearest_reporting_area"],
  },
  FIRMS: {
    source: "FIRMS",
    kind: "detection",
    publishCadenceMs: 12 * HOUR, // VIIRS S-NPP passes roughly twice a day
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    currentMaxAgeMs: 24 * HOUR, // the adapter asks for one day of detections
    monitoringLapseMs: LAPSE,
    emptyMeans: "none_found",
    qualifications: ["satellite_overpass_only", "cloud_can_hide_detections"],
  },
  HRRR_SMOKE: {
    source: "HRRR_SMOKE",
    kind: "forecast",
    publishCadenceMs: HOUR, // HRRR runs hourly
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    reconfirmWithinMs: 2 * HOUR,
    monitoringLapseMs: LAPSE,
    emptyMeans: "unknown",
    qualifications: ["model_estimate"],
  },
  NEXRAD: {
    source: "NEXRAD",
    kind: "observation",
    publishCadenceMs: 10 * MINUTE, // a volume every 4 to 10 minutes, by scan strategy
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    currentMaxAgeMs: 20 * MINUTE,
    monitoringLapseMs: LAPSE,
    emptyMeans: "unknown",
    qualifications: ["metadata_only", "upload_time_not_scan_time"],
  },
  NLDN: {
    source: "NLDN",
    kind: "detection",
    publishCadenceMs: null, // strokes as they are detected
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    currentMaxAgeMs: 30 * MINUTE,
    monitoringLapseMs: LAPSE,
    emptyMeans: "none_found",
    qualifications: ["network_detection_efficiency"],
  },
  EVENTS: {
    source: "EVENTS",
    kind: "scheduled",
    publishCadenceMs: null, // listings change whenever organizers post
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    reconfirmWithinMs: 2 * HOUR,
    monitoringLapseMs: LAPSE,
    emptyMeans: "none_found",
    qualifications: ["catalog_listed_only"],
  },
  NWS_ALERTS: {
    source: "NWS_ALERTS",
    kind: "alert",
    publishCadenceMs: null, // issued, updated and cancelled as forecasters act
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    reconfirmWithinMs: 30 * MINUTE,
    monitoringLapseMs: LAPSE,
    emptyMeans: "none_found",
    qualifications: ["metro_counties_or_point_only"],
  },
  NOTAM: {
    source: "NOTAM",
    kind: "alert",
    publishCadenceMs: null,
    retrievalCadenceMs: WORKER_RETRIEVAL_MS,
    reconfirmWithinMs: HOUR,
    monitoringLapseMs: LAPSE,
    emptyMeans: "none_found",
    qualifications: ["aviation_notices_only"],
  },
  NWS_FORECAST: {
    source: "NWS_FORECAST",
    kind: "forecast",
    publishCadenceMs: null, // forecasters revise the grid through the day, more often in bad weather
    ...ownCadence(HOUR),
    reconfirmWithinMs: 3 * HOUR,
    emptyMeans: "unknown",
    qualifications: ["model_estimate", "one_point_per_county"],
  },
  NWPS: {
    source: "NWPS",
    kind: "observation",
    publishCadenceMs: HOUR, // most gauges report every 15 to 60 minutes
    ...ownCadence(15 * MINUTE),
    currentMaxAgeMs: 6 * HOUR, // slow gauges report a few times a day
    emptyMeans: "unknown",
    qualifications: ["gauged_streams_only"],
  },
  RIDEKC_ALERTS: {
    source: "RIDEKC_ALERTS",
    kind: "alert",
    publishCadenceMs: null,
    ...ownCadence(10 * MINUTE),
    reconfirmWithinMs: 30 * MINUTE,
    emptyMeans: "none_found",
    qualifications: [],
  },
  RIDEKC_VEHICLES: {
    source: "RIDEKC_VEHICLES",
    kind: "observation",
    publishCadenceMs: MINUTE,
    ...ownCadence(10 * MINUTE),
    currentMaxAgeMs: 15 * MINUTE,
    emptyMeans: "unknown",
    qualifications: ["reported_vehicles_only"],
  },
  MODOT_ROADS: {
    source: "MODOT_ROADS",
    kind: "alert",
    publishCadenceMs: null,
    ...ownCadence(HOUR),
    reconfirmWithinMs: 3 * HOUR,
    emptyMeans: "none_found",
    qualifications: ["state_reported_only"],
  },
  KDOT_ROADS: {
    source: "KDOT_ROADS",
    kind: "alert",
    publishCadenceMs: null,
    ...ownCadence(HOUR),
    reconfirmWithinMs: 3 * HOUR,
    emptyMeans: "none_found",
    qualifications: ["state_reported_only"],
  },
  CDC_ED_VISITS: {
    source: "CDC_ED_VISITS",
    kind: "observation",
    publishCadenceMs: 7 * 24 * HOUR, // Wednesdays or Fridays, for the week that ended the Saturday before
    ...ownCadence(12 * HOUR),
    currentMaxAgeMs: 21 * 24 * HOUR, // the newest week is 4 to 13 days old, plus one missed release
    emptyMeans: "unknown",
    qualifications: ["hospital_area_not_county"],
  },
};

export function sourcePolicy(source: string): SourcePolicy | undefined {
  return SOURCE_POLICIES[source];
}

/**
 * Step 80 and 84: metric-level validity. A metric may be stricter than its
 * source; none is looser. Interpretation-specific limits (step 85) are passed
 * to `assessTemporal` as a requirement by whoever builds the interpretation.
 */
export type MetricPolicy = { metric: string; source: string; kind: EvidenceKind; currentMaxAgeMs: number };

export const METRIC_POLICIES: Record<string, MetricPolicy> = {
  air_temperature: { metric: "air_temperature", source: "METAR", kind: "observation", currentMaxAgeMs: 90 * MINUTE },
  dewpoint: { metric: "dewpoint", source: "METAR", kind: "observation", currentMaxAgeMs: 90 * MINUTE },
  wind: { metric: "wind", source: "METAR", kind: "observation", currentMaxAgeMs: 90 * MINUTE },
  wind_gust: { metric: "wind_gust", source: "METAR", kind: "observation", currentMaxAgeMs: 90 * MINUTE },
  visibility: { metric: "visibility", source: "METAR", kind: "observation", currentMaxAgeMs: 90 * MINUTE },
  aqi_ozone: { metric: "aqi_ozone", source: "AIRNOW", kind: "observation", currentMaxAgeMs: 3 * HOUR },
  aqi_pm25: { metric: "aqi_pm25", source: "AIRNOW", kind: "observation", currentMaxAgeMs: 3 * HOUR },
  aqi_pm10: { metric: "aqi_pm10", source: "AIRNOW", kind: "observation", currentMaxAgeMs: 3 * HOUR },
  fire_detection: { metric: "fire_detection", source: "FIRMS", kind: "detection", currentMaxAgeMs: 24 * HOUR },
  radar_volume: { metric: "radar_volume", source: "NEXRAD", kind: "observation", currentMaxAgeMs: 20 * MINUTE },
  lightning_stroke: { metric: "lightning_stroke", source: "NLDN", kind: "detection", currentMaxAgeMs: 30 * MINUTE },
};

export function metricPolicy(metric: string): TemporalPolicy | undefined {
  const m = METRIC_POLICIES[metric];
  return m ? { kind: m.kind, currentMaxAgeMs: m.currentMaxAgeMs } : undefined;
}

type Rec = Record<string, unknown>;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/**
 * Step 91 and 107: one stored record's instants, read from the upstream's own
 * fields. Nothing here substitutes Forecast's clock for a missing upstream
 * time: a record whose time can't be read gets `observed_at: null` and assesses
 * as `unknown_time`, never as current.
 */
export function stampsFor(source: string, record: unknown, retrievedAt: Instant): TemporalStamps {
  const r = (record ?? {}) as Rec;
  const base: TemporalStamps = { retrieved_at: retrievedAt, observed_at: null };
  switch (source) {
    case "METAR":
      return { ...base, observed_at: fromEpochSeconds(num(r.obsTime)) };
    case "AIRNOW": {
      const reading = readAirNow(record);
      return { ...base, observed_at: fromEpochSeconds(reading ? airnowObservedAtSeconds(reading) : undefined) };
    }
    case "FIRMS": {
      const date = str(r.acq_date);
      const time = typeof r.acq_time === "string" || typeof r.acq_time === "number" ? String(r.acq_time).padStart(4, "0") : undefined;
      const at = date && time ? parseUpstreamTime(`${date}T${time.slice(0, 2)}:${time.slice(2, 4)}:00Z`) : null;
      return { ...base, observed_at: at };
    }
    case "NEXRAD":
    case "NLDN":
      return { ...base, observed_at: fromEpochSeconds(num(r.ts)) };
    case "HRRR_SMOKE": {
      const valid = fromEpochSeconds(num(r.validTs));
      return { ...base, effective_from: valid, effective_until: valid === null ? null : valid + HOUR };
    }
    case "EVENTS":
      return { ...base, effective_from: parseUpstreamTime(str(r.starts_at)), effective_until: parseUpstreamTime(str(r.ends_at)) };
    case "NWS_ALERTS":
      return {
        ...base,
        observed_at: parseUpstreamTime(str(r.sent)),
        effective_from: parseUpstreamTime(str(r.onset) ?? str(r.effective)) ?? parseUpstreamTime(str(r.sent)),
        effective_until: parseUpstreamTime(str(r.ends)),
        expires_at: parseUpstreamTime(str(r.expires)),
      };
    case "NOTAM":
      return {
        ...base,
        observed_at: parseUpstreamTime(str(r.issued)),
        effective_from: parseUpstreamTime(str(r.effective_start)) ?? parseUpstreamTime(str(r.issued)),
        effective_until: parseUpstreamTime(str(r.effective_end)),
      };
    case "NWS_FORECAST":
      // When the forecast was issued. Each layer value carries its own valid time.
      return { ...base, effective_from: parseUpstreamTime(str(r.updateTime)) };
    case "NWPS":
      return { ...base, observed_at: currentGaugeReading(record as NwpsGauge, retrievedAt)?.at ?? null };
    case "RIDEKC_ALERTS":
      return {
        ...base,
        effective_from: fromEpochSeconds((record as RideKcAlert).periods[0]?.start),
        effective_until: fromEpochSeconds((record as RideKcAlert).periods.at(-1)?.end),
      };
    case "RIDEKC_VEHICLES":
      return { ...base, observed_at: fromEpochSeconds((record as RideKcVehicle).reported_at) };
    case "MODOT_ROADS":
    case "KDOT_ROADS":
      return {
        ...base,
        observed_at: parseUpstreamTime(str(r.update_date)),
        effective_from: parseUpstreamTime(str(r.start_date)),
        effective_until: parseUpstreamTime(str(r.end_date)),
      };
    case "CDC_ED_VISITS":
      return { ...base, observed_at: weekEndMs({ week_end: str(r.week_end) ?? "" }) };
    default:
      return base;
  }
}

/**
 * Step 104: the newest observation time upstream actually stated in a batch,
 * for observation and detection sources only. Times ahead of `now` beyond
 * clock skew are bad data and don't count. Null when the batch states none.
 */
export function latestStatedObservation(source: string, records: unknown[], now: Instant): Instant | null {
  const policy = sourcePolicy(source);
  if (!policy || (policy.kind !== "observation" && policy.kind !== "detection")) return null;
  let best: Instant | null = null;
  for (const rec of records) {
    const t = stampsFor(source, rec, now).observed_at;
    if (t === null || t === undefined || t > now + CLOCK_SKEW_MS) continue;
    if (best === null || t > best) best = t;
  }
  return best;
}
