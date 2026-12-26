/**
 * "Around the metro": what the forecast, creek, bus, road and ER feeds say, in
 * plain words, for both sides of the state line.
 *
 * Each line states the fact and stops: who measured it and when it was read
 * stay in `sources` and `checked_at`. A feed that didn't answer says "No
 * reading since" and when, so silence never reads as good news.
 */
import { listWords } from "./metro";
import { HOUR, fromEpochSeconds } from "./temporal";
import { CdcEdVisits, weekEndMs } from "./sources/cdc_ed";
import { ForecastLayer, NwsForecast, parseValidTime } from "./sources/nws_forecast";
import { FLOOD_LEVELS, NwpsGauge, currentGaugeReading, gaugeReading } from "./sources/nwps";
import { RideKcAlert, RideKcVehicle } from "./sources/ridekc";
import { RoadEvent, roadEventInEffect } from "./sources/road_events";
import { roadName, workWords } from "./road_words";
import { SOURCE_POLICIES } from "./source_policy";

/** One feed's latest answer. `data` is null when there is none to stand on. */
export type FeedReading = { data: unknown[] | null; checked_at: number | null };

type Spot = [lon: number, lat: number];
/** One row. `at` places it on the map and `lines` draw it there. */
export type AroundItem = { name: string; text: string; flag?: boolean; at?: Spot; lines?: Spot[][] };

export type AroundCard = {
  topic: "weather" | "creeks" | "buses" | "roads" | "er_visits";
  title: string;
  /** Whether the card reports what is so, or what is predicted. */
  basis: "reported" | "forecast";
  /** The counts, for the API and the data page. */
  summary: string;
  /** The same news the way a person would say it; null when no feed stands behind it. */
  plain: string | null;
  /** `flag` marks the rows worth a look: a creek near or over its banks. */
  items: AroundItem[];
  /** When the feed was last read, epoch ms. */
  checked_at: number | null;
  sources: string[];
};

const ZONE = "America/Chicago";
const clock = (t: number) =>
  new Date(t).toLocaleString("en-US", { timeZone: ZONE, weekday: "short", hour: "numeric", minute: "2-digit" });
const day = (t: number) => new Date(t).toLocaleDateString("en-US", { timeZone: ZONE, month: "short", day: "numeric" });
const yearOf = (t: number) => new Date(t).toLocaleDateString("en-US", { timeZone: ZONE, year: "numeric" });
/** "Jan 4", or "Aug 15, 2027" once it is another year. */
const dayAndYear = (t: number, now: number) => (yearOf(t) === yearOf(now) ? day(t) : `${day(t)}, ${yearOf(t)}`);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "No reading since Tue 2:00 PM" for a feed that has gone quiet. */
const noReading = (feed: FeedReading, what = "") => `No ${what}reading ${feed.checked_at ? `since ${clock(feed.checked_at)}` : "yet"}.`;
/** Up to three by name, then how many more. */
const listSome = (all: string[]) => (all.length <= 4 ? listWords(all) : `${all.slice(0, 3).join(", ")} and ${all.length - 3} more`);
const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function clip(value: string | null | undefined, max = 180): string {
  const s = (value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 30))}…`;
}

function span(values: number[], unit: string): string {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return lo === hi ? `${lo}${unit}` : `${lo} to ${hi}${unit}`;
}

// ── Weather ────────────────────────────────────────────────────────────────

const CONVERT: Record<string, (v: number) => number> = {
  degC: (v) => (v * 9) / 5 + 32,
  degF: (v) => v,
  "km_h-1": (v) => v * 0.621371,
  "m_s-1": (v) => v * 2.236936,
  mm: (v) => v / 25.4,
  cm: (v) => v / 2.54,
  m: (v) => v * 39.37008,
  percent: (v) => v,
};

/** Values touching a window, in U.S. units, with the share of each period inside it. An unknown unit gives none. */
function during(layer: ForecastLayer | undefined, from: number, to: number): { value: number; share: number }[] {
  const convert = CONVERT[(layer?.uom ?? "").replace(/^[a-z]+Unit:/i, "")];
  if (!layer || !convert) return [];
  return layer.values.flatMap((v) => {
    const t = parseValidTime(v.validTime);
    if (!t || v.value === null) return [];
    const overlap = Math.min(t.end, to) - Math.max(t.start, from);
    return overlap > 0 ? [{ value: convert(v.value), share: overlap / (t.end - t.start) }] : [];
  });
}

export type DayAhead = {
  low: number;
  high: number;
  feelsLow?: number;
  feelsHigh?: number;
  gust?: number;
  chance?: number;
  snow: number;
  ice: number;
  liquid: number;
  /** Average share of the sky under cloud, percent. */
  cover?: number;
};

/** What one county's forecast holds between two times; the next 24 hours unless told otherwise. */
export function dayAhead(f: NwsForecast, from: number, to: number = from + 24 * HOUR): DayAhead | null {
  const read = (name: string) => during(f.layers[name], from, to);
  const peak = (name: string) => {
    const v = read(name).map((x) => x.value);
    return v.length ? Math.round(Math.max(...v)) : undefined;
  };
  const total = (name: string) => read(name).reduce((sum, x) => sum + x.value * x.share, 0);
  const temps = read("temperature").map((x) => x.value);
  if (temps.length === 0) return null;
  const feels = read("apparentTemperature").map((x) => x.value);
  const cover = average(f.layers.skyCover, from, to);
  return {
    low: Math.round(Math.min(...temps)),
    high: Math.round(Math.max(...temps)),
    feelsLow: feels.length ? Math.round(Math.min(...feels)) : undefined,
    feelsHigh: feels.length ? Math.round(Math.max(...feels)) : undefined,
    gust: peak("windGust"),
    chance: peak("probabilityOfPrecipitation"),
    snow: total("snowfallAmount"),
    ice: total("iceAccumulation"),
    liquid: total("quantitativePrecipitation"),
    ...(cover === null ? {} : { cover }),
  };
}

/** A layer's average over a window, each value weighted by how long it holds. */
function average(layer: ForecastLayer | undefined, from: number, to: number): number | null {
  let sum = 0, held = 0;
  for (const v of layer?.values ?? []) {
    const t = parseValidTime(v.validTime);
    const overlap = t && v.value !== null ? Math.min(t.end, to) - Math.max(t.start, from) : 0;
    if (overlap > 0) { sum += v.value! * overlap; held += overlap; }
  }
  return held ? Math.round(sum / held) : null;
}

function dayAheadWords(d: DayAhead): string {
  const parts = [span([d.low, d.high], "°F")];
  if (d.feelsLow !== undefined && d.feelsLow <= 32 && d.feelsLow <= d.low - 3) parts.push(`feeling as cold as ${d.feelsLow}°F`);
  if (d.feelsHigh !== undefined && d.feelsHigh >= 90 && d.feelsHigh >= d.high + 3) parts.push(`feeling as hot as ${d.feelsHigh}°F`);
  if (d.gust !== undefined && d.gust >= 20) parts.push(`gusts to ${d.gust} mph`);
  if (d.chance !== undefined && d.chance >= 10) parts.push(`${d.chance}% chance of rain or snow`);
  parts.push(...falling(d));
  return parts.join(", ");
}

function falling(d: Pick<DayAhead, "snow" | "ice" | "liquid">): string[] {
  const out: string[] = [];
  if (d.snow >= 0.1) out.push(`${d.snow.toFixed(1)} in of snow`);
  if (d.ice >= 0.01) out.push(`${d.ice.toFixed(2)} in of ice`);
  // The liquid layer counts melted snow too, so it only reads as rain without snow.
  if (d.snow < 0.1 && d.liquid >= 0.01) out.push(`${d.liquid.toFixed(2)} in of rain`);
  return out;
}

function weatherCard(feed: FeedReading, now: number): AroundCard {
  const rows = ((feed.data ?? []) as NwsForecast[]).flatMap((f) => {
    const d = dayAhead(f, now);
    return d ? [{ f, d }] : [];
  });
  const days = rows.map((r) => r.d);
  const most = (pick: (d: DayAhead) => number | undefined) => Math.max(...days.map((d) => pick(d) ?? 0));
  const gust = days.length ? most((d) => d.gust) : 0;
  const summary = days.length
    ? `Next 24 hours: ${[
        `${span([Math.min(...days.map((d) => d.low)), Math.max(...days.map((d) => d.high))], "°F")} across the metro`,
        ...(gust >= 20 ? [`gusts to ${gust} mph`] : []),
        ...falling({ snow: most((d) => d.snow), ice: most((d) => d.ice), liquid: most((d) => d.liquid) }).map((s) => `up to ${s}`),
      ].join(", ")}.`
    : noReading(feed);
  return {
    topic: "weather",
    title: "Weather ahead",
    basis: "forecast",
    summary,
    plain: days.length ? summary : null,
    items: rows.map(({ f, d }) => ({ name: `${f.county} County, ${f.state}`, text: dayAheadWords(d) })),
    checked_at: feed.checked_at,
    sources: ["NWS_FORECAST"],
  };
}

// ── Creeks and rivers ──────────────────────────────────────────────────────

const FLOOD_WORDS = ["below flood stage", "near flood stage", "minor flooding", "moderate flooding", "major flooding"];

/** "Reservoirs  Longview Reservoir" as "Longview Reservoir". */
const gaugeName = (s: string) => sentence(s.replace(/\s+/g, " ").replace(/ \((MO|KS|KC)\)/, "").replace(/^Reservoirs /, "").replace(/^at /, "").trim());

function creeksCard(feed: FeedReading, now: number): AroundCard {
  const gauges = (feed.data ?? []) as NwpsGauge[];
  const live = gauges.flatMap((g) => {
    const r = currentGaugeReading(g, now);
    return r ? [{ g, r }] : [];
  });
  const rated = live.filter(({ r }) => r.flood !== null);
  const flooding = rated.filter(({ r }) => r.flood! >= FLOOD_LEVELS.indexOf("minor"));
  const near = rated.filter(({ r }) => r.flood === FLOOD_LEVELS.indexOf("action"));
  const silent = gauges.length - live.length;

  const below = rated.length - flooding.length - near.length;
  const parts = [
    ...(flooding.length ? [`Flooding at ${count(flooding.length, "gauge")}.`] : []),
    ...(near.length ? [`Near flood stage at ${count(near.length, "gauge")}.`] : []),
    ...(below ? [`Below flood stage at ${count(below, "gauge")}.`] : []),
    ...(silent ? [`No reading from ${count(silent, "gauge")}.`] : []),
  ];
  if (gauges.length === 0) parts.push(noReading(feed));
  else if (parts.length === 0) parts.push(`Levels from ${count(live.length, "gauge")}.`);

  const items = live
    .sort((a, b) => (b.r.flood ?? 0) - (a.r.flood ?? 0) || gaugeName(a.g.name).localeCompare(gaugeName(b.g.name)))
    .map(({ g, r }) => {
      const ahead = gaugeReading(g.status.forecast);
      const rising = ahead && ahead.at > now && (ahead.flood ?? 0) > (r.flood ?? 0);
      return {
        name: gaugeName(g.name),
        at: [g.longitude, g.latitude] as Spot,
        ...((r.flood ?? 0) > 0 || rising ? { flag: true } : {}),
        text: [
          `${r.level} ${r.unit}`,
          ...(r.flood === null ? [] : [FLOOD_WORDS[r.flood]]),
          clock(r.at),
          ...(rising ? [`forecast ${FLOOD_WORDS[ahead.flood!]} ${clock(ahead.at)}`] : []),
        ].join(", "),
      };
    });
  const names = (of: typeof rated) => listSome(of.map(({ g }) => gaugeName(g.name)));
  const coming = live.filter(({ g, r }) => {
    const ahead = gaugeReading(g.status.forecast);
    return ahead !== null && ahead.at > now && (r.flood ?? 0) < FLOOD_LEVELS.indexOf("minor") && (ahead.flood ?? 0) >= FLOOD_LEVELS.indexOf("minor");
  });
  const calm = ["Missouri", "Kansas", "Blue"].filter((r) => rated.some(({ g }) => gaugeName(g.name).startsWith(`${r} River`)));
  const plain = [
    ...(flooding.length ? [`Flooding on ${names(flooding)}.`] : []),
    ...(near.length ? [`Near flood stage: ${names(near)}.`] : []),
    ...(coming.length ? [`Flooding forecast on ${names(coming)}.`] : []),
    ...(rated.length && !flooding.length && !near.length && !coming.length ? [calm.length ? `The ${listWords(calm)} ${calm.length === 1 ? "River is" : "rivers are"} below flood stage.` : "Below flood stage."] : []),
  ].join(" ") || null;
  return { topic: "creeks", title: "Creeks and rivers", basis: "reported", summary: parts.join(" "), plain, items, checked_at: feed.checked_at, sources: ["NWPS"] };
}

// ── Buses ──────────────────────────────────────────────────────────────────

const SOON = 14 * 24 * HOUR;

/** "SIGNIFICANT_DELAYS" to "Significant delays". */
function effectWords(a: RideKcAlert): string {
  if (!a.effect || /^(OTHER|UNKNOWN|NO)_EFFECT$/.test(a.effect)) return "Service alert";
  const said = a.effect.toLowerCase().replace(/_/g, " ");
  return said[0].toUpperCase() + said.slice(1);
}

function busesCard(alerts: FeedReading, vehicles: FeedReading, now: number): AroundCard {
  // An alert can apply in several windows; the first one not yet over is the one that matters.
  const windows = ((alerts.data ?? []) as RideKcAlert[]).flatMap((a) => {
    const spans = (a.periods.length ? a.periods : [{ start: null, end: null }])
      .map((p) => ({ a, from: fromEpochSeconds(p.start), to: fromEpochSeconds(p.end) }))
      .filter((w) => w.to === null || w.to > now)
      .sort((x, y) => (x.from ?? 0) - (y.from ?? 0));
    return spans.slice(0, 1);
  });
  const active = windows.filter((w) => (w.from ?? 0) <= now);
  const soon = windows.filter((w) => w.from !== null && w.from > now && w.from <= now + SOON);
  const maxAge = SOURCE_POLICIES.RIDEKC_VEHICLES.currentMaxAgeMs!;
  const buses = ((vehicles.data ?? []) as RideKcVehicle[]).filter((v) => {
    const t = fromEpochSeconds(v.reported_at);
    return t !== null && now - t <= maxAge;
  });

  const parts: string[] = [];
  parts.push(alerts.data === null ? noReading(alerts, "service alert ") : `${count(active.length, "service alert")} in effect.`);
  if (buses.length) {
    const routes = new Set(buses.map((v) => v.route_id)).size;
    parts.push(`${count(buses.length, "bus", "buses")} out on ${count(routes, "route")}.`);
  }
  return {
    topic: "buses",
    title: "Buses",
    basis: "reported",
    summary: parts.join(" "),
    plain: alerts.data === null ? null : active.length ? `${listSome(active.map(({ a }) => clip(a.header, 80) || "Service alert"))}.` : "Routes are running without alerts.",
    items: [
      ...active.map(({ a, to }) => ({
        name: clip(a.header, 120) || "RideKC service alert",
        text: [effectWords(a), ...(to ? [`until ${day(to)}`] : [])].join(", "),
      })),
      ...soon.map(({ a, from }) => ({ name: clip(a.header, 120) || "RideKC service alert", text: `${effectWords(a)}, starts ${day(from!)}` })),
    ],
    checked_at: alerts.checked_at ?? vehicles.checked_at,
    sources: ["RIDEKC_ALERTS", "RIDEKC_VEHICLES"],
  };
}

// ── Roads ──────────────────────────────────────────────────────────────────

const closesRoad = (e: RoadEvent) =>
  e.vehicle_impact === "all-lanes-closed" || e.event_type === "detour" || /\b(road closed|closed to thru traffic)\b/i.test(e.description ?? "");

/** KDOT files a detour with no road name beside the event that names it: CARS5-9124-D1 beside CARS5-9124-1. */
const eventGroup = (id: string) => id.match(/^(CARS\d*-\d+)/)?.[1] ?? id;
/** An end this far out is the feed's stand-in for "no end set". */
const OPEN_ENDED = 3 * 365 * 24 * HOUR;

/** One row per road and state: both directions of a closure are one closure to a driver. A road nobody named gets no row. */
function closuresByRoad(events: RoadEvent[], all: RoadEvent[], state: string, now: number): AroundItem[] {
  const named = new Map<string, string>();
  for (const e of all) {
    const name = roadName(e.road_names);
    if (name) named.set(eventGroup(e.id), name);
  }
  const roads = new Map<string, RoadEvent[]>();
  for (const e of events) {
    const name = roadName(e.road_names) ?? named.get(eventGroup(e.id));
    if (name) roads.set(name, [...(roads.get(name) ?? []), e]);
  }
  return [...roads.entries()].map(([name, rows]) => {
    const directions = [...new Set(rows.map((e) => e.direction ?? "").filter((d) => /bound$/.test(d)))];
    const shut = rows.some((e) => e.event_type !== "detour");
    const drawn = shut ? rows.filter((e) => e.event_type !== "detour") : rows;
    const ends = rows.map((e) => Date.parse(e.end_date ?? "")).filter((t) => Number.isFinite(t) && t < now + OPEN_ENDED);
    const lead = [`${directions.length ? `${listWords(directions)} ` : ""}${shut ? "closed" : "detour"}`, ...(ends.length ? [`through ${dayAndYear(Math.max(...ends), now)}`] : [])];
    const detail = clip(rows.map((e) => workWords(e.description, e.road_names)).find(Boolean));
    return { name: `${name}, ${state}`, text: `${sentence(lead.join(", "))}.${detail ? ` ${detail}` : ""}`, lines: drawn.map((e) => e.path ?? e.ends).filter((l) => l.length > 0) };
  });
}

function roadsCard(mo: FeedReading, ks: FeedReading, now: number): AroundCard {
  const states = [
    { name: "Missouri", short: "MO", feed: mo },
    { name: "Kansas", short: "KS", feed: ks },
  ].map((s) => {
    const live = ((s.feed.data ?? []) as RoadEvent[]).filter((e) => roadEventInEffect(e, now));
    return { ...s, closures: closuresByRoad(live.filter(closesRoad), live, s.short, now), other: live.filter((e) => !closesRoad(e)).length };
  });
  const known = states.filter((s) => s.feed.data !== null);
  const other = known.reduce((n, s) => n + s.other, 0);
  const parts: string[] = [];
  if (known.length) {
    const each = known.map((s, i) => `${i === 0 ? count(s.closures.length, "road") : s.closures.length} in ${s.name}`);
    parts.push(`Closed or detoured: ${listWords(each)}.`);
    if (other) parts.push(`${count(other, "other work zone")}.`);
  }
  for (const s of states) if (s.feed.data === null) parts.push(noReading(s.feed, `${s.name} `));
  const closed = states.flatMap((s) => s.closures).map((c) => c.name.replace(/, (MO|KS)$/, "").replace(/^Ramp/, "ramp"));
  return {
    topic: "roads",
    title: "Road closures",
    basis: "reported",
    summary: parts.join(" "),
    plain: known.length === 0 ? null : closed.length ? `${sentence(listSome(closed))}.` : `No closures${known.length === 1 ? ` in ${known[0].name}` : ""}.`,
    items: states.flatMap((s) => s.closures),
    checked_at: [mo.checked_at, ks.checked_at].reduce<number | null>((a, b) => (a === null ? b : b === null ? a : Math.min(a, b)), null),
    sources: ["MODOT_ROADS", "KDOT_ROADS"],
  };
}

// ── ER visits ──────────────────────────────────────────────────────────────

const ILLNESSES = [
  { name: "flu", percent: "percent_visits_influenza", trend: "ed_trends_influenza" },
  { name: "COVID", percent: "percent_visits_covid", trend: "ed_trends_covid" },
  { name: "RSV", percent: "percent_visits_rsv", trend: "ed_trends_rsv" },
] as const;
const TREND_WORDS: Record<string, string> = { Increasing: "rising", Decreasing: "falling", "No Change": "steady" };

function percent(row: CdcEdVisits, key: (typeof ILLNESSES)[number]["percent"]): number | null {
  const raw = row[key];
  const n = raw === null || raw === undefined || raw === "" ? Number.NaN : Number(raw);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

/** "Flu and COVID are rising, RSV is steady". An illness moving both ways across the metro is "mixed". */
function trends(rows: CdcEdVisits[]): string {
  const by = new Map<string, string[]>();
  for (const i of ILLNESSES) {
    const words = [...new Set(rows.flatMap((r) => TREND_WORDS[r[i.trend] ?? ""] ?? []))];
    if (!words.length) continue;
    const word = words.length === 1 ? words[0] : words.includes("rising") && !words.includes("falling") ? "rising in some counties" : words.includes("falling") && !words.includes("rising") ? "falling in some counties" : "mixed";
    by.set(word, [...(by.get(word) ?? []), i.name]);
  }
  return sentence([...by].map(([word, who]) => `${listWords(who)} ${who.length === 1 ? "is" : "are"} ${word}`).join(", ")) || "Share of ER visits";
}

function erCard(feed: FeedReading, now: number): AroundCard {
  const maxAge = SOURCE_POLICIES.CDC_ED_VISITS.currentMaxAgeMs!;
  const all = (feed.data ?? []) as CdcEdVisits[];
  const lastWeek = Math.max(...all.map((r) => weekEndMs(r) ?? -Infinity));
  const rows = all.filter((r) => {
    const t = weekEndMs(r);
    return t !== null && now - t <= maxAge && ILLNESSES.some((i) => percent(r, i.percent) !== null);
  });
  // CDC repeats one hospital area's figure for each of its counties.
  const areas = new Map<string, CdcEdVisits[]>();
  for (const r of rows) {
    const key = `${r.hsa_nci_id ?? r.fips} ${r.week_end}`;
    areas.set(key, [...(areas.get(key) ?? []), r]);
  }
  const newest = Math.max(...rows.map((r) => weekEndMs(r)!));
  const figures = ILLNESSES.flatMap((i) => {
    const v = rows.map((r) => percent(r, i.percent)).filter((n): n is number => n !== null);
    return v.length ? [`${i.name} ${span(v, "%")}`] : [];
  });
  const week = (t: number) => new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric" });
  return {
    topic: "er_visits",
    title: "Flu, COVID and RSV in the ER",
    basis: "reported",
    summary: rows.length
      ? `${sentence(listWords(figures))} of ER visits, week ending ${week(newest)}.`
      : Number.isFinite(lastWeek)
        ? `No reading since the week ending ${week(lastWeek)}.`
        : noReading(feed),
    plain: rows.length ? `${trends(rows)}, week ending ${week(newest)}.` : null,
    items: [...areas.values()].map((group) => {
      const r = group[0];
      const state = r.geography === "Kansas" ? "KS" : r.geography === "Missouri" ? "MO" : r.geography;
      const text = ILLNESSES.flatMap((i) => {
        const p = percent(r, i.percent);
        const trend = TREND_WORDS[r[i.trend] ?? ""];
        return p === null ? [] : [`${i.name} ${p}%${trend ? ` and ${trend}` : ""}`];
      }).join(", ");
      const stale = weekEndMs(r)! < newest ? `, week ending ${week(weekEndMs(r)!)}` : "";
      return { name: `${listWords(group.map((g) => g.county))} ${group.length === 1 ? "County" : "counties"}, ${state}`, text: `${sentence(text)}${stale}` };
    }),
    checked_at: feed.checked_at,
    sources: ["CDC_ED_VISITS"],
  };
}

const MISSING: FeedReading = { data: null, checked_at: null };

/** The cards, always in the same order, from whatever the feeds last said. The bus card needs its feeds turned on. */
export function buildAround(feeds: Record<string, FeedReading | undefined>, now: number): AroundCard[] {
  const feed = (name: string) => feeds[name] ?? MISSING;
  return [
    weatherCard(feed("NWS_FORECAST"), now),
    roadsCard(feed("MODOT_ROADS"), feed("KDOT_ROADS"), now),
    ...(feeds.RIDEKC_ALERTS || feeds.RIDEKC_VEHICLES ? [busesCard(feed("RIDEKC_ALERTS"), feed("RIDEKC_VEHICLES"), now)] : []),
    creeksCard(feed("NWPS"), now),
    erCard(feed("CDC_ED_VISITS"), now),
  ];
}
