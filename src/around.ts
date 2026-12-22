/**
 * "Around the metro": what the forecast, creek, bus, road and ER feeds say, in
 * plain words, for both sides of the state line.
 *
 * Two rules hold throughout. A feed that didn't answer is named as missing and
 * never reads as good news, and a prediction is labeled as a forecast, apart
 * from what was measured.
 */
import { listWords } from "./metro";
import { HOUR } from "./temporal";
import { CdcEdVisits, weekEndMs } from "./sources/cdc_ed";
import { ForecastLayer, NwsForecast, parseValidTime } from "./sources/nws_forecast";
import { FLOOD_LEVELS, NwpsGauge, currentGaugeReading, gaugeReading } from "./sources/nwps";
import { RideKcAlert, RideKcVehicle, centralTimeMs, vehicleTimeMs } from "./sources/ridekc";
import { RoadEvent, roadEventInEffect } from "./sources/road_events";
import { SOURCE_POLICIES } from "./source_policy";

/** One feed's latest answer. `data` is null when there is none to stand on. */
export type FeedReading = { data: unknown[] | null; checked_at: number | null };

export type AroundCard = {
  topic: "weather" | "creeks" | "buses" | "roads" | "er_visits";
  title: string;
  /** Whether the card reports what is so, or what is predicted. */
  basis: "reported" | "forecast";
  summary: string;
  items: { name: string; text: string }[];
  /** When the feed was last read, epoch ms. */
  checked_at: number | null;
  sources: string[];
};

const ZONE = "America/Chicago";
const clock = (t: number) =>
  new Date(t).toLocaleString("en-US", { timeZone: ZONE, weekday: "short", hour: "numeric", minute: "2-digit" });
const day = (t: number) => new Date(t).toLocaleDateString("en-US", { timeZone: ZONE, month: "short", day: "numeric" });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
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
};

export function dayAhead(f: NwsForecast, now: number): DayAhead | null {
  const read = (name: string) => during(f.layers[name], now, now + 24 * HOUR);
  const peak = (name: string) => {
    const v = read(name).map((x) => x.value);
    return v.length ? Math.round(Math.max(...v)) : undefined;
  };
  const total = (name: string) => read(name).reduce((sum, x) => sum + x.value * x.share, 0);
  const temps = read("temperature").map((x) => x.value);
  if (temps.length === 0) return null;
  const feels = read("apparentTemperature").map((x) => x.value);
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
  };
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
  if (d.snow >= 0.1) out.push(`about ${d.snow.toFixed(1)} in of snow`);
  if (d.ice >= 0.01) out.push(`about ${d.ice.toFixed(2)} in of ice`);
  // The liquid layer counts melted snow too, so it only reads as rain without snow.
  if (d.snow < 0.1 && d.liquid >= 0.01) out.push(`about ${d.liquid.toFixed(2)} in of rain`);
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
        ...falling({ snow: most((d) => d.snow), ice: most((d) => d.ice), liquid: most((d) => d.liquid) }).map((s) =>
          s.replace("about", "up to"),
        ),
      ].join(", ")}.`
    : "The National Weather Service forecast isn't available right now.";
  return {
    topic: "weather",
    title: "Weather ahead",
    basis: "forecast",
    summary,
    items: rows.map(({ f, d }) => ({ name: `${f.county} County, ${f.state}`, text: dayAheadWords(d) })),
    checked_at: feed.checked_at,
    sources: ["NWS_FORECAST"],
  };
}

// ── Creeks and rivers ──────────────────────────────────────────────────────

const FLOOD_WORDS = ["below flood stage", "near flood stage", "minor flooding", "moderate flooding", "major flooding"];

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

  const parts: string[] = [];
  if (feed.data === null || live.length === 0) {
    parts.push("Creek and river levels aren't available right now.");
  } else {
    if (flooding.length) parts.push(`${count(flooding.length, "creek or river gauge")} ${flooding.length === 1 ? "is" : "are"} at flood stage.`);
    else if (rated.length) parts.push(`No flooding at the ${count(rated.length, "gauge")} that ${rated.length === 1 ? "has" : "have"} a flood stage and a current reading.`);
    if (near.length) parts.push(`${near.length} ${near.length === 1 ? "is" : "are"} close to it.`);
    if (silent) parts.push(`${count(silent, "gauge")} ${silent === 1 ? "isn't" : "aren't"} reporting.`);
  }

  const items = live
    .sort((a, b) => (b.r.flood ?? 0) - (a.r.flood ?? 0) || a.g.name.localeCompare(b.g.name))
    .map(({ g, r }) => {
      const ahead = gaugeReading(g.status.forecast);
      const rising = ahead && ahead.at > now && (ahead.flood ?? 0) > (r.flood ?? 0);
      return {
        name: g.name,
        text: [
          `${r.level} ${r.unit}`,
          r.flood === null ? "no flood stage set" : FLOOD_WORDS[r.flood],
          `read ${clock(r.at)}`,
          ...(rising ? [`forecast to reach ${ahead.flood === 1 ? "near flood stage" : FLOOD_WORDS[ahead.flood!]} by ${clock(ahead.at)}`] : []),
        ].join(", "),
      };
    });
  return { topic: "creeks", title: "Creeks and rivers", basis: "reported", summary: parts.join(" "), items, checked_at: feed.checked_at, sources: ["NWPS"] };
}

// ── Buses ──────────────────────────────────────────────────────────────────

const SOON = 14 * 24 * HOUR;

function busesCard(alerts: FeedReading, vehicles: FeedReading, now: number): AroundCard {
  const windows = ((alerts.data ?? []) as RideKcAlert[]).map((a) => ({
    a,
    from: centralTimeMs(a.activePeriodStart),
    to: centralTimeMs(a.activePeriodEnd),
  }));
  const active = windows.filter((w) => (w.from ?? 0) <= now && (w.to === null || w.to > now));
  const soon = windows.filter((w) => w.from !== null && w.from > now && w.from <= now + SOON);
  const maxAge = SOURCE_POLICIES.RIDEKC_VEHICLES.currentMaxAgeMs!;
  const buses = ((vehicles.data ?? []) as RideKcVehicle[]).filter((v) => {
    const t = vehicleTimeMs(v);
    return t !== null && now - t <= maxAge;
  });

  const parts: string[] = [];
  if (alerts.data === null) parts.push("RideKC service alerts aren't available right now.");
  else if (active.length === 0) parts.push("RideKC has no detours or service alerts in effect.");
  else parts.push(`RideKC has ${count(active.length, "service alert")} in effect.`);
  if (buses.length) {
    const routes = new Set(buses.map((v) => v.routeShortName ?? v.routeId)).size;
    parts.push(`${count(buses.length, "bus", "buses")} on ${count(routes, "route")} ${buses.length === 1 ? "is" : "are"} reporting a position.`);
  }
  return {
    topic: "buses",
    title: "Buses",
    basis: "reported",
    summary: parts.join(" "),
    items: [
      ...active.map(({ a, to }) => ({
        name: clip(a.headerText, 120) || "RideKC service alert",
        text: [a.effectText ?? "Service alert", ...(to ? [`until ${day(to)}`] : [])].join(", "),
      })),
      ...soon.map(({ a, from }) => ({ name: clip(a.headerText, 120) || "RideKC service alert", text: `${a.effectText ?? "Service alert"}, starts ${day(from!)}` })),
    ],
    checked_at: alerts.checked_at ?? vehicles.checked_at,
    sources: ["RIDEKC_ALERTS", "RIDEKC_VEHICLES"],
  };
}

// ── Roads ──────────────────────────────────────────────────────────────────

const closesRoad = (e: RoadEvent) => e.vehicle_impact === "all-lanes-closed" || e.event_type === "detour";

/** One row per road and state: both directions of a closure are one closure to a driver. */
function closuresByRoad(events: RoadEvent[], state: string): { name: string; text: string }[] {
  const roads = new Map<string, RoadEvent[]>();
  for (const e of events) {
    const name = e.road_names.map((n) => n.trim()).find(Boolean) ?? "Road not named";
    const key = name === "Road not named" ? `${name} ${e.id}` : name;
    roads.set(key, [...(roads.get(key) ?? []), e]);
  }
  return [...roads.entries()].map(([key, rows]) => {
    const directions = [...new Set(rows.map((e) => e.direction ?? "").filter((d) => /bound$/.test(d)))];
    const closed = rows.some((e) => e.vehicle_impact === "all-lanes-closed");
    const ends = rows.map((e) => Date.parse(e.end_date ?? "")).filter(Number.isFinite);
    const lead = [`${directions.length ? `${listWords(directions)} ` : ""}${closed ? "closed" : "detour"}`, ...(ends.length ? [`listed through ${day(Math.max(...ends))}`] : [])];
    const detail = clip(rows.find((e) => e.description)?.description);
    return { name: `${key.startsWith("Road not named") ? "Road not named" : key}, ${state}`, text: `${sentence(lead.join(", "))}.${detail ? ` ${detail}` : ""}` };
  });
}

function roadsCard(mo: FeedReading, ks: FeedReading, now: number): AroundCard {
  const states = [
    { name: "Missouri", short: "MO", feed: mo },
    { name: "Kansas", short: "KS", feed: ks },
  ].map((s) => {
    const live = ((s.feed.data ?? []) as RoadEvent[]).filter((e) => roadEventInEffect(e, now));
    return { ...s, closures: closuresByRoad(live.filter(closesRoad), s.short), other: live.filter((e) => !closesRoad(e)).length };
  });
  const known = states.filter((s) => s.feed.data !== null);
  const other = known.reduce((n, s) => n + s.other, 0);
  const parts: string[] = [];
  if (known.length) {
    const each = known.map((s) => `${s.closures.length} in ${s.name}`);
    const total = known.reduce((n, s) => n + s.closures.length, 0);
    parts.push(`${sentence(count(total, "road closure or detour", "road closures and detours"))} reported now: ${listWords(each)}.`);
    if (other) parts.push(`${count(other, "other work zone")}.`);
  }
  const missing = states.filter((s) => s.feed.data === null).map((s) => s.name);
  if (missing.length) parts.push(`${listWords(missing)} road reports aren't available right now.`);
  return {
    topic: "roads",
    title: "Road closures",
    basis: "reported",
    summary: parts.join(" "),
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

function erCard(feed: FeedReading, now: number): AroundCard {
  const maxAge = SOURCE_POLICIES.CDC_ED_VISITS.currentMaxAgeMs!;
  const rows = ((feed.data ?? []) as CdcEdVisits[]).filter((r) => {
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
      ? `Share of ER visits in the week ending ${week(newest)}: ${listWords(figures)}.`
      : "Current ER visit figures aren't available right now.",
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

/** The five cards, always in the same order, from whatever the feeds last said. */
export function buildAround(feeds: Record<string, FeedReading | undefined>, now: number): AroundCard[] {
  const feed = (name: string) => feeds[name] ?? MISSING;
  return [
    weatherCard(feed("NWS_FORECAST"), now),
    roadsCard(feed("MODOT_ROADS"), feed("KDOT_ROADS"), now),
    busesCard(feed("RIDEKC_ALERTS"), feed("RIDEKC_VEHICLES"), now),
    creeksCard(feed("NWPS"), now),
    erCard(feed("CDC_ED_VISITS"), now),
  ];
}
