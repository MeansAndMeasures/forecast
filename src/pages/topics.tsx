import type { AirReading, Card, PublicField } from "../public/contract";
import { AQI_BANDS } from "../public/content";
import { Lead, Link, Links, Part, siteMap, Table } from "./shell";
import { PageProps, time } from "./state";
import { Days, WeatherHelp } from "./today";

type Props = PageProps & { field: PublicField };
/** A card with something to say. One whose feed has gone quiet stays off these pages; the data page has it. */
const card = (field: PublicField, topic: string) => field.around.find((c) => c.topic === topic && c.plain !== null);

function CardPart({ c, id, title, head, links, say, rows = c?.items }: { c?: Card; id: string; title?: string; say?: boolean; head: [string, string]; rows?: Card["items"]; links?: Link[] }) {
  if (!c) return null;
  return (
    <Part id={id} title={title ?? c.title}>
      {say && <p class="say">{c.plain}</p>}
      {rows!.length > 0 && <Table head={head} rows={rows!.map((i) => [i.name, i.text])} />}
      {links && <Links to={links} />}
    </Part>
  );
}

export function Weather(page: Props) {
  const { field } = page;
  const creeks = card(field, "creeks");
  return (
    <>
      <Lead field={field} title="Weather" map>
        <p class="say">{card(field, "weather")?.plain}</p>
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
          <Part title="Alerts">
            {field.alerts_checked_at ? <p class="say">None</p> : <Links to={[["Weather Service alerts", "https://www.weather.gov/eax/"]]} />}
          </Part>
        )}
      </div>
      <WeatherHelp alerts={field.alerts} />
      <Days field={field} />
      {field.stations.length > 0 && (
        <Part title="Right now" id="stations">
          <Table head={["Place", "Temp", "Sky", "Wind"]} rows={field.stations.map((s) => [
            s.name, s.temperature_f === null ? "–" : `${s.temperature_f}°F`, s.sky ?? "–", s.wind?.replace(/([^,]) /g, "$1\u00a0") ?? "–",
          ])} />
        </Part>
      )}
      <CardPart c={card(field, "weather")} id="counties" title="By county" head={["County", "Next 24 hours"]} />
      {/* The section's earlier address. */}
      <div id="creeks" />
      <CardPart c={creeks} id="waterways" say rows={creeks?.items.filter((i) => i.flag)} head={["Waterway", "Level"]} />
    </>
  );
}

/** The highest reading of each pollutant. Every monitor is on the data page. */
const worst = (air: AirReading[]) => air.filter((a, n) => air.findIndex((b) => b.pollutant === a.pollutant) === n);

export function Air(page: Props) {
  const { field } = page;
  const top = field.air[0];
  return (
    <>
      <Lead field={field} title={top ? `Air quality ${top.aqi}, ${top.category}` : "Air and health"}>
        {top && <p class="say">{top.pollutant} at {top.site}, {time(top.observed_at, field.generated_at)}</p>}
      </Lead>
      {top && (
        <Part title="Air quality" id="quality">
          <Table head={["Pollutant", "AQI", "Category"]} rows={worst(field.air).map((a) => [a.pollutant, a.aqi, a.category])} />
          <ol class="scale ui">
            {AQI_BANDS.map((b) => (
              <li key={b.name} aria-current={top.category === b.name ? "true" : undefined}><strong>{b.max === null ? `${b.min}+` : `${b.min}–${b.max}`}</strong> {b.name}</li>
            ))}
          </ol>
        </Part>
      )}
      {siteMap(field).find((p) => p.path === "/air")!.parts.some(([, id]) => id === "fires") && (
        <Part title="Fires" id="fires">
          <p class="say">{field.fires ? `${field.fires} seen by satellite` : "None"}</p>
        </Part>
      )}
      <CardPart c={card(field, "er_visits")} id="er" title="Flu, COVID and RSV" say head={["Counties", "Share of ER visits"]} />
    </>
  );
}

export function Roads(page: Props) {
  const { field } = page;
  const roads = card(field, "roads");
  const buses = card(field, "buses");
  return (
    <>
      <Lead field={field} title={siteMap(field).find((p) => p.path === page.path)!.name}>
        {roads && <p class="say">{roads.items.length ? `Closed: ${roads.plain}` : roads.plain}</p>}
      </Lead>
      <CardPart c={roads} id="roads" head={["Road", "Status"]}
        links={[["Missouri road map", "https://traveler.modot.org/map/"], ["Kansas road map", "https://www.kandrive.gov/"]]} />
      <CardPart c={buses} id="buses" title="Buses" say head={["Service alert", "Dates"]}
        links={[["Live bus map", "https://lets.ridekc.org/"], ["Plan a trip", "https://ridekc.org/getting-around/plan-your-trip/"]]} />
    </>
  );
}
