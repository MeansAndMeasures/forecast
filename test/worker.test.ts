/**
 * Regression net for the Worker's public HTTP contract and its tick.
 *
 * These pin the routes, status codes and response shapes production serves
 * today (prime at PR #15), so later releases can change the page without
 * quietly changing the API underneath it. They run the real Worker module
 * against an in-memory D1 stand-in built from migrations/.
 */
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";

import worker, { Env, runTick } from "../src/worker/index";
import { appendLatent, appendPlaceSignal, appendSnapshot, recordSourceRun } from "../src/worker/store";
import { publicSourceNames, sourceNames } from "../src/sources/registry";
import { fakeD1 } from "./helpers/d1";
import { NOW, metroRoutes, stubFeeds } from "./helpers/metro_feeds";
import { ADVISORY, AIRNOW, AT, METAR } from "./helpers/public_records";
import { PAGES, siteMap } from "../src/pages/shell";
import { PublicFieldSchema } from "../src/public/contract";
import { clearGridCellCache } from "../src/sources/nws_forecast";

const BASE = "https://forecast.test";

function envWith(db = fakeD1(), extra: Partial<Env> = {}): Env {
  return { DB: db, SWIFTLY_API_KEY: "k", ...extra } as Env;
}

async function get(env: Env, path: string, headers: Record<string, string> = { Accept: "application/json" }) {
  const res = await worker.fetch(new Request(BASE + path, { headers }), env);
  const type = res.headers.get("content-type") ?? "";
  const body = type.includes("application/json") ? await res.json() : await res.text();
  return { res, body: body as any };
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

test("every JSON response is no-cache", async () => {
  const env = envWith();
  for (const path of ["/healthz", "/", "/collations/latest", "/no-such-route"]) {
    const { res } = await get(env, path);
    assert.equal(res.headers.get("cache-control"), "no-cache", path);
  }
});

test("GET /healthz", async () => {
  const { res, body } = await get(envWith(), "/healthz");
  assert.equal(res.status, 200);
  assert.deepEqual(body, { ok: true });
});

test("GET / lists the endpoint index for JSON clients and HTML otherwise", async () => {
  const env = envWith();
  const { res, body } = await get(env, "/");
  assert.equal(res.status, 200);
  assert.deepEqual(body.endpoints, [
    "/healthz",
    "/sources",
    "/sources/status",
    "/field/current",
    "/public/current",
    ...publicSourceNames().map((s) => `/snapshots/${s}`),
    "/collations/latest",
    "/latents/latest",
    "/latents?name=",
    "/crowdcast",
    "/crowdcast.json",
    "/crowdcast/history?place=",
    "/nearby.json?lat=&lon=",
  ]);

  const page = await get(env, "/", { Accept: "text/html" });
  assert.match(page.res.headers.get("content-type") ?? "", /text\/html/);
  assert.match(page.body, /<html/i);
});

test("non-GET methods are 405 except POST /ingest/notam", async () => {
  const env = envWith();
  const res = await worker.fetch(new Request(BASE + "/healthz", { method: "POST" }), env);
  assert.equal(res.status, 405);
  assert.deepEqual(await res.json(), { error: "method_not_allowed" });
});

test("unknown paths are 404 not_found", async () => {
  const { res, body } = await get(envWith(), "/nope");
  assert.equal(res.status, 404);
  assert.deepEqual(body, { error: "not_found" });
});

test("GET /sources/status lists every registered source, never_run until a tick records it", async () => {
  const db = fakeD1();
  await recordSourceRun(db, { source: "METAR", ran_at: 1000, status: "ok", record_count: 6 });
  const { res, body } = await get(envWith(db), "/sources/status");
  assert.equal(res.status, 200);
  assert.deepEqual(
    body.sources.map((s: any) => s.source),
    sourceNames(),
  );
  const metar = body.sources.find((s: any) => s.source === "METAR");
  assert.equal(metar.status, "ok");
  assert.equal(metar.record_count, 6);
  assert.equal(metar.last_ok_at, 1000);
  const firms = body.sources.find((s: any) => s.source === "FIRMS");
  assert.equal(firms.status, "never_run");
  assert.equal(firms.health.availability, "never_run");
  assert.equal(firms.health.coverage, "not_monitored");
  assert.equal(typeof body.generated_at, "number");
});

const RUN_WITH_TIMES = `SELECT r.*, t.last_success_at, t.last_observed_at
  FROM source_runs r LEFT JOIN source_run_times t ON t.source = r.source WHERE r.source = ?`;

test("recordSourceRun keeps the last successful query apart from the last nonempty one (0006)", async () => {
  const db = fakeD1();
  await recordSourceRun(db, { source: "FIRMS", ran_at: 1000, status: "ok", record_count: 2, observed_at: 900 });
  await recordSourceRun(db, { source: "FIRMS", ran_at: 2000, status: "empty", record_count: 0 });
  await recordSourceRun(db, { source: "FIRMS", ran_at: 3000, status: "error", record_count: 0, error: "boom" });
  const row = db.sqlite.prepare(RUN_WITH_TIMES).get("FIRMS") as any;
  assert.equal(row.status, "error");
  assert.equal(row.last_ok_at, 1000);
  assert.equal(row.last_success_at, 2000);
  assert.equal(row.last_error_at, 3000);
  assert.equal(row.last_observed_at, 900);
});

test("recordSourceRun never moves the last observation time backwards", async () => {
  const db = fakeD1();
  await recordSourceRun(db, { source: "METAR", ran_at: 1000, status: "ok", record_count: 1, observed_at: 800 });
  await recordSourceRun(db, { source: "METAR", ran_at: 2000, status: "ok", record_count: 1, observed_at: 700 });
  await recordSourceRun(db, { source: "METAR", ran_at: 3000, status: "ok", record_count: 1, observed_at: null });
  const row = db.sqlite.prepare(RUN_WITH_TIMES).get("METAR") as any;
  assert.equal(row.last_observed_at, 800);
});

test("before migration 0006 the Worker still records runs and serves status", async () => {
  const db = fakeD1({ upTo: "0005_source_runs.sql" });
  await recordSourceRun(db, { source: "METAR", ran_at: 1000, status: "ok", record_count: 6, observed_at: 900 });
  const { res, body } = await get(envWith(db), "/sources/status");
  assert.equal(res.status, 200);
  const metar = body.sources.find((s: any) => s.source === "METAR");
  assert.equal(metar.last_ok_at, 1000);
  assert.equal(metar.last_success_at, null);
  assert.equal(metar.last_observed_at, null);
  assert.equal(metar.health.last_success_at, 1000);
});

test("GET /sources/status is 503 before migration 0005", async () => {
  const { res, body } = await get(envWith(fakeD1({ upTo: "0004_rollup.sql" })), "/sources/status");
  assert.equal(res.status, 503);
  assert.equal(body.error, "source_runs_unavailable");
});

test("GET /snapshots/{SOURCE}: unknown source, no snapshot, then the newest snapshot", async () => {
  const db = fakeD1();
  const env = envWith(db);

  assert.equal((await get(env, "/snapshots/NOPE")).body.error, "unknown_source");
  const empty = await get(env, "/snapshots/METAR");
  assert.equal(empty.res.status, 404);
  assert.equal(empty.body.error, "no_snapshot");

  await appendSnapshot(db, { source: "METAR", fetched_at: 1000, observed_at_min: 1, observed_at_max: 2, data: [{ a: 1 }] });
  await appendSnapshot(db, { source: "METAR", fetched_at: 2000, observed_at_min: 3, observed_at_max: 4, data: [{ a: 2 }] });
  const { res, body } = await get(env, "/snapshots/METAR");
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(body).sort(), ["data", "fetched_at", "id", "observed_at_max", "observed_at_min", "source"]);
  assert.equal(body.fetched_at, 2000);
  assert.deepEqual(body.data, [{ a: 2 }]);
});

test("NWS_ALERTS and EVENTS are reachable as snapshot routes", async () => {
  const env = envWith();
  for (const s of ["NWS_ALERTS", "EVENTS", "NOTAM"]) {
    assert.equal((await get(env, `/snapshots/${s}`)).body.error, "no_snapshot", s);
  }
});

test("GET /collations/latest is 404 until a collation exists", async () => {
  const { res, body } = await get(envWith(), "/collations/latest");
  assert.equal(res.status, 404);
  assert.deepEqual(body, { error: "no_collation" });
});

test("GET /latents/latest and /latents?name=", async () => {
  const db = fakeD1();
  const env = envWith(db);
  assert.equal((await get(env, "/latents/latest")).res.status, 404);
  const noName = await get(env, "/latents");
  assert.equal(noName.res.status, 400);
  assert.deepEqual(noName.body, { error: "name_required" });

  await appendLatent(db, { ts: 1000, name: "aqi_max", value: 31, collation_id: 1, inputs: { AIRNOW: 3 }, confidence: 0.9 });
  await appendLatent(db, { ts: 2000, name: "aqi_max", value: 40, collation_id: 2, inputs: { AIRNOW: 3 }, confidence: 0.9 });
  const latest = await get(env, "/latents/latest");
  assert.equal(latest.res.status, 200);
  assert.ok(Array.isArray(latest.body));
  const byName = await get(env, "/latents?name=aqi_max&limit=1");
  assert.equal(byName.body.length, 1);
  assert.equal(byName.body[0].value, 40);
});

test("GET /field/current rejects a bad location before fetching anything", async () => {
  globalThis.fetch = (() => {
    throw new Error("no network in tests");
  }) as typeof fetch;
  for (const [q, err] of [
    ["?lat=39", "lat_lon_required"],
    ["?lat=91&lon=0", "invalid_lat"],
    ["?lat=0&lon=181", "invalid_lon"],
    ["?radius=0", "invalid_radius"],
  ]) {
    const { res, body } = await get(envWith(), "/field/current" + q);
    assert.equal(res.status, 400, q);
    assert.deepEqual(body, { error: err }, q);
  }
});

test("GET /crowdcast serves HTML and /crowdcast.json an empty board before any tick", async () => {
  const env = envWith();
  const page = await get(env, "/crowdcast", {});
  assert.match(page.res.headers.get("content-type") ?? "", /text\/html/);

  const { res, body } = await get(env, "/crowdcast.json");
  assert.equal(res.status, 200);
  assert.equal(body.location, "Kansas City area");
  assert.equal(body.heatAlert, false);
  assert.equal(body.calibrated, false);
  assert.deepEqual(body.parks, []);
});

test("GET /crowdcast.json enriches stored signals with registry fields", async () => {
  const db = fakeD1();
  await appendPlaceSignal(db, {
    ts: 5000,
    place_id: "swope-park",
    signal: "park_crowding",
    value: 72,
    rank: 1,
    demand: 1,
    pull: 0.8,
    friction: 0.1,
    drivers: {},
    narrative: "Busy",
    confidence: 0.5,
  });
  const { body } = await get(envWith(db), "/crowdcast.json");
  assert.equal(body.generated_at, 5000);
  assert.equal(body.parks.length, 1);
  const park = body.parks[0];
  // Registry fields come from the runtime (measured) registry, not the seed.
  assert.equal(park.name, "Swope Park");
  assert.equal(park.holc_grade, "D");
  assert.equal(typeof park.canopy_index, "number");
  assert.equal(typeof park.neighborhood_canopy_index, "number");
  assert.equal(park.water_feature, true);
  for (const k of ["id", "rank", "crowding", "tier", "pull", "friction", "narrative", "confidence"]) {
    assert.ok(k in park, k);
  }
  assert.equal(body.parks[0].crowding, 72);
});

test("GET /crowdcast/history needs a place", async () => {
  const env = envWith();
  const missing = await get(env, "/crowdcast/history");
  assert.equal(missing.res.status, 400);
  assert.deepEqual(missing.body, { error: "place_required" });
  const { body } = await get(env, "/crowdcast/history?place=loose-park");
  assert.deepEqual(body, { place_id: "loose-park", hours: [] });
});

test("GET /nearby.json validates coordinates and reports coverage", async () => {
  const env = envWith();
  // Current behavior, pinned on purpose: missing lat/lon read as 0,0 (Number(null)
  // is 0), so the answer is "not covered" rather than a 400. Fixing this is a
  // contract change and belongs with the public API work, not this net.
  const bare = await get(env, "/nearby.json");
  assert.equal(bare.res.status, 200);
  assert.equal(bare.body.covered, false);
  assert.deepEqual((await get(env, "/nearby.json?lat=abc&lon=0")).body, { error: "lat_lon_required" });
  assert.deepEqual((await get(env, "/nearby.json?lat=95&lon=0")).body, { error: "lat_lon_out_of_range" });

  const far = await get(env, "/nearby.json?lat=40.7&lon=-74.0");
  assert.equal(far.body.covered, false);
  assert.deepEqual(far.body.parks, []);

  const kc = await get(env, "/nearby.json?lat=39.0997&lon=-94.5786&limit=3");
  assert.equal(kc.body.covered, true);
  assert.equal(kc.body.parks.length, 3);
  assert.ok(kc.body.privacy);
  assert.deepEqual(Object.keys(kc.body.picks).sort(), ["closest", "coolest", "least_crowded"]);
  assert.equal(kc.body.picks.least_crowded, null, "no crowd signal before a tick");
});

test("POST /ingest/notam: disabled, unauthorized, then accepted", async () => {
  const db = fakeD1();
  const post = (env: Env, auth?: string, body: unknown = { records: [] }) =>
    worker.fetch(
      new Request(BASE + "/ingest/notam", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) },
        body: JSON.stringify(body),
      }),
      env,
    );
  assert.equal((await post(envWith(db))).status, 503);
  const env = envWith(db, { INGEST_TOKEN: "t" });
  assert.equal((await post(env, "Bearer wrong")).status, 401);
  const ok = await post(env, "Bearer t");
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { accepted: 0 });
});

const METAR_FIXTURE = [
  {
    icaoId: "KMKC",
    receiptTime: "2026-11-28T00:05:00Z",
    obsTime: 1795737600,
    reportTime: "2026-11-28T00:00:00Z",
    temp: 5,
    dewp: -2,
    wdir: 180,
    wspd: 8,
    visib: "10+",
    altim: 1018,
    metarType: "METAR",
    rawOb: "KMKC 280000Z 18008KT 10SM CLR 05/M02 A3006",
    lat: 39.12,
    lon: -94.59,
  },
];

test("runTick records each source's outcome, writes the crowd-cast and collates", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://aviationweather.gov/")) {
      return new Response(JSON.stringify(METAR_FIXTURE), { status: 200 });
    }
    if (url.startsWith("https://api.weather.gov/alerts/")) {
      return new Response(JSON.stringify({ type: "FeatureCollection", features: [] }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;

  const db = fakeD1();
  const env = envWith(db);
  await runTick(env);

  const { body } = await get(env, "/sources/status");
  const status = Object.fromEntries(body.sources.map((s: any) => [s.source, s.status]));
  assert.equal(status.METAR, "ok");
  const metarRun = body.sources.find((s: any) => s.source === "METAR");
  assert.equal(metarRun.last_observed_at, 1795737600 * 1000);
  assert.ok(metarRun.last_success_at > 0);
  assert.equal(body.sources.find((s: any) => s.source === "NWS_ALERTS").health.coverage, "none_found");
  assert.equal(status.NWS_ALERTS, "empty");
  for (const s of ["AIRNOW", "FIRMS", "HRRR_SMOKE", "NEXRAD", "NLDN", "EVENTS", "NOTAM"]) {
    assert.equal(status[s], "disabled", s);
  }

  // An empty batch is not persisted; a non-empty one is.
  assert.equal((await get(env, "/snapshots/NWS_ALERTS")).body.error, "no_snapshot");
  const metar = await get(env, "/snapshots/METAR");
  assert.equal(metar.body.observed_at_min, 1795737600);

  const cast = await get(env, "/crowdcast.json");
  assert.ok(cast.body.parks.length > 0);
  assert.equal(cast.body.temperatureF, 41);

  const c = await get(env, "/collations/latest");
  assert.equal(c.res.status, 200);
  assert.deepEqual(Object.keys(c.body.sources), ["METAR"]);
});

const CONTEXT = ["NWS_FORECAST", "NWPS", "RIDEKC_ALERTS", "RIDEKC_VEHICLES", "MODOT_ROADS", "KDOT_ROADS", "CDC_ED_VISITS"];
const MIN = 60_000;
const everyFeed = (): [string, unknown][] => [
  ["https://aviationweather.gov/", METAR_FIXTURE],
  ["https://api.weather.gov/alerts/", { type: "FeatureCollection", features: [] }],
  ...metroRoutes(),
];
const rowsOf = (db: ReturnType<typeof fakeD1>, source: string) =>
  (db.sqlite.prepare("SELECT COUNT(*) AS n FROM snapshots WHERE source = ?").get(source) as { n: number }).n;

test("context sources keep their own pace, and an unchanged answer isn't stored twice", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const db = fakeD1();
  const env = envWith(db);
  const seen = stubFeeds(everyFeed());
  await runTick(env);
  for (const s of CONTEXT) assert.equal(rowsOf(db, s), 1, s);

  // Five minutes on, only the every-tick sources are asked.
  seen.length = 0;
  mock.timers.setTime(NOW + 5 * MIN);
  await runTick(env);
  assert.deepEqual(seen.map((u) => new URL(u).host).sort(), ["api.weather.gov", "aviationweather.gov"]);

  // A firing a few seconds early still counts as the ten-minute mark.
  seen.length = 0;
  mock.timers.setTime(NOW + 10 * MIN - 5_000);
  await runTick(env);
  assert.equal(seen.filter((u) => u.startsWith("https://api.goswift.ly/")).length, 2);
  assert.equal(seen.some((u) => u.startsWith("https://traveler.modot.org/")), false);
  assert.equal(rowsOf(db, "RIDEKC_ALERTS"), 1, "same answer, one row");
  assert.equal(rowsOf(db, "METAR"), 3, "every-tick sources are stored as before");

  // Skipped and unchanged sources still read as monitored.
  const { body } = await get(env, "/sources/status");
  for (const s of CONTEXT) assert.equal(body.sources.find((x: any) => x.source === s).health.coverage, "observed", s);
  // And the collation behind the stored latents is what it was.
  const c = await get(env, "/collations/latest");
  assert.deepEqual(Object.keys(c.body.sources), ["METAR"]);
});

test("a context source that failed is asked again on the next tick", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith();
  stubFeeds([["https://ks.carsprogram.org/", new Error("down")], ...everyFeed()]);
  await runTick(env);
  mock.timers.setTime(NOW + 5 * MIN);
  const seen = stubFeeds(everyFeed());
  await runTick(env);
  assert.equal(seen.filter((u) => u.startsWith("https://ks.carsprogram.org/")).length, 1);
  assert.equal(seen.some((u) => u.startsWith("https://traveler.modot.org/")), false);
});

test("GET /field/current builds the metro cards from storage without asking the feeds again", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith();
  stubFeeds([["https://ks.carsprogram.org/", new Error("down")], ...everyFeed()]);
  await runTick(env);

  const seen = stubFeeds(everyFeed());
  const { body } = await get(env, "/field/current");
  assert.deepEqual(seen, []);
  assert.equal(body.around.length, 5);
  assert.equal(body.around[0].checked_at, NOW);
  assert.match(body.around.find((c: any) => c.topic === "roads").summary, /No Kansas reading yet/);
  const buses = body.around.find((c: any) => c.topic === "buses");
  assert.match(buses.summary, /^1 service alert in effect\./);
  assert.deepEqual([buses.items, buses.plain], [[], null], "Swiftly's records stay on the pages");
  assert.ok(body.around.find((c: any) => c.topic === "roads").items.length);
  assert.deepEqual(Object.keys(body.snapshots), ["METAR"]);
  assert.deepEqual(Object.keys(body.collation.sources), ["METAR"]);
  const status = Object.fromEntries(body.sources.map((s: any) => [s.name, s.status]));
  assert.equal(status.NWPS, "ok");
  assert.equal(status.KDOT_ROADS, "error");

  // A tick that skips the hourly feeds still shows them, at the time they answered.
  mock.timers.setTime(NOW + 5 * MIN);
  await runTick(env);
  const next = (await get(env, "/field/current")).body;
  assert.equal(next.generated_at, NOW + 5 * MIN);
  assert.equal(next.around.length, 5);
  assert.equal(next.sources.find((s: any) => s.name === "NWPS").fetched_at, NOW);
  assert.equal(next.sources.find((s: any) => s.name === "KDOT_ROADS").status, "ok");
  assert.equal(new Set(next.sources.map((s: any) => s.name)).size, next.sources.length);

  // Six hours of failed asks: hourly feeds have lapsed, so the page stops repeating them.
  mock.timers.setTime(NOW + 6 * 60 * MIN);
  stubFeeds([["https://traveler.modot.org/", new Error("down")], ["https://ks.carsprogram.org/", new Error("down")], ["https://data.cdc.gov/", new Error("down")], ...everyFeed()]);
  await runTick(env);
  const late = await get(env, "/field/current");
  assert.match(late.body.around.find((c: any) => c.topic === "roads").summary, /No Missouri reading since Tue 5:00 PM\. No Kansas reading since/);
  assert.match(late.body.around.find((c: any) => c.topic === "er_visits").summary, /week ending December 12/);
});

test("an answer of nothing replaces the last answer with records", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith();
  stubFeeds(everyFeed());
  await runTick(env);
  mock.timers.setTime(NOW + 10 * MIN);
  stubFeeds([["https://api.goswift.ly/real-time/kcata/gtfs-rt-alerts/", { header: { timestamp: 1 } }], ...everyFeed()]);
  await runTick(env);
  const { body } = await get(env, "/field/current");
  assert.match(body.around.find((c: any) => c.topic === "buses").summary, /^0 service alerts in effect\./);
});

const INDEX = `<title>x</title><meta name="description" content="x" /><link rel="canonical" href="https://forecast.example/" /><div id="app"><!--forecast:page--></div>
<!--forecast:first-->`;
const assets = (body = INDEX, status = 200) => ({ fetch: async () => new Response(body, { status }) }) as unknown as Fetcher;
const open = (env: Env, path: string) => get(env, path, { Accept: "text/html" });

test("each page arrives finished at its own address, and nothing upstream can close the script", async () => {
  mock.timers.enable({ apis: ["Date"], now: AT });
  const env = envWith(fakeD1(), { ASSETS: assets() });
  const evil = "</script><script>alert(1)</script> $& $1";
  await appendSnapshot(env.DB, { source: "NWS_ALERTS", fetched_at: AT, observed_at_min: 0, observed_at_max: 0, data: [{ ...ADVISORY, instruction: evil }] });
  await appendSnapshot(env.DB, { source: "METAR", fetched_at: AT, observed_at_min: 0, observed_at_max: 0, data: METAR });
  await appendSnapshot(env.DB, { source: "FIELD_CURRENT", fetched_at: AT, observed_at_min: 0, observed_at_max: 0, data: [{}] });
  for (const source of ["NWS_ALERTS", "METAR"]) await recordSourceRun(env.DB, { source, ran_at: AT, status: "ok", record_count: 1, observed_at: AT });

  const titles = new Set<string>();
  for (const { path, name } of PAGES) {
    const { res, body } = await open(env, path);
    assert.equal(res.status, 200, path);
    assert.match(body, new RegExp(`rel="canonical" href="https://forecast.example${path}"`));
    assert.match(body, new RegExp(`aria-current="page"[^>]*>${name}<|>${name}</a>`));
    titles.add(body.match(/<title>(.*)<\/title>/)[1]);
    const first = body.match(/<script id="first" type="application\/json">(.*)<\/script>/)[1];
    assert.equal(first.includes("<"), false);
    assert.equal(JSON.parse(first).field.alerts[0].instructions, evil);
    assert.match(body, /content="Winter Weather Advisory, 3 AM to 3 PM Wednesday\. 54°F Downtown/);
    assert.equal(body.includes("<script>alert"), false);
  }
  assert.equal(titles.size, PAGES.length);
  const today = (await open(env, "/")).body;
  assert.match(today, /<h1><span class="big">54°F<\/span> Overcast<\/h1>/);
  assert.match(today, /<a href="\/weather#alerts">Winter Weather Advisory, 3 AM to 3 PM Wednesday<\/a>/);
  // JSON clients still get JSON at "/", and the old park address leads to the new one.
  assert.ok((await get(env, "/")).body.endpoints);
  const moved = await open(env, "/crowdcast");
  assert.deepEqual([moved.res.status, moved.res.headers.get("location")], [301, `${BASE}/parks`]);
});

test("search engines get every page's address", async () => {
  const env = envWith(fakeD1(), { ASSETS: assets() });
  const robots = await open(env, "/robots.txt");
  assert.match(robots.body, /^Sitemap: https:\/\/forecast\.meansandmeasures\.com\/sitemap\.xml$/m);
  const { res, body } = await open(env, "/sitemap.xml");
  assert.match(res.headers.get("content-type")!, /^application\/xml/);
  const listed = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m: RegExpMatchArray) => new URL(m[1]).pathname);
  assert.deepEqual(listed, PAGES.map((p) => p.path));
});

test("every site map link lands on a section that page draws", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith(fakeD1(), { ASSETS: assets(), AIRNOW_API_KEY: "k" });
  stubFeeds([["https://aviationweather.gov/", METAR.slice(1)], ["https://www.airnowapi.org/", AIRNOW], ...everyFeed()]);
  await runTick(env);
  const { body: field } = await get(env, "/public/current");
  const map = siteMap(field);
  assert.equal(map.find((p) => p.path === "/roads")!.name, "Roads and buses");
  for (const { path, parts } of map) {
    const { body } = await open(env, path);
    for (const { parts: all } of PAGES.filter((p) => p.path === path)) {
      for (const [name, id] of all) {
        // The fires feed has no key here, so it has no section and no menu entry.
        assert.equal(body.includes(` id="${id}"`), parts.some((p) => p[1] === id), `${path} ${name}`);
        assert.equal(body.includes(`href="${path}#${id}"`), parts.some((p) => p[1] === id), `${path} ${name} in the site map`);
      }
    }
    assert.equal(body.match(/<h1>/g).length, 1, path);
    assert.doesNotMatch(body, /Near me|geolocation|your location/i, path);
    // Feed talk stays on the technical side.
    if (path !== "/data" && path !== "/sources") assert.doesNotMatch(body.replace(/<script id="first"[\s\S]*/, "").replace(/<footer[\s\S]*/, ""), /No reading|\bgauges?\b|\bfeeds?\b|\bsignals?\b|href="\/(data|sources)"/i, path);
    const marks = (body.replace(/<script id="first"[\s\S]*/, "").match(/Preliminary/g) ?? []).length;
    assert.equal(/OpenStreetMap|EPA AirNow/.test(body.replace(/<script id="first"[\s\S]*/, "")), path === "/sources", `${path}: credits stay on the sources page`);
    assert.equal(marks, path === "/data" ? 1 : 0, `${path}: Preliminary is said once, on the data page`);
  }
});

test("a page still opens when its readings can't be loaded, and the older page stands in for a missing build", async () => {
  const broken = envWith({ prepare: () => { throw new Error("D1 down"); } } as any, { ASSETS: assets() });
  for (const { path } of PAGES) {
    const { res, body } = await open(broken, path);
    assert.equal(res.status, 200, path);
    assert.match(body, /<main id="main">/);
  }
  // Before the first scheduled run: a plain page, and a 503 for the data.
  const waiting = envWith(fakeD1(), { ASSETS: assets() });
  for (const { path } of PAGES) assert.equal((await open(waiting, path)).res.status, 200, path);
  assert.match((await open(waiting, "/")).body, /<h1>Today<\/h1>[\s\S]*National Weather Service/);
  const early = await get(waiting, "/public/current");
  assert.deepEqual([early.res.status, early.body], [503, { error: "waiting_for_scheduled_field" }]);
  const unbuilt = await open(envWith(fakeD1(), { ASSETS: assets("", 404) }), "/");
  assert.match(unbuilt.body, /<html/i);
});

test("GET /public/current and the pages read the scheduled collection and never ask a feed", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith(fakeD1(), { ASSETS: assets() });
  stubFeeds([["https://aviationweather.gov/", METAR.slice(1)], ...everyFeed()]);
  await runTick(env);

  const asked = stubFeeds([]);
  const { body } = await get(env, "/public/current");
  assert.equal(PublicFieldSchema.parse(body).around.length, 5);
  assert.equal(body.forecast.county, "Jackson County, MO");
  assert.ok(body.stations.length > 0);
  assert.deepEqual((await get(env, "/public/current?lat=38.8814&lon=-94.8191")).body, body, "a visitor's coordinates change nothing");
  for (const { path } of PAGES) await open(env, path);
  assert.deepEqual(asked, []);
});

test("bus records stay behind the pages: Swiftly bars passing them on", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith();
  stubFeeds(everyFeed());
  await runTick(env);
  assert.equal(rowsOf(env.DB as any, "RIDEKC_VEHICLES"), 1);
  for (const s of ["RIDEKC_ALERTS", "RIDEKC_VEHICLES"]) assert.equal((await get(env, `/snapshots/${s}`)).res.status, 404, s);
  assert.equal((await get(env, "/snapshots/NWPS")).res.status, 200);
  assert.doesNotMatch(JSON.stringify((await get(env, "/")).body), /RIDEKC/);
  for (const path of ["/field/current", "/public/current"]) {
    const said = JSON.stringify((await get(env, path)).body);
    assert.equal(/18th Street Bridge/.test(said), path === "/public/current", `${path}: alerts are for the pages`);
    assert.doesNotMatch(said, /vehicle_id|"1701"|snapshots\/RIDEKC/, path);
  }
  const data = (await open(envWith(env.DB as any, { ASSETS: assets() }), "/data")).body;
  assert.doesNotMatch(data, /href="\/snapshots\/RIDEKC/);
});

test("buses stay off, card included, until the key is in", async () => {
  clearGridCellCache();
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const env = envWith(fakeD1(), { SWIFTLY_API_KEY: undefined });
  const seen = stubFeeds(everyFeed());
  await runTick(env);
  const { body } = await get(env, "/field/current");
  assert.ok(!seen.some((u) => u.includes("goswift")));
  assert.deepEqual(body.around.map((c: any) => c.topic), ["weather", "roads", "creeks", "er_visits"]);
  assert.doesNotMatch((await get(env, "/sources", {})).body, /RideKC/);
  for (const { path } of PAGES) {
    const page = (await open(envWith(env.DB as any, { SWIFTLY_API_KEY: undefined, ASSETS: assets() }), path)).body;
    assert.doesNotMatch(page.replace(/<script id="first"[\s\S]*/, ""), /\bbus(es)?\b|RideKC/i, path);
  }
});

test("every public current-field read serves the scheduled tick only; empty polls replace older results", async () => {
  const db = fakeD1();
  const env = envWith(db, {
    FAA_NMS_CLIENT_ID: "fixture",
    FAA_NMS_CLIENT_SECRET: "fixture",
    FAA_NMS_BASE_URL: "https://notam-fixture.test",
    FAA_NMS_AUTH_URL: "https://notam-fixture.test/token",
  });
  let queryCount = 0;
  let upstreamCount = 0;
  let payload: unknown = { data: { geojson: [{ properties: { coreNOTAMData: { notam: {
    id: "fixture", number: "TEST", location: "TEST", issued: "2026-12-22T00:00:00Z",
    text: "Synthetic notice for cache regression test", effectiveStart: "2026-12-22T00:00:00Z",
  } } } }] } };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    upstreamCount++;
    if (url === "https://notam-fixture.test/token") {
      return new Response(JSON.stringify({ access_token: "fixture", expires_in: 1799 }));
    }
    if (url.startsWith("https://notam-fixture.test/")) {
      queryCount++;
      return new Response(JSON.stringify(payload));
    }
    if (url.startsWith("https://aviationweather.gov/")) return new Response(JSON.stringify(METAR_FIXTURE));
    if (url.startsWith("https://api.weather.gov/alerts/")) {
      return new Response(JSON.stringify({ type: "FeatureCollection", features: [] }));
    }
    throw new Error("unmocked upstream");
  }) as typeof fetch;

  const realNow = Date.now;
  let now = Date.parse("2026-12-22T12:00:00Z");
  Date.now = () => now;
  const status = (field: any) => field.sources.find((s: any) => s.name === "NOTAM");
  try {
    assert.equal((await get(env, "/field/current")).res.status, 503);
    assert.equal(upstreamCount, 0);
    await runTick(env);
    assert.equal(queryCount, 1);
    const afterTick = upstreamCount;

    for (let i = 0; i < 3; i++) {
      const field = (await get(env, "/field/current")).body;
      assert.equal(status(field).status, "ok");
      assert.equal(field.generated_at, now);
      assert.equal(status(field).fetched_at, now);
      assert.equal(field.snapshots.NOTAM.data.length, 1);
    }
    const custom = (await get(env, "/field/current?lat=0&lon=0")).body;
    assert.equal(status(custom).status, "ok");
    assert.equal(custom.location.label, "Kansas City area");
    assert.equal(custom.generated_at, now);
    assert.equal(upstreamCount, afterTick);
    assert.equal(queryCount, 1);

    // An optional pushed batch is independently retained, not treated as the poll.
    await appendSnapshot(db, { source: "NOTAM", fetched_at: now + 1, observed_at_min: 1, observed_at_max: 1, data: [{ id: "relay" }] });
    assert.equal((await get(env, "/field/current")).body.snapshots.NOTAM.data[0].id, "fixture");

    now += 5 * 60_000;
    payload = { data: { geojson: [] } };
    await runTick(env);
    assert.equal(queryCount, 2);
    const empty = (await get(env, "/field/current")).body;
    assert.equal(status(empty).status, "empty");
    assert.equal(status(empty).fetched_at, now);
    assert.deepEqual(empty.snapshots.NOTAM.data, []);
    assert.deepEqual((await get(env, "/snapshots/NOTAM")).body.data, []);
    assert.equal(empty.collation.sources.NOTAM.record_count, 0);

    now += 11 * 60_000;
    const stale = (await get(env, "/field/current")).body;
    assert.equal(stale.generated_at, empty.generated_at, "refresh does not invent a new collection time");
    assert.deepEqual(stale, empty, "identical scheduled field until the next tick");

    payload = { data: {} };
    await runTick(env);
    assert.equal(queryCount, 3);
    const failed = (await get(env, "/field/current")).body;
    assert.equal(status(failed).status, "error");
    assert.equal(failed.snapshots.NOTAM, undefined);
    assert.equal(queryCount, 3);
    // Failure never destroys the saved successful batch.
    assert.deepEqual((await get(env, "/snapshots/NOTAM")).body.data, []);
  } finally {
    Date.now = realNow;
  }
});
