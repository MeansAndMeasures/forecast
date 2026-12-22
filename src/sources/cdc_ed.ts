/**
 * Share of emergency-room visits for flu, COVID and RSV, by county and week,
 * from CDC's National Syndromic Surveillance Program.
 *
 * CDC measures these for hospital service areas and repeats an area's figure
 * for every county in it, so counties sharing an `hsa_nci_id` share one number.
 */
import { z } from "zod";
import { METRO_COUNTIES, inMetro } from "../metro";
import { HOUR } from "../temporal";
import { Source, boundsFrom, fetchJson, parseOrThrow } from "./types";

const text = z.string().nullable().optional();

export const CdcEdVisitsSchema = z.object({
  week_end: z.string(),
  geography: z.string(),
  county: z.string(),
  fips: z.string(),
  percent_visits_covid: text,
  percent_visits_influenza: text,
  percent_visits_rsv: text,
  ed_trends_covid: text,
  ed_trends_influenza: text,
  ed_trends_rsv: text,
  hsa: text,
  hsa_counties: text,
  hsa_nci_id: text,
  trend_source: text,
  buildnumber: text,
});
export type CdcEdVisits = z.infer<typeof CdcEdVisitsSchema>;

/** The day the reporting week ended, epoch ms. */
export function weekEndMs(row: Pick<CdcEdVisits, "week_end">): number | null {
  // Midday, so the last day of the week reads as that day in Kansas City too.
  const t = Date.parse(`${row.week_end.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(t) ? t : null;
}

export const cdcEdSource: Source<CdcEdVisits> = {
  name: "CDC_ED_VISITS",
  context: true,
  cadenceMs: 12 * HOUR,
  schema: z.array(CdcEdVisitsSchema),
  isEnabled: inMetro,
  async fetch() {
    const fips = METRO_COUNTIES.map((c) => `'${c.fips}'`).join(",");
    const query = new URLSearchParams({
      $where: `fips in(${fips})`,
      $order: "week_end DESC,fips",
      $limit: String(METRO_COUNTIES.length * 3),
    });
    const raw = await fetchJson("CDC ER visits", `https://data.cdc.gov/resource/rdmq-nq56.json?${query}`);
    const rows = parseOrThrow("CDC ER visits", z.array(CdcEdVisitsSchema), raw);
    // Newest week per county; a county that skipped a week keeps its last one.
    const newest = new Map<string, CdcEdVisits>();
    for (const row of rows) if (!newest.has(row.fips)) newest.set(row.fips, row);
    return [...newest.values()];
  },
  observedAt: (data) => boundsFrom(data, (r) => Math.floor((weekEndMs(r) ?? Date.now()) / 1000)),
};
