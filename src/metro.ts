/**
 * The Kansas City metro, on both sides of the state line.
 *
 * Several public feeds are organized by county rather than by radius, so this
 * is the one list of the counties Forecast covers. `lat`/`lon` is a point in
 * each county's main population center, used where a feed answers for a point.
 */
export type MetroCounty = {
  name: string;
  state: "MO" | "KS";
  /** Five-digit county FIPS code. */
  fips: string;
  /** NWS forecast zone and county codes (UGC), as alerts use them. */
  zone: string;
  county: string;
  lat: number;
  lon: number;
};

export const METRO_COUNTIES: MetroCounty[] = [
  { name: "Jackson", state: "MO", fips: "29095", zone: "MOZ037", county: "MOC095", lat: 39.0997, lon: -94.5786 },
  { name: "Clay", state: "MO", fips: "29047", zone: "MOZ029", county: "MOC047", lat: 39.2461, lon: -94.4191 },
  { name: "Platte", state: "MO", fips: "29165", zone: "MOZ028", county: "MOC165", lat: 39.3703, lon: -94.7825 },
  { name: "Cass", state: "MO", fips: "29037", zone: "MOZ043", county: "MOC037", lat: 38.6533, lon: -94.3488 },
  { name: "Johnson", state: "KS", fips: "20091", zone: "KSZ105", county: "KSC091", lat: 38.8814, lon: -94.8191 },
  { name: "Wyandotte", state: "KS", fips: "20209", zone: "KSZ104", county: "KSC209", lat: 39.1141, lon: -94.6275 },
  { name: "Leavenworth", state: "KS", fips: "20103", zone: "KSZ103", county: "KSC103", lat: 39.3111, lon: -94.9225 },
];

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
  return milesBetween(CENTER.lat, CENTER.lon, at.lat, at.lon) <= METRO_RADIUS_MILES;
}

/** "Jackson County, MO" */
export function countyLabel(c: Pick<MetroCounty, "name" | "state">): string {
  return `${c.name} County, ${c.state}`;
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
  return METRO_COUNTIES.filter((c) => ugc.has(c.zone) || ugc.has(c.county) || same.has(`0${c.fips}`));
}
