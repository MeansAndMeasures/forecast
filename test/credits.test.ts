/** Every feed has one credit, and the sources page shows the ones in use. */
import { test } from "node:test";
import assert from "node:assert/strict";

import { CREDITS } from "../src/credits";
import { renderFrontendHtml } from "../src/frontend";
import { renderCrowdcastHtml } from "../src/crowdcast_page";
import { knownSourceNames } from "../src/sources/registry";
import { renderSourcesHtml } from "../src/sources_page";
import worker, { Env } from "../src/worker/index";
import { fakeD1 } from "./helpers/d1";

test("every source is credited exactly once", () => {
  assert.deepEqual(CREDITS.flatMap((c) => c.sources).sort(), knownSourceNames().sort());
  for (const c of CREDITS) assert.ok(c.credit && c.what && c.url.startsWith("https://"), c.what);
});

test("the page credits what is running, in the words each one asks for", () => {
  const page = (env: Record<string, string>) =>
    renderSourcesHtml({ lat: 39.0997, lon: -94.5786, radiusMiles: 30, env, scope: "area" }, Date.UTC(2026, 11, 23, 2));
  const keyless = page({});
  assert.match(keyless, /© OpenStreetMap contributors<\/a> · <a href="https:\/\/opendatacommons.org/);
  assert.match(keyless, /Mapping Inequality.*CC BY-NC 2\.5/);
  assert.doesNotMatch(keyless, /AirNow|PredictHQ|FIRMS|RideKC|\{date\}/);

  const keyed = page({ AIRNOW_API_KEY: "k", PREDICTHQ_API_KEY: "k", FIRMS_MAP_KEY: "k", NEXRAD_STATIONS: "KEAX", RIDEKC_REGISTERED: "1" });
  assert.match(keyed, /Kansas Department of Health and Environment, Missouri Department of Natural Resources.*U\.S\. EPA AirNow program/);
  assert.match(keyed, /Events by PredictHQ/);
  assert.match(keyed, /RideKC, Kansas City Area Transportation Authority/);
  assert.match(keyed, /We acknowledge the use of data and\/or imagery from NASA's Fire Information/);
  // The date is Kansas City's, still the 22nd at 8 PM there.
  assert.match(keyed, /NEXRAD on AWS was accessed on December 22, 2026 from/);
});

test("the Worker serves the sources page and both pages link to it", async () => {
  const res = await worker.fetch(new Request("https://f.test/sources"), { DB: fakeD1() } as unknown as Env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /text\/html/);
  assert.match(await res.text(), /<h1>Sources<\/h1>/);
  for (const html of [renderFrontendHtml(), renderCrowdcastHtml()]) assert.match(html, /<a href="\/sources">Sources<\/a>/);
});
