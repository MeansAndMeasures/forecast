/**
 * Credit for every feed and dataset, worded as each one's own terms ask.
 *
 * The one list any page reads. `sources` names the registry sources a credit
 * covers; a credit with none covers data built into the park board.
 */
export type Credit = {
  /** What it supplies, in a visitor's words. */
  what: string;
  /** The credit line. `{date}` stands for the day the page is read. */
  credit: string;
  url: string;
  license?: { name: string; url: string };
  sources: string[];
};

export const CREDITS: Credit[] = [
  {
    what: "Map of streets, water and parks",
    credit: "© OpenStreetMap contributors, Overture Maps Foundation",
    url: "https://docs.overturemaps.org/attribution/",
    license: { name: "Open Database License", url: "https://opendatacommons.org/licenses/odbl/" },
    sources: [],
  },
  {
    what: "Weather forecast and alerts",
    credit: "NOAA National Weather Service",
    url: "https://www.weather.gov/",
    sources: ["NWS_FORECAST", "NWS_ALERTS"],
  },
  {
    what: "Airport weather",
    credit: "NOAA National Weather Service, Aviation Weather Center",
    url: "https://aviationweather.gov/",
    sources: ["METAR"],
  },
  {
    // The registry's own citation line.
    what: "Radar",
    credit: "NOAA. NEXRAD on AWS was accessed on {date} from https://registry.opendata.aws/noaa-nexrad.",
    url: "https://registry.opendata.aws/noaa-nexrad/",
    sources: ["NEXRAD"],
  },
  {
    // AirNow's guidelines: the agencies own the data and are credited first.
    what: "Air quality",
    credit:
      "Kansas Department of Health and Environment, Missouri Department of Natural Resources, and the federal, state, local and tribal air quality agencies of the U.S. EPA AirNow program",
    url: "https://www.airnow.gov/partners/",
    sources: ["AIRNOW"],
  },
  {
    // The acknowledgment NASA asks for.
    what: "Fires",
    credit:
      "We acknowledge the use of data and/or imagery from NASA's Fire Information for Resource Management System (FIRMS) (https://earthdata.nasa.gov/firms), part of NASA's Earth Observing System Data and Information System (EOSDIS).",
    url: "https://earthdata.nasa.gov/firms",
    sources: ["FIRMS"],
  },
  {
    what: "Smoke",
    credit: "NOAA Global Systems Laboratory, HRRR-Smoke",
    url: "https://rapidrefresh.noaa.gov/hrrr/HRRRsmoke/",
    sources: ["HRRR_SMOKE"],
  },
  {
    what: "Lightning",
    credit: "Vaisala, National Lightning Detection Network",
    url: "https://www.vaisala.com/en/products/national-lightning-detection-network-nldn",
    sources: ["NLDN"],
  },
  {
    what: "Creeks and rivers",
    credit: "NOAA National Weather Service, National Water Prediction Service",
    url: "https://water.noaa.gov/",
    sources: ["NWPS"],
  },
  {
    what: "Missouri roads",
    credit: "Missouri Department of Transportation",
    url: "https://traveler.modot.org/",
    sources: ["MODOT_ROADS"],
  },
  {
    what: "Kansas roads",
    credit: "Kansas Department of Transportation, KanDrive",
    url: "https://www.kandrive.gov/",
    sources: ["KDOT_ROADS"],
  },
  {
    what: "Buses",
    credit: "RideKC, Kansas City Area Transportation Authority",
    url: "https://ridekc.org/",
    sources: ["RIDEKC_ALERTS", "RIDEKC_VEHICLES"],
  },
  {
    what: "Flu, COVID and RSV in the ER",
    credit:
      "Centers for Disease Control and Prevention, National Syndromic Surveillance Program, NSSP Emergency Department Visit Trajectories by State and Sub State Regions",
    url: "https://data.cdc.gov/d/rdmq-nq56",
    sources: ["CDC_ED_VISITS"],
  },
  {
    // The exact text PredictHQ asks for.
    what: "Events",
    credit: "Events by PredictHQ",
    url: "https://www.predicthq.com/",
    sources: ["EVENTS"],
  },
  {
    what: "Airspace notices",
    credit: "Federal Aviation Administration, NOTAM Management Service",
    url: "https://www.faa.gov/air_traffic/flight_info/aeronav/notams",
    sources: ["NOTAM"],
  },
  {
    what: "Park boundaries, water and amenities",
    credit: "© OpenStreetMap contributors",
    url: "https://www.openstreetmap.org/copyright",
    license: { name: "Open Database License", url: "https://opendatacommons.org/licenses/odbl/" },
    sources: [],
  },
  {
    what: "Tree canopy and pavement",
    credit: "U.S. Geological Survey and USDA Forest Service, National Land Cover Database 2021, Multi-Resolution Land Characteristics Consortium",
    url: "https://www.mrlc.gov/",
    sources: [],
  },
  {
    // Accessed: the day places.generated.json was built.
    what: "1939 redlining grades",
    credit:
      "Robert K. Nelson, LaDale Winling, et al., “Mapping Inequality: Redlining in New Deal America,” Digital Scholarship Lab, University of Richmond, accessed July 27, 2026",
    url: "https://dsl.richmond.edu/panorama/redlining/",
    license: { name: "CC BY-NC 2.5", url: "https://creativecommons.org/licenses/by-nc/2.5/" },
    sources: [],
  },
];

/** The credits for what is running now, dated. Data built into the park board is always in use. */
export function creditsFor(running: (source: string) => boolean, now: number): Credit[] {
  const date = new Date(now).toLocaleDateString("en-US", { timeZone: "America/Chicago", year: "numeric", month: "long", day: "numeric" });
  return CREDITS.filter((c) => c.sources.length === 0 || c.sources.some(running)).map((c) => ({ ...c, credit: c.credit.replace("{date}", date) }));
}
