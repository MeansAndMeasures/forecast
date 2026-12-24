/**
 * Public wording (reconstruction plan steps 173 to 201): station names, scales
 * and labels, in the words the Weather Service, the EPA and people here use.
 *
 * The pages show the reading, its label and a link. No health or exposure
 * advice is written here: air quality uses the EPA's category names, and an
 * alert's instructions are the issuer's text.
 */

export const KC_TIME_ZONE = "America/Chicago";

/** What people here call each airport weather station. */
const STATIONS: Record<string, string> = {
  KMKC: "Downtown",
  KMCI: "KCI Airport",
  KGPH: "Mosby",
  KLXT: "Lee's Summit",
  KIXD: "New Century",
  KOJC: "Olathe",
  KLRY: "Harrisonville",
};

/** Falls back to the upstream name with its airport name, suffix and state taken off. */
export function stationName(id: string, upstream?: string | null): string {
  return STATIONS[id] ?? ((upstream ?? id).split(/[,/]/)[0].replace(/\s+(Arpt|Airport|Intl|Muni|Rgnl|Fld)\b.*$/i, "").trim() || id);
}

/** AQI categories: names and ranges as the EPA publishes them (airnow.gov, "AQI Basics"). */
export const AQI_BANDS = [
  { min: 0, max: 50, name: "Good" },
  { min: 51, max: 100, name: "Moderate" },
  { min: 101, max: 150, name: "Unhealthy for Sensitive Groups" },
  { min: 151, max: 200, name: "Unhealthy" },
  { min: 201, max: 300, name: "Very Unhealthy" },
  { min: 301, max: null, name: "Hazardous" },
] as const;

export function aqiCategory(aqi: number): string {
  return AQI_BANDS.find((b) => b.max === null || aqi <= b.max)!.name;
}

export const POLLUTANTS: Record<string, string> = {
  "PM2.5": "Fine particles (PM2.5)",
  PM10: "Coarse particles (PM10)",
  O3: "Ozone",
};

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export function compass(deg: number): string {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** A METAR weather group in words. Heaviest first. */
const WEATHER: Array<[RegExp, string]> = [
  [/TS/, "Thunderstorm"],
  [/FZ(RA|DZ)/, "Freezing rain"],
  [/PL/, "Sleet"],
  [/BLSN/, "Blowing snow"],
  [/RA.*SN|SN.*RA/, "Rain and snow"],
  [/SN/, "Snow"],
  [/GR|GS/, "Hail"],
  [/RA/, "Rain"],
  [/DZ/, "Drizzle"],
  [/FZFG/, "Freezing fog"],
  [/FG/, "Fog"],
  [/FU/, "Smoke"],
  [/HZ/, "Haze"],
  [/BR/, "Mist"],
];
const SKY: Record<string, string> = {
  CLR: "Clear", SKC: "Clear", CAVOK: "Clear", NCD: "Clear", NSC: "Clear",
  FEW: "A few clouds", SCT: "Partly cloudy", BKN: "Mostly cloudy", OVC: "Overcast", OVX: "Sky obscured",
};
export function skyWords(wx: string | null | undefined, cover: string | null | undefined): string | null {
  const falling = wx ? WEATHER.find(([re]) => re.test(wx))?.[1] : undefined;
  return falling ?? SKY[cover ?? ""] ?? null;
}

/** Each source by the name a person would use, and what it reads. */
export const SOURCE_WORDS: Record<string, { name: string; what: string }> = {
  METAR: { name: "Airport weather stations", what: "Temperature, wind, humidity, visibility" },
  AIRNOW: { name: "AirNow", what: "Ozone and particles" },
  NWS_ALERTS: { name: "National Weather Service alerts", what: "Warnings, watches, advisories" },
  NWS_FORECAST: { name: "National Weather Service forecast", what: "Temperature, wind, rain, snow, ice" },
  NWPS: { name: "NOAA river gauges", what: "Creek and river levels" },
  MODOT_ROADS: { name: "MoDOT", what: "Missouri closures and work zones" },
  KDOT_ROADS: { name: "KDOT", what: "Kansas closures and work zones" },
  RIDEKC_ALERTS: { name: "RideKC service alerts", what: "Detours and stop changes" },
  RIDEKC_VEHICLES: { name: "RideKC buses", what: "Bus locations" },
  CDC_ED_VISITS: { name: "CDC", what: "Flu, COVID and RSV share of ER visits" },
  FIRMS: { name: "NASA FIRMS", what: "Fires seen by satellite" },
  NEXRAD: { name: "Weather radar", what: "Radar scan times" },
  HRRR_SMOKE: { name: "NOAA smoke model", what: "Smoke near the ground" },
  NLDN: { name: "Lightning network", what: "Lightning strikes" },
  EVENTS: { name: "PredictHQ", what: "Concerts, games, festivals" },
  NOTAM: { name: "FAA", what: "Notices to pilots" },
};
export function sourceWords(source: string): { name: string; what: string } {
  return SOURCE_WORDS[source] ?? { name: source, what: "" };
}
