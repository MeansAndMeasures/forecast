/** The plain-language cards: both states, missing feeds named, forecast marked. */
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import { AroundCard, FeedReading, buildAround } from "../src/around";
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
  assert.equal(c.items.length, 7);
  assert.deepEqual(c.items.at(-1), {
    name: "Leavenworth County, KS",
    text: "26 to 59°F, feeling as cold as 12°F, gusts to 45 mph, 80% chance of rain or snow, about 1.5 in of snow",
  });
});

test("a unit nobody has taught it is left out, not guessed", () => {
  const rows = structuredClone(feeds.NWS_FORECAST.data) as any[];
  for (const r of rows) r.layers.windGust.uom = "wmoUnit:furlong";
  assert.doesNotMatch(card("weather", { NWS_FORECAST: { data: rows, checked_at: NOW } }).summary, /gusts/);
});

test("creeks: silent and unrated gauges are never counted as not flooding", () => {
  const c = card("creeks");
  assert.equal(c.summary, "No flooding at the 2 gauges that have a flood stage and a current reading. 2 gauges aren't reporting.");
  assert.equal(c.items.length, 3);
  assert.match(c.items.find((i) => /Tomahawk/.test(i.name))!.text, /no flood stage set/);
  assert.match(c.items.find((i) => /Missouri River/.test(i.name))!.text, /forecast to reach minor flooding by Wed/);

  const rows = structuredClone(feeds.NWPS.data) as any[];
  rows[0].status.observed.floodCategory = "moderate";
  const wet = card("creeks", { NWPS: { data: rows, checked_at: NOW } });
  assert.match(wet.summary, /^1 creek or river gauge is at flood stage\./);
  assert.match(wet.items[0].text, /moderate flooding/);
});

test("buses: only alerts in effect count, upcoming ones say when they start", () => {
  const c = card("buses");
  assert.equal(c.summary, "RideKC has 1 service alert in effect. 2 buses on 1 route are reporting a position.");
  assert.deepEqual(c.items, [
    { name: "18th Street Bridge Construction", text: "Detour, until Feb 1" },
    { name: "I-70 closure reroute", text: "Detour, starts Dec 28" },
  ]);
});

test("roads: both directions are one closure, and each state is counted", () => {
  const c = card("roads");
  assert.equal(c.summary, "3 road closures and detours reported now: 1 in Missouri and 2 in Kansas. 1 other work zone.");
  assert.deepEqual(c.items[0], { name: "BENTON BLVD, MO", text: "Northbound and southbound closed, listed through Jun 6. Bridge replacement." });
  assert.deepEqual(c.items[1], { name: "US 69, KS", text: "Closed, listed through Oct 1. US 69: Road closed." });
  assert.equal(c.items[2].name, "Road not named, KS");
});

test("roads: a state whose feed is down is named, not counted as zero", () => {
  assert.equal(
    card("roads", { KDOT_ROADS: gone }).summary,
    "1 road closure or detour reported now: 1 in Missouri. 1 other work zone. Kansas road reports aren't available right now.",
  );
  assert.equal(card("roads", { KDOT_ROADS: gone, MODOT_ROADS: gone }).summary, "Missouri and Kansas road reports aren't available right now.");
  assert.match(card("roads", { KDOT_ROADS: { data: [], checked_at: NOW } }).summary, /0 in Kansas/);
});

test("ER visits: one line per hospital area, and old weeks are not current", () => {
  const c = card("er_visits");
  assert.equal(c.summary, "Share of ER visits in the week ending December 12: flu 1.1 to 1.7%, COVID 1% and RSV 0.1%.");
  assert.deepEqual(c.items, [
    { name: "Johnson County, KS", text: "Flu 1.7% and steady, COVID 1% and rising, RSV 0.1% and falling" },
    { name: "Clay and Jackson counties, MO", text: "Flu 1.1% and steady, COVID 1% and rising, RSV 0.1% and falling" },
  ]);
  assert.match(card("er_visits", {}, NOW + 14 * 86_400_000).summary, /aren't available/);
});

test("with no feeds at all every card says so", () => {
  for (const c of buildAround({}, NOW)) {
    assert.match(c.summary, /available right now/, c.topic);
    assert.deepEqual(c.items, [], c.topic);
  }
});
