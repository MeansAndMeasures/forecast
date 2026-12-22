/** The public field: what the pages read, from one real evening's records. */
import { test } from "node:test";
import assert from "node:assert/strict";

import { AssembleInput, assemblePublicField } from "../src/public/assemble";
import { PublicFieldSchema, danglingEvidence } from "../src/public/contract";
import { aqiCategory, skyWords } from "../src/public/content";
import { forecastPeriods, windowWords } from "../src/public/time";
import { registry } from "../src/sources/registry";
import { SourceRunRecord } from "../src/source_health";
import { ADVISORY, AIRNOW, AT, METAR } from "./helpers/public_records";
import { GRID } from "./helpers/metro_feeds";

const HOUR = 3_600_000;
const run = (source: string, over: Partial<SourceRunRecord> = {}): [string, SourceRunRecord] => [
  source,
  { source, ran_at: AT, status: "ok", record_count: 1, error: null, last_ok_at: AT, last_error_at: null, last_success_at: AT, last_observed_at: AT, ...over },
];
const { updateTime, ...grid } = GRID.properties;
const JACKSON = { county: "Jackson", state: "MO", fips: "29095", gridId: "EAX", gridX: 44, gridY: 51, updateTime, layers: grid };

function input(over: Partial<AssembleInput> = {}): AssembleInput {
  return {
    now: AT,
    place: { lat: 39.0997, lon: -94.5786, radius_miles: 30, source: "default" },
    sources: registry.map((s) => s.name),
    batches: {
      METAR: { fetched_at: AT, data: METAR },
      AIRNOW: { fetched_at: AT, data: AIRNOW },
      NWS_ALERTS: { fetched_at: AT, data: [ADVISORY] },
    },
    feeds: { NWS_FORECAST: { data: [JACKSON], checked_at: AT } },
    runs: new Map([run("METAR"), run("AIRNOW"), run("NWS_ALERTS"), run("NWS_FORECAST"), run("FIRMS", { status: "empty", last_ok_at: null })]),
    ...over,
  };
}

test("one evening's records make a valid field with evidence behind every reading", () => {
  const f = assemblePublicField(input());
  PublicFieldSchema.parse(f);
  assert.deepEqual(danglingEvidence(f), []);
  assert.equal(
    f.summary,
    "Winter Weather Advisory, 3 AM to 3 PM Wednesday. 54°F Downtown, overcast, wind NW 15 mph.",
  );
  assert.equal(f.place.label, "Kansas City");
  assert.equal(f.fires, 0);
});

test("Downtown reads what the Weather Service published for it at that hour", () => {
  const s = assemblePublicField(input()).stations[0];
  assert.deepEqual(
    [s.name, s.sky, s.temperature_f, s.wind, s.humidity_pct, s.dewpoint_f, s.visibility_mi, s.barometer_in],
    ["Downtown", "Overcast", 54, "NW 15 mph", 64, 42, 10, 29.5],
  );
});

test("wind chill shows at 50°F and under", () => {
  const f = assemblePublicField(input());
  assert.deepEqual(f.stations.find((s) => s.id === "KMCI")!.feels_like, { label: "Wind chill", f: 44 });
  assert.equal(f.stations[0].feels_like, null);
});

test("an alert keeps the issuer's words, and its counties by name", () => {
  const [a] = assemblePublicField(input()).alerts;
  assert.equal(a.headline, "Winter Weather Advisory, 3 AM to 3 PM Wednesday");
  assert.equal(a.phase, "ahead");
  assert.equal(a.what, "Snow expected. Total snow accumulations up to one inch. Winds gusting as high as 45 mph.");
  assert.match(a.impacts!, /^Plan on slippery road conditions\./);
  assert.match(a.instructions!, /^Slow down and use caution while traveling\.\n\n/);
  assert.equal(a.area, "Jackson and Clay counties, MO");
});

test("the advisory marks the periods it touches", () => {
  const p = assemblePublicField(input()).forecast!.periods;
  assert.deepEqual(p.map((x) => x.name), ["This afternoon", "Tonight", "Wednesday"]);
  assert.deepEqual(p.map((x) => Boolean(x.alert)), [false, true, true]);
  assert.deepEqual(p[1].lines, ["80% chance of rain or snow", "snow 1.0 in", "gusts to 45 mph"]);
  assert.equal(p[1].temperature_f, 26);
});

test("an open alert reads until its end, and one nobody re-confirmed is dropped", () => {
  const open = assemblePublicField(input({ now: Date.parse("2026-12-23T10:00:00-06:00"), batches: { NWS_ALERTS: { fetched_at: Date.parse("2026-12-23T09:58:00-06:00"), data: [{ ...ADVISORY, expires: ADVISORY.ends }] } } }));
  assert.equal(open.alerts[0].headline, "Winter Weather Advisory until 3 PM today");
  assert.equal(assemblePublicField(input({ now: AT + HOUR })).alerts.length, 0);
});

test("a source that stops answering leaves no reading and says when it last did", () => {
  const f = assemblePublicField(input({ now: AT + 5 * HOUR }));
  assert.deepEqual([f.stations, f.air, f.alerts], [[], [], []]);
  assert.equal(f.alerts_checked_at, null);
  assert.equal(f.fires, null);
  const metar = f.coverage.find((c) => c.source === "METAR")!;
  assert.deepEqual([metar.state, metar.latest_at], ["not_reporting", AT]);
});

test("an empty answer replaces the batch before it", () => {
  const runs = new Map([...input().runs, run("NWS_ALERTS", { status: "empty" })]);
  const f = assemblePublicField(input({ runs }));
  assert.equal(f.alerts.length, 0);
  assert.equal(f.alerts_checked_at, AT);
});

test("a visitor's spot takes its nearest station and county; outside the metro there is no county forecast", () => {
  const near = assemblePublicField(input({ place: { lat: 38.95, lon: -94.38, radius_miles: 30, source: "browser" } }));
  assert.equal(near.stations[0].name, "Lee's Summit");
  assert.match(near.place.label, / County, (MO|KS)$/);
  const far = assemblePublicField(input({ place: { lat: 41.88, lon: -87.63, radius_miles: 30, source: "browser" } }));
  assert.equal(far.forecast, null);
  assert.deepEqual(far.around, []);
  assert.equal(far.place.label, "41.88, -87.63");
});

test("every registered source has a name a person would use", () => {
  for (const c of assemblePublicField(input()).coverage) {
    assert.notEqual(c.name, c.source);
    assert.ok(c.what);
  }
});

test("AQI categories break where the EPA breaks them", () => {
  assert.deepEqual([50, 51, 100, 101, 151, 201, 301, 600].map(aqiCategory), [
    "Good", "Moderate", "Moderate", "Unhealthy for Sensitive Groups", "Unhealthy", "Very Unhealthy", "Hazardous", "Hazardous",
  ]);
});

test("what's falling outranks the clouds above it", () => {
  assert.equal(skyWords("-SN BR", "OVC"), "Snow");
  assert.equal(skyWords(null, "FEW"), "A few clouds");
  assert.equal(skyWords(null, null), null);
});

test("periods follow the Weather Service's clock, clock changes included", () => {
  const names = (iso: string) => forecastPeriods(Date.parse(iso), 3).map((p) => p.name);
  assert.deepEqual(names("2026-12-22T09:00:00-06:00"), ["Today", "Tonight", "Wednesday"]);
  assert.deepEqual(names("2026-12-22T17:45:00-06:00"), ["Tonight", "Wednesday", "Wednesday night"]);
  assert.deepEqual(names("2026-12-23T02:00:00-06:00"), ["Overnight", "Today", "Tonight"]);
  const spring = forecastPeriods(Date.parse("2027-03-13T20:00:00-06:00"), 2);
  assert.equal(spring[0].end - spring[0].start, 11 * HOUR);
});

test("windows in words", () => {
  const now = Date.parse("2026-12-22T17:00:00-06:00");
  const t = (iso: string) => Date.parse(iso);
  assert.equal(windowWords(null, null, now), null);
  assert.equal(windowWords(t("2026-12-22T21:00:00-06:00"), t("2026-12-23T12:00:00-06:00"), now), "9 PM today to noon Wednesday");
  assert.equal(windowWords(t("2027-01-05T00:00:00-06:00"), null, now), "from midnight January 5");
});
