import { z, ZodTypeAny } from "zod";

export type Snapshot<T = unknown> = {
  id?: number;
  source: string;
  fetched_at: number;
  observed_at_min: number;
  observed_at_max: number;
  data: T[];
};

export type SourceContext = {
  lat: number;
  lon: number;
  radiusMiles: number;
  env: Record<string, string | undefined>;
  /**
   * "area" when the request is for Forecast's own home area, "point" when a
   * person asked about one spot. Absent means point.
   */
  scope?: "area" | "point";
};

export interface Source<T = unknown> {
  /** Stable identifier used in snapshots and URLs. Uppercase, no spaces. */
  name: string;
  /** Cadence between fetches in ms. The runtime MAY skip ticks for slower sources. */
  cadenceMs: number;
  /** Zod schema for the upstream response (an array of observations). */
  schema: z.ZodType<T[], z.ZodTypeDef, unknown>;
  /** True when the source's credentials/env are available. Disabled sources are skipped. */
  isEnabled(ctx: SourceContext): boolean;
  /** Fetch and validate upstream observations. */
  fetch(ctx: SourceContext): Promise<T[]>;
  /** Derive observation time bounds (epoch seconds) from the validated payload. */
  observedAt(data: T[]): { min: number; max: number };
  /**
   * Set on slow or heavy feeds about the metro as a whole (forecasts, creeks,
   * buses, roads, ER visits). For these the Worker:
   *
   * - waits `cadenceMs` between fetches instead of asking every cron firing,
   * - does not store an answer identical to the last one again,
   * - builds pages from the stored answer, so a page view never refetches it,
   * - leaves the source out of the hourly cross-source collation.
   */
  context?: boolean;
  /**
   * Set when covering the whole metro takes many requests to a rate-limited
   * service. Pages about Forecast's own area then read the last stored answer;
   * a request for one spot is still fetched live.
   */
  metroFromStorage?: boolean;
}

/** Fetch JSON, failing loudly on any non-2xx answer. */
export async function fetchJson(name: string, url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": USER_AGENT, ...headers } });
  if (!res.ok) throw new Error(`${name} fetch failed: ${res.status} ${res.statusText}`);
  return res.json();
}

/** How Forecast identifies itself to the feeds it asks. */
export const USER_AGENT = "Means+Measures Forecast contact@meansandmeasures.com";

/** Parse or throw with the validation detail, as docs/sources.md requires. */
export function parseOrThrow<T>(name: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error(`${name} answer not understood: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`);
  return parsed.data;
}

/** Helper for the common case: derive an epoch seconds timestamp from each observation. */
export function boundsFrom<T>(data: T[], pickEpochSeconds: (t: T) => number) {
  const times = data.map(pickEpochSeconds);
  return { min: Math.min(...times), max: Math.max(...times) };
}

export type AnySource = Source<any>;
export type { ZodTypeAny };
