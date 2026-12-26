import type { Coverage } from "../public/contract";
import { Lead, Links, Part, Preliminary, Table } from "./shell";
import { PageProps, time } from "./state";

const STATE: Record<Coverage["state"], string> = { reporting: "On", none_found: "On, none found", not_reporting: "No reading", off: "Off" };
const API: Array<[string, string]> = [
  ["/public/current", "The readings on these pages"],
  ["/field/current", "Readings, signals and raw records"],
  ["/sources/status", "Feed runs and health"],
  ["/snapshots/METAR", "Raw records from one feed"],
  ["/latents/latest", "Newest signals"],
  ["/latents?name=aqi_max", "One signal over time"],
  ["/collations/latest", "Newest collation"],
  ["/crowdcast.json", "Park crowd forecast"],
];
const DOCS = "https://github.com/MeansAndMeasures/forecast/blob/prime/docs";

export function Data({ field, latents, ...page }: PageProps) {
  const now = field?.generated_at ?? 0;
  const creeks = field?.around.find((c) => c.topic === "creeks" && c.plain !== null);
  const cell = (v: number | null, unit: string) => (v === null ? "–" : `${v}${unit}`);
  const feeds = field?.coverage.filter((c) => c.state !== "off") ?? [];
  return (
    <>
      <Lead field={field} title="Data" />
      {field && (
        <Part title="Feeds" id="feeds">
          <Table head={["Reads", "Status", "Latest", "Raw"]} rows={feeds.map((c) => [
            c.what, STATE[c.state], c.latest_at ? time(c.latest_at, now) : "–", c.href ? <a class="data" href={c.href}>{c.source}</a> : "–",
          ])} />
        </Part>
      )}
      {field && field.stations.length > 0 && (
        <Part title="Weather stations" id="station-readings">
          <Table head={["Station", "Sky", "Temp", "Wind", "Humidity", "Visibility", "Barometer", "Time"]} rows={field.stations.map((s) => [
            s.name, s.sky ?? "–", cell(s.temperature_f, "°F"), s.wind?.replace(/([^,]) /g, "$1\u00a0") ?? "–", cell(s.humidity_pct, "%"), cell(s.visibility_mi, " mi"),
            s.barometer_in === null ? "–" : `${s.barometer_in.toFixed(2)} in`, time(s.observed_at, now),
          ])} />
        </Part>
      )}
      {field && field.air.length > 0 && (
        <Part title="Air monitors" id="monitors">
          <Table head={["Monitor", "Pollutant", <>AQI<Preliminary /></>, "Category", "Time"]} rows={field.air.map((a) => [a.site, a.pollutant, a.aqi, a.category, time(a.observed_at, now)])} />
        </Part>
      )}
      {creeks && (
        <Part title="Waterway gauges" id="gauges">
          <p class="say">{creeks.summary}</p>
          <Table head={["Gauge", "Level"]} rows={creeks.items.map((i) => [i.name, i.text])} />
        </Part>
      )}
      {latents && latents.length > 0 && (
        <Part title="Signals" id="signals">
          <Table head={["Signal", "Value", "Time"]} rows={latents.map((l) => [
            <a class="data" href={`/latents?name=${encodeURIComponent(l.name)}`}>{l.name}</a>, l.value, time(l.ts, now || l.ts),
          ])} />
        </Part>
      )}
      <Part title="API" id="api">
        <Table head={["Address", "Returns"]} rows={API.map(([path, what]) => [<a class="data" href={path}>{path}</a>, what])} />
        <Links to={[["API reference", `${DOCS}/api.md`], ["Feeds", `${DOCS}/sources.md`], ["Timing", `${DOCS}/temporal.md`], ["Architecture", `${DOCS}/architecture.md`], ["Code", "https://github.com/MeansAndMeasures/forecast"], ["Status", "https://meansandmeasures.com/status/"]]} />
      </Part>
    </>
  );
}
