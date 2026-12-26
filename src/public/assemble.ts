/**
 * Assembles the public field (reconstruction plan steps 150 to 156) from
 * records that are already stored or already fetched. Pure: no I/O, no clock.
 *
 * It selects, converts units and labels. A source that isn't answering leaves
 * its reading null, so a page shows "No reading" where a number would go.
 */
import { buildAround, dayAhead, DayAhead, FeedReading } from "../around";
import { METRO_COUNTIES, countiesInGeocode, countiesPhrase, countyLabel, inMetro, milesBetween } from "../metro";
import { airnowReadings, monitorOf } from "../sources/airnow";
import type { FirmsObservation } from "../sources/firms";
import { gustKt, visibilitySm } from "../sources/metar";
import { NwsAlertSchema } from "../sources/nws_alerts";
import { NwsForecast, parseValidTime } from "../sources/nws_forecast";
import { findSource } from "../sources/registry";
import { stampsFor, sourcePolicy } from "../source_policy";
import { assessRecord, assessSourceHealth, occurrenceCount, SourceHealth, SourceRunRecord } from "../source_health";
import { AirReading, Alert, Coverage, Evidence, Period, PublicField, StationReading } from "./contract";
import { aqiCategory, compass, POLLUTANTS, skyWords, sourceWords, stationName } from "./content";
import { forecastPeriods, windowWords } from "./time";

export type StoredBatch = { fetched_at: number; data: unknown[] };

export type AssembleInput = {
  now: number;
  place: Omit<PublicField["place"], "label">;
  /** Sources the registry knows, in display order. */
  sources: string[];
  /** The newest nonempty batch of each source asked every tick. */
  batches: Record<string, StoredBatch | null | undefined>;
  /** Each context source's latest answer (src/worker/context.ts). */
  feeds: Record<string, FeedReading | undefined>;
  runs: Map<string, SourceRunRecord>;
};

type Refs = Record<string, Evidence>;

const PERIODS = 5;
const mph = (kt: number) => Math.round(kt * 1.15078);
const toF = (c: number) => (c * 9) / 5 + 32;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function assemblePublicField(input: AssembleInput): PublicField {
  const { now, place, sources, batches, feeds, runs } = input;
  const evidence: Refs = {};
  const health = new Map(sources.map((s) => [s, assessSourceHealth(s, runs.get(s), now)]));

  /** A source whose latest answer was "nothing" has no records now, whatever its last stored batch held. */
  const records = (source: string): StoredBatch | null =>
    ["empty", "disabled"].includes(runs.get(source)?.status ?? "") ? null : (batches[source] ?? null);

  const covered = inMetro(place);
  const alerts = readAlerts(records("NWS_ALERTS"), now, evidence);
  const stations = readStations(records("METAR"), now, place, evidence);
  const air = readAir(records("AIRNOW"), now, evidence);
  const coverage = sources.map((s) => coverageOf(s, health.get(s)!));
  const alertHealth = health.get("NWS_ALERTS");
  const fires = records("FIRMS");
  const burning = (fires?.data ?? []).filter((r) => assessRecord("FIRMS", r, fires!.fetched_at, now).usable_now) as FirmsObservation[];
  return {
    contract: 1,
    generated_at: now,
    place: { label: placeLabel(place), ...place },
    summary: summarize(alerts, stations),
    alerts,
    alerts_checked_at: alertHealth && alertHealth.coverage !== "not_monitored" ? alertHealth.last_success_at : null,
    stations,
    air,
    forecast: covered ? readForecast(feeds.NWS_FORECAST, place, alerts, now, evidence) : null,
    fires: health.has("FIRMS")
      ? occurrenceCount(health.get("FIRMS")!, burning.length)
      : null,
    fires_at: burning.map((f) => [f.longitude, f.latitude]),
    around: covered ? buildAround(feeds, now).filter((c) => c.sources.some((s) => coverage.some((x) => x.source === s && x.state !== "off"))) : [],
    coverage,
    evidence,
  };
}

/** The configured field, by name: Kansas City anywhere in the metro, its coordinates elsewhere. */
const placeLabel = (at: AssembleInput["place"]): string => (inMetro(at) ? "Kansas City" : `${at.lat.toFixed(2)}, ${at.lon.toFixed(2)}`);

function nearestCounty(at: { lat: number; lon: number }) {
  const miles = (c: { lat: number; lon: number }) => milesBetween(at.lat, at.lon, c.lat, c.lon);
  return METRO_COUNTIES.reduce((a, b) => (miles(b) < miles(a) ? b : a));
}

function summarize(alerts: Alert[], stations: StationReading[]): string {
  const at = stations.find((s) => s.temperature_f !== null);
  const parts = [
    ...alerts.slice(0, 1).map((a) => a.headline),
    ...(at ? [[`${at.temperature_f}°F ${at.name}`, at.sky?.toLowerCase(), at.wind && `wind ${at.wind}`].filter(Boolean).join(", ")] : []),
  ];
  return parts.length ? `${parts.join(". ")}.` : "Kansas City weather, air, roads and parks.";
}

// ── Current conditions ─────────────────────────────────────────────────────

function readStations(batch: StoredBatch | null, now: number, place: { lat: number; lon: number }, evidence: Refs): StationReading[] {
  if (!batch) return [];
  const out: StationReading[] = [];
  for (const row of batch.data) {
    const r = row as Record<string, unknown>;
    if (typeof r.icaoId !== "string" || !isNum(r.lat) || !isNum(r.lon)) continue;
    if (!assessRecord("METAR", row, batch.fetched_at, now).usable_now) continue;
    const observed = stampsFor("METAR", row, batch.fetched_at).observed_at!;
    const name = stationName(r.icaoId, r.name as string | null);
    const temp = isNum(r.temp) ? toF(r.temp) : null;
    const speed = isNum(r.wspd) ? mph(r.wspd) : null;
    const gust = gustKt(row);
    const from = isNum(r.wdir) && speed !== null && speed > 0 ? r.wdir : null;
    const humidity = isNum(r.temp) && isNum(r.dewp) ? relativeHumidity(r.temp, r.dewp) : null;
    const ref = `METAR:${r.icaoId}:${observed / 1000}`;
    evidence[ref] = {
      source: "METAR",
      name: `${name} (${r.icaoId})`,
      observed_at: observed,
      retrieved_at: batch.fetched_at,
      href: "/snapshots/METAR",
      ...(typeof r.rawOb === "string" ? { raw: r.rawOb } : {}),
    };
    out.push({
      id: r.icaoId,
      name,
      lat: r.lat,
      lon: r.lon,
      sky: skyWords(r.wxString as string | null, r.cover as string | null),
      temperature_f: temp === null ? null : Math.round(temp),
      feels_like: feelsLike(temp, speed, humidity),
      wind: windWords(speed, gust === undefined ? null : mph(gust), from),
      wind_mph: speed,
      wind_from_deg: from,
      humidity_pct: humidity === null ? null : Math.round(humidity),
      dewpoint_f: isNum(r.dewp) ? Math.round(toF(r.dewp)) : null,
      visibility_mi: visibilitySm(row) ?? null,
      barometer_in: isNum(r.altim) ? Math.round((r.altim / 33.8639) * 100) / 100 : null,
      observed_at: observed,
      evidence: ref,
    });
  }
  const far = (s: StationReading) => milesBetween(place.lat, place.lon, s.lat, s.lon);
  return out.sort((a, b) => far(a) - far(b));
}

function windWords(speed: number | null, gust: number | null, from: number | null): string | null {
  if (speed === null) return null;
  if (speed === 0) return "Calm";
  return `${from === null ? "Variable" : compass(from)} ${speed} mph${gust !== null && gust > speed ? `, gusts to ${gust}` : ""}`;
}

/** Magnus formula, with temperature and dewpoint in °C. */
function relativeHumidity(t: number, dew: number): number {
  const vapor = (c: number) => Math.exp((17.625 * c) / (243.04 + c));
  return Math.min(100, (100 * vapor(dew)) / vapor(t));
}

/** The Weather Service's wind chill and heat index formulas, inside the ranges it uses them for. */
function feelsLike(t: number | null, wind: number | null, rh: number | null): StationReading["feels_like"] {
  if (t === null) return null;
  if (t <= 50 && wind !== null && wind > 3) {
    const v = wind ** 0.16;
    return { label: "Wind chill", f: Math.round(35.74 + 0.6215 * t - 35.75 * v + 0.4275 * t * v) };
  }
  if (t >= 80 && rh !== null && rh >= 40) {
    const f =
      -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh - 6.83783e-3 * t * t -
      5.481717e-2 * rh * rh + 1.22874e-3 * t * t * rh + 8.5282e-4 * t * rh * rh - 1.99e-6 * t * t * rh * rh;
    return { label: "Heat index", f: Math.round(f) };
  }
  return null;
}

// ── Air ────────────────────────────────────────────────────────────────────

function readAir(batch: StoredBatch | null, now: number, evidence: Refs): AirReading[] {
  if (!batch) return [];
  const out: AirReading[] = [];
  for (const row of batch.data) {
    if (!assessRecord("AIRNOW", row, batch.fetched_at, now).usable_now) continue;
    const reading = airnowReadings([row])[0];
    if (!reading) continue;
    const observed = stampsFor("AIRNOW", row, batch.fetched_at).observed_at!;
    const monitor = monitorOf(row);
    const site = monitor?.name ?? reading.site ?? reading.area;
    const pollutant = POLLUTANTS[reading.parameter] ?? (reading.parameter || "Air quality");
    const ref = `AIRNOW:${reading.parameter || "AQI"}:${site}:${observed / 1000}`;
    evidence[ref] = { source: "AIRNOW", name: `${pollutant}, ${site}`, observed_at: observed, retrieved_at: batch.fetched_at, href: "/snapshots/AIRNOW" };
    out.push({ pollutant, aqi: reading.aqi, category: aqiCategory(reading.aqi), site, at: monitor?.at ?? null, observed_at: observed, evidence: ref });
  }
  return out.sort((a, b) => b.aqi - a.aqi);
}

// ── Alerts ─────────────────────────────────────────────────────────────────

/** One "* WHAT...", "* IMPACTS..." section of an NWS product, unwrapped. */
export function alertSection(description: string | null | undefined, name: string): string | null {
  const m = (description ?? "").match(new RegExp(`\\*\\s*${name}\\.\\.\\.([\\s\\S]*?)(?=\\n\\s*\\n|\\n\\s*\\*|$)`, "i"));
  return m ? m[1].replace(/\s+/g, " ").trim() || null : null;
}

/** NWS wraps lines at 69 characters; keep only the paragraph breaks. */
const paragraphs = (text: string) => text.trim().split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).join("\n\n");

const rank = (event: string) => (/warning/i.test(event) ? 0 : /watch/i.test(event) ? 1 : 2);

function readAlerts(batch: StoredBatch | null, now: number, evidence: Refs): Alert[] {
  // An alert nobody has re-confirmed lately may have been cancelled, whether
  // its window is open or still ahead.
  if (!batch || now - batch.fetched_at > (sourcePolicy("NWS_ALERTS")?.reconfirmWithinMs ?? 0)) return [];
  const out = new Map<string, Alert>();
  for (const row of batch.data) {
    const parsed = NwsAlertSchema.safeParse(row);
    if (!parsed.success) continue;
    const a = parsed.data;
    const state = assessRecord("NWS_ALERTS", a, batch.fetched_at, now).availability;
    if (state !== "current" && state !== "pending") continue;
    const t = stampsFor("NWS_ALERTS", a, batch.fetched_at);
    const from = t.effective_from ?? null;
    const until = t.effective_until ?? null;
    const when = windowWords(from, until, now);
    const counties = countiesInGeocode(a.geocode);
    const ref = `NWS_ALERTS:${a.id}`;
    evidence[ref] = {
      source: "NWS_ALERTS",
      name: a.headline ?? a.event,
      observed_at: t.observed_at ?? null,
      retrieved_at: batch.fetched_at,
      href: "/snapshots/NWS_ALERTS",
    };
    out.set(a.id, {
      id: a.id,
      event: a.event,
      headline: when ? `${a.event}${/^(until|from) /.test(when) ? "" : ","} ${when}` : a.event,
      phase: state === "pending" ? "ahead" : "now",
      effective_from: from,
      effective_until: until,
      what: alertSection(a.description, "WHAT") ?? a.headline ?? a.event,
      impacts: alertSection(a.description, "IMPACTS?"),
      instructions: a.instruction ? paragraphs(a.instruction) : null,
      issuer: a.senderName ?? "National Weather Service",
      area: counties.length ? countiesPhrase(counties) : (a.areaDesc?.replace(/;/g, ",") ?? null),
      counties: counties.map((c) => c.fips),
      evidence: ref,
    });
  }
  return [...out.values()].sort((a, b) => rank(a.event) - rank(b.event) || (a.effective_from ?? 0) - (b.effective_from ?? 0));
}

// ── The next few days ──────────────────────────────────────────────────────

function readForecast(feed: FeedReading | undefined, place: { lat: number; lon: number }, alerts: Alert[], now: number, evidence: Refs): PublicField["forecast"] {
  const county = nearestCounty(place);
  const f = ((feed?.data ?? []) as NwsForecast[]).find((r) => r.fips === county.fips);
  if (!f) return null;
  const known = Math.max(...(f.layers.temperature?.values ?? []).map((v) => parseValidTime(v.validTime)?.end ?? 0), 0);
  const periods = forecastPeriods(now, PERIODS).flatMap((p) => {
    const d = p.end <= known ? dayAhead(f, Math.max(p.start, now), p.end) : null;
    if (!d) return [];
    const alert = alerts.find((a) => (a.effective_from ?? now) < p.end && (a.effective_until ?? Infinity) > Math.max(p.start, now));
    return [{ ...p, temperature_f: p.night ? d.low : d.high, lines: periodLines(d, p.night), look: periodLook(d), alert: alert?.event ?? null }];
  });
  if (periods.length === 0) return null;
  const issued = Date.parse(f.updateTime) || null;
  const ref = `NWS_FORECAST:${f.fips}`;
  evidence[ref] = {
    source: "NWS_FORECAST",
    name: `Forecast for ${countyLabel(county)}`,
    observed_at: issued,
    retrieved_at: feed!.checked_at ?? now,
    href: "/snapshots/NWS_FORECAST",
  };
  return { county: countyLabel(county), issued_at: issued, periods, evidence: ref };
}

function periodLook(d: DayAhead): Period["look"] {
  if (d.snow >= 0.1) return "snow";
  if ((d.chance ?? 0) >= 40) return d.high <= 32 ? "snow" : "rain";
  if (d.cover === undefined) return null;
  return d.cover <= 25 ? "clear" : d.cover <= 69 ? "partly" : "cloudy";
}

/** The Weather Service's own names for cloud cover, day and night. */
function coverWords(cover: number, night: boolean): string {
  const at = [5, 25, 50, 69, 87].findIndex((max) => cover <= max);
  return (night ? ["clear", "mostly clear", "partly cloudy", "partly cloudy", "mostly cloudy"] : ["sunny", "mostly sunny", "partly sunny", "partly sunny", "mostly cloudy"])[at] ?? "cloudy";
}

function periodLines(d: DayAhead, night: boolean): string[] {
  const snow = d.snow >= 0.1;
  const falls = snow && d.high <= 32 ? "snow" : snow || d.low <= 34 ? "rain or snow" : "rain";
  return [
    ...(d.cover !== undefined && (d.chance ?? 0) < 40 ? [coverWords(d.cover, night)] : []),
    ...(d.chance !== undefined && d.chance >= 10 ? [`${d.chance}% chance of ${falls}`] : d.chance !== undefined && d.cover === undefined ? ["dry"] : []),
    ...(snow ? [`snow ${d.snow.toFixed(1)} in`] : []),
    ...(d.ice >= 0.01 ? [`ice ${d.ice.toFixed(2)} in`] : []),
    ...(!snow && d.liquid >= 0.05 ? [`rain ${d.liquid.toFixed(2)} in`] : []),
    ...(d.gust !== undefined && d.gust >= 20 ? [`gusts to ${d.gust} mph`] : []),
  ];
}

// ── Sources ────────────────────────────────────────────────────────────────

const STATES: Record<SourceHealth["coverage"], Coverage["state"]> = {
  observed: "reporting",
  none_found: "none_found",
  not_monitored: "not_reporting",
};

function coverageOf(source: string, h: SourceHealth): Coverage {
  const off = h.outcome === "disabled" || h.outcome === "never_run";
  return {
    source,
    ...sourceWords(source),
    state: off ? "off" : STATES[h.coverage],
    latest_at: h.last_observed_at ?? h.last_success_at,
    href: findSource(source)?.restricted ? null : `/snapshots/${source}`,
  };
}
