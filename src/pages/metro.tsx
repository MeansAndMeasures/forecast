import type { StationReading } from "../public/contract";

/** The sketch's frame: 0.8° of longitude by 0.65° of latitude around the metro. */
const WEST = -95.0, NORTH = 39.4, X = 700, Y = 900, W = 580, H = 585;
const xy = (lat: number, lon: number) => ({ x: (lon - WEST) * X, y: (NORTH - lat) * Y });

/** Where each label sits from its dot, chosen by hand so none cross a river or each other. */
const LABEL: Record<string, { dx: number; dy: number; end?: boolean }> = {
  KMCI: { dx: 12, dy: 4 },
  KGPH: { dx: -12, dy: 4, end: true },
  KMKC: { dx: 14, dy: 62 },
  KLXT: { dx: -4, dy: 44 },
  KIXD: { dx: -46, dy: -34 },
  KOJC: { dx: -28, dy: -32 },
};

function onSketch(s: { lat: number; lon: number }): boolean {
  const { x, y } = xy(s.lat, s.lon);
  return x > 0 && x < W && y > 0 && y < H;
}

/** A hand-drawn sketch of the metro: the two rivers, the state line, and what each station reads. */
export function Metro({ stations }: { stations: StationReading[] }) {
  const shown = stations.filter((s) => s.temperature_f !== null && onSketch(s));
  if (shown.length < 2) return null;
  const words = shown.map((s) => `${s.name}, ${s.temperature_f} degrees${s.wind ? `, wind ${s.wind}` : ""}`).join(". ");
  return (
    <svg class="map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Map. ${words}.`}>
      <g fill="none" stroke="var(--link)" stroke-opacity=".38" stroke-linecap="round" stroke-linejoin="round">
        <path stroke-width="13" d="M21 0C35 30 45 50 63 72S80 130 98 144 145 182 168 189 205 188 224 194 255 212 266 225 262 250 272 256 288 260 294 255 315 240 329 234 345 214 357 216 385 246 399 243 418 215 434 207 475 168 497 162 540 178 580 192" />
        <path stroke-width="8" d="M0 387C30 360 45 332 70 324S105 316 126 311 175 288 196 288 225 296 245 288 262 268 272 256" />
      </g>
      <path d="M274 262V585" stroke="var(--secondary)" stroke-width="1.5" stroke-dasharray="2 7" stroke-linecap="round" />
      <g fill="var(--secondary)" style="font-family:var(--caps);font-size:18px">
        <text x="262" y="572" text-anchor="end">Kansas</text>
        <text x="286" y="572">Missouri</text>
      </g>
      {shown.map((s) => {
        const { x, y } = xy(s.lat, s.lon);
        const at = LABEL[s.id] ?? { dx: 12, dy: 4 };
        const tx = x + at.dx, ty = y + at.dy;
        const anchor = at.end ? "end" : "start";
        return (
          <g>
            <circle cx={x} cy={y} r="4.5" fill="var(--text)" />
            <text x={tx} y={ty} text-anchor={anchor} fill="var(--text)" style="font-family:var(--display);font-weight:600;font-size:38px">{s.temperature_f}°</text>
            {s.wind_from_deg !== null && (
              <g transform={`translate(${tx + (at.end ? -78 : 80)} ${ty - 13}) rotate(${(s.wind_from_deg + 180) % 360})`} fill="none" stroke="var(--text)" stroke-width="2">
                <path d="M0 13V-13M-6-5L0-13L6-5" />
              </g>
            )}
            <text x={tx} y={ty + 20} text-anchor={anchor} fill="var(--secondary)" style="font-family:var(--ui);font-size:15px">{s.name}</text>
          </g>
        );
      })}
    </svg>
  );
}
