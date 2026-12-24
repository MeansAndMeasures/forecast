import type { StationReading } from "../public/contract";

/** The map's units: 700 to a degree of longitude and 900 to a degree of latitude, from 95°W 39.4°N. */
const WEST = -95.0, NORTH = 39.4, X = 700, Y = 900;
const xy = (lat: number, lon: number) => ({ x: (lon - WEST) * X, y: (NORTH - lat) * Y });

/** Where each label sits from its dot, chosen by hand so none cross a river or each other. */
const LABEL: Record<string, { dx: number; dy: number; end?: boolean }> = {
  KMCI: { dx: 12, dy: 4 },
  KGPH: { dx: -12, dy: 4, end: true },
  KMKC: { dx: 14, dy: 62 },
  KLXT: { dx: 26, dy: 42, end: true },
  KIXD: { dx: -46, dy: -34 },
  KOJC: { dx: -28, dy: -32 },
};

const onMap = ({ x, y }: { x: number; y: number }) => x > 0 && x < 580 && y > 0 && y < 585;

/**
 * Kansas City from above, drawn by hand and wide enough to run behind the
 * whole top of a page: the rivers from Salina to Jefferson City, the
 * interstates and the state line. With stations it is the weather map.
 */
export function Metro({ stations }: { stations?: StationReading[] }) {
  const shown = (stations ?? []).filter((s) => s.temperature_f !== null && onMap(xy(s.lat, s.lon)));
  const words = shown.map((s) => `${s.name}, ${s.temperature_f} degrees${s.wind ? `, wind ${s.wind}` : ""}`).join(". ");
  return (
    <div class={stations ? "map" : "map plain"}>
      <svg viewBox="-1820 -200 3720 900" {...(words ? { role: "img", "aria-label": `Map. ${words}.` } : { "aria-hidden": "true" })}>
        <g class="roads">
          <path d="M-1820 505L-1260 340-760 300-469 315-175 360 0 310 175 262 294 272 420 324 504 342 980 387 1890 396" />
          <path d="M-560 1100L-189 720 28 560 140 468 224 360 294 272 350 207 420 135 525 0 560 -200" />
          <path d="M294 272C262 190 210 150 210 90L190 0 130 -200" />
          <path d="M294 272L336 360 340 450 392 560 448 675" />
          <path d="M150 190C160 110 230 60 300 62S420 90 408 180 400 300 372 372 330 420 250 418 150 400 140 330Z" />
        </g>
        <g class="rivers">
          <path stroke-width="15" d="M-130 -230C-110 -190 -95 -165 -77 -144S-30 -60 -10 -40 10 -20 21 0C35 30 45 50 63 72S80 130 98 144 145 182 168 189 205 188 224 194 255 212 266 225 262 250 272 256 288 260 294 255 315 240 329 234 345 214 357 216 385 246 399 243 418 215 434 207 475 168 497 162 540 178 580 192 625 238 651 243 690 252 714 243 750 200 784 189 850 170 910 153 980 178 1036 171 1100 130 1150 90 1210 60 1239 63 1330 110 1390 140 1450 160 1505 153 1550 260 1582 387 1640 470 1700 520 1800 640 1900 700" />
          <path stroke-width="9" d="M-1820 504C-1700 480 -1620 470 -1540 450S-1350 360 -1260 333 -1150 220 -1092 198 -980 170 -910 180 -820 190 -749 198 -600 280 -469 306 -340 330 -273 315 -210 370 -161 387 -60 400 0 387C30 360 45 332 70 324S105 316 126 311 175 288 196 288 225 296 245 288 262 268 272 256" />
          <path stroke-width="4" d="M225 565C260 500 290 460 305 420S330 350 345 310 372 280 384 246" />
        </g>
        <path class="line" d="M274 262V700" />
        {stations && (
          <g class="states">
            <text x="262" y="537" text-anchor="end">Kansas</text>
            <text x="286" y="537">Missouri</text>
          </g>
        )}
        {shown.map((s) => {
          const { x, y } = xy(s.lat, s.lon);
          const at = LABEL[s.id] ?? { dx: 12, dy: 4 };
          const tx = x + at.dx, ty = y + at.dy;
          const anchor = at.end ? "end" : "start";
          return (
            <g key={s.id} class="stop">
              <circle cx={x} cy={y} r="5" />
              <text class="deg" x={tx} y={ty} text-anchor={anchor}>{s.temperature_f}°</text>
              {s.wind_from_deg !== null && (
                <path transform={`translate(${tx + (at.end ? -64 : 66)} ${ty - 11}) rotate(${(s.wind_from_deg + 180) % 360})`} d="M0 11V-11M-6-4L0-11L6-4" />
              )}
              <text x={tx} y={ty + 21} text-anchor={anchor}>{s.name}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
