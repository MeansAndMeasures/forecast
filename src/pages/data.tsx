import type { Coverage } from "../public/contract";
import { Lead, Links, Part, Table } from "./shell";
import { PageProps, time } from "./state";

const STATE: Record<Coverage["state"], string> = { reporting: "On", none_found: "On, none found", not_reporting: "No reading", off: "Off" };
const API: Array<[string, string]> = [
  ["/public/current", "The readings on these pages"],
  ["/public/current?lat=39.0997&lon=-94.5786&radius=30", "The readings for a point"],
  ["/field/current", "Readings, signals and raw records for a point"],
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
  const on = field?.coverage.filter((c) => c.state === "reporting" || c.state === "none_found").length;
  return (
    <>
      <Lead page={{ ...page, field, latents, live: undefined, near: false }} title="Data">
        {field && <p class="say">{on} of {field.coverage.length} feeds on, {latents?.length ?? 0} signals.</p>}
      </Lead>
      {field && (
        <Part title="Feeds" id="feeds">
          <Table head={["Reads", "Status", "Latest", "Raw"]} rows={field.coverage.map((c) => [
            c.what, STATE[c.state], c.latest_at ? time(c.latest_at, now) : "–", c.state === "off" ? "–" : <a class="data" href={c.href}>{c.source}</a>,
          ])} />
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
        <Links to={[["API reference", `${DOCS}/api.md`], ["Feeds", `${DOCS}/sources.md`], ["Timing", `${DOCS}/temporal.md`], ["Architecture", `${DOCS}/architecture.md`], ["Code", "https://github.com/MeansAndMeasures/forecast"]]} />
      </Part>
    </>
  );
}
