/** The metro feeds: decoding, both states, and what counts as no answer. */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { METRO_COUNTIES, inMetro, inMetroCounty, nwsCountyCode } from "../src/metro";
import { registry } from "../src/sources/registry";
import { cdcEdSource } from "../src/sources/cdc_ed";
import { currentGaugeReading, nwpsSource } from "../src/sources/nwps";
import { clearGridCellCache, nwsForecastSource, parseValidTime } from "../src/sources/nws_forecast";
import { alertWhat, nwsAlertsSource } from "../src/sources/nws_alerts";
import { rideKcAlertsSource, rideKcVehiclesSource } from "../src/sources/ridekc";
import { centralTimeMs } from "../src/temporal";
import { decodeRoadEvents, kdotRoadsSource, modotRoadsSource } from "../src/sources/road_events";
import { SOURCE_POLICIES, latestStatedObservation, stampsFor } from "../src/source_policy";
import { SourceContext } from "../src/sources/types";
import { ER, KDOT, MODOT, NOW, metroRoutes, stubFeeds } from "./helpers/metro_feeds";

const realFetch = globalThis.fetch;
beforeEach(() => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

const ctx = (over: Partial<SourceContext> = {}): SourceContext => ({ lat: 39.0997, lon: -94.5786, radiusMiles: 30, env: { SWIFTLY_API_KEY: "k" }, ...over });

test("the metro is eleven counties in two states, and context sources stay inside it", () => {
  assert.deepEqual([...new Set(METRO_COUNTIES.map((c) => c.state))].sort(), ["KS", "MO"]);
  assert.equal(METRO_COUNTIES.length, 11);
  for (const c of METRO_COUNTIES) {
    assert.ok(inMetro(c), c.name);
    const [west, south, east, north] = c.bounds;
    assert.ok(c.lon > west && c.lon < east && c.lat > south && c.lat < north, `${c.name}'s town is inside ${c.name}`);
  }
  assert.equal(inMetroCounty(39.76, -94.85), false, "St. Joseph");
  assert.equal(inMetroCounty(38.97, -95.24), false, "Lawrence");
  const context = registry.filter((s) => s.context);
  assert.equal(context.length, 7);
  for (const s of context) {
    assert.equal(s.isEnabled(ctx()), true, s.name);
    assert.equal(s.isEnabled(ctx({ lat: 40.7, lon: -74 })), false, s.name);
    // The Worker asks these at their own cadence, so policy and adapter must agree.
    assert.equal(SOURCE_POLICIES[s.name].retrievalCadenceMs, s.cadenceMs, s.name);
  }
});

test("every context source's rows pass its own schema after a round trip through storage", async () => {
  stubFeeds(metroRoutes());
  for (const s of registry.filter((x) => x.context)) {
    const rows = await s.fetch(ctx());
    assert.ok(rows.length > 0, s.name);
    assert.deepEqual(s.schema.parse(JSON.parse(JSON.stringify(rows))), JSON.parse(JSON.stringify(rows)), s.name);
    const { min, max } = s.observedAt(rows);
    assert.ok(Number.isInteger(min) && Number.isInteger(max) && min <= max, s.name);
  }
});

test("NWS_FORECAST asks for each county once, keeps the near hours, and survives one county failing", async () => {
  const seen = stubFeeds(metroRoutes());
  const rows = await nwsForecastSource.fetch(ctx());
  assert.deepEqual(rows.map((r) => r.fips), METRO_COUNTIES.map((c) => c.fips));
  assert.equal(rows[0].layers.temperature.values.length, 3);
  assert.equal(rows[0].layers.windGust.uom, "wmoUnit:km_h-1");
  assert.equal(seen.filter((u) => u.includes("/points/")).length, METRO_COUNTIES.length);

  seen.length = 0;
  await nwsForecastSource.fetch(ctx());
  assert.equal(seen.filter((u) => u.includes("/points/")).length, 0, "grid cells are remembered");

  clearGridCellCache();
  stubFeeds([["https://api.weather.gov/points/39.0997,", new Error("down")], ...metroRoutes()]);
  assert.equal((await nwsForecastSource.fetch(ctx())).length, METRO_COUNTIES.length - 1);
  clearGridCellCache();
  stubFeeds([["https://api.weather.gov/", new Error("down")]]);
  await assert.rejects(nwsForecastSource.fetch(ctx()), /NWS point fetch failed: 503/);
});

test("NWS valid times read as windows", () => {
  const start = Date.parse("2026-12-22T14:00:00Z");
  assert.deepEqual(parseValidTime("2026-12-22T14:00:00+00:00/PT2H"), { start, end: start + 2 * 3_600_000 });
  assert.deepEqual(parseValidTime("2026-12-22T14:00:00+00:00/P7DT11H"), { start, end: start + 179 * 3_600_000 });
  assert.equal(parseValidTime("2026-12-22T14:00:00+00:00"), null);
});

test("NWPS stand-ins for no reading never read as a level", async () => {
  const seen = stubFeeds(metroRoutes());
  const rows = await nwpsSource.fetch(ctx());
  const q = new URL(seen[0]).searchParams;
  assert.ok(Number(q.get("bbox.xmin")) < -95.1 && Number(q.get("bbox.xmax")) > -93.5, "reaches Leavenworth and Lafayette");
  assert.equal(rows.some((g) => g.name.includes("St. Joseph")), false, "outside the counties, inside the box");
  assert.equal(currentGaugeReading(rows[0], NOW)?.level, 3.2);
  assert.equal(currentGaugeReading(rows[1], NOW)?.flood, null, "no flood stage is not 'no flooding'");
  assert.equal(currentGaugeReading(rows[2], NOW), null);
  assert.equal(currentGaugeReading(rows[4], NOW), null, "a two-day-old level is not current");
  assert.equal(latestStatedObservation("NWPS", rows, NOW), Date.parse("2026-12-22T22:45:00Z"));
});

test("local times follow Kansas City's clock, summer and winter", () => {
  assert.equal(centralTimeMs("2026-12-01T00:00:00"), Date.parse("2026-12-01T06:00:00Z"));
  assert.equal(centralTimeMs("2026-07-01T00:00:00"), Date.parse("2026-07-01T05:00:00Z"));
  assert.equal(centralTimeMs("2026-03-08T03:00:00"), Date.parse("2026-03-08T08:00:00Z"));
  assert.equal(centralTimeMs(null), null);
});

test("RideKC: buses on a route, no plates, the key sent as Swiftly asks", async () => {
  stubFeeds(metroRoutes());
  const stub = globalThis.fetch;
  const keys: (string | null)[] = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    keys.push(new Headers(init?.headers).get("authorization"));
    return stub(url, init);
  }) as typeof fetch;
  const buses = await rideKcVehiclesSource.fetch(ctx());
  assert.deepEqual(keys, ["k"]);
  assert.deepEqual(buses.map((b) => [b.vehicle_id, b.route_id]), [["1701", "101"], ["1702", "101"], ["1704", "102"]]);
  assert.doesNotMatch(JSON.stringify(buses), /KS 1/);
  assert.equal(stampsFor("RIDEKC_VEHICLES", buses[0], NOW).observed_at, Date.parse("2026-12-22T22:56:03Z"));

  const alerts = await rideKcAlertsSource.fetch(ctx());
  assert.deepEqual(alerts[0], {
    id: "a1",
    header: "18th Street Bridge Construction",
    description: "Use the stop at 20th St.",
    effect: "DETOUR",
    cause: "CONSTRUCTION",
    periods: [{ start: Date.parse("2026-12-01T06:00:00Z") / 1000, end: Date.parse("2027-02-01T06:00:00Z") / 1000 }],
    route_ids: ["101"],
  });
  assert.equal(alerts[2].periods[0].end, null);
});

test("RideKC: no alerts is an answer; a body that isn't the feed is an error", async () => {
  const at = "https://api.goswift.ly/";
  stubFeeds([[at, { header: { timestamp: "1797980250" } }]]);
  assert.deepEqual(await rideKcAlertsSource.fetch(ctx()), []);
  stubFeeds([[at, { success: false, errorMessage: "x" }]]);
  await assert.rejects(rideKcAlertsSource.fetch(ctx()), /not understood/);
  assert.equal(rideKcAlertsSource.isEnabled(ctx({ env: {} })), false);
});

test("road events keep the metro's own, on both sides of the line", async () => {
  stubFeeds(metroRoutes());
  const mo = await modotRoadsSource.fetch(ctx());
  assert.deepEqual(mo.map((e) => e.id), ["533982", "533983", "600001", "600004"]);
  assert.deepEqual(mo[0].ends, [[-94.55, 39.05], [-94.552, 39.07]]);
  const ks = await kdotRoadsSource.fetch(ctx());
  assert.deepEqual(ks.map((e) => e.id), ["CARS5-8590", "CARS5-1"]);
});

test("a road keeps its shape for the map in as few points as show it", () => {
  const bend = [[-94.6, 39.1], [-94.59, 39.10001], [-94.58, 39.1], [-94.58, 39.11], [-94.58001, 39.12]];
  const [e] = decodeRoadEvents("MoDOT road events", { features: [{ ...MODOT.features[0], geometry: { type: "LineString", coordinates: bend } }] }, NOW);
  assert.deepEqual(e.ends, [bend[0], bend[4]]);
  assert.deepEqual(e.path, [[-94.6, 39.1], [-94.58, 39.1], [-94.58001, 39.12]]);
});

test("a statewide road file with nothing in it is an error, a quiet metro is not", async () => {
  stubFeeds([["https://ks.carsprogram.org/", { ...KDOT, features: [] }]]);
  await assert.rejects(kdotRoadsSource.fetch(ctx()), /no events for the whole state/);
  stubFeeds([["https://traveler.modot.org/", { ...MODOT, features: [MODOT.features[3]] }]]);
  assert.deepEqual(await modotRoadsSource.fetch(ctx()), []);
});

test("an answer in the wrong shape fails the run", async () => {
  stubFeeds([["https://", { error: "moved" }]]);
  for (const s of registry.filter((x) => x.context)) {
    clearGridCellCache();
    await assert.rejects(s.fetch(ctx()), /not understood/, s.name);
  }
});

test("CDC asks for every metro county and keeps each one's newest week", async () => {
  const seen = stubFeeds(metroRoutes());
  const rows = await cdcEdSource.fetch(ctx());
  const where = new URL(seen[0]).searchParams.get("$where") ?? "";
  for (const c of METRO_COUNTIES) assert.ok(where.includes(c.fips), c.name);
  assert.deepEqual(rows.map((r) => `${r.county} ${r.week_end.slice(0, 10)}`), ["Johnson 2026-12-12", "Clay 2026-12-12", "Jackson 2026-12-12"]);
  assert.equal(rows[0].percent_visits_influenza, ER[0].percent_visits_influenza);
});

test("NWS alerts cover every metro county for the area, and one spot for a person", async () => {
  const props = (event: string, UGC: string[]) => ({ id: event, geometry: null, properties: { event, description: "* WHAT...Snow expected.\n\n* WHERE...Portions of Kansas.", geocode: { UGC, SAME: [] } } });
  const seen = stubFeeds([
    ["https://api.weather.gov/alerts/", { features: [
      props("Winter Weather Advisory", ["KSZ103", "MOZ005", "MOZ028"]),
      props("Wind Advisory", METRO_COUNTIES.map((c) => c.zone)),
      props("Flood Warning", ["KSC209"]),
    ] }],
  ]);
  const rows = await nwsAlertsSource.fetch(ctx({ scope: "area" }));
  assert.match(seen[0], /zone=MOZ037,MOC095,.*MOZ030,MOC177,.*KSZ057,KSC121$/);
  assert.deepEqual(rows.map((a) => a.event), ["Flood Warning", "Wind Advisory", "Winter Weather Advisory"]);
  assert.equal(alertWhat(rows[0]), "Flood Warning is in effect. For Wyandotte County, KS. Snow expected.");
  assert.equal(alertWhat(rows[1]), "Wind Advisory is in effect. Snow expected.");
  assert.equal(nwsCountyCode(METRO_COUNTIES.find((c) => c.name === "Wyandotte")!), "KSC209");
  assert.match(alertWhat(rows[2]), /For Platte County, MO, and Leavenworth County, KS\./);
  assert.match(
    alertWhat({ event: "Winter Weather Advisory", geocode: { UGC: ["MOZ029", "MOZ030", "MOZ037", "KSZ057"] } }),
    /For Jackson, Clay and Ray counties, MO, and Miami County, KS\./,
  );

  await nwsAlertsSource.fetch(ctx({ scope: "point" }));
  assert.match(seen[1], /point=39\.0997,-94\.5786$/);
  await nwsAlertsSource.fetch(ctx({ scope: "area", lat: 40.7, lon: -74 }));
  assert.match(seen[2], /point=40\.7,-74$/);
});
