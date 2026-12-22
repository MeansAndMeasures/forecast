/**
 * Every source reaches all 11 metro counties, checked county by county for the
 * four outer ones, and what is far from downtown never speaks for downtown.
 *
 * Station and monitor answers are the ones the services gave on 2026-12-22.
 */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { METRO_COUNTIES, inMetroCounty, milesBetween, nearRows, nwsCountyCode, requestBox } from "../src/metro";
import { deriveLatents } from "../src/latents";
import { airnowReadings, airnowSource } from "../src/sources/airnow";
import { cdcEdSource } from "../src/sources/cdc_ed";
import { eventsSource } from "../src/sources/events";
import { firmsSource } from "../src/sources/firms";
import { hrrrSmokeSource } from "../src/sources/hrrr_smoke";
import { metarSource } from "../src/sources/metar";
import { nldnSource } from "../src/sources/nldn";
import { fetchNmsNotams, nmsConfig } from "../src/sources/notam";
import { nwpsSource } from "../src/sources/nwps";
import { nwsAlertsSource } from "../src/sources/nws_alerts";
import { clearGridCellCache, nwsForecastSource } from "../src/sources/nws_forecast";
import { modotRoadsSource } from "../src/sources/road_events";
import { SourceContext } from "../src/sources/types";
import worker, { Env, runTick } from "../src/worker/index";
import { fakeD1 } from "./helpers/d1";
import { MODOT, NOW, metroRoutes, stubFeeds } from "./helpers/metro_feeds";

const realFetch = globalThis.fetch;
beforeEach(() => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

const HOME = { lat: 39.0997, lon: -94.5786, radiusMiles: 30 };
const area = (env: Record<string, string> = {}): SourceContext => ({ ...HOME, env, scope: "area" });
const OUTER = METRO_COUNTIES.filter((c) => ["Ray", "Clinton", "Lafayette", "Miami"].includes(c.name));
const ST_JOSEPH = { lat: 39.7675, lon: -94.8467 };

const station = (icaoId: string, name: string, lat: number, lon: number, over: Record<string, unknown> = {}) => ({
  icaoId, name, lat, lon,
  receiptTime: "2026-12-22T22:55:00Z", obsTime: NOW / 1000 - 420, reportTime: "2026-12-22T22:53:00Z",
  temp: 15, dewp: 5, wdir: 180, wspd: 10, visib: "10+", altim: 1010, metarType: "METAR", rawOb: icaoId, fltCat: "VFR",
  ...over,
});
const STATIONS = [
  station("KEZZ", "Cameron Arpt, MO, US", 39.729, -94.2785),
  station("KRCM", "Warrensburg Arpt, MO, US", 38.7855, -93.8058),
  station("KLRY", "Harrisonville/Smith, MO, US", 38.6074, -94.3453),
  station("KSZL", "Whiteman AFB, MO, US", 38.736, -93.55),
  station("KMKC", "Kansas City/Wheeler Downtown Arpt, MO, US", 39.1279, -94.5892),
  station("KOJC", "Olathe/Johnson Cnty, KS, US", 38.85, -94.7395),
];

test("the outer counties are the four the first seven left out", () => {
  assert.deepEqual(OUTER.map((c) => `${c.name} ${c.state}`), ["Ray MO", "Clinton MO", "Lafayette MO", "Miami KS"]);
  // They are why a 30-mile radius isn't enough.
  for (const c of OUTER) assert.ok(milesBetween(HOME.lat, HOME.lon, c.lat, c.lon) > 30, c.name);
});

for (const c of OUTER) {
  test(`${c.name} County: forecast, alerts, creeks, roads and ER visits ask for it and keep it`, async () => {
    const gauge = { lid: "X", name: `A creek in ${c.name}`, latitude: c.lat, longitude: c.lon, status: { observed: { primary: 1, primaryUnit: "ft", floodCategory: "no_flooding", validTime: "2026-12-22T22:45:00Z" } } };
    const road = { ...MODOT.features[0], id: c.name, geometry: { type: "LineString", coordinates: [[c.lon, c.lat]] } };
    const er = { week_end: "2026-12-12T00:00:00.000", geography: c.state, county: c.name, fips: c.fips, percent_visits_influenza: "1.12" };
    const seen = stubFeeds([
      ["https://api.water.noaa.gov/", { gauges: [gauge] }],
      ["https://traveler.modot.org/", { features: [road] }],
      ["https://data.cdc.gov/", [er]],
      ["https://api.weather.gov/alerts/", { features: [] }],
      ...metroRoutes(),
    ]);
    const forecast = await nwsForecastSource.fetch(area());
    assert.equal(forecast.find((f) => f.fips === c.fips)?.county, c.name);
    assert.ok(seen.includes(`https://api.weather.gov/points/${c.lat},${c.lon}`));

    await nwsAlertsSource.fetch(area());
    const zones = seen.at(-1)!.split("zone=")[1].split(",");
    assert.ok(zones.includes(c.zone) && zones.includes(nwsCountyCode(c)), zones.join());

    assert.equal((await nwpsSource.fetch(area())).length, 1);
    const q = new URL(seen.at(-1)!).searchParams;
    const [west, south, east, north] = c.bounds;
    assert.ok(Number(q.get("bbox.xmin")) <= west && Number(q.get("bbox.xmax")) >= east);
    assert.ok(Number(q.get("bbox.ymin")) <= south && Number(q.get("bbox.ymax")) >= north);

    assert.deepEqual((await modotRoadsSource.fetch(area())).map((e) => e.id), [c.name]);
    assert.deepEqual((await cdcEdSource.fetch(area())).map((r) => r.county), [c.name]);
    assert.ok(new URL(seen.at(-1)!).searchParams.get("$where")!.includes(c.fips));
  });

  test(`${c.name} County: fires, lightning, smoke, events and airspace notices reach it`, async () => {
    const env = {
      FIRMS_MAP_KEY: "k", NLDN_TOKEN: "t", NLDN_ENDPOINT: "https://nldn.test/", HRRR_SMOKE_ENDPOINT: "https://smoke.test/",
      PREDICTHQ_API_KEY: "p", FAA_NMS_CLIENT_ID: "i", FAA_NMS_CLIENT_SECRET: "s",
    };
    const both = [c, ST_JOSEPH];
    const seen: URL[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      seen.push(url);
      const reply = (body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body));
      switch (url.host) {
        case "firms.modaps.eosdis.nasa.gov":
          return reply(["latitude,longitude,acq_date,acq_time,frp", ...both.map((p) => `${p.lat},${p.lon},2026-12-22,0812,5`)].join("\n"));
        case "nldn.test":
          return reply(both.map((p) => ({ ts: NOW / 1000, lat: p.lat, lon: p.lon, peak_kA: 20, type: "CG" })));
        case "smoke.test":
          return reply(both.map((p) => ({ runTs: 1, validTs: 2, lat: p.lat, lon: p.lon, near_surface_smoke: 1 })));
        case "api.predicthq.com":
          return reply({ results: both.map((p, i) => ({ id: String(i), title: `Event ${i}`, start: "2026-12-22T23:00:00Z", location: [p.lon, p.lat] })) });
        default:
          if (url.pathname.endsWith("/token")) return reply({ access_token: "a", expires_in: 1799 });
          return reply({ data: { geojson: both.map((p, i) => ({
            geometry: { type: "Point", coordinates: [p.lon, p.lat] },
            properties: { coreNOTAMData: { notam: { id: String(i), number: `0${i}/001`, location: "X", text: "RWY CLSD", issued: "2026-12-22T00:00:00Z", effectiveStart: "2026-12-22T00:00:00Z" } } },
          })) } });
      }
    }) as typeof fetch;
    const ctx = area(env);
    assert.equal((await firmsSource.fetch(ctx)).length, 1, "fires");
    const [west, south, east, north] = seen[0].pathname.split("/").at(-2)!.split(",").map(Number);
    assert.ok(west <= c.bounds[0] && south <= c.bounds[1] && east >= c.bounds[2] && north >= c.bounds[3]);

    const reaches = (lat: number, lon: number, miles: number) => milesBetween(lat, lon, c.lat, c.lon) <= miles;
    const circle = () => {
      const p = seen.at(-1)!.searchParams;
      return [Number(p.get("lat")), Number(p.get("lon")), Number(p.get("radius_miles"))] as const;
    };
    assert.equal((await nldnSource.fetch(ctx)).length, 1, "lightning");
    assert.ok(reaches(...circle()));
    assert.equal((await hrrrSmokeSource.fetch(ctx)).length, 1, "smoke");
    assert.ok(reaches(...circle()));
    assert.equal((await eventsSource.fetch(ctx)).length, 1, "events");
    const within = /^(\d+)mi@([\d.-]+),([\d.-]+)$/.exec(seen.at(-1)!.searchParams.get("within")!)!;
    assert.ok(reaches(Number(within[2]), Number(within[3]), Number(within[1])));
    assert.equal((await fetchNmsNotams(nmsConfig(ctx.env)!, ctx, NOW)).length, 1, "airspace notices");
    const p = seen.at(-1)!.searchParams;
    assert.ok(reaches(Number(p.get("latitude")), Number(p.get("longitude")), Number(p.get("radius")) * 1.150779));
  });
}

test("radar: the one station's range covers every county", () => {
  const KEAX = { lat: 38.8103, lon: -94.2645 };
  for (const { name, bounds: [w, s, e, n] } of METRO_COUNTIES)
    for (const [lat, lon] of [[s, w], [s, e], [n, w], [n, e]]) assert.ok(milesBetween(KEAX.lat, KEAX.lon, lat, lon) < 143, name);
});

test("airport weather covers the metro's stations, nearest downtown first, and stops at its edge", async () => {
  const seen = stubFeeds([["https://aviationweather.gov/", STATIONS]]);
  const rows = await metarSource.fetch(area());
  assert.deepEqual(rows.map((r) => r.icaoId), ["KMKC", "KOJC", "KLRY", "KEZZ"]);
  const [south, west, north, east] = new URL(seen[0]).searchParams.get("bbox")!.split(",").map(Number);
  for (const { name, bounds } of METRO_COUNTIES)
    assert.ok(west <= bounds[0] + 1e-3 && south <= bounds[1] + 1e-3 && east >= bounds[2] - 1e-3 && north >= bounds[3] - 1e-3, name);

  // One person's spot is still a radius around it.
  await metarSource.fetch({ ...HOME, env: {}, scope: "point" });
  assert.equal(new URL(seen[1]).searchParams.get("bbox"), "38.6649,-95.1389,39.5345,-94.0183");
});

const monitor = (siteID: string, siteName: string, parameterName: string, nowcastAQI: number) => ({
  dateObserved: "2026-12-22", hourObserved: "17:00", localTimeZone: "CST", reportingAreaName: null, siteName, parameterName, nowcastAQI,
  aqiCategoryName: "Good", siteID, lookupBehavior: "Closest Reading By Pollutant", lookupBoundary: "50 Miles",
});
const TROOST = [monitor("290950034", "Troost", "PM2.5", 13), monitor("200910010", "Heritage Park", "OZONE", 23), monitor("290950034", "Troost", "PM10", 23)];
const EAST = [monitor("290470005", "Liberty", "PM2.5", 23), monitor("290950018", "Front Street", "PM10", 31)];
const CLOSEST: Record<string, unknown[]> = {
  Ray: EAST,
  Lafayette: EAST,
  Clinton: [monitor("290470005", "Liberty", "PM2.5", 23), monitor("201030003", "Leavenworth-U.S. Penitentiary", "OZONE", 17), monitor("290210005", "St. Joseph", "PM10", 60)],
  Miami: [monitor("200910010", "Heritage Park", "PM2.5", 28), monitor("200910010", "Heritage Park", "OZONE", 23), monitor("200910010", "Heritage Park", "PM10", 18)],
};
function stubAirNow(fail: (county: string) => boolean = () => false) {
  const asked: string[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.host !== "www.airnowapi.org") return inner(input as RequestInfo);
    const c = METRO_COUNTIES.find((x) => x.lat.toFixed(4) === url.searchParams.get("latitude"))?.name ?? "elsewhere";
    asked.push(c);
    return fail(c) ? new Response("no", { status: 500, statusText: "Server Error" }) : new Response(JSON.stringify(CLOSEST[c] ?? TROOST));
  }) as typeof fetch;
  return asked;
}

test("air quality asks for the closest monitors to every county, counts each once, and leaves St. Joseph out", async () => {
  const asked = stubAirNow();
  const rows = await airnowSource.fetch(area({ AIRNOW_API_KEY: "secret" }));
  assert.deepEqual([...asked].sort(), METRO_COUNTIES.map((c) => c.name).sort());
  assert.deepEqual(
    airnowReadings(rows).map((r) => `${r.site} ${r.parameter} ${r.aqi}`),
    [
      "Troost PM2.5 13", "Heritage Park O3 23", "Troost PM10 23", "Liberty PM2.5 23", "Front Street PM10 31",
      "Leavenworth-U.S. Penitentiary O3 17", "Heritage Park PM2.5 28", "Heritage Park PM10 18",
    ],
  );

  asked.length = 0;
  await airnowSource.fetch({ ...HOME, env: { AIRNOW_API_KEY: "secret" }, scope: "point" });
  assert.equal(asked.length, 1);
});

test("air quality survives some counties failing, and a full failure keeps the key out of the message", async () => {
  stubAirNow((c) => c !== "Miami");
  assert.equal((await airnowSource.fetch(area({ AIRNOW_API_KEY: "secret" }))).length, 3);
  stubAirNow(() => true);
  await assert.rejects(airnowSource.fetch(area({ AIRNOW_API_KEY: "secret" })), (e: Error) => /500/.test(e.message) && !/secret/.test(e.message));
});

const collation = (names: string[]) => ({
  collated_at: NOW, observed_at_min: 0, observed_at_max: 0,
  sources: Object.fromEntries(names.map((n) => [n, { snapshot_id: 1, fetched_at: NOW, record_count: 1 }])),
});

test("a far station shows up by name in the metro's lowest visibility and peak AQI, and nowhere else", () => {
  const near = {
    METAR: STATIONS.filter((s) => ["KMKC", "KOJC"].includes(s.icaoId)),
    AIRNOW: TROOST,
    FIRMS: [{ latitude: 39.0, longitude: -94.6, frp: 12, acq_date: "2026-12-22", acq_time: "0812" }],
    HRRR_SMOKE: [{ lat: 39.1, lon: -94.6, near_surface_smoke: 4 }],
    NEXRAD: [{ station: "KEAX", ts: NOW / 1000 }],
    NLDN: [{ lat: 39.1, lon: -94.5, peak_kA: 20, ts: NOW / 1000 }],
    EVENTS: [] as unknown[],
  };
  const [ray, clinton, lafayette, miami] = OUTER;
  const wide = {
    ...near,
    METAR: [...near.METAR, station("KEZZ", "Cameron Arpt, MO, US", 39.729, -94.2785, { visib: 0.5, wdir: 10, wspd: 40, wgst: 60, fltCat: "LIFR" })],
    AIRNOW: [...near.AIRNOW, monitor("290490001", "Trimble", "PM2.5", 160)],
    FIRMS: [...near.FIRMS, ...[ray, clinton, lafayette, miami].map((c) => ({ latitude: c.lat, longitude: c.lon, frp: 90, acq_date: "2026-12-22", acq_time: "0812" }))],
    HRRR_SMOKE: [...near.HRRR_SMOKE, { lat: miami.lat, lon: miami.lon, near_surface_smoke: 90 }],
    NLDN: [...near.NLDN, ...Array.from({ length: 9 }, () => ({ lat: lafayette.lat, lon: lafayette.lon, peak_kA: 90, ts: NOW / 1000 }))],
    EVENTS: [{ name: "Apple Butter Days", starts_at: "2026-12-22T20:00:00Z", ends_at: "2026-12-23T03:00:00Z", lat: lafayette.lat, lon: lafayette.lon, expected_presence: 90 }],
  };
  const run = (data: Record<string, unknown[]>) =>
    Object.fromEntries(deriveLatents(collation(Object.keys(data)), (s) => ({ data: data[s] ?? [] }), { near: HOME }).map((l) => [l.name, l]));
  const before = run(near);
  const after = run(wide);

  assert.equal(after.visibility_min_sm.value, 0.5);
  assert.equal(after.visibility_min_sm.summary, "Visibility is down to 0.5 mi at Cameron Arpt, MO.");
  assert.equal(after.aqi_max.summary, "Air quality is unhealthy at Trimble.");
  assert.equal(after.fire_detection_count.value, 5);
  assert.match(after.fire_detection_count.summary, /^5 thermal fire detections, the closest 7 miles from downtown Kansas City\.$/);

  // Everything that averages or combines still describes downtown.
  const combined = [
    "civic_temporal_rhythm", "smoke_impacted_aq", "smoke_transport_pressure", "advective_smoke_provenance",
    "respiratory_visibility_stress", "convective_disruption_signal",
  ];
  for (const name of combined) {
    assert.ok(before[name], name);
    assert.deepEqual(after[name], before[name], name);
  }
});

test("rows are placed by position, monitor county or alerted county, and stay when they name none", () => {
  const kept = (row: unknown) => nearRows([row], HOME).length === 1;
  assert.equal(kept({ lat: 39.1, lon: -94.6 }), true);
  assert.equal(kept({ latitude: 38.57, longitude: -94.88 }), false);
  assert.equal(kept({ siteID: "290950034" }), true);
  assert.equal(kept({ siteID: 290490001 }), false);
  assert.equal(kept({ geocode: { UGC: ["KSZ057"] } }), false);
  assert.equal(kept({ geocode: { UGC: ["KSZ057", "KSZ105"] } }), true);
  assert.equal(kept({ station: "KEAX" }), true);
  assert.equal(nearRows([{ lat: 0, lon: 0 }], undefined).length, 1);
});

test("the park board keeps downtown's temperature and heat alerts", async () => {
  const heat = (zone: string) => ({ features: [{ id: "h", geometry: null, properties: { event: "Extreme Heat Warning", onset: "2026-12-22T00:00:00Z", ends: "2026-12-24T00:00:00Z", geocode: { UGC: [zone] } } }] });
  const board = async (zone: string) => {
    stubFeeds([
      ["https://aviationweather.gov/", [...STATIONS.filter((s) => s.icaoId !== "KEZZ"), station("KEZZ", "Cameron Arpt, MO, US", 39.729, -94.2785, { temp: 40 })]],
      ["https://api.weather.gov/alerts/", heat(zone)],
      ...metroRoutes(),
    ]);
    const env = { DB: fakeD1() } as unknown as Env;
    await runTick(env);
    return (await (await worker.fetch(new Request("https://f.test/crowdcast.json"), env)).json()) as { temperatureF: number; heatAlert: boolean };
  };
  const miami = await board("KSZ057");
  assert.deepEqual([miami.temperatureF, miami.heatAlert], [59, false]);
  assert.equal((await board("KSZ105")).heatAlert, true);
});

test("a page about the metro reads air quality from storage; a page about one spot asks", async () => {
  stubFeeds([
    ["https://aviationweather.gov/", STATIONS],
    ["https://api.weather.gov/alerts/", { features: [] }],
    ...metroRoutes(),
  ]);
  const asked = stubAirNow();
  const env = { DB: fakeD1(), AIRNOW_API_KEY: "k" } as unknown as Env;
  await runTick(env);
  assert.equal(asked.length, METRO_COUNTIES.length);

  asked.length = 0;
  const page = (await (await worker.fetch(new Request("https://f.test/field/current"), env)).json()) as any;
  assert.equal(asked.length, 0);
  assert.equal(page.snapshots.AIRNOW.data.length, 8);
  assert.ok(page.collation.sources.AIRNOW);
  assert.ok(page.observations.some((o: any) => o.title === "PM10 at Front Street"));
  assert.ok(page.observations.some((o: any) => /Cameron/.test(o.title)));

  await worker.fetch(new Request("https://f.test/field/current?lat=38.5722&lon=-94.8791"), env);
  assert.deepEqual(asked, ["Miami"]);
});

test("the box asked for never shrinks below the home radius", () => {
  const [w, s, e, n] = requestBox({ ...HOME, radiusMiles: 80, scope: "area" });
  const [w2, s2, e2, n2] = requestBox({ ...HOME, radiusMiles: 80 });
  assert.deepEqual([w, s, e, n], [w2, s2, e2, n2]);
  assert.equal(inMetroCounty(HOME.lat, HOME.lon), true);
});
