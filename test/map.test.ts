/** The map page: what each layer holds, where it goes, and the same readings as a list. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";

import { mapLayers } from "../src/pages/layers";
import { Page } from "../src/pages/page";
import { AssembleInput, assemblePublicField } from "../src/public/assemble";
import { PublicFieldSchema } from "../src/public/contract";
import { registry } from "../src/sources/registry";
import { SourceRunRecord } from "../src/source_health";
import { GAUGES, MODOT, NOW } from "./helpers/metro_feeds";
import { decodeRoadEvents } from "../src/sources/road_events";

const ran = (source: string): [string, SourceRunRecord] => [source, { source, ran_at: NOW, status: "ok", record_count: 1, error: null, last_ok_at: NOW, last_error_at: null, last_success_at: NOW, last_observed_at: NOW }];
const reading = (siteID: string, siteName: string, parameterName: string, nowcastAQI: number) => ({
  dateObserved: "2026-12-22", hourObserved: "16:00", localTimeZone: "CST", reportingAreaName: "Kansas City", siteID, siteName, parameterName, nowcastAQI, aqiCategoryName: "Good",
});
const input: AssembleInput = {
  now: NOW,
  place: { lat: 39.0997, lon: -94.5786, radius_miles: 30 },
  sources: registry.map((s) => s.name),
  batches: {
    METAR: { fetched_at: NOW, data: [{ icaoId: "KMKC", name: "Kansas City/Wheeler", lat: 39.1279, lon: -94.5892, obsTime: NOW / 1000 - 600, temp: 5, dewp: 0, wdir: 180, wspd: 9, visib: "10+", altim: 1018, cover: "CLR" }] },
    AIRNOW: { fetched_at: NOW, data: [reading("290370003", "RG_South", "OZONE", 24), reading("290370003", "RG_South", "PM2.5", 31), reading("999999999", "New Site", "PM10", 5)] },
    FIRMS: { fetched_at: NOW, data: [{ latitude: 38.9, longitude: -94.4, acq_date: "2026-12-22", acq_time: "2130" }] },
  },
  feeds: { NWPS: { data: GAUGES.gauges, checked_at: NOW }, MODOT_ROADS: { data: decodeRoadEvents("m", MODOT, NOW), checked_at: NOW }, KDOT_ROADS: { data: [], checked_at: NOW } },
  runs: new Map(["METAR", "AIRNOW", "FIRMS", "NWPS", "MODOT_ROADS", "KDOT_ROADS"].map(ran)),
};
const field = assemblePublicField(input);
const board = { generated_at: NOW, parks: [{ id: "swope", name: "Swope Park", lat: 38.99, lon: -94.53, tier: "quiet" as const, crowding: 4, canopy_index: 53.2, water_feature: true }] };
const layers = mapLayers(field, board);
const layer = (id: string) => layers.find((l) => l.id === id)!;

test("every reading lands inside the metro, where its feed says it is", () => {
  PublicFieldSchema.parse(field);
  assert.deepEqual(layers.map((l) => l.id), ["weather", "air", "waterways", "closures", "parks"]);
  for (const { id, spots } of layers) for (const s of spots) if (s.at) assert.ok(s.at[0] > -95.2 && s.at[0] < -93.4 && s.at[1] > 38.3 && s.at[1] < 39.8, `${id} ${s.name}`);
  assert.deepEqual(layer("weather").spots[0], { id: "KMKC", name: "Downtown", value: "41°", kind: "station", at: [-94.5892, 39.1279], text: "Clear, wind S 10 mph", toward: 0 });
});

test("a monitor shows once, by its own name, with its highest reading", () => {
  const [a, b, fire] = layer("air").spots;
  assert.deepEqual([a.name, a.value, a.text, a.at], ["Richards-Gebaur South", "31", "Good, fine particles (PM2.5)", [-94.57983, 38.75961]]);
  assert.deepEqual([b.name, b.at], ["New Site", null], "an unknown monitor stays in the list");
  assert.deepEqual([fire.kind, fire.at], ["fire", [-94.4, 38.9]]);
});

test("a creek due to flood stands out, and a closure sits on its road", () => {
  const kind = (name: string) => layer("waterways").spots.find((s) => s.name === name)!.kind;
  assert.equal(kind("Missouri River at St. Joseph"), "flood");
  assert.equal(kind("Missouri River at Kansas City"), "high", "below flood stage now, flooding forecast");
  assert.equal(kind("Brush Creek at Ward Parkway"), "creek");
  const road = layer("closures").spots[0];
  assert.ok(road.at && road.lines!.length > 0);
  assert.equal(layer("parks").spots[0].text, "Quiet, 53% tree shade, water");
});

test("the page arrives with every layer as a list, before any script", () => {
  const html = renderToString(h(Page, { path: "/map", field, parks: board, latents: null }));
  for (const l of layers) {
    assert.match(html, new RegExp(`<section id="${l.id}">`));
    for (const s of l.spots) assert.ok(html.includes(s.text.replace(/&/g, "&amp;")), s.name);
  }
  assert.doesNotMatch(html, /<button|<section[^>]*hidden/);
});
