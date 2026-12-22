import type { Card, PublicField } from "../public/contract";
import { AQI_BANDS } from "../public/content";
import { Metro } from "./metro";
import { isOn, Lead, Link, Links, Part, Preliminary, siteMap, Table } from "./shell";
import { PageProps, time } from "./state";
import { Days, WeatherHelp } from "./today";

type Props = PageProps & { field: PublicField };
const card = (field: PublicField, topic: string) => field.around.find((c) => c.topic === topic);

/** A card's rows. Its summary is left off where the top of the page already says it. */
function CardPart({ c, id, title, head, field, links, summary = true }: { c?: Card; id: string; title?: string; summary?: boolean; head: [string, string]; field: PublicField; links?: Link[] }) {
  if (!c) return null;
  return (
    <Part id={id} title={title ?? c.title} at={c.checked_at ? time(c.checked_at, field.generated_at) : null}>
      {summary && <p class="say">{c.summary}</p>}
      {c.items.length > 0 && <Table head={head} rows={c.items.map((i) => [i.name, i.text])} />}
      {links && <Links to={links} />}
    </Part>
  );
}

export function Weather(page: Props) {
  const { field } = page;
  const cell = (v: number | null, unit: string) => (v === null ? "–" : `${v}${unit}`);
  const checked = field.alerts_checked_at;
  return (
    <>
      <Lead page={page} title="Weather" aside={<Metro stations={field.stations} />}>
        <p class="say">{card(field, "weather")?.summary}</p>
      </Lead>
      <div id="alerts">
        {field.alerts.map((a) => (
          <Part key={a.id} title={a.headline} at={a.area} alert>
            <p class="say">{a.what}</p>
            {a.impacts && <p>{a.impacts}</p>}
            {a.instructions?.split("\n\n").map((p) => <p key={p}>{p}</p>)}
          </Part>
        ))}
        {field.alerts.length === 0 && (
          <Part title="Alerts" at={checked ? time(checked, field.generated_at) : null}>
            <p class="say">{checked ? "None" : "No reading"}</p>
          </Part>
        )}
      </div>
      <WeatherHelp alerts={field.alerts} />
      <Days field={field} />
      <CardPart c={card(field, "weather")} id="counties" title="By county" summary={false} head={["County", "Next 24 hours"]} field={field} />
      <Part title="Weather stations" id="stations">
        <Table head={["Station", "Sky", "Temp", "Wind", "Humidity", "Visibility", "Barometer", "Time"]} rows={field.stations.map((s) => [
          s.name, s.sky ?? "–", cell(s.temperature_f, "°F"), s.wind?.replace(/([^,]) /g, "$1\u00a0") ?? "–", cell(s.humidity_pct, "%"), cell(s.visibility_mi, " mi"),
          s.barometer_in === null ? "–" : `${s.barometer_in.toFixed(2)} in`, time(s.observed_at, field.generated_at),
        ])} />
      </Part>
      <CardPart c={card(field, "creeks")} id="creeks" head={["Gauge", "Level"]} field={field} />
    </>
  );
}

export function Air(page: Props) {
  const { field } = page;
  const top = field.air[0];
  const er = card(field, "er_visits");
  return (
    <>
      <Lead page={page} title={top ? `Air quality ${top.aqi}, ${top.category}` : "No air quality reading"}>
        {top && <p class="say">{top.pollutant}, {top.site}, {time(top.observed_at, field.generated_at)}<Preliminary /></p>}
      </Lead>
      <Part title="Air quality" id="quality">
        {field.air.length > 0 && <Table head={["Pollutant", "AQI", "Category", "Monitor"]} rows={field.air.map((a) => [a.pollutant, <>{a.aqi}<Preliminary /></>, a.category, a.site])} />}
        <ol class="scale ui">
          {AQI_BANDS.map((b) => (
            <li key={b.name} aria-current={top?.category === b.name ? "true" : undefined}><strong>{b.max === null ? `${b.min}+` : `${b.min}–${b.max}`}</strong> {b.name}</li>
          ))}
        </ol>
      </Part>
      {isOn(field, "FIRMS") && (
        <Part title="Fires" at={field.place.source === "default" ? "Kansas City metro" : `Within ${field.place.radius_miles} miles`} id="fires">
          <p class="say">{field.fires === null ? "No reading" : field.fires === 0 ? "None" : field.fires}</p>
        </Part>
      )}
      <CardPart c={er} id="er" title="Flu, COVID and RSV" head={["Counties", "Share of ER visits"]} field={field} />
    </>
  );
}

export function Roads(page: Props) {
  const { field } = page;
  const roads = card(field, "roads");
  const buses = card(field, "buses");
  return (
    <>
      <Lead page={page} title={siteMap(field).find((p) => p.path === page.path)!.name}>
        <p class="say">{roads?.summary}</p>
        {buses && <p class="say">{buses.summary}</p>}
      </Lead>
      <CardPart c={roads} id="roads" summary={false} head={["Road", "Status"]} field={field}
        links={[["Missouri road map", "https://traveler.modot.org/map/"], ["Kansas road map", "https://www.kandrive.gov/"]]} />
      <CardPart c={buses} id="buses" title="Buses" summary={false} head={["Service alert", "Dates"]} field={field}
        links={[["Live bus map", "https://lets.ridekc.org/"], ["Plan a trip", "https://ridekc.org/getting-around/plan-your-trip/"]]} />
    </>
  );
}
