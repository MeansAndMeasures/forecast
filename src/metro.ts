/**
 * The Kansas City metro, on both sides of the state line.
 *
 * This is the one list of the counties Forecast covers. Add or remove a line
 * here and every county-based source, the weather alerts and the page follow.
 */
export type MetroCounty = {
  name: string;
  state: "MO" | "KS";
  /** Five-digit county FIPS code. */
  fips: string;
  /** NWS public forecast zone (UGC). The county code is built from the FIPS code. */
  zone: string;
  /** A point in the county's main town, where a feed answers for a point. */
  lat: number;
  lon: number;
  /** West, south, east, north, from Census TIGERweb. These counties are close to square. */
  bounds: [number, number, number, number];
};

export const METRO_COUNTIES: MetroCounty[] = [
  { name: "Jackson", state: "MO", fips: "29095", zone: "MOZ037", lat: 39.0997, lon: -94.5786, bounds: [-94.608, 38.833, -94.105, 39.237] },
  { name: "Clay", state: "MO", fips: "29047", zone: "MOZ029", lat: 39.2461, lon: -94.4191, bounds: [-94.609, 39.11, -94.211, 39.456] },
  { name: "Platte", state: "MO", fips: "29165", zone: "MOZ028", lat: 39.3703, lon: -94.7825, bounds: [-95.103, 39.154, -94.6, 39.533] },
  { name: "Cass", state: "MO", fips: "29037", zone: "MOZ043", lat: 38.6533, lon: -94.3488, bounds: [-94.613, 38.445, -94.064, 38.847] },
  { name: "Ray", state: "MO", fips: "29177", zone: "MOZ030", lat: 39.2786, lon: -93.9769, bounds: [-94.213, 39.134, -93.758, 39.527] },
  { name: "Clinton", state: "MO", fips: "29049", zone: "MOZ021", lat: 39.5656, lon: -94.4477, bounds: [-94.602, 39.455, -94.206, 39.748] },
  { name: "Lafayette", state: "MO", fips: "29107", zone: "MOZ038", lat: 39.1847, lon: -93.8799, bounds: [-94.114, 38.909, -93.477, 39.293] },
  { name: "Johnson", state: "KS", fips: "20091", zone: "KSZ105", lat: 38.8814, lon: -94.8191, bounds: [-95.056, 38.738, -94.607, 39.061] },
  { name: "Wyandotte", state: "KS", fips: "20209", zone: "KSZ104", lat: 39.1141, lon: -94.6275, bounds: [-94.909, 38.991, -94.588, 39.203] },
  { name: "Leavenworth", state: "KS", fips: "20103", zone: "KSZ103", lat: 39.3111, lon: -94.9225, bounds: [-95.188, 38.954, -94.776, 39.419] },
  { name: "Miami", state: "KS", fips: "20121", zone: "KSZ057", lat: 38.5722, lon: -94.8791, bounds: [-95.066, 38.389, -94.609, 38.739] },
];

/** NWS county code, e.g. MOC095: the state, C, and the FIPS code's last three digits. */
export function nwsCountyCode(c: Pick<MetroCounty, "state" | "fips">): string {
  return `${c.state}C${c.fips.slice(2)}`;
}

/** Whether a point falls in one of the metro counties. */
export function inMetroCounty(lat: number, lon: number): boolean {
  return METRO_COUNTIES.some(({ bounds: [w, s, e, n] }) => lon >= w && lon <= e && lat >= s && lat <= n);
}

/** The box around every metro county, for feeds that take one: west, south, east, north. */
export function metroBounds(): [number, number, number, number] {
  const side = (i: number, pick: (...v: number[]) => number) => pick(...METRO_COUNTIES.map((c) => c.bounds[i]));
  return [side(0, Math.min), side(1, Math.min), side(2, Math.max), side(3, Math.max)];
}

const CENTER = { lat: 39.0997, lon: -94.5786 };
/** Same reach as the park registry's coverage on /nearby.json. */
const METRO_RADIUS_MILES = 45;

export function milesBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const s =
    Math.sin(toRad(bLat - aLat) / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(toRad(bLon - aLon) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** True when a location is in or next to the metro the county feeds cover. */
export function inMetro(at: { lat: number; lon: number }): boolean {
  return inMetroCounty(at.lat, at.lon) || milesBetween(CENTER.lat, CENTER.lon, at.lat, at.lon) <= METRO_RADIUS_MILES;
}

/** "Jackson County, MO" */
export function countyLabel(c: Pick<MetroCounty, "name" | "state">): string {
  return `${c.name} County, ${c.state}`;
}

/** "Clay and Ray counties, MO, and Miami County, KS" */
export function countiesPhrase(counties: MetroCounty[]): string {
  return (["MO", "KS"] as const)
    .map((state) => counties.filter((c) => c.state === state))
    .filter((group) => group.length > 0)
    .map((group) => (group.length === 1 ? countyLabel(group[0]) : `${listWords(group.map((c) => c.name))} counties, ${group[0].state}`))
    .join(", and ");
}

/** "A", "A and B", "A, B and C" */
export function listWords(words: string[]): string {
  if (words.length < 2) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The metro counties an alert names, matched on its zone and county codes. */
export function countiesInGeocode(geocode: { UGC?: string[]; SAME?: string[] } | null | undefined): MetroCounty[] {
  const ugc = new Set(geocode?.UGC ?? []);
  const same = new Set(geocode?.SAME ?? []);
  return METRO_COUNTIES.filter((c) => ugc.has(c.zone) || ugc.has(nwsCountyCode(c)) || same.has(`0${c.fips}`));
}

// ── How far a source reaches ───────────────────────────────────────────────

type Around = { lat: number; lon: number; radiusMiles: number };
type Request = Around & { scope?: "area" | "point" };

/** Forecast's own field is the whole metro; a person's chosen spot is a radius around it. */
export function coversMetro(ctx: Request): boolean {
  return ctx.scope === "area" && inMetro(ctx);
}

function radiusBox(at: Around): [number, number, number, number] {
  const dLat = at.radiusMiles / 69;
  const dLon = at.radiusMiles / (69 * Math.cos((at.lat * Math.PI) / 180));
  return [at.lon - dLon, at.lat - dLat, at.lon + dLon, at.lat + dLat];
}

/** The box to ask a feed for: west, south, east, north. */
export function requestBox(ctx: Request): [number, number, number, number] {
  const home = radiusBox(ctx);
  if (!coversMetro(ctx)) return home;
  const metro = metroBounds();
  return [Math.min(home[0], metro[0]), Math.min(home[1], metro[1]), Math.max(home[2], metro[2]), Math.max(home[3], metro[3])];
}

/** The circle to ask a feed for, when it takes a point and a radius. */
export function requestCircle(ctx: Request): Around {
  if (!coversMetro(ctx)) return { lat: ctx.lat, lon: ctx.lon, radiusMiles: ctx.radiusMiles };
  const [west, south, east, north] = requestBox(ctx);
  const lat = (south + north) / 2;
  const lon = (west + east) / 2;
  // The corners nearest the equator are the farthest out.
  return { lat, lon, radiusMiles: Math.ceil(milesBetween(lat, lon, south, west)) };
}

/**
 * Whether something a feed returned belongs to the request. The metro box and
 * circle spill into neighboring counties; this trims them back to the metro
 * counties plus the home radius. A record with no position stays.
 */
export function inRequest(ctx: Request, lat: number | undefined, lon: number | undefined): boolean {
  if (!coversMetro(ctx) || lat === undefined || lon === undefined) return true;
  return inMetroCounty(lat, lon) || inBox(radiusBox(ctx), lat, lon);
}

function inBox([west, south, east, north]: [number, number, number, number], lat: number, lon: number): boolean {
  return lon >= west && lon <= east && lat >= south && lat <= north;
}

/**
 * The rows near downtown, out of a metro-wide batch.
 *
 * Anything that averages, counts toward a fixed scale, or speaks for downtown
 * reads these, so an airport or monitor 45 miles out never stands in for it.
 * A row is placed by its coordinates, else by the county in an air monitor's
 * site ID, else by the counties an alert names; a row with none of them stays.
 */
export function nearRows(rows: unknown[], near: Around | undefined): unknown[] {
  if (!near) return rows;
  const box = radiusBox(near);
  const countyNear = (c: MetroCounty) => inBox(box, c.lat, c.lon);
  return rows.filter((row) => {
    const r = (row ?? {}) as Record<string, unknown>;
    const lat = r.lat ?? r.latitude;
    const lon = r.lon ?? r.longitude;
    if (typeof lat === "number" && typeof lon === "number") return inBox(box, lat, lon);
    const site = METRO_COUNTIES.find((c) => String(r.siteID ?? "").startsWith(c.fips));
    if (site) return countyNear(site);
    const alerted = countiesInGeocode(r.geocode as Parameters<typeof countiesInGeocode>[0]);
    return alerted.length === 0 || alerted.some(countyNear);
  });
}
