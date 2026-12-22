/** Times as people here say them. All Kansas City time. */
import { centralTimeMs } from "../sources/ridekc";
import { HOUR } from "../temporal";
import { KC_TIME_ZONE } from "./content";

const part = (ms: number, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: KC_TIME_ZONE, ...opts }).format(ms).replace(/\u202f/g, " ");

/** "2026-12-22" */
const dateKey = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: KC_TIME_ZONE }).format(ms);

/** "3 AM", "4:53 PM", "noon", "midnight". */
export function clock(ms: number): string {
  const t = part(ms, { hour: "numeric", minute: "2-digit" });
  if (t === "12:00 PM") return "noon";
  if (t === "12:00 AM") return "midnight";
  return t.replace(":00", "");
}

/** "today", a weekday within six days, else the date. Never "tomorrow", which goes stale in an open tab. */
export function day(ms: number, now: number): string {
  if (dateKey(ms) === dateKey(now)) return "today";
  const soon = Math.abs(ms - now) < 6 * 24 * HOUR;
  return soon ? part(ms, { weekday: "long" }) : part(ms, { month: "long", day: "numeric" });
}

/** "3 AM to 3 PM Wednesday", "until 3 PM Wednesday". Null when neither end says anything. */
export function windowWords(from: number | null, until: number | null, now: number): string | null {
  const started = from === null || from <= now;
  if (until === null) return started ? null : `from ${clock(from!)} ${day(from!, now)}`;
  if (started) return `until ${clock(until)} ${day(until, now)}`;
  return dateKey(from!) === dateKey(until)
    ? `${clock(from!)} to ${clock(until)} ${day(until, now)}`
    : `${clock(from!)} ${day(from!, now)} to ${clock(until)} ${day(until, now)}`;
}

/**
 * Forecast periods as the Weather Service cuts them, 6 to 6, day and night,
 * from the one under way. One with under half an hour left is over.
 */
export function forecastPeriods(now: number, count: number): { name: string; start: number; end: number; night: boolean }[] {
  const noon = Date.parse(`${dateKey(now)}T12:00:00Z`);
  const edges = [];
  for (let d = -1; edges.length < 2 * count + 6; d++) {
    const key = new Date(noon + d * 24 * HOUR).toISOString().slice(0, 10);
    edges.push(centralTimeMs(`${key}T06:00`)!, centralTimeMs(`${key}T18:00`)!);
  }
  const out = [];
  for (let i = 0; i + 1 < edges.length && out.length < count; i++) {
    const [start, end] = [edges[i], edges[i + 1]];
    if (end - now < HOUR / 2) continue;
    const night = i % 2 === 1;
    out.push({ name: periodName(start, night, now), start, end, night });
  }
  return out;
}

function periodName(start: number, night: boolean, now: number): string {
  const today = dateKey(start) === dateKey(now);
  if (night) return start <= now && !today ? "Overnight" : today ? "Tonight" : `${part(start, { weekday: "long" })} night`;
  if (!today) return part(start, { weekday: "long" });
  return now - start < 6 * HOUR ? "Today" : "This afternoon";
}
