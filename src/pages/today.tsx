import type { ComponentChildren } from "preact";
import { listWords } from "../metro";
import type { Alert, PublicField } from "../public/contract";
import { allQuiet } from "./parks";
import { Lead, Links, Part, Preliminary } from "./shell";
import { Look } from "./sky";
import { PageProps, time } from "./state";

const KC = "https://meansandmeasures.com/kc";

/** Somewhere warm or cool, a ride there, and help with the bill, whenever heat or cold is the alert. */
export function WeatherHelp({ alerts }: { alerts: Alert[] }) {
  const cold = alerts.some((a) => /cold|freeze|wind chill|winter|\bice\b|blizzard/i.test(a.event));
  if (!cold && !alerts.some((a) => /heat/i.test(a.event))) return null;
  return (
    <Part title={cold ? "Warm up" : "Cool off"} id="help">
      <Links to={[
        ["Libraries", `${KC}/libraries`],
        ["Rides", `${KC}/transit`],
        ["Utility bills", `${KC}/utilities`],
        ["Shelter", `${KC}/housing`],
        ["Medical care", `${KC}/healthcare`],
      ]} />
    </Part>
  );
}

export function Days({ field }: { field: PublicField }) {
  const f = field.forecast;
  if (!f) return null;
  const at = `lat=${field.place.lat.toFixed(4)}&lon=${field.place.lon.toFixed(4)}`;
  return (
    <Part title="Next few days" id="days">
      <ol class="days">
        {f.periods.map((p) => (
          <li key={p.start} class={p.night ? "night" : undefined}>
            <h3>{p.name}</h3>
            <p class="temp">{p.temperature_f}°<span class="ui"> {p.night ? "low" : "high"}</span><Look look={p.look} night={p.night} /></p>
            <p class="phrase">{p.lines.join(", ")}</p>
          </li>
        ))}
      </ol>
      <Links to={[["7-day forecast", `https://forecast.weather.gov/MapClick.php?${at}`], ["Radar", "https://radar.weather.gov/station/keax/standard"]]} />
    </Part>
  );
}

const PLACES: Record<string, string> = { roads: "/roads#roads", buses: "/roads#buses", creeks: "/weather#creeks", er_visits: "/air#er" };

export function Today(page: PageProps & { field: PublicField }) {
  const { field, parks } = page;
  const s = field.stations.find((x) => x.temperature_f !== null);
  const air = field.air[0];
  const facts: Array<[string, ComponentChildren]> = [
    ["Wind", s?.wind],
    [s?.feels_like?.label ?? "", s?.feels_like && `${s.feels_like.f}°F`],
    ["Air", air && <><a href="/air">{air.aqi}, {air.category}</a><Preliminary /></>],
  ];
  const busiest = parks?.parks.filter((p) => p.crowding !== null).sort((a, b) => b.crowding! - a.crowding!).slice(0, 3) ?? [];
  return (
    <>
      <Lead
        field={field}
        title={s ? <><span class="big">{s.temperature_f}°F</span> {s.sky}</> : "Kansas City today"}
        map
      >
        {field.alerts.map((a) => <p key={a.id} class="flag"><a href="/weather#alerts">{a.headline}</a></p>)}
        <dl class="facts">{facts.map(([k, v]) => v && <div key={k}><dt class="ui">{k}</dt><dd>{v}</dd></div>)}</dl>
        {s && <p class="ui">{s.name}, {time(s.observed_at, field.generated_at)}</p>}
      </Lead>
      <Days field={field} />
      <Part title="Around town" id="around">
        <dl class="around">
          {field.around.filter((c) => PLACES[c.topic] && c.plain).map((c) => <div key={c.topic}><dt><a href={PLACES[c.topic]}>{c.title}</a></dt><dd>{c.plain}</dd></div>)}
          {busiest.length > 0 && <div><dt><a href="/parks">Parks</a></dt><dd>{allQuiet(parks!.parks) ? "Every park is quiet." : `Busiest: ${listWords(busiest.map((p) => p.name))}.`}</dd></div>}
        </dl>
      </Part>
      <WeatherHelp alerts={field.alerts} />
    </>
  );
}
