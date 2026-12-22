/** The page's own script, run against a minimal stand-in for the DOM. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

import { renderFrontendHtml } from "../src/frontend";

function runPage(field: Record<string, unknown>) {
  const nodes = new Map<string, any>();
  const node = () => ({ textContent: "", innerHTML: "", className: "", hidden: false, children: [] as any[], addEventListener() {}, appendChild(c: any) { this.children.push(c); } });
  const el = (id: string) => nodes.get(id) ?? nodes.set(id, node()).get(id);
  const script = /<script>([\s\S]*)<\/script>/.exec(renderFrontendHtml())![1];
  const bodies: Record<string, unknown> = { "/healthz": { ok: true }, "/": { endpoints: ["/snapshots/NWPS"] }, "/field/current": field };
  runInNewContext(script, {
    document: { getElementById: el, createElement: node },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {},
    URLSearchParams,
    fetch: async (path: string) => ({ ok: true, text: async () => JSON.stringify(bodies[path]) }),
  });
  return new Promise<typeof el>((resolve) => setTimeout(() => resolve(el), 20));
}

const base = { collation: null, latents: [], observations: [], snapshots: {}, sources: [{ name: "NWPS", status: "ok", record_count: 3, fetched_at: 1 }] };

test("the metro section shows each card as its facts alone, and escapes what feeds sent", async () => {
  const el = await runPage({
    ...base,
    around: [
      { topic: "weather", title: "Weather ahead", basis: "forecast", summary: "Next 24 hours", items: [], checked_at: 1, sources: ["NWS_FORECAST"] },
      { topic: "buses", title: "Buses", basis: "reported", summary: "1 alert", items: [{ name: "<img src=x>", text: "Detour" }], checked_at: null, sources: ["RIDEKC_ALERTS", "RIDEKC_VEHICLES"] },
    ],
  });
  const html = el("around-grid").innerHTML;
  assert.equal(el("around").hidden, false);
  assert.equal(html.match(/<article/g).length, 2);
  // Who measured it and when it was read stay in the data.
  assert.doesNotMatch(html, /<a |National Weather Service|RideKC|forecast<|\d:\d\d/);
  assert.ok(html.includes("&lt;img src=x&gt;") && !html.includes("<img"));
  assert.doesNotMatch(html, /undefined/);
  assert.equal(el("sources-grid").children.length, 1);
  assert.match(el("sources-grid").children[0].innerHTML, /fresh/);
});

test("the metro section stays hidden outside the metro", async () => {
  const el = await runPage({ ...base, around: [] });
  assert.equal(el("around").hidden, true);
});

test("each AirNow reading says Preliminary, and nothing else does", async () => {
  const observations = [
    { source: "AIRNOW", title: "PM2.5 at Troost", summary: "AQI 13 (Good)." },
    { source: "AIRNOW", title: "PM10 at Front Street", summary: "AQI 31 (Good)." },
    { source: "METAR", title: "KMKC", summary: "59°F." },
  ];
  const latents = [{ name: "aqi_max", label: "Peak AQI", value: 31, summary: "Air quality is good.", severity: "ok", order: 1, family: "air", inputs: { source: "AIRNOW", samples: 2 } }];
  const snapshots = { AIRNOW: { source: "AIRNOW", data: [{ siteName: "<b>Troost</b>", nowcastAQI: 13 }, { ParameterName: "PM10", AQI: 31 }], fetched_at: 1, observed_at_max: 1 } };
  const el = await runPage({ ...base, observations, latents, snapshots });
  const mark = '<em class="preliminary">Preliminary</em>';
  const marks = (id: string) => el(id).innerHTML.split(mark).length - 1;

  const rows = el("observed-body").innerHTML.split("<tr>");
  assert.ok(rows.find((r: string) => /Troost/.test(r)).includes(`AQI 13 (Good). ${mark}`));
  assert.ok(!rows.find((r: string) => /KMKC/.test(r)).includes(mark));
  assert.equal(marks("observed-body"), 2);
  assert.equal(marks("latents-body"), 0);
  assert.doesNotMatch(el("summary").textContent, /Preliminary/);

  // The raw panel prints the field and its parts, so each reading appears twice in both shapes.
  const raw = el("raw-json").innerHTML;
  assert.equal(marks("raw-json"), 8);
  assert.ok(raw.includes(`&quot;nowcastAQI&quot;: 13 ${mark}`) && !raw.includes("<b>"));
});
