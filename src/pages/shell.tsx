import type { ComponentChildren } from "preact";
import type { PublicField } from "../public/contract";
import { Metro } from "./metro";
import { skyNow } from "./sky";

type On = (field: PublicField) => boolean;
/** `back` pages are the technical side: they live in the footer, not the menu. */
type PageDef = { path: string; name: string; title: string; back?: true; parts: Array<[name: string, id: string, on?: On]> };
const card = (topic: string): On => (f) => f.around.some((c) => c.topic === topic && c.plain !== null);
/** A feed that is switched off has no section, no menu entry and no row. */
export const isOn = (f: PublicField | null, source: string) => f?.coverage.some((c) => c.source === source && c.state !== "off") ?? false;
const feed = (source: string): On => (f) => isOn(f, source);

/** Every page and what can be on it. */
export const PAGES: PageDef[] = [
  { path: "/", name: "Today", title: "Kansas City today", parts: [["Next few days", "days", (f) => f.forecast !== null], ["Around town", "around"]] },
  { path: "/weather", name: "Weather", title: "Kansas City weather", parts: [["Alerts", "alerts", feed("NWS_ALERTS")], ["Next few days", "days", (f) => f.forecast !== null], ["By county", "counties", card("weather")], ["Right now", "stations", (f) => f.stations.length > 0], ["Creeks and rivers", "creeks", card("creeks")]] },
  { path: "/air", name: "Air and health", title: "Kansas City air and health", parts: [["Air quality", "quality", (f) => f.air.length > 0], ["Fires", "fires", (f) => isOn(f, "FIRMS") && f.fires !== null], ["Flu, COVID and RSV", "er", card("er_visits")]] },
  { path: "/roads", name: "Roads", title: "Kansas City roads", parts: [["Road closures", "roads", card("roads")], ["Buses", "buses", card("buses")]] },
  { path: "/parks", name: "Parks", title: "Kansas City parks", parts: [["All parks", "all"], ["Shade by neighborhood", "shade"]] },
  { path: "/map", name: "Map", title: "Kansas City map", parts: [["Weather", "weather", (f) => f.stations.length > 0], ["Air quality", "air", (f) => f.air.length > 0], ["Creeks and rivers", "creeks", card("creeks")], ["Road closures", "closures", (f) => f.around.some((c) => c.topic === "roads" && c.items.length > 0)], ["Parks", "parks"]] },
  { path: "/data", name: "Data", title: "Forecast data", back: true, parts: [["Feeds", "feeds"], ["Weather stations", "station-readings", (f) => f.stations.length > 0], ["Air monitors", "monitors", (f) => f.air.length > 0], ["Creek gauges", "gauges", card("creeks")], ["Signals", "signals"], ["API", "api"]] },
  { path: "/sources", name: "Sources", title: "Forecast sources", back: true, parts: [] },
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

/** AirNow's terms: its readings are marked preliminary. Said once, on the Data page's air monitors. */
export const Preliminary = () => <em class="prelim">Preliminary</em>;

export function Part(p: { title: ComponentChildren; at?: string | null; id?: string; alert?: boolean; children: ComponentChildren }) {
  return (
    <section class={p.alert ? "part alert" : "part"} id={p.id}>
      <div class="name">
        <h2>{p.title}</h2>
        {p.at && <p class="ui quiet">{p.at}</p>}
      </div>
      <div class="body">{p.children}</div>
    </section>
  );
}

/** The top of a page: its reading, over the metro seen from above in the color of the sky. `map` puts the stations on it. */
export function Lead({ field, title, children, map }: { field: PublicField | null; title: ComponentChildren; children?: ComponentChildren; map?: boolean }) {
  const stations = map && field && field.stations.length > 1 ? field.stations : undefined;
  return (
    <div class={`lead ${skyNow(field)}${stations ? " mapped" : ""}`}>
      <Metro stations={stations} />
      <div class="words">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Table({ head, rows }: { head: [string, ...ComponentChildren[]]; rows: ComponentChildren[][] }) {
  return (
    <div class="scroll" tabIndex={0} role="group" aria-label={head[0]}>
      <table>
        <thead class="ui"><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, i) => (i === 0 ? <th key={i} scope="row">{c}</th> : <td key={i}>{c}</td>))}</tr>)}</tbody>
      </table>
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
          <a href={`${MM}/`}><img src="/means-measures-symbol.png" width="40" height="40" alt="Means+Measures" /></a>
          <i aria-hidden="true" />
          <a href="/">Forecast</a>
        </div>
        <nav class="pages ui" aria-label="Main">
          {pages.filter((p) => !p.back && (p.path !== "/map" || path === "/map")).map((p) => <a key={p.path} href={p.path} aria-current={p.path === path ? "page" : undefined}>{p.name}</a>)}
        </nav>
      </header>
      <main id="main">{children}</main>
      <footer class="foot ui">
        <nav class="sitemap" aria-label="Site map">
          {pages.map((p) => (
            <div key={p.path}>
              <a class="top" href={p.path} aria-current={p.path === path && p.back ? "page" : undefined}>{p.name}</a>
              {p.parts.length > 0 && <ul>{p.parts.map(([name, id]) => <li key={id}><a href={`${p.path}#${id}`}>{name}</a></li>)}</ul>}
            </div>
          ))}
        </nav>
        <Links to={[
          ["Need help now", `${MM}/kc/crisis`],
          ["Kansas City services", `${MM}/kc/`],
          ["Privacy", `${MM}/privacy/`],
          ["Terms", `${MM}/terms/`],
        ]} />
        <p>© 2026 Means+Measures℠ · For the Commons · EIN 39-2829761</p>
      </footer>
    </>
  );
}
