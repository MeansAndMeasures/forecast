import type { ComponentChildren } from "preact";
import type { PublicField } from "../public/contract";
import type { PageProps } from "./state";

type On = (field: PublicField) => boolean;
type PageDef = { path: string; name: string; title: string; parts: Array<[name: string, id: string, on?: On]> };
const card = (topic: string): On => (f) => f.around.some((c) => c.topic === topic);
/** A feed that is switched off has no section, no menu entry and no row. */
export const isOn = (f: PublicField | null, source: string) => f?.coverage.some((c) => c.source === source && c.state !== "off") ?? false;
const feed = (source: string): On => (f) => isOn(f, source);

/** Every page and what can be on it. */
export const PAGES: PageDef[] = [
  { path: "/", name: "Today", title: "Kansas City today", parts: [["Next few days", "days", (f) => f.forecast !== null], ["Around town", "around"]] },
  { path: "/weather", name: "Weather", title: "Kansas City weather", parts: [["Alerts", "alerts", feed("NWS_ALERTS")], ["Next few days", "days", (f) => f.forecast !== null], ["By county", "counties", card("weather")], ["Weather stations", "stations", feed("METAR")], ["Creeks and rivers", "creeks", card("creeks")]] },
  { path: "/air", name: "Air and health", title: "Kansas City air and health", parts: [["Air quality", "quality", feed("AIRNOW")], ["Fires", "fires", feed("FIRMS")], ["Flu, COVID and RSV", "er", card("er_visits")]] },
  { path: "/roads", name: "Roads", title: "Kansas City roads", parts: [["Road closures", "roads", card("roads")], ["Buses", "buses", card("buses")]] },
  { path: "/parks", name: "Parks", title: "Kansas City parks", parts: [["All parks", "all"], ["Shade by neighborhood", "shade"]] },
  { path: "/data", name: "Data", title: "Forecast data", parts: [["Feeds", "feeds"], ["Signals", "signals"], ["API", "api"]] },
  { path: "/sources", name: "Sources", title: "Forecast sources", parts: [] },
];

/** The site map as it stands: the menu, footer and page names, drawn from what is on now. */
export function siteMap(field: PublicField | null): PageDef[] {
  const buses = field !== null && card("buses")(field);
  return PAGES.map((p) => ({
    ...p,
    ...(p.path === "/roads" && buses ? { name: "Roads and buses", title: "Kansas City roads and buses" } : {}),
    parts: p.parts.filter(([, , on]) => !on || (field !== null && on(field))),
  }));
}
const MM = "https://meansandmeasures.com";

export type Link = [name: string, href: string];
export function Links({ to }: { to: Link[] }) {
  return <p class="links ui">{to.map(([name, href]) => <a key={href} href={href}>{name}</a>)}</p>;
}

/** AirNow's terms: a display of its readings says they are preliminary. It goes with the reading itself, nowhere else. */
export const Preliminary = () => <em class="prelim">Preliminary</em>;

export function Part(p: { title: ComponentChildren; at?: string | null; id?: string; alert?: boolean; children: ComponentChildren }) {
  return (
    <section class={p.alert ? "part alert" : "part"} id={p.id}>
      <h2>{p.title}</h2>
      {p.at && <p class="note">{p.at}</p>}
      {p.children}
    </section>
  );
}

/** The top of a page: the place, the main reading and, when there is one, the map. */
export function Lead({ page, title, children, aside }: { page: PageProps; title: ComponentChildren; children: ComponentChildren; aside?: ComponentChildren }) {
  return (
    <div class="lead">
      <div>
        <Place {...page} />
        <h1>{title}</h1>
        <div class="bar" aria-hidden="true" />
        {children}
      </div>
      {aside && <div class="aside">{aside}</div>}
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: ComponentChildren[][] }) {
  return (
    <div class="scroll" tabIndex={0} role="group" aria-label={head[0]}>
      <table>
        <thead class="ui"><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, i) => (i === 0 ? <th key={i} scope="row">{c}</th> : <td key={i}>{c}</td>))}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Place({ field, near, live }: PageProps) {
  return (
    <div class="place ui">
      <span>{field?.place.label ?? "Kansas City"}</span>
      {live && (near
        ? <button type="button" class="action" onClick={live.reset}>Kansas City</button>
        : <button type="button" class="action" onClick={live.locate} disabled={live.locating === "asking"}>Near me</button>)}
      {live && (
        <span role="status">
          {live.loading && "Loading"}
          {live.locating === "asking" && "Finding you"}
          {live.locating === "refused" && "Turn on location in your browser"}
        </span>
      )}
    </div>
  );
}

export function Shell({ path, field, children }: { path: string; field: PublicField | null; children: ComponentChildren }) {
  const pages = siteMap(field);
  return (
    <>
      <a class="skip" href="#main">Skip to main content</a>
      <header class="head">
        <div class="brand">
          <a href={`${MM}/`}><img src="/means-measures-symbol.png" width="52" height="52" alt="Means+Measures" /></a>
          <i aria-hidden="true" />
          <a href="/">Forecast</a>
        </div>
        <nav class="pages ui" aria-label="Main">
          {pages.map((p) => <a key={p.path} href={p.path} aria-current={p.path === path ? "page" : undefined}>{p.name}</a>)}
        </nav>
      </header>
      <main id="main">{children}</main>
      <footer class="foot ui">
        <nav class="sitemap" aria-label="Site map">
          {pages.map((p) => (
            <div key={p.path}>
              <a href={p.path}><strong>{p.name}</strong></a>
              {p.parts.length > 0 && <ul>{p.parts.map(([name, id]) => <li key={id}><a href={`${p.path}#${id}`}>{name}</a></li>)}</ul>}
            </div>
          ))}
        </nav>
        <Links to={[
          ["Need help now", `${MM}/kc/crisis`],
          ["Kansas City services", `${MM}/kc/`],
          ["Status", `${MM}/status/`],
          ["Privacy", `${MM}/privacy/`],
          ["Terms", `${MM}/terms/`],
        ]} />
        <p>© 2026 Means+Measures℠ · For the Commons · EIN 39-2829761</p>
      </footer>
    </>
  );
}
