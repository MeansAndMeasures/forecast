import type { Period, PublicField } from "../public/contract";

/** Whether the sun is up, from the date and the place. Good to a few minutes. */
export function sunUp(ms: number, lat: number, lon: number): boolean {
  const rad = Math.PI / 180;
  const d = new Date(ms);
  const day = (ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5;
  const tilt = -23.44 * Math.cos(((2 * Math.PI) / 365) * (day + 10)) * rad;
  const b = ((2 * Math.PI) / 364) * (day - 81);
  const clock = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const hour = ((d.getUTCHours() + d.getUTCMinutes() / 60 + lon / 15 + clock / 60 - 12) * 15) * rad;
  return Math.sin(lat * rad) * Math.sin(tilt) + Math.cos(lat * rad) * Math.cos(tilt) * Math.cos(hour) > Math.sin(-0.83 * rad);
}

/** The color at the top of every page is the sky outside: blue, gray or night. */
export function skyNow(field: PublicField | null): "day" | "gray" | "night" {
  if (!field) return "day";
  if (!sunUp(field.generated_at, field.place.lat, field.place.lon)) return "night";
  const sky = field.stations.find((s) => s.sky !== null)?.sky;
  return !sky || /^(Clear|A few clouds|Partly cloudy)$/.test(sky) ? "day" : "gray";
}

const CLOUD = "M9 25a6 6 0 0 1 .6-12A8 8 0 0 1 25 14.500 5.300 5.300 0 0 1 24.500 25Z";
const SUN = "M16 3v3M16 26v3M3 16h3M26 16h3M6.800 6.800l2.100 2.100M23.100 23.100l2.100 2.100M6.800 25.200l2.100-2.100M23.100 8.900l2.100-2.100";

/** The weather ahead as a small picture. The words beside it say the same thing. */
export function Look({ look, night }: { look: Period["look"]; night: boolean }) {
  if (!look) return null;
  const falling = look === "rain" || look === "snow";
  return (
    <svg class="look" viewBox="0 0 32 32" aria-hidden="true">
      {look === "clear" && (night ? <path class="fill" d="M21 4.500A12 12 0 1 0 27.500 21 9.500 9.500 0 0 1 21 4.500Z" /> : <><circle class="fill" cx="16" cy="16" r="6.500" /><path d={SUN} /></>)}
      {look === "partly" && (night ? <path class="fill" d="M20 3a7.500 7.500 0 1 0 8 10.500A6.500 6.500 0 0 1 20 3Z" /> : <><circle class="fill" cx="21" cy="10" r="5" /><path d="M21 1.500v2M29.500 10h-2M27 4l-1.400 1.400M15 4l1.400 1.400M27 16l-1.400-1.400" /></>)}
      {look !== "clear" && <path class="cloud" d={CLOUD} transform={falling ? "translate(0 -5)" : look === "partly" ? "translate(-2 3)" : undefined} />}
      {look === "rain" && <path d="M11 23l-2 6M17 23l-2 6M23 23l-2 6" />}
      {look === "snow" && <path stroke-width="3.500" d="M10 24.500v.01M16 24.500v.01M22 24.500v.01M13 29v.01M19 29v.01" />}
    </svg>
  );
}
