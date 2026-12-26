/** The plain-language cards: both states, missing feeds named. */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { AroundCard, FeedReading, buildAround } from "../src/around";
import { roadName, workWords } from "../src/road_words";
import { registry } from "../src/sources/registry";
import { clearGridCellCache } from "../src/sources/nws_forecast";
import { NOW, metroRoutes, stubFeeds } from "./helpers/metro_feeds";

const realFetch = globalThis.fetch;
const feeds: Record<string, FeedReading> = {};
beforeEach(async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  clearGridCellCache();
  stubFeeds(metroRoutes());
  for (const s of registry.filter((x) => x.context)) {
    feeds[s.name] = { data: await s.fetch({ lat: 39.0997, lon: -94.5786, radiusMiles: 30, env: {} }), checked_at: NOW };
  }
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

const card = (topic: AroundCard["topic"], over: Record<string, FeedReading> = {}, now = NOW) =>
  buildAround({ ...feeds, ...over }, now).find((c) => c.topic === topic)!;
const gone: FeedReading = { data: null, checked_at: null };

test("only the weather card is a forecast", () => {
  assert.deepEqual(
    buildAround(feeds, NOW).map((c) => [c.topic, c.basis]),
    [["weather", "forecast"], ["roads", "reported"], ["buses", "reported"], ["creeks", "reported"], ["er_visits", "reported"]],
  );
});

test("weather covers the next 24 hours in U.S. units", () => {
  const c = card("weather");
  // The 65°F afternoon is over, and half of the second snow period falls after the window.
  assert.equal(c.summary, "Next 24 hours: 26 to 59°F across the metro, gusts to 45 mph, up to 1.5 in of snow.");
  assert.equal(c.items.length, 11);
  assert.deepEqual(c.items.at(-1), {
    name: "Miami County, KS",
    text: "26 to 59°F, feeling as cold as 12°F, gusts to 45 mph, 80% chance of rain or snow, 1.5 in of snow",
  });
});

test("a unit nobody has taught it is left out, not guessed", () => {
  const rows = structuredClone(feeds.NWS_FORECAST.data) as any[];
  for (const r of rows) r.layers.windGust.uom = "wmoUnit:furlong";
  assert.doesNotMatch(card("weather", { NWS_FORECAST: { data: rows, checked_at: NOW } }).summary, /gusts/);
});

test("creeks: silent and unrated gauges are never counted as not flooding", () => {
  const c = card("creeks");
  assert.equal(c.summary, "Below flood stage at 2 gauges. No reading from 2 gauges.");
  assert.equal(c.items.length, 3);
  assert.equal(c.items.find((i) => /Tomahawk/.test(i.name))!.text, "2.1 ft, Tue 4:45 PM");
  assert.match(c.items.find((i) => /Missouri River/.test(i.name))!.text, /forecast minor flooding Wed/);

  const rows = structuredClone(feeds.NWPS.data) as any[];
  rows[0].status.observed.floodCategory = "moderate";
  const wet = card("creeks", { NWPS: { data: rows, checked_at: NOW } });
  assert.match(wet.summary, /^Flooding at 1 gauge\. Below flood stage at 1 gauge\./);
  assert.match(wet.items[0].text, /moderate flooding/);
});

test("creeks: a gauge goes by its own name", () => {
  const rows = structuredClone(feeds.NWPS.data) as any[];
  rows[0].name = "Reservoirs  Longview Reservoir";
  rows[1].name = "Little Blue River (MO) near Lake City";
  assert.deepEqual(card("creeks", { NWPS: { data: rows.slice(0, 2), checked_at: NOW } }).items.map((i) => i.name).sort(), ["Little Blue River near Lake City", "Longview Reservoir"]);
});

test("buses: only alerts in effect count, upcoming ones say when they start", () => {
  const c = card("buses");
  assert.equal(c.summary, "1 service alert in effect. 2 buses out on 1 route.");
  assert.deepEqual(c.items, [
    { name: "18th Street Bridge Construction", text: "Detour, until Feb 1" },
    { name: "I-70 closure reroute", text: "Detour, starts Dec 28" },
  ]);
});

const said = ({ name, text }: { name: string; text: string }) => ({ name, text });

test("roads: both directions are one closure, and each state is counted", () => {
  const c = card("roads");
  assert.equal(c.summary, "Closed or detoured: 1 road in Missouri and 1 in Kansas. 2 other work zones.");
  assert.deepEqual(said(c.items[0]), { name: "Benton Blvd, MO", text: "Northbound and southbound closed, through Jun 6, 2027. Bridge replacement." });
  assert.deepEqual(said(c.items[1]), { name: "US 69, KS", text: "Closed, through Oct 1, 2027." });
  assert.equal(c.items[0].lines!.length, 2, "one line on the map for each direction");
  assert.equal(c.items.length, 2, "a detour on a road the feed never names has no row");
});

test("roads: names and work read like signs, from the forms both states send", () => {
  const names: Array<[string[], string | null]> = [
    [["67", "LINDBERGH BLVD", "US 67", "CST LINDBERGH BLVD"], "US 67 (Lindbergh Blvd)"],
    [["49", "71", "US 71", "IS 49"], "I-49"],
    [["94", "LEWIS AND CLARK TRAIL", "MO 94", "BK LEWIS AND CLARK TRAIL"], "MO 94"],
    [["W", "RT W"], "Route W"],
    [["10TH ST", "CST 10TH ST"], "10th St"],
    [["S CHURCH ST"], "S Church St"],
    [["IS70E TO RTHH", "RP IS70E TO RTHH"], "Ramp from I-70 east to Route HH"],
    [["IS70E TO MYRTLE AVE", "RP IS70E TO MYRTLE AVE"], "Ramp from I-70 east to Myrtle Ave"],
    [["KS 7"], "K-7"],
    [["I-135"], "I-135"],
    [[""], null],
    [["RP 12A TO B7"], null],
  ];
  for (const [raw, said] of names) assert.equal(roadName(raw), said, raw.join());
  assert.equal(workWords("SIDEWALK/ADA IMPROVEMENTS", []), "Sidewalk/ADA improvements.");
  assert.equal(workWords("Closed To Thru Traffic, Major Road Construction", []), "Closed to thru traffic, major road construction.");
  assert.equal(workWords("US 69: Road closed.", ["US 69"]), "");
  assert.equal(workWords("Closed, Bridge Construction", ["US 69"]), "Bridge construction.");
  assert.equal(workWords("Bridge work at Quivira Rd", []), "Bridge work at Quivira Rd.");
});

test("roads: a Kansas detour takes its road from the event it belongs to, and a stand-in end date stays out", () => {
  const event = (id: string, event_type: string, name: string, direction: string) => ({
    id, event_type, road_names: [name], direction, description: "Closed To Thru Traffic, Major Road Construction",
    start_date: "2026-08-19T00:00:00Z", end_date: "2030-08-19T10:45:30.520694Z", ends: [[-94.85, 38.95]],
  });
  const data = [event("CARS5-9124-D1", "detour", "", "northbound"), event("CARS5-9124-1", "work-zone", "KS 7", "northbound"), event("CARS5-9124-2", "work-zone", "KS 7", "southbound")];
  assert.deepEqual(card("roads", { KDOT_ROADS: { data, checked_at: NOW } }).items.slice(1).map(said), [
    { name: "K-7, KS", text: "Northbound and southbound closed. Closed to thru traffic, major road construction." },
  ]);
});

test("roads: a state whose feed is down is named, not counted as zero", () => {
  assert.equal(
    card("roads", { KDOT_ROADS: { data: null, checked_at: NOW - 3 * 3_600_000 } }).summary,
    "Closed or detoured: 1 road in Missouri. 2 other work zones. No Kansas reading since Tue 2:00 PM.",
  );
  assert.equal(card("roads", { KDOT_ROADS: gone, MODOT_ROADS: gone }).summary, "No Missouri reading yet. No Kansas reading yet.");
  assert.match(card("roads", { KDOT_ROADS: { data: [], checked_at: NOW } }).summary, /0 in Kansas/);
});

test("ER visits: one line per hospital area, and old weeks are not current", () => {
  const c = card("er_visits");
  assert.equal(c.summary, "Flu 1.1 to 1.7%, COVID 1% and RSV 0.1% of ER visits, week ending December 12.");
  assert.deepEqual(c.items, [
    { name: "Johnson County, KS", text: "Flu 1.7% and steady, COVID 1% and rising, RSV 0.1% and falling" },
    { name: "Clay and Jackson counties, MO", text: "Flu 1.1% and steady, COVID 1% and rising, RSV 0.1% and falling" },
  ]);
  assert.match(card("er_visits", {}, NOW + 14 * 86_400_000).summary, /^No reading since the week ending December 12\.$/);
});

test("with no feeds at all every card says so", () => {
  for (const c of buildAround({}, NOW)) {
    assert.match(c.summary, /^No .*reading yet\./, c.topic);
    assert.deepEqual(c.items, [], c.topic);
  }
});

test("the plain line says the news, names places and never counts feeds", () => {
  const all = buildAround(feeds, NOW);
  const plain = Object.fromEntries(all.map((c) => [c.topic, c.plain]));
  assert.equal(plain.roads, "Benton Blvd and US 69.");
  assert.equal(plain.er_visits, "Flu is steady, COVID is rising, RSV is falling, week ending December 12.");
  assert.match(plain.creeks!, /^Flooding forecast on Missouri River at [^,]+\.$/);
  for (const c of all) assert.doesNotMatch(c.plain!, /gauge|reading|feed/i, c.topic);
  for (const c of buildAround({}, NOW)) assert.equal(c.plain, null, c.topic);
  assert.equal(card("roads", { KDOT_ROADS: gone, MODOT_ROADS: { data: [], checked_at: NOW } }).plain, "No closures in Missouri.");
  const rows = structuredClone(feeds.NWPS.data) as any[];
  rows[0].status.observed.floodCategory = "moderate";
  const wet = card("creeks", { NWPS: { data: rows, checked_at: NOW } });
  assert.match(wet.plain!, /^Flooding on /);
  assert.ok(wet.items[0].flag);
});
