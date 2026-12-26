/** What a page is drawn from. The Worker and the browser draw the same pages from the same shape. */
import type { ComponentType } from "preact";
import type { PublicField } from "../public/contract";
import type { Layer } from "./layers";

export type Tier = "packed" | "busy" | "moderate" | "quiet";
export type Park = {
  id: string;
  name: string;
  lat?: number;
  lon?: number;
  tier: Tier | null;
  crowding: number | null;
  canopy_index?: number | null;
  neighborhood_canopy_index?: number | null;
  water_feature?: boolean;
  holc_grade?: string | null;
};
export type Board = { generated_at: number; parks: Park[] };
export type Latent = { name: string; value: number; ts: number };

export type PageData = { field: PublicField | null; parks: Board | null; latents: Latent[] | null };

export type PageProps = PageData & {
  path: string;
  /** The page's script is running, so controls that need it can show. */
  live?: boolean;
  /** The drawn map, which only a browser can make (web/src/canvas.tsx). */
  Canvas?: ComponentType<{ layer: Layer; spot: string | null; onPick: (spot: string | null) => void; onFail: () => void }>;
};

const TZ = "America/Chicago";
/** "4:53 PM" today, "Mon 4:53 PM" this week, "Dec 12" before that. Kansas City time on any device. */
export function time(ms: number, now: number): string {
  const at = (o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString("en-US", { timeZone: TZ, ...o }).replace(/\s/g, "\u00a0");
  const date = (t: number) => new Date(t).toLocaleDateString("en-US", { timeZone: TZ });
  const hm = { hour: "numeric", minute: "2-digit" } as const;
  if (date(ms) === date(now)) return at(hm);
  return now - ms < 6 * 864e5 ? at({ weekday: "short", ...hm }) : at({ month: "short", day: "numeric" });
}
