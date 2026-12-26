/**
 * Fixed answers in the shapes the metro feeds sent on 2026-12-22, trimmed to a
 * few records each, plus a fetch stub that serves them.
 */
export const NOW = Date.parse("2026-12-22T23:00:00Z"); // 5 PM in Kansas City

const layer = (uom: string, ...values: [string, number | null][]) => ({
  uom,
  values: values.map(([validTime, value]) => ({ validTime, value })),
});

export const GRID = {
  type: "Feature",
  properties: {
    "@id": "https://api.weather.gov/gridpoints/EAX/44,51",
    updateTime: "2026-12-22T20:06:24+00:00",
    validTimes: "2026-12-22T14:00:00+00:00/P7DT11H",
    temperature: layer(
      "wmoUnit:degC",
      ["2026-12-22T14:00:00+00:00/PT8H", 18.333333333333332], // over by now
      ["2026-12-22T22:00:00+00:00/PT3H", 15],
      ["2026-12-23T01:00:00+00:00/PT21H", -3.3333333333333335],
      ["2026-12-27T00:00:00+00:00/PT6H", 7], // beyond what is kept
    ),
    apparentTemperature: layer("wmoUnit:degC", ["2026-12-22T22:00:00+00:00/PT3H", 15], ["2026-12-23T01:00:00+00:00/PT21H", -11.11111111111111]),
    windGust: layer("wmoUnit:km_h-1", ["2026-12-22T22:00:00+00:00/P1DT2H", 72.42]),
    probabilityOfPrecipitation: layer("wmoUnit:percent", ["2026-12-23T06:00:00+00:00/PT6H", 80]),
    quantitativePrecipitation: layer("wmoUnit:mm", ["2026-12-23T06:00:00+00:00/PT6H", 2.54]),
    snowfallAmount: layer("wmoUnit:mm", ["2026-12-23T06:00:00+00:00/PT6H", 25.4], ["2026-12-23T18:00:00+00:00/PT10H", 25.4]),
    iceAccumulation: layer("wmoUnit:mm", ["2026-12-23T06:00:00+00:00/PT6H", 0]),
  },
};

const stage = (primary: number, floodCategory: string, validTime = "2026-12-22T22:45:00Z") => ({
  primary,
  primaryUnit: "ft",
  secondary: -999,
  secondaryUnit: "kcfs",
  floodCategory,
  validTime,
});
const NONE = stage(-999, "fcst_not_current", "0001-01-01T00:00:00Z");
const gauge = (lid: string, name: string, state: string, observed: object, forecast: object = NONE, latitude = 39.03, longitude = -94.6) => ({
  lid,
  name,
  rfc: { abbreviation: "MBRFC", name: "Missouri Basin" },
  state: { abbreviation: state, name: state },
  latitude,
  longitude,
  pedts: { observed: "HGIRG", forecast: "" },
  status: { observed, forecast },
});

export const GAUGES = {
  gauges: [
    gauge("BRKM7", "Brush Creek at Ward Parkway", "MO", stage(3.2, "no_flooding")),
    gauge("TOMK1", "Tomahawk Creek near Overland Park", "KS", stage(2.1, "not_defined")),
    gauge("INDK1", "Indian Creek at Overland Park", "KS", stage(-999, "obs_not_current", "0001-01-01T00:00:00Z")),
    gauge("KCDM7", "Missouri River at Kansas City", "MO", stage(18, "no_flooding"), stage(33, "minor", "2026-12-24T00:00:00Z")),
    gauge("OLDM7", "Blue River at Red Bridge", "MO", stage(4, "no_flooding", "2026-12-20T00:00:00Z")),
    gauge("SJSM7", "Missouri River at St. Joseph", "MO", stage(30, "major"), NONE, 39.75325, -94.856833),
  ],
};

/** Swiftly's JSON, in the two spellings its GTFS-realtime writers use. */
const secs = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const HEADER = { gtfs_realtime_version: "2.0", incrementality: "FULL_DATASET", timestamp: secs("2026-12-22T22:57:30Z") };
const alert = (id: string, header: string, start: string, end: string | null) => ({
  id,
  alert: {
    active_period: [{ start: secs(start), ...(end ? { end: secs(end) } : {}) }],
    informed_entity: [{ route_id: "101" }, { route_id: "101", stop_id: "5" }, { agency_id: "1" }],
    cause: "CONSTRUCTION",
    effect: "DETOUR",
    header_text: { translation: [{ text: "Desvío", language: "es" }, { text: header, language: "en" }] },
    description_text: { translation: [{ text: "Use the stop at 20th St." }] },
  },
});
export const RIDEKC_ALERTS = {
  header: HEADER,
  entity: [
    alert("a1", "18th Street Bridge Construction", "2026-12-01T06:00:00Z", "2027-02-01T06:00:00Z"),
    alert("a2", "Already over", "2026-11-01T05:00:00Z", "2026-12-22T22:59:00Z"),
    alert("a3", "I-70 closure reroute", "2026-12-28T06:00:00Z", null),
  ],
};

const bus = (id: string, routeId: string | null, at: string) => ({
  id,
  vehicle: {
    ...(routeId ? { trip: { tripId: "8", startDate: "20261222", routeId } } : {}),
    position: { latitude: 39.1, longitude: -94.58, bearing: 90, speed: 4.2 },
    timestamp: String(secs(at)),
    vehicle: { id, label: id, licensePlate: "KS 1" },
  },
});
export const RIDEKC_VEHICLES = {
  header: { gtfsRealtimeVersion: "2.0", incrementality: "FULL_DATASET", timestamp: String(HEADER.timestamp) },
  entity: [bus("1701", "101", "2026-12-22T22:56:03Z"), bus("1702", "101", "2026-12-22T22:57:00Z"), bus("1703", null, "2026-12-22T22:57:00Z"), bus("1704", "102", "2026-12-22T19:00:00Z")],
};

const KC: [number, number][] = [[-94.55, 39.05], [-94.551, 39.06], [-94.552, 39.07]];
const mo = (id: string, impact: string, names: string[], direction: string, geometry = KC, end = "2027-06-06T05:00:00.0000000Z") => ({
  id,
  type: "Feature",
  properties: {
    start_date: "2025-06-06T05:00:00.0000000Z",
    end_date: end,
    vehicle_impact: impact,
    core_details: { event_type: "work-zone", data_source_id: "1", road_names: names, direction, description: "Bridge replacement." },
  },
  geometry: { type: "LineString", coordinates: geometry },
});
export const MODOT = {
  feed_info: { version: "4.1" },
  type: "FeatureCollection",
  features: [
    mo("533982", "all-lanes-closed", ["BENTON BLVD", "CST BENTON BLVD"], "northbound"),
    mo("533983", "all-lanes-closed", ["BENTON BLVD", "CST BENTON BLVD"], "southbound"),
    mo("600001", "some-lanes-closed", ["I-435"], "eastbound"),
    mo("600002", "all-lanes-closed", ["US 65"], "northbound", [[-93.3, 37.2], [-93.3, 37.3]]), // Springfield
    mo("600004", "some-lanes-closed", ["MO 13"], "northbound", [[-93.88, 39.18], [-93.88, 39.2]]), // Lexington, 38 miles out
    mo("600003", "all-lanes-closed", ["OLD RD"], "northbound", KC, "2026-12-01T05:00:00Z"), // over
  ],
};

export const KDOT = {
  road_event_feed_info: { version: "4.0" },
  type: "FeatureCollection",
  features: [
    {
      id: "CARS5-8590",
      type: "Feature",
      properties: {
        core_details: { data_source_id: "1", event_type: "work-zone", road_names: ["US 69"], direction: "undefined", description: "US 69: Road closed.", update_date: "2026-12-20T15:00:00Z" },
        start_date: "2026-01-05T12:00:00Z",
        end_date: "2027-10-01T12:00:00Z",
        vehicle_impact: "all-lanes-closed",
      },
      geometry: { type: "LineString", coordinates: [[-94.61, 39.12], [-94.6, 39.15]] },
    },
    {
      id: "CARS5-1",
      type: "Feature",
      properties: {
        core_details: { data_source_id: "1", event_type: "detour", road_names: [""], direction: "undefined" },
        start_date: "2026-01-05T12:00:00Z",
        end_date: "2027-10-01T12:00:00Z",
      },
      geometry: { type: "MultiPoint", coordinates: [[-94.7, 39.0]] },
    },
  ],
};

const er = (geography: string, county: string, fips: string, hsa: string, week = "2026-12-12", flu: string | undefined = "1.12") => ({
  week_end: `${week}T00:00:00.000`,
  geography,
  county,
  percent_visits_covid: "0.95",
  percent_visits_influenza: flu,
  percent_visits_rsv: "0.06",
  percent_visits_smoothed_1: "1.27",
  ed_trends_covid: "Increasing",
  ed_trends_influenza: "No Change",
  ed_trends_rsv: "Decreasing",
  hsa: "x",
  hsa_counties: "x",
  hsa_nci_id: hsa,
  fips,
  trend_source: "HSA",
  buildnumber: "2026-12-16",
});
export const ER = [
  er("Kansas", "Johnson", "20091", "624", "2026-12-12", "1.74"),
  er("Missouri", "Clay", "29047", "548"),
  er("Missouri", "Jackson", "29095", "548"),
  er("Kansas", "Johnson", "20091", "624", "2026-12-05", "9.99"),
];

/** Routes by URL prefix. Anything else throws, so a test never reaches the network. */
export function metroRoutes(): [string, unknown][] {
  return [
    ["https://api.weather.gov/points/", { properties: { gridId: "EAX", gridX: 44, gridY: 51 } }],
    ["https://api.weather.gov/gridpoints/EAX/44,51", GRID],
    ["https://api.water.noaa.gov/nwps/v1/gauges?", GAUGES],
    ["https://api.goswift.ly/real-time/kcata/gtfs-rt-alerts/v2?format=json", RIDEKC_ALERTS],
    ["https://api.goswift.ly/real-time/kcata/gtfs-rt-vehicle-positions?format=json", RIDEKC_VEHICLES],
    ["https://traveler.modot.org/", MODOT],
    ["https://ks.carsprogram.org/", KDOT],
    ["https://data.cdc.gov/resource/rdmq-nq56.json?", ER],
  ];
}

/** Installs the stub and returns the URLs it was asked for. */
export function stubFeeds(routes: [string, unknown][]): string[] {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    const hit = routes.find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new Error(`unexpected fetch ${url}`);
    if (hit[1] instanceof Error) return new Response("down", { status: 503, statusText: "Service Unavailable" });
    return new Response(JSON.stringify(hit[1]), { status: 200 });
  }) as typeof fetch;
  return seen;
}
