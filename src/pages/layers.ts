/** What the map can show, one layer at a time: each reading, where it is, and its line in the list. */
import type { Alert, PublicField } from "../public/contract";
import type { Board } from "./state";

type At = [lon: number, lat: number];
export type Spot = {
  id: string;
  name: string;
  /** The figure drawn at the spot: "46°", "26". */
  value?: string;
  text: string;
  /** Null for a row the map has no place for; it stays in the list. */
  at: At | null;
  lines?: At[][];
  kind: "station" | "monitor" | "fire" | "creek" | "high" | "flood" | "closure" | "park";
  /** Degrees the wind blows toward. */
  toward?: number;
};
export type LayerId = "weather" | "air" | "waterways" | "closures" | "parks";
export type Layer = { id: LayerId; name: string; tab: string; spots: Spot[]; alerts?: Alert[] };

const middle = (lines: At[][]): At | null => {
  const [a, b] = [lines[0]?.[Math.floor((lines[0].length - 1) / 2)], lines[0]?.[Math.ceil((lines[0].length - 1) / 2)]];
  return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null;
};
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The layers with something on them, in menu order. */
export function mapLayers(field: PublicField, board: Board | null): Layer[] {
  const items = (topic: string) => field.around.find((c) => c.topic === topic && c.plain !== null)?.items ?? [];
  const sites = [...new Map([...field.air].reverse().map((a) => [a.site, a])).values()].sort((a, b) => b.aqi - a.aqi);
  const layers: Layer[] = [
    {
      id: "weather", name: "Weather", tab: "Weather", alerts: field.alerts,
      spots: field.stations.filter((s) => s.temperature_f !== null).map((s) => ({
        id: s.id, name: s.name, value: `${s.temperature_f}°`, kind: "station", at: [s.lon, s.lat],
        text: [s.sky, s.wind && (s.wind === "Calm" ? "calm" : `wind ${s.wind}`)].filter(Boolean).join(", "),
        ...(s.wind_from_deg === null ? {} : { toward: (s.wind_from_deg + 180) % 360 }),
      })),
    },
    {
      id: "air", name: "Air quality", tab: "Air",
      spots: [
        ...sites.map((a): Spot => ({ id: a.site, name: a.site, value: String(a.aqi), text: `${a.category}, ${a.pollutant.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}`, kind: "monitor", at: a.at })),
        ...field.fires_at.map((at, n): Spot => ({ id: `fire-${n}`, name: "Fire", text: "Seen by satellite", kind: "fire", at })),
      ],
    },
    {
      id: "waterways", name: "Waterways", tab: "Waterways",
      spots: items("creeks").map((i) => ({
        id: i.name, name: i.name, text: i.text, at: i.at ?? null,
        // Its level now decides; a flood still ahead is `flag`.
        kind: /(minor|moderate|major) flooding/.test(i.text.split("forecast")[0]) ? "flood" : i.flag ? "high" : "creek",
      })),
    },
    {
      id: "closures", name: "Road closures", tab: "Roads",
      spots: items("roads").map((i) => ({ id: i.name, name: i.name, text: i.text, at: middle(i.lines ?? []), lines: i.lines, kind: "closure" })),
    },
    {
      id: "parks", name: "Parks", tab: "Parks",
      spots: [...(board?.parks ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({
        id: p.id, name: p.name, kind: "park", at: p.lat === undefined || p.lon === undefined ? null : [p.lon, p.lat],
        text: [
          p.tier ? sentence(p.tier) : null,
          typeof p.canopy_index === "number" ? `${Math.round(p.canopy_index)}% tree shade` : null,
          p.water_feature ? "water" : null,
        ].filter(Boolean).join(", "),
      })),
    },
  ];
  return layers.filter((l) => l.spots.length > 0 || l.alerts?.length);
}
